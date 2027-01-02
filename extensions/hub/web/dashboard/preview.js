// All sources are validated by the review/asset renderer. Only one decoded
// original is mounted. Navigation keeps the previous frame until decode finishes.
const icons = {
  close: 'M6 6l12 12M18 6 6 18',
  back: 'm15 5-7 7 7 7',
  next: 'm9 5 7 7-7 7',
  left: 'M3 10a9 9 0 1 1 2 8M3 4v6h6',
  right: 'M21 10a9 9 0 1 0-2 8m2-14v6h-6',
  minus: 'M5 12h14',
  plus: 'M5 12h14M12 5v14',
  reset: 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  grid: 'M3 3h18v18H3zM3 9h18M3 15h18M9 3v18M15 3v18',
};

const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

// The bounding box already includes pan and zoom. Undo the viewer's quarter turns.
export function imagePoint(rect, angle, clientX, clientY) {
  const x = (clientX - rect.left) / rect.width;
  const y = (clientY - rect.top) / rect.height;
  switch (((angle % 360) + 360) % 360) {
    case 90:
      return { x: y, y: 1 - x };
    case 180:
      return { x: 1 - x, y: 1 - y };
    case 270:
      return { x: 1 - y, y: x };
    default:
      return { x, y };
  }
}

export function regionBetween(start, end) {
  if (![start.x, start.y, end.x, end.y].every(Number.isFinite)) return null;
  if (start.x < 0 || start.x > 1 || start.y < 0 || start.y > 1) return null;
  const x = clamp(end.x, 0, 1);
  const y = clamp(end.y, 0, 1);
  const width = Math.abs(start.x - x);
  const height = Math.abs(start.y - y);
  if (!width || !height) return null;
  return { x: Math.min(start.x, x), y: Math.min(start.y, y), width, height };
}

function control(parent, title, icon, action) {
  const button = document.createElement(icon === 'download' ? 'a' : 'button');
  button.title = title;
  button.setAttribute('aria-label', title);
  if (icons[icon]) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', icons[icon]);
    svg.append(path);
    button.append(svg);
  } else button.textContent = icon;
  if (action) button.onclick = action;
  parent.append(button);
  return button;
}

