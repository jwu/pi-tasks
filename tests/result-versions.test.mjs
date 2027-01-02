import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { call } from '../extensions/hub/client.ts';
import { startServer } from '../extensions/hub/daemon/server.ts';
import { openStore } from '../extensions/hub/daemon/store.ts';

const base = {
  sessionId: 'fixture',
  cardId: 'work',
  taskId: 1,
  title: 'First',
  kind: 'brief',
  summaryMarkdown: 'One',
  html: '<p>First layout</p>',
};
async function fixture(t) {
  const cwd = await mkdtemp(join(tmpdir(), 'result-versions-'));
  t.onTestFinished(() => rm(cwd, { recursive: true, force: true }));
  return { cwd, home: join(cwd, 'web') };
}

test('adopt a brief, keep its layout and files across restart, then follow latest', async (t) => {
  const { cwd, home } = await fixture(t);
  vi.stubEnv('PI_TASKS_WEB_HOME', home);
  vi.stubEnv('PI_TASKS_WEB_PORT', '0');
  vi.stubEnv('PI_TASKS_WEB_HOST', '127.0.0.1');
  let server = await startServer();
  t.onTestFinished(async () => {
    vi.unstubAllEnvs();
    await server.stop();
  });
  const get = (path, opts) => fetch(server.info.localUrl + path, opts);
  const results = async () => (await (await get('/api/reviews?scope=all')).json()).results;
  const publish = (extra) => call(server.info, '/api/cards', { ...base, cwd, ...extra });
  expect(server.info.capabilities).toContain('result-versions');
  await writeFile(join(cwd, 'one.txt'), 'old bytes');
  const { uid } = await publish({ attachments: [{ path: 'one.txt' }] });
  await rm(join(cwd, 'one.txt'));
  const [first] = await results();
  const old = first.revision;
  const file = first.versions[0].assets[0];
  expect(JSON.stringify(first)).not.toContain(cwd);
  expect(file).not.toHaveProperty('digest');
  await call(server.info, `/api/cards/${uid}/read`, { revision: old });
  await publish({ title: 'Second', html: '<p>Second layout</p>' });
  const [second] = await results();
  expect(second.versions).toMatchObject([
    { revision: second.revision, historical: false, assets: [] },
    { revision: old, historical: true, assets: [file] },
  ]);
  const adopt = (data, origin = server.info.localUrl) =>
    get(`/api/results/${uid}/adopt`, {
      method: 'POST',
      headers: origin ? { origin } : {},
      body: JSON.stringify(data),
    });
  const input = {
    taskId: 1,
    revision: old,
    latestRevision: second.revision,
    adoptedRevision: null,
  };
  expect((await adopt(input, null)).status).toBe(403);
  expect((await adopt(input, 'http://other.invalid')).status).toBe(403);
  expect((await adopt({ ...input, adoptedRevision: undefined })).status).toBe(400);
  expect((await adopt({ ...input, latestRevision: old })).status).toBe(409);
  expect((await adopt({ ...input, revision: randomUUID() })).status).toBe(409);
  const stream = await get('/api/public/events', { signal: AbortSignal.timeout(3000) });
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
  await reader.read();
  expect((await adopt(input)).status).toBe(200);
  expect((await reader.read()).value).toContain('event: inbox.changed');
  await reader.cancel();
  expect((await adopt(input)).status).toBe(409);
  await publish({ title: 'Third' });
  await server.stop();
  const assets = join(home, 'assets');
  for (const name of await readdir(assets)) await utimes(join(assets, name), 1, 1);
  server = await startServer();
  const all = await results();
  expect(all).toMatchObject([
    {
      revision: old,
      title: 'First',
      historical: true,
      adoptedRevision: old,
      versions: [{ title: 'Third' }, { title: 'Second' }, { title: 'First' }],
    },
  ]);
  expect(await (await get(file.download)).text()).toBe('old bytes');
  const path = `/api/reviews/${uid}`;
  expect(await (await get(`${path}?revision=${old}`)).json()).toMatchObject({
    historical: true,
    status: 'read',
    assets: [file],
    hasFrame: true,
  });
  expect(await (await get(`${path}/frame?revision=${old}&nonce=${randomUUID()}`)).text()).toContain(
    'First layout',
  );
  const other = await publish({ cardId: 'another' });
  expect((await get(`/api/reviews/${other.uid}?revision=${old}`)).status).toBe(404);
  expect((await get(file.url.replace(uid, other.uid))).status).toBe(404);
  const latestRevision = all[0].versions[0].revision;
  const reset = await adopt({ ...input, latestRevision, revision: null, adoptedRevision: old });
  expect(await reset.json()).toMatchObject({ revision: latestRevision, adoptedRevision: null });
  await publish({ title: 'Fourth' });
  expect((await results()).find((r) => r.uid === uid).title).toBe('Fourth');
});

