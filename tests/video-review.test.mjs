import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { registerWeb } from '../extensions/hub/bridge.ts';
import * as bootstrap from '../extensions/hub/daemon/bootstrap.ts';
import { call } from '../extensions/hub/client.ts';
import { byteRange } from '../extensions/hub/daemon/assets.ts';
import { startServer } from '../extensions/hub/daemon/server.ts';
import { frameReader } from '../extensions/hub/web/dashboard/frames.js';
import { moveEdge } from '../extensions/hub/web/dashboard/filmstrip.js';
import { clock, timeLabel, interval, primaryVideo } from '../extensions/hub/web/dashboard/video.js';

test('show the first playable video in a mixed review without changing attachment order', () => {
  const video = { mime: 'video/mp4' },
    image = { mime: 'image/png' };
  const card = { kind: 'decision', assets: [video, image] };
  expect(primaryVideo(card)).toBe(video);
  const mixed = Object.freeze([image, image, video, { mime: 'video/webm' }]);
  expect(primaryVideo({ ...card, hasFrame: true, assets: mixed })).toBe(video);
  expect(mixed.indexOf(video)).toBe(2);
  expect(primaryVideo({ ...card, assets: [image] })).toBeUndefined();
  expect(primaryVideo({ ...card, kind: 'brief' })).toBeUndefined();
  expect(primaryVideo({ ...card, images: [{}, {}] })).toBeUndefined();
  expect(primaryVideo({ ...card, assets: [{ mime: 'video/webm' }] })).toEqual({
    mime: 'video/webm',
  });
});

test('trim handles clamp independently without crossing or mutating saved times', () => {
  const full = Object.freeze({ startMs: 0, endMs: 12000 });
  const clip = moveEdge(moveEdge(full, 'endMs', 9000, 12000), 'startMs', 3000.1, 12000);
  expect(clip).toEqual({ startMs: 3000, endMs: 9000 });
  expect(moveEdge(clip, 'startMs', 12001, 12000)).toEqual({ startMs: 8999, endMs: 9000 });
  expect(moveEdge(clip, 'endMs', 0, 12000)).toEqual({ startMs: 3000, endMs: 3001 });
  expect(moveEdge(clip, 'startMs', -100, 12000).startMs).toBe(0);
  expect(moveEdge(clip, 'endMs', 13000, 12000).endMs).toBe(12000);
});

async function setup(t) {
  const cwd = await mkdtemp(join(tmpdir(), 'pi-video-'));
  vi.stubEnv('PI_TASKS_WEB_HOME', join(cwd, 'web'));
  vi.stubEnv('PI_TASKS_WEB_HOST', '127.0.0.1');
  vi.stubEnv('PI_TASKS_WEB_PORT', '0');
  const server = await startServer();
  const { info } = server;
  t.onTestFinished(async () => {
    vi.unstubAllEnvs();
    await server.stop();
    await rm(cwd, { recursive: true, force: true });
  });
  const publish = async (...paths) => {
    const { uid } = await call(info, '/api/cards', {
      cwd,
      sessionId: 'tester',
      cardId: 'clip',
      title: 'Video',
      kind: 'decision',
      summaryMarkdown: 'Review',
      attachments: paths.map((path) => ({ path })),
    });
    const get = async (query = '') =>
      (await fetch(info.localUrl + '/api/reviews/' + uid + query)).json();
    return { ...(await get()), get };
  };
  return { cwd, publish, base: info.localUrl, info };
}

test('seek ranges, millisecond labels and reversed selections', () => {
  expect(byteRange('bytes=-4', 16)).toEqual({ start: 12, end: 15 });
  expect(byteRange('bytes=5-', 16)).toEqual({ start: 5, end: 15 });
  expect(byteRange('bytes=1-80', 16)).toEqual({ start: 1, end: 15 });
  for (const value of ['bytes=3-2', 'bytes=16-', 'bytes=-0', 'bytes=', 'bytes=0-2,5-6'])
    expect(byteRange(value, 16)).toBeUndefined();
  expect(clock(3601001)).toBe('01:00:01.001');
  expect(timeLabel(interval(61000, 3010))).toBe('00:03.010–01:01.000');
  expect(interval(90, 90)).toEqual({ startMs: 90 });
});

