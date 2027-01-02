import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { expect, test, vi } from 'vitest';
import { registerWeb } from '../extensions/hub/bridge.ts';
import { call, events } from '../extensions/hub/client.ts';
import * as bootstrap from '../extensions/hub/daemon/bootstrap.ts';
import { startServer } from '../extensions/hub/daemon/server.ts';

async function fixture(t) {
  const cwd = await mkdtemp(join(tmpdir(), 'final-api-'));
  const home = join(cwd, 'web');
  vi.stubEnv('PI_TASKS_WEB_HOME', home);
  vi.stubEnv('PI_TASKS_WEB_HOST', '127.0.0.1');
  vi.stubEnv('PI_TASKS_WEB_PORT', '0');
  const { info, stop } = await startServer();
  t.onTestFinished(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await stop();
    await rm(cwd, { recursive: true, force: true });
  });
  const board = (version, taskScope) =>
    call(info, '/api/boards', {
      cwd,
      sessionId: 'owner',
      taskScope,
      version,
      leafId: null,
      tasks: [{ id: 1, subject: 'Cover', status: 'working' }],
    });
  await board(1);
  const get = async (path) => (await fetch(info.localUrl + path)).json();
  const publish = async (extra = {}) => {
    const { uid } = await call(info, '/api/cards', {
      cwd,
      sessionId: 'owner',
      taskId: 1,
      cardId: 'cover',
      title: 'Cover',
      kind: 'decision',
      summaryMarkdown: 'Cover',
      html: '<p>Cover</p>',
      ...extra,
    });
    const detail = (query = '') => get(`/api/reviews/${uid}${query}`);
    const { revision } = await detail();
    const submit = (data = {}, upload = false, action = 'commit') => {
      const payload = JSON.stringify({ revision, finalize: true, ...data });
      const form = new FormData();
      form.append('payload', payload);
      form.append('files', new File(['ok'], 'feedback.txt'));
      return fetch(`${info.localUrl}/api/cards/${uid}/${action}`, {
        method: 'POST',
        headers: { origin: info.localUrl },
        body: upload ? form : payload,
      });
    };
    return { uid, revision, detail, submit };
  };
  return { home, cwd, info, board, publish, get };
}

test('finalize the entire custom round and preserve it against later submissions', async (t) => {
  const { publish, get, info } = await fixture(t);
  const first = await publish();
  expect((await first.detail()).canFinalize).toBe(true);
  const committedState = { 审核意见: 'B', custom: 2 };
  expect((await first.submit({ committedState })).status).toBe(200);
  const resolved = await first.detail();
  expect(resolved).toMatchObject({
    canFinalize: false,
    answer: { finalized: true, committedState },
  });
  expect(resolved.answer).not.toHaveProperty('finalAssetIndex');
  expect((await first.submit()).status).toBe(409);
  const { content, details } = await ownerMessage(info);
  expect(content).toContain('本轮稿件整体定稿');
  expect(details.finalized).toBe(true);
  expect((await get('/api/reviews?scope=all')).reviews[0].finalized).toBe(true);
  expect(details).not.toHaveProperty('finalAsset');
  const second = await publish();
  expect((await second.detail()).canFinalize).toBe(false);
  expect((await first.detail('?revision=' + first.revision)).canFinalize).toBe(false);
  const conflict = await second.submit();
  expect(conflict.status).toBe(409);
  expect((await conflict.json()).error).toMatch(/固定|采用/);
  expect((await second.submit({ finalize: undefined, revision: undefined })).status).toBe(200);
  expect((await get('/api/reviews?scope=all')).results[0].adoptedRevision).toBe(first.revision);
});

test('only one simultaneous finalization can resolve a revision', async (t) => {
  const { publish } = await fixture(t);
  const { submit, detail } = await publish();
  const responses = await Promise.all([
    submit({ note: 'one' }, true),
    submit({ note: 'two' }, true),
  ]);
  expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
  const winner = await responses.find((r) => r.ok).json();
  expect((await detail()).answer).toMatchObject({ commitId: winner.commitId, finalized: true });
});

