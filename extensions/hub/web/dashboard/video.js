import { videoIcon } from './video-icons.js';
import { filmstrip, sampleFrames } from './filmstrip.js';
import { imagePoint, regionBetween } from './preview.js';

export const playable = (file) => ['video/mp4', 'video/webm'].includes(file.mime);
export function clock(ms) {
  const seconds = Math.floor(ms / 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    (seconds >= 3600 ? pad(Math.floor(seconds / 3600)) + ':' : '') +
    pad(Math.floor(seconds / 60) % 60) +
    ':' +
    pad(seconds % 60) +
    '.' +
    String(ms % 1000).padStart(3, '0')
  );
}
export function timeLabel(time) {
  return clock(time.startMs) + (time.endMs === undefined ? '' : '–' + clock(time.endMs));
}
export function interval(a, b) {
  return a === b ? { startMs: a } : { startMs: Math.min(a, b), endMs: Math.max(a, b) };
}

// Decode only visible posters. Freeze the first frame into a small canvas
// and release the media decoder instead of keeping a player per attachment.
export function videoPoster(file, open, onDuration, player) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'video-poster';
  button.setAttribute('aria-label', '预览视频 ' + (file.label || file.name));
  button.innerHTML =
    '<canvas hidden></canvas><span class="video-play-icon" aria-hidden="true"></span>';
  button.onclick = () => open(button);
  const canvas = button.querySelector('canvas');
  const video = player ?? document.createElement('video');
  function release() {
    if (player) return;
    video.onloadeddata = video.onseeked = video.onerror = video.onloadedmetadata = null;
    video.removeAttribute('src');
    video.load();
  }
  function draw() {
    if (!video.videoWidth || video.readyState < 2) return;
    const ratio = Math.min(1, 160 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * ratio));
    canvas.height = Math.max(1, Math.round(video.videoHeight * ratio));
    try {
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.hidden = false;
    } finally {
      release();
    }
  }
  const showDuration = () => {
    if (Number.isFinite(video.duration))
      onDuration?.(clock(Math.round(video.duration * 1000)).split('.')[0]);
  };
  // Copy the inline player's first frame without seeking or detaching it.
  if (player) {
    if (player.readyState >= 1) showDuration();
    else player.addEventListener('loadedmetadata', showDuration, { once: true });
    if (player.readyState >= 2) draw();
    else player.addEventListener('loadeddata', draw, { once: true });
    return button;
  }
  video.muted = true;
  video.playsInline = true;
  video.preload = 'metadata';
  video.onloadedmetadata = () => {
    showDuration();
    if (video.duration > 0) video.currentTime = Math.min(0.001, video.duration / 2);
  };
  video.onloadeddata = video.onseeked = draw;
  video.onerror = () => {
    button.title = '无法加载缩略图，点击尝试播放';
    release();
  };
  const observer = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      video.src = file.url;
    },
    { rootMargin: '200px' },
  );
  observer.observe(button);
  return button;
}

export function primaryVideo(card) {
  if (card.kind !== 'decision' || card.images) return;
  // Keep the original object and index for references in mixed text/image reviews.
  return card.assets?.find(playable);
}

