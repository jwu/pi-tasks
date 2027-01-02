// Keep the playback decoder independent of the thumbnail seeks. Sample a
// bounded number of frames and release the extra decoder as soon as possible.
export function sampleFrames(canvas, src) {
  const count = Math.max(6, Math.min(20, Math.round(canvas.clientWidth / 48)));
  canvas.width = count * 96;
  canvas.height = 88;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const probe = document.createElement('video');
  probe.muted = probe.playsInline = true;
  let index = 0;
  function stop() {
    clearTimeout(timeout);
    probe.onloadedmetadata = probe.onseeked = probe.onerror = null;
    probe.removeAttribute('src');
    probe.load();
  }
  const timeout = setTimeout(stop, 20000);
  function next() {
    if (index === count || !canvas.isConnected || !Number.isFinite(probe.duration)) return stop();
    probe.currentTime = ((index + 0.5) * probe.duration) / count;
  }
  probe.onloadedmetadata = next;
  probe.onerror = stop;
  probe.onseeked = () => {
    const w = probe.videoWidth,
      h = probe.videoHeight;
    const scale = Math.max(96 / w, 88 / h);
    try {
      ctx.drawImage(
        probe,
        (w - 96 / scale) / 2,
        (h - 88 / scale) / 2,
        96 / scale,
        88 / scale,
        96 * index,
        0,
        96,
        88,
      );
    } catch {
      return stop();
    }
    index++;
    next();
  };
  probe.src = src;
  return stop;
}

export function moveEdge(clip, edge, ms, duration) {
  const value = Math.round(ms);
  return edge === 'startMs'
    ? { ...clip, startMs: Math.max(0, Math.min(value, clip.endMs - 1)) }
    : { ...clip, endMs: Math.min(duration, Math.max(value, clip.startMs + 1)) };
}

export function filmstrip(track, seek, clock, update) {
  const span = track.querySelector('.video-span');
  const handles = [...track.querySelectorAll('[data-edge]')];
  let clip, drag;
  function render(selection, editing, current) {
    const duration = Number(seek.max);
    const percent = (ms) => (ms / duration) * 100 + '%';
    track.style.setProperty('--head', percent(current));
    clip = editing ? selection : undefined;
    track.classList.toggle('trimming', editing);
    span.hidden = !selection;
    if (selection) {
      track.style.setProperty('--from', percent(selection.startMs));
      track.style.setProperty('--to', percent(selection.endMs ?? selection.startMs));
      span.style.left = 'var(--from)';
      span.style.right = 'calc(100% - var(--to))';
    }
    for (const handle of handles) {
      handle.hidden = !editing;
      if (!editing) continue;
      const edge = handle.dataset.edge;
      const start = edge === 'startMs';
      handle.style.left = percent(clip[edge]);
      handle.setAttribute('aria-valuemin', start ? 0 : clip.startMs + 1);
      handle.setAttribute('aria-valuemax', start ? clip.endMs - 1 : duration);
      handle.setAttribute('aria-valuenow', clip[edge]);
      handle.setAttribute('aria-valuetext', clock(clip[edge]));
    }
  }
  function trim(edge, ms) {
    const value = moveEdge(clip, edge, ms, Number(seek.max));
    update(value[edge], value);
  }
  for (const handle of handles) {
    handle.onkeydown = (event) => {
      if (!clip || seek.disabled) return;
      const edge = handle.dataset.edge;
      const step = event.shiftKey ? 1000 : 1;
      const actions = {
        ArrowLeft: -step,
        ArrowDown: -step,
        ArrowRight: step,
        ArrowUp: step,
        Home: -Number(seek.max),
        End: Number(seek.max),
      };
      if (!Object.hasOwn(actions, event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      trim(edge, clip[edge] + actions[event.key]);
    };
  }
  function move(event) {
    if (drag?.id !== event.pointerId || seek.disabled) return;
    const offset = ((event.clientX - drag.x) / drag.width) * Number(seek.max);
    if (drag.edge) {
      if (clip) trim(drag.edge, drag.ms + offset);
    } else
      update(
        Math.round(Math.max(clip?.startMs ?? 0, Math.min(clip?.endMs ?? Number(seek.max), offset))),
        clip,
      );
  }
  track.onpointerdown = (event) => {
    if (seek.disabled || drag || event.button !== 0) return;
    event.preventDefault();
    const edge = event.target.dataset.edge;
    const rect = track.getBoundingClientRect();
    if (!rect.width) return;
    (edge ? event.target : seek).focus({ preventScroll: true });
    track.setPointerCapture(event.pointerId);
    drag = {
      id: event.pointerId,
      edge,
      width: rect.width,
      x: edge ? event.clientX : rect.left,
      ms: clip?.[edge],
    };
    move(event);
  };
  track.onpointermove = move;
  track.onpointerup =
    track.onpointercancel =
    track.onlostpointercapture =
      (event) => {
        if (event.pointerId === drag?.id) drag = undefined;
      };
  return render;
}
