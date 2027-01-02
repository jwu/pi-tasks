import { mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { expect, test, vi } from 'vitest';
import { registerWeb } from '../extensions/hub/bridge.ts';
import { call } from '../extensions/hub/client.ts';
import * as bootstrap from '../extensions/hub/daemon/bootstrap.ts';
import { startServer } from '../extensions/hub/daemon/server.ts';
import { hasRequiredCapabilities } from '../extensions/hub/protocol.ts';

async function fixture(t) {
  const cwd = await mkdtemp(join(tmpdir(), 'review-feedback-'));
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
  const publish = (extra) =>
    call(server.info, '/api/cards', {
      cwd,
      sessionId: 'feedback',
      cardId: 'cover',
      taskId: 1,
      title: 'Cover',
      kind: 'decision',
      html: '<p>Cover</p>',
      summaryMarkdown: 'Check cover',
      ...extra,
    });
  const request = (path, options) => fetch(server.info.localUrl + path, options);
  const get = async (path) => (await request(path)).json();
  const info = await start();
  await writeFile(join(cwd, 'cover.txt'), 'manuscript');
  const { uid } = await publish({ attachments: [{ path: 'cover.txt' }] });
  const path = `/api/reviews/${uid}`;
  const { revision } = await get(path);
  const submit = (body, headers = { origin: server.info.localUrl }) =>
    request(`/api/cards/${uid}/commit`, { method: 'POST', body, headers });
  return { info, home, start, publish, request, get, path, revision, submit };
}

function form(payload, files = [new File(['review'], 'notes.txt')]) {
  const body = new FormData();
  body.append('payload', JSON.stringify(payload));
  for (const file of files) body.append('files', file);
  return body;
}

test('review attachments survive restart and remain separate from the manuscript and results', async (t) => {
  const { info, home, start, publish, request, get, path, revision, submit } = await fixture(t);
  expect(hasRequiredCapabilities(info.capabilities.filter((v) => v !== 'review-feedback'))).toBe(
    false,
  );
  const image = await sharp({ create: { width: 14, height: 16, channels: 3, background: '#abc' } })
    .png()
    .toBuffer();
  const files = [
    new File(['<script>bad</script>'], '../../private/意见.html', { type: 'image/png' }),
    new File([image], 'shot.png', { type: 'text/html' }),
    new File([image], 'copy.png'),
  ];
  const data = { revision, note: 'feedback', committedState: { choice: 'yes' } };
  const response = await submit(form(data, files));
  expect(response.status).toBe(200);
  const { commitId } = await response.json();
  expect((await submit(form(data))).status).toBe(409);
  const current = await get(path);
  expect(current.assets.map((f) => f.name)).toEqual(['cover.txt']);
  const { attachments } = current.answer;
  expect(attachments.map((f) => f.name)).toEqual(['意见.html', 'shot.png', 'copy.png']);
  for (const file of attachments) {
    expect(file.url).toMatch(/^\/api\/assets\//);
    expect(file.download).toBe(file.url + '?download=1');
    expect(file).not.toHaveProperty('digest');
    expect(file).not.toHaveProperty('path');
  }
  expect(JSON.stringify(current)).not.toContain(home);
  expect(attachments[1]).toMatchObject({ mime: 'image/png', width: 14, height: 16 });
  const listing = await get('/api/reviews?scope=all');
  expect(listing.results[0].versions[0].assets).toEqual(current.assets);
  expect(JSON.stringify(listing)).not.toContain('shot.png');
  const dir = join(home, 'assets');
  const names = await readdir(dir);
  expect(names).toHaveLength(4); // manuscript, feedback text, image and preview
  for (const name of names) await utimes(join(dir, name), 1, 1);
  await call(info, `/api/commits/${commitId}/ack`, {});
  await publish();
  await start();
  expect((await get(path)).answer).toBeUndefined();
  expect((await submit(form(data))).status).toBe(409);
  expect((await get(`${path}?revision=${revision}`)).answer.attachments).toEqual(attachments);
  const document = await request(attachments[0].url);
  expect(document.headers.get('content-type')).toBe('application/octet-stream');
  expect(document.headers.get('content-disposition')).toMatch(/^attachment;/);
  expect(await document.text()).toBe('<script>bad</script>');
  expect(await (await request(current.assets[0].url)).text()).toBe('manuscript');
  expect((await request(attachments[1].thumbnail)).headers.get('content-type')).toBe('image/webp');
  expect(Buffer.from(await (await request(attachments[1].download)).arrayBuffer())).toEqual(image);
  expect((await request(attachments[1].url, { method: 'HEAD' })).status).toBe(200);
  const next = await get(path);
  const other = await publish({ cardId: 'other' });
  for (const url of [
    attachments[0].url.replace(revision, next.revision),
    attachments[0].url.replace(current.uid, other.uid),
    attachments[1].url.replace('feedback/', ''),
    attachments[0].url + '?thumbnail=1',
    attachments[1].url + '0',
  ]) {
    expect((await request(url)).status).toBe(404);
  }
});

test('pending feedback is delivered to its session with readable local paths after restart', async (t) => {
  const { start, publish, revision, submit } = await fixture(t);
  expect((await submit(form({ revision, revisionRequested: true, note: '修改' }))).status).toBe(
    200,
  );
  await publish();
  vi.spyOn(bootstrap, 'ensureDaemon').mockResolvedValue(await start());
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
    { sessionManager: { getEntries: () => [], getSessionId: () => 'feedback' } },
  );
  try {
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledOnce());
    const [message] = sendMessage.mock.calls[0];
    const [file] = message.details.attachments;
    expect(await readFile(file.path, 'utf8')).toBe('review');
    for (const value of [
      `"notes.txt"（6 字节）\n    ${file.path}`,
      '审核意见附件',
      '共享原件只读',
      '请勿原地修改',
      '另存副本',
      '退回修改',
    ])
      expect(message.content).toContain(value);
  } finally {
    await handlers.session_shutdown();
  }
});

