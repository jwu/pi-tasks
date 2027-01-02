import { createHash, randomUUID } from 'node:crypto';
import { constants, createWriteStream } from 'node:fs';
import { link, mkdir, open, readdir, realpath, stat, unlink, writeFile } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { basename, join, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Asset, Card, Publication } from '../protocol.ts';

const maxBytes = 512 * 1024 * 1024;
const imageFormats = ['image/jpeg', 'image/png', 'image/webp'];
const digestPattern = /^[a-f0-9]{64}$/;

// Link a finished, private temporary file into place. Concurrent imports of
// identical content share one inode without overwriting any existing version.
async function install(tmp: string, file: string) {
  try {
    await link(tmp, file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
}

async function inspectImage(file: string, tmp: string, mime: string) {
  const { default: sharp } = await import('sharp');
  const image = sharp(file, { limitInputPixels: 100_000_000, failOn: 'error' });
  const data = await image.metadata();
  if (mime !== `image/${data.format}`) throw new Error('Invalid raster image');
  await pipeline(
    image
      .rotate()
      .resize(480, 480, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 }),
    createWriteStream(tmp, { flags: 'wx', mode: 0o600 }),
  );
  const rotated = (data.orientation ?? 1) >= 5;
  return { width: rotated ? data.height : data.width, height: rotated ? data.width : data.height };
}

// Only the authenticated publication handler can import files. A browser
// request never supplies a path, filename, media type or storage key.
async function ingest(
  home: string,
  cwd: string,
  input: { path: string; label?: string },
  comparison: boolean,
): Promise<Asset> {
  const path = resolve(cwd, input.path);
  const source = await realpath(path);
  const root = await realpath(home);
  if (
    source.startsWith(root + sep) ||
    basename(path).startsWith('.') ||
    basename(source).startsWith('.')
  )
    throw Error('Private file');
  const directory = join(home, 'assets');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const tmp = join(directory, randomUUID() + '.tmp');
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.size > maxBytes)
      throw Error('Expected a regular file up to 512 MiB');
    const magic = Buffer.alloc(12);
    await handle.read(magic, 0, 12, 0);
    const mime = magic.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
      ? 'image/jpeg'
      : magic.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
        ? 'image/png'
        : magic.toString('ascii', 0, 4) === 'RIFF' && magic.toString('ascii', 8, 12) === 'WEBP'
          ? 'image/webp'
          : 'application/octet-stream';
    if (comparison && !imageFormats.includes(mime)) throw Error('Expected JPEG, PNG or WebP');
    const hash = createHash('sha256');
    const stream = handle.createReadStream({ start: 0, end: maxBytes - 1, autoClose: false });
    stream.on('data', (chunk) => hash.update(chunk));
    await pipeline(stream, createWriteStream(tmp, { flags: 'wx', mode: 0o600 }));
    const after = await handle.stat();
    if (
      stream.bytesRead !== before.size ||
      after.size !== before.size ||
      after.mtimeMs !== before.mtimeMs
    )
      throw Error('File changed during import');
    const digest = hash.digest('hex');
    const original = join(directory, digest);
    let dimensions;
    if (imageFormats.includes(mime)) {
      dimensions = await inspectImage(tmp, tmp + '.webp', mime);
      await install(tmp + '.webp', original + '.webp');
    }
    await install(tmp, original);
    return {
      digest,
      name: basename(path),
      label: input.label,
      bytes: before.size,
      mime,
      ...dimensions,
    };
  } finally {
    await handle.close();
    await Promise.all([tmp, tmp + '.webp'].map((file) => unlink(file).catch(() => {})));
  }
}

