import { previewVideo, playable, primaryVideo, videoPoster } from './video.js';
import { previewImages } from './preview.js';
import { imageCompare } from './compare.js';
import { reviewEditor } from './composer.js';

export const el = (tag, text = '', className = '') => {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
};
export function link(text, href, cls = '') {
  const a = el('a', text, cls);
  a.href = href;
  a.dataset.route = '';
  return a;
}
export const reviewPath = (uid) => `/tasks?review=${encodeURIComponent(uid)}`;
export const status = {
  pending: '待审核',
  unread: '未读简报',
  read: '已读',
  closed: '已关闭',
  committed: '已提交',
  dismissed: '已驳回',
};
export function renderReview(item) {
  const row = link('', reviewPath(item.uid), 'review');
  row.append(
    el(
      'small',
      item.finalized ? '已定稿' : item.revisionRequested ? '已退回修改' : status[item.status],
      item.status === 'pending' ? 'decision' : item.status === 'unread' ? 'brief' : '',
    ),
    el('strong', item.title),
    el('code', item.taskId ? `#${item.taskId}` : ''),
    '›',
  );
  return row;
}

export async function request(path, data) {
  const res = await fetch(
    path,
    data === undefined
      ? { cache: 'no-store' }
      : data instanceof FormData
        ? { method: 'POST', body: data }
        : {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data),
          },
  );
  if (res.status === 413) throw Error('提交内容过大，请减少附件后重试。');
  if (res.status === 400 && data instanceof FormData)
    throw Error('提交失败，请检查附件和审核内容后重试。');
  if (res.status === 409) {
    const conflict = await res.json().catch(() => null);
    if (typeof conflict?.error === 'string' && /[\u4e00-\u9fff]/.test(conflict.error))
      throw Error(conflict.error);
    throw Error('此审核已更新或已处理，请重新加载后再查看。');
  }
  if (!res.ok)
    throw Error(res.status === 404 ? '找不到这条审核记录。' : '操作未成功，请检查连接后重试。');
  return res.json();
}

export function assetUrl(path) {
  if (typeof path !== 'string' || !path.startsWith('/api/assets/')) return '';
  const url = new URL(path, location.origin);
  return url.origin === location.origin && url.pathname.startsWith('/api/assets/') ? url.href : '';
}

function fileSize(bytes) {
  let unit = 0;
  while (bytes >= 1024 && unit < 3) {
    bytes /= 1024;
    unit++;
  }
  return `${Number(bytes.toFixed(1))} ${['B', 'KB', 'MB', 'GB'][unit]}`;
}

export function renderAsset(asset, composer, { player } = {}) {
  const { name, label, mime, bytes, width, height } = asset;
  const row = el('li');
  const image = ['image/jpeg', 'image/png', 'image/webp'].includes(mime);
  const original = image && assetUrl(asset.url);
  const thumbnail = image && (assetUrl(asset.thumbnail) || original);
  if (original) {
    row.dataset.previewSrc = original;
    row.dataset.previewName = name;
    row.dataset.previewLabel = label || name;
  }
  function openPreview(event) {
    const rows = [...row.closest('.assets').querySelectorAll('[data-preview-src]')];
    previewImages(
      rows.map((item) => ({
        src: item.dataset.previewSrc,
        onRegion: composer?.regionHandler?.(item.dataset.previewSrc),
        name: item.dataset.previewName,
        label: item.dataset.previewLabel,
        download: item.querySelector('[download]')?.href,
        origin: () => item.querySelector('img'),
      })),
      rows.indexOf(row),
      event.currentTarget,
    );
  }
  if (thumbnail) {
    const img = el('img');
    img.alt = '';
    img.loading = 'lazy';
    const thumb = el('button', '', 'asset-thumb');
    thumb.setAttribute('aria-label', '预览 ' + (label || name));
    thumb.onclick = openPreview;
    img.onerror = () => thumb.remove();
    img.src = thumbnail;
    thumb.append(img);
    row.append(thumb);
  }
  const info = el('div', label && label !== name ? `${label}（${name}）` : name);
  const format = image
    ? mime.slice(6).toUpperCase()
    : name.match(/\.([a-z0-9]{1,10})$/i)?.[1].toUpperCase() || '文件';
  const dimensions = width && height ? `　${width} × ${height} px` : '';
  info.append(el('p', `${format}　${fileSize(bytes)}${dimensions}`));
  row.append(info);
  if (playable(asset) && assetUrl(asset.url)) {
    const open = (trigger) =>
      previewVideo(asset, trigger, { onMark: composer?.videoHandler?.(asset), play: true });
    row.prepend(
      videoPoster(
        asset,
        open,
        (duration) => info.querySelector('p').append('　' + duration),
        player,
      ),
    );
    const play = el('button', '播放视频', 'asset-view');
    play.onclick = () => open(play);
    row.append(play);
  }
  if (original) {
    const view = el('button', '预览', 'asset-view');
    view.onclick = openPreview;
    row.append(view);
  }
  const download = assetUrl(asset.download);
  if (download) {
    const save = el('a', '下载原文件');
    save.href = download;
    save.download = name;
    row.append(save);
  }
  return row;
}

