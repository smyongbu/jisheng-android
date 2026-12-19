/* Shared reference-voice editor. Keep unsaved clips separate from the active voice. */
window.createReferenceEditor = function createReferenceEditor(host) {
  "use strict";
  const {get,make,button,modal,preview,player,stopAudio,dialogStatus,api,fileAction,
    upload,refresh,trim,takes,transcribe,save,back,referenceText}=host;
  const dialog=get("voice-dialog");
  const lookup=id=>takes().find(t=>t.id===id);
  const maxReferenceMillis=12000;
  const total=()=>form.clips.reduce((sum,t)=>sum+t.duration,0);
  const seconds=ms=>(ms/1000).toFixed(2).replace(/0$/,"")+" 秒";
  const remainingRecording=()=>Math.max(0,maxReferenceMillis-total());
  const recordingBudget=ms=>ms ? "还可录 "+(ms/1000).toFixed(3).replace(/\.?0+$/,"")+" 秒" : "已无录音时长，请先裁剪或移除片段";
  const transcriptFor=host.transcriptFor || referenceText;
  let form=null, recording=null, uploadSession=null;
  function actionButton(icon,title,action,cls="voice-link") {
    const control=button(title,action,cls);
    control.prepend(host.icon(icon));
    return control;
  }
  function shortcuts(action) {
    const row=make("div",undefined,"ref-actions");
    for (const [id,title] of [["upload","上传音频"],["record","录音"],["works","从作品选"]]) {
      const control=actionButton(id,title,()=>action(id),"ref-"+id);
      if (id==="record") {
        control.disabled=remainingRecording()===0 || form.clips.length>=6;
        control.setAttribute("aria-describedby","ref-record-budget");
      }
      row.append(control);
    }
    return row;
  }

  function open(row=null,initial=null,tools=null) {
    startEditor({row,initial,tools,transcript:row?.transcript});
  }

  function openReference(initial,accept,transcript) {
    startEditor({initial,accept,transcript});
  }

  function startEditor({row,initial,tools,accept,transcript}) {
    stopAudio();
    const source=initial || (row && lookup(row.id));
    // Keep the playable mix if a source clip has since been removed.
    const ids=row?.clips ?? source?.clips;
    const clips=Array.isArray(ids) ? ids.map(lookup) : [];
    form={row,name:row?.name||"",transcript:transcript ?? (source ? transcriptFor(source) : ""),
      clips:clips.length && clips.every(Boolean) ? clips : source ? [source] : [],
      mix:source, tools, accept, busy:false, userText:!!transcript, review:false};
    render();
  }

  async function run(label,task,keepPlaying=false) {
    const session=form;
    if (!session || session.busy) return;
    session.busy=true;
    const body=get("dialog-body");
    body.inert=true;
    if (!keepPlaying) stopAudio();
    dialogStatus(label,false);
    try {
      await task(session);
      if (form===session) dialogStatus("",false);
    } catch(error) {
      if (form===session) dialogStatus(error.message || "操作失败，请重试",true);
    } finally {
      session.busy=false;
      if (!form || form===session) body.inert=false;
    }
  }

  function append(session,take) {
    if (form!==session) return;
    if (!take) throw new Error("找不到导入的录音，请重新选择");
    if (session.clips.length>=6) throw new Error("最多添加 6 段录音");
    session.clips.push(take);
    changed(session.clips.length-1,session.clips.length===1);
  }
  function changed(focusIndex,firstClip=false) {
    form.mix=null;
    if (!form.userText) {
      const texts=form.clips.map(transcriptFor);
      const combined=texts.every(Boolean) ? texts.join(" ") : "";
      form.transcript=combined.length<=260 ? combined : "";
    } else if (!firstClip && form.transcript.trim()) {
      form.review=true;
    }
    render();
    dialog.querySelectorAll(".ref-editor .ref-clip")[focusIndex]?.scrollIntoView({block:"nearest"});
  }
  function chooseWork() {
    const list=make("div",undefined,"ref-fields ref-work-list");
    const bar=make("div",undefined,"ref-work-search");
    const search=make("input");
    search.type="search";
    search.placeholder="搜索台词、音色或文件名";
    search.setAttribute("aria-label",search.placeholder);
    bar.hidden=!takes().length;
    bar.append(host.icon("search"),search);
    function filter() {
      stopAudio();
      list.replaceChildren();
      list.scrollTop=0;
      const key=search.value.trim().toLowerCase();
      for (const take of takes()) {
        if (key && !(take.text+" "+take.name).toLowerCase().includes(key)) continue;
        const row=make("div",undefined,"ref-clip");
        const title=make("div",undefined,"ref-heading");
        const date=new Date(take.time).toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
        const name=make("div",undefined,"ref-work-name");
        const metadata=make("p",[take.name,date].filter(Boolean).join(" · "));
        if (form.clips.some(clip=>clip.id===take.id)) metadata.prepend(make("b","已选"));
        name.append(make("strong",take.text || take.name),metadata);
        title.append(name,button("选用",()=>append(form,take),"voice-link"));
        row.append(title,player(take));
        list.append(row);
      }
      if (!list.childElementCount) {
        const empty=make("p",key?"没有找到匹配的录音。":"还没有作品，可以先上传音频或录音。","ref-work-empty");
        empty.prepend(host.icon(key?"search":"works"));
        list.append(empty);
      }
    }
    search.oninput=filter;
    filter();
    const footer=make("div",undefined,"ref-footer ref-single-action");
    footer.append(button("返回",render));
    modal("从作品选",bar,list,footer);
  }
  async function input(action) {
    if (form.clips.length>=6) return dialogStatus("最多添加 6 段录音，请先移除一段",true);
    stopAudio();
    if (action==="works") return chooseWork();
    if (action==="record") {
      const session=form;
      const maxMillis=remainingRecording();
      if (!maxMillis) return dialogStatus("请先裁剪或移除片段",true);
      return beginRecording({
        maxMillis, importKind:"wav", referenceBudget:true,
        hint:"参考录音合计达到 12 秒后自动停止。",
        isActive:()=>form===session && dialog.open,
        restore:render,
        accept:take=>append(session,take)
      });
    } else if (host.demoFiles) {
      await run("选择音频文件",session=>host.demoFiles(async select=>{
        const file=await select("audio");
        if (!file || form!==session) return;
        const result=await upload(await VoiceInput.wave(file),"wav");
        append(session,lookup(result.id));
      }));
    } else if (preview) {
      uploadSession=form;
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
    if (!form || uploadSession!==form || !files.length) return;
    uploadSession=null;
    if (files.length+form.clips.length>6) return dialogStatus("每个音色最多使用 6 段录音",true);
    run("正在导入音频…",async session=>{
      const errors=[];
      for (const [i,file] of files.entries()) {
        if (form!==session) return;
        dialogStatus("正在导入 "+(i+1)+" / "+files.length,false);
        try {
          const wave=await VoiceInput.wave(file);
          if (form!==session) return;
          const result=await upload(wave,"wav");
          append(session,lookup(result.id));
        } catch (error) {
          errors.push(file.name+" · "+error.message);
        }
      }
      if (errors.length) throw new Error(errors.join("\n"));
    });
  };
  function importText() {
    const session=form;
    if (!preview) return run("选择参考文本",async ()=>{
      const result=await fileAction("pick",{kind:"txt"},"选择参考文本");
      if (!result.cancelled) putText(session,result.text);
    });
    if (host.demoFiles) return run("选择参考文本",()=>host.demoFiles(async select=>{
      const file=await select("text");
      if (file) putText(session,await VoiceInput.transcript(file));
    }));
    const picker=make("input");
    picker.type="file";
    picker.accept=".txt,text/plain";
    picker.onchange=()=>{
      if (form!==session || !picker.files.length) return;
      return run("正在导入文本…",async ()=>putText(session,await VoiceInput.transcript(picker.files[0])));
    };
    picker.click();
  }
  function putText(session,text) {
    if (form!==session) return;
    if (!text?.trim()) throw new Error("没有可用的参考文本");
    if (text.trim().length>260) throw new Error("参考文本最多 260 字，请先精简");
    session.transcript=text.trim();
    session.userText=true;
    session.review=false;
    render();
    get("ref-editor-text").scrollIntoView({block:"nearest"});
  }

  function clockTime(seconds) {
    return String(Math.floor(seconds/60)).padStart(2,"0")+":"+String(seconds%60).padStart(2,"0");
  }
  function recordingStatus(message,title="录制参考音频") {
    const panel=make("div",undefined,"ref-fields ref-record-status");
    panel.setAttribute("role","status");
    panel.append(host.icon("record"),make("p",message));
    modal(title,panel);
  }
  function showRecording(rec) {
    const panel=make("div",undefined,"ref-fields ref-recorder");
    const clock=make("div",undefined,"ref-clock");
    const time=make("output","00:00","ref-time");
    time.setAttribute("aria-label","录音时长");
    time.setAttribute("role","timer");
    const maxSeconds=rec.maxMillis/1000;
    const limit=make("span",rec.referenceBudget ? recordingBudget(rec.maxMillis) : "/ "+clockTime(maxSeconds));
    clock.append(time,limit);
    const progress=make("progress");
    progress.setAttribute("aria-label","录音进度");
    progress.max=maxSeconds;
    progress.value=0;
    const hint=rec.hint.replace("，","。\n");
    panel.append(clock,progress,make("p",hint));
    const footer=make("div",undefined,"ref-footer ref-recorder-actions");
    footer.append(button("取消录音",()=>endRecording(true)),
      actionButton("stop","停止录音",()=>endRecording(false),"voice-primary"));
    function draw(elapsed) {
      progress.value=elapsed;
      if (rec.referenceBudget && elapsed<maxSeconds) {
        const remaining=Math.min(rec.maxMillis,Math.ceil((rec.maxMillis-elapsed*1000)/100)*100);
        limit.textContent=recordingBudget(remaining);
      }
      const label=clockTime(Math.floor(elapsed));
      if (time.textContent!==label) time.textContent=label;
    }
    if (preview && rec.previewClock) {
      rec.previewClock(draw);
    } else {
      const start=performance.now();
      rec.timer=setInterval(()=>{
        const elapsed=Math.min(maxSeconds,(performance.now()-start)/1000);
        draw(elapsed);
        if (elapsed>=maxSeconds) endRecording(false,true);
      },100);
    }
    modal("正在录音",panel,footer);
  }
  async function beginRecording(options) {
    if (recording) throw new Error("请先结束当前录音");
    if (host.busy()) throw new Error("请等待当前文件操作完成");
    stopAudio();
    const rec={...options,maxMillis:options.maxMillis ?? options.maxSeconds*1000};
    recording=rec;
    host.status("");
    try {
      if (!preview) await api("recordStart",{maxMillis:rec.maxMillis});
      if (recording!==rec || rec.stopping) return;
      if (!rec.isActive() || document.hidden) return endRecording(true);
      rec.ready=true;
      showRecording(rec);
    } catch(error) {
      if (recording!==rec || rec.stopping) return;
      recording=null;
      if (rec.isActive()) host.status(error.message,true);
    }
  }
  function cancelOpening() {
    if (recording && !recording.ready) return endRecording(true);
  }
  async function endRecording(cancel,atLimit=false) {
    const rec=recording;
    if (!rec || rec.stopping) return;
    rec.stopping=true;
    clearInterval(rec.timer);
    if (!rec.ready) {
      if (!preview) await api("recordStop",{cancel:true}).catch(()=>{});
      if (recording===rec) recording=null;
      return;
    }
    const active=()=>dialog.open && rec.isActive();
    if (active()) recordingStatus(cancel?"正在取消…":"正在保存录音…",rec.title);
    try {
      let result;
      if (preview) {
        if (!cancel) result=await host.demoRecording.recording(rec.maxMillis);
      } else {
        result=await api("recordStop",{cancel,atLimit});
      }
      if (!active()) return;
      if (cancel) return rec.restore ? rec.restore() : dialog.close();
      const saved=preview ? await upload(result,rec.importKind) : result;
      if (!preview) await refresh();
      const take=lookup(saved?.id);
      if (!take) throw new Error("没有录到有效音频，请重新录制");
      if (active()) rec.accept(take,host.demoRecording?.text);
    } catch(error) {
      if (recording===rec) recording=null;
      if (active()) {
        if (rec.restore) rec.restore();
        else dialog.close();
        host.status(error.message,true);
      }
    } finally {
      if (recording===rec) recording=null;
    }
  }
  function exit() {
    if (!form && !recording) return;
    if (form?.busy) get("dialog-body").inert=false;
    uploadSession=null;
    form=null;stopAudio();endRecording(true);
  }
  function dismiss() {
    const standalone=!!form?.accept;
    exit();
    if (standalone) dialog.close();
    else back();
  }
  function stepBack() {
    if (recording) {
      endRecording(true);
      return true;
    }
    if (!form || !dialog.open) return false;
    if (form.busy) return false;
    if (dialog.querySelector(".ref-work-list,.wave-plot")) render();
    else dismiss();
    return true;
  }
  dialog.addEventListener("close",exit);
  window.addEventListener("pagehide",exit);
  document.addEventListener("visibilitychange",()=>{
    if (document.hidden && recording?.ready && !recording.previewClock) endRecording(false);
  });

  async function materialize(session) {
    if (form!==session) throw new Error("已退出编辑");
    if (total()<1000 || total()>maxReferenceMillis) throw new Error("录音总长需为 1 至 12 秒，请添加或裁剪音频");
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
    clip.setAttribute("role","group");
    clip.setAttribute("aria-label","片段 "+(index+1));
    heading.append(make("span",(index+1)+". "+caption));
    const tools=make("div",undefined,"ref-clip-tools");
    const session=form;
    if (form.clips.length>1) {
      for (const step of [-1,1]) {
        const move=button(step<0?"上移":"下移",()=>{
          form.clips.splice(index,1);
          form.clips.splice(index+step,0,take);
          changed(index+step);
        },"voice-link");
        move.disabled=!form.clips[index+step];tools.append(move);
      }
    }
    if (take.duration>=100 && take.duration<=60000) {
      const title=host.isDenoised(take) ? "恢复原声" : "降噪";
      tools.append(button(title,()=>run("正在切换音频…",async ()=>{
        const version=await host.alternateAudio(take);
        if (form!==session) return;
        await host.keepPlayback(clip,()=>{
          form.clips[index]=version;
          form.mix=null;
          render();
          return dialog.querySelectorAll(".ref-editor .ref-clip")[index];
        });
      },true),"voice-link"));
    }
    tools.append(button("裁剪",()=> {
      stopAudio();
      return trim(take,copy=>{
        if (form!==session) return;
        if (!copy) return render();
        form.clips[index]=copy;
        changed(index);
      });
    },"voice-link"),button("移除",()=>{
      form.clips.splice(index,1);changed(Math.min(index,form.clips.length-1));
    },"voice-link voice-delete"));
    clip.append(heading,player(take),tools);
    return clip;
  }
  function updateTranscription() {
    const control=get("ref-editor-asr");
    if (!control || !form) return;
    const length=total();
    const blocked=host.transcriptionBlockReason();
    const reason=!length ? "请先添加参考录音"
      : length<1000 || length>maxReferenceMillis ? "参考录音需合计 1 至 12 秒"
      : !host.canTranscribe() ? "中文识别暂不可用" : blocked;
    const hint=get("ref-editor-asr-hint");
    host.updateTranscriptionControl(control,hint,reason);
    // The empty textarea already tells users to add a recording.
    if (!length) hint.hidden=true;
  }
  function render() {
    stopAudio();
    if (!form) return;
    const scroll=dialog.querySelector(".ref-editor")?.scrollTop || 0;
    const {clips,row,accept}=form;
    const fields=make("div",undefined,"ref-fields ref-editor");
    const title=make("label","音色名称");
    const name=make("input");
    name.type="text";name.maxLength=20;name.value=form.name;
    name.placeholder="给这个声音起个名字";
    name.oninput=()=>{form.name=name.value;};
    title.append(name);
    const head=make("div",undefined,"ref-heading ref-audio-title");
    const length=total();
    const info=make("output","合计 "+seconds(length));
    const invalid=length<1000 || length>maxReferenceMillis;
    if (clips.length && invalid) info.className="visual-error";
    head.append(make("strong","参考音频"));
    if (clips.length) head.append(make("small",clips.length+" / 6 段"));
    if (!accept) fields.append(title);
    const budget=make("p",clips.length>=6 ? "已添加 6 段，请先移除一段" : recordingBudget(remainingRecording()),"ref-record-budget");
    budget.id="ref-record-budget";
    const durations=make("div",undefined,"ref-durations");
    if (clips.length) durations.append(info);
    durations.append(budget);
    head.append(durations);
    fields.append(head,shortcuts(input));
    clips.forEach((take,index)=>fields.append(clipCard(take,index)));
    if (clips.length && invalid) fields.append(make("p",length>maxReferenceMillis?"请裁剪或移除片段，合计不超过 12 秒。":"请再添加录音，合计至少 1 秒。","visual-error"));
    if (clips.length>1 && !invalid) {
      if (form.mix) {
        const combined=player(form.mix);
        combined.id="ref-mix-player";
        const mix=make("div",undefined,"ref-mix");
        mix.append(make("strong","合并试听"),combined);
        fields.append(mix);
      } else fields.append(actionButton("play","合并试听",async ()=>{
        const session=form;
        await run("正在合并…",()=>materialize(session));
        if (session!==form || !session.mix) return;
        render();
        const combined=get("ref-mix-player");
        combined.scrollIntoView({block:"nearest"});
        combined.querySelector("button").click();
      },"ref-preview"));
    }
    const line=make("div",undefined,"ref-heading ref-text-title");
    const script=make("div",undefined,"ref-script");
    const tools=make("div",undefined,"ref-script-tools");
    const text=make("textarea");text.rows=3;text.maxLength=260;text.id="ref-editor-text";
    text.value=form.transcript;
    const count=make("output",text.value.length+" / "+text.maxLength);
    count.htmlFor.add(text.id);
    text.placeholder=clips.length ? "按录音顺序填写原话" : "请先添加参考录音";
    const review=make("p","录音片段已调整，请核对原话。","visual-error");
    review.hidden=!form.review;
    text.oninput=()=>{
      form.transcript=text.value;
      form.userText=!!text.value.trim();
      form.review=false;
      review.hidden=true;
      count.textContent=text.value.length+" / "+text.maxLength;
    };
    const label=make("label","参考文本");label.htmlFor=text.id;
    const recognize=actionButton("voice","自动转录",()=>run("正在转录…",async session=>{
      const mix=await materialize(session);
      if (session===form) putText(session,await transcribe(mix));
    }));
    recognize.id="ref-editor-asr";
    const asrHint=make("p",undefined,"asr-hint");
    asrHint.id="ref-editor-asr-hint";
    asrHint.setAttribute("role","status");
    asrHint.hidden=true;
    recognize.setAttribute("aria-describedby",asrHint.id);
    line.append(label);
    tools.append(actionButton("file","导入 TXT",importText),recognize,count);
    script.append(text,tools);
    fields.append(line,script,asrHint,review);
    const footer=make("div",undefined,"ref-footer");
    const submit=button(accept?"使用参考录音":"保存音色",async ()=>{
      const title=name.value.trim();
      if (!accept && !title) {
        dialogStatus("请填写音色名称",true);name.focus();return;
      }
      const current=form;
      let selected;
      await run(accept?"正在准备参考录音…":"正在保存…",async session=>{
        const mix=await materialize(session);
        if (session!==form) return;
        if (accept) {
          selected=mix;
          return;
        }
        await save(row,{id:mix.id,name:title,transcript:text.value.trim(),hidden:row?.hidden??false,
          clips:clips.map(clip=>clip.id)});
        if (session===form) form=null;
      });
      if (selected && current===form && dialog.open) {
        // The phone shares one dialog. Let its close handlers finish before the caller can reuse it.
        const closed=new Promise(resolve=>dialog.addEventListener("close",resolve,{once:true}));
        dialog.close();
        await closed;
        return accept(selected,text.value.trim());
      }
    },"voice-primary");
    submit.disabled=invalid;
    footer.append(button("取消",dismiss),submit);
    if (form.tools) modal("整段音色设置",form.tools,fields,footer);
    else if (accept) modal("编辑参考录音",fields,footer);
    else modal(row?"编辑音色":"新建音色",fields,footer);
    updateTranscription();
    dialog.scrollTop=0;
    fields.scrollTop=scroll;
  }
  return {
    open,openReference,exit,stepBack,beginRecording,cancelOpening,updateTranscription,
    get canSwitchPreview() {
      return !form && preview && recording && !recording.stopping;
    }
  };
};