async function ingestInline(
  home: string,
  src: string,
  label: string,
  index: number,
): Promise<Asset> {
  const dir = join(home, 'assets');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const bytes = Buffer.from(src.split(',')[1], 'base64');
  const digest = createHash('sha256').update(bytes).digest('hex');
  const path = join(dir, digest);
  const tmp = join(dir, randomUUID() + '.tmp');
  const mime = src.slice(5, src.indexOf(';')).toLowerCase();
  try {
    await writeFile(tmp, bytes, { flag: 'wx', mode: 0o600 });
    const dims = await inspectImage(tmp, tmp + '.webp', mime);
    await install(tmp + '.webp', path + '.webp');
    await install(tmp, path);
    return {
      digest,
      label,
      mime,
      name: 'image-' + (index + 1) + '.' + mime.slice(6),
      bytes: bytes.length,
      ...dims,
    };
  } finally {
    await Promise.all([tmp, tmp + '.webp'].map((file) => unlink(file).catch(() => {})));
  }
}

// Convert a valid legacy pair without changing its revision, label or original bytes.
export async function inlinePair(home: string, card: Card) {
  if (!card.images?.length || !card.images.every((i) => i.src?.startsWith('data:image/'))) return;
  const copy = structuredClone(card);
  copy.assets = await prepareFiles(home, copy);
  return copy;
}

export async function prepareFiles(home: string, data: Publication) {
  const assets: Asset[] = [];
  if (data.action === 'close') return assets;
  for (const image of data.images ?? []) {
    const index = assets.length;
    assets.push(
      image.path
        ? await ingest(home, data.cwd, { path: image.path, label: image.label }, true)
        : await ingestInline(home, image.src!, image.label, index),
    );
    image.src = `asset:${index}`;
    delete image.path;
  }
  for (const item of data.attachments ?? []) assets.push(await ingest(home, data.cwd, item, false));
  return assets;
}

export function publicFiles(card: Pick<Card, 'uid' | 'revision' | 'assets' | 'images'>) {
  const assets = card.assets?.map(({ digest: _, ...meta }, i) => {
    const url = `/api/assets/${card.uid}/${card.revision}/${i}`;
    return {
      ...meta,
      url,
      download: url + '?download=1',
      thumbnail: meta.width ? url + '?thumbnail=1' : undefined,
    };
  });
  const images = card.images?.map(({ label, src }) => ({
    label,
    src: src?.startsWith('asset:') ? assets?.[Number(src.slice(6))]?.url : src,
  }));
  return { assets, images };
}

export async function serveAsset(
  res: ServerResponse,
  home: string,
  asset: Asset | undefined,
  query: URLSearchParams,
  head: boolean,
) {
  const thumbnail = query.has('thumbnail');
  if (!asset || !digestPattern.test(asset.digest) || (thumbnail && !asset.width))
    return res.writeHead(404).end();
  const file = join(home, 'assets', asset.digest + (thumbnail ? '.webp' : ''));
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => undefined);
  if (!handle) return res.writeHead(404).end();
  try {
    const mime = thumbnail ? 'image/webp' : asset.mime;
    const download = query.has('download') || !imageFormats.includes(mime);
    const name = encodeURIComponent(asset.name).replace(
      /['()*]/g,
      (c) => '%' + c.charCodeAt(0).toString(16),
    );
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': (await handle.stat()).size,
      'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${name}`,
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    if (head) return res.end();
    await pipeline(handle.createReadStream({ autoClose: false }), res);
  } finally {
    await handle.close();
  }
}

// Run at daemon startup before accepting publications. The grace period also
// keeps interrupted imports available for inspection. Never touch source files.
export async function pruneFiles(home: string, referenced: Set<string>, now = Date.now()) {
  const directory = join(home, 'assets');
  const names = await readdir(directory).catch(() => [] as string[]);
  for (const name of names) {
    const digest = name.replace(/\.webp$/, '');
    if (
      referenced.has(digest) ||
      !(digestPattern.test(digest) || /^[a-f0-9-]{36}\.tmp$/.test(digest))
    )
      continue;
    const file = join(directory, name);
    const entry = await stat(file).catch(() => undefined);
    if (entry && now - entry.mtimeMs > 7 * 86400000) await unlink(file).catch(() => {});
  }
}