// Resolve the original asset by its immutable index, even for duplicate names.
export function finalFile(version, assets) {
  if (!version?.finalized) return;
  const file = assets?.[version.finalAssetIndex];
  const row = el('div', '', 'final-file');
  row.append(el('strong', file ? '定稿方案　' + (file.label || file.name) : '整轮定稿'));
  const url = file && assetUrl(file.download);
  if (url) {
    const download = el('a', '下载定稿原图');
    download.href = url;
    download.download = file.name;
    row.append(download);
  }
  return row;
}

function stamp(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return '';
  return new Date(value).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
}

// Only ranges saved with the original response become links. A literal “图一”
// in an older note must never be rebound to a later publication.
function renderNote(card) {
  const { note, references = [], attachments } = card.answer;
  const paragraph = el('p', '', 'round-note');
  let offset = 0;
  for (const { start, end, source, index, region, time } of references) {
    const file = (source === 'asset' ? card.assets : attachments)?.[index];
    if (!file || start < offset || end <= start || end > note.length) continue;
    const download = assetUrl(file.download);
    if (!download) continue;
    paragraph.append(note.slice(offset, start));
    const src = file.width && assetUrl(file.url);
    const video = playable(file) && assetUrl(file.url);
    const chip = el(src || video ? 'button' : 'a', '', 'mention-chip');
    chip.title = file.name;
    const label = note.slice(start, end);
    if (src) {
      const img = el('img');
      img.alt = '';
      img.src = assetUrl(file.thumbnail) || src;
      chip.append(img);
      chip.onclick = () =>
        previewImages(
          [{ src, label, name: file.name, download, region, origin: () => img }],
          0,
          chip,
        );
    } else if (video) {
      chip.onclick = () => previewVideo(file, chip, { time, region });
    } else {
      chip.href = download;
      chip.download = file.name;
    }
    chip.append(label);
    paragraph.append(chip);
    offset = end;
  }
  paragraph.append(note.slice(offset));
  return paragraph;
}

function returned(answer) {
  return (
    answer?.action === 'commit' &&
    (answer.revisionRequested || answer.committedState?.['审核意见'] === '退回修改')
  );
}

function round(parent, card, number, current) {
  const section = el('section', '', 'review-round');
  const heading = el(current ? 'h1' : 'h2', card.title, 'round-title');
  heading.tabIndex = -1;
  const header = el('div', '', 'round-head');
  header.append(
    heading,
    el('small', ['Agent', stamp(card.publishedAt)].filter(Boolean).join('　')),
  );
  const body = el('div');
  section.append(el('span', String(number), 'round-number'), header, body);
  parent.append(section);
  return body;
}

