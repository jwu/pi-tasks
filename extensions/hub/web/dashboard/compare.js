import { previewImages } from './preview.js';

export function imageCompare({ images, onDraft, readOnly, value, viewOnly = false }) {
  const root = document.createElement('div');
  root.className = 'image-compare';

  function group(label) {
    const row = document.createElement('div');
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', label);
    root.append(row);
    return row;
  }

  function buttons(row, labels, initial, change) {
    function select(index) {
      Array.from(row.children).forEach((button, i) => {
        button.setAttribute('aria-pressed', String(i === index));
      });
    }
    labels.forEach((label, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.onclick = () => {
        select(i);
        change(i);
      };
      row.append(button);
    });
    select(initial);
  }

  const modes = group('查看方式');
  const stage = document.createElement('div');
  stage.className = 'compare-stage';
  root.append(stage);
  const frames = images.map(({ src, label }) => {
    const frame = document.createElement('div');
    const image = document.createElement('img');
    image.alt = label;
    image.draggable = false;
    image.src = src;
    image.style.cursor = 'zoom-in';
    image.onclick = () => openPreview(frames.indexOf(frame), preview);
    const caption = document.createElement('span');
    caption.textContent = label;
    frame.append(image, caption);
    stage.append(frame);
    return frame;
  });

  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = '0';
  slider.max = '100';
  slider.setAttribute('aria-label', '左图显示比例');
  const divider = document.createElement('div');
  divider.className = 'compare-divider';
  divider.setAttribute('aria-hidden', 'true');
  stage.append(divider, slider);
  const hint = document.createElement('div');
  hint.className = 'compare-hint';
  hint.textContent = '拖动分隔线 · 滚轮或方向键微调 · 双击居中';
  root.append(hint);

  function split(percent) {
    slider.valueAsNumber = percent;
    stage.style.setProperty('--split', `${slider.value}%`);
    slider.setAttribute('aria-valuetext', `${slider.value}%`);
  }
  slider.oninput = () => split(slider.valueAsNumber);
  slider.ondblclick = () => split(50);
  slider.addEventListener(
    'wheel',
    (event) => {
      if (event.ctrlKey || event.metaKey || !event.deltaY) return;
      event.preventDefault();
      split(slider.valueAsNumber - Math.sign(event.deltaY));
    },
    { passive: false },
  );
  split(50);

  function openPreview(index, trigger) {
    const group = images.map((item, i) => ({
      ...item,
      origin: () => (frames[i].hidden ? null : frames[i].querySelector('img')),
    }));
    previewImages(group, index, trigger);
  }
  let active = 0;
  const preview = document.createElement('button');
  preview.textContent = '预览';
  preview.className = 'compare-preview';
  preview.onclick = () => openPreview(active, preview);
  function show(mode) {
    active = mode === 3 ? 1 : 0;
    stage.dataset.mode = ['split', 'pair', 'single', 'single'][mode];
    slider.hidden = divider.hidden = hint.hidden = mode !== 0;
    frames.forEach((frame, i) => {
      frame.hidden = mode >= 2 && mode !== i + 2;
    });
  }
  buttons(modes, ['滑动对比', '并排', '单看 A', '单看 B'], 0, show);
  // Keep the preview action outside the mutually exclusive mode buttons.
  modes.after(preview);
  show(0);

  if (viewOnly) return root;
  const choices = group('审核意见');
  choices.className = 'compare-choices';
  const labels = [...images.map((image) => image.label), '退回修改'];
  buttons(choices, labels, labels.indexOf(value), (i) => {
    if (!readOnly) onDraft({ 审核意见: labels[i] });
  });
  if (readOnly) {
    for (const button of choices.children) button.disabled = true;
    choices.append('只读');
  }
  return root;
}
