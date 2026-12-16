/* Sample documents for the Jisheng preview. Exports live in this browser's IndexedDB. */
window.JishengDemoDocuments = (() => {
  "use strict";
  const name = "即声配音模拟文件";
  let connection;
  const modelStates = new Map();

  function modelState(source) {
    if (!modelStates.has(source)) {
      let stored;
      try { stored = JSON.parse(sessionStorage.getItem("jisheng.model-import." + source)); }
      catch { /* The in-memory preview still works when storage is disabled. */ }
      const paths = value => Array.isArray(value) && value.every(item => typeof item === "string");
      modelStates.set(source, {
        files:new Set(paths(stored?.files) ? stored.files : []),
        directory:paths(stored?.directory) ? stored.directory : null
      });
    }
    return modelStates.get(source);
  }

  function saveModelState(source) {
    const {files,directory} = modelState(source);
    try { sessionStorage.setItem("jisheng.model-import." + source, JSON.stringify({files:[...files],directory})); }
    catch { /* modelStates holds the current session. */ }
  }

  function database() {
    if (connection) return connection;
    connection = new Promise((resolve,reject) => {
      const request = indexedDB.open(name,1);
      request.onupgradeneeded = () => request.result.createObjectStore("files");
      request.onerror = () => reject(new Error("无法打开模拟文件存储，请检查浏览器存储设置。"));
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); connection = null; };
        resolve(db);
      };
    }).catch(error => { connection = null; throw error; });
    return connection;
  }

  async function access(mode,operation) {
    const db = await database();
    return new Promise((resolve,reject) => {
      const tx = db.transaction("files",mode);
      const request = operation(tx.objectStore("files"));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(new Error("模拟文件读写失败，请检查浏览器可用空间。"));
    });
  }

  async function entries(models) {
    const modelEntries = models.map((model,modelIndex) => ({
      name:model.file, value:{modelIndex}, size:model.size
    }));
    const extended = entry => ["edit","fire"].includes(models[entry.value.modelIndex].kind);
    const files = [
      {name:"下载", grantable:false, children:[
        {name:"模型", children:[
          ...modelEntries.filter(entry => !extended(entry)), {name:"扩展",children:modelEntries.filter(extended)}
        ]},
        {name:"参考录音.wav", value:{url:"/speakers/0.wav"}},
        {name:"男声样音.wav", value:{url:"/speakers/2.wav"}},
        {name:"示例台词.txt", value:{text:"清晨的第一班列车，正从远处驶来。\n欢迎收听今天的城市故事。"}},
        {name:"录音原话.txt", value:{text:"大家好，欢迎收听今天的节目，我们一起看看这款手机。"}}
      ]},
      {name:"文档",children:[]},
      {name:"音乐",children:[]}
    ];
    // The picker still offers its bundled samples when browser storage is unavailable.
    const paths = await access("readonly",store => store.getAllKeys()).catch(() => []);
    for (const path of paths) {
      let children = files;
      for (const part of path.slice(0,-1)) {
        let dir = children.find(entry => entry.name===part);
        if (!dir) {
          dir = {name:part,children:[]};
          children.push(dir);
        }
        children = dir.children;
      }
      const filename = path.at(-1);
      const entry = {name:filename,value:{path}};
      const index = children.findIndex(item => item.name===filename);
      if (index<0) children.push(entry);
      else children[index] = entry;
    }
    return files;
  }

  async function download(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error("音频读取失败，请重新选择。");
    return response.blob();
  }

  async function select(root,models,type) {
    const suffix = type==="text" ? ".txt" : ".wav";
    const result = await AndroidFilePicker.open({
      mode:"file",root,entries:await entries(models),initialPath:["下载"],
      accept:entry => entry.name.toLowerCase().endsWith(suffix)
    });
    if (!result) return null;
    const {name,value} = result.entry;
    const source = value.path ? await access("readonly",store => store.get(value.path))
      : value.url ? await download(value.url) : value.text;
    if (source==null) throw new Error("所选文件已移除，请重新选择。");
    return new File([source],name,{type:type==="text" ? "text/plain" : "audio/wav"});
  }

  async function saveWave(root,models,take) {
    const result = await AndroidFilePicker.open({
      mode:"save",root,entries:await entries(models),initialPath:["下载"],
      suggestedName:"即声-"+take.id+".wav",extension:".wav"
    });
    if (!result) return null;
    const blob = await download("/demo/audio/"+encodeURIComponent(take.id)+".wav");
    await access("readwrite",store => store.put(blob,result.path));
    return result.path.join(" / ");
  }
  return {entries,select,saveWave,modelState,saveModelState};
})();
