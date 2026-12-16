/* Shared mobile controls. The host owns the draft and all file operations. */
window.createProductionTools = function createProductionTools(host) {
  "use strict";
  const {make, button, get, modal, dialog, status, preview, fileAction, api} = host;
  const paths = {
    search:"M18 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0zm-2.4 5.5L21 21",
    stop:"M6 5h12a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z",
    model:"m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10",
    design:"M3 7h10m4 0h4M3 17h3m4 0h11M17 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM10 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
    clone:"M5 6h10a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Zm2-3h11a3 3 0 0 1 3 3v11M7 13v2m3-5v7m3-5v3",
    language:"M3 6h11M8 3v3m4 0C11 11 7 15 3 16m2-7c1 2 3 4 6 6m0 6 5-12h1l5 12m-9-4h7",
    lines:"M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1",
    add:"M12 4v16M4 12h16",
    join:"M3 5h4l8 7h6m-3-3 3 3-3 3M3 19h4l5-4",
    edit:"m15 5 4 4M4 20l4-1L21 6l-3-3L5 16l-1 4Z",
    pin:"m14 3 7 7-3 1-4 4-1 4-8-8 4-1 4-4 1-3Zm-5 12-6 6",
    remove:"M3 6h18M9 3h6M6 6l1 15h10l1-15M10 10v7m4-7v7",
    save:"M5 5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16l-7-5-7 5z",
    history:"M3 4v5h5M3 9a9 9 0 1 1 0 6m9-8v5l3 2",
    script:"M3 5h18M3 10h13M3 15h7M21 12v6h-8m3-3-3 3 3 3",
    prompt:"M6 4h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H9l-5 3v-4a3 3 0 0 1-1-2V7a3 3 0 0 1 3-3Zm2 5h8m-8 4h5",
    text:"M4 6h16M4 12h16M4 18h10M18 16v4m3-6v6",
    export:"M12 3v12m-4-4 4 4 4-4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4",
    copy:"M4 8h10a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1ZM8 4V3h12a1 1 0 0 1 1 1v12h-2",
    scissors:"M8.5 8.5 20 20M8.5 15.5 20 4M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm0 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
    more:"M5 11a1 1 0 1 1 0 2 1 1 0 1 1 0-2m7 0a1 1 0 1 1 0 2 1 1 0 1 1 0-2m7 0a1 1 0 1 1 0 2 1 1 0 1 1 0-2",
    compare:"M4 7h16m-4-4 4 4-4 4M20 17H4m4-4-4 4 4 4",
    storage:"M5 4h14l3 10v4a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-4L5 4ZM2 13h20M6 16.5h1m3 0h1",
    ram:"M2 6h20v12H2zM6 18v2m4-2v2m4-2v2m4-2v2M6 10v4m4-4v4m4-4v4m4-4v4",
    info:"M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Zm-9-1v5m0-9v.5",
    show:"M2 12Q12-3 22 12 12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
    hide:"m3 3 18 18M4.5 8.9 2 12q6 8 13.5 6.5M9 5.5Q16 4 22 12l-2.4 3.2M9 10a3 3 0 0 0 4.8 4.4",
    sun:"M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2",
    hills:"m2 19 8-15 5 9 3-5 5 11H2Zm5-9 3 1 2-2",
    feather:"m3 21 12-12m-8 8V9l5-5a5.66 5.66 0 0 1 8 8l-5 5H7Zm5-4h7",
    bolt:"m14 2-11 12h8l-1 8 11-13h-8z",
    radio:"M3 8h18v12H3zM3 8l15-6M13 14a3 3 0 1 1 6 0 3 3 0 1 1-6 0ZM6 12h4m-4 4h2",
    book:"M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1Zm0 0v14",
    upload:"M12 15V3m-5 5 5-5 5 5M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5",
    record:"M9 5a3 3 0 0 1 6 0v6a3 3 0 1 1-6 0zM5 10v1a7 7 0 0 0 14 0v-1m-7 8v4m-4 0h8",
    works:"M3 7h6l2-3h8a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM8 12v3m4-5v7m4-6v5",
    voice:"M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4",
    play:"M6 4.5v15L19 12z",
    pause:"M8 5v14m8-14v14",
    off:"M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM5 5l14 14",
    folder:"M3 8V5h6l2 2h10v12H3z",
    file:"M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zm0 0v6h6M8 12h8m-8 4h5",
    tune:"M3 7h3m4 0h11M3 17h11m4 0h3M6 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0m8 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  };
  function icon(name) {
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 24 24");
    svg.setAttribute("aria-hidden","true");
    svg.classList.add("tool-icon","icon-"+name);
    const path=document.createElementNS(svg.namespaceURI,"path");
    path.setAttribute("d",paths[name]);
    svg.append(path);
    return svg;
  }

  function withIcon(control,symbol,only=false) {
    if (only) {
      control.setAttribute("aria-label",control.textContent);
      control.title=control.textContent;
      control.replaceChildren();
      control.classList.add("icon-only");
    }
    control.prepend(icon(symbol));
    control.classList.add("with-icon");
    return control;
  }

  function scriptLines(text) {
    return text.match(/[^\r\n。！？!?；;]+[。！？!?；;’”」》）]*|[。！？!?；;]+/gu)
      ?.map(line=>line.trim()).filter(Boolean) || [];
  }
  function selectLine(text, apply) {
    const lines=scriptLines(text);
    const list=make("div",undefined,"line-picker");
    for (const [i,line] of lines.entries()) {
      const choose=button("",()=>{
        dialog.close();
        apply(line);
      });
      choose.append(make("span",String(i+1).padStart(2,"0")),make("span",line));
      list.append(choose);
    }
    modal("选择台词",list);
  }
  function editScript(text, apply) {
    const lines=scriptLines(text);
    const fields=make("div",undefined,"line-editor");
    const inputs=lines.map((line,i)=>{
      const row=make("label");
      const input=make("textarea");
      input.rows=2;
      input.value=line;
      input.setAttribute("aria-label","第 "+(i+1)+" 句");
      row.append(make("span",String(i+1).padStart(2,"0")),input);
      fields.append(row);
      return input;
    });
    modal("分句编辑",fields,button("应用台词",()=>{
      const value=inputs.map(input=>input.value.trim()).filter(Boolean).join("\n");
      if (value.length>1500) throw new Error("合并后超过 1500 字，请精简台词");
      if (!value) throw new Error("请至少保留一句台词");
      apply(value);
      dialog.close();
    },"voice-primary"));
  }

  function confirmButtons(accept,cancel) {
    const actions=make("div",undefined,"confirm-actions");
    actions.append(button("取消",cancel || (()=>dialog.close())),accept);
    return actions;
  }

  function fillText(id,text) {
    const field=get(id);
    const apply=()=>{
      field.value=text;
      field.dispatchEvent(new Event("input"));
      status("已导入 TXT");
    };
    if (!field.value.trim()) return apply();
    modal("替换现有文字？",make("p",text.slice(0,120)+(text.length>120?"…":"")),
      confirmButtons(button("替换",()=>{ dialog.close(); apply(); },"voice-primary")));
  }
  const txt=get("browser-txt");
  async function importText(id) {
    if (host.demoFiles) return host.demoFiles(async select=>{
      const file=await select("text");
      if (file) fillText(id,await VoiceInput.transcript(file,get(id).maxLength));
    });
    if (preview) {
      txt.value="";
      txt.onchange=async ()=>{
        const file=txt.files[0];
        if (!file) return;
        try { fillText(id,await VoiceInput.transcript(file,get(id).maxLength)); }
        catch (error) { status(error.message,true); }
      };
      txt.click();
      return;
    }
    const kind=id==="script" ? "script" : "txt";
    const result=await fileAction("pick",{kind},"请选择 TXT 文件");
    if (!result.cancelled) fillText(id,result.text);
  }

  // Each library is device-local, just like model settings. Drafts keep the actual
  // text so changing a preset can never silently replace a saved script.
  function presetLibrary(id,container,heading,defaults,limit) {
    const field=get(id),list=get(container);
    const title=heading+"预设设置";
    const key=(host.settingsPrefix || "")+"voice.presets."+id;
    let rows=defaults;
    try {
      const saved=JSON.parse(localStorage.getItem(key));
      if (Array.isArray(saved) && saved.every(r=>Array.isArray(r) &&
          (r.length===2 || r.length===3 && r[2]===true) &&
          r.slice(0,2).every(v=>typeof v==="string" && v.trim()) && r[1].length<=field.maxLength)) rows=saved;
    } catch { /* Use the defaults if the stored list is unavailable. */ }
    function highlight() {
      const visible=rows.filter(row=>!row[2]);
      for (const [i,item] of [...list.children].entries()) {
        item.setAttribute("aria-pressed",String(visible[i][1]===field.value));
      }
    }
    function use(row) {
      field.value=row[1];
      field.dispatchEvent(new Event("input"));
    }
    function draw() {
      list.replaceChildren(...rows.filter(row=>!row[2]).slice(0,limit).map(row=>{
        const item=button(row[0],()=>use(row));
        item.title=row[1];
        if (id==="description") {
          const index=defaults.findIndex(preset=>preset[0]===row[0]);
          withIcon(item,["sun","hills","feather","bolt","radio","book"][index] || "voice");
        }
        if (id==="design-text" && row[1]===defaults[0][1]) item.id="example-text";
        return item;
      }));
      list.hidden=!list.children.length;
      highlight();
    }
    function store(next) {
      try { localStorage.setItem(key,JSON.stringify(next)); }
      catch { throw new Error("预设保存失败，请检查本机存储空间"); }
      rows=next;
      draw();
    }
    function toolbar(view) {
      const wrapper=make("div",undefined,"voice-library-tools");
      const tabs=make("div",undefined,"ref-tabs");
      for (const [key,label] of [["all","全部预设"],["add","添加预设"],["hidden","隐藏预设"]]) {
        const tab=button(label,()=>{if (key!==view) manage(key);});
        tab.setAttribute("aria-pressed",String(key===view));
        tab.setAttribute("aria-label",label);
        if (key==="all") tab.append(make("span",rows.filter(row=>!row[2]).length));
        tabs.append(tab);
      }
      wrapper.append(tabs);
      return wrapper;
    }
    function edit(row,view,tools) {
      const name=make("input"),text=make("textarea");
      Object.assign(name,{type:"text",maxLength:12,value:row?.[0] || "",placeholder:"最多 12 字"});
      Object.assign(text,{rows:4,maxLength:field.maxLength,value:row?.[1] ?? field.value});
      const label=make("label","预设名称"),content=make("label",heading+"（最多 "+text.maxLength+" 字）");
      label.append(name);
      content.append(text);
      const fields=make("div",undefined,"ref-fields preset-fields");
      fields.append(label,content);
      const actions=make("div",undefined,"ref-footer");
      const back=()=>view ? manage(view) : dialog.close();
      actions.append(button("取消",back),button(row?"保存预设":"保存并使用",()=>{
        const value=[name.value.trim(),text.value.trim()];
        if (!value[0] || !value[1]) throw new Error("请填写名称和"+heading);
        if (rows.some(r=>r!==row && r[0]===value[0])) throw new Error("已有同名预设，请换个名称");
        if (row?.[2]) value.push(true);
        const wasSelected=row && row[1]===field.value;
        store(row ? rows.map(item=>item===row ? value : item) : [value,...rows]);
        if (!row || wasSelected) use(value);
        back();
      },"voice-primary"));
      modal(tools?title:(row?"编辑":"新增")+heading+"预设",...(tools?[tools]:[]),fields,actions);
    }
    function manage(view="all") {
      const tools=toolbar(view);
      if (view==="add") return edit(null,"all",tools);
      const hidden=view==="hidden";
      const visible=rows.filter(row=>Boolean(row[2])===hidden);
      const scroll=dialog.querySelector(".voice-library-list")?.scrollTop;
      const items=make("div",undefined,"voice-library-list");
      const group=make("section",undefined,"voice-library-group");
      visible.forEach((row,index)=>{
        const entry=make("div",undefined,"voice-library-row");
        entry.setAttribute("role","group");
        entry.setAttribute("aria-label",row[0]);
        const apply=button(row[0],()=>{use(row);manage(view);},"voice-name");
        apply.append(make("small",row[1],"preset-preview"));
        apply.setAttribute("aria-label",row[0]);
        apply.setAttribute("aria-description",row[1]);
        apply.setAttribute("aria-pressed",String(row[1]===field.value));
        apply.disabled=hidden;
        if (!hidden) {
          const handle=button("排序",()=>{},"voice-reorder");
          handle.textContent="";
          handle.disabled=visible.length<2;
          handle.setAttribute("aria-label","排序 "+row[0]+"，可拖动或使用上下方向键");
          host.setupLibraryDrag(handle,entry,index,visible.length,async dest=>{
            const ordered=visible.slice();
            ordered.splice(index,1);
            ordered.splice(dest,0,row);
            let i=0;
            store(rows.map(item=>item[2] ? item : ordered[i++]));
            manage(view);
            dialog.querySelectorAll(".voice-reorder")[dest]?.focus({preventScroll:true});
          });
          entry.append(handle);
        }
        const toggle=button(hidden?"显示":"隐藏",()=>{
          const next=hidden ? row.slice(0,2) : [...row,true];
          store(rows.map(item=>item===row ? next : item));
          manage(view);
        },"voice-link");
        const change=button("编辑",()=>edit(row,view),"voice-link");
        const remove=button("删除",()=>{
          modal("删除预设",make("p","确定删除「"+row[0]+"」？已填入的文字会保留。"),
            confirmButtons(button("确认删除",()=>{store(rows.filter(r=>r!==row));manage(view);},"voice-delete"),()=>manage(view)));
        },"voice-link voice-delete");
        entry.append(apply,withIcon(toggle,hidden?"show":"hide",true),withIcon(change,"edit",true),withIcon(remove,"remove",true));
        group.append(entry);
      });
      if (visible.length) items.append(group);
      else items.append(make("p",hidden?"没有隐藏的预设":"还没有显示的预设","library-empty"));
      const missing=defaults.filter(([name])=>!rows.some(r=>r[0]===name));
      const restore=!hidden && missing.length ? [withIcon(button("恢复内置预设",()=>{
        store([...rows,...missing]);
        manage(view);
      },"add-voice"),"add")] : [];
      modal(title,tools,items,...restore);
      if (scroll!==undefined) items.scrollTop=scroll;
    }
    get("manage-"+container).onclick=()=>manage();
    const saveCurrent=get("save-"+id);
    if (saveCurrent) saveCurrent.onclick=()=>edit();
    draw();
    return highlight;
  }

  function takeInfo(take,languageName) {
    const details=make("dl",undefined,"take-info");
    function add(label,value) {
      if (value!==undefined && value!=="") details.append(make("dt",label),make("dd",String(value)));
    }
    add("生成时间",new Date(take.time).toLocaleString("zh-CN"));
    add("时长",(take.duration/1000).toFixed(2)+" 秒");
    if (take.speed) {
      const adjusted=take.speed!==100 || !!take.style;
      if (take.kind==="edit") add("模型",take.demo ? "DotTTS Edit（模拟）" : "DotTTS Edit");
      else if (take.sourceId) add("处理方式",adjusted ? "DotTTS Edit" : "调整分段停顿");
      else add("模型",take.dots ? "DotTTS MeanFlow"+(adjusted ? " + Edit":"") : take.name);
      if (take.kind!=="edit") add("音色",take.name);
      add("语速",take.speed+"%");
      add("语气",take.style || "原语气");
      if (take.pause > 0) add("分段停顿",take.pause+" 毫秒");
      if (take.kind!=="edit") add("随机种子",take.tuning?.seed);
    } else if (take.kind==="clone" || take.kind==="design") {
      add("模型",take.cloneModel==="base" ? "FireRedTTS3 Base" : "FireRedTTS3 Instruct");
      add("语言",languageName);
      add("音色描述",take.description);
      add("推理步数",take.tuning?.steps);
    }
    add("录音原话",take.transcript);
    add(take.kind==="edit"?"音频原话":"台词",take.text);
    return details;
  }
  // Only retain small peak arrays. Android reads its own WAVs through the bridge.
  const waveCache=new Map(), waveRows=new WeakMap();
  let waveQueue=Promise.resolve();
  async function readPeaks(id) {
    if (!preview) return (await api("peaks",{id})).peaks;
    const limit=2*1024*1024;
    const response=await fetch((host.previewPath || "")+"/audio/"+encodeURIComponent(id)+".wav",{
      headers:{Range:"bytes=0-"+(limit-1)}
    });
    if (!response.ok || Number(response.headers.get("Content-Length"))>limit) return;
    const bytes=await response.arrayBuffer(), view=new DataView(bytes);
    const tag=i=>String.fromCharCode(...new Uint8Array(bytes,i,4));
    if (bytes.byteLength<44 || tag(0)!=="RIFF" || tag(8)!=="WAVE") return;
    let channels;
    for (let i=12; i+8<=bytes.byteLength;) {
      const size=view.getUint32(i+4,true), start=i+8;
      if (start+size>bytes.byteLength) return;
      if (tag(i)==="fmt ") {
        if (size<16 || view.getUint16(start,true)!==1 || view.getUint16(start+14,true)!==16) return;
        channels=view.getUint16(start+2,true);
        if (channels!==1 && channels!==2) return;
      } else if (tag(i)==="data" && channels) {
        if (!size || size%(channels*2)) return;
        const samples=new Int16Array(bytes,start,size/2), peaks=new Float32Array(100);
        for (let j=0;j<samples.length;j+=channels) {
          const bin=Math.floor(j*100/samples.length);
          peaks[bin]=Math.max(peaks[bin],Math.abs(samples[j]),channels===2?Math.abs(samples[j+1]):0);
        }
        return peaks;
      }
      i=start+size+(size%2);
    }
  }
  function drawPeaks(box,peaks) {
    if (peaks?.length!==100) return;
    const max=Math.max(...peaks);
    if (!(max>0)) return;
    const canvas=make("canvas");
    canvas.width=400;
    canvas.height=80;
    canvas.setAttribute("aria-hidden","true");
    const ctx=canvas.getContext("2d");
    ctx.lineCap="round";
    ctx.lineWidth=4.5;
    ctx.beginPath();
    for (let i=0;i<50;i++) {
      const peak=Math.max(peaks[i*2],peaks[i*2+1]);
      if (!peak) continue;
      const x=i*8+4, h=31*Math.pow(peak/max,.7);
      ctx.moveTo(x,40-h);
      ctx.lineTo(x,40+h);
    }
    const mint=getComputedStyle(box).getPropertyValue("--green").trim() || "#a4efd5";
    const row=waveRows.get(box);
    row.paint=ratio=>{
      const gradient=ctx.createLinearGradient(0,0,400,0);
      gradient.addColorStop(ratio,mint);
      gradient.addColorStop(ratio,"#738198");
      ctx.clearRect(0,0,400,80);
      ctx.strokeStyle=gradient;
      ctx.stroke();
    };
    waveform.update(row.slider);
    box.prepend(canvas);
    box.classList.add("has-peaks");
  }
  // Skip transient rows during a fast scroll. One read at a time keeps the
  // WebView file executor available to the editor and playback controls.
  const waveObserver=new IntersectionObserver(entries=>{
    for (const {target:box,isIntersecting} of entries) {
      const row=waveRows.get(box);
      row.visible=isIntersecting;
      clearTimeout(row.timer);
      if (!box.isConnected) {
        waveObserver.unobserve(box);
        continue;
      }
      if (!isIntersecting) continue;
      row.timer=setTimeout(()=>{
        waveQueue=waveQueue.then(async()=>{
          if (!box.isConnected || !row.visible || row.paint) return;
          waveObserver.unobserve(box);
          if (!waveCache.has(row.id)) {
            const peaks=await readPeaks(row.id).catch(()=>null);
            if (waveCache.size>=96) waveCache.delete(waveCache.keys().next().value);
            waveCache.set(row.id,peaks);
          }
          if (box.isConnected) drawPeaks(box,waveCache.get(row.id));
        }).catch(()=>{}); // Keep the native slider if the waveform is unavailable.
      },100);
    }
  });
  function waveform(take,slider) {
    const box=make("div",undefined,"sample-scrub");
    box.append(slider);
    waveRows.set(box,{id:take.id,slider});
    slider.addEventListener("input",()=>waveform.update(slider));
    waveform.update(slider);
    if (take.duration>0 && take.duration<=20000) waveObserver.observe(box);
    return box;
  }
  waveform.update=slider=>{
    const box=slider.parentElement, row=waveRows.get(box);
    if (!row) return;
    const ratio=Math.max(0,Math.min(1,Number(slider.value)/Number(slider.max)||0));
    if (row.paint) row.paint(ratio);
    else box.style.setProperty("--played",ratio*100+"%");
  };

  return {icon,withIcon,confirmButtons,waveform,scriptLines,selectLine,editScript,importText,takeInfo,presetLibrary};
};
