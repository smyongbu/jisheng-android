/* 侧栏仅传递动作和开关状态，由项目示例处理业务。 */
(() => {
  const guide = document.querySelector('.preview-guide');
  const settings = document.getElementById('previewSettings');
  const panel = document.getElementById('notificationPanel');
  const opener = document.getElementById('previewNotification');
  const closer = document.getElementById('closeNotification');

  function setNotification(open) {
    panel.hidden = !open;
    opener.setAttribute('aria-expanded', String(open));
    (open ? closer : opener).focus();
  }

  if (opener && closer && panel) {
    opener.onclick = () => setNotification(panel.hidden);
    closer.onclick = () => setNotification(false);
  }
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (panel?.contains(event.target) && !panel.hidden) setNotification(false);
    else if (settings.contains(event.target) && settings.open) {
      settings.open = false;
      settings.querySelector('summary').focus();
    }
  });

  const prefix = document.documentElement.dataset.previewKey + ':test:';
  const frame = document.getElementById('phoneFrame');
  const sourceButtons = guide.querySelectorAll('[data-source]');
  const note = guide.querySelector(':scope > p');
  const hint = document.getElementById('sourceHint');
  const clock = frame.querySelector('.template-status span');
  const original = {note:note.textContent, hint:hint.textContent, time:clock.textContent, title:document.title};
  function displaySource(source) {
    const demo = source === 'demo';
    frame.dataset.previewSource = source;
    for (const button of sourceButtons) {
      const selected = button.dataset.source === source;
      button.classList.toggle('is-active', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
    document.title = demo ? '模拟数据 · 即声' : original.title;
    clock.textContent = demo ? '模拟数据' : original.time;
    hint.textContent = demo ? '声音编辑播放原音频，其他功能使用样音。' : original.hint;
    note.textContent = demo ? '模拟作品独立保存，重启服务后重置。' : original.note;
  }
  // Keep old bookmarks working without exposing a second page.
  const legacyDemo = location.pathname === '/demo/';
  if (legacyDemo) history.replaceState(null, '', '/' + location.search + location.hash);
  displaySource(legacyDemo ? 'demo' : 'local');
  async function changeSource(source) {
    if (source === frame.dataset.previewSource) return;
    if (!window.switchPreviewSource) throw new Error('正在准备预览，请稍后再试');
    await window.switchPreviewSource(source);
    displaySource(source);
  }
  for (const button of sourceButtons) {
    button.onclick = async () => {
      guide.inert = true;
      try {
        await changeSource(button.dataset.source);
        stopTour();
      } catch (error) {
        hint.textContent = error.message;
      } finally {
        guide.inert = false;
      }
    };
  }

  const simulation = guide.querySelector('.recording-preview');
  const simulationHint = document.getElementById('simulationHint');
  const targetLabel = document.getElementById('simulationTarget');
  const play = document.getElementById('playSimulation');
  const scenes = simulation.querySelectorAll('[data-scene]');
  const phone = document.getElementById('phoneApp');
  const editPage = document.getElementById('edit-page');
  const defaultHint = simulationHint.textContent;
  let tour = null;

  function targetPage() {
    return editPage.hidden ? 'clone' : 'edit';
  }
  function refreshSimulation() {
    const target = targetPage();
    targetLabel.textContent = target === 'clone' ? '声音克隆' : '声音编辑';
    const demo = frame.dataset.previewSource === 'demo';
    const dialog = phone.querySelector('dialog[open]');
    const denoise = document.getElementById('denoise-' + target);
    let current = '';
    if (demo && !document.getElementById(target + '-page').hidden) {
      if (dialog?.querySelector('.ref-recorder')) current = 'recording';
      else if (!dialog) current = denoise.hidden ? 'empty' : denoise.getAttribute('aria-checked') === 'true' ? 'denoise' : 'recorded';
    }
    for (const button of scenes) {
      const active = button.dataset.scene === current;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    play.textContent = !tour ? '自动演示' : tour.paused ? '继续演示' : '暂停演示';
    play.classList.toggle('playing', !!tour && !tour.paused);
  }
  const observer = new MutationObserver(refreshSimulation);
  for (const id of ['clone-page','edit-page','denoise-clone','denoise-edit','voice-dialog']) {
    observer.observe(document.getElementById(id), {attributes:true, attributeFilter:['hidden','open','aria-checked']});
  }
  observer.observe(document.getElementById('dialog-body'), {childList:true});
  refreshSimulation();

  function stopTour() {
    if (tour) clearInterval(tour.timer);
    tour = null;
    simulationHint.textContent = frame.dataset.previewSource === 'demo'
      ? '可点选状态停留观察，或在手机内继续操作。' : defaultHint;
    refreshSimulation();
  }
  // Manual input takes over from the timed walk-through.
  phone.addEventListener('click', event => {
    if (event.target.closest('button, input, textarea') || event.target.matches('.phone-dialog-layer')) stopTour();
  }, true);
  phone.addEventListener('input', () => { if (tour) stopTour(); }, true);
  phone.addEventListener('keydown', event => { if (event.key === 'Escape') stopTour(); }, true);
  guide.addEventListener('click', event => {
    if (event.target.closest('[data-preview-action],[data-source]')) stopTour();
  }, true);

  async function showScene(scene, run = null) {
    guide.inert = true;
    try {
      await changeSource('demo');
      if (run && scene === 'recording') run.duration = await window.JishengDemoRecording.durationMs();
      if (run && run !== tour) return;
      if (!window.showRecordingPreview) throw new Error('正在准备预览，请稍后再试');
      await window.showRecordingPreview(targetPage(), scene, draw => {
        if (run) run.draw = draw;
        draw(run ? 0 : 4);
      });
      if (run && run !== tour) return;
      if (scene === 'recording' && !run) simulationHint.textContent = '停在第 4 秒，可直接停止或取消录音。';
      else if (scene === 'import') simulationHint.textContent = '可在手机预览中继续更换音频。';
      else if (scene === 'denoise') simulationHint.textContent = '在音频卡片上播放，切换降噪开关听原声和降噪版。';
      else simulationHint.textContent = '使用内置样音，可点选状态停留观察。';
    } catch (error) {
      stopTour();
      simulationHint.textContent = error.message;
    } finally {
      guide.inert = false;
      refreshSimulation();
    }
  }
  for (const button of scenes) {
    button.onclick = () => {
      stopTour();
      showScene(button.dataset.scene);
    };
  }
  play.onclick = async () => {
    if (tour) {
      tour.paused = !tour.paused;
      refreshSimulation();
      return;
    }
    const run = {paused:false, elapsed:0, recorded:false, timer:null};
    tour = run;
    await showScene('recording', run);
    if (tour !== run) return;
    if (!run.draw) return stopTour();
    run.timer = setInterval(async () => {
      if (run.paused || document.hidden || guide.inert) return;
      run.elapsed += 100;
      if (run.elapsed < run.duration) {
        run.draw(run.elapsed / 1000);
      } else if (!run.recorded) {
        run.recorded = true;
        await showScene('recorded', run);
      } else if (run.elapsed >= run.duration + 3000) {
        stopTour();
        await showScene('denoise');
      }
    }, 100);
  };
  const modelButtons = guide.querySelectorAll('[data-model-state]');
  const modelHint = document.getElementById('modelPreviewHint');
  const defaultModelHint = modelHint.textContent;
  function displayModels(state) {
    for (const button of modelButtons) {
      const active = button.dataset.modelState === state;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    }
  }
  window.addEventListener('preview-model-count', ({ detail: { count, total } }) => {
    const partial = count > 0 && count < total;
    displayModels(partial ? 'partial' : count ? 'installed' : 'missing');
    modelHint.textContent = partial ? `已模拟导入 ${count} 个模型，点「无模型」可重置。` : defaultModelHint;
  });
  function setModelPreview(state) {
    if (frame.dataset.previewModels === state && guide.querySelector('[data-model-state].is-active')?.dataset.modelState === state) return;
    frame.dataset.previewModels = state;
    displayModels(state);
    window.dispatchEvent(new Event('preview-models'));
  }
  let modelState = 'installed';
  try {
    if (sessionStorage.getItem(prefix + 'models') === 'missing') modelState = 'missing';
  } catch {}
  setModelPreview(modelState);
  for (const button of modelButtons) {
    button.onclick = () => {
      setModelPreview(button.dataset.modelState);
      try { sessionStorage.setItem(prefix + 'models', button.dataset.modelState); } catch {}
    };
  }

  const toggles = [...guide.querySelectorAll('[data-preview-toggle]')];
  function publishToggle(button, enabled) {
    button.setAttribute('aria-pressed', String(enabled));
    window.dispatchEvent(new CustomEvent('preview-toggle', {
      detail: { name: button.dataset.previewToggle, enabled }
    }));
  }
  document.addEventListener('DOMContentLoaded', () => {
    for (const button of toggles) {
      let enabled = button.getAttribute('aria-pressed') === 'true';
      try {
        const saved = sessionStorage.getItem(prefix + button.dataset.previewToggle);
        if (saved !== null) enabled = saved === 'true';
      } catch {}
      publishToggle(button, enabled);
    }
  });
  guide.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.previewToggle) {
      const enabled = button.getAttribute('aria-pressed') !== 'true';
      try { sessionStorage.setItem(prefix + button.dataset.previewToggle, String(enabled)); } catch {}
      publishToggle(button, enabled);
    }
    if (button.dataset.previewAction) {
      if (panel) panel.hidden = true;
      opener?.setAttribute('aria-expanded', 'false');
      window.dispatchEvent(new CustomEvent('preview-action', { detail: button.dataset.previewAction }));
    }
  });
})();
