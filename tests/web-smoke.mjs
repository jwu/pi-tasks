// End-to-end check against Pi's SDK loader. No model, real HTTP, isolated session.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { discoverAndLoadExtensions, SessionManager } from '@earendil-works/pi-coding-agent';
import { startServer } from '../extensions/hub/daemon/server.ts';

const home = mkdtempSync(join(tmpdir(), 'pi-tasks-web-check-'));
const live = process.argv.includes('--configured');
if (!live)
  Object.assign(process.env, {
    PI_TASKS_WEB: '1',
    PI_TASKS_WEB_HOME: home,
    PI_TASKS_WEB_PORT: '0',
  });
const server = live ? undefined : await startServer();
const sessionManager = SessionManager.inMemory(home);
const sessionId = sessionManager.getSessionId();
let widget;
const theme = { fg: (_, value) => value, bold: (value) => value, strikethrough: (value) => value };
const workspace = mkdtempSync(join(tmpdir(), 'pi-tasks-web-files-'));
const ctx = {
  sessionManager,
  cwd: workspace,
  hasUI: true,
  ui: {
    theme,
    notify: console.log,
    setWidget(_, factory) {
      widget = factory?.({ requestRender() {} }, theme);
    },
  },
};
const loaded = await discoverAndLoadExtensions([resolve('extensions/index.ts')], home, home);
assert.deepEqual(loaded.errors, []);
const [extension] = loaded.extensions;
const fire = async (type, data = {}) => {
  for (const handler of extension.handlers.get(type) ?? []) await handler({ type, ...data }, ctx);
};
const execute = (name, params) =>
  extension.tools.get(name).definition.execute('test', params, undefined, undefined, ctx);
