import { randomUUID } from 'node:crypto';
import { isHttpUrl, type Card, type CardDetail, type CardLink, type Task } from '../protocol.ts';
import { digest, statuses } from './digest.ts';
import {
  archiveButton,
  escape,
  liveScript,
  project,
  stamp,
  taskPanel,
  roadmap,
} from './navigation.ts';
import { hostScript, srcdoc } from './sandbox.ts';
import { host } from './styles.ts';
import { trackFocus } from './focus.ts';

function page(title: string, content: string, script = '') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)} · Pi Tasks</title>
<style>${host}</style></head><body><header class="masthead"><a href="/">Inbox</a><a href="/tasks">Tasks ↗</a><span id="live" role="status">Connecting…</span></header>
<p id="notice" role="alert"></p>${content}<script>(${trackFocus})(document);
${liveScript}
${script}</script></body></html>`;
}

export function renderInbox(cards: Card[], tasks: Task[] = [], query = new URLSearchParams()) {
  return page('Inbox', digest(cards, tasks, query));
}

function actions(card: Card) {
  if (card.status === 'unread')
    return '<button class="ui-btn secondary" data-action="read">Mark as read</button>';
  if (card.status !== 'pending') return '';
  return `<h2>Review draft</h2>
<dl id="preview" aria-live="polite"></dl>
<details id="raw" hidden><summary>Raw JSON</summary><pre></pre></details>
<label for="note">Note for this session (optional)</label>
<textarea class="ui-control" id="note" rows="2"></textarea>
<div class="actions"><button class="ui-btn" data-action="commit">Submit decision</button>
<button class="ui-btn secondary" data-action="dismiss">Dismiss</button></div>`;
}

function decisionHistory(card: Card, detail?: CardDetail) {
  const answer = detail?.answer;
  const previous = detail?.versions.filter((entry) => entry.revision !== card.revision) ?? [];
  const links = previous.map(
    (
      v,
    ) => `<li><a href="/cards/${encodeURIComponent(card.uid)}?revision=${encodeURIComponent(v.revision)}">${escape(v.title)}</a>
    · ${v.action === 'commit' ? 'Submitted' : 'Dismissed'} ${stamp(v.committedAt)}</li>`,
  );
  return `${
    answer
      ? `<section class="receipt"><h2>${answer.action === 'commit' ? 'Submitted decision' : 'Dismissed decision'}</h2>
    ${stamp(answer.committedAt)}${answer.note ? `<p>${escape(answer.note)}</p>` : ''}
    <details><summary>Submitted values</summary><pre>${escape(JSON.stringify(answer.committedState, null, 2))}</pre></details></section>`
      : ''
  }
    ${card.publicationTask ? `<details class="source"><summary>Plan when published</summary>${roadmap(card.publicationTask)}</details>` : ''}
    ${links.length ? `<details class="source"><summary>Other decisions (${links.length})</summary><ul>${links.join('')}</ul></details>` : ''}`;
}

function cardLinksSection(links?: CardLink[]) {
  const safe = (links ?? []).filter(
    (link) => link && typeof link.label === 'string' && isHttpUrl(link.url),
  );
  if (!safe.length) return '';
  const groups = new Map<string, CardLink[]>();
  for (const link of safe) {
    const key = link.group?.trim() || '';
    const bucket = groups.get(key);
    if (bucket) bucket.push(link);
    else groups.set(key, [link]);
  }
  const hasNamedGroups = [...groups.keys()].some(Boolean);
  const rows = [...groups.entries()]
    .map(([group, items]) => {
      const chips = items
        .map(
          (item) =>
            `<a class="card-link" href="${escape(item.url)}" target="_blank" rel="noopener noreferrer">` +
            `<span class="card-link-label">${escape(item.label)}<span aria-hidden="true"> ↗</span></span>` +
            `${item.note ? `<small>${escape(item.note)}</small>` : ''}</a>`,
        )
        .join('');
      return hasNamedGroups
        ? `<div class="card-link-group">${group ? `<span class="card-link-group-name">${escape(group)}</span>` : ''}<div class="card-link-list">${chips}</div></div>`
        : `<div class="card-link-list">${chips}</div>`;
    })
    .join('');
  return `<nav class="card-links" aria-label="Links">${rows}</nav>`;
}

export function renderCard(card: Card, detail?: CardDetail, query = new URLSearchParams()) {
  const panel = taskPanel(detail?.task, card);
  if (query.get('panel') === 'roadmap') return panel;
  const nonce = randomUUID();
  const open = ['pending', 'unread'].includes(card.status);
  const resolved = !open && (card.status !== 'read' || card.archived);
  const from = query.get('from');
  const back = from?.startsWith('/?') ? escape(from) : '/';
  return page(
    card.title,
    `<div class="layout">${panel}<main class="memo">
<nav class="crumbs"><a href="${back}">${back === '/' ? 'Inbox' : 'Back to list'}</a>
<strong>${project(detail?.task ?? card)}</strong><span class="ui-badge">${card.kind === 'brief' ? 'Brief' : 'Decision'}</span>${stamp(card.updatedAt)}</nav>
${detail?.historical ? `<p class="scope">Past decision · <a href="/cards/${encodeURIComponent(card.uid)}">Open current version</a></p>` : ''}
<h1>${escape(card.title)}</h1>
${cardLinksSection(card.links)}
<iframe sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" srcdoc="${escape(srcdoc(card, nonce))}" title="${escape(card.title)}"></iframe>
${decisionHistory(card, detail)}
<details class="source"><summary>Source and static summary</summary>
<dl><dt>Project</dt><dd>${escape(card.cwd)}</dd><dt>Session</dt><dd>${escape(card.sessionName || '')} <code>${escape(card.sessionId)}</code></dd>
<dt>Card ID</dt><dd><code>${escape(card.cardId)}</code></dd></dl>
<h2>Static summary</h2><p>${escape(card.summaryMarkdown)}</p></details>
<footer><div id="controls"${resolved ? ' hidden' : ''}>${actions(card)}</div>
<p id="feedback" role="status">${open ? '' : statuses[card.status]}</p>
<div class="links"><a id="back" href="${back}"${open ? ' hidden' : ''}>Back to inbox</a>${detail?.historical ? '' : archiveButton(card)}</div></footer></main></div>`,
    hostScript(card, nonce),
  );
}
