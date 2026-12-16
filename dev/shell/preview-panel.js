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
    hint.textContent = demo ? '声音编辑播放原音频，其他生成使用内置样音。不会运行模型。' : original.hint;
    note.textContent = demo ? '模拟作品和导入的音频临时保存，重启服务后重置。切回本机数据即可使用真实模型。' : original.note;
  }
  // Keep old bookmarks working without exposing a second page.
  const legacyDemo = location.pathname === '/demo/';
  if (legacyDemo) history.replaceState(null, '', '/' + location.search + location.hash);
  displaySource(legacyDemo ? 'demo' : 'local');
  for (const button of sourceButtons) {
    button.onclick = async () => {
      const source = button.dataset.source;
      if (source === frame.dataset.previewSource || !window.switchPreviewSource) return;
      guide.inert = true;
      try {
        await window.switchPreviewSource(source);
        displaySource(source);
      } catch (error) {
        hint.textContent = error.message;
      } finally {
        guide.inert = false;
      }
    };
  }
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