const replies = [];
loaded.runtime.appendEntry = (key, value) => sessionManager.appendCustomEntry(key, value);
loaded.runtime.sendMessage = (message, options) => replies.push({ message, options });
async function until(fn) {
  for (let i = 0; i < 200; i++) {
    if (await fn()) return;
    await delay(50);
  }
  throw Error('Timeout: ' + fn);
}
try {
  assert.ok(extension.tools.has('present_ui'));
  await fire('session_start', { reason: 'startup' });
  await execute('task', { action: 'create', subject: 'Web link check' });
  await fire('tool_execution_end', { toolName: 'task' });
  const heading = () => widget?.render(120)[0] ?? '';
  await until(() => heading().includes('Web UI ↗'));
  const url = new URL(heading().match(/http:\/\/127\.0\.0\.1:\d+\/tasks#[\w-]+/)[0]);
  assert.equal(url.hash, '#' + sessionId);
  const getBoard = async () =>
    (await (await fetch(url.origin + '/api/boards')).json()).boards.find(
      (b) => b.sessionId === sessionId,
    );
  await until(async () => (await getBoard())?.tasks[0]?.subject === 'Web link check');
  assert.equal((await fetch(url)).status, 200);
  assert.equal((await fetch(url.origin + '/tasks/dashboard.js')).status, 200);
  if (!live) {
    const card = await execute('present_ui', {
      card_id: 'check',
      task_id: 1,
      title: 'Check',
      summary_markdown: 'Review',
      kind: 'decision',
      html: '<p>Choose</p>',
    });
    const reviewRow = () => widget.render(120).find((line) => line.includes('去审核'));
    await until(() => reviewRow()?.includes('?review=' + card.details.uid));
    const old = await fetch(url.origin + '/cards/' + card.details.uid);
    assert.equal(old.url, card.details.url);
    const view = await (await fetch(url.origin + '/api/reviews/' + card.details.uid)).json();
    assert.equal(view.taskId, 1);
    assert.equal(view.hasFrame, true);
    assert.equal(view.html, undefined);
    const { default: sharp } = await import('sharp');
    const file = join(workspace, 'fixture.png');
    await sharp({ create: { width: 640, height: 480, channels: 3, background: '#569' } })
      .png()
      .toFile(file);
    writeFileSync(join(workspace, 'notes.txt'), 'smoke');
    const second = await execute('present_ui', {
      task_id: 1,
      card_id: 'second',
      title: 'Images',
      summary_markdown: 'Compare',
      kind: 'decision',
      images: [
        { label: 'A', path: 'fixture.png' },
        { label: 'B', path: file },
      ],
      attachments: [{ path: 'notes.txt' }],
    });
    await until(() => reviewRow()?.includes('?task=1#' + sessionId));
    const pair = await (await fetch(url.origin + '/api/reviews/' + second.details.uid)).json();
    assert.equal(pair.images.length, 2);
    assert.equal(pair.assets.length, 3);
    assert.equal(pair.assets[1].width, 640);
    assert.equal(await (await fetch(url.origin + pair.assets[2].download)).text(), 'smoke');
    const invalid = await fetch(url.origin + '/api/cards/' + second.details.uid + '/commit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: url.origin },
      body: JSON.stringify({ action: 'commit', revision: pair.revision, committedState: {} }),
    });
    assert.equal(invalid.status, 400);
    await execute('present_ui', {
      card_id: 'second',
      action: 'close',
      title: 'Images',
      summary_markdown: 'Compare',
      kind: 'decision',
    });
    await until(() => reviewRow()?.includes('?review=' + card.details.uid));
    const reply = await fetch(url.origin + '/api/cards/' + card.details.uid + '/commit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: url.origin },
      body: JSON.stringify({ action: 'commit', committedState: { approved: true } }),
    });
    assert.equal(reply.status, 200);
    await until(() => replies.length === 1);
    assert.equal(replies[0].message.details.sessionId, sessionId);
    assert.equal(replies[0].options.triggerTurn, true);
    await until(() => !reviewRow());
    const resultRow = () => widget?.render(120).find((line) => line.includes('查看成果'));
    assert.equal(resultRow(), undefined);
    const done = async () => {
      await execute('task', { action: 'update', id: 1, status: 'done' });
      await fire('tool_execution_end', { toolName: 'task' });
    };
    await done();
    await until(() => resultRow()?.includes('?results=1#' + sessionId));
    const results = async () =>
      (await (await fetch(url.origin + '/api/reviews?scope=all')).json()).results.filter(
        (row) => row.sessionId === sessionId,
      );
    assert.deepEqual(
      (await results()).map((r) => r.uid),
      [card.details.uid],
    );
    const brief = await execute('present_ui', {
      card_id: 'delivery',
      task_id: 1,
      title: 'Files',
      kind: 'brief',
      summary_markdown: 'Delivery',
      attachments: [{ path: 'notes.txt' }],
    });
    assert.equal((await results()).length, 2);
    assert.ok((await results()).some((r) => r.uid === brief.details.uid));
    await execute('present_ui', {
      card_id: 'check',
      task_id: 1,
      title: 'New review',
      kind: 'decision',
      summary_markdown: 'Revision',
      html: '<p>Choose again</p>',
    });
    await until(() => !!reviewRow());
    assert.equal(resultRow(), undefined);
    assert.ok((await results()).some((r) => r.revision === view.revision && r.historical));
    await execute('task', { action: 'clear' });
    await execute('task', { action: 'create', subject: 'Reused id' });
    await done();
    await until(
      async () =>
        (await getBoard())?.tasks[0]?.subject === 'Reused id' && (await results()).length === 0,
    );
    await until(() => !reviewRow() && !resultRow());
    const fresh = await execute('present_ui', {
      card_id: 'delivery',
      task_id: 1,
      title: 'New files',
      kind: 'brief',
      summary_markdown: 'New list',
      attachments: [{ path: 'notes.txt' }],
    });
    assert.notEqual(fresh.details.uid, brief.details.uid);
    await until(() => !!resultRow());
    assert.deepEqual(
      (await results()).map((r) => r.uid),
      [fresh.details.uid],
    );
    const revision = await execute('present_ui', {
      card_id: 'revise',
      task_id: 1,
      title: 'Revise',
      kind: 'decision',
      summary_markdown: 'Return for changes',
      images: [
        { label: 'A', path: file },
        { label: 'B', path: file },
      ],
    });
    await until(() => !!reviewRow());
    const returned = await fetch(url.origin + '/api/cards/' + revision.details.uid + '/commit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: url.origin },
      body: JSON.stringify({ action: 'commit', committedState: { 审核意见: '退回修改' } }),
    });
    assert.equal(returned.status, 200);
    await until(() => !!resultRow());
    assert.deepEqual(
      (await results()).map((r) => r.uid),
      [fresh.details.uid],
    );
  }
  await execute('task', { action: 'clear' });
  await until(async () => !(await getBoard()));
  console.log('PASS: Tasks heading → session URL → board → clear', url.origin);
} finally {
  await fire('session_shutdown', { reason: 'quit' });
  await server?.stop();
  rmSync(home, { recursive: true, force: true });
  rmSync(workspace, { recursive: true, force: true });
}
