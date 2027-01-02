import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { expect, test, vi } from 'vitest';
import { registerWeb } from '../extensions/hub/bridge.ts';
import { call } from '../extensions/hub/client.ts';
import * as bootstrap from '../extensions/hub/daemon/bootstrap.ts';
import { startServer } from '../extensions/hub/daemon/server.ts';
import { hasRequiredCapabilities } from '../extensions/hub/protocol.ts';

const note = '图一调亮，图一裁掉';
const region = { x: 0.123456, y: 0, width: 0.2, height: 1 };
const ref = { start: 0, end: 2, source: 'asset', index: 0, region };
const references = [
  ref,
  { ...ref, start: 5, end: 7, region: { x: 0.8, y: 0.9, width: 0.2, height: 0.1 } },
];

async function fixture(t) {
  const cwd = await mkdtemp(join(tmpdir(), 'review-regions-'));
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
  server = await startServer();
  const { info } = server;
  const bytes = await sharp({ create: { width: 40, height: 20, channels: 3, background: 'red' } })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
  await writeFile(join(cwd, 'cover.jpg'), bytes);
  await writeFile(join(cwd, 'text.jpg'), 'not an image');
  const publish = (name) =>
    call(info, '/api/cards', {
      cwd,
      sessionId: 'owner',
      cardId: 'cover',
      title: 'Cover',
      kind: 'decision',
      summaryMarkdown: 'Cover',
      attachments: [{ path: name }, { path: 'text.jpg' }],
    });
  const { uid } = await publish('cover.jpg');
  const get = async (query = '') =>
    (await fetch(`${info.localUrl}/api/reviews/${uid}${query}`)).json();
  const { revision } = await get();
  const feedback = await sharp(bytes).png().toBuffer();
  const submit = (patch = {}, upload = false) => {
    const payload = JSON.stringify({ revision, note, references, ...patch });
    const form = new FormData();
    form.append('payload', payload);
    form.append('files', new File([feedback], 'feedback.png'));
    return fetch(`${info.localUrl}/api/cards/${uid}/commit`, {
      method: 'POST',
      headers: { origin: info.localUrl },
      body: upload ? form : payload,
    });
  };
  return { info, get, submit, publish, revision, home, bytes };
}

test('JSON accepts multiple regions up to the displayed image edges', async (t) => {
  const { submit, get, info } = await fixture(t);
  expect((await get()).assets[0]).toMatchObject({ width: 20, height: 40 });
  expect((await submit()).status).toBe(200);
  expect((await get()).answer.references).toEqual(references);
  expect(info.capabilities).toContain('review-regions');
  expect(hasRequiredCapabilities(info.capabilities.filter((c) => c !== 'review-regions'))).toBe(
    false,
  );
});

test('reject invalid regions and feedback images before storing uploads', async (t) => {
  const { submit, get, home } = await fixture(t);
  const before = await readdir(join(home, 'assets'));
  for (const patch of [
    { source: 'attachment' },
    { index: 1 },
    { path: 'cover.jpg' },
    ...[
      null,
      [],
      {},
      { x: 0, y: 0, width: 1 },
      ...[
        { x: -0.01 },
        { y: -1 },
        { x: 1 },
        { y: 1 },
        { x: '0' },
        { width: false },
        { width: 0 },
        { height: -0.1 },
        { width: 0.9 },
        { y: 0.00001 },
        { path: 'fake' },
      ].map((change) => ({ ...region, ...change })),
    ].map((region) => ({ region })),
  ])
    expect((await submit({ references: [{ ...ref, ...patch }] }, true)).status).toBe(400);
  expect((await submit({ revision: undefined })).status).toBe(400);
  expect((await submit({ revision: 'stale' })).status).toBe(409);
  expect((await get()).answer).toBeUndefined();
  expect(await readdir(join(home, 'commits'))).toEqual([]);
  expect(await readdir(join(home, 'assets'))).toEqual(before);
});

test('multipart regions remain tied to the original revision and appear inline in the owner session', async (t) => {
  const { info, submit, get, publish, revision, home, bytes } = await fixture(t);
  expect((await submit({ revisionRequested: true }, true)).status).toBe(200);
  await publish('text.jpg');
  expect((await get()).answer).toBeUndefined();
  expect((await submit()).status).toBe(409);
  const { answer } = await get(`?revision=${revision}`);
  expect(answer.references).toEqual(references);
  expect(JSON.stringify(answer)).not.toContain(home);
  expect((await fetch(`${info.localUrl}/api/sessions/owner/events`)).status).toBe(401);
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
    const [{ content, details }] = sendMessage.mock.calls[0];
    expect(details).toMatchObject({ revision, references, note });
    expect(details.referenceFiles).toHaveLength(1);
    const [{ path }] = details.referenceFiles;
    expect(await readFile(path)).toEqual(bytes);
    expect(content.split(path)).toHaveLength(2);
    expect(content).toContain(revision);
    expect(content).toMatch(
      /【图一 #1】.*12\.3456%.*0%.*20%.*100%.*调亮，【图一 #1】.*80%.*90%.*20%.*10%.*裁掉/,
    );
    await vi.waitFor(async () => {
      const receipt = JSON.parse(
        await readFile(join(home, 'commits', `${details.commitId}.json`), 'utf8'),
      );
      expect(receipt).toMatchObject({ revision, references, deliveryStatus: 'delivered' });
    });
  } finally {
    await handlers.session_shutdown();
  }
});