function nativeImages(card) {
  return (card.images ?? []).map(({ src, label }) => {
    const file = card.assets?.find((a) => a.url === src);
    return {
      label,
      name: file?.name,
      download: assetUrl(file?.download),
      src: /^data:image\/(jpeg|png|webp);base64,/i.test(src) ? src : assetUrl(src),
    };
  });
}

// The native pair can also appear in assets. Identity is the revision-bound
// URL, not the filename: two attachments can legitimately have the same name.
export function roundImages(card) {
  const sources = nativeImages(card).filter((image) => image.src);
  for (const file of card.assets ?? []) {
    if (!file.width) continue;
    const src = assetUrl(file.url);
    if (src && !sources.some((image) => image.src === src))
      sources.push({ src, label: file.label, name: file.name, download: assetUrl(file.download) });
  }
  return sources;
}

export function initialImageIndex(
  card,
  images,
  choice = card.answer?.committedState?.['审核意见'],
) {
  if (!card.images || !choice || choice === '退回修改') return 0;
  return Math.max(
    0,
    images.findIndex((image) => image.label === choice),
  );
}

function imageName(image) {
  return image.label && image.name && image.label !== image.name
    ? `${image.label}（${image.name}）`
    : image.name || image.label;
}

// Reflow the original sections instead of moving or cloning their iframes.
// This preserves both custom form state and the current image decision.
function comparison(root, timeline, card, versions, composer) {
  const toolbar = el('div', '', 'round-tools');
  const toggle = el('button', '与上一轮对比');
  const selector = el('select');
  selector.setAttribute('aria-label', '选择对照稿');
  versions.forEach((v, i) => {
    const state = v.revisionRequested ? '（已退回）' : v.action === 'dismiss' ? '（已关闭）' : '';
    selector.add(new Option(`第 ${versions.length - i} 轮${state}　${v.title}`, v.revision));
  });
  const stage = el('div', '', 'round-stage');
  const current = el('strong', `当前稿　第 ${versions.length + 1} 轮`);
  toolbar.append(toggle, selector, current);
  root.insertBefore(toolbar, timeline);
  root.insertBefore(stage, timeline);
  const rounds = new Map();
  const picks = new Map();
  const view = {};
  const active = () => timeline.classList.contains('comparing');
  function paint() {
    stage.replaceChildren();
    const saved = rounds.get(selector.value);
    const left = active() ? saved : undefined;
    for (const row of rounds.values()) row.section.classList.toggle('reference', row === left);
    if (!left) return;
    if (!left.card) {
      const message = el('p', left.error || '正在读取对照稿…', 'summary');
      message.setAttribute('role', 'status');
      stage.append(message);
      if (left.error) {
        const retry = el('button', '重试');
        retry.onclick = () => {
          message.textContent = '正在重新读取对照稿…';
          retry.disabled = true;
          left.load();
        };
        stage.append(retry);
      } else left.load();
      return;
    }
    const sides = [left.card, card];
    const galleries = sides.map(roundImages);
    if (galleries.some((images) => !images.length)) return;
    sides.forEach((side, index) => {
      if (!picks.has(side.revision)) {
        const choice =
          index === 1
            ? root.closest('#detail')?.querySelector('.review-form select')?.dataset.choice
            : undefined;
        picks.set(side.revision, initialImageIndex(side, galleries[index], choice));
      }
    });
    const numbers = [versions.length - selector.selectedIndex, versions.length + 1];
    const labels = numbers.map((n) => `第 ${n} 轮`);
    const fields = el('div', '', 'round-files');
    const display = el('div');
    function draw() {
      const images = galleries.map((files, i) => {
        const file = files[picks.get(sides[i].revision) ?? 0];
        return {
          ...file,
          label: labels[i] + '　' + imageName(file),
          onRegion: i === 1 ? composer?.regionHandler(file.src) : undefined,
        };
      });
      display.replaceChildren(imageCompare({ images, singleLabels: labels, view }));
    }
    galleries.forEach((files, i) => {
      const field = el('label', labels[i]);
      if (files.length === 1) field.append(el('span', imageName(files[0])));
      else {
        const select = el('select');
        select.setAttribute('aria-label', labels[i] + '图片');
        files.forEach((file, k) => select.add(new Option(imageName(file), String(k))));
        select.selectedIndex = picks.get(sides[i].revision) ?? 0;
        select.onchange = () => {
          picks.set(sides[i].revision, select.selectedIndex);
          draw();
        };
        field.append(select);
      }
      fields.append(field);
    });
    stage.append(fields, display, el('p', '切换对比图片不会更改审核选择。', 'compare-caption'));
    draw();
  }
  function setOpen(open) {
    toggle.textContent = open ? '退出对比' : '与上一轮对比';
    toggle.setAttribute('aria-expanded', String(open));
    selector.hidden = current.hidden = !open;
    timeline.classList.toggle('comparing', open);
    if (open) {
      selector.selectedIndex = 0;
      picks.clear();
    }
    paint();
  }
  toggle.onclick = () => setOpen(!active());
  selector.onchange = paint;
  setOpen(false);
  return (revision, section, load) => {
    const row = { section, load };
    rounds.set(revision, row);
    return (saved, error) => {
      row.card = saved;
      row.error = error;
      if (active() && selector.value === revision) paint();
    };
  };
}

