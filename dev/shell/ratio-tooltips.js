(() => {
  const group = document.querySelector('.ratios');
  const buttons = [...group.querySelectorAll('[data-ratio]')];
  const examples = {
    '16': ['三星 Galaxy S7 · 2560 × 1440'],
    '18': ['LG G6 · 2880 × 1440', '谷歌 Pixel 2 XL · 2880 × 1440'],
    '19.5': ['三星 Galaxy S24 · 2340 × 1080'],
    '20': ['小米 Redmi Note 12 · 2400 × 1080'],
  };
  const tooltips = new Map();
  const addText = (parent, className, text) => {
    const element = document.createElement('span');
    element.className = className;
    element.textContent = text;
    parent.append(element);
    return element;
  };
  const hideAll = () => tooltips.forEach(tooltip => { tooltip.hidden = true; });
  const show = button => {
    hideAll();
    const tooltip = tooltips.get(button);
    if (tooltip) tooltip.hidden = false;
  };

  buttons.forEach(button => {
    const ratio = button.dataset.ratio;
    const tooltip = document.createElement('div');
    tooltip.className = 'ratio-tooltip';
    tooltip.id = `ratio-tooltip-${ratio.replace('.', '-')}`;
    tooltip.setAttribute('role', 'tooltip');
    tooltip.hidden = true;
    const card = addText(tooltip, 'ratio-tooltip-card', '');
    addText(card, 'ratio-tooltip-title', `${ratio}:9 · 代表品牌与机型`);
    examples[ratio].forEach(model => addText(card, 'ratio-tooltip-model', model));
    button.setAttribute('aria-describedby', tooltip.id);
    group.append(tooltip);
    tooltips.set(button, tooltip);
    button.addEventListener('pointerenter', () => show(button));
    button.addEventListener('focus', () => show(button));
    button.addEventListener('click', () => show(button));
  });
  group.addEventListener('pointerleave', () => {
    if (tooltips.has(document.activeElement)) show(document.activeElement);
    else hideAll();
  });
  group.addEventListener('focusout', event => {
    if (tooltips.has(event.relatedTarget)) show(event.relatedTarget);
    else hideAll();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') hideAll();
  });
  document.addEventListener('pointerdown', event => {
    if (!group.contains(event.target)) hideAll();
  });
})();
