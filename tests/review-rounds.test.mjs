import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { expect, test, vi } from 'vitest';
import { registerWeb } from '../extensions/hub/bridge.ts';
import { call } from '../extensions/hub/client.ts';
import { hasRequiredCapabilities } from '../extensions/hub/protocol.ts';
import * as bootstrap from '../extensions/hub/daemon/bootstrap.ts';
import { startServer } from '../extensions/hub/daemon/server.ts';
import { openStore } from '../extensions/hub/daemon/store.ts';

const base = {
  sessionId: 'rounds',
  cardId: 'cover',
  taskId: 1,
  title: 'Cover',
  kind: 'decision',
  summaryMarkdown: 'Review cover',
  html: '<p>Cover</p>',
};
const returned = { 审核意见: '退回修改' };

async function fixture(t) {
  const cwd = await mkdtemp(join(tmpdir(), 'review-rounds-'));
  const home = join(cwd, 'web');
  vi.stubEnv('PI_TASKS_WEB_HOME', home);
  vi.stubEnv('PI_TASKS_WEB_HOST', '127.0.0.1');
  vi.stubEnv('PI_TASKS_WEB_PORT', '0');
  let server;
  t.onTestFinished(async () => {
    vi.unstubAllEnvs();
    await server?.stop();
    await rm(cwd, { recursive: true, force: true });
  });
  const start = async () => {
    await server?.stop();
    server = await startServer();
    return server.info;
  };
  const get = async (path) => (await fetch(server.info.localUrl + path)).json();
  const publish = (extra) => call(server.info, '/api/cards', { ...base, cwd, ...extra });
  return { cwd, home, start, get, publish };
}

test('return a comparison without picking an image or writing a note, then review the next round', async (t) => {
  const { cwd, home, start, get, publish } = await fixture(t);
  const info = await start();
  await sharp({ create: { width: 10, height: 10, channels: 3, background: '#abc' } })
    .png()
    .toFile(join(cwd, 'image.png'));
  const { uid } = await publish({
    html: undefined,
    images: ['A', 'B'].map((label) => ({ label, path: 'image.png' })),
  });
  const path = `/api/reviews/${uid}`;
  const { revision } = await get(path);
  const publishedAt = JSON.parse(
    await readFile(join(home, 'cards', uid + '.json'), 'utf8'),
  ).updatedAt;
  const submit = (info, state) =>
    fetch(info.localUrl + `/api/cards/${uid}/commit`, {
      method: 'POST',
      body: JSON.stringify({ revision, action: 'commit', committedState: state }),
    });
  expect((await get(path)).publishedAt).toBe(publishedAt);
  expect(hasRequiredCapabilities(info.capabilities)).toBe(true);
  expect(
    hasRequiredCapabilities(info.capabilities.filter((value) => value !== 'review-rounds')),
  ).toBe(false);
  expect((await submit(info, {})).status).toBe(400);
  expect((await submit(info, { 审核意见: ['退回修改'] })).status).toBe(400);
  expect((await submit(info, returned)).status).toBe(200);
  expect((await submit(info, returned)).status).toBe(409);
  const restarted = await start();
  expect(await get('/api/reviews?scope=all')).toMatchObject({
    reviews: [{ status: 'committed', revisionRequested: true }],
    results: [],
  });
  const round = { revision, publishedAt, action: 'commit', revisionRequested: true };
  expect(await get(path)).toMatchObject({
    publishedAt,
    versions: [round],
    answer: { committedState: returned, note: '' },
  });
  expect((await publish({ title: 'Next' })).uid).toBe(uid);
  expect((await submit(restarted, returned)).status).toBe(409);
  expect(await get(path)).toMatchObject({ status: 'pending', versions: [round] });
  expect((await get('/api/reviews')).reviews[0]).not.toHaveProperty('revisionRequested');
  expect(await get(`${path}?revision=${revision}`)).toMatchObject({
    historical: true,
    publishedAt,
  });
});

