import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { registerWeb } from '../extensions/hub/bridge.ts';
import { call, events } from '../extensions/hub/client.ts';
import * as bootstrap from '../extensions/hub/daemon/bootstrap.ts';
import { startServer } from '../extensions/hub/daemon/server.ts';
import { hasRequiredCapabilities } from '../extensions/hub/protocol.ts';

const note = '🎬把图一换为视频一，再看图一，保留图一';
const asset = { source: 'asset', index: 0, start: 3, end: 5 };
const attachment = { source: 'attachment', index: 0, start: 7, end: 10 };
const references = [asset, attachment, { ...asset, start: 13, end: 15 }];

async function fixture(t) {
  const cwd = await mkdtemp(join(tmpdir(), 'review-references-'));
  const home = join(cwd, 'web');
  vi.stubEnv('PI_TASKS_WEB_HOME', home);
  vi.stubEnv('PI_TASKS_WEB_HOST', '127.0.0.1');
  vi.stubEnv('PI_TASKS_WEB_PORT', '0');
  let server;
  t.onTestFinished(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await server?.stop();
    await rm(cwd, { recursive: true, force: true });
  });
  const start = async () => {
    await server?.stop();
    server = await startServer();
    return server.info;
  };
  const info = await start();
  const publish = async (name) => {
    await writeFile(join(cwd, name), name);
    return call(server.info, '/api/cards', {
      cwd,
      sessionId: 'owner',
      cardId: 'cover',
      title: 'Cover',
      kind: 'decision',
      summaryMarkdown: 'Cover',
      attachments: [{ path: name }],
    });
  };
  const { uid } = await publish('first.txt');
  const get = async (query = '') =>
    (await fetch(`${server.info.localUrl}/api/reviews/${uid}${query}`)).json();
  const { revision } = await get();
  const submit = (data, upload = false) => {
    const payload = JSON.stringify({ revision, note, ...data });
    const body = new FormData();
    body.append('payload', payload);
    body.append('files', new File(['video'], 'clip.mp4'));
    return fetch(`${server.info.localUrl}/api/cards/${uid}/commit`, {
      method: 'POST',
      headers: { origin: server.info.localUrl },
      body: upload ? body : payload,
    });
  };
  return { info, start, get, home, publish, revision, submit };
}

test('JSON references use UTF-16 ranges and permit 128 adjacent references', async (t) => {
  const { submit, get, info } = await fixture(t);
  const refs = Array.from({ length: 128 }, (_, i) => ({ ...asset, start: i, end: i + 1 }));
  expect((await submit({ note: '图'.repeat(128), references: refs })).status).toBe(200);
  expect((await get()).answer.references).toEqual(refs);
  expect(hasRequiredCapabilities(info.capabilities.filter((c) => c !== 'review-references'))).toBe(
    false,
  );
});

test('JSON requires a revision only for nonempty references', async (t) => {
  const { submit, get } = await fixture(t);
  expect((await submit({ revision: undefined, references: [asset] })).status).toBe(400);
  expect((await get()).answer).toBeUndefined();
  expect((await submit({ revision: undefined, references: [] })).status).toBe(200);
  expect((await get()).answer).not.toHaveProperty('references');
});

test('reject malformed, forged or stale mappings before ingesting files', async (t) => {
  const { submit, get, home } = await fixture(t);
  for (const invalid of [
    null,
    {},
    [null],
    [attachment, asset],
    [asset, asset],
    [asset, { ...attachment, start: 4 }],
    Array.from({ length: 129 }, (_, i) => ({ ...asset, start: i, end: i + 1 })),
    ...[
      { source: 'files' },
      { source: 'attachment', index: 1 },
      { index: 1 },
      { index: -1 },
      { index: '0' },
      { start: -1 },
      { start: 3.5 },
      { end: 3 },
      { end: 2 },
      { end: 1e20 },
      { end: 130 },
      { path: '/private' },
      { digest: 'a'.repeat(64) },
      { label: 'fake' },
    ].map((patch) => [{ ...asset, ...patch }]),
  ])
    expect((await submit({ note: 'x'.repeat(129), references: invalid }, true)).status).toBe(400);
  expect((await submit({ references: [{ ...asset, start: 1 }] })).status).toBe(400);
  expect((await submit({ referenceFiles: [{ path: '/private' }] })).status).toBe(400);
  expect((await submit({ references: [attachment] })).status).toBe(400);
  expect((await submit({ references: [asset], revision: 'stale' })).status).toBe(409);
  expect((await get()).answer).toBeUndefined();
  expect(await readdir(join(home, 'commits'))).toEqual([]);
  expect(await readdir(join(home, 'assets'))).toHaveLength(1);
  expect((await submit({ revision: undefined })).status).toBe(200);
  expect((await get()).answer).not.toHaveProperty('references');
});