// Load saved publications near the viewport, keeping the current draft mounted.
// A receipt's revision, never the current uid alone, identifies its files and frame.
function historyRounds(parent, card, versions, signal, composer) {
  const register = comparison(parent.parentElement, parent, card, versions, composer);
  const pending = new Map();
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting || signal.aborted) continue;
        pending.get(target)?.();
      }
    },
    { rootMargin: '600px' },
  );
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  versions.forEach((version, i) => {
    const body = round(parent, version, versions.length - i, false);
    const query = 'revision=' + encodeURIComponent(version.revision);
    // A chosen round may be far below a long current draft on mobile.
    // Start it immediately and share the same request with the observer.
    let loading = false;
    const ready = register(version.revision, body.parentElement, load);
    async function load() {
      if (loading || signal.aborted) return;
      loading = true;
      observer.unobserve(body);
      pending.delete(body);
      body.replaceChildren(el('p', '正在读取这一轮…', 'summary'));
      try {
        const saved = await request('/api/reviews/' + encodeURIComponent(card.uid) + '?' + query);
        if (signal.aborted) return;
        if (!saved.historical || saved.revision !== version.revision || !saved.answer)
          throw Error('无法确认这一轮的记录。');
        body.replaceChildren();
        mountContent(body, saved, signal);
        const original = el('a', '单独查看这一轮 ↗', 'round-link');
        original.href = reviewPath(card.uid) + '&' + query;
        original.target = '_blank';
        original.rel = 'noopener';
        body.append(original);
        ready(saved);
      } catch (error) {
        if (signal.aborted) return;
        const retry = el('button', '重试');
        retry.onclick = load;
        body.replaceChildren(el('p', error.message, 'summary'), retry);
        loading = false;
        ready(undefined, error.message);
      }
    }
    pending.set(body, load);
    body.append(el('p', '正在读取这一轮…', 'summary'));
    observer.observe(body);
  });
}

