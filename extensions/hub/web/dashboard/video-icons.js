const icons = {
  play: ['播放', 'M6 4 20 12 6 20Z'],
  pause: ['暂停', 'M6 5h4v14H6zM14 5h4v14h-4z'],
  prev: ['上一帧', 'M5 5v14M19 5 8 12l11 7Z'],
  next: ['下一帧', 'M19 5v14M5 5l11 7-11 7Z'],
  mute: ['静音', 'M3 9h4l5-4v14l-5-4H3ZM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13'],
  unmute: ['取消静音', 'M3 9h4l5-4v14l-5-4H3ZM16 10l5 5m0-5-5 5'],
  expand: ['全屏', 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5'],
  collapse: ['退出全屏', 'M9 4v5H4m16 0h-5V4m0 16v-5h5M4 15h5v5'],
  cancel: ['取消', 'M6 6l12 12M18 6 6 18'],
  add: [
    '添加到意见',
    'M6 4h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H9l-5 3V7a3 3 0 0 1 2-3ZM9 11h7m-3.5-3.5v7',
  ],
  download: ['下载原文件', 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4'],
};

export function videoIcon(control, name, label = icons[name][0]) {
  if (control.title === label) return;
  control.title = label;
  control.setAttribute('aria-label', label);
  const fill = name === 'play' || name === 'pause' ? 'currentColor' : 'none';
  control.innerHTML = `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="${fill}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name][1]}"/></svg>`;
}