test('a pending return wakes its session with the note and instructions to reuse both IDs', async (t) => {
  const { start, publish, get } = await fixture(t);
  const info = await start();
  const { uid } = await publish();
  const { revision } = await get(`/api/reviews/${uid}`);
  await call(info, `/api/cards/${uid}/commit`, {
    revision,
    revisionRequested: true,
    committedState: { 审核意见: '把标题改蓝色' },
    note: '改标题',
  });
  expect((await get('/api/reviews?scope=all')).results).toEqual([]);
  await publish({ taskId: 2 });
  const reopened = await start();
  const old = await get(`/api/reviews/${uid}?revision=${revision}`);
  expect(old.answer).toMatchObject({
    taskId: 1,
    revisionRequested: true,
    committedState: { 审核意见: '把标题改蓝色' },
    note: '改标题',
  });
  vi.spyOn(bootstrap, 'ensureDaemon').mockResolvedValue(reopened);
  const handlers = {};
  const sendMessage = vi.fn();
  registerWeb(
    {
      events: { on: () => () => {}, emit() {} },
      on: (name, fn) => (handlers[name] = fn),
      registerTool() {},
      appendEntry() {},
      sendMessage,
    },
    () => {},
  );
  handlers.session_start(
    {},
    { sessionManager: { getEntries: () => [], getSessionId: () => base.sessionId } },
  );
  try {
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledOnce());
    const [message, options] = sendMessage.mock.calls[0];
    expect(options.triggerTurn).toBe(true);
    expect(message.details.sessionId).toBe(base.sessionId);
    for (const text of [
      '改标题',
      '把标题改蓝色',
      '退回修改',
      'cover',
      'task_id=1',
      'card_id',
      'present_ui',
    ])
      expect(message.content).toContain(text);
  } finally {
    await handlers.session_shutdown();
  }
});

test('retain publication time after reading, isolate tasks and scopes, omit unknown legacy times', async (t) => {
  const { home, cwd, start, get } = await fixture(t);
  const store = openStore(home);
  const publish = (extra) => store.publish({ ...base, cwd, ...extra });
  const first = publish({ kind: 'brief' });
  const read = store.markRead(first);
  store.commit(read, 'commit', returned, '');
  const other = publish({ taskId: 2 });
  const dismissed = store.commit(other, 'dismiss', returned, '');
  const oldFile = join(home, 'commits', dismissed.commitId + '.json');
  delete dismissed.publication.publishedAt;
  dismissed.publication.updatedAt = '2020-01-01T00:00:00.000Z';
  await writeFile(oldFile, JSON.stringify(dismissed));
  const next = publish({ taskScope: 'next' });
  store.commit(next, 'commit', {}, '');
  const legacy = publish();
  const { commitId } = store.commit(legacy, 'commit', {}, '');
  const file = join(home, 'commits', commitId + '.json');
  const receipt = JSON.parse(await readFile(file, 'utf8'));
  delete receipt.publication;
  await writeFile(file, JSON.stringify(receipt));
  await start();
  const path = `/api/reviews/${first.uid}`;
  const detail = await get(path);
  expect(detail).not.toHaveProperty('publishedAt');
  expect(detail.versions[0]).not.toHaveProperty('publishedAt');
  expect(detail.versions).toMatchObject([
    { revision: legacy.revision },
    { revision: first.revision, publishedAt: first.updatedAt },
  ]);
  const old = await get(`${path}?revision=${other.revision}`);
  expect(old.publishedAt).toBe(dismissed.publication.updatedAt);
  expect(old.versions).toMatchObject([
    { revision: other.revision, publishedAt: old.publishedAt, action: 'dismiss' },
  ]);
  expect(old.versions[0]).not.toHaveProperty('revisionRequested');
  expect((await get(`/api/reviews/${next.uid}`)).versions).toMatchObject([
    { revision: next.revision },
  ]);
});
