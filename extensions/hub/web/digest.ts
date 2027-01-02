import type { Card, SessionMetadata, Task } from '../protocol.ts';
import {
  archiveButton,
  escape,
  link,
  project,
  projectKey,
  roadmap,
  sessionName,
  stamp,
} from './navigation.ts';

export const statuses = {
  pending: 'Pending',
  unread: 'Unread',
  read: 'Read',
  committed: 'Submitted',
  dismissed: 'Dismissed',
  closed: 'Closed',
};

function excerpt(markdown: string) {
  const text = markdown
    .slice(0, 2048)
    .replace(/^\s*(?:#{1,6}|>|[-+*]|\d+\.)\s+/gm, '')
    .replace(/!?\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, '$1')
    .replace(/[`*]|~~|(?<!\w)_{1,2}|_{1,2}(?!\w)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return escape(text);
}

function row(card: Card, task: Task | undefined, source: SessionMetadata, back: string) {
  const { uid, status } = card;
  const more = card.summaryMarkdown.length > 140;
  const preview = excerpt(card.summaryMarkdown);
  const href =
    '/cards/' +
    encodeURIComponent(uid) +
    (back === '/' ? '' : '?from=' + encodeURIComponent(back.replaceAll('&amp;', '&')));
  return `<article class="row">
<div class="headline"><h3><a href="${escape(href)}">${escape(card.title)}</a></h3><span class="ui-badge ${status}">${statuses[status]}</span></div>
${more ? `<details id="summary-${escape(uid)}" class="excerpt"><summary>${preview.slice(0, 110).replace(/&[^;]*$/, '')}… <span>Show more</span></summary><p>${preview}</p></details>` : `<p class="excerpt">${preview}</p>`}
<div class="byline"><strong>${project(source)}</strong><a href="${link({ session: card.sessionId, view: card.archived ? 'archive' : status === 'pending' || status === 'unread' ? 'inbox' : 'history' })}">${task ? escape(task.goal) : sessionName(card)}</a>${stamp(card.updatedAt)}</div>
<details class="origin" id="origin-${escape(uid)}"><summary>Source</summary><p>${sessionName(card)} · ${escape(card.cwd)}</p></details>
${card.deliveryStatus === 'pending_delivery' ? '<small>Waiting for delivery</small>' : archiveButton(card)}</article>`;
}

type Counts = { pending: number; unread: number };
function counts({ pending, unread }: Counts) {
  return `<span class="counts">${pending ? `<span class="pending" aria-label="${pending} pending decisions">${pending}</span>` : ''}${unread ? `<span class="unread" aria-label="${unread} unread briefs">${unread}</span>` : ''}</span>`;
}

type Bucket = Counts & { source: SessionMetadata; key: string; sessions: Set<string> };
const views = { inbox: 'Inbox', active: 'Active sessions', history: 'History', archive: 'Archive' };
type View = keyof typeof views;
const pageSize = 20;

export function digest(cards: Card[], tasks: Task[], query: URLSearchParams) {
  const requested = query.get('view') || 'inbox';
  const view = Object.hasOwn(views, requested) ? (requested as View) : 'inbox';
  const session = query.get('session') || undefined;
  const search = query.get('q')?.trim() || undefined;
  const bySession = new Map(tasks.map((t) => [t.sessionId, t]));
  const sources = new Map<string, SessionMetadata>(bySession);
  for (const c of cards) {
    const prior = sources.get(c.sessionId);
    if (!prior || (!prior.gitRemote && c.gitRemote)) sources.set(c.sessionId, c);
  }
  // A card may predate the session's first origin. Resolve return links from the same grouping as the rail.
  const owner = session || query.get('projectOf');
  const selected =
    owner && sources.has(owner)
      ? projectKey(sources.get(owner)!)
      : query.get('project') || undefined;
  const buckets = new Map<string, Bucket>();
  const all = { pending: 0, unread: 0 };
  for (const [id, source] of sources) {
    const key = projectKey(source);
    if (!buckets.has(key))
      buckets.set(key, { key, source, pending: 0, unread: 0, sessions: new Set() });
    buckets.get(key)!.sessions.add(id);
  }
  const selectedSessions = selected ? buckets.get(selected)?.sessions : undefined;
  const inScope = (s: SessionMetadata) =>
    (!session || session === s.sessionId) && (!selected || selectedSessions?.has(s.sessionId));
  const matches = (...values: (string | undefined)[]) =>
    !search || values.some((s) => s?.toLowerCase().includes(search.toLowerCase()));
  const visible: Card[] = [];
  for (const card of cards) {
    const open = card.status === 'pending' || card.status === 'unread';
    if (card.status === 'pending' || card.status === 'unread') {
      const key = projectKey(sources.get(card.sessionId)!);
      buckets.get(key)![card.status]++;
      all[card.status]++;
    }
    if (
      view === 'active' ||
      !inScope(card) ||
      (view === 'inbox' ? !open : open || !!card.archived !== (view === 'archive'))
    )
      continue;
    if (
      matches(
        card.title,
        card.summaryMarkdown,
        card.sessionName,
        card.cwd,
        bySession.get(card.sessionId)?.goal,
      )
    )
      visible.push(card);
  }
  const nav = (key: View) =>
    `<a href="${link({ view: key === 'inbox' ? undefined : key, project: selected, session })}"${view === key ? ' aria-current="page"' : ''}${key === 'history' ? ' title="Resolved messages"' : ''}>${views[key]}</a>`;
  const items = [...buckets.values()].sort(
    (a, b) =>
      b.pending - a.pending ||
      b.unread - a.unread ||
      project(a.source).localeCompare(project(b.source)),
  );
  const names = new Set<string>();
  const duplicates = new Set<string>();
  for (const { source } of items) {
    const name = project(source);
    if (names.has(name)) duplicates.add(name);
    names.add(name);
  }
  const projectLink = (bucket: Bucket) => {
    const { key, source } = bucket;
    const duplicate = duplicates.has(project(source));
    return `<a href="${link({ view, project: key })}"${selected === key ? ' aria-current="true"' : ''}><span>${project(source)}${duplicate ? `<small>${escape(source.gitRemote || source.cwd)}</small>` : ''}</span>${counts(bucket)}</a>`;
  };
  const source = session
    ? sources.get(session)
    : selected
      ? buckets.get(selected)?.source
      : undefined;
  const current = session ? bySession.get(session) : undefined;
  const heading = source ? project(source) : 'All projects';
  const rail = `<aside class="rail"><details class="fold" id="projects" open><summary>${heading} ${counts((selected && buckets.get(selected)) || all)}</summary>
  <nav class="projects" aria-label="Projects"><a href="${link({ view })}"${!selected ? ' aria-current="true"' : ''}>All projects ${counts(all)}</a>
  ${items.map(projectLink).join('')}</nav>
  <p class="key"><span class="pending">Decisions</span><span class="unread">Briefs</span></p></details></aside>`;
  const filteredTasks =
    view === 'inbox'
      ? []
      : tasks
          .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .filter((t) => inScope(t) && matches(t.goal, t.sessionName, t.activity, t.cwd));
  const results =
    view === 'active'
      ? filteredTasks.filter((t) => !t.archived && t.status !== 'done')
      : view === 'archive'
        ? filteredTasks.filter((t) => t.archived)
        : view === 'history'
          ? filteredTasks.filter((t) => !t.archived && t.status === 'done')
          : [];
  const pages = Math.max(1, Math.ceil((visible.length + results.length) / pageSize));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(query.get('page'))) || 1));
  const start = (page - 1) * pageSize;
  const url = (p: number) =>
    link({ view, project: selected, session, q: search, page: p === 1 ? undefined : String(p) });
  const taskRows = results
    .slice(start, start + pageSize)
    .map(
      (t) =>
        `<article class="row"><div class="byline"><strong>${project(t)}</strong>${sessionName(t)}</div>${roadmap(t, true)}</article>`,
    )
    .join('');
  const ordered =
    view === 'inbox'
      ? [
          ...visible.filter((c) => c.status === 'pending'),
          ...visible.filter((c) => c.status === 'unread'),
        ]
      : visible;
  const shown = ordered.slice(
    Math.max(0, start - results.length),
    Math.max(0, start + pageSize - results.length),
  );
  const render = (c: Card) =>
    row(c, bySession.get(c.sessionId), sources.get(c.sessionId)!, url(page));
  const group = (status: 'pending' | 'unread', title: string, empty: string) => {
    const total = visible.filter((c) => c.status === status).length;
    const content = shown
      .filter((c) => c.status === status)
      .map(render)
      .join('');
    if (total && !content) return '';
    return `<section><h2>${title} <span>${total}</span></h2>${content || `<p class="empty">${empty}</p>`}</section>`;
  };
  const content =
    view === 'inbox'
      ? group('pending', 'Pending Decisions', 'No decisions waiting.') +
        group('unread', 'Unread Briefs', 'No new briefs.')
      : taskRows + shown.map(render).join('') || '<p class="empty">No matching items.</p>';
  return `<div id="workspace">${rail}<main class="digest">
    <div class="headline"><h1>${views[view]}</h1>${selected ? `<span>${heading}</span>` : ''}</div>
    <nav class="tabs" aria-label="Views">${(Object.keys(views) as View[]).map(nav).join('')}</nav>
    ${session ? `<div class="scope">${source ? sessionName(source) : 'Unknown session'} <a href="${link({ view, project: selected })}">All sessions</a></div>` : ''}
    ${current && !results.includes(current) ? roadmap(current, true) : ''}
    <form id="filter" role="search"><input id="search" class="ui-control" type="search" aria-label="Search this view" placeholder="Search this view" value="${escape(search || '')}"><button class="ui-btn secondary">Search</button>${search ? `<a href="${link({ view, project: selected, session })}">Clear</a>` : ''}</form>
    ${content}
    ${pages > 1 ? `<nav class="paging" aria-label="Pages">${page > 1 ? `<a href="${url(page - 1)}">Previous</a>` : ''}<span>${page} / ${pages}</span>${page < pages ? `<a href="${url(page + 1)}">Next</a>` : ''}</nav>` : ''}
    </main></div>`;
}
