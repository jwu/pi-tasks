import '@ui-sdk/web/tabs';
import { trackFocus } from '../focus.ts';
import { mountVersions, resultMatches, resultRow } from './results.js';
import {
  el as node,
  link,
  reviewPath,
  renderReview,
  renderAsset,
  request,
  mountReview,
} from './reviews.js';

trackFocus(document);
const byId = (id) => document.getElementById(id);
const labels = { working: '进行中', need_you: '待你处理', done: '已完成', pending: '未开始' };
let sessions = new Map();
let selected = '';
let filterTask = 0;
let resultTask = 0;
let resultId = '';
let fileMode = false;
let renderedResults;
let detail;
let setFinalizationAllowed;
let page;
const tabs = document.querySelector('ui-tabs');
const pending = (item) => item.status === 'pending' || item.status === 'unread';
const nameOf = (s) => s.sessionName || s.cwd?.split('/').filter(Boolean).at(-1) || '未命名会话';
const caption = (s) => `${nameOf(s)} · ${s.sessionId.slice(-8)}`;
const scope = () => (selected ? [sessions.get(selected)].filter(Boolean) : [...sessions.values()]);

function taskRow(task, session) {
  const row = node('article', '', task.status);
  const body = node('div', '');
  body.append(node('strong', task.subject));
  const detail = task.needYou || task.activeForm;
  if (detail) body.append(node('p', detail));
  for (const [agent, action] of Object.entries(task.agentActivity || {})) {
    const line = node('p', '');
    line.append(node('code', agent), ' ', action);
    body.append(line);
  }
  if (task.blockedBy?.length)
    body.append(node('p', `依赖 ${task.blockedBy.map((id) => '#' + id).join('、')}`));
  row.append(node('code', `#${task.id}`), body, node('small', labels[task.status]));
  const matches = session.reviews.filter((r) => r.taskId === task.id && r.status === 'pending');
  if (matches.length) {
    const path =
      matches.length === 1
        ? reviewPath(matches[0].uid)
        : '/tasks?task=' + task.id + '#' + encodeURIComponent(session.sessionId);
    row.append(
      link(
        matches.length === 1 ? '去审核 ↗' : '去审核 (' + matches.length + ')',
        path,
        'review-link',
      ),
    );
  } else if (task.status === 'done' && session.results?.some((r) => r.taskId === task.id)) {
    row.append(
      link(
        '查看成果 ↗',
        '/tasks?results=' + task.id + '#' + encodeURIComponent(session.sessionId),
        'review-link result-link',
      ),
    );
  }
  return row;
}

function syncResultLink() {
  const id = detail?.taskId;
  if (!id) return;
  const crumbs = byId('detail').querySelector('.crumbs');
  if (!crumbs) return;
  const existing = crumbs.querySelector('.to-results');
  const session = sessions.get(selected);
  const record = session?.results?.find((r) => r.taskId === id && r.uid === detail.uid);
  const linked = record?.versions?.some((v) => v.revision === detail.revision);
  const adopted = record?.versions?.find((v) => v.revision === record.adoptedRevision);
  const pinned = crumbs.querySelector('.pinned-result');
  if (detail.status === 'pending' && adopted) {
    const target =
      pinned ??
      link(
        '查看已采用版本',
        '/tasks?results=' + id + '&item=' + encodeURIComponent(record.uid) + '#' + selected,
        'pinned-result',
      );
    target.title = adopted.title;
    if (!pinned) crumbs.append(target);
  } else pinned?.remove();
  if (!linked) existing?.remove();
  else if (!existing)
    crumbs.append(link('查看成果', '/tasks?results=' + id + '#' + selected, 'to-results'));
}

function renderResults() {
  if (!resultTask) return;
  const session = sessions.get(selected);
  const task = session?.tasks.find((t) => t.id === resultTask);
  const records = session?.results?.filter((r) => r.taskId === resultTask) ?? [];
  const item = records.find((r) => r.uid === resultId);
  const key = JSON.stringify([
    selected,
    resultTask,
    resultId,
    task?.subject,
    task?.status,
    resultId ? item : records,
  ]);
  if (renderedResults === key) return;
  const panel = byId('detail');
  const heading = task?.subject || '任务 #' + resultTask;
  document.title = heading + ' · 成果 · Pi Tasks';
  const crumbs = node('div', '', 'crumbs');
  crumbs.append(
    link('← 返回任务', '/tasks#' + selected),
    node('code', '#' + resultTask),
    node('small', '任务成果'),
  );
  panel.replaceChildren(crumbs, node('h1', heading));
  if (!session && !version) {
    panel.append(node('p', '正在读取成果…', 'empty'));
    return;
  }
  renderedResults = key;
  if (resultId) {
    if (item) mountVersions(panel, item, task, caption(session), refresh);
    else
      panel.append(
        node('p', '此成果已不可用。', 'empty'),
        link('返回成果列表', '/tasks?results=' + resultTask + '#' + selected),
      );
    return;
  }
  if (!records.length) {
    panel.append(node('p', '暂无可查看的成果', 'empty'));
    return;
  }
  panel.append(node('p', caption(session) + ' · ' + records.length + ' 项交付记录', 'summary'));
  for (const record of records) panel.append(resultRow(record, '', ''));
}