export function previewVideo(
  file,
  trigger,
  { time, region, onMark, play = false, mount, signal } = {},
) {
  if (!mount && document.querySelector('dialog.viewer')) return;
  if (!mount) document.querySelector('.video-main video')?.pause();
  const dialog = document.createElement(mount ? 'section' : 'dialog');
  dialog.className = 'viewer video-viewer';
  dialog.setAttribute('aria-label', '视频预览');
  dialog.innerHTML = `<div class="video-head"><strong></strong><a download></a><button aria-label="关闭预览"></button></div>
  <div class="video-stage"><div class="video-frame"><video playsinline preload="metadata"></video><div class="video-area" hidden></div></div></div>
  <div class="video-controls"><div class="video-status" role="status"></div>
    <div class="video-timeline"><canvas aria-hidden="true"></canvas><div class="video-span" hidden></div>
      <input type="range" min="0" max="0" step="1" value="0" aria-label="播放位置">
      <div class="video-headline"></div>
      <div role="slider" tabindex="0" aria-label="片段起点" data-edge="startMs" hidden></div>
      <div role="slider" tabindex="0" aria-label="片段终点" data-edge="endMs" hidden></div>
    </div>
    <div class="video-play"><button data-action="play"></button><button data-action="prev"></button><button data-action="next"></button><output></output>
      <select title="播放速度" aria-label="播放速度"><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="1.5">1.5×</option><option value="2">2×</option></select><button data-action="mute"></button></div>
    <div class="video-mark"><button data-action="point">标记此刻</button><button data-action="range">选择片段</button><button data-action="box">框选画面</button><button data-action="cancel"></button><button data-action="add"></button></div>
  </div>`;
  const find = (s) => dialog.querySelector(s),
    btn = (name) => find(`[data-action="${name}"]`);
  const video = find('video'),
    frame = find('.video-frame'),
    area = find('.video-area'),
    stage = find('.video-stage'),
    seek = find('input'),
    timeline = find('.video-timeline'),
    status = find('.video-status'),
    output = find('output');
  for (const button of dialog.querySelectorAll('button[data-action]:empty'))
    videoIcon(button, button.dataset.action);
  videoIcon(find('a'), 'download');
  videoIcon(find('.video-head button'), 'cancel', '关闭预览');
  find('strong').textContent = file.label || file.name;
  if (mount) {
    dialog.classList.add('video-main');
    dialog.setAttribute('aria-label', '视频审核');
    video.preload = 'auto';
    find('.video-head').hidden = true;
    const expand = document.createElement('button');
    videoIcon(expand, 'expand');
    expand.onclick = () => {
      if (document.fullscreenElement === dialog) document.exitFullscreen();
      else
        dialog.requestFullscreen().catch(() => {
          status.textContent = '当前环境无法全屏播放。';
        });
    };
    if (dialog.requestFullscreen && document.fullscreenEnabled) {
      find('.video-play').append(expand);
      dialog.onfullscreenchange = () => {
        videoIcon(expand, document.fullscreenElement === dialog ? 'collapse' : 'expand');
      };
    }
  }
  const download = find('a');
  download.href = file.download;
  download.download = file.name;
  find('.video-mark').hidden = !onMark;
  let mode = '',
    clip,
    stopSampling,
    box,
    drag,
    reader,
    busy = false,
    ready = false,
    closed = false,
    animation,
    boundaryTimer,
    afterClose,
    atMark = !!time;
  const now = () => Math.round(video.currentTime * 1000);
  const length = () => Math.round(video.duration * 1000);
  const chosen = () => clip ?? { startMs: now() };
  const playbackRange = () => clip ?? (atMark ? time : undefined);
  function scrub(ms, selection) {
    video.pause();
    atMark = false;
    clip = selection;
    video.currentTime = ms / 1000;
    paint();
  }
  const renderStrip = filmstrip(timeline, seek, clock, scrub);
  function fit() {
    if (!video.videoWidth || !video.videoHeight) return;
    const scale = Math.min(
      stage.clientWidth / video.videoWidth,
      stage.clientHeight / video.videoHeight,
    );
    frame.style.width = video.videoWidth * scale + 'px';
    frame.style.height = video.videoHeight * scale + 'px';
  }
  function highlight(rect) {
    area.hidden = !rect;
    if (rect)
      Object.assign(area.style, {
        left: rect.x * 100 + '%',
        top: rect.y * 100 + '%',
        width: rect.width * 100 + '%',
        height: rect.height * 100 + '%',
      });
  }
  function paint() {
    const drawing = mode === 'box';
    seek.disabled = !ready || drawing || busy;
    for (const action of ['play', 'prev', 'next', 'point', 'range', 'box'])
      btn(action).disabled = !ready || busy || drawing;
    videoIcon(
      btn('play'),
      video.paused ? 'play' : 'pause',
      video.paused && clip ? '预览片段' : undefined,
    );
    frame.classList.toggle('paused', video.paused && !drawing && ready && !mode);
    for (const action of ['point', 'range', 'box']) btn(action).hidden = !!mode;
    btn('cancel').hidden = btn('add').hidden = !mode;
    btn('add').disabled = !ready || busy || video.seeking || !!drag || (drawing && !box);
    frame.classList.toggle('drawing', drawing);
    if (!ready) return;
    renderStrip(clip ?? time, !!clip, now());
    seek.value = now();
    output.textContent = clock(now()) + ' / ' + clock(length());
    seek.setAttribute('aria-valuetext', output.textContent);
    if (clip) status.textContent = timeLabel(clip) + '　时长 ' + clock(clip.endMs - clip.startMs);
    else if (drawing) status.textContent = box ? '可重新拖动调整范围' : '在暂停画面上拖动框选';
    else if (mode === 'point') status.textContent = '标记 ' + clock(now());
    else if (time) status.textContent = '审核位置 ' + timeLabel(time);
    if (region && !mode)
      highlight(Math.abs(now() - time.startMs) <= 1 && video.paused ? region : null);
  }
  function changeMode(next) {
    video.pause();
    mode = next;
    clip = next === 'range' ? { startMs: 0, endMs: length() } : undefined;
    drag = box = undefined;
    highlight(null);
    status.textContent = '';
    paint();
  }
  // Animation frames can be throttled when the window is in the background.
  function checkBoundary() {
    clearTimeout(boundaryTimer);
    const end = playbackRange()?.endMs;
    if (closed || end === undefined || video.paused || video.seeking) return;
    const left = end - now();
    if (left <= 0) {
      video.pause();
      video.currentTime = end / 1000;
    } else {
      boundaryTimer = setTimeout(checkBoundary, Math.max(8, left / video.playbackRate));
    }
  }
  function tick() {
    if (closed) return;
    if (now() >= playbackRange()?.endMs) checkBoundary();
    paint();
    if (!video.paused) animation = requestAnimationFrame(tick);
  }
  const resize = new ResizeObserver(fit);
  resize.observe(stage);
  video.onloadedmetadata = () => {
    if (!Number.isFinite(video.duration) || length() <= 0 || !video.videoWidth) {
      status.textContent = '无法定位该视频，请下载原文件。';
      return;
    }
    if (time && (time.endMs ?? time.startMs) > length()) {
      status.textContent = '标记超出视频时长，请下载原文件核对。';
      return;
    }
    ready = true;
    if (mount)
      stage.style.setProperty('--video-ratio', video.videoWidth + ' / ' + video.videoHeight);
    seek.max = length();
    stopSampling?.();
    stopSampling = sampleFrames(find('canvas'), video.src);
    fit();
    if (time) video.currentTime = time.startMs / 1000;
    paint();
  };
  video.onerror = () => {
    ready = false;
    paint();
    status.textContent = '此浏览器无法播放该视频，请下载原文件。';
  };
  video.onplay = () => {
    cancelAnimationFrame(animation);
    tick();
  };
  video.onplaying = video.onratechange = checkBoundary;
  video.onpause =
    video.onseeked =
    video.ontimeupdate =
      () => {
        if (closed) return;
        checkBoundary();
        paint();
      };
  btn('play').onclick = () => {
    if (!video.paused) return video.pause();
    const range = playbackRange();
    if (range?.endMs !== undefined && (clip || now() >= range.endMs))
      video.currentTime = range.startMs / 1000;
    video.play().catch(() => {
      if (!closed) status.textContent = '无法播放，请下载原文件。';
    });
  };
  frame.onclick = () => {
    if (mode !== 'box') btn('play').click();
  };
  btn('mute').onclick = () => {
    video.muted = !video.muted;
    videoIcon(btn('mute'), video.muted ? 'unmute' : 'mute');
  };
  find('select').onchange = (e) => {
    video.playbackRate = Number(e.target.value);
  };
  const constrain = (ms) => Math.max(clip?.startMs ?? 0, Math.min(ms, clip?.endMs ?? length()));
  seek.oninput = () => scrub(constrain(Number(seek.value)), clip);
  async function step(direction) {
    video.pause();
    atMark = false;
    busy = true;
    paint();
    let failed = false;
    try {
      if (!reader) {
        const url = '/tasks/frames.js';
        const { frameReader } = await import(url);
        if (closed) return;
        reader = frameReader(video.src);
      }
      const target = await reader.step(video.currentTime, direction, video.duration);
      // Seek just inside the frame so a fractional presentation timestamp
      // never rounds back into the previous frame when saved in milliseconds.
      if (!closed) video.currentTime = constrain(Math.ceil(target * 1000)) / 1000;
    } catch {
      failed = true;
    } finally {
      busy = false;
      if (!closed) {
        paint();
        if (failed) status.textContent = '无法读取帧时间，请使用进度条定位。';
      }
    }
  }
  dialog.onkeydown = (event) => {
    if (mount && event.key === 'Escape' && mode) {
      event.preventDefault();
      changeMode('');
      btn('point').focus({ preventScroll: true });
      return;
    }
    if (
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.target === seek ||
      event.target === find('select')
    )
      return;
    const action =
      event.key === 'ArrowLeft' ? 'prev' : event.key === 'ArrowRight' ? 'next' : undefined;
    if (action) {
      event.preventDefault();
      btn(action).click();
    }
  };
  btn('prev').onclick = () => step(-1);
  btn('next').onclick = () => step(1);
  for (const name of ['point', 'range', 'box', 'cancel'])
    btn(name).onclick = () => changeMode(name === 'cancel' ? '' : name);
  frame.onpointerdown = (e) => {
    if (mode !== 'box' || e.button !== 0 || drag || video.seeking) return;
    const rect = frame.getBoundingClientRect();
    drag = { id: e.pointerId, rect, from: imagePoint(rect, 0, e.clientX, e.clientY) };
    frame.setPointerCapture(e.pointerId);
    highlight(null);
    paint();
  };
  const dragged = (e) => regionBetween(drag.from, imagePoint(drag.rect, 0, e.clientX, e.clientY));
  frame.onpointermove = (e) => {
    if (drag?.id === e.pointerId) highlight(dragged(e));
  };
  frame.onpointerup = (e) => {
    if (drag?.id !== e.pointerId) return;
    box = dragged(e) ?? box;
    drag = null;
    highlight(box);
    paint();
  };
  frame.onpointercancel = frame.onlostpointercapture = (e) => {
    if (drag?.id === e.pointerId) {
      drag = null;
      highlight(box);
      paint();
    }
  };
  btn('add').onclick = () => {
    if (!onMark || !mode || btn('add').disabled) return;
    const mark = chosen();
    if (mount) {
      const rect = box;
      changeMode('');
      if (document.fullscreenElement === dialog) document.exitFullscreen();
      onMark(mark, rect);
    } else {
      afterClose = () => onMark(mark, box);
      dialog.close();
    }
  };
  find('.video-head button').onclick = () => dialog.close();
  dialog.oncancel = (e) => {
    if (mode) {
      e.preventDefault();
      changeMode('');
      btn('point').focus({ preventScroll: true });
    }
  };
  function dispose() {
    closed = true;
    resize.disconnect();
    cancelAnimationFrame(animation);
    clearTimeout(boundaryTimer);
    stopSampling?.();
    reader?.dispose();
    video.onerror = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
    dialog.remove();
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    afterClose?.();
  }
  if (mount) {
    mount.append(dialog);
    signal.addEventListener('abort', dispose, { once: true });
  } else {
    dialog.onclose = dispose;
    document.body.append(dialog);
    dialog.showModal();
  }
  paint();
  video.src = file.url;
  if (play)
    video.play().catch(() => {
      /* The manual playback control remains available. */
    });
  return video;
}
