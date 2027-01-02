import { mkdtemp, readdir, rename, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { openStore, payload } from '../extensions/hub/daemon/store.ts';
import { Conflict } from '../extensions/hub/daemon/task.ts';

const base = {
  sessionId: 'fixture',
  cardId: 'work',
  taskId: 1,
  title: 'Review',
  kind: 'decision',
  summaryMarkdown: 'Draft',
  html: '<p>Layout</p>',
};
async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), 'final-store-'));
  t.onTestFinished(() => rm(home, { recursive: true, force: true }));
  return home;
}
function finalize(store, card, state = {}, action = 'commit', returned = false) {
  return store.commit(card, action, state, '', returned, undefined, undefined, true);
}
function adopt(store, revision) {
  const [{ uid, taskId, adoptedRevision, versions }] = store.results();
  return store.adopt(uid, {
    taskId,
    revision,
    adoptedRevision,
    latestRevision: versions[0].revision,
  });
}

test('one receipt adopts the selected publication file even if the card projection fails', async (t) => {
  const home = await fixture(t);
  let store = openStore(home);
  const images = [
    { label: 'B', src: 'asset:2' },
    { label: 'A', src: 'asset:0' },
  ];
  const assets = ['A', 'extra', 'B'].map((label) => ({
    label,
    name: label + '.png',
    mime: 'image/png',
    bytes: 2,
    digest: label,
  }));
  const card = store.publish({ ...base, cwd: home, html: undefined, images }, assets);
  const receipt = finalize(store, card, { 审核意见: 'A' });
  // Simulate stopping after the receipt rename but before projecting the resolved card.
  await writeFile(join(home, 'cards', card.uid + '.json'), JSON.stringify(card));
  const expected = { finalized: true, finalAssetIndex: 0 };
  expect(payload(receipt)).toMatchObject(expected);
  expect(await readdir(join(home, 'adoptions'))).toEqual([]);
  expect(await readdir(join(home, 'commits'))).toHaveLength(1);
  store = openStore(home);
  expect(store.detail(card.uid).answer).toMatchObject(expected);
  expect(store.results()).toMatchObject([{ adoptedRevision: card.revision, versions: [expected] }]);
  expect(() => finalize(store, card, { 审核意见: 'B' })).toThrow(Conflict);
});

test('manual changes take precedence over older finals across restarts and late ACKs', async (t) => {
  const home = await fixture(t);
  let store = openStore(home);
  const publish = () => store.publish({ ...base, cwd: home });
  const first = publish();
  const receipt = finalize(store, first, { 审核意见: 'A' });
  expect(receipt).not.toHaveProperty('finalAssetIndex');
  const second = publish();
  expect(store.canFinalize(second)).toBe(false);
  expect(() => finalize(store, second)).toThrow(Conflict);
  store.commit(second, 'commit', {}, '');
  expect(store.results()[0].revision).toBe(first.revision);
  adopt(store, second.revision);
  store.ack(receipt.commitId);
  store = openStore(home);
  expect(store.results()[0].adoptedRevision).toBe(second.revision);
  adopt(store, null);
  store = openStore(home);
  const third = publish();
  expect(store.canFinalize(third)).toBe(true);
  adopt(store, first.revision);
  expect(() => finalize(store, third)).toThrow(Conflict);
  adopt(store, null);
  const next = finalize(store, third);
  store = openStore(home);
  expect(store.results()[0].adoptedRevision).toBe(third.revision);
  expect(store.detail(first.uid, first.revision).answer.finalized).toBe(true);
  adopt(store, null);
  store.ack(next.commitId);
  expect(openStore(home).results()[0].adoptedRevision).toBeNull();
});

test('finalization rejects invalid actions, stale cards, scope changes and invalid image choices', async (t) => {
  const home = await fixture(t);
  const store = openStore(home);
  const publish = (extra) => store.publish({ ...base, cwd: home, ...extra });
  for (const card of [publish({ taskId: undefined }), publish({ kind: 'brief' })]) {
    expect(() => finalize(store, card)).toThrow(Conflict);
  }
  const old = publish();
  const card = publish();
  expect(() => finalize(store, old)).toThrow(Conflict);
  expect(() => finalize(store, card, {}, 'dismiss')).toThrow(Conflict);
  expect(() => finalize(store, card, {}, 'commit', true)).toThrow(Conflict);
  expect(() => finalize(store, card, { 审核意见: '退回修改' })).toThrow(Conflict);
  const pair = publish({
    html: undefined,
    images: [
      { label: 'A', src: 'asset:0' },
      { label: 'B', src: 'asset:1' },
    ],
  });
  for (const choice of [undefined, 'C', 'A'])
    expect(() => finalize(store, pair, { 审核意见: choice })).toThrow(Conflict);
  const pending = publish();
  store.saveBoard({
    sessionId: base.sessionId,
    cwd: home,
    version: 1,
    leafId: null,
    tasks: [],
    taskScope: 'next',
  });
  expect(store.canFinalize(pending)).toBe(false);
  expect(() => finalize(store, pending)).toThrow(Conflict);
  expect(store.pending.size).toBe(0);
  const fresh = publish({ taskScope: 'next' });
  finalize(store, fresh);
  expect(store.results()).toMatchObject([{ uid: fresh.uid, adoptedRevision: fresh.revision }]);
});

test('a failed receipt leaves no adoption or order collision after restarting', async (t) => {
  const home = await fixture(t);
  let store = openStore(home);
  const first = store.publish({ ...base, cwd: home });
  store.commit(first, 'commit', {}, '');
  const next = store.publish({ ...base, cwd: home });
  const dir = join(home, 'commits');
  await rename(dir, dir + '-offline');
  expect(() => finalize(store, next)).toThrow(/ENOENT/);
  await rename(dir + '-offline', dir);
  expect(store.results()[0].adoptedRevision).toBeNull();
  expect(store.canFinalize(next)).toBe(true);
  adopt(store, first.revision);
  adopt(store, null);
  store = openStore(home);
  finalize(store, next);
  expect(store.results()[0].adoptedRevision).toBe(next.revision);
});

test('reusing a card across tasks and clearing the board isolates adopted revisions', async (t) => {
  const home = await fixture(t);
  const store = openStore(home);
  const publish = (extra) => store.publish({ ...base, cwd: home, ...extra });
  const first = publish();
  const receipt = finalize(store, first);
  const second = publish({ taskId: 2 });
  expect(second.uid).toBe(first.uid);
  finalize(store, second);
  expect(store.canFinalize(publish())).toBe(false);
  store.saveBoard({
    sessionId: base.sessionId,
    cwd: home,
    version: 1,
    leafId: null,
    tasks: [],
    taskScope: 'new',
  });
  const fresh = publish({ taskScope: 'new' });
  expect(store.canFinalize(fresh)).toBe(true);
  finalize(store, fresh);
  store.ack(receipt.commitId);
  expect(openStore(home).results()).toMatchObject([
    { adoptedRevision: fresh.revision, versions: [{ revision: fresh.revision }] },
  ]);
});