function renderTasks() {
  const list = byId('tasks');
  const query = byId('search').value.trim().toLowerCase();
  const filter = byId('filter').value;
  list.replaceChildren();
  for (const s of scope()) {
    const rows = s.tasks.filter(
      (t) =>
        (filter === 'all' || t.status === filter) &&
        [
          t.subject,
          t.activeForm,
          t.needYou,
          '#' + t.id,
          ...Object.entries(t.agentActivity || {}).flat(),
        ]
          .join(' ')
          .toLowerCase()
          .includes(query),
    );
    // An outstanding decision takes precedence over a completed task status.
    const awaiting = new Set(s.reviews.filter((r) => r.status === 'pending').map((r) => r.taskId));
    const complete = (t) => Number(t.status === 'done' && !awaiting.has(t.id));
    rows.sort((a, b) => complete(a) - complete(b) || b.id - a.id);
    if (rows.length) list.append(node('h2', caption(s)), ...rows.map((t) => taskRow(t, s)));
  }
  if (!list.childElementCount)
    list.append(
      node(
        'p',
        query || filter !== 'all'
          ? '没有符合条件的任务'
          : '暂无任务。在启用 pi-tasks 的会话中创建任务后，这里会自动更新。',
        'empty',
      ),
    );
}

function renderLibrary() {
  const library = byId('library');
  // Preserve gallery origins and focus during live task updates.
  const viewer = document.querySelector('dialog.viewer[open]');
  if (viewer) {
    viewer.addEventListener('close', renderLibrary, { once: true });
    return;
  }
  const query = byId('file-search').value.trim().toLowerCase();
  const type = byId('file-type').value;
  byId('show-works').setAttribute('aria-pressed', String(!fileMode));
  byId('show-files').setAttribute('aria-pressed', String(fileMode));
  byId('file-search').placeholder = fileMode
    ? '搜索文件名、标签或审核标题'
    : '搜索成果名、任务或文件';
  const records = [];
  const works = [];
  for (const session of scope()) {
    const seen = new Set();
    function add(item) {
      const key = item.uid + '/' + item.revision;
      if (seen.has(key) || !item.assets?.length) return;
      seen.add(key);
      records.push({ item, session });
    }
    for (const record of session.results || []) {
      const task = session.tasks.find((t) => t.id === record.taskId);
      if (resultMatches(record, query, type, task)) works.push({ record, session, task });
      record.versions.forEach((v, i) =>
        add({
          ...v,
          uid: record.uid,
          title:
            record.versions.length > 1 ? v.title + ' · v' + (record.versions.length - i) : v.title,
        }),
      );
    }
    for (const item of session.reviews) add(item);
  }
  records.sort((a, b) => b.item.updatedAt.localeCompare(a.item.updatedAt));
  works.sort((a, b) =>
    b.record.versions[0].updatedAt.localeCompare(a.record.versions[0].updatedAt),
  );
  const active = document.activeElement;
  const focused = library.contains(active) && active.href;
  const source =
    library.contains(active) && active.closest('[data-preview-src]')?.dataset.previewSrc;
  library.replaceChildren();
  if (!fileMode) {
    for (const { record, session, task } of works) {
      const context = [selected ? '' : caption(session), '#' + record.taskId, task?.subject]
        .filter(Boolean)
        .join(' · ');
      library.append(resultRow(record, context, selected ? 'session' : 'library'));
    }
  }
  for (const { item, session } of fileMode ? records : []) {
    const files = item.assets.filter(
      (f) =>
        (type === 'all' || (type === 'images') === Boolean(f.width)) &&
        [item.title, f.label, f.name].join(' ').toLowerCase().includes(query),
    );
    if (!files.length) continue;
    const heading = node('h2', '');
    heading.append(
      link(
        item.title + ' ›',
        reviewPath(item.uid) + '&revision=' + encodeURIComponent(item.revision),
      ),
      ' · ' + caption(session),
    );
    const list = node('ul', '', 'assets');
    list.append(...files.map(renderAsset));
    library.append(heading, list);
  }
  if (!library.childElementCount)
    library.append(
      node(
        'p',
        query || type !== 'all'
          ? '没有匹配的资源'
          : fileMode
            ? '暂无文件附件。发布本地文件后，资源会在这里显示。'
            : '暂无关联任务的成果。可切换到「按文件」查看所有附件。',
        'empty',
      ),
    );
  if (source && !focused)
    [...library.querySelectorAll('[data-preview-src]')]
      .find((row) => row.dataset.previewSrc === source)
      ?.querySelector(active.matches('.asset-view') ? '.asset-view' : '.asset-thumb')
      ?.focus({ preventScroll: true });
  if (focused)
    [...library.querySelectorAll('a')]
      .find((a) => a.href === focused)
      ?.focus({ preventScroll: true });
}

