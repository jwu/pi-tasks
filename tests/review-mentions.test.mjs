import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';

// On macOS, launching the installed browser can prompt for Chrome Safe Storage
// even with a temporary profile. Only run there with an explicit test binary.
const chrome = [
  process.env.CHROME_BIN,
  ...(process.platform === 'darwin' ? [] : ['/usr/bin/google-chrome', '/usr/bin/chromium']),
].find((path) => path && existsSync(path));

// Exercise the browser's real Selection/Range APIs without a DOM shim.
function exercise(bindMentions) {
  const input = document.querySelector('[contenteditable]');
  const menu = document.querySelector('#menu');
  const controller = new AbortController();
  const a = { id: 'a', source: 'asset', index: 0, label: '图一', name: 'a.png', kind: 'image' };
  const b = { ...a, id: 'b', source: 'attachment', index: 1, label: '图二', name: 'B.png' };
  let items = [a, b];
  const editor = bindMentions(input, menu, () => items, controller.signal);
  let changes = 0;
  document.body.addEventListener('input', () => changes++);
  const key = (key) => input.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
  const type = (text) => document.execCommand('insertText', false, text);
  const check = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  editor.setText('🙂图一按照。');
  input.focus();
  getSelection().collapse(input.firstChild, 7);
  type('@');
  check(!menu.hidden && menu.children.length === 2, 'Chinese prefix');
  type('b');
  check(menu.children.length === 1 && menu.querySelector('span').textContent === 'B.png', 'search');
  input.dispatchEvent(new CompositionEvent('compositionstart'));
  check(key('Enter'), 'IME enter');
  input.dispatchEvent(new CompositionEvent('compositionend'));
  key('Enter');
  const { note, references } = editor.read();
  check(note === '🙂图一按照。图二' && references.length === 1, 'only chips count ' + note);
  const ref = references[0];
  check(
    ref.start === 7 && ref.end === 9 && ref.index === 1 && ref.source === 'attachment',
    'offsets',
  );
  check(changes === 3, 'bubbling input');
  items = [{ ...b, index: 0, label: '图一' }];
  editor.refresh();
  check(editor.read().note.endsWith('图一') && editor.read().references[0].index === 0, 'renumber');
  items = [a];
  editor.refresh();
  check(editor.read().missing && !editor.read().references.length, 'missing identity');
  input.querySelector('.mention-chip.missing').click();
  menu.querySelector('button').click();
  check(!editor.read().missing && editor.read().references[0].source === 'asset', 'repair');
  editor.setText('前后');
  getSelection().collapse(input.firstChild, 1);
  items = [a, b];
  editor.open();
  key('ArrowDown');
  key('Enter');
  check(editor.read().note === '前图二后', 'button insertion at caret');
  input.dispatchEvent(
    new InputEvent('beforeinput', { inputType: 'insertParagraph', cancelable: true }),
  );
  const clipboardData = new DataTransfer();
  clipboardData.setData('text/html', '<b>ignored</b>');
  clipboardData.setData('text/plain', '<b>\r\n图一');
  const paste = () =>
    input.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    );
  paste();
  check(
    editor.read().note === '前图二\n<b>\n图一后' && !input.querySelector('b'),
    'plain paste and newline',
  );
  let filePastes = 0;
  document.body.addEventListener('paste', (event) => {
    if (event.clipboardData.files.length && !event.defaultPrevented) filePastes++;
    event.preventDefault();
  });
  clipboardData.items.add(new File(['x'], 'x.txt'));
  paste();
  check(filePastes === 1 && editor.read().note === '前图二\n<b>\n图一后', 'mixed file paste');
  editor.setText('尾');
  getSelection().collapse(input.firstChild, 1);
  for (let i = 0; i < 2; i++) {
    input.dispatchEvent(
      new InputEvent('beforeinput', { inputType: 'insertLineBreak', cancelable: true }),
    );
  }
  type('新行');
  check(editor.read().note === '尾\n\n新行', 'end of line ' + JSON.stringify(editor.read()));
  editor.open();
  type('b');
  check(!menu.hidden && menu.children.length === 1, 'search after button');
  key('Enter');
  check(editor.read().note === '尾\n\n新行图二', 'button search selection');
  document.execCommand('delete');
  check(editor.read().note === '尾\n\n新行' && !editor.read().references.length, 'atomic deletion');
  editor.open();
  key('Escape');
  check(menu.hidden, 'escape');
  editor.setText('');
  input.focus();
  type('@');
  key('Enter');
  type('@');
  key('Enter');
  check(editor.read().references.length === 2, 'adjacent references');
  items = [b];
  editor.refresh();
  check(input.querySelectorAll('.missing').length === 2, 'both missing');
  items = [a, b];
  editor.refresh();
  check(!editor.read().missing && editor.read().note === '图一图一', 'restore by id');
  items = [b];
  editor.refresh();
  input.querySelector('.missing').click();
  key('Enter');
  check(editor.read().note === '图二图二', 'repair all occurrences');
  items = [a];
  editor.setText('原备注');
  const first = { x: 0.2, y: 0.4, width: 0.3, height: 0.2 };
  const second = { ...first, x: 0.6 };
  editor.addRegion(0, first);
  type('降低亮度');
  editor.addRegion(0, second);
  type('保留');
  editor.refresh();
  const marked = editor.read();
  check(
    marked.note === '原备注\n图一 区域1降低亮度\n图一 区域2保留',
    'region lines ' + marked.note,
  );
  check(marked.references.length === 2 && marked.references[1].region === second, 'two regions');
  const { start, end } = marked.references[0];
  check(marked.note.slice(start, end) === '图一 区域1', 'region offset');
  input.querySelector('.region-chip').remove();
  check(editor.read().references[0].region === second, 'delete a region');
  controller.abort();
  type('@');
  check(menu.hidden, 'abort');
}

test.skipIf(!chrome)(
  'edit and repair inline review references in Chromium',
  () => {
    const source = readFileSync(
      new URL('../extensions/hub/web/dashboard/mentions.js', import.meta.url),
      'utf8',
    );
    const html = `<div contenteditable="true" style="white-space:pre-wrap"></div><div id="menu"></div>
    <script type="module">${source}
    try { (${exercise})(bindMentions); document.body.textContent = 'passed'; }
    catch (error) { document.body.textContent = error.message; }</script>`;
    const profile = mkdtempSync(join(tmpdir(), 'review-mentions-'));
    try {
      const result = execFileSync(
        chrome,
        [
          '--headless',
          '--use-mock-keychain',
          '--password-store=basic',
          '--no-first-run',
          '--disable-background-networking',
          '--user-data-dir=' + profile,
          '--dump-dom',
          'data:text/html;charset=utf-8,' + encodeURIComponent(html),
        ],
        { encoding: 'utf8', timeout: 25000, stdio: ['ignore', 'pipe', 'pipe'] },
      );
      expect(result).toContain('<body>passed</body>');
    } finally {
      rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
    }
  },
  30000,
);