test('reject invalid envelopes, forged references and cross-origin uploads before resolution', async (t) => {
  const { info, revision, submit, home } = await fixture(t);
  for (const headers of [{}, { origin: 'https://other.invalid' }])
    expect((await submit(form({ revision }), headers)).status).toBe(403);
  const duplicate = form({ revision });
  duplicate.append('payload', '{}');
  const reference = form({ revision });
  reference.append('files', '/private');
  const forged = { revision, attachments: [{ path: '/private', digest: 'a'.repeat(64) }] };
  for (const body of [
    form({}),
    duplicate,
    reference,
    form(forged),
    JSON.stringify(forged),
    form({ revision }, [new File(['first'], 'ok.txt'), new File(['RIFF0000WEBP'], 'bad.webp')]),
  ]) {
    expect((await submit(body)).status).toBe(400);
  }
  expect(
    (await submit('broken', { origin: info.localUrl, 'Content-Type': 'multipart/form-data' }))
      .status,
  ).toBe(400);
  expect(await readdir(join(home, 'commits'))).toEqual([]);
  expect(await readdir(join(home, 'assets'))).toHaveLength(1); // only the manuscript
  expect((await submit(JSON.stringify({ note: 'legacy' }), {})).status).toBe(200);
});

test('enforce file count, total bytes, JSON and request limits, accepting the exact file maximum', async (t) => {
  const { revision, submit } = await fixture(t);
  const file = new File([new Uint8Array(20 * 1024 ** 2)], 'large.bin');
  const small = new File(['x'], 'tiny');
  expect((await submit(form({ revision }, [new File([], 'empty')]))).status).toBe(400);
  for (const files of [Array(9).fill(small), [file, small], [file, file]]) {
    expect((await submit(form({ revision }, files))).status).toBe(413);
  }
  expect((await submit(form({ revision, note: 'x'.repeat(1024 ** 2) }))).status).toBe(413);
  const large = new File([file.slice(7)], 'large.bin');
  expect((await submit(form({ revision }, [large, ...Array(7).fill(small)]))).status).toBe(200);
});

test('concurrent uploads produce a single durable receipt', async (t) => {
  const { revision, submit, home } = await fixture(t);
  const responses = await Promise.all([submit(form({ revision })), submit(form({ revision }))]);
  expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await readdir(join(home, 'commits'))).toHaveLength(1);
});