function render() {
  byId('unread').textContent = [...sessions.values()]
    .flatMap((s) => s.reviews)
    .filter(pending).length;
  const current = scope();
  const tasks = current.flatMap((s) => s.tasks);
  const reviews = current.flatMap((s) => s.reviews).filter(pending);
  const done = tasks.filter((t) => t.status === 'done').length;
  const waiting = tasks.filter((t) => t.status === 'need_you').length;
  byId('title').textContent = selected
    ? current.length
      ? nameOf(current[0])
      : '当前会话'
    : '全部会话';
  byId('progress').textContent = `${done} / ${tasks.length} 已完成 · ${waiting} 待你处理`;
  byId('bar').value = done / (tasks.length || 1);
  byId('total').textContent = tasks.length;
  byId('count').textContent = reviews.length;
  const nav = byId('sessions');
  const focus = nav.contains(document.activeElement)
    ? document.activeElement.dataset.id
    : undefined;
  nav.replaceChildren();
  for (const [id, s] of [['', null], ...sessions]) {
    const button = node('button', s ? nameOf(s) : '全部会话');
    button.dataset.id = id;
    if (s) button.append(node('code', s.sessionId.slice(-8)));
    if (id === selected) button.setAttribute('aria-current', 'true');
    button.onclick = () =>
      navigate(
        (tabs.value === 'assets' && !byId('board').hidden ? libraryPath() : '/tasks') +
          (id ? '#' + id : ''),
      );
    nav.append(button);
    if (focus === id) button.focus({ preventScroll: true });
  }
  const active = nav.querySelector('[aria-current]');
  if (active && nav.scrollWidth > nav.clientWidth) {
    nav.scrollLeft = active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2;
  }
  renderTasks();
  if (tabs.value === 'assets' && !byId('board').hidden) renderLibrary();
  for (const [view, include, empty] of [
    [
      'reviews',
      (r) => pending(r) && (!filterTask || r.taskId === filterTask),
      '暂无待审事项或未读简报',
    ],
    ['history', (r) => !r.archived && !pending(r), '暂无历史记录'],
    ['archive', (r) => r.archived, '暂无归档记录'],
  ]) {
    const list = byId(view);
    const focused = list.contains(document.activeElement) && document.activeElement.href;
    list.replaceChildren();
    if (view === 'reviews' && filterTask)
      list.append(
        link(
          '任务 #' + filterTask + ' · 显示全部审核',
          '/tasks?view=reviews#' + selected,
          'version',
        ),
      );
    // Board activity can reorder sessions independently of review publication.
    const items = current
      .flatMap((s) => s.reviews.filter(include).map((item) => ({ session: s, item })))
      .sort((a, b) => b.item.updatedAt.localeCompare(a.item.updatedAt));
    let previous;
    for (const { session, item } of items) {
      if (previous !== session) list.append(node('h2', caption(session)));
      list.append(renderReview(item));
      previous = session;
    }
    if (!items.length) list.append(node('p', empty, 'empty'));
    if (focused)
      [...list.querySelectorAll('a')]
        .find((a) => a.href === focused)
        ?.focus({ preventScroll: true });
  }
}