test('range streams and time-coded multipart feedback keep the selected revision', async (t) => {
  const { cwd, publish, base, info } = await setup(t);
  const data = Buffer.from('000000186674797069736f6d0000020069736f6d6d703431', 'hex');
  await writeFile(join(cwd, 'clip.mp4'), data);
  await writeFile(join(cwd, 'fake.mp4'), 'plain');
  const { uid, revision, assets, get } = await publish('clip.mp4', 'fake.mp4');
  expect(info.capabilities).toContain('review-video');
  expect(assets[1].mime).toBe('application/octet-stream');
  const url = base + assets[0].url;
  const head = await fetch(url, { method: 'HEAD' });
  expect(head.headers.get('accept-ranges')).toBe('bytes');
  expect(head.headers.get('content-type')).toBe('video/mp4');
  const part = await fetch(url, { headers: { range: 'bytes=1-5' } });
  expect(part.status).toBe(206);
  expect(part.headers.get('content-range')).toBe('bytes 1-5/24');
  expect(Buffer.from(await part.arrayBuffer())).toEqual(data.subarray(1, 6));
  expect((await fetch(url, { headers: { range: 'bytes=30-' } })).status).toBe(416);
  const ref = { start: 0, end: 3, source: 'asset', index: 0, time: { startMs: 123 } };
  const region = { x: 0, y: 0.3, width: 0.4, height: 0.7 };
  const submit = (references) => {
    const body = new FormData();
    body.append(
      'payload',
      JSON.stringify({ revision, note: '视频一调整，视频一保留', references }),
    );
    body.append('files', new File(['abc'], 'review.txt'));
    return fetch(base + '/api/cards/' + uid + '/commit', {
      method: 'POST',
      headers: { origin: base },
      body,
    });
  };
  for (const patch of [
    { index: 1 },
    { source: 'attachment' },
    { region, time: undefined },
    { region, time: { startMs: 1, endMs: 2 } },
    { region: { ...region, width: 2 } },
    ...[
      null,
      {},
      { startMs: 1.5 },
      { startMs: -1 },
      { startMs: 0, endMs: 0 },
      { startMs: 20, endMs: 10 },
      { startMs: 1, src: 'bogus' },
    ].map((time) => ({ time })),
  ])
    expect((await submit([{ ...ref, ...patch }])).status).toBe(400);
  const refs = [
    { ...ref, region },
    { ...ref, start: 6, end: 9, time: { startMs: 200, endMs: 300 } },
  ];
  expect((await submit(refs)).status).toBe(200);
  await publish('fake.mp4');
  const old = await get('?revision=' + revision);
  expect(old.answer.references).toEqual(refs);
  expect(old.assets[0].url).toBe(assets[0].url);
  const original = await fetch(base + old.assets[0].download);
  expect(original.headers.get('content-disposition')).toMatch(/^attachment/);
  expect(Buffer.from(await original.arrayBuffer())).toEqual(data);
  expect(JSON.stringify(old.answer)).not.toContain(cwd);
  const mock = vi.spyOn(bootstrap, 'ensureDaemon').mockResolvedValue(info);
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
    { sessionManager: { getEntries: () => [], getSessionId: () => 'tester' } },
  );
  try {
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledOnce());
    const [{ content, details }] = sendMessage.mock.calls[0];
    expect(details).toMatchObject({ revision, references: refs });
    expect(details.referenceFiles).toHaveLength(1);
    expect(await readFile(details.referenceFiles[0].path)).toEqual(data);
    expect(content).toContain(revision);
    expect(content).toMatch(/时间点 123 ms.*视频画面.*30%.*调整.*片段 200–300 ms.*保留/);
  } finally {
    await handlers.session_shutdown();
    mock.mockRestore();
  }
});

function available(cmd) {
  try {
    execFileSync(cmd, ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}
const tools = available('ffmpeg') && available('ffprobe');
test.skipIf(!tools).for(['mp4', 'webm'])(
  'step by presentation timestamps in a real %s',
  async (ext, t) => {
    const { cwd, publish, base } = await setup(t);
    const path = join(cwd, 'movie.' + ext);
    execFileSync('ffmpeg', [
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=96x64:rate=24:duration=1.5',
      '-vf',
      "select='not(eq(n,12))'",
      '-fps_mode',
      'vfr',
      '-c:v',
      ext === 'mp4' ? 'mpeg4' : 'libvpx',
      '-an',
      path,
    ]);
    const samples = JSON.parse(
      execFileSync(
        'ffprobe',
        [
          '-loglevel',
          'error',
          '-select_streams',
          'v:0',
          '-show_entries',
          'frame=best_effort_timestamp_time',
          '-of',
          'json',
          path,
        ],
        { encoding: 'utf8' },
      ),
    ).frames.map((f) => Number(f.best_effort_timestamp_time));
    const { assets } = await publish('movie.' + ext);
    expect(assets[0].mime).toBe('video/' + ext);
    const src = base + assets[0].url;
    const reader = frameReader(src);
    try {
      for (const i of [1, 10, 11, 12, 24]) {
        for (const dir of [-1, 1])
          expect(await reader.step(samples[i] + 0.001, dir, 1.5)).toBeCloseTo(samples[i + dir], 5);
      }
    } finally {
      reader.dispose();
    }
    expect(Buffer.from(await (await fetch(src)).arrayBuffer())).toEqual(await readFile(path));
  },
);
