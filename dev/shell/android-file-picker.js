/* In-phone preview of Android's system document picker. Entries are provided by the host app. */
(() => {
  "use strict";
  const styleUrl = new URL("android-file-picker.css", document.currentScript.src).href;
  const sessions = new WeakMap();
  const isFolder = entry => Array.isArray(entry.children);
  function element(tag, text, className) {
    const item = document.createElement(tag);
    if (text !== undefined) item.textContent = text;
    if (className) item.className = className;
    return item;
  }
  function button(text, action, className) {
    const item = element("button", text, className);
    item.type = "button";
    item.addEventListener("click", action);
    return item;
  }
  function labelled(node, role, label) {
    node.setAttribute("role", role);
    node.setAttribute("aria-label", label);
    return node;
  }

  // Resolve a previously granted path against the host's current virtual file tree.
  function resolveDirectory(entries, path) {
    if (!Array.isArray(entries) || !Array.isArray(path) || !path.length) return null;
    let directory;
    for (const name of path) {
      directory = entries.find(entry => entry.name === name && isFolder(entry));
      if (!directory) return null;
      entries = directory.children;
    }
    if (directory.grantable === false) return null;
    return {entry:directory, path:[...path], name:directory.name};
  }

  function scanFiles(selection, accept = () => true) {
    if (!selection?.entry || !isFolder(selection.entry) || !Array.isArray(selection.path) ||
        !selection.path.length || selection.entry.grantable === false) return [];
    const found = [];
    const pending = [selection];
    while (pending.length) {
      const {entry, path} = pending.pop();
      if (isFolder(entry)) {
        for (let index = entry.children.length - 1; index >= 0; index--) {
          const child = entry.children[index];
          pending.push({entry:child, path:[...path, child.name], name:child.name});
        }
      } else if (accept(entry)) {
        found.push({entry, path, name:entry.name});
      }
    }
    return found;
  }

  async function open({root, entries, mode = "file", initialPath = [], appName = "应用",
                       accept = () => true, suggestedName = "", extension = "", rootName = "内部存储"}) {
    if (!(root instanceof HTMLElement) || !root.isConnected || !Array.isArray(entries))
      throw new TypeError("文件选择器需要手机容器和文件列表");
    if (!["file", "directory", "save"].includes(mode)) throw new TypeError("不支持的文件选择方式");
    if (sessions.has(root)) throw new Error("文件选择器已经打开");
    const tree = {name:rootName, children:entries, grantable:false};
    const stack = [tree];
    for (const name of initialPath) {
      const dir = stack.at(-1).children.find(entry => entry.name === name && isFolder(entry));
      if (!dir) break;
      stack.push(dir);
    }

    const previous = document.activeElement;
    const host = element("div", undefined, "android-file-picker");
    Object.assign(host.style, {position:"absolute", inset:"0", zIndex:"100", display:"block"});
    const autoPosition = getComputedStyle(root).position === "static";
    host.style.visibility = "hidden";
    const oldPosition = root.style.position;
    if (autoPosition) root.style.position = "relative";
    const siblings = [...root.children].map(item => [item, item.inert]);
    for (const [item] of siblings) item.inert = true;
    root.append(host);
    const shadow = host.attachShadow({mode:"open"});
    const css = element("link");
    css.rel = "stylesheet";
    const styled = new Promise((resolve,reject) => {
      css.onload = resolve;
      css.onerror = () => reject(new Error("无法加载文件选择器样式"));
    });
    css.href = styleUrl;
    const picker = labelled(element("section", undefined, "picker"), "dialog", "文件");
    picker.setAttribute("aria-modal", "true");
    const screen = element("div", undefined, "screen");
    picker.append(screen);
    shadow.append(css, picker);

    let filename = suggestedName, confirmation = null, dismissGrant;
    let grid = true;
    let resolve, finished = false;
    const result = new Promise(done => { resolve = done; });
    function finish(value) {
      if (finished) return;
      finished = true;
      host.remove();
      sessions.delete(root);
      for (const [item, wasInert] of siblings) item.inert = wasInert;
      if (autoPosition) root.style.position = oldPosition;
      if (previous?.isConnected) previous.focus({preventScroll:true});
      resolve(value);
    }
    function back() {
      if (confirmation) dismissGrant();
      else if (stack.length > 1) { stack.pop(); render(); }
      else finish(null);
    }
    function confirmAccess(title, message, action, yes, opener) {
      confirmation = element("div", undefined, "shade");
      const panel = labelled(element("section", undefined, "grant"), "alertdialog", title);
      panel.setAttribute("aria-modal", "true");
      dismissGrant = () => {
        confirmation.remove();
        confirmation = null;
        screen.inert = false;
        opener.focus();
      };
      const cancel = button("取消", dismissGrant, "secondary");
      const actions = element("div", undefined, "decisions");
      actions.append(cancel, button(action, yes, "primary"));
      panel.append(element("h3", title), element("p", message), actions);
      confirmation.append(panel);
      screen.inert = true;
      picker.append(confirmation);
      cancel.focus();
    }
    function render() {
      const dir = stack.at(-1);
      const path = stack.slice(1).map(entry => entry.name);
      const toolbar = element("header");
      const up = button("", back, "back");
      up.setAttribute("aria-label", "返回");
      toolbar.append(up, element("h2", dir.name), button("取消", () => finish(null), "close"));
      const crumbs = labelled(element("nav"), "navigation", "当前位置");
      stack.forEach((entry, index) => {
        if (index) crumbs.append(element("span", "›"));
        if (index === stack.length - 1) crumbs.append(element("strong", entry.name));
        else crumbs.append(button(entry.name, () => { stack.splice(index + 1); render(); }));
      });
      const list = labelled(element("div", undefined, "list"), "group", "文件列表");
      const summary = element("div", undefined, "summary");
      const view = button("", () => {
        grid = !grid;
        updateView();
      }, "view");
      function updateView() {
        list.classList.toggle("grid", grid);
        view.classList.toggle("show-grid", !grid);
        view.setAttribute("aria-label", grid ? "列表视图" : "网格视图");
      }
      updateView();
      summary.append(element("span", dir.name + " 中的文件"), view);
      const foot = element("footer");
      const input = element("input");
      const notice = labelled(element("p", undefined, "notice"), "status", "文件名提示");
      notice.hidden = true;
      function error(message) {
        notice.textContent = message;
        notice.hidden = false;
        input.focus();
      }
      function save() {
        let name = input.value.trim();
        if (!name || name === "." || name === ".." || /[\/\\\x00-\x1f]/.test(name)) {
          error("请输入有效的文件名");
          return;
        }
        if (extension && !name.toLowerCase().endsWith(extension.toLowerCase())) {
          name += extension;
          input.value = filename = name;
        }
        const existing = dir.children.find(entry => entry.name === name);
        if (existing && isFolder(existing)) { error("此名称已用于文件夹"); return; }
        const complete = () => finish({entry:existing || null, path:[...path,name], name});
        if (existing) confirmAccess("替换已有文件？", name, "替换", complete, saveButton);
        else complete();
      }
      const saveButton = button("保存", save, "primary");
      const entries = [...dir.children].sort((a,b) => Number(isFolder(b)) - Number(isFolder(a)));
      const folders = element("div", undefined, "entries");
      const files = element("div", undefined, "entries");
      for (const entry of entries) {
        const directory = isFolder(entry);
        const row = button("", () => {
          if (directory) { stack.push(entry); render(); }
          else if (mode === "save") {
            input.value = filename = entry.name;
            input.focus(); notice.hidden = true;
          } else finish({entry, path:[...path,entry.name], name:entry.name});
        }, directory ? "row folder" : "row file");
        row.setAttribute("aria-label", entry.name);
        const glyph = element("span", undefined, directory ? "folder-icon" : "file-icon");
        glyph.setAttribute("aria-hidden", "true");
        row.append(glyph, element("span", entry.name, "entry-name"));
        row.disabled = !directory && (mode === "directory" || !accept(entry));
        (directory ? folders : files).append(row);
      }
      if (folders.childElementCount) list.append(folders);
      if (files.childElementCount) list.append(files);
      if (!entries.length) list.append(element("p", "此文件夹为空", "empty"));
      if (mode === "directory") {
        const use = button("使用此文件夹", () => {
          confirmAccess("要允许"+appName+"访问 "+dir.name+" 中的文件吗？",
            "这么做可让"+appName+"访问目前及以后存储在 "+dir.name+" 中的内容。", "允许",
            () => finish({entry:dir,path,name:dir.name}), use);
        }, "primary");
        use.disabled = dir.grantable === false;
        if (use.disabled) foot.append(element("p", "请进入子文件夹后再授权", "folder-hint"));
        foot.append(use);
      } else if (mode === "save") {
        input.value = filename;
        input.setAttribute("aria-label", "文件名");
        input.placeholder = "文件名";
        input.addEventListener("input", () => { filename = input.value; notice.hidden = true; });
        input.addEventListener("keydown", event => { if (event.key === "Enter" && !event.isComposing) save(); });
        foot.append(input,saveButton,notice);
      }
      screen.replaceChildren(toolbar,crumbs,summary,list);
      if (foot.childElementCount) screen.append(foot);
      crumbs.scrollLeft = crumbs.scrollWidth;
      up.focus({preventScroll:true});
    }
    shadow.addEventListener("keydown", event => {
      if (event.key === "Escape" || event.key === "BrowserBack") {
        event.preventDefault(); event.stopPropagation(); back(); return;
      }
      if (event.key !== "Tab") return;
      const active = confirmation || screen;
      const focusable = active.querySelectorAll("button:not(:disabled), input");
      const first = focusable[0], last = focusable[focusable.length-1];
      if (event.shiftKey && shadow.activeElement === first) { event.preventDefault(); last.focus(); }
      if (!event.shiftKey && shadow.activeElement === last) { event.preventDefault(); first.focus(); }
    });
    sessions.set(root, {back, cancel:() => finish(null)});
    try {
      await Promise.race([styled,result]);
      if (!finished && host.isConnected) {
        host.style.visibility = "";
        render();
      }
    } catch (error) {
      if (!finished) {
        finish(null);
        throw error;
      }
    }
    return result;
  }
  window.AndroidFilePicker = Object.freeze({
    open, resolveDirectory, scanFiles,
    isOpen:root => sessions.has(root),
    back(root) { const session=sessions.get(root); if (session) session.back(); return !!session; },
    cancel(root) { sessions.get(root)?.cancel(); }
  });
})();
