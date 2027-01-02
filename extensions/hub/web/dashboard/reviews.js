import { previewImages } from './preview.js';
import { imageCompare } from './compare.js';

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
      status[item.status],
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
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        },
  );
  if (res.status === 409) throw Error('此审核已更新或已处理，请重新加载后再查看。');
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

export function renderAsset(asset) {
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
  const info = el('div', label && label !== name ? `${label} · ${name}` : name);
  const format = image
    ? mime.slice(6).toUpperCase()
    : name.match(/\.([a-z0-9]{1,10})$/i)?.[1].toUpperCase() || '文件';
  const dimensions = width && height ? ` · ${width} × ${height} px` : '';
  info.append(el('p', `${format} · ${fileSize(bytes)}${dimensions}`));
  row.append(info);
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

// Detail owns its listeners until the next route. Background task events must
// never tear down the iframe, reset the comparison or discard a typed note.
export function mountReview(root, card, signal, reload) {
  const { uid, revision, answer, historical, images, kind, sessionId } = card;
  const pending = !historical && card.status === 'pending';
  const unread = !historical && card.status === 'unread';
  const base = `/api/cards/${encodeURIComponent(uid)}/`;
  const session = '#' + encodeURIComponent(sessionId);
  const crumbs = el('div', '', 'crumbs');
  crumbs.append(
    link('← 任务', '/tasks' + session),
    link('审核与简报', '/tasks?view=reviews' + session),
  );
  if (card.taskId) crumbs.append(el('code', `#${card.taskId}`));
  crumbs.append(
    el('small', historical ? '历史版本' : status[card.status], pending ? 'decision' : ''),
  );
  const title = el('h1', card.title);
  title.tabIndex = -1;
  root.replaceChildren(crumbs, title, el('p', card.summaryMarkdown, 'summary'));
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
  let draft = answer?.committedState ?? card.initialState ?? {};
  const note = el('textarea');
  note.placeholder = '添加意见或说明（可选）';
  note.setAttribute('aria-label', '审核备注');
  const preview = el('dl', '', 'draft');
  const actions = el('div', '', 'actions');
  const feedback = el('p', '', 'feedback');
  feedback.setAttribute('role', 'status');
  const submitButton = el('button', '提交审核', 'primary');
  let busy = false;
  function update(value) {
    draft = value;
    preview.replaceChildren();
    if (!images && pending && !Object.keys(value).length)
      preview.append(el('dt', '未选择时'), el('dd', '提交即沿用默认方案'));
    for (const [key, v] of Object.entries(value)) {
      preview.append(
        el('dt', key),
        el(
          'dd',
          typeof v === 'object' ? JSON.stringify(v) : String(v || (v === '' ? '尚未选择' : v)),
        ),
      );
    }
    submitButton.disabled = busy || !!(images && !draft['审核意见']);
  }
  async function send(action, payload = draft, comment) {
    if (busy || signal.aborted) return;
    busy = true;
    feedback.textContent = '正在保存…';
    actions.querySelectorAll('button').forEach((b) => (b.disabled = true));
    try {
      const decision = action === 'commit' || action === 'dismiss';
      await request(
        base + (decision ? 'commit' : action),
        decision
          ? {
              action,
              revision,
              committedState: payload,
              note: typeof comment === 'string' && comment.trim() ? comment : note.value,
            }
          : { revision },
      );
      if (!signal.aborted) reload();
    } catch (error) {
      busy = false;
      actions.querySelectorAll('button').forEach((b) => (b.disabled = false));
      update(draft);
      feedback.textContent = error.message;
    }
  }
  if (images) {
    const sources = images.map(({ src, label }) => {
      const file = card.assets?.find((a) => a.url === src);
      return {
        label,
        name: file?.name,
        download: assetUrl(file?.download),
        src: /^data:image\/(jpeg|png|webp);base64,/i.test(src) ? src : assetUrl(src),
      };
    });
    root.append(
      imageCompare({
        images: sources,
        onDraft: update,
        readOnly: !pending,
        value: draft['审核意见'],
      }),
    );
  } else if (card.hasFrame) {
    const frame = el('iframe');
    const nonce = crypto.randomUUID();
    frame.title = card.title;
    frame.sandbox = 'allow-scripts allow-popups allow-popups-to-escape-sandbox';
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
        if (d.type === 'draft') update(d.payload);
        if (d.type === 'commit') send('commit', d.payload, d.note);
      },
      { signal },
    );
    frame.src =
      `/api/reviews/${encodeURIComponent(uid)}/frame?` + new URLSearchParams({ revision, nonce });
    root.append(frame);
  }
  if (card.assets?.length) {
    const list = el('ul', '', 'assets');
    list.append(...card.assets.map(renderAsset));
    root.append(el('h2', '附件'), list);
  }
  const actionButton = (text, action) => {
    const b = el('button', text);
    b.onclick = () => send(action);
    actions.append(b);
  };
  update(draft);
  if (pending) {
    root.append(preview, note);
    actionButton('不采纳并关闭', 'dismiss');
    submitButton.onclick = () => send('commit');
    actions.append(submitButton);
  } else if (unread) actionButton('标为已读', 'read');
  else {
    if (answer) {
      root.append(
        el('h2', `${status[card.status]} · ${new Date(answer.committedAt).toLocaleString()}`),
        preview,
      );
      if (answer.note) root.append(el('p', answer.note, 'summary'));
    }
    if (!historical)
      actionButton(card.archived ? '恢复' : '归档', card.archived ? 'restore' : 'archive');
    actions.append(link('返回任务', '/tasks' + session, 'primary'));
  }
  root.append(actions, feedback);
  const versions = card.versions.filter((v) => v.revision !== revision);
  if (historical || versions.length) {
    root.append(el('h2', '其他版本'));
    if (historical) root.append(link('查看最新版', reviewPath(uid), 'version'));
    for (const v of versions)
      root.append(
        link(
          `${new Date(v.committedAt).toLocaleString()} · ${v.title}`,
          reviewPath(uid) + '&revision=' + encodeURIComponent(v.revision),
          'version',
        ),
      );
  }
  title.focus({ preventScroll: true });
}
