import type { Card } from '../protocol.ts';
import { sandbox } from './styles.ts';
import { trackFocus } from './focus.ts';

export function literal(value: unknown) {
  return JSON.stringify(value).replaceAll('<', '\\u003c');
}

export function srcdoc(card: Card, nonce: string) {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src 'none'; connect-src 'none'; form-action 'none'">
<style>${sandbox}</style>
<script>
(${trackFocus})(document);
(() => {
  const uid = ${literal(card.uid)}, nonce = ${literal(nonce)};
  const send = (type, data) => parent.postMessage({ type, uid, nonce, ...data }, '*');
  let state = JSON.parse(${literal(JSON.stringify(card.initialState ?? {}))});
  window.ui = {
    get state() { return state },
    setDraft(patch) { state = { ...state, ...patch }; send('draft', { payload: state }) },
    commit(payload = state, note) { send('commit', { payload, note }) },
    resize(height) { send('resize', { height: height ?? Math.ceil(document.body.getBoundingClientRect().height) }) }
  };
  addEventListener('DOMContentLoaded', () => {
    window.ui.resize();
    new ResizeObserver(() => window.ui.resize()).observe(document.body);
  });
})();
</script></head><body>${card.html ?? ''}
<script>${(card.script ?? '').replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
}

export function hostScript(card: Card, nonce: string) {
  return `
const frame = document.querySelector('iframe');
const uid = ${literal(card.uid)}, revision = ${literal(card.revision)}, nonce = ${literal(nonce)};
const preview = document.getElementById('preview'), feedback = document.getElementById('feedback');
const controls = document.getElementById('controls'), raw = document.getElementById('raw');
let draft = JSON.parse(${literal(JSON.stringify(card.initialState ?? {}))});
let busy = false;
function update(value) {
  draft = value;
  if (!preview) return;
  preview.replaceChildren();
  let nested = false;
  for (const [key, choice] of Object.entries(value)) {
    const label = document.createElement('dt'), answer = document.createElement('dd');
    label.textContent = key.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
    if (choice && typeof choice === 'object') {
      nested = true;
      const count = Object.keys(choice).length;
      answer.textContent = count + (count === 1 ? ' item' : ' items') + ' (see JSON)';
    } else {
      answer.textContent = choice === null || choice === '' ? 'Not set' : String(choice);
    }
    preview.append(label, answer);
  }
  raw.hidden = !nested;
  raw.querySelector('pre').textContent = nested ? JSON.stringify(value, null, 2) : '';
}
update(draft);
async function submit(action, payload, note) {
  if (busy || controls.hidden) return;
  busy = true;
  const buttons = controls.querySelectorAll('button');
  buttons.forEach(b => b.disabled = true);
  feedback.className = '';
  feedback.textContent = 'Saving…';
  try {
    const read = action === 'read';
    const response = await fetch('/api/cards/' + uid + (read ? '/read' : '/commit'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(read ? { revision } : {
        action, revision, committedState: payload, note: (typeof note === 'string' && note.trim() ? note : document.getElementById('note')?.value ?? '')
      })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    feedback.textContent = read ? 'Marked as read.' : (action === 'dismiss' ? 'Dismissed. ' : 'Submitted. ') + result.message;
    if (read) controls.replaceChildren();
    else controls.hidden = true;
    document.getElementById('back').hidden = false;
  } catch (error) {
    feedback.className = 'error';
    feedback.textContent = error.message + ' Check the card and try again.';
  } finally {
    busy = false;
    buttons.forEach(b => b.disabled = false);
  }
}
controls.addEventListener('click', e => {
  const action = e.target.dataset.action;
  if (action) submit(action, draft);
});
addEventListener('message', event => {
  const data = event.data;
  if (event.source !== frame.contentWindow || event.origin !== 'null' || data?.uid !== uid || data.nonce !== nonce) return;
  if (data.type === 'resize' && Number.isFinite(data.height)) {
    frame.style.height = Math.max(48, Math.min(16000, data.height)) + 'px';
    if (!frame.hasAttribute('data-sized')) requestAnimationFrame(() => frame.setAttribute('data-sized', ''));
    return;
  }
  if (!data.payload || typeof data.payload !== 'object' || Array.isArray(data.payload)) return;
  if (data.type === 'draft') update(data.payload);
  if (data.type === 'commit') submit('commit', data.payload, data.note);
});`;
}
