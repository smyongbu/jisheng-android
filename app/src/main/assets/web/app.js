(() => {
  "use strict";
  const root = document.querySelector("#phoneApp");
  const get = id => root.querySelector("#" + id);
  const previewFrame = root.closest("#phoneFrame");
  const preview = !!previewFrame;
  let previewPath = previewFrame?.dataset.previewSource==="demo" ? "/demo" : "";
  let settingsPrefix = previewPath ? "demo." : "";
  let speakers = [];
  const defaultVoiceCount = 4;
  let voiceLibrary = {lite:[], dots:[]};
  let savingLibrary = false;
  let rhythms = [];
  // Keep legacy IDs stable for saved drafts and takes.
  const legacyRhythms = [
    ["原语气", 100, ""], ["轻快自然", 115, "轻快自然"],
    ["开箱体验", 112, "略带惊喜"], ["科技新品", 120, "自信、清晰"],
    ["好物分享", 108, "亲切、真诚"], ["沉稳从容", 92, "沉稳从容"]
  ].map(([name,speed,style],id)=>({id,name,speed,style,hidden:false}));
  // Custom presets start at ID 6. Reserve a separate range for the desktop presets.
  const desktopRhythms = [
    [1000, "热烈快语", 145, "语气热烈，节奏紧凑，咬字清脆有力"],
    [1001, "实测推荐", 112, "语气笃定，重音清晰"],
    [1002, "推销", 120, "声音响亮，节奏紧凑"],
    [1003, "好物分享", 110, "语气亲切，声音带笑"],
    [1004, "萝莉", 110, "音调偏高，声音清脆，尾音轻扬"],
    [1005, "御姐", 95, "音调偏低，语气从容，落字干脆"],
    [1006, "傲娇", 110, "语气略硬，重音短促，句尾轻轻上扬"],
    [1007, "元气", 120, "声音明亮有力，节奏轻盈"],
    [1008, "吐槽", 125, "语气俏皮，重音分明，收尾利落"]
  ].map(([id,name,speed,style])=>({id,name,speed,style,hidden:false}));
  const defaultRhythms = [...legacyRhythms.filter(row=>[1,5].includes(row.id)),...desktopRhythms];
  const defaultRhythmById = new Map(defaultRhythms.map(row=>[row.id,row]));
  const rhythmDefaultsVersion = 1;
  const defaults = {text:"", dots:true, fireVoice:false, voice:0, refId:"", transcript:""};
  const emptyEdit = ()=>({sourceId:"",sourceJobId:"",text:"",style:"",speed:100,preset:-1});
  let edit = emptyEdit();
  const voiceDescriptions = [
    ["清亮女声","年轻女声，音调偏高，音色清亮，语速适中。"],
    ["温柔女声","年轻女声，声音轻柔，略带气声，语速稍慢。",true],
    ["清朗男声","年轻男声，音调中高，声音清透，咬字利落。",true],
    ["沉稳男声","中年男声，声音低沉浑厚，语速平稳，停顿自然。"],
    ["沙哑男声","年长男声，音调偏低，嗓音微哑，语速稍慢。",true],
    ["软萌萝莉","高音女声，音色甜软，咬字轻巧，尾音上扬。"],
    ["高冷御姐","成熟女声，音色低醇，语气清冷，收尾干脆。"],
    ["傲娇少女","年轻女声，音调偏高，重音短促，句尾放软。",true],
    ["元气少年","少年男声，声音明亮有力，语速稍快，语调起伏大。",true],
    ["冷面吐槽","年轻男声，语调平淡，语速偏快，重读最后几个字。",true],
    ["知性女声","成熟女声，音色清润，语气平和，吐字清楚，语速适中。"],
    ["纪录片男声","中年男声，音色低沉厚实，语速稍慢，重音克制，句间停顿自然。"],
    ["温柔旁白","柔和的女声，轻声讲述，语速稍慢，带一点笑意。",true],
    ["活力少年","年轻男声，声音明亮有活力，语速稍快，充满好奇。",true],
    ["新闻播报","成年女声，吐字清晰有力，标准普通话，节奏稳定。",true],
    ["故事讲述","中年男声，声音温暖醇厚，语速舒缓，句尾自然停顿。",true]
  ];
  const oldVoiceDescriptions = new Map([
    ["清亮女声","年轻女声，音色明亮，语气亲切，语速轻快。"],
    ["沉稳男声","成熟男声，声音低沉厚实，语气沉稳，吐字清晰。"]
  ]);
  function migrateVoiceDescriptions(saved) {
    const savedByName = new Map(saved.map(row=>[row[0],row]));
    const defaultsByName = new Map(voiceDescriptions.map(row=>[row[0],row]));
    const isCustom = row=>row[1]!==defaultsByName.get(row[0])?.[1] && row[1]!==oldVoiceDescriptions.get(row[0]);
    const migrated = voiceDescriptions.map(row=>{
      const previous=savedByName.get(row[0]);
      return previous && isCustom(previous) ? previous : row;
    });
    return [...migrated,...saved.filter(row=>!defaultsByName.has(row[0]))];
  }
  const titles = {compose:"即声",design:"音色设计",clone:"声音克隆",edit:"声音编辑",tasks:"任务列表",works:"我的作品",models:"本地模型"};
  const modelFiles = [
    {kind:"mf", shortName:"MeanFlow", file:"dots-tts-mf-q8_0.gguf", size:"2.97 GB", memory:"4.5 GB",
      purpose:"用于整段配音，支持内置和自定义音色。"},
    {kind:"edit", shortName:"DotTTS Edit", file:"dots-tts-edit-q8_0.gguf", size:"2.96 GB", memory:"4.5 GB",
      purpose:"调整已有作品或导入音频的语气和语速。"},
    {kind:"fire", shortName:"FireRedTTS3", file:"fireredtts3-instruct-q8_0.gguf", size:"4.15 GB", memory:"5.5 GB",
      purpose:"用文字设计音色，或根据参考录音克隆。"},
    {kind:"base", shortName:"FireRedTTS3 Base", file:"fireredtts3-base-q8_0.gguf", size:"4.18 GB", memory:"5.5 GB",
      purpose:"根据参考录音和原话克隆，支持多种语言和方言。"}
  ];
  const asrIndex = modelFiles.length;
  if (!preview) modelFiles.push({
    kind:"asr", shortName:"中文识别模型", file:"zipformer-zh-small-int8.onnx", size:"26 MB",
    purpose:"离线识别录音中的中文原话。"
  });
  const cloneLanguages = [
    ["常用", [
      ["Chinese","普通话"],
      ["Cantonese","粤语"],
      ["English","英语"],
      ["Japanese","日语"],
      ["Korean","韩语"],
    ]],
    ["中文方言", [
      ["ZH_Sichuan","四川话"],
      ["ZH_Shanghai","上海话"],
      ["ZH_Minnan","闽南语"],
      ["ZH_Wu","吴语"],
      ["ZH_Anhui","安徽话"],
      ["ZH_Fujian","福建方言"],
      ["ZH_Gansu","甘肃话"],
      ["ZH_Guizhou","贵州话"],
      ["ZH_Hebei","河北话"],
      ["ZH_Henan","河南话"],
      ["ZH_Hubei","湖北话"],
      ["ZH_Hunan","湖南话"],
      ["ZH_Jiangxi","江西话"],
      ["ZH_Liaoning","辽宁话"],
      ["ZH_Ningxia","宁夏话"],
      ["ZH_Shaanxi","陕西话"],
      ["ZH_Shandong","山东话"],
      ["ZH_Shanxi","山西话"],
      ["ZH_Tianjin","天津话"],
      ["ZH_Wenzhou","温州话"],
      ["ZH_Yunnan","云南话"],
    ]],
    ["其他语言", [
      ["Arabic","阿拉伯语"],
      ["Czech","捷克语"],
      ["Dutch","荷兰语"],
      ["Finnish","芬兰语"],
      ["French","法语"],
      ["German","德语"],
      ["Greek","希腊语"],
      ["Hindi","印地语"],
      ["Indonesian","印度尼西亚语"],
      ["Italian","意大利语"],
      ["Polish","波兰语"],
      ["Portuguese","葡萄牙语"],
      ["Romanian","罗马尼亚语"],
      ["Russian","俄语"],
      ["Spanish","西班牙语"],
      ["Thai","泰语"],
      ["Turkish","土耳其语"],
      ["Ukrainian","乌克兰语"],
      ["Vietnamese","越南语"],
    ]],
  ];
  const cloneLanguageNames = new Map(cloneLanguages.flatMap(([,options])=>options));
  const freshStudio = () => ({design:{description:voiceDescriptions[0][1],text:""},clone:{refId:"",transcript:"",text:"",language:"Chinese",cloneModel:"instruct"}});
  const studio = freshStudio();
  const isStudio = key => key==="design" || key==="clone";
  function takeSection(take) {
    if (take.kind==="edit") return "edit";
    if (take.fireVoice || take.speed || take.kind==="tts") return "compose";
    return isStudio(take.kind) ? take.kind : "material";
  }
  const workCategories={all:"全部",compose:"配音",design:"音色设计",clone:"声音克隆",edit:"声音编辑",material:"素材"};
  const workOrders=[
    {label:"最新",title:"最新在前",compare:(a,b)=>b.time-a.time},
    {label:"最早",title:"最早在前",compare:(a,b)=>a.time-b.time},
    {label:"最长",title:"时长从长到短",compare:(a,b)=>b.duration-a.duration},
    {label:"最短",title:"时长从短到长",compare:(a,b)=>a.duration-b.duration}
  ];
  let workScope="all", workOrder=workOrders[0];
  let localModels = [];
  let modelPickerRevision = 0;
  let askFolderAccess = true;
  if (preview) window.addEventListener("preview-toggle", ({detail})=>{
    if (detail.name==="askFolderAccess") askFolderAccess=detail.enabled;
  });
  const importedInPreview = index => preview && JishengDemoDocuments.modelState(previewPath).files.has(modelFiles[index].file);
  function syncModels() {
    const state = previewFrame?.dataset.previewModels;
    models = state ? localModels.map((model,index)=>({...model, installed:state==="installed" || importedInPreview(index)})) : localModels;
    if (state) {
      const count = models.filter(model=>model.installed).length;
      window.dispatchEvent(new CustomEvent("preview-model-count",{detail:{count,total:models.length}}));
    }
  }
  const snapshot = () => ({...draft, voice:Math.max(0,draft.voice), ...studio,edit});
  let transcription = null, fileTarget = "";
  let parallelTranscription=false, transcribing=false, pendingTranscript=null;
  let draft = {...defaults}, takes = [], models = [], page = "compose", job = "";
  let canTranscribe = false;
  let section = "compose";
  let activeTasks = [], recentTasks = [];
  let supportsQueuedEdit = false, supportsDenoise = false;
  let queueRevision = 0;
  const taskNames = {tts:"配音", design:"音色设计", clone:"声音克隆", edit:"声音编辑", load:"加载模型", asr:"转录"};
  const taskIcons = {tts:"voice", design:"design", clone:"clone", edit:"edit", load:"model", asr:"text"};
  let working = false, pendingTimer = 0, jobTimer = 0, fileMode = "", referencePick = false;
  const dialog = get("voice-dialog");
  const audio = new Audio();
  // Generating a take only reads its source. Only model changes need an empty render queue.
  function checkFileAction(changesModel=false) {
    if (working) throw new Error("正在处理文件，请稍后再试");
    if (changesModel && job) throw new Error("队列运行中，暂时无法更换或移除模型");
  }
  // Keep source switching locked until the selected document has been read and applied.
  async function usingDemoFiles(action) {
    checkFileAction();
    working=true;
    updateJobButton();
    try {
      return await action(type=>JishengDemoDocuments.select(root,modelFiles,type));
    } finally {
      working=false;
      updateJobButton();
    }
  }
  const tools = createProductionTools({make,button,get,modal,dialog,preview,setupLibraryDrag,
    get previewPath(){return previewPath;},get settingsPrefix(){return settingsPrefix;},api});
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
        if (Number.isFinite(msg.progress)) {
          resolver.onProgress?.(msg.progress);
          return;
        }
        pending.delete(msg.id);
        clearTimeout(resolver.timeout);
        if (msg.error) resolver.reject(new Error(msg.error));
        else resolver.resolve(msg.result);
      };
      resolve(port);
    });
  });

  async function api(action, payload = {}, onProgress, path = previewPath) {
    if (preview) {
      const send=async (name,body={})=>{
        const response=await fetch(path+"/api/"+name,{
          method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),
          keepalive:name==="draft"
        });
        const json=await response.json();
        if (!response.ok || json.error) throw new Error(json.error || "操作失败");
        return json.result;
      };
      return window.JishengPreviewRequest ? window.JishengPreviewRequest(action,payload,path,send) : send(action,payload);
    }
    const port = await nativePort;
    if (!port) throw new Error("安卓服务未连接，请重新打开应用");
    return new Promise((resolve,reject) => {
      const id = ++requestNumber;
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error("操作超时"));
      }, (action === "pick" || action === "importScanned") ? 3600000 : action==="transcribe" ? 180000 : 90000);
      pending.set(id, {resolve,reject,timeout,onProgress});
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
  let toastTimer;
  function status(message, error = false) {
    const el = get("activity");
    clearTimeout(toastTimer);
    if (dialog.open) dialogStatus(message,error);
    el.hidden = !message || dialog.open;
    if (el.hidden) {
      el.textContent = "";
      return;
    }
    if (el.textContent !== message) el.textContent = message;
    el.classList.toggle("visual-error",error);
    toastTimer = setTimeout(() => {
      el.hidden = true;
      el.textContent = "";
    }, error ? 3000 : 2200);
  }
  function dialogStatus(message,error) {
    const inline=get("dialog-status");
    inline.hidden=!message;
    inline.textContent=message;
    inline.classList.toggle("visual-error",error);
  }
  function recognizing() { return activeTasks[0]?.kind==="asr"; }
  const canEditTask=item=>supportsQueuedEdit && ["tts","design","clone","edit"].includes(item.kind);
  function setQueue(data) {
    activeTasks=data.queue;
    if (data.recent) recentTasks=data.recent;
    job=activeTasks[0]?.id || "";
    if (edit.sourceJobId && (data.recent || activeTasks.some(t=>t.id===edit.sourceJobId))) syncEditSource();
    if (dialog.open && get("edit-job-list")) refreshEditJobs();
  }
  const recentLimit=3;
  const recentByPage=new Map();
  const recentList=make("section",undefined,"inline-takes");
  const recentHeading=make("div",undefined,"voice-title");
  const allTasks=button("全部任务",()=>showPage("tasks"),"voice-link");
  recentHeading.append(make("h2","最近作品"),allTasks);
  const recentWorks=make("div");
  recentWorks.id="recent-takes";
  const recentEmpty=make("p","暂无任务或作品","task-empty");
  const inlineQueue=make("section");
  inlineQueue.id="inline-queue";
  inlineQueue.setAttribute("aria-label","进行中和等待中的任务");
  recentList.append(recentHeading,inlineQueue,recentWorks,recentEmpty);

  function updateQueueEntry() {
    const tasks=recognizing() ? [] : activeTasks;
    const count=tasks.length;
    const badge=get("tasks-badge");
    badge.hidden=!count;
    badge.textContent=count ? String(count) : "";
    get("open-tasks").setAttribute("aria-label",count ? "任务，"+count+" 项未完成" : "任务");
    inlineQueue.hidden=!count;
    if (page==="tasks") {
      const summary=get("tasks-summary");
      summary.textContent=count ? "1 项进行中 · "+(count-1)+" 项等待中" : "暂无任务";
      summary.classList.toggle("task-empty",!count);
      renderQueue(inlineQueue,tasks);
      return;
    }
    if (!mainPages.includes(page)) return;
    // Keep room for one finished work even during a long batch.
    if (!recentByPage.has(page)) {
      const sorted=takes.filter(t=>takeSection(t)===page).sort(workOrders[0].compare);
      recentByPage.set(page,sorted.slice(0,recentLimit));
    }
    const works=recentByPage.get(page);
    const shown=Math.min(count,recentLimit-(works.length ? 1 : 0));
    allTasks.hidden=count<=shown;
    renderQueue(inlineQueue,tasks,shown);
    recentEmpty.hidden=!!(count || works.length);
    recentWorks.hidden=!works.length;
    const visible=works.slice(0,recentLimit-shown);
    const cards=new Map([...recentWorks.children].map(card=>[card.dataset.takeId,card]));
    if (cards.size===visible.length && visible.every((t,i)=>recentWorks.children[i].dataset.takeId===t.id)) return;
    if (activePlayer && recentWorks.contains(activePlayer.play) &&
        !visible.some(t=>cards.get(t.id)?.contains(activePlayer.play))) stopAudio();
    recentWorks.replaceChildren();
    appendTakeCards(recentWorks,visible,cards);
  }
  function transcriptionBlockReason() {
    if (transcribing || recognizing()) return "正在转录，请稍候";
    if (job && !parallelTranscription) return "队列运行中，完成后可转录";
    if (working) return "文件处理中，完成后可转录";
    return "";
  }
  function updateTranscriptionControl(control,hint,reason,showHint=true) {
    control.disabled=!!reason;
    hint.hidden=control.hidden || !reason || !showHint;
    if (hint.textContent!==reason) hint.textContent=reason;
  }
  function updateJobButton() {
    const run=get("generate");
    const exclusive=recognizing();
    run.hidden=!mainPages.includes(page) && !exclusive;
    const index=requiredModelIndex();
    const missing=index!==null && !models[index]?.installed;
    const noVoice=page==="compose" && !usesReference() && draft.voice<0;
    run.disabled=working || (!exclusive && (missing ? !models[index] || !!job : noVoice));
    const recognitionAvailable = canTranscribe || !!models[asrIndex];
    const blocked=transcriptionBlockReason();
    const unavailable=recognitionAvailable ? "" : "中文识别暂不可用";
    updateTranscriptionControl(get("edit-asr"),get("edit-asr-hint"),
      !edit.sourceId ? "请先选择原音频" : unavailable || blocked,!!edit.sourceId);
    get("choose-queued-edit").hidden=!supportsQueuedEdit;
    get("open-batch").disabled=working || exclusive;
    for (const field of get("edit-page").querySelectorAll(":scope > .form-section")) field.inert=exclusive;
    updateTranscriptionControl(get("clone-asr"),get("clone-asr-hint"),
      !studio.clone.refId ? "请先选择参考录音" : unavailable || blocked);
    editor.updateTranscription();
    updateQueueEntry();
    run.classList.toggle("job-active",exclusive);
    if (exclusive) run.replaceChildren(make("span","正在转录"),make("span","取消处理","cancel-label"));
    else if (missing && !models[index]) run.textContent="需要 64 位 ARM 手机";
    else if (missing) run.textContent=index===0 ? "导入模型" : "导入 "+modelFiles[index].shortName;
    else run.textContent="提交任务";
  }
  function requiredModelIndex() {
    if (page==="clone" && studio.clone.cloneModel==="base") return 3;
    if (isStudio(page)) return 2;
    return page==="edit" ? 1 : 0;
  }
  function stopAudio() {
    audio.pause();
    if (activePlayer) {
      playbackLabel(activePlayer.play,false);
      activePlayer.label.textContent = duration(Number(activePlayer.slider.max));
    }
    resetAudition();
    activePlayer = null;
    audio.removeAttribute("src");
    audio.load();
  }
  const mainPages=["compose","design","clone","edit"];
  const previewEntry=preview && new URLSearchParams(location.search).get("page");
  if (mainPages.includes(previewEntry)) page=section=previewEntry;
  function showPage(next, {parent=section, scope="all", pickFor=false, query="", order=workOrders[0]}={}) {
    if (!Object.prototype.hasOwnProperty.call(titles,next)) return;
    editor.cancelOpening();
    if (preview) modelPickerRevision++;
    flushDraft();
    if (dialog.open) dialog.close();
    stopAudio();
    page = next;
    const nested = !mainPages.includes(next);
    section = nested ? parent : next;
    referencePick = pickFor;
    workScope = scope;
    workOrder = order;
    get("works-query").value = query;
    for (const key of Object.keys(titles)) get(key+"-page").hidden = key !== next;
    for (const item of root.querySelectorAll("[data-page]")) {
      if (item.dataset.page === section) item.setAttribute("aria-current","page");
      else item.removeAttribute("aria-current");
    }
    get("page-title").textContent = referencePick==="edit" ? "选择要编辑的音频" : referencePick ? "选择参考录音" : titles[next];
    root.querySelector(".voice-logo").hidden = nested;
    get("open-tasks").hidden = get("open-works").hidden = get("open-models").hidden = nested;
    get("section-back").hidden = !nested;
    const navigation = root.querySelector(".voice-nav");
    const dock = root.querySelector(".voice-dock");
    get("takes").replaceChildren();
    recentWorks.replaceChildren();
    if (nested) {
      recentList.remove();
      if (next==="tasks") get("tasks-page").append(inlineQueue);
      navigation.before(dock);
    } else {
      recentList.id=next+"-takes";
      recentWorks.before(inlineQueue);
      get(next+"-page").append(dock,recentList);
    }
    navigation.hidden = nested;
    get("import-wave").hidden = next !== "works" || !!referencePick;
    if (isStudio(next)) paintStudio();
    root.querySelector(".voice-content").scrollTop = 0;
    if (next==="compose") paintCompose();
    if (next==="edit") paintEdit();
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
  function hasAdjustments(values) { return values.speed!==100 || !!values.style.trim(); }
  function changeDraft(key, value) {
    draft[key] = value;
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
    designPresets[id]?.();
  }
  function paintStudio() {
    studioField(page+"-text",page,"text");
    if (page==="design") {
      studioField("description","design","description");
      return;
    }
    const ref=takes.find(t=>t.id===studio.clone.refId);
    get("clone-language-value").textContent=cloneLanguageNames.get(studio.clone.language);
    get("clone-model-name").textContent=studio.clone.cloneModel==="base" ? "FireRedTTS3 Base" : "FireRedTTS3 Instruct";
    get("edit-clone").replaceChildren(tools.icon(ref?"edit":"join"),ref ? "编辑录音" : "组合录音");
    paintAudioSource("clone",ref);
    get("saved-clone").hidden=!voiceLibrary.dots.some(row=>!row.hidden);
    updateJobButton();
    studioField("clone-transcript","clone","transcript");
  }
  function restoreStudio(kind, settings) {
    for (const key of Object.keys(studio[kind])) {
      if (typeof settings?.[key]==="string") studio[kind][key]=settings[key];
    }
    if (kind!=="clone") return;
    studio.clone.cloneModel=settings?.cloneModel==="base" ? "base" : "instruct";
    studio.clone.language=cloneLanguageNames.has(settings?.language)
      ? settings.language : "Chinese";
    if (studio.clone.refId && !takes.some(t=>t.id===studio.clone.refId)) {
      studio.clone.refId="";studio.clone.transcript="";
      status("原参考录音已删除，请重新选择。",true);
    }
  }
  function paintCompose() {
    const selected = takes.find(t => t.id === draft.refId);
    get("script").value = draft.text;
    scriptCount();
    paintVoiceOptions();
    get("reference-controls").hidden = !selected || voiceLibrary.dots.some(row=>row.id===draft.refId);
    get("reference-label").textContent = selected ? selected.text : "使用模型默认音色";
    const referencePlayer=get("reference-player");
    if (referencePlayer.dataset.id !== (selected?.id || "")) {
      stopAudio();
      referencePlayer.replaceChildren(...(selected ? [player(selected)] : []));
      referencePlayer.dataset.id = selected?.id || "";
    }
    for (const id of ["reference-text","transcript-label","reset-reference"]) get(id).hidden = !selected;
    get("reference-text").value = draft.transcript;
  }

  function persistRhythms(rows) {
    return api("rhythmLibrary",{defaultsVersion:rhythmDefaultsVersion,rows:rows.map(row=>legacyRhythms[row.id] ?
      {id:row.id,hidden:row.hidden} : row)});
  }
  async function loadRhythms(saved,legacy) {
    rhythms=(saved?.rows ?? defaultRhythms)
      .filter(row=>row.id>=legacyRhythms.length || defaultRhythmById.has(row.id))
      .map(row=>{
        const preset=defaultRhythmById.get(row.id);
        return preset ? {...preset,hidden:row.hidden} : row;
      });
    // Before the library existed the slider saved manual settings as preset -1.
    if (legacy && !saved?.rows && edit.preset===-1 && hasAdjustments(edit) && !rhythms.some(row=>matchesDraft(row,edit))) {
      rhythms.push({id:legacyRhythms.length,name:"自定义",speed:edit.speed,style:edit.style,hidden:false});
    }
    if (saved?.rows && (saved.defaultsVersion ?? 0)<rhythmDefaultsVersion) {
      const missing = desktopRhythms.filter(preset=>!rhythms.some(row=>row.id===preset.id || row.name===preset.name));
      rhythms.push(...missing.slice(0,Math.max(0,64-rhythms.length)));
    }
    if ((saved?.rows && (saved.defaultsVersion ?? 0)<rhythmDefaultsVersion) ||
        (!saved?.rows && rhythms.length>defaultRhythms.length)) {
      try { await persistRhythms(rhythms); }
      catch (error) { status(error.message,true); }
    }
    edit.preset=matchingPreset(edit);
  }
  function matchesDraft(row,values) {
    return !row.hidden && row.speed===values.speed && row.style===values.style;
  }
  function matchingPreset(values) {
    // A historical take must keep its actual settings even after a preset is edited or removed.
    const current=rhythms.find(row=>row.id===values.preset && matchesDraft(row,values));
    return (current || rhythms.find(row=>matchesDraft(row,values)))?.id ?? -1;
  }
  function selectRhythm(row) {
    edit.speed=row?.speed ?? 100;
    edit.style=row?.style ?? "";
    edit.preset=row?.id ?? -1;
    paintRhythms();
    queueSave();
  }
  function hasStyleChanges(take) {
    return take.sourceId || (take.speed && (take.speed!==100 || take.style?.trim()));
  }
  function editSummary(take) {
    return [take.style || "原语气","语速 "+take.speed+"%"].join(" · ");
  }
  function paintRhythmChoices() {
    const options=get("presets");
    const visible=rhythms.filter(row=>!row.hidden);
    const shortcuts=visible.slice(0,8);
    const selected=visible.find(row=>row.id===edit.preset);
    if (selected && !shortcuts.includes(selected)) shortcuts[7]=selected;
    options.hidden=!visible.length;
    options.replaceChildren(...shortcuts.map(row=>{
      const choice=button(row.name,()=>selectRhythm(row));
      choice.dataset.preset=row.id;
      choice.setAttribute("aria-pressed",String(row.id===edit.preset));
      return choice;
    }));
  }
  function paintRhythms() {
    paintRhythmChoices();
    get("edit-prompt").value=edit.style;
    get("edit-percent").value=get("edit-speed").value=edit.speed;
    get("reset-rhythm").disabled=!hasAdjustments(edit);
  }
  function adjustEdit() {
    const selected=matchingPreset(edit);
    if (selected!==edit.preset) {
      edit.preset=selected;
      paintRhythmChoices();
    }
    get("reset-rhythm").disabled=!hasAdjustments(edit);
    queueSave();
  }
  function clearEditSource() {
    edit.sourceId="";
    edit.sourceJobId="";
    edit.text="";
  }
  const editSource=()=>takes.find(t=>t.id===edit.sourceId);
  // Pair saved copies with their originals within the current library.
  let denoisedCopies=new Map();
  function loadDenoisedCopies() {
    try {
      denoisedCopies=new Map(JSON.parse(localStorage.getItem(settingsPrefix+"voice.denoised")));
    } catch {
      denoisedCopies=new Map();
    }
    pruneDenoisedCopies();
  }
  function pruneDenoisedCopies() {
    if (!denoisedCopies.size) return;
    const before=denoisedCopies.size;
    const ids=new Set(takes.map(t=>t.id));
    for (const [copy,original] of denoisedCopies) {
      if (!ids.has(original) || !ids.has(copy)) denoisedCopies.delete(copy);
    }
    if (before!==denoisedCopies.size) saveDenoisedCopies();
  }
  function saveDenoisedCopies() {
    try {
      localStorage.setItem(settingsPrefix+"voice.denoised",JSON.stringify([...denoisedCopies]));
    } catch { /* The current session can still switch versions. */ }
  }
  function taskLabel(item) {
    const kind=taskNames[item.kind];
    if (item.kind==="edit" && item.speed) return [kind,item.style,item.speed+"%"].filter(Boolean).join(" · ");
    return item.name && item.name!==kind ? kind+" · "+item.name : kind;
  }
  function pendingDescription(item) {
    const count=activeTasks.filter(t=>t.sourceJobId===item.id).length;
    return (item===activeTasks[0] ? "生成中" : "排队中")+" · "+
      (count ? "已安排 "+count+" 个编辑版本" : "可提前设置语气和语速");
  }
  function syncEditSource() {
    const pending=activeTasks.find(t=>t.id===edit.sourceJobId);
    if (pending) {
      get("edit-pending").textContent=pendingDescription(pending);
      return;
    }
    const result=recentTasks.find(t=>t.id===edit.sourceJobId);
    const source=result?.state==="ok" && takes.find(t=>t.id===result.takeId);
    if (source) {
      edit.sourceId=source.id;
      edit.sourceJobId="";
      edit.text=source.text || edit.text;
    } else clearEditSource();
    queueSave();
    // A finished source must not replace the style or move the cursor while typing.
    if (page==="edit") paintEditSource();
  }
  function paintAudioSource(target,take,pending=null) {
    const selected=!!(take || pending);
    const original=get(target+"-original");
    original.hidden=get("clear-"+target).hidden=!selected;
    const label=original.querySelector(".take-title");
    if (pending) label.textContent=taskLabel(pending);
    else if (take) {
      const filename=takeSection(take)==="material" && take.name!=="降噪录音";
      label.textContent=(filename ? take.text : take.name) || take.text || take.name || "录音";
    } else label.textContent="";
    get(target+"-player").replaceChildren(...(take ? [player(take)] : []));
    get("import-"+target).replaceChildren(tools.icon("upload"),selected?"更换音频":"导入音频");
    get("demo-"+target+"-recording").hidden=selected || !previewPath || !window.JishengDemoRecording;
    const control=get("denoise-"+target);
    control.hidden=!take;
    control.setAttribute("aria-checked",String(denoisedCopies.has(take?.id)));
  }
  function paintEditSource() {
    const take=editSource();
    const pending=activeTasks.find(t=>t.id===edit.sourceJobId);
    paintAudioSource("edit",take,pending);
    get("trim-edit").hidden=!take;
    get("edit-asr").hidden=!!pending;
    get("edit-pending").hidden=!pending;
    get("edit-pending").textContent=pending ? pendingDescription(pending) : "";
    get("edit-text").value=edit.text;
    get("edit-text").disabled=!take && !pending;
    get("edit-text").readOnly=!!pending;
    get("edit-text").placeholder=take ? "填写与音频一致的原话，中文可自动识别" : "请先选择、导入或录制音频";
    get("edit-count").textContent=edit.text.length+" / 1500";
  }
  function paintEdit() {
    paintEditSource();
    paintRhythms();
  }
  async function chooseQueuedEdit(item,control) {
    if (control.disabled) return;
    const list=control.closest("#edit-job-list, #inline-queue");
    const origin=page;
    const stillHere=()=>list.isConnected && (list.id==="inline-queue" ? !dialog.open && page===origin : dialog.open);
    control.disabled=true;
    try {
      // A queue row has only a short preview. Fetch the actual script for the chosen ID.
      const result=await api("job",{id:item.id});
      if (!stillHere()) return;
      if (result.state==="ok" || !activeTasks.some(t=>t.id===item.id)) {
        const state=await api("state");
        if (!stillHere()) return;
        const done=state.recent.find(t=>t.id===item.id);
        if (done?.state!=="ok") throw new Error(done?.info || "原任务已结束，请重新选择");
        await updateState(state);
        return selectEditSource(takes.find(t=>t.id===done.takeId));
      }
      if (result.state!=="busy" || !result.script)
        throw new Error(result.info || "原任务已结束，请重新选择");
      edit.sourceId="";
      edit.sourceJobId=item.id;
      edit.text=result.script;
      queueSave();
      showPage("edit");
      status("");
      pollJob();
    } finally { control.disabled=false; }
  }
  function refreshEditJobs() {
    const positions=new Map(activeTasks.map((t,i)=>[t.id,i]));
    for (const choice of get("edit-job-list").querySelectorAll("[data-job-id]")) {
      const id=choice.dataset.jobId;
      const i=positions.get(id);
      const stage=choice.querySelector(".task-status");
      if (i!=null) stage.textContent=i===0 ? "进行中" : "排队第 "+i+" 项";
      else {
        const done=recentTasks.find(t=>t.id===id);
        stage.textContent=done?.state==="ok" ? "已完成" : "不可用";
        choice.disabled=done?.state!=="ok";
      }
    }
  }
  function openEditJobs() {
    const list=make("div");
    list.id="edit-job-list";
    for (const item of activeTasks) {
      if (!canEditTask(item)) continue;
      const choice=button("",()=>chooseQueuedEdit(item,choice));
      choice.dataset.jobId=item.id;
      choice.setAttribute("aria-pressed",String(item.id===edit.sourceJobId));
      const title=make("span",undefined,"task-name");
      title.append(tools.icon(taskIcons[item.kind]),taskLabel(item));
      const stage=make("span","","task-status");
      choice.append(title,stage,make("span",item.text,"task-text"));
      list.append(choice);
    }
    if (!list.childElementCount) {
      list.append(make("p","暂无可选任务。提交配音后，就能在这里提前设置声音编辑。"),
        button("去配音",()=>showPage("compose"),"voice-primary"));
    }
    modal("从任务选",list);
    refreshEditJobs();
  }
  function selectEditSource(take,transcript) {
    if (!take) throw new Error("原音频已删除，请重新选择");
    if (take.duration>60000 && !(take.segmentFrames?.length>1)) {
      return trimForEdit(take);
    }
    if (edit.sourceId!==take.id) {
      edit.sourceJobId="";
      edit.sourceId=take.id;
      edit.text=transcript ?? (takeSection(take)==="material" ? "" : take.text || "");
    }
    queueSave();
    showPage("edit");
    status("");
  }
  function trimForEdit(take) {
    return trim(take,clip=>{
      dialog.close();
      if (clip) selectEditSource(clip);
    },60000);
  }

  function editRhythm(row,tools) {
    const view=row?.hidden ? "hidden" : "all";
    const fields=make("div",undefined,"ref-fields rhythm-fields");
    const name=make("input");
    name.type="text";
    name.maxLength=20;
    name.placeholder="给这个风格起个名字";
    name.value=row?.name || "";
    const speed=make("input");
    speed.type="number";
    speed.inputMode="numeric";
    speed.min=80;
    speed.max=get("edit-percent").max;
    speed.step=1;
    speed.required=true;
    speed.value=row?.speed ?? 100;
    speed.id="rhythm-speed";
    const range=make("input");
    Object.assign(range,{type:"range",min:speed.min,max:speed.max,step:speed.step,value:speed.value});
    range.setAttribute("aria-label","语速");
    const speedLimits=make("div",undefined,"rhythm-speed-limits");
    speedLimits.append(make("span",speed.min+"%"),make("span",speed.max+"%"));
    speedLimits.setAttribute("aria-hidden","true");
    const updateRange=()=>{
      range.value=speed.value;
      range.setAttribute("aria-valuetext",range.value+"%");
    };
    range.oninput=()=>{
      speed.value=range.value;
      updateRange();
    };
    speed.oninput=()=>{
      if (speed.validity.valid) updateRange();
    };
    updateRange();
    const nameField=make("label","风格名称");
    nameField.append(name);
    const speedField=make("div",undefined,"rhythm-speed-field");
    const speedLabel=make("label","语速（%）");
    speedLabel.htmlFor=speed.id;
    speedField.append(speedLabel,speed,range,speedLimits);
    fields.append(nameField,speedField);
    const title=make("div",undefined,"ref-heading");
    const label=make("label","提示词");
    const prompt=make("textarea");
    prompt.rows=3;
    prompt.maxLength=80;
    prompt.id="rhythm-prompt";
    label.htmlFor=prompt.id;
    prompt.placeholder="例如轻快自然、吐字清晰";
    prompt.value=row?.style || "";
    const count=make("output");
    prompt.oninput=()=>{count.textContent=prompt.value.length+" / "+prompt.maxLength;};
    prompt.oninput();
    title.append(label,count);
    fields.append(title,prompt);

    const missing=defaultRhythms.filter(item=>!rhythms.some(v=>v.id===item.id));
    if (!row && missing.length) {
      const restore=make("div",undefined,"voice-options library-options");
      for (const item of missing) {
        restore.append(button(item.name,()=>saveLibrary([...rhythms,item],item,"rhythm")));
      }
      fields.append(make("div","恢复内置风格","ref-heading"),restore);
    }
    const footer=make("div",undefined,"ref-footer");
    footer.append(button("取消",()=>openRhythmSettings(view)),button("保存风格",()=>{
      const value=name.value.trim();
      if (!value || rhythms.some(item=>item!==row && item.name===value) || missing.some(item=>item.name===value)) {
        dialogStatus(value ? "已有同名风格，请换个名称" : "请填写风格名称",true);
        name.focus();
        return;
      }
      if (!speed.validity.valid) {
        dialogStatus("语速请输入 80 到 145 之间的整数",true);
        speed.focus();
        return;
      }
      let id=row?.id ?? legacyRhythms.length;
      if (!row) while (defaultRhythmById.has(id) || rhythms.some(item=>item.id===id)) id++;
      const item={id,name:value,style:prompt.value.trim(),speed:speed.valueAsNumber,hidden:row?.hidden ?? false};
      const next=row ? rhythms.map(v=>v===row ? item : v) : [...rhythms,item];
      return saveLibrary(next,!row || edit.preset===id ? item : undefined,"rhythm",view);
    },"voice-primary"));
    if (tools) modal("配音风格设置",tools,fields,footer);
    else modal("编辑风格",fields,footer);
    dialog.scrollTop=0;
  }
  // Only store IDs. Existing audio is the initial baseline for each library.
  let unread=new Set();
  const readKey=()=>settingsPrefix+"voice.viewed";
  const sessionViewed=new Map();
  function saveViewed() {
    const viewed=takes.filter(t=>takeSection(t)!=="material" && !unread.has(t.id)).map(t=>t.id);
    const key=readKey();
    try {
      localStorage.setItem(key,JSON.stringify(viewed));
      sessionViewed.delete(key);
    } catch { sessionViewed.set(key,viewed); }
  }
  function syncUnread() {
    const generated=takes.filter(t=>takeSection(t)!=="material");
    let viewed=sessionViewed.get(readKey());
    try { viewed??=JSON.parse(localStorage.getItem(readKey())); } catch {}
    const known=new Set(Array.isArray(viewed) ? viewed : []);
    // Restarting the preview service creates an entirely new sample library.
    const reset=previewPath && known.size && !generated.some(t=>known.has(t.id)) && !generated.some(t=>unread.has(t.id));
    unread=new Set(Array.isArray(viewed) && !reset ? generated.filter(t=>!known.has(t.id)).map(t=>t.id) : []);
    if (!Array.isArray(viewed) || reset || known.size!==generated.length-unread.size) saveViewed();
    paintUnread();
  }
  function paintUnread() {
    const badge=get("works-badge");
    badge.hidden=!unread.size;
    badge.textContent=unread.size ? String(unread.size) : "";
    get("open-works").setAttribute("aria-label",unread.size ? "作品，"+unread.size+" 条未查看" : "作品");
    if (page!=="works") return;
    const count=get("takes").querySelectorAll(".take-new").length;
    get("works-unread").hidden=!count || !!referencePick;
    get("unread-count").textContent=count+" 条未查看";
    get("mark-read").textContent=count===unread.size ? "全部标为已读" : "当前结果标为已读";
  }
  function markViewed(cards) {
    let changed=false;
    for (const card of cards) {
      if (!unread.delete(card.dataset.takeId)) continue;
      card.querySelector(".take-new")?.remove();
      changed=true;
    }
    if (changed) {
      saveViewed();
      paintUnread();
    }
  }

  async function updateState(data) {
    data ??= await api("state");
    canTranscribe = !!data.engine;
    parallelTranscription = data.parallelTranscription===true;
    localModels = data.models;
    syncModels();
    takes = data.takes;
    recentByPage.clear();
    syncUnread();
    return data;
  }
  async function initialize(state) {
    const data = await updateState(state);
    loadDenoisedCopies();
    supportsQueuedEdit = data.supportsQueuedEdit===true;
    supportsDenoise = data.supportsDenoise===true;
    Object.assign(studio,freshStudio());
    speakers = data.speakers || ["女声 1", "女声 2", "男声 1", "男声 2"];
    voiceLibrary.lite = data.voiceLibrary?.lite ?? speakers.slice(0,defaultVoiceCount).map((name,id)=>({id,name,hidden:false}));
    voiceLibrary.dots = (data.voiceLibrary?.dots || []).filter(row=>takes.some(t=>t.id===row.id));
    const {design,clone,edit:savedEdit,...compose}=data.draft;
    draft = composeDraft(compose);
    edit=emptyEdit();
    if (savedEdit) Object.assign(edit,savedEdit);
    else if (compose.useStyle!==false) {
      edit.speed=compose.speed ?? 100;
      edit.preset=compose.preset ?? 0;
      edit.style=compose.style || (!compose.dots && legacyRhythms[edit.preset]?.style) || "";
    }
    if (edit.sourceId && !takes.some(t=>t.id===edit.sourceId)) clearEditSource();
    if (edit.sourceJobId && !supportsQueuedEdit) clearEditSource();
    await loadRhythms(data.rhythmLibrary,!savedEdit && !("pause" in compose));
    restoreStudio("design",design);
    restoreStudio("clone",clone);
    if (!clone?.cloneModel && !models[2]?.installed && models[3]?.installed) studio.clone.cloneModel="base";
    if (!voiceLibrary.lite.some(v=>v.id===draft.voice && !v.hidden)) {
      draft.voice = voiceLibrary.lite.find(v=>!v.hidden)?.id ?? -1;
    }
    if (draft.refId && !takes.some(t => t.id === draft.refId)) {
      draft.refId = "";
      draft.transcript = "";
    }
    queueRevision++;
    setQueue({...data,queue:data.queue || (data.job ? [{id:data.job,kind:data.jobKind}] : []),recent:data.recent || []});
    showPage(page,{scope:workScope,pickFor:referencePick});
    if (job) pollJob();
    else if (preview && !canTranscribe) status("本机转录组件未就绪，自动转录暂不可用。",true);
  }

  function duration(ms) {
    if (ms<10000) return (ms/1000).toFixed(1)+" 秒";
    const sec = Math.floor(ms/1000);
    return Math.floor(sec/60) + ":" + String(sec%60).padStart(2,"0");
  }
  function scriptCount() {
    const limit=1500;
    get("clear-script").hidden=!draft.text.length;
    get("script-count").textContent=draft.text.length+" / "+limit;
    get("script-count").classList.toggle("visual-error",draft.text.length>limit);
  }
  function playbackLabel(control,playing) {
    control.replaceChildren(tools.icon(playing?"pause":"play"),make("span",playing?"暂停":"播放","screen-reader"));
  }

  function player(take, range = null, plain = false) {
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
        audio.src = previewPath+"/audio/" + encodeURIComponent(take.id) + ".wav";
      }
      if (Number(slider.value) >= take.duration - 30) slider.value = 0;
      tools.waveform.update(slider);
      const from=range ? Number(range.start.value) : 0;
      const to=range ? Number(range.end.value) : take.duration;
      const position=Number(slider.value);
      audio.currentTime=(position >= from && position < to ? position : from)/1000;
      try { await audio.play(); }
      catch (error) {
        // Quickly pausing or switching samples cancels a pending play promise.
        if (error.name==="AbortError" || activePlayer?.play!==play) return;
        stopAudio();
        throw new Error("音频播放失败，请重新打开这段作品");
      }
    });
    slider.oninput = () => {
      label.textContent = duration(Number(slider.value));
      if (activePlayer?.play === play) {
        const from=range ? Number(range.start.value) : 0;
        const to=range ? Number(range.end.value) : take.duration;
        audio.currentTime=Math.max(from,Math.min(to,Number(slider.value)))/1000;
      }
    };
    playbackLabel(play,false);
    row.append(play,range || plain ? slider : tools.waveform(take,slider),label);
    return row;
  }
  audio.onplay = () => { if (activePlayer && !audio.paused) playbackLabel(activePlayer.play,true); };
  audio.onpause = () => {
    if (activePlayer && audio.paused) {
      playbackLabel(activePlayer.play,false);
      activePlayer.label.textContent = duration(Number(activePlayer.slider.max));
    }
  };
  audio.ontimeupdate = () => {
    if (!activePlayer) return;
    if (activePlayer.range && audio.currentTime*1000 >= Number(activePlayer.range.end.value)) audio.pause();
    activePlayer.slider.value = Math.floor(audio.currentTime*1000);
    tools.waveform.update(activePlayer.slider);
    activePlayer.label.textContent = duration(!audio.paused ? audio.currentTime*1000 : Number(activePlayer.slider.max));
  };
  audio.onerror = () => {
    if (!activePlayer) return;
    stopAudio();
    status("无法播放这段 WAV",true);
  };

  function saveTakeVoice(take) {
    const existing=voiceLibrary.dots.find(row=>row.id===take.id);
    editor.open(existing || null,take);
  }

  function takeActionPanel(card,line,listId) {
    const panel=make("div",undefined,"take-action-panel");
    panel.id=listId+"-actions-"+card.dataset.takeId;
    panel.hidden=true;
    const toggle=button("更多",()=>{
      panel.hidden=!panel.hidden;
      toggle.textContent=panel.hidden ? "更多" : "收起";
      toggle.setAttribute("aria-expanded",String(!panel.hidden));
      if (!panel.hidden) panel.scrollIntoView({block:"nearest"});
    },"voice-link take-toggle");
    toggle.setAttribute("aria-controls",panel.id);
    toggle.setAttribute("aria-expanded","false");
    card.addEventListener("click",event=>{
      if (event.target.closest(".take-play,button,summary")) return;
      toggle.click();
    });
    line.append(toggle);
    card.append(panel);
    return panel;
  }

  function filterWorks(scope) {
    stopAudio();
    workScope=scope;
    paintWorks();
    root.querySelector(".voice-content").scrollTop=0;
  }

  function libraryResults() {
    const query=get("works-query").value.trim().toLowerCase();
    for (const tab of get("section-scope").children) {
      tab.setAttribute("aria-pressed",String(tab.dataset.scope===workScope));
    }
    const results=takes.filter(take=>{
      const group=takeSection(take);
      if (workScope!=="all" && workScope!==group) return false;
      if (!query) return true;
      return [workCategories[group],take.name,take.text,take.description,take.transcript,
        take.style,take.cloneModel,cloneLanguageNames.get(take.language)]
        .filter(Boolean).join(" ").toLowerCase().includes(query);
    });
    get("works-count").textContent=results.length+" 条";
    get("works-sort").textContent=workOrder.label;
    get("works-sort").setAttribute("aria-label","排序，"+workOrder.title);
    get("works-sort").disabled=results.length<2;
    return results.sort(workOrder.compare);
  }

  function paintWorks(keepCards = false) {
    const list = get("takes");
    const picking = referencePick;
    // Queue completions add new takes while another card may be playing or expanded.
    const cards=keepCards && new Map([...list.children].map(card=>[card.dataset.takeId,card]));
    list.replaceChildren();
    if (picking && picking!=="edit") list.append(make("p","请选择 1 至 12 秒的音频作为参考音色。"));
    const visible=libraryResults();
    if (!visible.length) {
      paintUnread();
      const query=get("works-query").value.trim();
      const empty = make("section",undefined,"voice-card voice-empty");
      empty.append(tools.icon(query ? "search" : "works"));
      if (query) {
        empty.append(make("h2","没有匹配的作品"));
        if (workScope!=="all") empty.append(button("在全部作品中搜索",()=>filterWorks("all")));
      } else if (workScope==="material") {
        empty.append(make("h2","还没有音频素材"),make("p","导入、录制、裁剪和合并的音频会保存在这里。"));
      } else if (workScope==="all") {
        empty.append(make("h2","还没有作品"),make("p","生成配音、设计音色或导入录音后，就能在这里找到。"));
      } else {
        const category=workCategories[workScope];
        empty.append(make("h2","还没有"+category+"作品"));
        if (!picking) empty.append(button("去"+category,()=>showPage(workScope)));
      }
      if (query) empty.append(button("清空搜索",()=>{
        get("works-query").value="";
        paintWorks();
        get("works-query").focus();
      },"voice-link"));
      else if (takes.length && workScope!=="all") empty.append(button("查看全部作品",()=>filterWorks("all"),"voice-link"));
      list.append(empty);
      return;
    }
    appendTakeCards(list,visible,cards,picking);
    paintUnread();
  }
  function appendTakeCards(list,visible,cards,picking=false) {
    const today=new Date().toDateString();
    for (const take of visible) {
      if (cards && cards.has(take.id)) {
        list.append(cards.get(take.id));
        continue;
      }
      const card = make("section",undefined,"voice-card");
      card.dataset.takeId = take.id;
      const created=new Date(take.time);
      const timestamp=make("time",created.toDateString()===today
        ? created.toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit"})
        : created.toLocaleDateString("zh-CN",{month:"numeric",day:"numeric"}));
      timestamp.title=created.toLocaleString("zh-CN");
      timestamp.setAttribute("aria-label",timestamp.title);
      const title=make("h2",take.text.length>64 ? take.text.slice(0,64)+"…" : take.text || "语音作品","take-title");
      const group=takeSection(take);
      const name=take.name==="导入 WAV" ? "导入音频" : take.name;
      const meta=make("span",name || workCategories[group],"take-meta");
      if (group==="clone") {
        meta.append(take.cloneModel==="base" ? " · Base" : " · Instruct");
        const language=cloneLanguageNames.get(take.language);
        if (language) meta.append(make("span"," · "+language,"take-language"));
      }
      const line=make("div",undefined,"take-line");
      const category=group==="compose" ? "voice" : group==="material" ? "file" : group;
      card.dataset.kind=category;
      line.append(tools.icon(category),meta,timestamp);
      if (unread.has(take.id)) {
        const marker=make("span","新","take-new");
        marker.setAttribute("aria-label","未查看");
        timestamp.before(marker);
        card.addEventListener("click",()=>markViewed([card]),{once:true});
      }
      card.append(line,title);
      if (hasStyleChanges(take)) {
        const settings=make("p",editSummary(take),"take-description");
        if (take.kind==="edit" && take.demo) settings.prepend(make("span","模拟 · 原音频 · ","take-edited"));
        else if (take.sourceId && take.kind!=="edit") settings.prepend(make("span","已调整 · ","take-edited"));
        card.append(settings);
      }
      if (take.kind==="design" && take.description) card.append(make("p",take.description,"take-description"));
      card.append(player(take));
      const actions = make("div",undefined,"voice-options");
      if (picking) {
        actions.classList.add("pick-actions");
        if (picking==="edit") {
          actions.append(button(take.duration>60000 && !(take.segmentFrames?.length>1) ? "裁剪后编辑" : "选择此音频",()=>selectEditSource(take)));
        } else if (validReference(take)) actions.append(button("用作参考音色",() => setReference(take,referencePick)));
        else if (take.duration>12000) actions.append(button("先裁剪到 12 秒内",()=>trim(take)));
        else actions.append(make("p","不足 1 秒，无法用作参考"));
      }
      else {
        actions.append(button("导出",() => exportTake(take)),button("裁剪",() => trim(take)),button("编辑",()=>selectEditSource(take)),
          button("作品操作",() => more(take)));
        actions.classList.add("take-actions");
        [...actions.children].forEach((control,i)=>tools.withIcon(control,["export","scissors","edit","more"][i]));
      }
      const actionArea=picking ? card : takeActionPanel(card,line,list.id);
      actionArea.append(actions);
      if (!picking && isStudio(take.kind)) {
        const reuse=make("div",undefined,"voice-options reuse-actions");
          reuse.append(button("保存音色",()=>saveTakeVoice(take)));
          if (validReference(take)) {
            if (take.kind==="design") reuse.append(button("用此音色克隆",()=>setReference(take,"clone")));
            else reuse.append(button("用于配音",()=>setReference(take)));
          } else if (take.duration>12000) {
          reuse.append(button("裁剪后使用",()=>receiveReference(take,"clone")));
        }
        actionArea.append(reuse);
      }
      list.append(card);
    }
  }
  function modal(title,...items) {
    editor.cancelOpening();
    get("dialog-title").textContent = title;
    get("dialog-status").hidden = true;
    get("dialog-status").textContent = "";
    const body=get("dialog-body");
    body.replaceChildren(...items);
    body.scrollTop=0;
    if (!dialog.open) PhoneDialogs.open(dialog,root);
    else {
      dialog.scrollTop=0;
      get("close-dialog").focus({preventScroll:true});
    }
  }
  function useCloneModel(value) {
    studio.clone.cloneModel=value;
    queueSave();
    showPage("clone");
  }
  function chooseCloneModel() {
    const guidance=make("p",undefined,"model-picker-guidance");
    guidance.append("主要做声音克隆，优先试听 ",make("strong","Base"),"。");
    const list=make("div",undefined,"model-picker");
    for (const [value,index] of [["base",3],["instruct",2]]) {
      const info=modelFiles[index];
      const choice=button("",()=>useCloneModel(value));
      choice.setAttribute("aria-pressed",String(value===studio.clone.cloneModel));
      choice.append(modelIcon(index),make("strong",models[index]?.name || "FireRedTTS3 "+(value==="base" ? "Base" : "Instruct")),
        make("span",value==="instruct" ? "可克隆声音，与「音色设计」共用，导入一次即可。" : info.purpose,"model-picker-purpose"),
        make("span",info.size+" · "+(models[index]?.installed ? "可用" : "需导入")));
      list.append(choice);
    }
    modal("克隆模型",guidance,list,button("管理本地模型",()=>showPage("models"),"voice-link"));
  }
  function chooseCloneLanguage() {
    const search=make("input");
    search.type="search";
    search.placeholder="搜索语言或方言";
    search.setAttribute("aria-label",search.placeholder);
    const list=make("div",undefined,"clone-language-list");
    const empty=make("p","没有找到匹配的语言或方言。","clone-language-empty");
    empty.setAttribute("role","status");
    empty.hidden=true;
    const groups=cloneLanguages.map(([label,options])=>{
      const group=make("section",undefined,"library-options");
      group.append(make("h3",label));
      const rows=options.map(([value,name])=>{
        const row=button(name,()=>{
          studio.clone.language=value;
          get("clone-language-value").textContent=name;
          queueSave();
          dialog.close();
        });
        row.setAttribute("aria-pressed",String(value===studio.clone.language));
        group.append(row);
        return {row, terms:(name+" "+value).toLowerCase()};
      });
      list.append(group);
      return {group,rows};
    });
    list.append(empty);
    search.oninput=()=>{
      const query=search.value.trim().toLowerCase();
      for (const {group,rows} of groups) {
        for (const {row,terms} of rows) row.hidden=!terms.includes(query);
        group.hidden=rows.every(({row})=>row.hidden);
      }
      empty.hidden=groups.some(({group})=>!group.hidden);
      list.scrollTop=0;
    };
    const picker=make("div",undefined,"clone-language-picker");
    const field=make("div",undefined,"search-field");
    field.append(tools.icon("search"),search);
    picker.append(field,list);
    modal("台词语言或方言",picker);
    list.querySelector('[aria-pressed="true"]')?.scrollIntoView({block:"nearest"});
  }
  function composeDraft(source) {
    // Old projects stored the engine choice with the voice. Only restore composition fields.
    const values = {...defaults};
    for (const key of ["text","voice","refId","transcript"]) {
      if (source[key]!==undefined) values[key]=source[key];
    }
    return values;
  }
  function usesReference() {return !!draft.refId;}
  function selectedVoiceId() {return usesReference() ? draft.refId : draft.voice;}
  function currentVoices() {return usesReference() ? voiceLibrary.dots : voiceLibrary.lite;}
  function selectVoice(row) {
    stopAudio();
    if (typeof row?.id==="string") {
      draft.refId=row.id;
      draft.transcript=row.transcript || "";
    } else {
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
      options.hidden=!visible.length && (key==="dots" || usesReference());
      for (const row of visible) {
        const choice=button(row.name,()=>selectVoice(row));
        choice.setAttribute("aria-pressed",String(row.id===selectedVoiceId()));
        choice.title=row.name;
        options.append(choice);
      }
      if (key==="lite" && !usesReference() && !visible.some(row=>row.id===draft.voice)) {
        options.append(make("p",draft.voice<0?"请在设置中添加或显示音色。":"本次使用作品音色 · "+speakers[draft.voice]));
      }
    }
    get("audition").disabled=!usesReference() && draft.voice<0;
    const grid=get("voice-grid");
    grid.hidden=![...grid.children].some(options=>!options.hidden && options.childElementCount);
  }

  async function saveLibrary(rows, selected, key="lite", view="all") {
    if (savingLibrary) throw new Error("正在保存，请稍候");
    const rhythm=key==="rhythm";
    savingLibrary=true;
    const body=get("dialog-body");
    try {
      body.inert=true;
      if (rhythm) {
        await persistRhythms(rows);
        rhythms=rows;
        if (selected!==undefined) selectRhythm(selected);
        else paintRhythms();
      } else {
        const next={...voiceLibrary,[key]:rows};
        if (JSON.stringify(next).length>19000) throw new Error("保存的音色过多，请先移除不用的音色");
        await api("voiceLibrary",next);
        voiceLibrary=next;
        if (selected!==undefined) selectVoice(selected);
        else paintVoiceOptions();
        if (page==="clone") paintStudio();
      }
      if (dialog.open) {
        if (rhythm) openRhythmSettings(view);
        else openVoiceSettings(view);
        if (selected) dialog.querySelector('.voice-name[aria-pressed="true"]')?.scrollIntoView({block:"nearest"});
      }
    } finally {
      body.inert=false;savingLibrary=false;
    }
  }

  const editor=createReferenceEditor({
    get,make,button,modal,preview,player,stopAudio,status,dialogStatus,api,fileAction,trim,referenceText,icon:tools.icon,
    get demoFiles(){return previewPath ? usingDemoFiles : null;},
    demoRecording:preview ? window.JishengDemoRecording : null,
    alternateAudio, isDenoised:take=>denoisedCopies.has(take.id), keepPlayback,
    upload:uploadWave, refresh:updateState, takes:()=>takes, busy:()=>working,
    transcriptFor:take=>voiceLibrary.dots.find(row=>row.id===take.id)?.transcript ?? referenceText(take),
    back:openVoiceSettings,
    canTranscribe:()=>canTranscribe, transcriptionBlockReason, updateTranscriptionControl,
    transcribe:take=>parallelTranscription ? transcribeAudio(take.id) : new Promise((resolve,reject)=>{
      editorASR={resolve,reject};
      startJob("asr",{id:take.id}).catch(error=>{editorASR=null;reject(error);});
    }),
    save:async (row,item)=>{
      const rows=voiceLibrary.dots;
      if (rows.some(v=>v!==row && v.name===item.name)) throw new Error("已有同名音色，请换个名称");
      if (rows.some(v=>v!==row && v.id===item.id)) throw new Error("请直接编辑已保存的这段录音");
      const updated=row ? rows.map(v=>v===row?item:v) : [...rows,item];
      await saveLibrary(updated,!item.hidden && (!row || row.id===selectedVoiceId()) ? item : undefined,"dots");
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
      const listen=tools.withIcon(button("试听音色",()=>auditionVoice(listen,sources[source.selectedIndex].id),"sample-voice"),"play");
      source.addEventListener("change",stopAudio);
      const picker=make("div",undefined,"voice-source-field");
      picker.append(sourceLabel,listen);
      fields.push(picker,nameLabel);
      fields.push(button("保存",async ()=>{
        const title=name.value.trim();
        if (!title || rows.some(v=>v!==row && v.name===title)) {
          dialogStatus(title ? "已有同名音色，请换个名称" : "请填写音色名称",true);
          name.focus();
          return;
        }
        const item={id:sources[source.selectedIndex].id,name:title,hidden:row?.hidden ?? false};
        const updated=row ? rows.map(v=>v===row ? item : v) : [...rows,item];
        await saveLibrary(updated,!row || selectedVoiceId()===row.id ? item : undefined);
      },"voice-primary"));
    } else fields.push(make("p","全部内置音色均已添加。"));
    if (sources.length) fields.push(tools.confirmButtons(fields.pop(),()=>row ? openVoiceSettings() : dialog.close()));
    modal(row?"编辑音色":"添加内置音色",...fields);
    dialog.scrollTop=0;
  }

  function openVoiceSettings(view="all") {
    openLibrary("音色",view,voiceLibrary);
  }
  function openRhythmSettings(view="all") {
    openLibrary("风格",view,{rhythm:rhythms});
  }
  function openLibrary(type,view,groups) {
    stopAudio();
    const adding=view==="add";
    const hidden=view==="hidden";
    const open=type==="风格" ? openRhythmSettings : openVoiceSettings;
    const entries=Object.values(groups).flat();
    const count=entries.filter(row=>row.hidden===hidden).length;
    const scroll=dialog.open ? dialog.querySelector(".voice-library-list")?.scrollTop : undefined;
    const toolbar=make("div",undefined,"voice-library-tools");
    if (type==="音色") toolbar.classList.add("voice-source-tabs");
    const tabs=make("div",undefined,"ref-tabs");
    for (const [id,verb] of [["all","全部"],["add","添加"],["hidden","隐藏"]]) {
      const name=verb+type;
      const tab=button(name,()=>{
        if (id===view) return;
        if (adding && type==="音色") editor.exit();
        open(id);
      });
      tab.setAttribute("aria-pressed",String(id===view));
      if (id==="all") tab.append(make("span",entries.filter(row=>!row.hidden).length));
      tab.setAttribute("aria-label",name);
      tabs.append(tab);
    }
    toolbar.append(tabs);
    if (adding) {
      if (type==="风格") editRhythm(null,toolbar);
      else editor.open(null,null,toolbar);
      return;
    }
    const list=make("div",undefined,"voice-library-list");
    if (!count) {
      const empty=make("div",undefined,"library-empty");
      empty.append(tools.icon(hidden?"hide":type==="风格"?"tune":"voice"),
        make("p",hidden?"没有隐藏的"+type:"还没有显示的"+type));
      list.append(empty);
    }
    for (const [key,library] of Object.entries(groups)) {
      const rows=library.filter(row=>row.hidden===hidden);
      if (!rows.length) continue;
      const group=make("section",undefined,"voice-library-group");
      group.dataset.library=key;
      rows.forEach((row,index)=>{
        const rhythm=key==="rhythm";
        const builtIn=rhythm ? defaultRhythmById.has(row.id) : key==="lite" && row.id<defaultVoiceCount;
        const selectedId=rhythm ? edit.preset : selectedVoiceId();
        const current=row.id===selectedId;
        const line=make("div",undefined,"voice-library-row");
        line.setAttribute("role","group");
        line.setAttribute("aria-label",row.name);
        const choice=button(row.name,()=>{
          if (rhythm) selectRhythm(row);
          else selectVoice(row);
          open();
        },"voice-name");
        choice.setAttribute("aria-label",row.name);
        if (rhythm) {
          choice.replaceChildren(make("span",row.name,"rhythm-name"),make("span",row.speed+"%","rhythm-rate"));
        }
        if (builtIn) choice.append(make("span",rhythm?"预设":"内置","voice-origin"));
        const detail=[];
        if (builtIn) detail.push(rhythm ? "应用预设" : "内置"+type);
        if (rhythm) detail.push("语速 "+row.speed+"%，提示词 "+(row.style || "无"));
        if (detail.length) choice.setAttribute("aria-description",detail.join("，"));
        choice.setAttribute("aria-pressed",String(current));
        choice.disabled=hidden;
        if (!hidden) line.append(reorderHandle(line,key,library,rows,index));
        line.append(choice);
        const next=library.find(v=>v!==row && !v.hidden) ||
          (!rhythm && voiceLibrary[key==="dots"?"lite":"dots"].find(v=>!v.hidden));
        const fallback=current ? next || null : undefined;
        line.append(button(hidden?"显示":"隐藏",()=>{
          const item={...row,hidden:!hidden};
          const updated=library.map(v=>v===row ? item : v);
          const selected=hidden && (current || selectedId===-1) ? item : fallback;
          return saveLibrary(updated,selected,key,view);
        },"voice-link"));
        if (!builtIn) {
          line.append(button("编辑",()=>{
            if (rhythm) editRhythm(row);
            else if (key==="dots") editor.open(row);
            else editVoice(row);
          },"voice-link"));
        }
        line.append(button("删除",()=>{
          const note=rhythm ? "已生成的作品会保留。" : "录音和已生成的作品会保留。";
          modal("删除"+type,make("p","从"+type+"列表删除「"+row.name+"」？"+note),
            tools.confirmButtons(button("确认删除",()=>saveLibrary(library.filter(v=>v!==row),fallback,key,view),"voice-delete"),()=>open(view)));
        },"voice-link voice-delete"));
        for (const action of line.querySelectorAll(".voice-link")) {
          const symbol={"编辑":"edit","隐藏":"hide","显示":"show","删除":"remove"}[action.textContent];
          tools.withIcon(action,symbol,true);
        }
        group.append(line);
      });
      list.append(group);
    }
    const extra=[];
    if (type==="音色" && !hidden && voiceLibrary.lite.length<speakers.length) {
      extra.push(tools.withIcon(button("选择内置音色",()=>editVoice(),"add-voice"),"add"));
    }
    modal(type==="风格"?"配音风格设置":"整段音色设置",toolbar,list,...extra);
    dialog.scrollTop=0;
    if (scroll!==undefined) list.scrollTop=scroll;
    else list.querySelector('.voice-name[aria-pressed="true"]')?.scrollIntoView({block:"nearest"});
  }
  function reorderHandle(line,key,library,rows,index) {
    const handle=make("button",undefined,"voice-reorder");
    handle.type="button";
    handle.disabled=rows.length<2;
    handle.setAttribute("aria-label","排序 "+rows[index].name+"，可拖动或使用上下方向键");
    const move=async dest=>{
      const order=rows.slice();
      order.splice(index,1);
      order.splice(dest,0,rows[index]);
      let visible=0;
      await saveLibrary(library.map(item=>item.hidden?item:order[visible++]),undefined,key);
      const handles=dialog.querySelectorAll('[data-library="'+key+'"] .voice-reorder');
      handles[dest]?.focus({preventScroll:true});
    };
    setupLibraryDrag(handle,line,index,rows.length,move);
    return handle;
  }
  function setupLibraryDrag(handle,line,index,count,move) {
    setupRowDrag(handle,line,()=>savingLibrary || count<2 ? null : {
      index,move,list:line.closest(".voice-library-list"),
      items:[...line.parentElement.querySelectorAll(".voice-library-row")]
    },error=>dialogStatus(error.message,true));
  }
  function setupRowDrag(handle,line,context,report) {
    let dragged=false;
    // Suppress a fling on release so the next tap is not consumed by native scrolling.
    handle.addEventListener("touchmove",event=>{
      if (event.cancelable && line.classList.contains("voice-dragging")) event.preventDefault();
    },{passive:false});
    handle.addEventListener("click",event=>{
      if (dragged && event.detail) event.stopImmediatePropagation();
      dragged=false;
    },true);
    handle.onkeydown=event=>{
      const step={ArrowUp:-1,ArrowDown:1}[event.key];
      if (!step) return;
      event.preventDefault();
      const drag=context();
      if (!drag) return;
      const dest=drag.index+step;
      if (dest>=0 && dest<drag.items.length) drag.move(dest).catch(report);
    };
    handle.onpointerdown=event=>{
      if (!event.isPrimary || event.button!==0 || line.parentElement.querySelector(".voice-dragging")) return;
      dragged=false;
      const drag=context();
      if (!drag) return;
      const {index,items,move,list,inset=0,valid}=drag;
      const pointer=event.pointerId;
      const tops=items.map(item=>item.offsetTop);
      const heights=items.map(item=>item.offsetHeight);
      const gap=parseFloat(getComputedStyle(line.parentElement).rowGap) || 0;
      const scale=line.getBoundingClientRect().height/line.offsetHeight;
      const effects=new Map();
      const offsets=new Map();
      const reduced=matchMedia("(prefers-reduced-motion: reduce)").matches;
      const startScroll=list.scrollTop;
      const startY=event.clientY;
      let y=startY, destination=index, frame;
      const translate=(item,offset,duration)=>{
        if ((offsets.get(item) ?? 0)===offset) return;
        const from=getComputedStyle(item).transform;
        effects.get(item)?.cancel();
        offsets.set(item,offset);
        effects.set(item,item.animate([{transform:from},{transform:`translateY(${offset}px)`}],
          {duration:reduced?0:duration,easing:"ease-out",fill:"forwards"}));
      };
      const update=()=>{
        if (!handle.isConnected || (valid && !valid())) {
          finish({pointerId:pointer,type:"pointercancel"});
          return;
        }
        if (!dragged && Math.abs(y-startY)<5) {
          frame=requestAnimationFrame(update);
          return;
        }
        dragged=true;
        const bounds=list.getBoundingClientRect();
        if (y<bounds.top+inset+28) list.scrollTop-=8;
        else if (y>bounds.bottom-28) list.scrollTop+=8;
        const travel=(y-startY)/scale+list.scrollTop-startScroll;
        const delta=Math.max(tops[0]-tops[index],Math.min(
          tops.at(-1)+heights.at(-1)-heights[index]-tops[index],travel));
        const center=tops[index]+heights[index]/2+travel;
        destination=index;
        items.forEach((item,i)=>{
          const crossed=i<index ? center<=tops[i]+heights[i]/2 : i>index && center>=tops[i]+heights[i]/2;
          if (crossed && (destination===index || i>index)) destination=i;
          translate(item,i===index?delta:crossed?(i<index?1:-1)*(heights[index]+gap):0,i===index?0:180);
        });
        frame=requestAnimationFrame(update);
      };
      const finish=async event=>{
        if (event.pointerId!==pointer) return;
        cancelAnimationFrame(frame);
        if (event.type==="pointerup" && handle.isConnected && (!valid || valid())) {
          y=event.clientY;
          update();
          cancelAnimationFrame(frame);
        }
        handle.onpointermove=handle.onpointerup=handle.onpointercancel=handle.onlostpointercapture=null;
        try {
          if (event.type==="pointerup" && destination!==index && (!valid || valid())) {
            const offset=tops[destination]-tops[index]+(destination>index?heights[destination]-heights[index]:0);
            translate(line,offset,140);
            await effects.get(line)?.finished;
            if (handle.isConnected && (!valid || valid())) await move(destination);
          }
        } catch(error) {
          report(error);
        } finally {
          effects.forEach(animation=>animation.cancel());
          line.classList.remove("voice-dragging");
        }
      };
      handle.setPointerCapture(pointer);
      line.classList.add("voice-dragging");
      handle.onpointermove=event=>{if(event.pointerId===pointer)y=event.clientY;};
      handle.onpointerup=handle.onpointercancel=handle.onlostpointercapture=finish;
      frame=requestAnimationFrame(update);
    };
  }
  function confirmAction(title,text,action) {
    modal(title,make("p",text),tools.confirmButtons(button("确认",async () => {
      await action();
      dialog.close();
    },"voice-delete")));
  }
  async function fileAction(action,payload,label,onProgress) {
    checkFileAction(action==="removeModel" || action==="importScanned" ||
      (action==="pick" && modelFiles.some(model=>model.kind===payload.kind)));
    working = true;
    updateJobButton();
    status(label);
    try {
      const value = await api(action,payload,onProgress);
      await updateState();
      status("");
      return value;
    } catch (error) {
      status("");
      throw error;
    } finally { working = false; updateJobButton(); }
  }
  function more(take) {
    const items = [tools.takeInfo(take,cloneLanguageNames.get(take.language))];
    if (take.fireVoice) items.push(button("加载配音设置",()=>{
      if (!takes.some(t=>t.id===take.refId)) throw new Error("原参考录音已删除");
      draft=composeDraft(take);
      queueSave();showPage("compose");status("已加载配音设置");
    }));
    else if (isStudio(take.kind)) items.push(button("加载"+titles[take.kind]+"设置",()=>{
      status("已加载"+titles[take.kind]+"设置");
      restoreStudio(take.kind,take);
      queueSave();showPage(take.kind);
    }));
    if (take.kind==="edit") items.push(button("加载编辑设置",()=>{
      if (!takes.some(t=>t.id===take.sourceId)) throw new Error("原音频已删除，请直接编辑这份作品");
      edit={sourceId:take.sourceId,text:take.text,style:take.style,speed:take.speed,preset:take.preset};
      edit.preset=matchingPreset(edit);
      queueSave();showPage("edit");
    }));
    else if (take.speed && !take.fireVoice) items.push(button("加载配音设置",() => {
      draft = composeDraft(take);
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
    if (models[0] && validReference(take)) items.push(button("设为参考音色",() => setReference(take)));
    items.push(button("保存音色",()=>saveTakeVoice(take)));
    items.push(button("音频分析",async () => {
      const result = await api("analyze",{id:take.id});
      const values=make("div",undefined,"analysis-rows");
      for (const line of result.text.split("\n")) if (line.trim()) values.append(make("p",line.trim()));
      modal("音频分析",make("h3",take.text.slice(0,80),"take-caption"),values);
    }),button("删除作品",() => confirmDeleteTake(take)));
    const operations=make("div",undefined,"work-operations");
    const symbols={"复制台词":"copy","用于声音克隆":"clone","设为参考音色":"voice","保存音色":"save","音频分析":"tune","删除作品":"remove"};
    for (const action of items.slice(1)) {
      const key=symbols[action.textContent] || "history";
      if (key==="remove") action.classList.add("voice-delete");
      if (key==="history") action.classList.add("restore-settings");
      operations.append(tools.withIcon(action,key));
    }
    const info=make("details",undefined,"take-details");
    info.append(make("summary","作品详情"),items[0]);
    modal("作品操作",make("h3",take.text.slice(0,80),"take-caption"),operations,info);
  }
  function confirmDeleteTake(take) {
    return confirmAction("删除作品","确定删除这段音频和配音设置？",async () => {
      stopAudio();
      await fileAction("delete",{id:take.id},"正在删除");
      pruneDenoisedCopies();
      voiceLibrary.dots = voiceLibrary.dots.filter(row=>row.id!==take.id);
      if (draft.refId === take.id) { draft.refId = ""; draft.transcript = ""; queueSave(); }
      if (studio.clone.refId === take.id) { studio.clone.refId="";studio.clone.transcript="";queueSave(); }
      if (edit.sourceId===take.id) { clearEditSource();queueSave();if (page==="edit") paintEdit(); }
      if (page==="compose") paintCompose();
      if (isStudio(page)) paintStudio();
      if (page==="works") paintWorks();
      status("作品已删除");
    });
  }
  async function trim(take,returnToEditor,limit=12000) {
    stopAudio();
    if (take.duration < 200) throw new Error("音频过短");
    const slider = (name,value) => {
      const label = make("label",name);
      const range = make("input");
      range.setAttribute("aria-label",name);
      range.type = "range"; range.min=0; range.max=take.duration; range.value=value;
      label.append(range);
      return {label,range};
    };
    const start=slider("起点",0), end=slider("终点",returnToEditor ? Math.min(limit,take.duration) : take.duration);
    const bounds=make("div",undefined,"trim-bounds");
    bounds.append(start.label,end.label);
    const hint=make("p");
    const plot=make("canvas",undefined,"wave-plot");
    plot.width=320; plot.height=64; plot.setAttribute("aria-label","音频波形");
    let peaks=[];
    function update() {
      const from=Number(start.range.value),to=Number(end.range.value);
      hint.textContent=to>from ? "选中 "+((to-from)/1000).toFixed(2)+" 秒" : "终点需晚于起点";
      hint.classList.toggle("visual-error",to<=from);
      start.label.dataset.time=(from/1000).toFixed(2)+" 秒";
      end.label.dataset.time=(to/1000).toFixed(2)+" 秒";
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
    modal(returnToEditor && limit===60000 && take.duration>limit ? "裁剪至 60 秒内" : "裁剪音频",plot,player(take,{start:start.range,end:end.range}),bounds,hint,
      button(returnToEditor?"应用裁剪":"另存为作品",async () => {
        const from=Number(start.range.value),to=Number(end.range.value);
        if (to-from<100) throw new Error("请保留至少 0.1 秒音频");
        if (returnToEditor && to-from>limit) throw new Error("请将录音裁剪到 "+limit/1000+" 秒以内");
        stopAudio();
        const result=await fileAction("trim",{id:take.id,start:from,end:to},"正在裁剪");
        if (returnToEditor) return returnToEditor(takes.find(t=>t.id===result.id));
        showSavedWave(); status("裁剪已另存");
      },"voice-primary"),...(returnToEditor?[button("取消",()=>returnToEditor(null))]:[]));
    dialog.scrollTop=0;
    update();
    // Drawing a waveform must not keep the file picker busy after import.
    api("peaks",{id:take.id}).then(data=>{
      if (!dialog.open || !plot.isConnected) return;
      peaks=data.peaks;
      update();
    }).catch(()=>{
      if (dialog.open && plot.isConnected) plot.hidden=true;
    });
  }
  function validReference(take) { return take && take.duration>=1000 && take.duration<=12000; }
  function referenceText(take) {
    return (take.speed || isStudio(take.kind)) && take.text.length<=260 ? take.text : "";
  }
  function setReference(take,target="compose") {
    if (!validReference(take)) throw new Error("请选择或裁剪为 1 至 12 秒的参考音频");
    const text=voiceLibrary.dots.find(row=>row.id===take.id)?.transcript ?? referenceText(take);
    if (target==="clone") {
      studio.clone.refId=take.id;studio.clone.transcript=text;
      queueSave();showPage("clone");
      if (!job) status("");
      return;
    }
    draft.refId=take.id; draft.transcript=text;
    queueSave(); showPage("compose");
  }
  function receiveReference(take,target) {
    if (!take) throw new Error("录音已失效，请重新选择");
    if (validReference(take)) return setReference(take,target);
    editReference(take,target);
  }

  function editReference(take,target,transcript) {
    editor.openReference(take,(result,text)=>{
      setReference(result,target);
      if (target==="clone") {
        studio.clone.transcript=text;
        studioField("clone-transcript","clone","transcript");
      } else {
        draft.transcript=text;
        get("reference-text").value=text;
      }
      queueSave();
    },transcript);
  }

  function showSavedWave() {
    showPage("works",{scope:"material",pickFor:referencePick});
  }
  async function pick(kind,folder=false,scanOnly=false,importFound=false) {
    const model=modelFiles.find(info=>info.kind===kind);
    checkFileAction(!!model);
    const target=page;
    if (preview) {
      if (model) return previewModelPicker(modelFiles.indexOf(model),folder);
      get("browser-wave").accept=kind==="ref" ? ".wav,audio/wav" : "audio/*,.wav,.mp3,.m4a,.aac,.ogg,.flac";
      if (["clone","edit"].includes(target) || previewPath) return usingDemoFiles(async select=>{
        const file=await select("audio");
        if (file) await importPickedWave(file,kind,target);
      });
      fileMode=kind;fileTarget=target;
      get("browser-wave").click();
      return;
    }
    let progress;
    if (model) {
      progress=make("progress");
      progress.max=100;
      progress.setAttribute("aria-label","导入模型进度");
      modal(scanOnly?"扫描模型文件":"导入 "+model.shortName,make("p",model.file,"model-filename"),progress);
    }
    let outcome;
    try {
      outcome=await fileAction(importFound?"importScanned":"pick",folder ? {kind,folder:true,scanOnly} : {kind},folder?"请选择模型文件夹":importFound?"正在导入模型":model?"请选择模型文件":"等待文件选择",value=>{
        if (!progress) return;
        if (value<0) {
          progress.removeAttribute("value");
          dialogStatus("正在扫描文件夹…",false);
          return;
        }
        progress.value=value;
        if (dialog.open && progress.isConnected) dialogStatus(value===100?"校验完成":"复制并校验中 · "+value+"%",false);
      });
    } catch (error) {
      if (dialog.open && progress?.isConnected) {
        modal(scanOnly?"扫描结果":"导入失败",make("p",error.message,"visual-error"),button(folder?"重新选择文件夹":"重新选择文件",()=>pick(kind,folder,scanOnly),"voice-primary"));
        return;
      }
      throw error;
    }
    if (scanOnly && outcome.found) {
      if (dialog.open && progress?.isConnected) scanResult(model,()=>pick(kind,false,false,true));
      return;
    }
    if (progress?.isConnected) dialog.close();
    if (outcome.cancelled) return;
    if (kind === "ref" || kind === "voice") receiveReference(takes.find(t=>t.id===outcome.id),target);
    else if (kind === "wav" && target==="edit") return selectEditSource(takes.find(t=>t.id===outcome.id));
    else if (kind === "wav") showSavedWave();
    else {
      showPage(target);
      status("已导入 "+model.shortName);
    }
  }
  async function exportTake(take) {
    if (previewPath) return usingDemoFiles(async ()=>{
      const path=await JishengDemoDocuments.saveWave(root,modelFiles,take);
      if (path) status("已另存至模拟手机 · "+path);
    });
    if (preview) {
      const link=make("a");
      link.href=previewPath+"/audio/"+encodeURIComponent(take.id)+".wav";
      link.download="即声-"+take.id+".wav";
      link.click();
    } else {
      const result=await fileAction("pick",{kind:"export",id:take.id},"等待保存位置");
      if (!result.cancelled) status("已导出 WAV");
    }
  }
  const tuningDefaults={mfThreads:4,editThreads:4,fireThreads:4,seed:1234,steps:4};
  function readTuning() {
    try { return {...tuningDefaults,...JSON.parse(localStorage.getItem(settingsPrefix+"voice.tuning"))}; }
    catch { return {...tuningDefaults}; }
  }
  function modelSettings(i) {
    const values=readTuning(), fields=make("div",undefined,"model-tuning"), actions=make("div",undefined,"ref-footer");
    const inputs={};
    function field(key,title,min,max) {
      const row=make("div",undefined,"tuning-row"), label=make("label",title), input=make("input");
      Object.assign(input,{type:"number",min,max,required:true,value:values[key],inputMode:"numeric",id:"tuning-"+key});
      label.htmlFor=input.id;
      const name=make("div");
      name.append(label,make("small",min+" – "+max));
      const steps=make("div",undefined,"stepper");
      function step(delta) {
        const control=button(delta<0?"−":"+",()=>{
          const next=Number.isFinite(input.valueAsNumber) ? Math.round(input.valueAsNumber)+delta : values[key];
          input.value=Math.max(min,Math.min(max,next));
        });
        control.setAttribute("aria-label",(delta<0?"减少":"增加")+title);
        return control;
      }
      steps.append(step(-1),input,step(1));
      row.append(name,steps);fields.append(row);inputs[key]=input;
    }
    field(["mfThreads","editThreads","fireThreads","fireThreads"][i],"CPU 线程数",1,8);
    if (i===0) field("seed","随机种子",0,999999);
    if (i>=2) field("steps","推理步数",1,16);
    fields.append(make("p",i>=2 ? "两款 FireRed 模型共用设置。步数越多，生成通常越慢。" :
      i===0 ? "固定种子有助于复现同一段配音。" : "仅在调整语速或语气时使用。"));
    actions.append(button("恢复默认",()=>{
      for (const key in inputs) inputs[key].value=tuningDefaults[key];
    }),button("保存",()=>{
      for (const [key,input] of Object.entries(inputs)) {
        if (!input.reportValidity()) return;
        values[key]=input.valueAsNumber;
      }
      localStorage.setItem(settingsPrefix+"voice.tuning",JSON.stringify(values));
      if (i===0) updateJobButton();
      dialog.close();status("已保存，下次生成生效");
    }));
    actions.lastChild.classList.add("voice-primary");
    const name=make("h3",models[i].name,"model-name");
    name.prepend(modelIcon(i));
    modal("高级设置",name,fields,actions);
  }
  function showModelImport(index) {
    const model=models[index], info=modelFiles[index];
    if (!model || !info) return;
    const title=make("h3",model.name,"model-name");
    title.prepend(modelIcon(index));
    const filename = index===asrIndex ? [make("p",info.file,"model-filename")] : [];
    modal("导入模型",title,...filename,...modelImportButtons(info));
  }

  function modelImportButtons(info) {
    const choose=button("选择模型文件",()=>pick(info.kind),"voice-primary");
    if (preview) return [choose,button("扫描模型文件夹",()=>pick(info.kind,true,true))];
    return [choose,button("选择模型文件夹",()=>pick(info.kind,true)),button("扫描模型文件",()=>pick(info.kind,true,true))];
  }
  function scanResult(model,importFile) {
    modal("扫描结果",make("strong",model.file),make("p",model.size),
      button("导入此模型",importFile,"voice-primary"));
  }

  async function previewModelPicker(index,folder,chooseNewFolder=false) {
    checkFileAction(true);
    const model=modelFiles[index];
    const source=previewPath;
    const state=JishengDemoDocuments.modelState(source);
    const revision=++modelPickerRevision;
    const opener=dialog.open ? get("dialog-body").firstElementChild : null;
    const isCurrent=()=>revision===modelPickerRevision && source===previewPath;
    const valid=file=>file.name.toLowerCase()===model.file && file.value?.modelIndex===index;
    const retry=()=>previewModelPicker(index,folder,true);
    function show(title,...items) {
      items[0].dataset.modelOperation="";
      modal(title,...items);
    }
    function importFile(selection) {
      if (!isCurrent()) return;
      if (state.files.has(model.file)) {
        dialog.close();
        status(model.shortName+" 已模拟导入");
        return;
      }
      const progress=make("progress");
      progress.max=100;
      progress.value=0;
      progress.setAttribute("aria-label","模拟导入进度");
      const label=make("p","正在读取文件…");
      label.setAttribute("role","status");
      show("模拟导入",make("strong",selection.name),label,progress);
      const timer=setInterval(()=>{
        if (!isCurrent() || !dialog.open || !progress.isConnected) { clearInterval(timer); return; }
        progress.value+=25;
        label.textContent="正在导入 · "+progress.value+"%";
        if (progress.value<100) return;
        clearInterval(timer);
        state.files.add(model.file);
        JishengDemoDocuments.saveModelState(source);
        syncModels();
        dialog.close();
        if (page==="models") paintModels();
        updateJobButton();
        status("模拟导入完成");
      },250);
    }
    await usingDemoFiles(async ()=>{
      const entries=await JishengDemoDocuments.entries(modelFiles);
      if (!isCurrent() || (opener && (!opener.isConnected || !dialog.open))) return;
      let selection=folder && !askFolderAccess && !chooseNewFolder && state.directory
        ? AndroidFilePicker.resolveDirectory(entries,state.directory) : null;
      if (!selection) {
        selection=await AndroidFilePicker.open({
          root,appName:"即声",mode:folder ? "directory" : "file",entries,
          initialPath:["下载"],accept:file=>file.name.toLowerCase().endsWith(".gguf")
        });
        if (!selection || !isCurrent()) return;
        if (folder) {
          state.directory=selection.path;
          JishengDemoDocuments.saveModelState(source);
        }
      }
      if (!folder) {
        if (valid(selection.entry)) importFile(selection);
        else show("导入失败",make("p","请选择 "+model.file),button("重新选择文件",retry,"voice-primary"));
        return;
      }

      const meter=make("progress");
      meter.setAttribute("aria-label","正在扫描文件夹");
      show("正在扫描文件夹",make("p",selection.path.join(" / ")),meter);
      await new Promise(resolve=>setTimeout(resolve,300));
      if (!isCurrent() || !dialog.open || !meter.isConnected) return;
      const matches=AndroidFilePicker.scanFiles(selection,valid);
      const change=button("重新选择文件夹",retry);
      if (!matches.length) {
        show("扫描结果",make("p","未找到 "+model.file),make("small",selection.path.join(" / ")),change);
      } else if (matches.length===1) {
        const file=matches[0];
        show("扫描结果",make("strong",file.name),make("p",file.path.slice(0,-1).join(" / ")+" · "+model.size),
          button("导入此模型",()=>importFile(file),"voice-primary"),change);
      } else {
        show("扫描结果",make("p","请选择要导入的文件"),
          ...matches.map(file=>button(file.path.join(" / "),()=>importFile(file))),change);
      }
    });
  }
  function modelIcon(index) {
    const symbol=tools.icon(["voice","tune","design","clone","text"][index]);
    symbol.classList.add("model-symbol");
    return symbol;
  }
  function modelSpec(symbol,label,value) {
    const field=make("span");
    field.append(tools.icon(symbol),make("span",label),make("strong",value));
    return field;
  }
  function paintModels() {
    const list=get("models");
    list.replaceChildren();
    if (!models.length) {
      list.append(make("p","模型导入需要支持 64 位 ARM 的安卓手机。","model-intro"));
      return;
    }
    for (const [i,info] of modelFiles.entries()) {
      const model=models[i];
      if (!model) continue;
      const card=make("section",undefined,"voice-card model-card");
      const title=make("div",undefined,"voice-title");
      let state="未导入";
      if (model.installed) state=i===asrIndex ? "内置" : preview && localModels[i].installed ? "本机可用" : "已导入";
      if (importedInPreview(i)) state="模拟已导入";
      const badge=make("output",state);
      if (!model.installed) badge.classList.add("model-missing");
      title.append(modelIcon(i),make("h2",model.name),badge);
      const specs=make("div",undefined,"model-specs");
      specs.append(modelSpec("storage","文件",info.size));
      if (info.memory) specs.append(modelSpec("ram","可用内存约",info.memory));
      card.append(title,make("p",info.purpose),specs);
      const actions=make("div",undefined,"voice-options");
      if (!model.installed && i!==asrIndex) {
        actions.classList.add("model-import-actions");
        actions.append(...modelImportButtons(info));
      }
      if (i===2 && model.installed) actions.append(button("音色设计",()=>showPage("design")));
      if ((i===2 || i===3) && model.installed) {
        actions.append(button("声音克隆",()=>useCloneModel(i===3?"base":"instruct")));
      }
      if (i===0 && model.installed) actions.append(button("使用模型",()=>showPage("compose")));
      if (i===1 && model.installed) actions.append(button("声音编辑",()=>showPage("edit")));
      if (model.installed && i!==asrIndex) {
        actions.append(tools.withIcon(button("高级设置",()=>modelSettings(i),"model-configure"),"tune"));
      }
      if (preview && model.installed) {
        actions.append(tools.withIcon(button("导入模型",()=>showModelImport(i)),"info",true));
      } else if (model.installed && i!==asrIndex) {
        actions.append(tools.withIcon(button("移除模型",()=>{
          confirmAction("移除模型","移除应用里的模型文件，已生成的作品保留。",async ()=>{
            await fileAction("removeModel",{index:i},"正在移除模型");
            paintModels();
          });
        },"voice-delete"),"remove",true));
      }
      card.append(actions);
      list.append(card);
    }
  }
  function taskRow(item,state) {
    const row=make("section",undefined,"task-row");
    row.dataset.jobId=item.id;
    row.dataset.state=state;
    const selectable=canEditTask(item);
    const body=selectable ? button("",()=>chooseQueuedEdit(item,body),"task-select") : row;
    if (selectable) {
      body.setAttribute("aria-label","选择"+taskLabel(item)+"进行声音编辑，"+item.text);
      row.append(body);
    }
    const name=make("span",undefined,"task-name");
    name.append(tools.icon(taskIcons[item.kind]),taskLabel(item));
    body.append(name);
    if (item.text) body.append(make("span",item.text.trim(),"task-text"));
    body.append(make("span","","task-status"));
    const waiting=state==="waiting";
    const remove=button(waiting?"移除":"取消",async ()=>{
      remove.disabled=true;
      try {
        await cancelJob(item.id,waiting);
      } finally {
        remove.disabled=false;
      }
    });
    if (selectable) {
      const actions=make("div",undefined,"task-actions");
      const follow=button("声音编辑",()=>chooseQueuedEdit(item,follow),"task-follow");
      actions.append(follow,remove);
      row.append(actions);
    } else row.append(remove);
    if (waiting) {
      const order=make("div",undefined,"task-order");
      order.hidden=true;
      order.setAttribute("role","group");
      order.setAttribute("aria-label","调整任务顺序");
      for (const [step,label] of [[-1,"上移"],[1,"下移"]]) {
        const move=button(label,()=>moveWaitingTask(item.id,step));
        move.dataset.step=step;
        order.append(move);
      }
      const handle=button("",()=>{
        order.hidden=!order.hidden;
        handle.setAttribute("aria-expanded",String(!order.hidden));
      },"task-grip");
      handle.setAttribute("aria-expanded","false");
      setupRowDrag(handle,row,()=>taskDrag(row),error=>status(error.message,true));
      row.prepend(handle);
      row.append(order);
    }
    return row;
  }
  // A task stays after its source and before the first edit that uses its result.
  function taskDrag(row) {
    if (movingTask || page!=="tasks") return null;
    const rows=[...inlineQueue.children];
    const from=rows.indexOf(row);
    const items=activeTasks;
    if (from<1 || items[from]?.id!==row.dataset.jobId) return null;
    const first=Math.max(1,items.findIndex(t=>t.id===items[from].sourceJobId)+1);
    const child=items.findIndex(t=>t.sourceJobId===items[from].id);
    const end=child<0 ? items.length : child;
    if (end-first<2) return null;
    return {
      list:root.querySelector(".voice-content"),
      inset:root.querySelector(".voice-header").getBoundingClientRect().height,
      items:rows.slice(first,end),index:from-first,
      valid:()=>page==="tasks" && activeTasks.length===items.length && items.every((t,i)=>activeTasks[i].id===t.id),
      move:dest=>moveWaitingTask(items[from].id,dest+first-from)
    };
  }
  let movingTask=false;
  async function moveWaitingTask(id,step) {
    if (movingTask) return;
    const items=activeTasks;
    const from=items.findIndex(item=>item.id===id);
    const target=from+step;
    if (from<1 || target<1 || !items[target]) return;
    movingTask=true;
    try {
      await api("reorderQueue",{id,neighborId:items[target].id,step});
    } catch (error) {
      // A running desktop preview may still only support adjacent moves.
      if (!preview || Math.abs(step)===1 || error.message!=="无效的移动方向") throw error;
      const direction=Math.sign(step);
      for (let i=from;i!==target;i+=direction)
        await api("reorderQueue",{id,neighborId:items[i+direction].id,step:direction});
    } finally {
      await pollJob();
      movingTask=false;
    }
  }
  function renderQueue(list,items,limit=items.length) {
    // Keep existing controls under the user's finger while the engine updates progress.
    const rows=new Map([...list.children].map(el=>[el.dataset.key,el]));
    let index=0;
    function place(key,create) {
      const node=rows.get(key) || create();
      node.dataset.key=key;
      if (node!==list.children[index]) list.insertBefore(node,list.children[index] || null);
      index++;
      return node;
    }
    function entry(item,state,detail,queueIndex) {
      const key=state+"-"+item.id;
      const row=place(key,()=>taskRow(item,state));
      row.classList.toggle("task-selected",page==="edit" && edit.sourceJobId===item.id);
      const text=row.querySelector(".task-status");
      if (text.textContent!==detail) text.textContent=detail;
      const order=row.querySelector(".task-order");
      if (order) {
        const handle=row.querySelector(".task-grip");
        handle.hidden=page!=="tasks" || items.length<3;
        const previous=items[queueIndex-1], next=items[queueIndex+1];
        order.firstElementChild.disabled=queueIndex===1 || previous.id===item.sourceJobId;
        order.lastElementChild.disabled=!next || next.sourceJobId===item.id;
        handle.disabled=order.firstElementChild.disabled && order.lastElementChild.disabled;
        handle.setAttribute("aria-label","第 "+queueIndex+" 项，拖动排序或点击调整顺序");
        if (handle.hidden || handle.disabled) {
          handle.setAttribute("aria-expanded","false");
          order.hidden=true;
        }
      }
    }
    if (items.length) {
      const first=items[0];
      const stage=first.info?.replace(/ · 本机 CPU(?: · \d+ 秒)?$/, "") || "正在准备…";
      entry(first,"running",stage,0);
      const positions=new Map(items.map((t,i)=>[t.id,i]));
      // Keep the running job and newest submissions, with their real queue positions.
      const start=1+Math.max(0,items.length-limit);
      items.slice(start).forEach((item,i)=>{
        const source=positions.get(item.sourceJobId);
        entry(item,"waiting",item.sourceJobId
          ? "等待原音频"+(source>0 ? " · 来源排第 "+source+" 项" : " · 生成中")
          : "排队第 "+(start+i)+" 项",start+i);
      });
    }
    while (list.children.length>index) list.lastElementChild.remove();
  }
  function composeRequest(text) {
    const voiceName=currentVoices().find(row=>row.id===selectedVoiceId())?.name || "";
    return {...draft,text,autoLoad:true,voice:Math.max(0,draft.voice),voiceName};
  }
  function openBatch() {
    if (!models[0]) throw new Error("需要 64 位 ARM 手机");
    if (!models[0].installed) {
      if (job) throw new Error("请在任务完成后导入 MeanFlow");
      return showModelImport(0);
    }
    if (preview && !localModels[0]?.installed) throw new Error("本机缺少配音模型，请切换到模拟数据");
    if (!usesReference() && draft.voice<0) throw new Error("请先在配音页选择音色");
    const voice=make("div",undefined,"batch-voice");
    voice.append(tools.icon("voice"),composeRequest("").voiceName || "参考录音");
    const fields=make("div",undefined,"ref-fields batch-fields");
    const label=make("label","每行生成一条配音，空行会跳过");
    const area=make("textarea");
    Object.assign(area,{id:"batch-text",rows:7,value:draft.text,placeholder:"输入或粘贴多行台词"});
    const count=make("output");
    count.id="batch-count";
    area.setAttribute("aria-describedby",count.id);
    label.append(area);
    fields.append(voice,label,count);
    const actions=make("div",undefined,"ref-footer");
    const back=button("取消",()=>dialog.close());
    const submit=button("",async ()=>{
      const texts=validate();
      if (submit.disabled || working) return;
      back.disabled=submit.disabled=area.readOnly=true;
      try {
        const submitted=await startJob("tts",composeRequest(""),{texts});
        if (submitted && dialog.open && area.isConnected) {
          dialog.close();
          get("generate").scrollIntoView({block:"center"});
        }
      } finally {
        area.readOnly=back.disabled=false;
        validate();
      }
    },"voice-primary");
    submit.id="batch-submit";
    function validate() {
      const texts=[];
      let error="",total=0;
      const lines=area.value.split("\n");
      for (const [index,line] of lines.entries()) {
        const text=line.trim();
        if (!text) continue;
        total+=text.length;
        if (text.length>1500) error="第 "+(index+1)+" 行超过 1500 字";
        else if (!/[\p{L}\p{N}]/u.test(text)) error="第 "+(index+1)+" 行需要文字或数字";
        else if (texts.length===100) error="一次最多提交 100 项任务";
        else if (total>15000) error="台词总长度不能超过 15000 字";
        if (error) break;
        texts.push(text);
      }
      count.textContent=error || texts.length+" / 100 项 · "+total+" / 15000 字";
      count.classList.toggle("visual-error",!!error);
      area.setAttribute("aria-invalid",String(!!error));
      submit.textContent=error || !texts.length ? "提交任务" : "提交 "+texts.length+" 项任务";
      submit.disabled=!!error || !texts.length;
      return texts;
    }
    area.oninput=validate;
    actions.append(back,submit);
    validate();
    modal("批量配音",fields,actions);
  }
  async function cancelJob(id,waiting=false) {
    try {
      await api("cancel",{id,waiting});
    } finally {
      await pollJob();
    }
  }
  let previousSubmission="",submittedAt=0;
  async function startJob(kind,data,{fillTranscript,texts}={}) {
    if (working) throw new Error("正在处理请求，请稍后再试");
    if (recognizing()) throw new Error("正在转录原话");
    if (job && kind==="asr") throw new Error("队列运行中，暂时无法转录原话");
    if (kind==="asr" && !canTranscribe) {
      if (models[asrIndex]) return showModelImport(asrIndex);
      throw new Error("本机转录组件未就绪");
    }
    const request=kind==="asr"?data:{...data,tuning:readTuning()};
    const generating=kind!=="asr";
    const fingerprint=JSON.stringify([kind,request,texts]);
    if (job && fingerprint===previousSubmission && performance.now()-submittedAt<500) return false;
    stopAudio();
    working=true;
    updateJobButton();
    status("");
    try {
      if (generating) await saveDraft();
      const result=await api("start",{kind,data:request,texts});
      queueRevision++;
      setQueue({queue:result.queue || [{id:result.id,kind}]});
      transcription=fillTranscript ? {target:fillTranscript,id:data.id} : null;
      previousSubmission=fingerprint;
      submittedAt=performance.now();
    } finally {
      working=false;
      updateJobButton();
    }
    pollJob();
    return true;
  }
  async function pollJob() {
    clearTimeout(jobTimer);
    const version=++queueRevision;
    let delay=650;
    try {
      // Recognition belongs to the form which requested it, never the next queue item.
      if (recognizing()) {
        const result=await api("job",{id:job});
        if (version!==queueRevision || result.state==="busy") return;
        setQueue({queue:[]});
        updateJobButton();
        finishTranscription(result);
        return;
      }
      let data=await api("queue");
      if (version!==queueRevision) return;
      const finished=data.recent.filter(item=>!recentTasks.some(old=>old.id===item.id));
      if (finished.some(item=>item.state==="ok")) {
        data=await api("state");
        if (version!==queueRevision) return;
        await updateState(data);
        if (page==="works") paintWorks(true);
      }
      if (version!==queueRevision) return;
      setQueue(data);
      updateJobButton();
      if (!dialog.open && finished.length) {
        const failed=finished.find(item=>item.state==="error");
        if (failed) status(failed.info,true);
        else if (!job) status(finished[0].info);
      }
    } catch (error) {
      if (version!==queueRevision) return;
      status(error.message,true);
      delay=1800;
    } finally {
      if (version===queueRevision && job) jobTimer=setTimeout(pollJob,delay);
    }
  }
  async function transcribeAudio(id) {
    if (!canTranscribe) throw new Error("中文识别暂不可用");
    if (transcribing || recognizing()) throw new Error("正在转录，请稍候");
    transcribing=true;
    updateJobButton();
    try {
      return (await api("transcribe",{id})).text;
    } finally {
      transcribing=false;
      updateJobButton();
    }
  }
  async function recognizeSource(target) {
    const sourceId=()=>target==="clone" ? studio.clone.refId : edit.sourceId;
    const id=sourceId();
    if (!parallelTranscription) return startJob("asr",{id},{fillTranscript:target});
    const saved=pendingTranscript;
    if (saved?.id===id && saved.target===target) {
      pendingTranscript=null;
      reviewTranscript(saved,saved.text);
      return;
    }
    const text=await transcribeAudio(id);
    if (sourceId()!==id) return;
    const source={id,target};
    if (page===target && !dialog.open) reviewTranscript(source,text);
    else {
      pendingTranscript={...source,text};
      status("转录已完成，返回原话区域即可核对。");
    }
  }

  function finishTranscription(update) {
    const source=transcription;
    transcription=null;
    status("");
    if (editorASR) {
      const request=editorASR;
      editorASR=null;
      if (update.state==="transcribed") request.resolve(update.info);
      else request.reject(new Error(update.info || "转录失败"));
      return;
    }
    if (update.state!=="transcribed") return status(update.info,true);
    if (source) reviewTranscript(source,update.info);
  }
  function reviewTranscript({id,target}, result) {
    const text=make("textarea",result);
    text.rows=5;
    text.setAttribute("aria-label","转录文本");
    if (target==="edit") {
      text.maxLength=1500;
      modal("核对音频原话",text,button("填入原话",()=>{
        if (edit.sourceId!==id) throw new Error("原音频已变更，请重新识别");
        if (!text.value.trim() || text.value.length>1500) throw new Error("原话需要 1 至 1500 字");
        edit.text=text.value.trim();queueSave();showPage("edit");
      },"voice-primary"));
      return;
    }
    modal("核对录音原话",text,button("填入录音原话",()=>{
      if (studio.clone.refId!==id) throw new Error("参考录音已变更，请重新转录");
      if (!text.value.trim() || text.value.length>260) throw new Error("原话需要 1 至 260 字");
      studio.clone.transcript=text.value.trim();queueSave();showPage("clone");
    },"voice-primary"));
  }
  let auditionButton=null;
  function resetAudition() {
    if (!auditionButton) return;
    auditionButton.replaceChildren(tools.icon("play"),auditionButton.id==="audition"?"试听":"试听音色");
    auditionButton=null;
  }
  async function auditionVoice(control,id) {
    const playing=auditionButton===control && !audio.paused;
    stopAudio();
    if (playing) return;
    if (id===undefined || id===-1) throw new Error("请先选择音色");
    audio.src=typeof id==="number" ? "/speakers/"+id+".wav" : previewPath+"/audio/"+encodeURIComponent(id)+".wav";
    auditionButton=control;
    control.replaceChildren(tools.icon("pause"),"停止");
    try { await audio.play(); }
    catch (error) {
      if (auditionButton!==control || error.name==="AbortError") return;
      resetAudition();
      throw new Error("暂时无法试听，请检查音频文件");
    }
  }
  audio.addEventListener("ended",resetAudition);
  audio.addEventListener("error",resetAudition);

  const attach = (id,handler) => {
    get(id).onclick = () => Promise.resolve().then(handler).catch(error=>status(error.message,true));
  };
  for (const item of root.querySelectorAll("[data-page]")) item.onclick=()=>{
    if (!job && !working) status("");
    showPage(item.dataset.page);
  };
  if (preview) window.addEventListener("preview-models",async ()=>{
    window.AndroidFilePicker?.cancel(root);
    modelPickerRevision++;
    if (dialog.open && get("dialog-body").querySelector("[data-model-operation]")) dialog.close();
    JishengDemoDocuments.modelState(previewPath).files.clear();
    JishengDemoDocuments.saveModelState(previewPath);
    await ready;
    syncModels();
    if (!job && !working) status("");
    if (page==="models") paintModels();
    updateJobButton();
  });
  window.addEventListener("preview-action",async event=>{
    await ready;
    if (!job && !working) status("");
    window.AndroidFilePicker?.cancel(root);
    showPage(event.detail);
  });
  const buildDesignPresets=()=>({
    description:tools.presetLibrary("description","design-presets","音色描述",voiceDescriptions,10,migrateVoiceDescriptions),
    "design-text":tools.presetLibrary("design-text","audition-presets","试听台词",[
      ["产品介绍","大家好，今天我们一起试试这款手机。"],
      ["日常对话","你听，外面的雨好像停了。要不要一起出去走走？"],
      ["故事开场","太阳刚刚落山，巷子尽头的那家小店，亮起了一盏灯。"]
    ],3)
  });
  let designPresets=buildDesignPresets();
  if (preview) window.switchPreviewSource=async source=>{
    await ready;
    const next=source==="demo" ? "/demo" : "";
    if (next===previewPath) return;
    await editor.cancelOpening();
    if (dialog.open || window.AndroidFilePicker?.isOpen(root)) throw new Error("请先完成操作并关闭手机内的弹窗。");
    if (transcribing || recognizing() || working || savingLibrary) throw new Error("正在处理素材，暂时无法切换作品库");
    root.inert=true;
    try {
      stopAudio();
      // Finish queued writes on their original route before changing workspaces.
      flushDraft();
      await saving;
      const state=await api("state",{},undefined,next);
      if (transcribing || recognizing() || working || savingLibrary) throw new Error("正在处理素材，暂时无法切换作品库");
      // The server keeps each library's queue running. Ignore late polls from the old one.
      clearTimeout(jobTimer);
      queueRevision++;
      previousSubmission="";
      previewPath=next;
      settingsPrefix=next ? "demo." : "";
      transcription=null;
      pendingTranscript=null;
      status("");
      designPresets=buildDesignPresets();
      await initialize(state);
    } finally {
      root.inert=false;
    }
  };
  for (const [id,kind,key] of [["description","design","description"],["design-text","design","text"],
      ["clone-transcript","clone","transcript"],["clone-text","clone","text"]]) {
    get(id).oninput=event=>{
      studio[kind][key]=event.target.value;
      studioField(id,kind,key);queueSave();
    };
  }
  attach("design-script",()=>{
    if (!draft.text.trim()) throw new Error("请先在配音页输入台词");
    function useText(line) {
      if (line.length>80) throw new Error("这句超过 80 字，请在配音页分句");
      studio.design.text=line;
      studioField("design-text","design","text");
      queueSave();
      status("");
    }
    if (draft.text.length<=80) useText(draft.text);
    else tools.selectLine(draft.text,useText);
  });
  async function noisyExample() {
    if (previewPath!=="/demo" || !window.JishengDemoRecording) throw new Error("请先切换到模拟数据");
    checkFileAction();
    const name="带底噪的示例录音";
    const sample=takes.find(t=>t.text===name && takeSection(t)==="material");
    if (sample) return sample;
    working=true;
    try {
      const result=await uploadWave(await window.JishengDemoRecording.recording(),"ref",name);
      return takes.find(t=>t.id===result.id);
    } finally { working=false;updateJobButton(); }
  }
  function useCloneRecording(take,transcript) {
    if (!take) throw new Error("找不到刚保存的参考录音");
    setReference(take,"clone");
    if (transcript!==undefined) {
      studio.clone.transcript=transcript;
      studioField("clone-transcript","clone","transcript");
      queueSave();
    }
  }
  attach("clone-model-link",chooseCloneModel);
  attach("edit-clone",()=>editReference(takes.find(t=>t.id===studio.clone.refId),"clone",studio.clone.transcript));
  attach("clone-language",chooseCloneLanguage);
  function recordSource(target,previewClock) {
    const clone=target==="clone";
    return editor.beginRecording({
      previewClock,
      title:clone ? "录制参考音频" : "录制原音频",
      maxSeconds:clone ? 12 : 60,
      importKind:clone ? "ref" : "wav",
      hint:clone ? "请录制 1 至 12 秒清晰人声，满 12 秒自动结束。" : "录音最长 60 秒，停止后可试听和编辑。",
      isActive:()=>page===target,
      accept:clone ? useCloneRecording : selectEditSource
    });
  }
  // Keep the first three actions in the same order. Each page supplies its own last option.
  for (const target of ["clone","edit"]) {
    const actions=get(target+"-page").querySelector(".audio-sources");
    const importAudio=button("导入音频",()=>pick(target==="clone" ? "voice" : "wav"));
    importAudio.id="import-"+target;
    const record=button("录音",()=>recordSource(target));
    record.id="record-"+target;
    record.setAttribute("aria-haspopup","dialog");
    record.setAttribute("aria-controls","voice-dialog");
    record.prepend(tools.icon("record"));
    const works=button("从作品选",()=>showPage("works",{pickFor:target}));
    works.id="choose-"+target;
    works.prepend(tools.icon("works"));
    actions.prepend(importAudio,record,works);
    attach("denoise-"+target,()=>toggleDenoise(target));
    attach("demo-"+target+"-recording",async ()=>{
      const sample=await noisyExample();
      if (page!==target) return;
      const accept=target==="clone" ? useCloneRecording : selectEditSource;
      accept(sample,window.JishengDemoRecording.text);
    });
  }
  attach("saved-clone",()=>{
    const voices=voiceLibrary.dots.filter(row=>!row.hidden);
    const list=make("div",undefined,"saved-voices");
    for (const row of voices) {
      const pickVoice=button(row.name,()=>{
        stopAudio();
        studio.clone.refId=row.id;studio.clone.transcript=row.transcript || "";
        queueSave();dialog.close();paintStudio();
      });
      pickVoice.setAttribute("aria-pressed",String(studio.clone.refId===row.id));
      list.append(tools.withIcon(pickVoice,"voice"));
    }
    modal("我的音色",list);
  });
  attach("clear-clone",()=>{
    stopAudio();studio.clone.refId="";studio.clone.transcript="";queueSave();paintStudio();
  });
  attach("clone-asr",()=>recognizeSource("clone"));
  attach("choose-queued-edit",openEditJobs);
  attach("trim-edit",()=>trimForEdit(editSource()));
  async function alternateAudio(source) {
    checkFileAction();
    const originalId=denoisedCopies.get(source.id);
    const other=takes.find(t=>originalId ? t.id===originalId : denoisedCopies.get(t.id)===source.id);
    if (other) return other;
    if (originalId) throw new Error("原音频已删除，请重新选择");
    if (source.duration>60000) throw new Error("请先裁剪至 60 秒以内再降噪");
    if (source.duration<100) throw new Error("音频太短，无法降噪");
    working=true;
    updateJobButton();
    try {
      let result;
      if (preview && (previewPath || !supportsDenoise)) {
        const file=await window.JishengDemoRecording.process(previewPath+"/audio/"+encodeURIComponent(source.id)+".wav");
        result=await uploadWave(file,"wav","降噪录音");
      } else {
        const {id}=await api("denoisePreview",{id:source.id});
        try {
          result=await api("denoiseSave",{id});
        } catch(error) {
          await api("denoiseDiscard",{id}).catch(()=>{});
          throw error;
        }
        await updateState();
      }
      const copy=takes.find(t=>t.id===result.id);
      if (!copy) throw new Error("降噪录音已保存，请从作品中选择");
      denoisedCopies.set(copy.id,source.id);
      saveDenoisedCopies();
      return copy;
    } finally {
      working=false;
      updateJobButton();
    }
  }
  // Read the playhead after processing so playback can continue while the filter runs.
  function keepPlayback(container,redraw) {
    const slider=container.querySelector("input[type=range]");
    const active=activePlayer?.slider===slider;
    const resume=active && !audio.paused;
    const position=resume ? audio.currentTime*1000 : Number(slider.value);
    if (active) stopAudio();
    const next=redraw();
    const seek=next.querySelector("input[type=range]");
    seek.value=position;
    tools.waveform.update(seek);
    if (resume && position<Number(seek.max)-30) return next.querySelector(".take-play button").onclick();
  }
  async function toggleDenoise(target) {
    const selected=()=>target==="clone" ? studio.clone.refId : edit.sourceId;
    const source=takes.find(t=>t.id===selected());
    if (!source) throw new Error(target==="clone" ? "请先选择参考录音" : "请先选择原音频");
    const control=get("denoise-"+target);
    control.disabled=true;
    control.setAttribute("aria-busy","true");
    try {
      const version=await alternateAudio(source);
      if (page!==target || dialog.open || selected()!==source.id) return;
      const container=get(target+"-player");
      await keepPlayback(container,()=>{
        if (target==="clone") {
          studio.clone.refId=version.id;
          paintStudio();
        } else {
          edit.sourceId=version.id;
          paintEditSource();
        }
        queueSave();
        return container;
      });
    } finally {
      control.removeAttribute("aria-busy");
      control.disabled=false;
    }
  }
  attach("clear-edit",()=>{
    stopAudio();clearEditSource();paintEdit();queueSave();updateJobButton();
  });
  if (preview) window.showRecordingPreview=async (target,scene,previewClock)=>{
    if (previewPath!=="/demo" || !["clone","edit"].includes(target)) throw new Error("请先切换到模拟数据");
    checkFileAction();
    if (savingLibrary) throw new Error("正在保存音色，请稍后再试");
    if (window.AndroidFilePicker?.isOpen(root)) throw new Error("请先关闭文件选择器");
    if (dialog.open) {
      if (!editor.canSwitchPreview) throw new Error("请先完成手机内的操作");
      // Wait for the previous dialog to release its audio session before reopening it.
      const closed=new Promise(resolve=>dialog.addEventListener("close",resolve,{once:true}));
      dialog.close();
      await closed;
    }
    showPage(target);
    if (scene==="import") return get("import-"+target).onclick();
    if (scene==="empty") return get("clear-"+target).onclick();
    if (scene==="recording") return recordSource(target,previewClock);
    const sample=await noisyExample();
    if (page!==target || dialog.open || previewPath!=="/demo") return;
    const text=window.JishengDemoRecording.text;
    if (target==="clone") {
      if (studio.clone.refId!==sample.id) useCloneRecording(sample,text);
      if (!studio.clone.text.trim() || studio.clone.text===text) {
        studio.clone.text="清晨的风吹过窗台，新的一天开始了。";
        studioField("clone-text","clone","text");
        queueSave();
      }
    } else selectEditSource(sample,text);
    if (scene==="denoise") await toggleDenoise(target);
  };
  attach("edit-asr",()=>recognizeSource("edit"));
  get("edit-text").oninput=event=>{
    edit.text=event.target.value;
    get("edit-count").textContent=edit.text.length+" / 1500";
    queueSave();
  };
  get("edit-prompt").oninput=event=>{ edit.style=event.target.value;adjustEdit(); };
  get("edit-speed").oninput=event=>{
    edit.speed=event.target.valueAsNumber;
    get("edit-percent").value=edit.speed;
    adjustEdit();
  };
  get("edit-percent").oninput=event=>{
    if (!event.target.validity.valid) {
      get("reset-rhythm").disabled=false;
      return;
    }
    edit.speed=event.target.valueAsNumber;
    get("edit-speed").value=edit.speed;
    adjustEdit();
  };
  get("edit-percent").onchange=event=>{
    if (!event.target.validity.valid) status("语速请输入 80 至 145 的整数",true);
  };
  get("script").oninput=event=>{
    changeDraft("text",event.target.value);scriptCount();
  };
  get("reference-text").oninput=event=>changeDraft("transcript",event.target.value);
  attach("open-batch",openBatch);
  attach("generate",()=>recognizing() ? cancelJob(job) : submitGeneration());
  async function submitGeneration() {
    if (working || recognizing()) return;
    const modelIndex=requiredModelIndex();
    if (modelIndex!==null && !models[modelIndex]?.installed) return showModelImport(modelIndex);
    if (preview && !localModels[modelIndex]?.installed) {
      throw new Error("当前仅预览有模型的界面，本机缺少生成所需的模型。");
    }
    const kind=page;
    if (kind==="edit") {
      const source=editSource();
      if (!source && !edit.sourceJobId) throw new Error("请先选择原音频");
      if (!get("edit-percent").validity.valid) throw new Error("语速请输入 80 至 145 的整数");
      if (!/[\p{L}\p{N}]/u.test(edit.text)) throw new Error("请填写或识别音频原话");
      if (source?.duration>60000 && source.text!==edit.text) throw new Error("长音频请保留原分段台词，或先裁剪到 60 秒内");
      if (!hasAdjustments(edit)) throw new Error("请调整语气或语速");
      if (edit.sourceJobId) {
        const {sourceJobId,style,speed,preset}=edit;
        return startJob("edit",{sourceJobId,style,speed,preset});
      }
      return startJob("edit",{...edit});
    }
    const form=isStudio(kind) ? {...studio[kind]} : composeRequest(draft.text);
    if (kind==="design" && !form.description.trim()) throw new Error("请填写音色描述");
    if (kind==="clone" && !form.refId) throw new Error("请先录制、导入或选取参考录音");
    if (kind==="clone" && !form.transcript.trim()) throw new Error("请填写录音原话，或先自动转录");
    if (!/[\p{L}\p{N}]/u.test(form.text)) throw new Error("请先输入台词");
    await startJob(isStudio(kind)?kind:"tts",form);
  }
  attach("close-dialog",()=>dialog.close());
  dialog.addEventListener("close",()=>{ if (activePlayer?.range || auditionButton) stopAudio(); });
  for (const [id,name] of Object.entries({
    "choose-queued-edit":"lines","trim-edit":"scissors","edit-asr":"text",
    "saved-clone":"voice",
    audition:"play", "design-script":"script",
    "save-description":"save", "save-design-text":"save", "clone-asr":"text",
    "import-wave":"upload",
    "works-search":"search"
  })) get(id).prepend(tools.icon(name));
  get("clone-model-link").firstElementChild.prepend(tools.icon("model"));
  get("clone-language").firstElementChild.prepend(tools.icon("language"));
  attach("audition",()=>auditionVoice(get("audition"),selectedVoiceId()));
  attach("clear-script",()=>confirmAction("清空台词","清空当前输入的整段台词？",()=>{
    changeDraft("text","");
    paintCompose();
  }));
  attach("engine-link",openVoiceSettings);
  attach("rhythm-link",openRhythmSettings);
  attach("reset-rhythm",()=>selectRhythm(null));
  get("works-query").oninput=()=>{
    stopAudio();
    paintWorks();
  };
  attach("open-tasks",()=>showPage("tasks"));
  attach("open-works",()=>showPage("works"));
  attach("mark-read",()=>markViewed(get("takes").querySelectorAll("[data-take-id]")));
  attach("open-models",()=>showPage("models"));
  attach("section-back",()=>showPage(section));
  for (const tab of get("section-scope").children) {
    tab.onclick=()=>{
      if (tab.dataset.scope!==workScope) filterWorks(tab.dataset.scope);
    };
  }
  attach("works-sort",()=>{
    const options=workOrders.map(order=>{
      const choice=button(order.title,()=>{
        dialog.close();
        workOrder=order;
        filterWorks(workScope);
      });
      choice.setAttribute("aria-pressed",String(order===workOrder));
      return choice;
    });
    modal("作品排序",...options);
  });
  attach("import-wave",()=>pick("wav"));
  attach("import-reference",()=>pick("voice"));
  attach("pick-reference",()=>showPage("works",{pickFor:"compose"}));
  attach("reset-reference",()=>{ draft.refId="";draft.transcript="";queueSave();paintCompose();updateJobButton();});
  window.addEventListener("pagehide",flushDraft);
  document.addEventListener("visibilitychange",()=>{
    if (document.hidden) { audio.pause();resetAudition();flushDraft(); }
    else if (job) pollJob();
  });
  async function uploadWave(file,mode,originalName=file.name) {
    const response=await fetch(previewPath+"/api/upload",{
      method:"POST",headers:{"Content-Type":"audio/wav","X-File-Name":encodeURIComponent(originalName),"X-Import-Kind":mode},body:file
    });
    const data=await response.json();
    if (!response.ok || data.error) throw new Error(data.error);
    await updateState();
    return data.result;
  }
  async function importPickedWave(file,mode,target) {
    const result=await uploadWave(await VoiceInput.wave(file),mode,file.name);
    if (mode==="ref" || mode==="voice") receiveReference(takes.find(t=>t.id===result.id),target);
    else if (mode==="wav" && target==="edit") return selectEditSource(takes.find(t=>t.id===result.id));
    else { showSavedWave(); status("已导入音频"); }
  }
  get("browser-wave").onchange=async event=>{
    const file=event.target.files[0];event.target.value="";
    if (!file) return;
    const mode=fileMode,target=fileTarget;
    working=true;updateJobButton();status("正在导入音频");
    try { await importPickedWave(file,mode,target); }
    catch(error) {status(error.message,true);}
    finally {working=false;updateJobButton();}
  };
  window.jishengCloseDialog = () => {
    if (window.AndroidFilePicker?.back(root)) return true;
    if (editor.stepBack()) return true;
    if (dialog.open && get("batch-text") && working) return true;
    if (dialog.open) { dialog.close(); return true; }
    if (page!==section) { showPage(section); return true; }
    return false;
  };
  root.inert=true;
  const ready=initialize().catch(error=>status(error.message,true)).finally(()=>{root.inert=false;});
})();