test('reject invalid finalization before saving feedback or resolving the card', async (t) => {
  const { publish, home, board } = await fixture(t);
  const { submit, detail } = await publish();
  for (const invalid of [
    { revision: undefined },
    { revision: null },
    { revision: '' },
    { finalize: false },
    { finalize: 1 },
    { finalize: 'true' },
    { finalize: null },
    { action: 'dismiss' },
    { revisionRequested: true },
    { committedState: { 审核意见: '退回修改' } },
    { finalized: true },
    { finalAssetIndex: 0 },
    { finalAsset: { path: '/private' } },
  ])
    expect((await submit(invalid)).status).toBe(400);
  expect((await submit({ revision: 'stale' })).status).toBe(409);
  expect((await submit({ revisionRequested: true }, true)).status).toBe(400);
  expect((await detail()).status).toBe('pending');
  const brief = await publish({ kind: 'brief', cardId: 'brief' });
  expect((await brief.detail()).canFinalize).toBe(false);
  expect((await brief.submit()).status).toBe(400);
  expect((await brief.submit({}, false, 'read')).status).toBe(400);
  const unlinked = await publish({ taskId: undefined, cardId: 'unlinked' });
  expect((await unlinked.detail()).canFinalize).toBe(false);
  expect((await unlinked.submit()).status).toBe(409);
  await board(2, 'new-scope');
  expect((await detail()).canFinalize).toBe(false);
  expect((await submit({}, true)).status).toBe(409);
  expect(await readdir(join(home, 'commits'))).toEqual([]);
  expect(await readdir(home)).not.toContain('assets');
});

test('native finalization delivers the chosen snapshot only to the authenticated owner', async (t) => {
  const { cwd, home, info, publish, get } = await fixture(t);
  const images = [];
  for (const label of ['red', 'blue']) {
    const path = label + '.png';
    await sharp({ create: { width: 2, height: 2, channels: 3, background: label } })
      .png()
      .toFile(join(cwd, path));
    images.push({ label, path });
  }
  await writeFile(join(cwd, 'extra.txt'), 'extra');
  const { submit, detail } = await publish({
    images,
    html: undefined,
    attachments: [{ path: 'extra.txt' }],
  });
  for (const choice of [undefined, 'green', '退回修改', 1])
    expect((await submit({ committedState: { 审核意见: choice } }, true)).status).toBe(400);
  const response = await submit({ committedState: { 审核意见: 'blue' }, note: 'OK' }, true);
  expect(response.status).toBe(200);
  const review = await detail();
  expect(review.answer).toMatchObject({
    finalized: true,
    finalAssetIndex: 1,
    attachments: [{ name: 'feedback.txt' }],
  });
  for (const data of [await response.json(), review, await get('/api/reviews?scope=all')]) {
    expect(JSON.stringify(data)).not.toContain(home);
    expect(JSON.stringify(data)).not.toContain('"finalAsset"');
  }
  expect((await fetch(info.localUrl + '/api/sessions/owner/events')).status).toBe(401);
  await publish();
  const other = await publish({ sessionId: 'other' });
  expect((await other.submit({ finalize: undefined, note: 'other' })).status).toBe(200);
  const abort = new AbortController();
  try {
    const stream = events(info, 'other', abort.signal);
    await stream.next();
    const event = (await stream.next()).value.data;
    expect(event.note).toBe('other');
    expect(event).not.toHaveProperty('finalAsset');
  } finally {
    abort.abort();
  }
  const { content, details } = await ownerMessage(info);
  expect(details).toMatchObject({
    commitId: review.answer.commitId,
    finalized: true,
    finalAssetIndex: 1,
    finalAsset: { name: 'blue.png' },
  });
  expect(details.finalAsset.path.startsWith(join(home, 'assets') + '/')).toBe(true);
  expect(await readFile(details.finalAsset.path)).toEqual(await readFile(join(cwd, 'blue.png')));
  for (const text of [
    '已确认并采用',
    '不会自动完成任务',
    '只读',
    'blue.png',
    details.finalAsset.path,
    'feedback.txt',
  ])
    expect(content).toContain(text);
  expect(content).not.toContain('red.png');
});

async function ownerMessage(info) {
  vi.spyOn(bootstrap, 'ensureDaemon').mockResolvedValue(info);
  const handlers = {};
  const sendMessage = vi.fn();
  registerWeb(
    {
      events: { on: () => () => {}, emit() {} },
      on: (key, fn) => (handlers[key] = fn),
      registerTool() {},
      appendEntry() {},
      sendMessage,
    },
    () => {},
  );
  handlers.session_start(
    {},
    { sessionManager: { getEntries: () => [], getSessionId: () => 'owner' } },
  );
  try {
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledOnce());
    return sendMessage.mock.calls[0][0];
  } finally {
    await handlers.session_shutdown();
  }
}
