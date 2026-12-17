// Only needed when an older, single-task Python process serves newer UI assets.
// The two preview libraries each have their own worker, queue and model session.
(() => {
  "use strict";
  const routes = new Map();
  const generates = kind => ["tts","design","clone","edit"].includes(kind);

  function bridge(path, send, initial) {
    const key = "jisheng:legacy-queue:" + path;
    let saved;
    try { saved = JSON.parse(sessionStorage.getItem(key)); } catch { /* Storage unavailable. */ }
    const {pending=[], recent=[], controls={}} = saved || {};
    let {model={}, draftJob=""} = saved || {};
    let timer, chain=Promise.resolve();
    function save() {
      try { sessionStorage.setItem(key, JSON.stringify({pending,recent,controls,model,draftJob})); }
      catch { try { sessionStorage.removeItem(key); } catch { /* In-memory only. */ } }
    }
    function serial(action) {
      const result=chain.then(action);
      chain=result.catch(()=>{});
      return result;
    }
    function summary(item) {
      const {id,kind,data}=item;
      const row={id,kind,name:data.voiceName || "",text:[...(data.text || "")].slice(0,60).join(""),
        state:"busy",info:item===pending[0] ? item.info || "正在准备…" : "等待中"};
      if (kind==="edit") Object.assign(row,{style:data.style,speed:data.speed},
        data.sourceJobId ? {sourceJobId:data.sourceJobId} : {sourceId:data.sourceId});
      return row;
    }
    function snapshot() {
      const head=pending[0];
      const state={supportsQueuedEdit:true,queue:pending.map(summary),recent:recent.slice(),
        job:head?.id || "",jobKind:head?.kind || ""};
      if (!head && model.expires>Date.now()) Object.assign(state,{loadId:model.loadId,expires:model.expires});
      return state;
    }
    function remember(item, result) {
      const row={...summary(item),...result,id:item.id,kind:item.kind};
      if (generates(item.kind)) {
        recent.unshift(row);
        if (recent.length>20) recent.pop();
      } else controls[item.kind]=row;
    }
    function finish(item, result) {
      pending.splice(pending.indexOf(item),1);
      const missing=new Set([item.id]);
      const reason=result.state==="cancelled" ? "来源任务已取消，已跳过编辑" : "来源任务失败，已跳过编辑";
      // Parents always precede their children. Resolve every branch before advancing.
      for (const child of pending.slice()) {
        if (!missing.has(child.data.sourceJobId)) continue;
        if (result.state==="ok" && result.takeId) {
          child.data.sourceId=result.takeId;
          delete child.data.sourceJobId;
        } else {
          missing.add(child.id);
          pending.splice(pending.indexOf(child),1);
          remember(child,{state:"skipped",info:reason});
        }
      }
      remember(item,result);
    }
    function schedule(delay=0) {
      clearTimeout(timer);
      if (pending.length) timer=setTimeout(()=>serial(advance),delay);
    }
    async function advance() {
      const item=pending[0];
      if (!item) return;
      const {kind,data}=item;
      const threads=data.tuning?.mfThreads;
      let delay=0;
      try {
        if (!item.remote) {
          const preload=kind==="tts" && !(model.expires>Date.now() && model.threads===threads);
          item.phase=preload ? "load" : kind;
          const input=preload ? {tuning:data.tuning} : {...data,loadId:model.loadId};
          model={};
          save(); // On reload an unacknowledged start must never be submitted twice.
          const accepted=await send("start",{kind:item.phase,data:input});
          item.remote=accepted.id;
          return;
        }
        const result=await send("job",{id:item.remote});
        if (result.state==="busy") {
          item.info=result.info;
          delay=item.phase==="load" ? 220 : 450;
          return;
        }
        if (result.loadId) model={loadId:result.loadId,expires:result.expires,threads};
        const expired=kind==="tts" && item.phase==="tts" && !item.reloaded && !item.cancelled &&
          result.state==="error" && result.info==="模型已释放或设置已更改，请重新加载";
        if (expired || (kind==="tts" && item.phase==="load" && result.state==="loaded" && model.loadId)) {
          if (expired) item.reloaded=true;
          delete item.remote;
          delete item.phase;
          item.info=result.info;
          return;
        }
        if (item.cancelled && generates(kind) && result.state==="error") {
          finish(item,{state:"cancelled",info:"已取消任务"});
        } else finish(item,result);
      } catch (error) {
        if (item.remote) {
          // Lost polling responses are safe to retry. A lost start response is not.
          item.info=error.message;
          delay=1500;
        } else if (error.message==="请等当前任务完成") {
          delete item.phase;
          item.info=error.message;
          delay=450;
        } else finish(item,{state:"error",info:error.message});
      } finally {
        save();
        schedule(delay);
      }
    }
    async function enqueue({kind,data,texts}) {
      if (pending.length && (!generates(kind) || pending[0].kind==="asr")) throw new Error("请等当前任务完成");
      if (texts && (kind!=="tts" || !texts.length || texts.length>100 ||
          texts.some(text=>text.length>1500 || !/[\p{L}\p{N}]/u.test(text)) || texts.join("").length>15000))
        throw new Error("请检查批量台词");
      const form=JSON.parse(JSON.stringify(data));
      if (kind==="edit" && form.sourceJobId) {
        if (form.sourceId) throw new Error("只能选择一个音频来源");
        const parent=pending.find(row=>row.id===form.sourceJobId);
        if (parent && generates(parent.kind) && parent.data.text) form.text=parent.data.text;
        else {
          const result=recent.find(row=>row.id===form.sourceJobId && row.state==="ok");
          const take=result && (await send("state",{})).takes.find(row=>row.id===result.takeId);
          if (!take) throw new Error("原任务不可用，请重新选择音频");
          form.text=take.text;
          form.sourceId=take.id;
          delete form.sourceJobId;
        }
      }
      const jobs=(texts || [form.text]).map(text=>({
        id:Date.now()+"-"+crypto.randomUUID(),kind,data:{...form,text}
      }));
      pending.push(...jobs);
      save();
      schedule();
      return {id:jobs[0].id,...snapshot()};
    }
    async function cancel({id,waiting}) {
      const item=pending.find(row=>row.id===id);
      if (!item) throw new Error("任务已结束");
      if (waiting && item===pending[0]) throw new Error("任务已开始，请在运行中取消");
      if (item.remote) {
        await send("cancel",{id:item.remote});
        item.cancelled=true;
      } else finish(item,{state:generates(item.kind)?"cancelled":"error",
        info:item.kind==="load"?"已取消加载":"已取消任务"});
      save();
      schedule();
      return {};
    }
    function reorder({id,neighborId,step}) {
      if (!Number.isInteger(step) || !step) throw new Error("无效的移动方向");
      const from=pending.findIndex(item=>item.id===id), to=from+step;
      if (from<1 || to<1 || pending[to]?.id!==neighborId)
        throw new Error("任务顺序已变化，请重新选择");
      const item=pending[from];
      for (let i=from+Math.sign(step); i!==to+Math.sign(step); i+=Math.sign(step)) {
        if (step<0 ? item.data.sourceJobId===pending[i].id : pending[i].data.sourceJobId===id)
          throw new Error("声音编辑必须排在它的原音频任务之后");
      }
      pending.splice(from,1);
      pending.splice(to,0,item);
      save();
      return {};
    }
    // Refresh can interrupt an HTTP response. Only resume a known remote id.
    const head=pending[0];
    if (head?.phase && !head.remote) finish(head,{state:"error",info:"提交状态未知，请检查作品后重试"});
    if (initial.job && initial.job!==pending[0]?.remote) {
      if (pending[0]?.remote) finish(pending[0],{state:"error",info:"任务已结束，请检查作品"});
      pending.unshift({id:initial.job,remote:initial.job,kind:initial.jobKind,phase:initial.jobKind,data:{}});
    }
    save();
    schedule();
    return (action,payload,state)=>serial(async ()=>{
      if (action==="start") return enqueue(payload);
      if (action==="cancel") return cancel(payload);
      if (action==="reorderQueue") return reorder(payload);
      if (action==="queue") return snapshot();
      if (action==="job") {
        const item=pending.find(row=>row.id===payload.id);
        if (item) return {...summary(item),script:item.data.text || ""};
        return [...recent,...Object.values(controls)].find(row=>row.id===payload.id)
          || {state:"error",info:"任务已结束"};
      }
      const result=state || await send(action,payload);
      if (action==="draft") {
        draftJob=payload.edit?.sourceJobId || "";
        save();
      }
      if (action==="state") {
        if (draftJob && result.draft?.edit && !result.draft.edit.sourceId) result.draft.edit.sourceJobId=draftJob;
        return {...result,...snapshot()};
      }
      return result;
    });
  }

  window.JishengPreviewRequest = async (action,payload,path,send) => {
    if (!["state","start","cancel","job","queue","draft","reorderQueue"].includes(action)) return send(action,payload);
    let state;
    if (action==="state" && !routes.has(path)) {
      state=await send(action,payload);
      if (!routes.has(path)) routes.set(path,state.supportsQueuedEdit || Array.isArray(state.queue)
        ? null : bridge(path,send,state));
    }
    const legacy=routes.get(path);
    return legacy ? legacy(action,payload,state) : state || send(action,payload);
  };
})();