// Detail owns its listeners until the next route. Background task events must
// never tear down the iframe, reset the comparison or discard a typed note.
export function mountReview(root, card, signal, reload) {
  let setFinalizationAllowed;
  const { uid, revision, historical, sessionId } = card;
  const pending = !historical && card.status === 'pending';
  const session = '#' + encodeURIComponent(sessionId);
  const crumbs = el('div', '', 'crumbs');
  crumbs.append(
    link('← 任务', '/tasks' + session),
    link('审核与简报', '/tasks?view=reviews' + session),
  );
  if (card.taskId) crumbs.append(el('code', `#${card.taskId}`));
  const state = card.answer?.finalized
    ? '已定稿'
    : returned(card.answer)
      ? '已退回修改'
      : status[card.status];
  crumbs.append(el('small', historical ? '历史版本' : state, pending ? 'decision' : ''));
  if (historical) crumbs.append(link('查看最新版', reviewPath(uid)));
  if (card.kind === 'decision') {
    const scroll = el('div', '', 'review-scroll');
    scroll.tabIndex = 0;
    scroll.setAttribute('role', 'region');
    scroll.setAttribute('aria-label', '审核材料和历史意见');
    const content = el('div', '', 'review-page');
    content.append(crumbs);
    scroll.append(content);
    root.replaceChildren(scroll);
    const timeline = el('div', '', 'review-timeline');
    const versions = card.versions.filter((v) => v.revision !== revision);
    const index = card.versions.findIndex((v) => v.revision === revision);
    const number = index < 0 ? versions.length + 1 : card.versions.length - index;
    content.append(timeline);
    const composer = pending
      ? reviewEditor(card, number, signal, async (body) => {
          await request('/api/cards/' + encodeURIComponent(uid) + '/commit', body);
          if (!signal.aborted) reload();
        })
      : undefined;
    mountContent(round(timeline, card, number, true), card, signal, reload, composer);
    if (!historical && versions.length) {
      historyRounds(timeline, card, versions, signal, composer);
      const top = el('button', '↑ 回到最新一轮', 'round-link');
      top.onclick = () => {
        root.querySelector('h1').focus({ preventScroll: true });
        scroll.scrollTop = 0;
      };
      content.append(top);
    }
    if (composer) {
      root.append(composer.editor);
      setFinalizationAllowed = composer.setFinalizationAllowed;
    }
  } else {
    root.replaceChildren(crumbs, el('h1', card.title));
    mountContent(root, card, signal, reload);
    for (const v of card.versions)
      root.append(
        link(v.title, reviewPath(uid) + '&revision=' + encodeURIComponent(v.revision), 'version'),
      );
  }
  const title = root.querySelector('h1');
  title.tabIndex = -1;
  title.focus({ preventScroll: true });
  return setFinalizationAllowed;
}