test('only usable versions can be adopted, even with reused IDs and late ACKs', async (t) => {
  const { cwd, home } = await fixture(t);
  let store = openStore(home);
  const publish = (extra) => store.publish({ ...base, cwd, ...extra });
  const decision = () => publish({ kind: 'decision' });
  const { uid, revision } = publish();
  const draft = decision();
  const accepted = decision();
  const receipt = store.commit(accepted, 'commit', { value: 'approved' }, 'ok');
  const dismissed = decision();
  store.commit(dismissed, 'dismiss', {}, '');
  const returned = decision();
  store.commit(returned, 'commit', { 审核意见: '退回修改' }, '');
  const closed = decision();
  const closedReceipt = store.commit(closed, 'commit', {}, '');
  publish({ action: 'close' });
  const closedBrief = publish();
  publish({ action: 'close' });
  const secondTask = publish({ taskId: 2 });
  const input = { taskId: 1, latestRevision: accepted.revision, adoptedRevision: null };
  for (const row of [draft, dismissed, returned, closed, closedBrief, secondTask])
    expect(() => store.adopt(uid, { ...input, revision: row.revision })).toThrow();
  expect(store.detail(uid, draft.revision)).toBeUndefined();
  store.adopt(uid, { ...input, revision });
  store.ack(receipt.commitId);
  store.ack(closedReceipt.commitId);
  store = openStore(home);
  expect(store.results().find((r) => r.taskId === 1)).toMatchObject({
    revision,
    versions: [{ revision: accepted.revision }, { revision }],
  });
  expect(store.results().find((r) => r.taskId === 2)).toMatchObject({
    adoptedRevision: null,
    versions: [{ revision: secondTask.revision }],
  });
  expect(store.detail(uid).versions).toEqual([]);
  for (const row of [closed, closedBrief])
    expect(store.detail(uid, row.revision).card.status).toBe('closed');
  expect(store.detail(uid, accepted.revision).answer).toMatchObject({
    committedState: { value: 'approved' },
    note: 'ok',
  });
  expect(store.detail(uid, returned.revision).answer.committedState).toEqual({
    审核意见: '退回修改',
  });
  store.saveBoard({
    sessionId: base.sessionId,
    taskScope: 'next',
    tasks: [],
    cwd,
    leafId: null,
    version: 1,
  });
  expect(store.results()).toEqual([]);
  expect(() => store.adopt(uid, { ...input, revision: null, adoptedRevision: revision })).toThrow();
  expect(publish({ taskScope: 'next' }).uid).not.toBe(uid);
  expect(store.results()).toMatchObject([
    { adoptedRevision: null, versions: [{ historical: false }] },
  ]);
});

test('legacy receipts without a publication retain their matching card before replacement', async (t) => {
  const { cwd, home } = await fixture(t);
  let store = openStore(home);
  const card = store.publish({ ...base, cwd, kind: 'decision' });
  const { commitId } = store.commit(card, 'commit', { answer: 1 }, 'old');
  const path = join(home, 'commits', commitId + '.json');
  const legacy = JSON.parse(await readFile(path, 'utf8'));
  delete legacy.publication;
  delete legacy.order;
  await writeFile(path, JSON.stringify(legacy));
  store = openStore(home);
  expect(store.results()[0].revision).toBe(card.revision);
  store.publish({ ...base, cwd });
  store.ack(commitId);
  store = openStore(home);
  expect(store.results()[0].versions.map((v) => v.kind)).toEqual(['brief', 'decision']);
  expect(store.detail(card.uid, card.revision)).toMatchObject({
    card: { html: base.html },
    answer: { note: 'old' },
  });
});
