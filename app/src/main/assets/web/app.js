(() => {
  "use strict";
  const root = document.querySelector("#phoneApp");
  const get = id => root.querySelector("#" + id);
  const preview = !!root.closest("#phoneFrame");
  let speakers = [];
  let voiceLibrary = {lite:[], dots:[]};
  let savingVoices = false;
  const presets = [
    ["自然连贯", 100, ""], ["轻快口播", 115, "轻快自然"],
    ["开箱体验", 112, "略带惊喜"], ["科技新品", 120, "自信、清晰"],
    ["好物分享", 108, "亲切、真诚"], ["沉稳讲解", 92, "沉稳从容"]
  ];
  const defaults = {text:"", dots:false, fireVoice:false, voice:0, style:"", speed:100, preset:0, refId:"", transcript:""};
  const examples = [
    ["清亮女声","年轻女声，音色明亮，语气亲切，语速轻快。"],
    ["沉稳男声","成熟男声，声音低沉厚实，语气沉稳，吐字清晰。"],
    ["温柔旁白","柔和的女声，轻声讲述，语速稍慢，带一点笑意。"]
  ];
  const titles = {compose:"即声配音",design:"音色设计",clone:"声音克隆",works:"我的作品",models:"本地模型"};
  const studio = {design:{description:examples[0][1],text:""},clone:{refId:"",transcript:"",text:""}};
  const isStudio = key => key==="design" || key==="clone";
  const takeSection = take => isStudio(take?.kind) && !take.fireVoice ? take.kind : "compose";
  const fireReady = () => !!models[2]?.installed;
  const snapshot = () => ({...draft, voice:Math.max(0,draft.voice), ...studio});
  let cloneTranscription = "", fileTarget = "";
  let draft = {...defaults}, takes = [], models = [], page = "compose", job = "";
  let section = "compose", showAll = false;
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
        method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(payload),
        keepalive:action==="draft"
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
    if (dialog.open) dialogStatus(message,error);
  }
  function dialogStatus(message,error) {
    const inline=get("dialog-status");
    inline.hidden=!message;
    inline.textContent=message;
    inline.classList.toggle("visual-error",error);
  }
  function updateJobButton() {
    const run = get("generate");
    run.hidden = page !== "compose" && !isStudio(page) && !job;
    const missing = (isStudio(page) || (page==="compose" && draft.fireVoice)) && !fireReady();
    const noVoice = page==="compose" && !usesReference() && draft.voice<0;
    run.disabled = working || (!job && (noVoice || (missing && (preview || !models[2]))));
    run.textContent = job ? "取消处理" : missing ? (preview ? "本机模型未就绪" :
      models[2] ? "导入 FireRedTTS3 模型" : "需要 64 位 ARM 手机") :
      page==="design" ? "生成音色试听" : page==="clone" ? "生成克隆配音" : "生成整段配音";
    get("clone-asr").disabled=working || !!job || !studio.clone.refId;
  }
  function stopAudio() {
    audio.pause();
    if (activePlayer) activePlayer.play.textContent = "播放";
    activePlayer = null;
    audio.removeAttribute("src");
    audio.load();
  }
  function showPage(next, {parent=section, all=false, pickFor=false}={}) {
    if (!Object.prototype.hasOwnProperty.call(titles,next)) return;
    flushDraft();
    if (dialog.open) dialog.close();
    stopAudio();
    page = next;
    const nested = next==="works" || next==="models";
    section = nested ? parent : next;
    referencePick = pickFor;
    showAll = all || !!referencePick;
    for (const key of Object.keys(titles)) get(key+"-page").hidden = key !== next;
    for (const item of root.querySelectorAll("[data-page]")) {
      if (item.dataset.page === section) item.setAttribute("aria-current","page");
      else item.removeAttribute("aria-current");
    }
    get("page-title").textContent = referencePick ? "选择参考录音" : titles[next];
    root.querySelector(".voice-logo").hidden = nested;
    get("open-works").hidden = get("open-models").hidden = nested;
    get("section-back").hidden = !nested;
    get("section-scope").hidden = !nested || !!referencePick;
    if (nested) {
      const label = next==="works" ? "作品" : "模型";
      get("show-current").textContent = (section==="compose" ? "配音" : titles[section])+label;
      get("show-all").textContent = "全部"+label;
      pressed(get("section-scope"),showAll ? 1 : 0);
    }
    get("import-wave").hidden = next !== "works" || !!referencePick;
    get("studio-model").hidden=!isStudio(next);
    if (isStudio(next)) paintStudio();
    root.querySelector(".voice-content").scrollTop = 0;
    if (next === "compose") paintCompose();
    if (next === "works") paintWorks();
    if (next === "models") paintModels();
    updateJobButton();
  }
  let saving=Promise.resolve();
  function saveDraft() {
    clearTimeout(pendingTimer);
    pendingTimer=0;
    const values=JSON.parse(JSON.stringify(snapshot()));
    saving=saving.catch(()=>{}).then(()=>api("draft",values));
    return saving;
  }
  function flushDraft() {
    if (pendingTimer) saveDraft().catch(error=>status(error.message,true));
  }
  function queueSave() {
    clearTimeout(pendingTimer);
    pendingTimer = setTimeout(flushDraft,180);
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
  function studioField(id,kind,key) {
    const input=get(id);
    input.value=studio[kind][key];
    const count=get(id+"-count");
    if (count) count.textContent=input.value.length+" / "+input.maxLength;
    if (id==="description") pressed(get("design-presets"),examples.findIndex(e=>e[1]===input.value));
  }
  function paintStudio() {
    const info=get("studio-model-info");
    info.textContent=fireReady() ? (preview ? "本机 CPU 运行，作品仅保存在电脑上。" : "已导入，可离线使用。") :
      preview ? "请检查共享模型仓库和本机 audio.cpp 引擎。" :
        "两项功能共用一个模型。请选择 fireredtts3-instruct-q8_0.gguf。";
    studioField(page+"-text",page,"text");
    if (page==="design") {
      studioField("description","design","description");
      return;
    }
    const ref=takes.find(t=>t.id===studio.clone.refId);
    get("saved-clone").hidden=!voiceLibrary.dots.some(row=>!row.hidden);
    get("clone-label").textContent=ref ? ref.text :
      "选一段 1 至 12 秒、只有一人说话的清晰录音。请使用本人或已获授权的声音。";
    get("clone-player").replaceChildren(...(ref ? [player(ref)] : []));
    get("clear-clone").hidden=!ref;
    get("import-clone").textContent=ref?"更换 WAV":"导入 WAV";
    get("clone-asr").hidden=!ref;
    studioField("clone-transcript","clone","transcript");
  }
  function restoreStudio(kind, settings) {
    for (const key of Object.keys(studio[kind])) {
      if (typeof settings?.[key]==="string") studio[kind][key]=settings[key];
    }
    if (kind==="clone" && studio.clone.refId && !takes.some(t=>t.id===studio.clone.refId)) {
      studio.clone.refId="";studio.clone.transcript="";
      status("原参考录音已删除，请重新选择。",true);
    }
  }
  function paintCompose() {
    const selected = takes.find(t => t.id === draft.refId);
    get("script").value = draft.text;
    scriptCount();
    paintVoiceOptions();
    get("rhythm-card").hidden=draft.fireVoice;
    const fire=get("fire-reference");
    fire.hidden=!draft.fireVoice;
    if (draft.fireVoice) {
      get("fire-summary").textContent=!fireReady() ? "需要 FireRedTTS3 或 DotTTS 模型" :
        !draft.transcript.trim() ? "FireRed 需要参考文本，请编辑音色" : "FireRedTTS3 · 每次最多 80 字";
    }
    const play=get("fire-player");
    if (play.dataset.id!==(draft.fireVoice && selected ? selected.id : "")) {
      stopAudio();
      play.replaceChildren(...(draft.fireVoice && selected ? [player(selected)] : []));
      play.dataset.id=draft.fireVoice && selected ? selected.id : "";
    }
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
    get("speed-value").textContent = draft.speed + "%";
    get("style-hint").textContent = hasEdit() ? "语气与语速由 DotTTS Edit 分步生成。" :
      draft.dots ? "导入 DotTTS Edit 后可调整语气和语速。" : "预设调整合成语速。";
  }
  async function updateState() {
    const data = await api("state");
    models = data.models;
    takes = data.takes;
    return data;
  }
  async function initialize() {
    const data = await updateState();
    speakers = data.speakers || ["女声 1", "女声 2", "男声 1", "男声 2"];
    voiceLibrary.lite = data.voiceLibrary?.lite ?? speakers.slice(0,4).map((name,id)=>({id,name,hidden:false}));
    voiceLibrary.dots = (data.voiceLibrary?.dots || []).filter(row=>takes.some(t=>t.id===row.id));
    const {design,clone,pause:legacyPause,...compose}=data.draft;
    draft = {...defaults,...compose};
    restoreStudio("design",design);
    restoreStudio("clone",clone);
    if (draft.dots && !models[0]?.installed) {
      draft.dots=false;
      draft.fireVoice=!!draft.refId;
    }
    if (draft.dots) draft.fireVoice=false;
    if (!voiceLibrary.lite.some(v=>v.id===draft.voice && !v.hidden)) {
      draft.voice = voiceLibrary.lite.find(v=>!v.hidden)?.id ?? -1;
    }
    if ((draft.fireVoice && !draft.refId) || (draft.refId && !takes.some(t => t.id === draft.refId))) {
      draft.fireVoice=false;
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
  function scriptCount() {
    const limit=draft.fireVoice ? 80 : 1500;
    get("script-count").textContent=draft.text.length+" / "+limit;
    get("script-count").classList.toggle("visual-error",draft.text.length>limit);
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
    const visible = showAll ? takes : takes.filter(take=>takeSection(take)===section);
    if (!visible.length) {
      const empty = make("section",undefined,"voice-card voice-empty");
      empty.append(make("h2","还没有"+(showAll ? "作品" : get("show-current").textContent)),
        make("p",takes.length ? "切换到「全部作品」可查看其他页面生成的录音。" : "生成或导入 WAV 后，可在这里播放、裁剪和转录。"));
      list.append(empty);
      return;
    }
    for (const take of visible) {
      const card = make("section",undefined,"voice-card");
      card.dataset.takeId = take.id;
      const date = new Date(take.time).toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
      card.append(make("h2",take.text.slice(0,64) || "语音作品","take-title"),
                  make("p",[date,take.name,take.speed ? take.speed+"%" : ""].filter(Boolean).join(" · ")),
                  player(take));
      const actions = make("div",undefined,"voice-options");
      if (referencePick) {
        if (validReference(take)) actions.append(button("用作参考音色",() => setReference(take,referencePick)));
        else if (take.duration>12000) actions.append(button("先裁剪到 12 秒内",()=>trim(take)));
        else actions.append(make("p","不足 1 秒，无法用作参考"));
      }
      else actions.append(button("导出",() => exportTake(take)),button("裁剪",() => trim(take)),
        button("转录",() => startJob("asr",{id:take.id})),button("更多",() => more(take)));
      card.append(actions);
      if (!referencePick && take.kind==="design") {
        if (validReference(take)) card.append(button("用此音色克隆",()=>setReference(take,"clone"),"studio-use"));
        else card.append(make("p",take.duration>12000 ? "裁剪到 12 秒以内后可用于克隆。" : "参考录音至少需要 1 秒。"));
      }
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
  function usesReference() {return draft.dots || draft.fireVoice;}
  function selectedVoiceId() {return usesReference() ? draft.refId : draft.voice;}
  function currentVoices() {return usesReference() ? voiceLibrary.dots : voiceLibrary.lite;}
  function selectVoice(row) {
    stopAudio();
    if (typeof row?.id==="string") {
      if (!draft.dots && models[0]?.installed) {
        draft.dots=true;
        draft.speed=100;draft.style="";draft.preset=0;
      }
      draft.fireVoice=!draft.dots;
      draft.refId=row.id;
      draft.transcript=row.transcript || "";
    } else {
      if (draft.dots) {draft.style="";draft.speed=100;draft.preset=0;}
      draft.dots=false;draft.fireVoice=false;
      draft.refId="";draft.transcript="";
      draft.voice=row?.id ?? -1;
    }
    paintCompose();
    updateJobButton();
    queueSave();
  }

  function paintVoiceOptions() {
    for (const key of ["lite","dots"]) {
      const options=get(key==="lite"?"voice-options":"personal-options");
      const visible=voiceLibrary[key].filter(row=>!row.hidden);
      options.replaceChildren();
      options.hidden=key==="dots" ? !visible.length : draft.dots || (!visible.length && draft.fireVoice);
      for (const row of visible) {
        const choice=button(row.name,()=>selectVoice(row));
        choice.setAttribute("aria-pressed",String(row.id===selectedVoiceId()));
        if (row.name.length>4) choice.classList.add("long-name");
        choice.title=row.name;
        options.append(choice);
      }
      if (key==="lite" && !usesReference() && !visible.some(row=>row.id===draft.voice)) {
        options.append(make("p",draft.voice<0?"请在设置中添加或显示音色。":"本次使用作品音色 · "+speakers[draft.voice]));
      }
    }
  }

  async function saveVoices(rows, selected, sorting=false, key="lite") {
    if (savingVoices) throw new Error("正在保存，请稍候");
    const next={...voiceLibrary,[key]:rows};
    if (JSON.stringify(next).length>19000) throw new Error("保存的音色过多，请先移除不用的音色");
    savingVoices=true;
    const body=get("dialog-body");
    try {
      body.inert=true;
      await api("voiceLibrary",next);
      voiceLibrary=next;
      if (selected===null && key==="dots" && draft.dots) {
        draft.refId="";draft.transcript="";queueSave();paintCompose();
      } else if (selected!==undefined) selectVoice(selected);
      else paintVoiceOptions();
      if (dialog.open) {
        openVoiceSettings(sorting,key);
        if (selected) dialog.querySelector('.voice-name[aria-pressed="true"]')?.scrollIntoView({block:"nearest"});
      }
    } finally {
      body.inert=false;savingVoices=false;
    }
  }

  const editor=createReferenceEditor({
    get,make,button,modal,preview,player,stopAudio,dialogStatus,api,fileAction,trim,referenceText,
    upload:uploadWave, refresh:updateState, takes:()=>takes, busy:()=>job || working,
    dots:()=>models[0]?.installed, back:()=>openVoiceSettings(false,"dots"),
    transcribe:take=>new Promise((resolve,reject)=>{
      if (job || working) return reject(new Error("请等当前任务完成"));
      editorASR={resolve,reject};
      startJob("asr",{id:take.id}).catch(error=>{editorASR=null;reject(error);});
    }),
    save:async (row,item)=>{
      const rows=voiceLibrary.dots;
      if (rows.some(v=>v!==row && v.name===item.name)) throw new Error("已有同名音色，请换个名称");
      if (rows.some(v=>v!==row && v.id===item.id)) throw new Error("请直接编辑已保存的这段录音");
      const updated=row ? rows.map(v=>v===row?item:v) : [...rows,item];
      await saveVoices(updated,!item.hidden && (!row || row.id===selectedVoiceId()) ? item : undefined,false,"dots");
    }
  });
  let editorASR=null;

  function editVoice(row) {
    const rows=voiceLibrary.lite;
    const sources=speakers.map((name,id)=>({name,id})).filter(source=>source.id===row?.id || !rows.some(v=>v.id===source.id));
    const name=make("input");
    name.type="text";name.maxLength=20;
    name.placeholder="输入音色名称";
    name.value=row?.name || "";
    const nameLabel=make("label","音色名称");
    nameLabel.append(name);
    const sourceLabel=make("label","基础音色");
    const source=make("select");
    sources.forEach((item,i)=>source.add(new Option(item.name,String(i))));
    source.selectedIndex=Math.max(0,sources.findIndex(item=>item.id===row?.id));
    sourceLabel.append(source);
    let suggested="";
    source.onchange=()=>{
      const item=sources[source.selectedIndex];
      if (item && !row && (!name.value || name.value===suggested)) {
        suggested=item.name;
        name.value=suggested;
      }
    };
    source.onchange();
    const fields=[];
    if (sources.length) {
      fields.push(sourceLabel,nameLabel);
      fields.push(button("保存",async ()=>{
        const title=name.value.trim();
        if (!title || rows.some(v=>v!==row && v.name===title)) {
          dialogStatus(title ? "已有同名音色，请换个名称" : "请填写音色名称",true);
          name.focus();
          return;
        }
        const item={id:sources[source.selectedIndex].id,name:title,hidden:row?.hidden ?? false};
        const updated=row ? rows.map(v=>v===row ? item : v) : [...rows,item];
        await saveVoices(updated,!row || selectedVoiceId()===row.id ? item : undefined);
      },"voice-primary"));
    } else fields.push(make("p","全部内置音色均已添加。"));
    if (!row) fields.push(button("用录音创建音色",()=>editor.open(),"voice-link"));
    fields.push(button("取消",()=>openVoiceSettings(false,"lite")));
    modal(row?"编辑音色":"添加音色",...fields);
    dialog.scrollTop=0;
  }

  function openVoiceSettings(sorting=false,key=usesReference()?"dots":"lite") {
    stopAudio();
    const personal=key==="dots";
    const rows=voiceLibrary[key];
    const scroll=dialog.open ? dialog.querySelector(".voice-library-list")?.scrollTop : undefined;
    const tabs=make("div",undefined,"ref-tabs");
    for (const [id,name] of [["lite","内置音色"],["dots","我的音色"]]) {
      const tab=button(name,()=>openVoiceSettings(false,id));
      tab.setAttribute("aria-pressed",String(key===id));
      if (voiceLibrary[id].length) tab.append(make("span",voiceLibrary[id].length));
      tab.setAttribute("aria-label",name);tabs.append(tab);
    }
    const tools=make("div",undefined,"voice-library-tools");
    const sort=button(sorting ? "完成排序" : "排序",()=>openVoiceSettings(!sorting,key),"voice-link");
    sort.disabled=rows.length<2;
    tools.append(make("span",personal ? "参考录音" : "轻量中文"),sort);
    if (!sorting) tools.append(button("添加音色",()=>personal ? editor.open() : editVoice(),"voice-add"));
    const list=make("div",undefined,"voice-library-list");
    if (!rows.length) list.append(make("p",personal?"上传录音、现场录制，或从作品选一段人声。":"点击「添加音色」选择内置声音。"));
    rows.forEach((row,index)=>{
      const current=row.id===selectedVoiceId();
      const line=make("div",undefined,"voice-library-row");
      line.setAttribute("role","group");line.setAttribute("aria-label",row.name);
      const choice=button(row.name,()=>{
        selectVoice(row);
        openVoiceSettings(false,key);
      },"voice-name");
      choice.setAttribute("aria-pressed",String(current));
      choice.disabled=row.hidden || sorting;
      if (sorting && !row.hidden) choice.setAttribute("aria-disabled","true");
      line.append(choice);
      if (sorting) {
        for (const step of [-1,1]) {
          const dest=index+step;
          const move=button(step<0?"上移":"下移",async ()=>{
            const order=rows.slice();
            order.splice(index,1);order.splice(dest,0,row);
            await saveVoices(order,undefined,true,key);
            dialog.querySelectorAll(".voice-library-row")[dest]?.scrollIntoView({block:"nearest"});
          });
          move.disabled=dest<0 || dest>=rows.length;line.append(move);
        }
      } else {
        const next=rows.find(v=>v!==row && !v.hidden);
        const fallback=current ? next || (draft.fireVoice && voiceLibrary.lite.find(v=>!v.hidden)) || null : undefined;
        line.append(button(row.hidden?"显示":"隐藏",()=>{
          const updated=rows.map(v=>v===row ? {...row,hidden:!row.hidden} : v);
          const selected=row.hidden && (current || (!usesReference() && draft.voice<0)) ? row : fallback;
          return saveVoices(updated,selected,false,key);
        },"voice-link"),button("编辑",()=>personal ? editor.open(row) : editVoice(row),"voice-link"),button("删除",()=>{
          modal("删除音色",make("p","从音色列表删除「"+row.name+"」？录音和已生成的作品会保留。"),
            button("确认删除",()=>saveVoices(rows.filter(v=>v!==row),fallback,false,key),"voice-delete"),
            button("取消",()=>openVoiceSettings(false,key)));
        },"voice-link voice-delete"));
      }
      list.append(line);
    });
    const actions=sorting ? [tools,list] : [editor.shortcuts(action=>editor.open(null,action)),tabs,tools,list];
    if (!sorting) actions.push(button("管理配音模型",()=>showPage("models"),"voice-link ref-models"));
    modal("整段音色设置",...actions);
    dialog.scrollTop=0;
    if (scroll!==undefined) list.scrollTop=scroll;
    else list.querySelector('.voice-name[aria-pressed="true"]')?.scrollIntoView({block:"nearest"});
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
    } catch (error) {
      status("");
      throw error;
    } finally { working = false; updateJobButton(); }
  }
  function more(take) {
    const items = [];
    if (take.fireVoice) items.push(button("加载配音设置",()=>{
      if (!takes.some(t=>t.id===take.refId)) throw new Error("原参考录音已删除");
      Object.assign(draft,{text:take.text,dots:false,fireVoice:true,refId:take.refId,transcript:take.transcript});
      queueSave();showPage("compose");status("已加载配音设置");
    }));
    else if (isStudio(take.kind)) items.push(button("加载"+titles[take.kind]+"设置",()=>{
      status("已加载"+titles[take.kind]+"设置");
      restoreStudio(take.kind,take);
      queueSave();showPage(take.kind);
    }));
    if (take.speed) items.push(button("加载配音设置",() => {
      if (take.dots && (!models[0]?.installed || ((take.speed !== 100 || take.style) && !models[1]?.installed)))
        throw new Error("请先导入作品使用的 DotTTS 模型");
      draft = {...defaults,...take};
      delete draft.id; delete draft.duration; delete draft.time; delete draft.name; delete draft.pause;
      if (draft.refId && !takes.some(t => t.id === draft.refId)) {
        draft.refId = ""; draft.transcript = "";
        status("原参考音频已删除，请重新选择。",true);
      } else status("已加载配音设置");
      queueSave(); showPage("compose");
    }));
    if (take.speed || isStudio(take.kind)) items.push(button("复制台词",async () => {
      if (preview) await navigator.clipboard.writeText(take.text);
      else await api("copy",{text:take.text});
      status("已复制台词");
    }));
    if (validReference(take)) items.push(button("用于声音克隆",()=>setReference(take,"clone")));
    if (models[0] && !models[0].deviceOnly) items.push(button("设为参考音色",() => setReference(take)));
    items.push(button("音频分析",async () => {
      const result = await api("analyze",{id:take.id});
      modal("音频分析",make("p",result.text));
    }),button("删除作品",() => confirmAction("删除作品","确定删除这段音频和配音设置？",async () => {
      stopAudio();
      await fileAction("delete",{id:take.id},"正在删除");
      voiceLibrary.dots = voiceLibrary.dots.filter(row=>row.id!==take.id);
      if (draft.refId === take.id) { draft.refId = ""; draft.transcript = ""; draft.fireVoice=false; queueSave(); }
      if (studio.clone.refId === take.id) { studio.clone.refId="";studio.clone.transcript="";queueSave(); }
      paintWorks(); status("作品已删除");
    })));
    modal("作品操作",...items);
  }
  async function trim(take,returnToEditor) {
    stopAudio();
    if (take.duration < 200) throw new Error("音频过短");
    const slider = (name,value) => {
      const label = make("label",name);
      const range = make("input");
      range.type = "range"; range.min=0; range.max=take.duration; range.value=value;
      label.append(range);
      return {label,range};
    };
    const start=slider("起点",0), end=slider("终点",returnToEditor ? Math.min(12000,take.duration) : take.duration);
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
      button(returnToEditor?"应用裁剪":"另存为作品",async () => {
        const from=Number(start.range.value),to=Number(end.range.value);
        if (to-from<100) throw new Error("请保留至少 0.1 秒音频");
        if (returnToEditor && to-from>12000) throw new Error("请将录音裁剪到 12 秒以内");
        stopAudio();
        const result=await fileAction("trim",{id:take.id,start:from,end:to},"正在裁剪");
        if (returnToEditor) return returnToEditor(takes.find(t=>t.id===result.id));
        showSavedWave(); status("裁剪已另存");
      },"voice-primary"),...(returnToEditor?[button("取消",()=>returnToEditor(null))]:[]));
    dialog.scrollTop=0;
    update();
    peaks=(await api("peaks",{id:take.id})).peaks;
    update();
  }
  function validReference(take) { return take && take.duration>=1000 && take.duration<=12000; }
  function referenceText(take) {
    return (take.speed || isStudio(take.kind)) && take.text.length<=260 ? take.text : "";
  }
  function setReference(take,target="compose") {
    if (!validReference(take)) throw new Error("请选择或裁剪为 1 至 12 秒的参考音频");
    const text=referenceText(take);
    if (target==="clone") {
      studio.clone.refId=take.id;studio.clone.transcript=text;
      queueSave();showPage("clone");
      if (!job) status("");
      return;
    }
    if (!models[0]?.installed) { status("请先导入 MeanFlow 模型"); showPage("models",{parent:"compose"}); return; }
    if (!draft.dots) switchEngine(true);
    draft.refId=take.id; draft.transcript=text;
    queueSave(); showPage("compose");
  }
  function showSavedWave() {
    // Imported and trimmed WAVs have no studio kind. Keep them visible, including in the reference picker.
    showPage("works",{all:showAll || isStudio(section),pickFor:referencePick});
  }
  async function pick(kind) {
    if (job || working) throw new Error("请等当前任务完成");
    const model=["mf","edit","fire"].includes(kind);
    const target=page;
    if (preview) {
      if (model) throw new Error("模型导入请在安卓端操作");
      fileMode=kind;fileTarget=target;
      get("browser-wave").click();
      return;
    }
    const outcome=await fileAction("pick",{kind},model?"选择模型后将复制并校验文件，请稍候":"等待文件选择");
    if (outcome.cancelled) return;
    if (kind === "ref") setReference(takes.find(t=>t.id===outcome.id),target);
    else if (kind === "wav") showSavedWave();
    else { showPage(target,{all:showAll}); status("模型导入完成"); }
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
    draft.dots=dots; draft.fireVoice=false;draft.style=""; draft.speed=100; draft.preset=0;
    if (!dots) {draft.refId="";draft.transcript="";}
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
    const composition = showAll || section==="compose";
    if (composition) add("轻量中文","内置","Kokoro · 约 129 MB\n可选 "+speakers.length+" 种中文音色，支持调整合成语速。",
      button(usesReference()?"使用轻量配音":"当前使用中",()=>switchEngine(false)));
    if (composition || section==="clone") add("中文转录","内置","Zipformer · 约 26 MB\n用于录音原话识别和作品转录。");
    for (const [i,model] of models.entries()) {
      if (i===2 ? !showAll && !isStudio(section) && !voiceLibrary.dots.length && !draft.fireVoice : !composition) continue;
      const buttons=[];
      if (i===2 && model.installed) {
        buttons.push(button("音色设计",()=>showPage("design")),button("声音克隆",()=>showPage("clone")));
      }
      if (model.deviceOnly) {
        const unavailable=button("请在 Android 端导入",()=>{});
        unavailable.disabled=true;
        buttons.push(unavailable);
      } else if (!model.installed && !preview) buttons.push(button("从手机导入",()=>pick(["mf","edit","fire"][i])));
      else if (model.installed && !preview) {
        if (i===0) buttons.push(button(draft.dots?"当前使用中":"使用 DotTTS",()=>switchEngine(true)));
        buttons.push(button("移除模型",()=>{
          confirmAction("移除模型","移除应用里的模型文件，已生成的作品保留。",async ()=>{
            await fileAction("removeModel",{index:i},"正在移除模型");
            if (i!==2 && draft.dots) {
              if (i===0) {draft.dots=false;draft.fireVoice=!!draft.refId;}
              draft.speed=100; draft.style=""; draft.preset=0; queueSave();
            }
            paintModels();
          });
        }));
      }
      const state=model.installed ? (preview?"本机可用":"已导入") : preview&&!model.deviceOnly?"未就绪":"可选";
      add(model.name,state,["约 2.97 GB · 原声合成与参考音色克隆","约 2.96 GB · 语气与语速编辑，需要 MeanFlow",
        "约 4.15 GB · 音色设计和声音克隆共用\nfireredtts3-instruct-q8_0.gguf"][i],...buttons);
    }
    if (preview && composition) list.append(make("p","浏览器使用本机开发服务，作品独立保存。DotTTS 导入在 Android 端验证。"));
  }
  async function startJob(kind,data) {
    if (job || working) throw new Error("请等当前任务完成");
    working=true;updateJobButton();status("正在准备…");
    try {
      job=(await api("start",{kind,data})).id;
      cloneTranscription=kind==="asr" && page==="clone" ? data.id : "";
    }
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
      if (editorASR) {
        const request=editorASR;
        editorASR=null;
        status("");
        if (update.state==="transcribed") request.resolve(update.info);
        else request.reject(new Error(update.info || "转录失败"));
        return;
      }
      if (update.state==="ok") {
        await updateState();
        showPage("works",{parent:takeSection(takes[0])});
      }
      if (update.state==="transcribed") {
        const text=make("textarea",update.info);text.rows=5;text.setAttribute("aria-label","转录文本");
        if (cloneTranscription) {
          const id=cloneTranscription;
          status("");
          modal("核对录音原话",text,button("填入录音原话",()=>{
            if (studio.clone.refId!==id) throw new Error("参考录音已变更，请重新转录");
            if (!text.value.trim() || text.value.length>260) throw new Error("原话需要 1 至 260 字");
            studio.clone.transcript=text.value.trim();queueSave();showPage("clone");
          }));
          return;
        }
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
    if (!job && !working) status("");
    showPage(item.dataset.page);
  };
  window.addEventListener("preview-action",async event=>{
    await ready;
    if (!job && !working) status("");
    showPage(event.detail);
  });
  examples.forEach(([name,description])=>get("design-presets").append(button(name,()=>{
    studio.design.description=description;studioField("description","design","description");queueSave();
  })));
  for (const [id,kind,key] of [["description","design","description"],["design-text","design","text"],
      ["clone-transcript","clone","transcript"],["clone-text","clone","text"]]) {
    get(id).oninput=event=>{
      studio[kind][key]=event.target.value;
      studioField(id,kind,key);queueSave();
    };
  }
  for (const kind of ["design","clone"]) attach(kind+"-script",()=>{
    if (!draft.text.trim()) throw new Error("请先在配音页输入台词");
    if (draft.text.length>80) throw new Error("整段台词超过 80 字，请选取一段粘贴");
    studio[kind].text=draft.text;studioField(kind+"-text",kind,"text");queueSave();status("");
  });
  attach("example-text",()=>{
    studio.design.text="大家好，今天我们一起试试这款手机。";
    studioField("design-text","design","text");queueSave();status("");
  });
  attach("studio-model-link",()=>showPage("models"));
  attach("import-clone",()=>pick("ref"));
  attach("choose-clone",()=>showPage("works",{pickFor:"clone"}));
  attach("saved-clone",()=>{
    const voices=voiceLibrary.dots.filter(row=>!row.hidden);
    modal("我的音色",...voices.map(row=>button(row.name,()=>{
      studio.clone.refId=row.id;studio.clone.transcript=row.transcript;
      queueSave();dialog.close();paintStudio();
    })));
  });
  attach("clear-clone",()=>{
    stopAudio();studio.clone.refId="";studio.clone.transcript="";queueSave();paintStudio();
  });
  attach("clone-asr",()=>startJob("asr",{id:studio.clone.refId}));
  presets.forEach(([name,speed,tone],i)=>get("presets").append(button(name,()=>{
    draft.speed=speed;draft.style=hasEdit()?tone:"";draft.preset=i;
    queueSave();paintCompose();
  })));
  get("script").oninput=event=>{
    changeDraft("text",event.target.value);scriptCount();
  };
  get("reference-text").oninput=event=>changeDraft("transcript",event.target.value);
  get("style").oninput=event=>{changeDraft("style",event.target.value,true);pressed(get("presets"),-1);};
  get("speed").oninput=event=>{
    changeDraft("speed",Number(event.target.value),true);
    get("speed-value").textContent=event.target.value+"%";
    pressed(get("presets"),-1);
  };
  attach("generate",async ()=>{
    if (job) { await api("cancel",{id:job}); return; }
    const kind=page;
    const form=isStudio(kind) ? {...studio[kind]} : {...draft};
    if (kind==="compose") {
      form.voice = Math.max(0,draft.voice);
      form.voiceName = currentVoices().find(row=>row.id===selectedVoiceId())?.name || "";
      if (form.fireVoice) {
        if (!fireReady()) return pick("fire");
        if (!form.transcript.trim()) throw new Error("点击「编辑音色」填写参考文本或自动转录");
        if (form.text.length>80) throw new Error("FireRed 每次最多朗读 80 字，请缩短台词");
        if (!form.voiceName) form.voiceName="参考音色";
      }
    }
    if (isStudio(kind) && !fireReady()) return pick("fire");
    if (kind==="design" && !form.description.trim()) throw new Error("请填写音色描述");
    if (kind==="clone" && !form.refId) throw new Error("请先导入参考录音或从作品选择");
    if (kind==="clone" && !form.transcript.trim()) throw new Error("请填写录音原话，或先自动转录");
    if (!/[\p{L}\p{N}]/u.test(form.text)) throw new Error("请先输入台词");
    await saveDraft();
    await startJob(form.fireVoice?"clone":isStudio(kind)?kind:"tts",form);
  });
  attach("close-dialog",()=>dialog.close());
  dialog.addEventListener("close",()=>{ if (activePlayer?.range) stopAudio(); });
  attach("engine-link",openVoiceSettings);
  attach("edit-reference",()=>{
    const row=voiceLibrary.dots.find(v=>v.id===draft.refId);
    editor.open(row,"",takes.find(t=>t.id===draft.refId));
  });
  attach("open-works",()=>showPage("works"));
  attach("open-models",()=>showPage("models"));
  attach("section-back",()=>showPage(section));
  attach("show-current",()=>{ if (showAll) showPage(page); });
  attach("show-all",()=>{ if (!showAll) showPage(page,{all:true}); });
  attach("import-wave",()=>pick("wav"));
  attach("import-reference",()=>pick("ref"));
  attach("pick-reference",()=>showPage("works",{pickFor:"compose"}));
  attach("reset-reference",()=>{ draft.refId="";draft.transcript="";queueSave();paintCompose();});
  window.addEventListener("pagehide",flushDraft);
  document.addEventListener("visibilitychange",()=>{ if (document.hidden) { audio.pause();flushDraft(); } });
  async function uploadWave(file,mode) {
    const response=await fetch("/api/upload",{
      method:"POST",headers:{"Content-Type":"audio/wav","X-File-Name":encodeURIComponent(file.name),"X-Import-Kind":mode},body:file
    });
    const data=await response.json();
    if (!response.ok || data.error) throw new Error(data.error);
    await updateState();
    return data.result;
  }
  get("browser-wave").onchange=async event=>{
    const file=event.target.files[0];event.target.value="";
    if (!file) return;
    const mode=fileMode,target=fileTarget;
    working=true;updateJobButton();status("正在导入 WAV");
    try {
      const result=await uploadWave(file,mode);
      if (mode==="ref") setReference(takes.find(t=>t.id===result.id),target);
      else showSavedWave();
      status("已导入 WAV");
    } catch(error) {status(error.message,true);}
    finally {working=false;updateJobButton();}
  };
  window.jishengCloseDialog = () => {
    if (editor.stepBack()) return true;
    if (dialog.open) { dialog.close(); return true; }
    if (page!==section) { showPage(section); return true; }
    return false;
  };
  root.inert=true;
  const ready=initialize().catch(error=>status(error.message,true)).finally(()=>{root.inert=false;});
})();
