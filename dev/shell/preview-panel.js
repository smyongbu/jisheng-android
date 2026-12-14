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
