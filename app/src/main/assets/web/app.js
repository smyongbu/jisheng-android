(() => {
  "use strict";
  const root = document.querySelector("#phoneApp");
  const get = id => root.querySelector("#" + id);
  const preview = !!root.closest("#phoneFrame");
  const voices = ["女声 1", "女声 2", "男声 1", "男声 2"];
  const presets = [
    ["自然连贯", 100, 160, ""], ["轻快口播", 115, 85, "轻快自然"],
    ["开箱体验", 112, 130, "略带惊喜"], ["科技新品", 120, 90, "自信、清晰"],
    ["好物分享", 108, 145, "亲切、真诚"], ["沉稳讲解", 92, 240, "沉稳从容"]
  ];
  const defaults = {text:"", dots:false, voice:0, style:"", speed:100, pause:160, preset:0, refId:"", transcript:""};
  let draft = {...defaults}, takes = [], models = [], page = "compose", job = "";
  let working = false, pendingTimer = 0, jobTimer = 0, fileMode = "", referencePick = false;
  const dialog = get("voice-dialog");
  const audio = new Audio();
  let activePlayer = null;

  let requestNumber = 0;
  const pending = new Map();
  const nativePort = preview ? null : new Promise(resolve => {
    const timeout = setTimeout(() => resolve(null), 5000);
    window.addEventListener("message", function connect(event) {
      if (event.data !== "jisheng-host" || !event.ports[0] ||
          !["", "null", location.origin].includes(event.origin)) return;
      window.removeEventListener("message", connect);
      clearTimeout(timeout);
      const port = event.ports[0];
      port.onmessage = reply => {
        const msg = JSON.parse(reply.data);
        const resolver = pending.get(msg.id);
        if (!resolver) return;
        pending.delete(msg.id);
        clearTimeout(resolver.timeout);
        if (msg.error) resolver.reject(new Error(msg.error));
        else resolver.resolve(msg.result);
      };
      resolve(port);
    });
  });

  async function api(action, payload = {}) {
    if (preview) {
      const response = await fetch("/api/" + action, {
        method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(payload)
      });
      const json = await response.json();
      if (!response.ok || json.error) throw new Error(json.error || "操作失败");
      return json.result;
    }
    const port = await nativePort;
    if (!port) throw new Error("安卓服务未连接，请重新打开应用");
    return new Promise((resolve,reject) => {
      const id = ++requestNumber;
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error("操作超时"));
      }, action === "pick" ? 3600000 : 90000);
      pending.set(id, {resolve,reject,timeout});
      port.postMessage(JSON.stringify({id,action,payload}));
    });
  }

  function make(tag, text, cls) {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  }
  function button(title, callback, cls) {
    const item = make("button",title,cls);
    item.type = "button";
    item.onclick = () => Promise.resolve().then(callback).catch(error => status(error.message, true));
    return item;
  }
  function status(message, error = false) {
    const el = get("activity");
    el.textContent = message;
    el.hidden = !message;
    el.classList.toggle("visual-error",error);
    const inline=get("dialog-status");
    if (dialog.open) {
      inline.hidden=!message;
      inline.textContent=message;
      inline.classList.toggle("visual-error",error);
    }
  }
  function updateJobButton() {
    const run = get("generate");
    run.hidden = page !== "compose" && !job;
    run.disabled = working;
    run.textContent = job ? "取消处理" : "生成整段配音";
  }
  function stopAudio() {
    audio.pause();
    if (activePlayer) activePlayer.play.textContent = "播放";
    activePlayer = null;
    audio.removeAttribute("src");
    audio.load();
  }
  function showPage(next) {
    if (!["compose","works","models"].includes(next)) return;
    if (dialog.open) dialog.close();
    stopAudio();
    page = next;
    for (const item of root.querySelectorAll("[data-page]")) {
      if (item.dataset.page === next) item.setAttribute("aria-current","page");
      else item.removeAttribute("aria-current");
      get(item.dataset.page+"-page").hidden = item.dataset.page !== next;
    }
    get("page-title").textContent = {compose:"即声配音",works:"我的作品",models:"本地模型"}[next];
    get("import-wave").hidden = next !== "works";
    root.querySelector(".voice-content").scrollTop = 0;
    if (next === "compose") paintCompose();
    if (next === "works") paintWorks();
    if (next === "models") paintModels();
    updateJobButton();
  }
  function queueSave() {
    clearTimeout(pendingTimer);
    pendingTimer = setTimeout(() => api("draft",draft).catch(error => status(error.message,true)),180);
  }
  function hasEdit() { return draft.dots && !!models[1]?.installed; }
  function changeDraft(key, value, custom = false) {
    draft[key] = value;
    if (custom) draft.preset = -1;
    queueSave();
  }
  function pressed(container, selected) {
    [...container.children].forEach((item,i) => item.setAttribute("aria-pressed",String(i === selected)));
  }
  function paintCompose() {
    const selected = takes.find(t => t.id === draft.refId);
    get("script").value = draft.text;
    get("script-count").textContent = draft.text.length + " / 1500";
    get("engine-link").textContent = (draft.dots ? "DotTTS" : "轻量中文") + " ›";
    get("voice-options").hidden = draft.dots;
    pressed(get("voice-options"),draft.voice);
    get("reference-controls").hidden = !draft.dots;
    get("reference-label").textContent = selected ? selected.text : "使用模型默认音色";
    const referencePlayer=get("reference-player");
    if (referencePlayer.dataset.id !== (selected?.id || "")) {
      stopAudio();
      referencePlayer.replaceChildren(...(selected ? [player(selected)] : []));
      referencePlayer.dataset.id = selected?.id || "";
    }
    for (const id of ["reference-text","transcript-label","reset-reference"]) get(id).hidden = !selected;
    get("reference-text").value = draft.transcript;
    get("style-title").textContent = hasEdit() ? "整体风格" : "朗读节奏";
    get("style-label").hidden = !hasEdit();
    get("style").value = draft.style;
    pressed(get("presets"),draft.preset);
    get("presets").hidden = draft.dots && !hasEdit();
    get("speed-row").hidden = draft.dots && !hasEdit();
    get("speed").value = draft.speed;
    get("pause").value = draft.pause;
    get("speed-value").textContent = draft.speed + "%";
    get("pause-value").textContent = draft.pause + " ms";
    get("style-hint").textContent = hasEdit() ? "语气与语速由 DotTTS Edit 分步生成。" :
      draft.dots ? "导入 DotTTS Edit 后可调整语气和语速。" : "预设调整合成语速和句间停顿。";
  }
  async function updateState() {
    const data = await api("state");
    models = data.models;
    takes = data.takes;
    return data;
  }
  async function initialize() {
    const data = await updateState();
    draft = {...defaults,...data.draft};
    if (draft.dots && !models[0]?.installed) draft.dots = false;
    if (draft.refId && !takes.some(t => t.id === draft.refId)) {
      draft.refId = "";
      draft.transcript = "";
    }
    job = data.job || "";
    showPage("compose");
    if (job) pollJob();
    else if (preview && !data.engine) status("本机轻量引擎未就绪。界面和文件操作可用，生成与转录暂不可用。",true);
  }

  function duration(ms) {
    const sec = Math.floor(ms/1000);
    return Math.floor(sec/60) + ":" + String(sec%60).padStart(2,"0");
  }
  function player(take, range = null) {
    const row = make("div",undefined,"take-play");
    const label = make("output",duration(take.duration));
    const slider = make("input");
    slider.type = "range";
    slider.min = 0;
    slider.max = take.duration;
    slider.value = 0;
    slider.setAttribute("aria-label","播放进度");
    const play = button("播放",async () => {
      if (activePlayer?.play === play && !audio.paused) { audio.pause(); return; }
      if (activePlayer?.play !== play) {
        stopAudio();
        activePlayer = {play,slider,label,range};
        audio.src = "/audio/" + encodeURIComponent(take.id) + ".wav";
      }
      if (Number(slider.value) >= take.duration - 30) slider.value = 0;
      const from=range ? Number(range.start.value) : 0;
      const to=range ? Number(range.end.value) : take.duration;
      const position=Number(slider.value);
      audio.currentTime=(position >= from && position < to ? position : from)/1000;
      await audio.play();
    });
    slider.oninput = () => {
      label.textContent = duration(Number(slider.value));
      if (activePlayer?.play === play) {
        const from=range ? Number(range.start.value) : 0;
        const to=range ? Number(range.end.value) : take.duration;
        audio.currentTime=Math.max(from,Math.min(to,Number(slider.value)))/1000;
      }
    };
    row.append(play,slider,label);
    return row;
  }
  audio.onplay = () => { if (activePlayer) activePlayer.play.textContent = "暂停"; };
  audio.onpause = () => { if (activePlayer) activePlayer.play.textContent = "播放"; };
  audio.ontimeupdate = () => {
    if (!activePlayer) return;
    if (activePlayer.range && audio.currentTime*1000 >= Number(activePlayer.range.end.value)) audio.pause();
    activePlayer.slider.value = Math.floor(audio.currentTime*1000);
    activePlayer.label.textContent = duration(audio.currentTime*1000);
  };
  audio.onerror = () => { if (activePlayer) status("无法播放这段 WAV",true); };

  function paintWorks() {
    const list = get("takes");
    list.replaceChildren();
    if (referencePick) list.append(make("p","请选择 1 至 12 秒的音频作为参考音色。"));
    if (!takes.length) {
      const empty = make("section",undefined,"voice-card voice-empty");
      empty.append(make("h2","还没有作品"),make("p","生成配音或导入 WAV 后，可在这里播放、裁剪和转录。"));
      list.append(empty);
      return;
    }
    for (const take of takes) {
      const card = make("section",undefined,"voice-card");
      card.dataset.takeId = take.id;
      const date = new Date(take.time).toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
      card.append(make("h2",take.text.slice(0,64) || "语音作品","take-title"),
                  make("p",[date,take.name,take.speed ? take.speed+"%" : ""].filter(Boolean).join(" · ")),
                  player(take));
      const actions = make("div",undefined,"voice-options");
      if (referencePick) actions.append(button("用作参考音色",() => setReference(take)));
      else actions.append(button("导出",() => exportTake(take)),button("裁剪",() => trim(take)),
        button("转录",() => startJob("asr",{id:take.id})),button("更多",() => more(take)));
      card.append(actions);
      list.append(card);
    }
  }
  function modal(title,...items) {
    get("dialog-title").textContent = title;
    get("dialog-status").hidden = true;
    get("dialog-status").textContent = "";
    get("dialog-body").replaceChildren(...items);
    if (!dialog.open) PhoneDialogs.open(dialog,root);
    else get("close-dialog").focus({preventScroll:true});
  }
  function confirmAction(title,text,action) {
    modal(title,make("p",text),button("确认",async () => {
      await action();
      dialog.close();
    }),button("取消",() => dialog.close()));
  }
  async function fileAction(action,payload,label) {
    if (job || working) throw new Error("请等当前任务完成");
    working = true;
    updateJobButton();
    status(label);
    try {
      const value = await api(action,payload);
      await updateState();
      status("");
      return value;
    } finally { working = false; updateJobButton(); }
  }
  function more(take) {
    const items = [];
    if (take.speed) items.push(button("加载配音设置",() => {
      if (take.dots && (!models[0]?.installed || ((take.speed !== 100 || take.style) && !models[1]?.installed)))
        throw new Error("请先导入作品使用的 DotTTS 模型");
      draft = {...defaults,...take};
      delete draft.id; delete draft.duration; delete draft.time; delete draft.name;
      if (draft.refId && !takes.some(t => t.id === draft.refId)) {
        draft.refId = ""; draft.transcript = "";
        status("原参考音频已删除，请重新选择。",true);
      } else status("已加载配音设置");
      queueSave(); showPage("compose");
    }), button("复制台词",async () => {
      if (preview) await navigator.clipboard.writeText(take.text);
      else await api("copy",{text:take.text});
      status("已复制台词");
    }));
    if (models.some(model=>!model.deviceOnly)) items.push(button("设为参考音色",() => setReference(take)));
    items.push(button("音频分析",async () => {
      const result = await api("analyze",{id:take.id});
      modal("音频分析",make("p",result.text));
    }),button("删除作品",() => confirmAction("删除作品","确定删除这段音频和配音设置？",async () => {
      stopAudio();
      await fileAction("delete",{id:take.id},"正在删除");
      if (draft.refId === take.id) { draft.refId = ""; draft.transcript = ""; queueSave(); }
      paintWorks(); status("作品已删除");
    })));
    modal("作品操作",...items);
  }
  async function trim(take) {
    if (take.duration < 200) throw new Error("音频过短");
    const slider = (name,value) => {
      const label = make("label",name);
      const range = make("input");
      range.type = "range"; range.min=0; range.max=take.duration; range.value=value;
      label.append(range);
      return {label,range};
    };
    const start=slider("起点",0), end=slider("终点",take.duration);
    const hint=make("p");
    const plot=make("canvas",undefined,"wave-plot");
    plot.width=320; plot.height=64; plot.setAttribute("aria-label","音频波形");
    let peaks=[];
    function update() {
      const from=Number(start.range.value),to=Number(end.range.value);
      hint.textContent="起点 "+(from/1000).toFixed(2)+" 秒 · 终点 "+(to/1000).toFixed(2)+" 秒";
      const context=plot.getContext("2d");
      context.clearRect(0,0,320,64);
      peaks.forEach((value,index) => {
        const x=index*320/peaks.length, at=index*take.duration/peaks.length;
        context.fillStyle=at>=from&&at<=to?"#a2e8c9":"#435366";
        const size=Math.max(1,value*58);
        context.fillRect(x,32-size/2,2,size);
      });
    }
    start.range.oninput=end.range.oninput=()=>{ stopAudio(); update(); };
    modal("裁剪音频",plot,start.label,end.label,hint,player(take,{start:start.range,end:end.range}),
      button("另存为作品",async () => {
        const from=Number(start.range.value),to=Number(end.range.value);
        if (to-from<100) throw new Error("请保留至少 0.1 秒音频");
        await fileAction("trim",{id:take.id,start:from,end:to},"正在裁剪");
        dialog.close(); paintWorks(); status("裁剪已另存");
      }));
    update();
    peaks=(await api("peaks",{id:take.id})).peaks;
    update();
  }
  function setReference(take) {
    if (!models[0]?.installed) { status("请先导入 MeanFlow 模型"); showPage("models"); return; }
    if (take.duration < 1000 || take.duration > 12000) throw new Error("请选择或裁剪为 1 至 12 秒的参考音频");
    if (!draft.dots) switchEngine(true);
    draft.refId=take.id; draft.transcript=take.speed ? take.text.slice(0,260) : "";
    referencePick=false; queueSave(); showPage("compose");
  }
  async function pick(kind) {
    if (job || working) throw new Error("请等当前任务完成");
    if (preview) {
      if (kind === "mf" || kind === "edit") throw new Error("DotTTS 模型导入请在安卓端操作");
      fileMode=kind;
      get("browser-wave").click();
      return;
    }
    const outcome=await fileAction("pick",{kind},kind==="mf"||kind==="edit"?"等待模型导入":"等待文件选择");
    if (outcome.cancelled) return;
    if (kind === "ref") setReference(takes.find(t=>t.id===outcome.id));
    else if (kind === "wav") showPage("works");
    else { paintModels(); status("模型导入完成"); }
  }
  async function exportTake(take) {
    if (preview) {
      const link=make("a");
      link.href="/audio/"+encodeURIComponent(take.id)+".wav";
      link.download="即声配音-"+take.id+".wav";
      link.click();
    } else {
      const result=await fileAction("pick",{kind:"export",id:take.id},"等待保存位置");
      if (!result.cancelled) status("已导出 WAV");
    }
  }
  function switchEngine(dots) {
    draft.dots=dots; draft.style=""; draft.speed=100; draft.pause=160; draft.preset=0;
    queueSave(); showPage("compose");
  }
  function paintModels() {
    const list=get("models");
    list.replaceChildren();
    const add=(name,state,note,...buttons) => {
      const card=make("section",undefined,"voice-card model-card"), title=make("div",undefined,"voice-title");
      title.append(make("h2",name),make("output",state));
      card.append(title,make("p",note));
      if (buttons.length) {
        const row=make("div",undefined,"voice-options");
        row.append(...buttons);card.append(row);
      }
      list.append(card);
    };
    add("轻量中文","内置","Kokoro · 约 125 MB\n四种中文音色，支持合成语速和句间停顿。",
      button(draft.dots?"使用轻量配音":"当前使用中",()=>switchEngine(false)));
    add("中文转录","内置","Zipformer · 约 26 MB\n在作品页转录最长 2 分钟的中文 WAV。");
    for (const [i,model] of models.entries()) {
      const buttons=[];
      if (model.deviceOnly) {
        const unavailable=button("请在 Android 端导入",()=>{});
        unavailable.disabled=true;
        buttons.push(unavailable);
      } else if (!model.installed) buttons.push(button("从手机导入",()=>pick(i===0?"mf":"edit")));
      else {
        if (i===0) buttons.push(button(draft.dots?"当前使用中":"使用 DotTTS",()=>switchEngine(true)));
        buttons.push(button("移除模型",()=>{
          confirmAction("移除模型","移除应用里的模型文件，已生成的作品保留。",async ()=>{
            await fileAction("removeModel",{index:i},"正在移除模型");
            if (i===0) draft.dots=false;
            draft.speed=100; draft.style=""; draft.preset=0; queueSave(); paintModels();
          });
        }));
      }
      add(model.name,model.installed?"已导入":"可选",i===0?"约 2.97 GB · 原声合成与参考音色克隆":"约 2.96 GB · 语气与语速编辑，需要 MeanFlow",...buttons);
    }
    if (preview) list.append(make("p","浏览器使用本机开发服务，作品独立保存。DotTTS 导入在 Android 端验证。"));
  }
  async function startJob(kind,data) {
    if (job || working) throw new Error("请等当前任务完成");
    working=true;updateJobButton();status("正在准备…");
    try { job=(await api("start",{kind,data})).id; }
    finally { working=false;updateJobButton(); }
    pollJob();
  }
  async function pollJob() {
    clearTimeout(jobTimer);
    if (!job) return;
    const id=job;
    try {
      const update=await api("job",{id});
      if (id!==job) return;
      status(update.info,update.state==="error");
      if (update.state==="busy") { jobTimer=setTimeout(pollJob,800); return; }
      job="";updateJobButton();
      if (update.state==="ok") { await updateState();showPage("works"); }
      if (update.state==="transcribed") {
        const text=make("textarea",update.info);text.rows=5;text.setAttribute("aria-label","转录文本");
        modal("中文转录",text,button("用作台词",()=>{
          if (text.value.length>1500) throw new Error("台词超过 1500 字，请分段使用");
          draft.text=text.value;queueSave();showPage("compose");status("");
        }),button("复制",async ()=>{
          if (preview) await navigator.clipboard.writeText(text.value);
          else await api("copy",{text:text.value});
          status("已复制转录文本");
        }));
      }
    } catch (error) { status(error.message,true);jobTimer=setTimeout(pollJob,1800); }
  }
  const attach = (id,handler) => {
    get(id).onclick = () => Promise.resolve().then(handler).catch(error=>status(error.message,true));
  };
  for (const item of root.querySelectorAll("[data-page]")) item.onclick=()=>{
    referencePick=false;
    showPage(item.dataset.page);
  };
  window.addEventListener("preview-action",event=>{
    referencePick=false;showPage(event.detail);
  });
  voices.forEach((name,i)=>get("voice-options").append(button(name,()=>{
    changeDraft("voice",i);pressed(get("voice-options"),i);
  })));
  presets.forEach(([name,speed,pause,tone],i)=>get("presets").append(button(name,()=>{
    draft.speed=speed;draft.pause=pause;draft.style=hasEdit()?tone:"";draft.preset=i;
    queueSave();paintCompose();
  })));
  get("script").oninput=event=>{
    changeDraft("text",event.target.value);get("script-count").textContent=draft.text.length+" / 1500";
  };
  get("reference-text").oninput=event=>changeDraft("transcript",event.target.value);
  get("style").oninput=event=>{changeDraft("style",event.target.value,true);pressed(get("presets"),-1);};
  for (const [id,unit] of [["speed","%"],["pause"," ms"]]) get(id).oninput=event=>{
    changeDraft(id,Number(event.target.value),true);get(id+"-value").textContent=event.target.value+unit;
    pressed(get("presets"),-1);
  };
  attach("generate",async ()=>{
    if (job) { await api("cancel",{id:job}); return; }
    if (!/[\p{L}\p{N}]/u.test(draft.text)) throw new Error("请先输入台词");
    clearTimeout(pendingTimer);
    await api("draft",draft);
    await startJob("tts",{...draft,reference:draft.dots&&!!draft.refId,
      name:draft.dots?(draft.refId?"参考音色":"模型默认"):voices[draft.voice]});
  });
  attach("close-dialog",()=>dialog.close());
  dialog.addEventListener("close",()=>{ if (activePlayer?.range) stopAudio(); });
  attach("engine-link",()=>showPage("models"));
  attach("import-wave",()=>pick("wav"));
  attach("import-reference",()=>pick("ref"));
  attach("pick-reference",()=>{referencePick=true;showPage("works");});
  attach("reset-reference",()=>{ draft.refId="";draft.transcript="";queueSave();paintCompose();});
  document.addEventListener("visibilitychange",()=>{ if (document.hidden) audio.pause(); });
  get("browser-wave").onchange=async event=>{
    const file=event.target.files[0];event.target.value="";
    if (!file) return;
    const mode=fileMode;
    working=true;updateJobButton();status("正在导入 WAV");
    try {
      const response=await fetch("/api/upload",{
        method:"POST",headers:{"Content-Type":"audio/wav","X-File-Name":encodeURIComponent(file.name),"X-Import-Kind":mode},body:file
      });
      const data=await response.json();
      if (!response.ok || data.error) throw new Error(data.error);
      await updateState();
      if (mode==="ref") setReference(takes.find(t=>t.id===data.result.id));
      else showPage("works");
      status("已导入 WAV");
    } catch(error) {status(error.message,true);}
    finally {working=false;updateJobButton();}
  };
  window.jishengCloseDialog = () => { if (dialog.open) { dialog.close(); return true; } return false; };
  initialize().catch(error=>status(error.message,true));
})();
