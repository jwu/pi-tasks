import { expect, test } from 'vitest';
import { trackFocus } from '../extensions/hub/web/focus.ts';
import { renderInbox } from '../extensions/hub/web/pages.ts';
import { srcdoc } from '../extensions/hub/web/sandbox.ts';

function fixture() {
  const attrs = new Map();
  const doc = new EventTarget();
  doc.documentElement = {
    setAttribute: (key, value) => attrs.set(key, value),
    removeAttribute: (key) => attrs.delete(key),
  };
  const key = (key, shiftKey = false) =>
    doc.dispatchEvent(Object.assign(new Event('keydown'), { key, shiftKey }));
  return { doc, key, quiet: () => attrs.has('data-quiet-focus') };
}

test('nested Escape and delayed focus restoration stay quiet until keyboard navigation', async () => {
  const { doc, key, quiet } = fixture();
  trackFocus(doc);
  for (const next of ['Tab', 'ArrowLeft', 'ArrowDown']) {
    key('Escape');
    doc.dispatchEvent(new Event('focusin'));
    expect(quiet()).toBe(true);
    key('Escape');
    await Promise.resolve();
    doc.dispatchEvent(new Event('focusin'));
    key('a');
    expect(quiet()).toBe(true);
    key(next);
    expect(quiet()).toBe(false);
  }
  doc.dispatchEvent(new Event('pointerdown'));
  expect(quiet()).toBe(true);
  key('Tab', true);
  expect(quiet()).toBe(false);
  doc.tagName = 'DIALOG';
  doc.dispatchEvent(new Event('cancel'));
  expect(quiet()).toBe(true);
});

test('standalone inbox and embedded reviews install the same self-contained handler', () => {
  for (const page of [renderInbox([]), srcdoc({ uid: 'a' }, 'test')]) {
    const { doc, key, quiet } = fixture();
    const code = page.split('<script>')[1].split(')(document);')[0] + ')(document);';
    new Function('document', code)(doc);
    key('Escape');
    expect(quiet()).toBe(true);
    key('Tab');
    expect(quiet()).toBe(false);
  }
});
