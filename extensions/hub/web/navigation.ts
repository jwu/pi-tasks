import type { Card, SessionMetadata, StepStatus, Task } from '../protocol.ts';

export function escape(text: string) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function link(params: Record<string, string | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
  return query.size ? '/?' + escape(query.toString()) : '/';
}

export function projectKey(source: SessionMetadata) {
  return source.gitRemote ? 'git:' + source.gitRemote : 'cwd:' + source.cwd;
}

export function project(source: SessionMetadata) {
  const path = source.gitRemote || source.cwd;
  return escape(path.split(/[\\/]/).filter(Boolean).at(-1) || path || 'Project');
}

export function sessionName(source: SessionMetadata) {
  return escape(source.sessionName || `Session ${source.sessionId.slice(0, 8)}`);
}

const timestamp = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZoneName: 'short',
});

export function stamp(date: string) {
  return `<time datetime="${escape(date)}">${timestamp.format(new Date(date))}</time>`;
}

const labels: Record<StepStatus, string> = {
  pending: 'Planned',
  working: 'In progress',
  need_you: 'Needs you',
  done: 'Done',
};

export function archiveButton(item: Task | Card) {
  const card = 'uid' in item;
  if (
    card &&
    (item.status === 'pending' ||
      item.status === 'unread' ||
      item.deliveryStatus === 'pending_delivery')
  )
    return '';
  const action = item.archived ? 'restore' : 'archive';
  const path = card ? 'cards/' + item.uid : 'sessions/' + encodeURIComponent(item.sessionId);
  return `<button type="button" class="quiet" data-archive="/api/${escape(path)}/${action}" data-revision="${escape(item.revision)}">${item.archived ? 'Restore' : 'Archive'} ${card ? 'message' : 'session'}</button>`;
}

export function roadmap(task: Task, controls = false) {
  const progress = task.plan
    .map(
      (step) =>
        `<li class="${step.status}"><span>${labels[step.status]}</span>${escape(step.title)}</li>`,
    )
    .join('');
  const constraints = task.constraints.map((rule) => `<li>${escape(rule)}</li>`).join('');
  return `<div class="roadmap">
    <div class="headline"><strong class="${task.status}">${labels[task.status]}</strong>${stamp(task.updatedAt)}</div>
    <h3>${escape(task.goal)}</h3>
    ${task.activity ? `<p>${escape(task.activity)}</p>` : ''}
    ${task.needYou ? `<p class="need_you"><b>Waiting for you</b> · ${escape(task.needYou)}</p>` : ''}
    ${task.background ? `<p class="background">${escape(task.background)}</p>` : ''}
    ${progress ? `<ol class="steps">${progress}</ol>` : ''}
    ${constraints ? `<h4>Agreed constraints</h4><ul>${constraints}</ul>` : ''}
    ${controls ? `<div class="links"><a href="${link({ view: 'history', session: task.sessionId })}">Session history</a>${archiveButton(task)}</div>` : ''}
  </div>`;
}

export function taskPanel(task: Task | undefined, source: SessionMetadata) {
  const session = source.sessionId;
  const step = task?.plan.find((s) => s.status === 'need_you' || s.status === 'working');
  return `<aside id="roadmap" class="rail">
    <a class="return" href="${link({ projectOf: session })}">${project(task?.gitRemote ? task : source)} inbox</a>
    ${task ? `<details class="fold" id="mobile-plan" open><summary>${escape(task.goal)}<small>${escape(step?.title || task.activity || labels[task.status])} · View plan</small></summary>${roadmap(task)}</details>` : `<h3>${sessionName(source)}</h3>`}
    <div class="links"><a href="${link({ view: 'history', session })}">Session history</a><a href="${link({ view: 'archive', session })}">Archive</a></div>
  </aside>`;
}

// Keep the iframe, draft and host feedback mounted while the roadmap changes.
export const liveScript = `
const feed = new EventSource('/api/public/events');
const digest = document.querySelector('#workspace') !== null;
let request;
function signalState(text) {
  const label = document.getElementById('live');
  if (label) label.textContent = text;
}
async function refresh() {
  if (digest && document.querySelector('#search:focus')) {
    document.querySelector('#search').addEventListener('blur', refresh, {once:true});
    return;
  }
  request?.abort();
  const current = request = new AbortController();
  const url = new URL(location.href);
  if (!digest) url.searchParams.set('panel','roadmap');
  const selector = digest ? '#workspace' : '#roadmap';
  try {
    const response = await fetch(url, { signal: current.signal });
    if (!response.ok) throw new Error();
    const next = new DOMParser().parseFromString(await response.text(), 'text/html').querySelector(selector);
    if (request !== current) return;
    const old = document.querySelector(selector);
    if (!old || !next) throw new Error();
    for (const el of old.querySelectorAll('details[id]')) {
      const replacement = next.querySelector('#' + CSS.escape(el.id));
      if (replacement) replacement.open = el.open;
    }
    const focus = old.contains(document.activeElement) && document.activeElement.getAttribute('href');
    const scroll = old.querySelector('.rail')?.scrollTop ?? old.scrollTop;
    const input = old.querySelector('#search');
    if (input) next.querySelector('#search').value = input.value;
    if (!old.isEqualNode(next)) {
      old.replaceWith(next);
      (next.querySelector('.rail') || next).scrollTop = scroll;
      if (focus) Array.from(next.querySelectorAll('a')).find(a=>a.getAttribute('href')===focus)?.focus({ preventScroll: true });
    }
    signalState('Live');
  } catch (error) { if (error.name !== 'AbortError') signalState('Refresh failed. Reload to reconnect.'); }
}
const desktop = matchMedia('(min-width: 52rem)');
function foldRail() {
  const fold = document.querySelector('.fold');
  if (fold) fold.open = desktop.matches;
}
foldRail();
desktop.addEventListener('change', foldRail);
feed.onopen = refresh;
feed.onerror = () => signalState('Reconnecting…');
feed.addEventListener('inbox.changed', refresh);
document.addEventListener('submit', e => {
  if (e.target.id !== 'filter') return;
  e.preventDefault();
  const url = new URL(location.href);
  const q = e.target.querySelector('input').value.trim();
  if (q) url.searchParams.set('q',q); else url.searchParams.delete('q');
  url.searchParams.delete('page');
  location.assign(url);
});
document.addEventListener('click', async e => {
  const button = e.target.closest('[data-archive]');
  if (!button || button.disabled) return;
  button.disabled = true;
  try {
    const res = await fetch(button.dataset.archive, {method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({revision:button.dataset.revision})});
    const result = await res.json();
    if (!res.ok) throw new Error(result.error);
    if (digest) await refresh(); else location.reload();
  } catch (error) {
    document.querySelector('#notice').textContent = error.message + ' Reload to check the latest status.';
  } finally { button.disabled = false; }
});`;