test('only the original session receives deduplicated snapshot paths after republication and restart', async (t) => {
  const { submit, get, home, publish, start, revision } = await fixture(t);
  expect((await submit({ references, revisionRequested: true }, true)).status).toBe(200);
  const original = (await get()).answer;
  expect(original).toMatchObject({ note, references });
  expect(original.references).toEqual(references);
  expect(original).not.toHaveProperty('referenceFiles');
  expect(JSON.stringify(original)).not.toContain(home);
  await publish('next.txt');
  const info = await start();
  expect((await get()).answer).toBeUndefined();
  const history = `?revision=${revision}`;
  expect((await get(history)).answer).toEqual(original);
  expect((await fetch(`${info.localUrl}/api/sessions/owner/events`)).status).toBe(401);
  const other = await call(info, '/api/cards', {
    cwd: home,
    sessionId: 'other',
    cardId: 'cover',
    title: 'Other',
    kind: 'decision',
    summaryMarkdown: 'Other',
    html: '<p>Other</p>',
  });
  await call(info, `/api/cards/${other.uid}/commit`, { note: 'other' });
  const abort = new AbortController();
  try {
    const stream = events(info, 'other', abort.signal);
    expect((await stream.next()).value.event).toBe('session.summary');
    const next = (await stream.next()).value;
    expect(next.data.note).toBe('other');
    expect(next.data).not.toHaveProperty('referenceFiles');
  } finally {
    abort.abort();
  }
  vi.spyOn(bootstrap, 'ensureDaemon').mockResolvedValue(info);
  const handlers = {};
  const sendMessage = vi.fn();
  const appendEntry = vi.fn();
  registerWeb(
    {
      events: { on: () => () => {}, emit() {} },
      on: (key, fn) => (handlers[key] = fn),
      registerTool() {},
      appendEntry,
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
    const [{ content, details }] = sendMessage.mock.calls[0];
    expect(appendEntry.mock.calls[0][1]).toEqual(details);
    expect(details.references).toEqual(references);
    expect(details.referenceFiles).toMatchObject([
      { source: 'asset', index: 0, label: '图一', name: 'first.txt' },
      { source: 'attachment', index: 0, label: '视频一', name: 'clip.mp4' },
    ]);
    expect(details.note).toBe(note);
    expect(content).toContain(
      'Note\n\n🎬把【图一 #1】换为【视频一 #2】，再看【图一 #1】，保留图一\n\n',
    );
    expect(content).toContain('【图一 #1】（稿件文件 1）→ "first.txt"');
    expect(content).toContain('【视频一 #2】（审核意见附件 1）→ "clip.mp4"');
    expect(content).toContain('共享原件只读');
    for (const { path, name } of details.referenceFiles) {
      expect(path.startsWith(join(home, 'assets') + '/')).toBe(true);
      expect(await readFile(path, 'utf8')).toBe(name === 'first.txt' ? name : 'video');
      expect(content.split(path)).toHaveLength(2);
    }
    await vi.waitFor(async () => {
      const receipt = JSON.parse(
        await readFile(join(home, 'commits', `${details.commitId}.json`), 'utf8'),
      );
      expect(receipt.deliveryStatus).toBe('delivered');
      expect(receipt.references).toEqual(references);
      expect(receipt).not.toHaveProperty('referenceFiles');
    });
  } finally {
    await handlers.session_shutdown();
  }
});