let version = 0;
async function refresh() {
  const seq = ++version;
  try {
    const [{ boards }, { reviews, results = [] }] = await Promise.all([
      request('/api/boards'),
      request('/api/reviews?scope=all'),
    ]);
    if (seq !== version) return;
    sessions = new Map(boards.map((b) => [encodeURIComponent(b.sessionId), { ...b, reviews: [] }]));
    for (const r of reviews) {
      const id = encodeURIComponent(r.sessionId);
      if (!sessions.has(id))
        sessions.set(id, { sessionId: r.sessionId, cwd: r.cwd, tasks: [], reviews: [] });
      const session = sessions.get(id);
      session.sessionName ||= r.sessionName;
      session.reviews.push(r);
    }
    for (const result of results) {
      const s = sessions.get(encodeURIComponent(result.sessionId));
      if (s) (s.results ??= []).push(result);
    }
    render();
    renderResults();
    byId('error').hidden = true;
    if (detail) {
      syncResultLink();
      const item = reviews.find((r) => r.uid === detail.uid);
      if (item?.status === 'pending' && item.revision === detail.revision && detail.taskId) {
        const pinned = results.some(
          (r) => r.uid === item.uid && r.taskId === detail.taskId && r.adoptedRevision,
        );
        setFinalizationAllowed?.(item.taskId === detail.taskId && !pinned);
      }
      if (
        !detail.historical &&
        (!item ||
          item.revision !== detail.revision ||
          item.status !== detail.status ||
          !!item.archived !== !!detail.archived)
      ) {
        byId('changed').hidden = false;
        byId('detail')
          .querySelectorAll('button')
          .forEach((b) => (b.disabled = true));
      }
    }
  } catch {
    if (seq === version) byId('error').hidden = false;
  }
}
function navigate(path) {
  if (path !== location.pathname + location.search + location.hash)
    history.pushState(null, '', path);
  route();
}
async function route() {
  document.querySelector('dialog.viewer')?.close();
  page?.abort();
  page = new AbortController();
  const { signal } = page;
  const query = new URLSearchParams(location.search);
  const uid = query.get('review');
  selected = location.hash.slice(1);
  filterTask = Number(query.get('task')) || 0;
  resultTask =
    !uid && selected && /^[1-9]\d*$/.test(query.get('results')) ? Number(query.get('results')) : 0;
  resultId = resultTask ? query.get('item') || '' : '';
  if (query.get('view') === 'assets') fileMode = query.get('mode') === 'files';
  renderedResults = undefined;
  detail = undefined;
  setFinalizationAllowed = undefined;
  byId('changed').hidden = true;
  byId('board').hidden = !!uid || !!resultTask;
  const panel = byId('detail');
  panel.hidden = !uid && !resultTask;
  panel.replaceChildren();
  document.title = '任务工作台 · Pi Tasks';
  window.scrollTo(0, 0);
  if (resultTask) {
    render();
    renderResults();
    return;
  }
  if (!uid) {
    const view = filterTask ? 'reviews' : query.get('view');
    tabs.value = ['reviews', 'assets', 'history', 'archive'].includes(view) ? view : 'tasks';
    render();
    return;
  }
  panel.textContent = '正在加载审核…';
  try {
    const revision = query.get('revision');
    const card = await request(
      '/api/reviews/' +
        encodeURIComponent(uid) +
        (revision ? '?revision=' + encodeURIComponent(revision) : ''),
    );
    if (signal.aborted) return;
    selected = encodeURIComponent(card.sessionId);
    detail = card;
    document.title = card.title + ' · Pi Tasks';
    render();
    setFinalizationAllowed = mountReview(panel, card, signal, () => {
      route();
      refresh();
    });
    syncResultLink();
  } catch (error) {
    if (!signal.aborted)
      panel.replaceChildren(link('← 返回工作台', '/tasks'), node('p', error.message, 'empty'));
  }
}
document.addEventListener('click', (event) => {
  const a = event.target.closest('a[data-route]');
  if (!a || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)
    return;
  event.preventDefault();
  navigate(a.pathname + a.search + a.hash);
});
tabs.addEventListener('valuechange', (event) => {
  // The SDK dispatches before the element's value getter changes.
  const view = event.detail.value;
  if (byId('board').hidden || !['tasks', 'reviews', 'assets', 'history', 'archive'].includes(view))
    return;
  if (filterTask && view === 'reviews') return;
  if (view === 'assets') renderLibrary();
  filterTask = 0;
  history.replaceState(
    null,
    '',
    (view === 'assets' ? libraryPath() : '/tasks' + (view === 'tasks' ? '' : '?view=' + view)) +
      (selected ? '#' + selected : ''),
  );
  render();
});
function libraryPath() {
  return '/tasks?view=assets' + (fileMode ? '&mode=files' : '');
}
function chooseMode(files) {
  fileMode = files;
  history.replaceState(null, '', libraryPath() + (selected ? '#' + selected : ''));
  renderLibrary();
}
byId('show-works').onclick = () => chooseMode(false);
byId('show-files').onclick = () => chooseMode(true);
byId('file-type').onchange = byId('file-search').oninput = renderLibrary;
byId('filter').onchange = byId('search').oninput = renderTasks;
byId('retry').onclick = refresh;
byId('reload').onclick = () => {
  route();
  refresh();
};
window.onpopstate = route;
const stream = new EventSource('/api/public/events');
stream.onopen = () => {
  byId('live').textContent = '已连接';
  refresh();
};
stream.onerror = () => {
  byId('live').textContent = '正在重连';
};
for (const event of ['inbox.changed', 'boards.changed']) stream.addEventListener(event, refresh);
route();
refresh();
