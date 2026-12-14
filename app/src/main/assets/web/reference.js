/* Shared reference-voice editor. Keep unsaved clips separate from the active voice. */
window.createReferenceEditor = function createReferenceEditor(host) {
  "use strict";
  const {get,make,button,modal,preview,player,stopAudio,dialogStatus,api,fileAction,
    upload,refresh,trim,takes,transcribe,save,back,referenceText}=host;
  const dialog=get("voice-dialog");
  const lookup=id=>takes().find(t=>t.id===id);
  const total=()=>form.clips.reduce((sum,t)=>sum+t.duration,0);
  const seconds=ms=>(ms/1000).toFixed(2).replace(/0$/,"")+" 秒";
  let form=null, recording=null;
  const icons={
    upload:"M12 15V3m-5 5 5-5 5 5M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5",
    record:"M9 5a3 3 0 0 1 6 0v6a3 3 0 1 1-6 0zM5 10v1a7 7 0 0 0 14 0v-1m-7 8v4m-4 0h8",
    works:"M3 7h6l2-3h8a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM8 12v3m4-5v7m4-6v5"
  };
  function shortcuts(action) {
    const row=make("div",undefined,"ref-actions");
    for (const [id,title] of [["upload","上传音频"],["record","开始录音"],["works","从作品选"]]) {
      const b=button(title,()=>action(id),"ref-"+id);
      const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
      svg.setAttribute("viewBox","0 0 24 24");
      svg.setAttribute("aria-hidden","true");
      const path=document.createElementNS(svg.namespaceURI,"path");
      path.setAttribute("d",icons[id]);svg.append(path);b.prepend(svg);
      row.append(b);
    }
    return row;
  }

  function open(row=null,action="",initial=null) {
    stopAudio();
    const clips=row?.clips?.map(lookup) || [];
    const source=initial || (row && lookup(row.id));
    form={row,name:row?.name||"",transcript:row?.transcript ?? (source ? referenceText(source) : ""),
      clips:clips.length && clips.every(Boolean) ? clips : source ? [source] : [],
      mix:source, busy:false};
    render();
    if (action) return input(action);
  }

  async function run(label,task) {
    const session=form;
    if (!session || session.busy) return;
    session.busy=true;
    const body=get("dialog-body");
    body.inert=true;
    dialogStatus(label,false);
    try {
      await task(session);
      if (form===session) dialogStatus("",false);
    } catch(error) {
      if (form===session) dialogStatus(error.message || "操作失败，请重试",true);
    } finally {
      session.busy=false;
      body.inert=false;
    }
  }

  function append(session,take) {
    if (!take || form!==session) return;
    if (session.clips.length>=6) throw new Error("最多添加 6 段录音");
    if (!session.transcript && !session.clips.length) session.transcript=referenceText(take);
    session.clips.push(take);
    changed();
  }
  function changed() {
    form.mix=null;
    render();
  }
  async function input(action) {
    if (form.clips.length>=6) return dialogStatus("最多添加 6 段录音，请先移除一段",true);
    stopAudio();
    if (action==="works") {
      const list=make("div",undefined,"ref-work-list");
      if (!takes().length) list.append(make("p","还没有作品，可以先上传音频或录音。"));
      for (const take of takes()) {
        const row=make("div",undefined,"ref-clip");
        const title=make("div",undefined,"ref-heading");
        title.append(make("span",take.text || take.name),button("选用",()=>append(form,take),"voice-link"));
        row.append(title,player(take));
        list.append(row);
      }
      modal("从作品选",list,button("返回",render));
      dialog.scrollTop=0;
    } else if (action==="record") {
      await beginRecording();
    } else if (preview) {
      get("voice-files").click();
    } else {
      await run("选择音频文件",async session=>{
        const result=await fileAction("pick",{kind:"voice"},"选择音频文件");
        if (!result.cancelled) append(session,lookup(result.id));
      });
    }
  }
  get("voice-files").onchange=event=>{
    const files=Array.from(event.target.files);
    event.target.value="";
    if (!form || !files.length) return;
    if (files.length+form.clips.length>6) return dialogStatus("每个音色最多使用 6 段录音",true);
    run("正在导入音频…",async session=>{
      for (const file of files) {
        if (form!==session) return;
        const result=await upload(await VoiceInput.wave(file),"wav");
        append(session,lookup(result.id));
      }
    });
  };
  function putText(session,text) {
    if (form!==session) return;
    if (!text?.trim()) throw new Error("没有可用的参考文本");
    if (text.trim().length>260) throw new Error("参考文本最多 260 字，请先精简");
    session.transcript=text.trim();
    render();
    get("ref-editor-text").scrollIntoView({block:"nearest"});
  }
  get("voice-txt").onchange=event=>{
    const file=event.target.files[0];event.target.value="";
    if (file) run("正在读取 TXT…",async session=>putText(session,await VoiceInput.text(file)));
  };
  function importText() {
    if (preview) return get("voice-txt").click();
    return run("选择 TXT 文件",async session=>{
      const result=await api("pick",{kind:"txt"});
      if (!result.cancelled) putText(session,result.text);
    });
  }

  async function beginRecording() {
    if (recording || host.busy()) return dialogStatus("请先结束当前任务",true);
    const rec={session:form};
    recording=rec;
    const waiting=make("p","正在打开麦克风…");
    modal("录制参考音频",waiting);
    try {
      if (preview) await VoiceInput.start();
      else await api("recordStart");
      rec.ready=true;
      if (rec.cancelled || form!==rec.session || !dialog.open || document.hidden) return endRecording(true);
      const time=make("output","00:00","ref-time");
      time.setAttribute("aria-label","录音时长");
      const start=Date.now();
      rec.timer=setInterval(()=>{
        const elapsed=Math.floor((Date.now()-start)/1000);
        time.textContent="00:"+String(elapsed).padStart(2,"0");
        if (elapsed>=60) endRecording(false);
      },200);
      modal("正在录音",time,make("p","建议录制 3 至 10 秒清晰人声，最长录制 60 秒。"),
        button("停止录音",()=>endRecording(false),"voice-primary"),
        button("取消录音",()=>endRecording(true)));
    } catch(error) {
      if (recording===rec) recording=null;
      if (form===rec.session) {render();dialogStatus(error.message,true);}
    }
  }
  async function endRecording(cancel) {
    const rec=recording;
    if (!rec || rec.stopping) return;
    if (!rec.ready) {
      rec.cancelled=true;
      if (preview) await VoiceInput.stop(true);
      else await api("recordStop",{cancel:true}).catch(()=>{});
      return;
    }
    rec.stopping=true;clearInterval(rec.timer);
    if (form===rec.session) modal("结束录音",make("p",cancel?"正在取消…":"正在保存录音…"));
    try {
      const result=preview ? await VoiceInput.stop(cancel) : await api("recordStop",{cancel});
      if (form!==rec.session) return;
      if (cancel) return render();
      const saved=preview ? await upload(result,"wav") : result;
      if (!preview) await refresh();
      if (!lookup(saved?.id)) throw new Error("没有录到有效音频，请重新录制");
      append(rec.session,lookup(saved.id));
    } catch(error) {
      if (form===rec.session) {render();dialogStatus(error.message,true);}
    } finally {
      if (recording===rec) recording=null;
    }
  }
  function exit() {
    if (!form) return;
    form=null;stopAudio();endRecording(true);
  }
  function stepBack() {
    if (!form || !dialog.open) return false;
    if (recording) endRecording(true);
    else if (form.busy) return false;
    else if (dialog.querySelector(".ref-work-list,.wave-plot")) render();
    else {exit();back();}
    return true;
  }
  dialog.addEventListener("close",exit);
  window.addEventListener("pagehide",exit);
  document.addEventListener("visibilitychange",()=>{
    if (document.hidden && recording?.ready) endRecording(false);
  });

  async function materialize(session) {
    if (form!==session) throw new Error("已退出编辑");
    if (total()<1000 || total()>12000) throw new Error("录音总长需为 1 至 12 秒，请添加或裁剪音频");
    if (session.clips.length===1) return session.clips[0];
    if (!session.mix) {
      const ids=session.clips.map(t=>t.id);
      const result=await fileAction("joinReference",{ids},"正在合并录音");
      session.mix=lookup(result.id);
      if (!session.mix) throw new Error("录音合并失败");
    }
    return session.mix;
  }
  function clipCard(take,index) {
    const clip=make("div",undefined,"ref-clip");
    const heading=make("div",undefined,"ref-heading");
    const caption=take.text || take.name || "录音";
    heading.append(make("span",(index+1)+". "+caption),make("output",seconds(take.duration)));
    const tools=make("div",undefined,"ref-clip-tools");
    const session=form;
    if (form.clips.length>1) {
      for (const step of [-1,1]) {
        const move=button(step<0?"上移":"下移",()=>{
          form.clips.splice(index,1);
          form.clips.splice(index+step,0,take);
          changed();
        },"voice-link");
        move.disabled=!form.clips[index+step];tools.append(move);
      }
    }
    tools.append(button("裁剪",()=> {
      stopAudio();
      return trim(take,copy=>{
        if (form!==session) return;
        if (copy) {form.clips[index]=copy;form.mix=null;}
        render();
      });
    },"voice-link"),button("移除",()=>{
      form.clips.splice(index,1);changed();
    },"voice-link voice-delete"));
    clip.append(heading,player(take),tools);
    return clip;
  }
  function render() {
    stopAudio();
    if (!form) return;
    const scroll=dialog.querySelector(".ref-fields")?.scrollTop || 0;
    const {clips,row}=form;
    const fields=make("div",undefined,"ref-fields");
    const title=make("label","音色名称");
    const name=make("input");
    name.type="text";name.maxLength=20;name.value=form.name;
    name.placeholder="给这个声音起个名字";
    name.oninput=()=>{form.name=name.value;};
    title.append(name);
    const head=make("div",undefined,"ref-heading");
    const help=button("?",()=>{note.hidden=!note.hidden;help.setAttribute("aria-expanded",String(!note.hidden));},"voice-link ref-help");
    help.setAttribute("aria-label","录音要求");help.setAttribute("aria-expanded","false");
    const note=make("p","请用本人或已授权的声音。选择同一人的清晰录音，避免音乐和混响。可添加 6 段，按列表顺序合并。支持 WAV 和本机可解码的短音频。录音和裁剪片段会保留在作品中。");
    note.hidden=true;
    const length=total();
    const info=make("output",clips.length?"合计 "+seconds(length):"合计 1 至 12 秒");
    const invalid=length<1000 || length>12000;
    if (clips.length && invalid) info.className="visual-error";
    head.append(make("strong","参考音频"),help,info);
    fields.append(title,head,note,shortcuts(input));
    clips.forEach((take,index)=>fields.append(clipCard(take,index)));
    if (clips.length && invalid) fields.append(make("p",length>12000?"请将录音裁剪到 12 秒以内。":"请再添加录音，合计至少 1 秒。","visual-error"));
    if (clips.length>1 && !invalid) {
      if (form.mix) {
        const combined=player(form.mix);
        combined.id="ref-mix-player";
        fields.append(make("p","合并试听"),combined);
      } else fields.append(button("合并试听",async ()=>{
        const session=form;
        await run("正在合并…",()=>materialize(session));
        if (session!==form || !session.mix) return;
        render();
        const combined=get("ref-mix-player");
        combined.scrollIntoView({block:"nearest"});
        combined.querySelector("button").click();
      },"voice-link"));
    }
    const line=make("div",undefined,"ref-heading ref-text-title");
    const text=make("textarea");text.rows=3;text.maxLength=260;text.id="ref-editor-text";
    text.value=form.transcript;
    text.placeholder="按录音顺序填写原话";
    text.oninput=()=>{form.transcript=text.value;};
    const label=make("label","参考文本");label.htmlFor=text.id;
    const recognize=button("自动转录",()=>run("正在转录…",async session=>{
      const mix=await materialize(session);
      if (session===form) putText(session,await transcribe(mix));
    }),"voice-link");
    recognize.disabled=invalid;
    line.append(label,button("导入 TXT",importText,"voice-link"),recognize);
    fields.append(line,text,make("p",host.dots()?"参考文本可选，填写时请与录音保持一致。":"可先保存，使用 FireRed 配音前需填入原话。"));
    const clear=button("清除音频和文本",()=>{
      stopAudio();form.clips=[];form.mix=null;form.transcript="";render();
    },"voice-link voice-delete");
    clear.disabled=!clips.length && !text.value;
    text.addEventListener("input",()=>{clear.disabled=!clips.length && !text.value;});
    fields.append(clear);
    const footer=make("div",undefined,"ref-footer");
    const submit=button("保存音色",()=>{
      const title=name.value.trim();
      if (!title) {
        dialogStatus("请填写音色名称",true);name.focus();return;
      }
      return run("正在保存…",async session=>{
        const mix=await materialize(session);
        if (session!==form) return;
        await save(row,{id:mix.id,name:title,transcript:text.value.trim(),hidden:row?.hidden??false,
          clips:clips.map(clip=>clip.id)});
        if (session===form) form=null;
      });
    },"voice-primary");
    submit.disabled=invalid;
    footer.append(button("取消",()=>{exit();back();}),submit);
    modal(row?"编辑音色":"新建音色",fields,footer);
    dialog.scrollTop=0;
    fields.scrollTop=scroll;
  }
  return {open,shortcuts,stepBack};
};