export function previewImages(items, initial, trigger) {
  if (!items[initial] || document.querySelector('dialog.viewer')) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'viewer';
  dialog.setAttribute('aria-label', '图片预览');
  // Static markup only. Asset names and labels are always assigned as text.
  dialog.innerHTML = `<div class="viewer-stage"><div class="viewer-photo"></div></div>
    <div class="viewer-name" aria-live="polite"></div><div class="viewer-status" role="status"></div>
    <div class="viewer-tools" role="group" aria-label="预览工具"></div>
    <div class="viewer-region-tools" role="group" aria-label="区域反馈" hidden></div>`;
  const stage = dialog.querySelector('.viewer-stage');
  const photo = dialog.querySelector('.viewer-photo');
  const title = dialog.querySelector('.viewer-name');
  const status = dialog.querySelector('.viewer-status');
  const bar = dialog.querySelector('.viewer-tools');
  let index = initial,
    shown = -1,
    version = 0,
    busy = true,
    closing = false,
    timer;
  let width = 0,
    height = 0,
    scale = 1,
    angle = 0,
    x = 0,
    y = 0;
  const pointers = new Map();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const close = control(dialog, '关闭预览', 'close', dismiss);
  close.className = 'viewer-close';
  const prev = control(dialog, '上一张', 'back', () => show(index - 1));
  const next = control(dialog, '下一张', 'next', () => show(index + 1));
  prev.className = 'viewer-prev';
  next.className = 'viewer-next';
  prev.hidden = next.hidden = items.length === 1;
  const grid = control(bar, '透明背景棋盘格', 'grid', () =>
    grid.setAttribute('aria-pressed', String(photo.classList.toggle('checker'))),
  );
  grid.setAttribute('aria-pressed', 'false');
  for (const step of [-1, 1])
    control(bar, step < 0 ? '向左旋转' : '向右旋转', step < 0 ? 'left' : 'right', () => {
      angle += 90 * step;
      [x, y] = [-step * y, step * x];
      paint();
    });
  const minus = control(bar, '缩小', 'minus', () => zoom(scale / 1.25));
  const percent = document.createElement('output');
  bar.append(percent);
  const plus = control(bar, '放大', 'plus', () => zoom(scale * 1.25));
  control(bar, '重置视图', 'reset', reset);
  const sizes = [1, 2, 4, 8].map((n) => control(bar, `缩放到 ${n} 倍`, `${n}×`, () => zoom(n)));
  const download = control(bar, '下载原图', 'download');
  const regionTools = dialog.querySelector('.viewer-region-tools');
  const box = document.createElement('div');
  box.className = 'viewer-region';
  let displayed,
    selecting = false,
    drawing = null,
    draft = null,
    afterClose;
  const toggle = control(regionTools, '框选反馈', '框选反馈', () => {
    if (busy || closing) return;
    photo.getAnimations().forEach((animation) => animation.cancel());
    setSelecting(!selecting);
  });
  toggle.className = 'viewer-region-toggle';
  const add = control(regionTools, '添加到意见', '添加到意见', () => {
    if (busy || closing || !selecting || drawing || !draft || shown !== index) return;
    const callback = displayed.onRegion;
    const region = draft;
    afterClose = () => callback(region);
    dismiss();
  });
  add.className = 'viewer-region-add';
  function renderRegion(region = selecting ? draft : displayed?.region) {
    add.disabled = !draft || !!drawing;
    box.hidden = !region;
    if (!region) return;
    box.style.left = `${region.x * 100}%`;
    box.style.top = `${region.y * 100}%`;
    box.style.width = `${region.width * 100}%`;
    box.style.height = `${region.height * 100}%`;
  }
  function setSelecting(active) {
    pointers.clear();
    drawing = draft = null;
    selecting = active;
    dialog.classList.toggle('selecting', active);
    toggle.title = toggle.textContent = active ? '取消' : '框选反馈';
    toggle.setAttribute('aria-label', toggle.title);
    add.hidden = !active;
    renderRegion();
  }
  function interruptDrawing() {
    if (!drawing) return;
    drawing = null;
    renderRegion();
  }
  const marginY = () => (stage.clientWidth <= 560 ? 108 : 85);
  const fit = () =>
    Math.min(
      1,
      (stage.clientWidth - (stage.clientWidth < 650 ? 24 : 128)) / width,
      Math.max(40, stage.clientHeight - marginY() * 2) / height,
    );
  function paint() {
    if (!width) return;
    interruptDrawing();
    box.style.setProperty('--viewer-scale', scale);
    const rotated = angle % 180 !== 0;
    const dx = Math.max(
      0,
      ((rotated ? height : width) * scale - stage.clientWidth) / 2 +
        (stage.clientWidth < 650 ? 12 : 64),
    );
    const dy = Math.max(
      0,
      ((rotated ? width : height) * scale - stage.clientHeight) / 2 + marginY(),
    );
    x = clamp(x, -dx, dx);
    y = clamp(y, -dy, dy);
    photo.style.transform = `translate(-50%,-50%) translate(${x}px,${y}px) rotate(${angle}deg) scale(${scale})`;
    photo.classList.toggle('pixels', scale >= 2);
    percent.textContent = `${Math.round(scale * 100)}%`;
    minus.disabled = scale <= Math.min(0.05, fit());
    plus.disabled = scale >= 8;
    sizes.forEach((b, i) =>
      b.setAttribute('aria-pressed', String(Math.abs(scale / 2 ** i - 1) < 0.01)),
    );
  }
  function reset() {
    angle = x = y = 0;
    scale = fit();
    paint();
  }
  function zoom(target, cx = stage.clientWidth / 2, cy = stage.clientHeight / 2) {
    if (busy || closing || !width) return;
    const old = scale;
    scale = clamp(target, Math.min(0.05, fit()), 8);
    x += (cx - stage.clientWidth / 2 - x) * (1 - scale / old);
    y += (cy - stage.clientHeight / 2 - y) * (1 - scale / old);
    paint();
  }
  function origin(i) {
    return items[i]?.origin?.() || (i === initial ? trigger : null);
  }
  function animate(i, reverse) {
    const rect = origin(i)?.getBoundingClientRect();
    if (reduced || !rect?.width || rect.bottom < 0 || rect.top > innerHeight || !width) return;
    const from = `translate(-50%,-50%) translate(${rect.left + rect.width / 2 - innerWidth / 2}px,${rect.top + rect.height / 2 - innerHeight / 2}px) rotate(0deg) scale(${Math.min(rect.width / width, rect.height / height)})`;
    return photo.animate(
      [
        { transform: from, opacity: 0.6 },
        { transform: photo.style.transform, opacity: 1 },
      ],
      {
        duration: 220,
        easing: 'cubic-bezier(.2,.8,.2,1)',
        direction: reverse ? 'reverse' : 'normal',
        fill: reverse ? 'forwards' : 'none',
      },
    );
  }
  async function show(i) {
    if (i < 0 || i >= items.length || closing) return;
    index = i;
    const seq = ++version;
    busy = true;
    setSelecting(false);
    regionTools.hidden = true;
    bar.inert = true;
    status.textContent = '';
    clearTimeout(timer);
    timer = setTimeout(() => {
      status.textContent = '正在加载原图…';
    }, 180);
    prev.disabled = i === 0;
    next.disabled = i === items.length - 1;
    const item = items[i];
    const image = new Image();
    image.draggable = false;
    image.alt = item.label || item.name;
    image.src = item.src;
    try {
      await image.decode();
    } catch {
      if (seq !== version) return;
      clearTimeout(timer);
      status.textContent = '原图加载失败，请切换图片或关闭后重试。';
      title.textContent = item.label || item.name;
      photo.replaceChildren();
      photo.hidden = true;
      bar.hidden = true;
      return;
    }
    if (seq !== version) return;
    clearTimeout(timer);
    status.textContent = '';
    width = image.naturalWidth;
    height = image.naturalHeight;
    photo.hidden = bar.hidden = false;
    photo.style.width = width + 'px';
    photo.style.height = height + 'px';
    photo.replaceChildren(image, box);
    displayed = { onRegion: item.onRegion, region: item.region };
    renderRegion();
    regionTools.hidden = typeof displayed.onRegion !== 'function';
    download.href = item.download || item.src;
    download.download = item.name || 'image';
    title.textContent = `${items.length > 1 ? `${i + 1} / ${items.length}   ·   ` : ''}${item.label || item.name}   ·   ${width} × ${height}`;
    reset();
    photo.getAnimations().forEach((animation) => animation.cancel());
    if (shown === -1) animate(i, false);
    shown = i;
    busy = false;
    bar.inert = false;
  }
  function dismiss() {
    if (closing) return;
    closing = true;
    pointers.clear();
    version++;
    clearTimeout(timer);
    const motion = photo.hidden ? null : animate(shown, true);
    if (motion) motion.onfinish = motion.oncancel = () => dialog.close();
    else dialog.close();
  }
  dialog.oncancel = (e) => {
    e.preventDefault();
    if (selecting) {
      setSelecting(false);
      toggle.focus({ preventScroll: true });
    } else dismiss();
  };
  dialog.onkeydown = (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      show(index + (e.key === 'ArrowLeft' ? -1 : 1));
    }
    if (e.key === '+' || e.key === '=') zoom(scale * 1.25);
    if (e.key === '-') zoom(scale / 1.25);
    if (e.key === '0' && !busy) reset();
  };
  stage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1);
      zoom(scale * Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.002)), e.clientX, e.clientY);
    },
    { passive: false },
  );
  let backdrop = false,
    dragged = false;
  function gesture() {
    const [a, b = a] = pointers.values();
    return {
      cx: (a.clientX + b.clientX) / 2,
      cy: (a.clientY + b.clientY) / 2,
      d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
    };
  }
  stage.onpointerdown = (e) => {
    if (e.button !== 0 || closing) return;
    if (!pointers.size) {
      backdrop = !selecting && e.target === stage;
      dragged = false;
      if (selecting && e.target === photo) {
        const rect = photo.getBoundingClientRect();
        drawing = { rect, start: imagePoint(rect, angle, e.clientX, e.clientY) };
        renderRegion(null);
      }
    } else {
      dragged = true;
      interruptDrawing();
    }
    stage.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, e);
  };
  function dragRegion(e) {
    return regionBetween(drawing.start, imagePoint(drawing.rect, angle, e.clientX, e.clientY));
  }
  stage.onpointermove = (e) => {
    if (!pointers.has(e.pointerId)) return;
    if (drawing) {
      pointers.set(e.pointerId, e);
      renderRegion(dragRegion(e));
      return;
    }
    const old = gesture();
    pointers.set(e.pointerId, e);
    const now = gesture();
    const dx = now.cx - old.cx,
      dy = now.cy - old.cy;
    if (dx || dy) dragged = true;
    if (busy) return;
    if (old.d > 0 && now.d > 0) zoom((scale * now.d) / old.d, old.cx, old.cy);
    x += dx;
    y += dy;
    paint();
  };
  stage.onpointerup = (e) => {
    if (!pointers.delete(e.pointerId)) return;
    if (drawing) {
      draft = dragRegion(e) ?? draft;
      drawing = null;
      renderRegion();
    } else if (!pointers.size && backdrop && !dragged) dismiss();
  };
  stage.onpointercancel = stage.onlostpointercapture = (e) => {
    if (pointers.delete(e.pointerId)) interruptDrawing();
  };
  const resize = () => {
    if (!busy && !closing) {
      photo.getAnimations().forEach((animation) => animation.cancel());
      reset();
    }
  };
  window.addEventListener('resize', resize);
  dialog.onclose = () => {
    ++version;
    clearTimeout(timer);
    window.removeEventListener('resize', resize);
    dialog.remove();
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    afterClose?.();
  };
  document.body.append(dialog);
  dialog.showModal();
  close.focus({ preventScroll: true });
  show(initial);
}