function mountContent(root, card, signal, reload, composer) {
  const { uid, revision, answer, historical, images, kind, sessionId } = card;
  const pending = !historical && card.status === 'pending';
  const unread = !historical && card.status === 'unread';
  const base = `/api/cards/${encodeURIComponent(uid)}/`;
  const session = '#' + encodeURIComponent(sessionId);
  if (card.summaryMarkdown) root.append(el('p', card.summaryMarkdown, 'summary'));
  let player;
  const mainVideo = reload && primaryVideo(card);
  if (mainVideo && assetUrl(mainVideo.url)) {
    player = previewVideo(mainVideo, null, {
      mount: root,
      signal,
      onMark: composer?.videoHandler(mainVideo),
    });
  }
  if (card.links?.length) {
    const links = el('div', '', 'actions');
    for (const item of card.links) {
      const a = el('a', `${item.label} ↗`);
      a.href = item.url;
      a.rel = 'noopener noreferrer';
      a.target = '_blank';
      a.title = item.note || '';
      links.append(a);
    }
    root.append(links);
  }
  const actions = el('div', '', 'actions');
  const feedback = el('p', '', 'feedback');
  feedback.setAttribute('role', 'status');
  async function send(action) {
    if (!reload || historical || signal.aborted) return;
    actions.inert = true;
    feedback.textContent = '正在保存…';
    try {
      await request(base + action, { revision });
      if (!signal.aborted) reload();
    } catch (error) {
      actions.inert = false;
      feedback.textContent = error.message;
    }
  }
  if (images) {
    const pair = nativeImages(card);
    for (const item of pair) item.onRegion = composer?.regionHandler(item.src);
    root.append(imageCompare({ images: pair }));
  } else if (card.hasFrame) {
    const frame = el('iframe');
    // randomUUID is unavailable on HTTP LAN dashboards.
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(18)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    frame.title = card.title;
    const readOnly = historical || (kind === 'decision' && !pending);
    frame.inert = readOnly;
    frame.sandbox = readOnly
      ? 'allow-scripts'
      : 'allow-scripts allow-popups allow-popups-to-escape-sandbox';
    window.addEventListener(
      'message',
      (event) => {
        const d = event.data;
        if (
          event.source !== frame.contentWindow ||
          event.origin !== 'null' ||
          d?.uid !== uid ||
          d.nonce !== nonce
        )
          return;
        if (d.type === 'resize' && Number.isFinite(d.height))
          frame.style.height = `${Math.max(48, Math.min(16000, d.height))}px`;
        if (!pending || !d.payload || typeof d.payload !== 'object' || Array.isArray(d.payload))
          return;
        // Even legacy embedded submit buttons only prepare the host draft.
        if (d.type === 'draft' || d.type === 'commit') composer?.update(d.payload, d.note);
      },
      { signal },
    );
    frame.src =
      `/api/reviews/${encodeURIComponent(uid)}/frame?` + new URLSearchParams({ revision, nonce });
    root.append(frame);
  }
  if (card.assets?.length) {
    const list = el('ul', '', 'assets');
    list.append(
      ...card.assets.map((file) =>
        renderAsset(file, composer, { player: file === mainVideo ? player : undefined }),
      ),
    );
    if (images && card.assets.every((file) => images.some((item) => item.src === file.url))) {
      const originals = el('details', '', 'round-originals');
      originals.append(el('summary', '查看原文件'), list);
      root.append(originals);
    } else root.append(el('h2', '附件'), list);
  }
  const actionButton = (text, action) => {
    const b = el('button', text);
    b.onclick = () => send(action);
    actions.append(b);
  };
  if (pending) return;
  if (unread) actionButton('标为已读', 'read');
  else {
    if (answer) {
      const heading = el('div', '', 'round-head');
      const result = answer.finalized
        ? '已定稿'
        : returned(answer)
          ? '退回修改'
          : answer.action === 'dismiss'
            ? '不采纳并关闭'
            : '已提交';
      heading.append(
        el('strong', '审核意见'),
        el('span', result, 'round-status'),
        el('small', '我　' + stamp(answer.committedAt)),
      );
      const response = el('div', '', 'round-answer');
      response.append(heading);
      const final = finalFile(answer, card.assets);
      if (final) response.append(final);
      const preview = el('dl', '', 'draft');
      for (const [key, value] of Object.entries(answer.committedState ?? {})) {
        if (
          key === '审核意见' &&
          ((value === '退回修改' && returned(answer)) || (images && answer.finalized))
        )
          continue;
        preview.append(
          el('dt', images && key === '审核意见' ? '所选方案' : key),
          el('dd', typeof value === 'object' ? JSON.stringify(value) : String(value)),
        );
      }
      if (preview.childElementCount) response.append(preview);
      if (answer.note) response.append(renderNote(card));
      if (answer.attachments?.length) {
        const attachments = el('ul', '', 'assets');
        attachments.setAttribute('aria-label', '审核意见附件');
        attachments.append(...answer.attachments.map(renderAsset));
        response.append(attachments);
      }
      root.append(response);
    }
    if (!historical)
      actionButton(card.archived ? '恢复' : '归档', card.archived ? 'restore' : 'archive');
    if (reload) actions.append(link('返回任务', '/tasks' + session, 'primary'));
  }
  if (reload) root.append(actions, feedback);
}
