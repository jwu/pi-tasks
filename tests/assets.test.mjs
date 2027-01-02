import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, symlink, writeFile, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, vi } from 'vitest';
import sharp from 'sharp';
import { call } from '../extensions/hub/client.ts';
import { startServer } from '../extensions/hub/daemon/server.ts';

// Exercise persistence through the public review and original-file routes.
test('file assets survive revisions, deduplicate and keep private paths off the wire', async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), 'tasks-media-'));
  const home = join(cwd, 'web');
  vi.stubEnv('PI_TASKS_WEB_HOME', home);
  vi.stubEnv('PI_TASKS_WEB_PORT', '0');
  vi.stubEnv('PI_TASKS_WEB_HOST', '127.0.0.1');
  let server = await startServer();
  t.onTestFinished(async () => {
    vi.unstubAllEnvs();
    await server.stop();
    await rm(cwd, { recursive: true, force: true });
  });
  const src = join(cwd, '云雾.png');
  const bytes = await sharp(randomBytes(1024 * 768 * 3), {
    raw: { width: 1024, height: 768, channels: 3 },
  })
    .png()
    .toBuffer();
  assert.ok(bytes.length > 1024 * 1024);
  await writeFile(src, bytes);
  await writeFile(join(cwd, 'notes.html'), '<h1>notes</h1>');
  await symlink(src, join(cwd, 'alias'));
  const publish = (extra) =>
    call(server.info, '/api/cards', {
      sessionId: 'fixture',
      cwd,
      cardId: 'one',
      title: '图片',
      kind: 'decision',
      summaryMarkdown: '封面',
      ...extra,
    });
  const get = (url, opts) => fetch(server.info.localUrl + url, opts);
  const imagePair = {
    images: [
      { label: 'A', path: '云雾.png' },
      { label: 'B', path: src },
    ],
    attachments: [{ path: 'notes.html', label: '说明' }],
  };
  assert.equal(
    (await get('/api/cards', { method: 'POST', body: JSON.stringify(imagePair) })).status,
    401,
  );
  for (const path of ['alias', 'missing', '.', 'web/daemon.json'])
    await assert.rejects(publish({ attachments: [{ path }] }), /400/);
  await assert.rejects(
    publish({
      images: [
        { label: 'A', path: 'notes.html' },
        { label: 'B', path: src },
      ],
    }),
    /400/,
  );
  const { uid } = await publish({ ...imagePair, taskId: 7 });
  const card = await (await get('/api/reviews/' + uid)).json();
  assert.equal(card.assets.length, 3);
  const library = await (await get('/api/reviews?scope=all')).json();
  assert.deepEqual(library.reviews[0].assets, card.assets);
  assert.ok(!JSON.stringify(library).includes('digest'));
  assert.equal(card.assets[0].width, 1024);
  assert.equal(card.images[1].src, card.assets[1].url);
  assert.ok(!JSON.stringify(card).includes(cwd));
  assert.ok(!JSON.stringify(card).includes('digest'));
  const digest = createHash('sha256').update(bytes).digest('hex');
  const blobs = join(home, 'assets');
  assert.deepEqual(
    (await readdir(blobs)).sort().filter((n) => n.startsWith(digest)),
    [digest, digest + '.webp'],
  );
  const latest = await readFile(join(home, 'cards', uid + '.json'), 'utf8');
  assert.ok(latest.length < 4096 && !latest.includes('"path"'));
  await rm(src);
  const [first, , file] = card.assets;
  const thumb = await get(first.thumbnail);
  assert.equal(thumb.headers.get('content-type'), 'image/webp');
  const metadata = await sharp(Buffer.from(await thumb.arrayBuffer())).metadata();
  assert.equal(metadata.width, 480);
  const original = await get(first.download);
  assert.match(original.headers.get('content-disposition'), /^attachment.*%E4%BA%91/);
  assert.ok(bytes.equals(Buffer.from(await original.arrayBuffer())));
  assert.equal(
    (await get(first.url, { method: 'HEAD' })).headers.get('content-length'),
    String(bytes.length),
  );
  assert.equal((await get(file.url)).headers.get('content-type'), 'application/octet-stream');
  assert.match((await get(file.url)).headers.get('content-disposition'), /^attachment/);
  assert.equal((await get(first.url.replace(card.revision, randomUUID()))).status, 404);
  assert.equal((await get('/api/assets/' + digest)).status, 404);
  assert.equal((await get(file.url + '?thumbnail=1')).status, 404);
  await call(server.info, '/api/cards/' + uid + '/commit', {
    revision: card.revision,
    committedState: { 审核意见: 'A' },
  });
  await publish({ attachments: [{ path: 'notes.html' }], kind: 'brief' });
  const unused = join(blobs, 'f'.repeat(64));
  await writeFile(unused, 'unreferenced');
  for (const path of [unused, join(blobs, digest), join(blobs, digest + '.webp')])
    await utimes(path, 1, 1);
  const legacyImage = await sharp(bytes).resize(32).jpeg().toBuffer();
  const legacy = await publish({
    cardId: 'legacy',
    images: ['A', 'B'].map((label) => ({
      label,
      src: 'data:image/jpeg;base64,' + legacyImage.toString('base64'),
    })),
  });
  const legacyPath = '/api/reviews/' + legacy.uid;
  const before = await (await get(legacyPath)).json();
  assert.equal(before.assets.length, 2);
  await server.stop();
  // Recreate a pre-asset record, with inline bytes and no file references.
  const oldFile = join(home, 'cards', legacy.uid + '.json');
  const old = JSON.parse(await readFile(oldFile, 'utf8'));
  delete old.assets;
  old.images = old.images.map(({ label }) => ({
    label,
    src: 'data:image/jpeg;base64,' + legacyImage.toString('base64'),
  }));
  await writeFile(oldFile, JSON.stringify(old));
  server = await startServer();
  await vi.waitFor(async () => {
    const after = await (await get(legacyPath)).json();
    assert.equal(after.revision, before.revision);
    assert.equal(after.status, 'pending');
    assert.equal(after.assets?.length, 2);
    assert.ok(
      legacyImage.equals(Buffer.from(await (await get(after.images[0].src)).arrayBuffer())),
    );
  });
  assert.ok(!(await readdir(blobs)).includes('f'.repeat(64)));
  const { results } = await (await get('/api/reviews?scope=all')).json();
  assert.equal(results.length, 1);
  assert.equal(results[0].taskId, 7);
  assert.equal(results[0].revision, card.revision);
  assert.equal(results[0].historical, true);
  const history = await (await get('/api/reviews/' + uid + '?revision=' + card.revision)).json();
  assert.equal(history.historical, true);
  assert.equal(history.assets[0].url, first.url);
  assert.equal((await get(first.thumbnail)).status, 200);
  assert.ok(bytes.equals(Buffer.from(await (await get(first.url)).arrayBuffer())));
});
