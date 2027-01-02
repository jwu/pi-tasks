import {
  isVideo,
  prepareFeedback,
  prepareFiles,
  pruneFiles,
  publicFiles,
  serveAsset,
} from './assets.ts';
import { serveDashboard } from '../web/dashboard.ts';
import { randomBytes } from 'node:crypto';
import { createServer, type ServerResponse, type IncomingMessage, type Server } from 'node:http';
import { networkInterfaces } from 'node:os';
import { join, resolve } from 'node:path';
import {
  isObject,
  REQUIRED_CAPABILITIES,
  validatePublication,
  type Asset,
  type Card,
  type Commit,
  type DaemonInfo,
  type Publication,
  type ReviewReference,
  type State,
  type SummaryItem,
} from '../protocol.ts';
import { srcdoc } from '../web/sandbox.ts';
import { linkedTask } from '../protocol.ts';
import { atomicWrite, openStore, payload, readJson, stateHome, type Receipt } from './store.ts';
import { Conflict } from './task.ts';

export function sortLanAddresses(addresses: string[]): string[] {
  const rank = (ip: string) => {
    if (/^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip))
      return 0;
    if (/^198\.(18|19)\./.test(ip)) return 2;
    if (/^169\.254\./.test(ip)) return 3;
    return 1;
  };
  return [...new Set(addresses)].sort((a, b) => rank(a) - rank(b));
}

function json(res: ServerResponse, data: unknown, status = 200) {
  res
    .writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    .end(JSON.stringify(data));
}

const jsonLimit = 2 ** 20;
const feedbackLimit = 20 * jsonLimit;

async function readBody(req: IncomingMessage, limit: number) {
  if (Number(req.headers['content-length']) > limit) throw new RangeError();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new RangeError();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function parseState(text: string): State {
  const data = JSON.parse(text);
  if (!isObject(data)) throw new SyntaxError();
  return data;
}

async function body(req: IncomingMessage) {
  return parseState((await readBody(req, jsonLimit)).toString() || '{}');
}

async function feedbackBody(req: IncomingMessage) {
  const bytes = await readBody(req, feedbackLimit + jsonLimit + 64 * 1024);
  const form = await new Response(bytes, {
    headers: { 'Content-Type': req.headers['content-type']! },
  })
    .formData()
    .catch(() => {
      throw new SyntaxError();
    });
  const files: File[] = [];
  let text: string | undefined;
  let total = 0;
  for (const [key, value] of form) {
    if (key === 'payload' && typeof value === 'string' && text === undefined) {
      if (Buffer.byteLength(value) > jsonLimit) throw new RangeError();
      text = value;
    } else if (key === 'files' && typeof value !== 'string') {
      if (!value.size) throw new SyntaxError();
      total += value.size;
      if (files.length >= 8 || total > feedbackLimit) throw new RangeError();
      files.push(value);
    } else throw new SyntaxError();
  }
  if (!text) throw new SyntaxError();
  const data = parseState(text);
  if (files.length && (typeof data.revision !== 'string' || !data.revision))
    throw new SyntaxError();
  return { data, files };
}

function validTime(value: unknown, asset: Asset, hasRegion: boolean) {
  if (!isVideo(asset.mime) || !isObject(value)) return false;
  const { startMs, endMs } = value;
  return (
    Object.keys(value).length === (endMs === undefined ? 1 : 2) &&
    typeof startMs === 'number' &&
    Number.isSafeInteger(startMs) &&
    startMs >= 0 &&
    (endMs === undefined ||
      (!hasRegion && typeof endMs === 'number' && Number.isSafeInteger(endMs) && endMs > startMs))
  );
}

function validRegion(value: unknown, asset: Asset) {
  if (!isObject(value) || Object.keys(value).length !== 4) return false;
  const { x, y, width, height } = value;
  return (
    (isVideo(asset.mime) ||
      (['image/jpeg', 'image/png', 'image/webp'].includes(asset.mime) &&
        Number.isSafeInteger(asset.width) &&
        Number.isSafeInteger(asset.height) &&
        (asset.width ?? 0) > 0 &&
        (asset.height ?? 0) > 0)) &&
    typeof x === 'number' &&
    typeof y === 'number' &&
    typeof width === 'number' &&
    typeof height === 'number' &&
    x >= 0 &&
    y >= 0 &&
    x < 1 &&
    y < 1 &&
    width > 0 &&
    height > 0 &&
    x + width <= 1 &&
    y + height <= 1
  );
}

function validReferences(
  value: unknown,
  note: string,
  assets: Asset[],
  attachments: number,
): value is ReviewReference[] {
  if (!Array.isArray(value) || value.length > 128) return false;
  // Offsets use JavaScript UTF-16 indices and must not split a surrogate pair.
  const splitsPair = (offset: number) => (note.codePointAt(offset - 1) ?? 0) > 0xffff;
  let previousEnd = 0;
  for (const ref of value) {
    if (!isObject(ref)) return false;
    const { start, end, source, index, region, time } = ref;
    if (Object.keys(ref).length !== 4 + Number(region !== undefined) + Number(time !== undefined))
      return false;
    if (
      typeof start !== 'number' ||
      !Number.isSafeInteger(start) ||
      start < previousEnd ||
      typeof end !== 'number' ||
      !Number.isSafeInteger(end) ||
      end <= start ||
      end > note.length ||
      splitsPair(start) ||
      splitsPair(end) ||
      (source !== 'asset' && source !== 'attachment') ||
      typeof index !== 'number' ||
      !Number.isSafeInteger(index) ||
      index < 0 ||
      index >= (source === 'asset' ? assets.length : attachments) ||
      (time !== undefined &&
        (source !== 'asset' || !validTime(time, assets[index], region !== undefined))) ||
      (region !== undefined &&
        (source !== 'asset' ||
          (isVideo(assets[index].mime) && !time) ||
          !validRegion(region, assets[index])))
    )
      return false;
    previousEnd = end;
  }
  return true;
}

function emit(res: ServerResponse, event: string, data: unknown) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function toSummaryItem(card: Card): SummaryItem {
  const { uid, cardId, title, kind, status, updatedAt } = card;
  return { uid, cardId, title, kind, status, updatedAt };
}

function listen(server: Server, host: string, port: number) {
  return new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      const address = server.address();
      if (address && typeof address !== 'string') resolve(address.port);
    });
  });
}

export async function startServer() {
  const home = stateHome();
  const configPath = join(home, 'config.json');
  const config = readJson<{ preferredPort?: number; bindHost?: string }>(configPath);
  const bindHost = process.env.PI_TASKS_WEB_HOST || '127.0.0.1';
  const pinned = process.env.PI_TASKS_WEB_PORT;
  const preferredPort = Number(pinned ?? config?.preferredPort ?? 4320);
  const localIPCKey = randomBytes(32).toString('hex');
  const store = openStore(home);
  await pruneFiles(home, store.referencedFiles());
  const streams = new Map<ServerResponse, string | undefined>();

  // Only authenticated session streams receive local file paths.
  function deliver(res: ServerResponse, snapshot: Receipt) {
    const localFile = ({ name, bytes, mime, digest }: Asset) => ({
      name,
      bytes,
      mime,
      path: resolve(home, 'assets', digest),
    });
    const event: Commit = payload(snapshot, snapshot.attachments?.map(localFile));
    if (snapshot.finalized && snapshot.finalAssetIndex !== undefined) {
      const selected = snapshot.publication?.assets?.[snapshot.finalAssetIndex];
      if (selected) event.finalAsset = localFile(selected);
    }
    if (snapshot.references?.length) {
      if (snapshot.references.some((ref) => ref.region || ref.time))
        event.revision = snapshot.revision;
      const seen = new Set<string>();
      event.referenceFiles = [];
      for (const { source, index, start, end } of snapshot.references) {
        const key = `${source}:${index}`;
        if (seen.has(key)) continue;
        const file = (source === 'asset' ? snapshot.publication?.assets : snapshot.attachments)?.[
          index
        ];
        if (!file) continue;
        seen.add(key);
        event.referenceFiles.push({
          source,
          index,
          label: snapshot.note.slice(start, end),
          ...localFile(file),
        });
      }
    }
    emit(res, 'card.committed', event);
  }

  function subscribe(res: ServerResponse, sessionId?: string) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(': connected\n\n');
    streams.set(res, sessionId);
    res.on('close', () => streams.delete(res));
    if (sessionId) {
      emit(res, 'session.summary', store.summary(sessionId));
      for (const snapshot of store.pending.values()) {
        if (snapshot.sessionId === sessionId) deliver(res, snapshot);
      }
    }
  }

  const capabilities = [...REQUIRED_CAPABILITIES];

  function invalidate(event = 'inbox.changed') {
    for (const [res, owner] of streams) if (!owner) emit(res, event, {});
  }

  function changed(sessionId: string, snapshot?: Receipt, readCard?: Card, closedUid?: string) {
    invalidate();
    const summary = store.summary(sessionId);
    for (const [res, owner] of streams) {
      if (owner === sessionId) {
        if (closedUid) emit(res, 'card.closed', { uid: closedUid });
        if (readCard) emit(res, 'card.read', toSummaryItem(readCard));
        emit(res, 'session.summary', summary);
        if (snapshot) deliver(res, snapshot);
      }
    }
    return summary;
  }

  async function route(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const { pathname: path, searchParams: query } = new URL(req.url!, 'http://localhost');
    const get = req.method === 'GET';
    const post = req.method === 'POST';
    const session = /^\/api\/sessions\/([^/]+)\/(events|summary|task)$/.exec(path);
    const ack = /^\/api\/commits\/([^/]+)\/ack$/.exec(path);
    if (path === '/api/cards' || (post && path === '/api/boards') || session || ack) {
      if (req.headers['x-pi-local-key'] !== localIPCKey)
        return json(res, { error: 'Unauthorized' }, 401);
    }
    if (get && path === '/api/health') {
      return json(res, { version: 1, capabilities, pid: process.pid, startedAt: info.startedAt });
    }
    if (get && path === '/api/public/events') return subscribe(res);
    if (get && serveDashboard(path, res)) return;
    if (get && path === '/api/reviews') {
      const reviews = store
        .list()
        .filter(
          (c) =>
            query.get('scope') === 'all' ||
            (!c.archived && (c.status === 'pending' || c.status === 'unread')),
        )
        .map(
          ({
            uid,
            sessionId,
            sessionName,
            cwd,
            kind,
            title,
            updatedAt,
            taskId,
            taskScope,
            cardId,
            status,
            archived,
            revision,
            assets,
          }) => ({
            uid,
            assets:
              query.get('scope') === 'all'
                ? publicFiles({ uid, revision, assets }).assets
                : undefined,
            taskId:
              taskScope === store.scopeOf(sessionId) ? linkedTask({ taskId, cardId }) : undefined,
            status,
            archived,
            revision,
            revisionRequested: store.revisionRequested(uid, revision),
            finalized: store.finalized(uid, revision),
            sessionId,
            sessionName,
            cwd,
            kind,
            title,
            updatedAt,
          }),
        );
      return json(res, {
        reviews,
        results: query.get('scope') === 'all' ? store.results() : undefined,
      });
    }
    const asset =
      /^\/api\/assets\/([a-f0-9-]{36})\/([a-f0-9-]{36})\/(feedback\/)?(0|[1-9]\d*)$/.exec(path);
    if (asset && (get || req.method === 'HEAD')) {
      const [, uid, revision, feedback, index] = asset;
      const file = feedback
        ? store.feedback(uid, revision, Number(index))
        : store.detail(uid, revision)?.card.assets?.[Number(index)];
      return serveAsset(res, home, file, query, req.method === 'HEAD', req.headers.range);
    }
    const review = /^\/api\/reviews\/([^/]+)(\/frame)?$/.exec(path);
    if (get && review) {
      const detail = store.detail(
        decodeURIComponent(review[1]),
        query.get('revision') ?? undefined,
      );
      if (!detail) return json(res, { error: '审核记录不存在' }, 404);
      const { card, answer, versions, historical } = detail;
      if (review[2]) {
        const nonce = query.get('nonce');
        if (!nonce || !/^[a-f0-9-]{36}$/.test(nonce))
          return json(res, { error: 'Invalid nonce' }, 400);
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy':
            "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
        });
        res.end(srcdoc(card, nonce));
        return;
      }
      const {
        uid,
        sessionId,
        title,
        kind,
        status,
        revision,
        archived,
        summaryMarkdown,
        links,
        initialState,
      } = card;
      return json(res, {
        uid,
        sessionId,
        title,
        kind,
        status,
        revision,
        archived,
        summaryMarkdown,
        links,
        initialState,
        ...publicFiles(card),
        taskId: card.taskScope === store.scopeOf(sessionId) ? linkedTask(card) : undefined,
        hasFrame: !!card.html,
        canFinalize: !historical && store.canFinalize(card),
        publishedAt: detail.publishedAt,
        answer,
        versions,
        historical,
      });
    }
    if (get && path === '/api/boards') return json(res, { boards: store.boards() });
    if (post && path === '/api/boards') {
      const data = await body(req);
      const id = String(data.sessionId);
      const before = store.scopeOf(id);
      const saved = store.saveBoard(data);
      if (before !== store.scopeOf(id)) changed(id);
      else if (saved) invalidate('boards.changed');
      return json(res, { changed: saved });
    }
    if ((get || post) && session?.[2] === 'task') {
      const id = decodeURIComponent(session[1]);
      const input = post ? await body(req) : undefined;
      let task;
      try {
        task = input ? store.task(id, input) : store.tasks.get(id);
      } catch (error) {
        if (error instanceof SyntaxError) return json(res, { error: error.message }, 400);
        throw error;
      }
      if (post) invalidate();
      return json(res, { task: task ?? null });
    }
    if (get && session) {
      const id = decodeURIComponent(session[1]);
      return session[2] === 'events' ? subscribe(res, id) : json(res, store.summary(id));
    }
    if (post && ack) {
      if (store.ack(ack[1])) invalidate();
      return json(res, { status: 'delivered' });
    }
    if (post && path === '/api/cards') {
      const data = (await body(req)) as unknown as Publication;
      try {
        validatePublication(data);
      } catch (error) {
        return json(res, { error: (error as Error).message }, 400);
      }
      let files;
      try {
        files = await prepareFiles(home, data);
      } catch (error) {
        return json(res, { error: 'Cannot import attachment: ' + String(error) }, 400);
      }
      const card = store.publish(data, files);
      if (!card) return json(res, { error: 'Unknown card' }, 404);
      const summary = changed(
        card.sessionId,
        undefined,
        undefined,
        data.action === 'close' ? card.uid : undefined,
      );
      return json(res, {
        uid: card.uid,
        status: data.action === 'close' ? 'closed' : 'published',
        summary,
      });
    }
    const adoption = /^\/api\/results\/([^/]+)\/adopt$/.exec(path);
    if (post && adoption) {
      if (req.headers.origin !== `http://${req.headers.host}`)
        return json(res, { error: 'Same origin required' }, 403);
      const result = store.adopt(adoption[1], await body(req));
      if (!result) return json(res, { error: 'Unknown result' }, 404);
      changed(result.sessionId);
      return json(res, result);
    }
    const archive = /^\/api\/(cards|sessions)\/([^/]+)\/(archive|restore)$/.exec(path);
    if (post && archive) {
      if (req.headers.origin !== `http://${req.headers.host}`)
        return json(res, { error: 'Same origin required' }, 403);
      const { revision } = await body(req);
      const id = decodeURIComponent(archive[2]);
      const current = archive[1] === 'cards' ? store.cards.get(id) : store.tasks.get(id);
      if (!current) return json(res, { error: 'Not found' }, 404);
      if (revision !== current.revision)
        throw new Conflict('Revision changed. Reload to review it.');
      const archived = archive[3] === 'archive';
      const updated =
        'uid' in current
          ? store.archive(current, archived)
          : store.archiveSession(current, archived);
      invalidate();
      return json(res, { archived, revision: updated.revision });
    }
    const action = /^\/api\/cards\/([^/]+)\/(read|commit)$/.exec(path);
    if (post && action) {
      const multipart =
        action[2] === 'commit' &&
        /^multipart\/form-data\s*(?:;|$)/i.test(req.headers['content-type'] ?? '');
      if (
        (multipart || req.headers.origin) &&
        req.headers.origin !== `http://${req.headers.host}`
      ) {
        return json(res, { error: 'Cross-origin submission' }, 403);
      }
      const { data, files } = multipart
        ? await feedbackBody(req)
        : { data: await body(req), files: [] };
      const card = store.cards.get(action[1]);
      if (!card) return json(res, { error: 'Unknown card' }, 404);
      const finalize = data.finalize === true;
      if (
        data.finalize !== undefined &&
        (!finalize || action[2] !== 'commit' || typeof data.revision !== 'string' || !data.revision)
      )
        return json(res, { error: '定稿须提交当前审核版本' }, 400);
      if (data.revision !== undefined && data.revision !== card.revision) {
        return json(res, { error: 'This card changed. Reload to review it.' }, 409);
      }
      if (action[2] === 'read') {
        if (card.kind !== 'brief')
          return json(res, { error: 'Decision requires commit or dismissal' }, 409);
        const updated = store.markRead(card);
        if (updated) changed(card.sessionId, undefined, updated);
        return json(res, { status: 'read' });
      }
      if (!['pending', 'unread', 'read'].includes(card.status))
        return json(res, { error: 'Card already resolved' }, 409);
      const { action: choice = 'commit', committedState = {}, note = '', references } = data;
      if (
        [
          'files',
          'attachments',
          'assets',
          'path',
          'digest',
          'referenceFiles',
          'finalAsset',
          'finalAssetIndex',
          'finalized',
        ].some((key) => key in data) ||
        (choice !== 'commit' && choice !== 'dismiss') ||
        !isObject(committedState) ||
        typeof note !== 'string' ||
        (references !== undefined &&
          (!validReferences(references, note, card.assets ?? [], files.length) ||
            (references.length > 0 && data.revision === undefined))) ||
        (data.revisionRequested !== undefined &&
          (data.revisionRequested !== true || choice !== 'commit' || card.kind !== 'decision'))
      ) {
        return json(res, { error: 'Invalid submission' }, 400);
      }
      if (finalize) {
        if (
          card.kind !== 'decision' ||
          choice !== 'commit' ||
          data.revisionRequested ||
          committedState['审核意见'] === '退回修改'
        )
          return json(res, { error: '只能确认并采用待审稿件，不能同时退回或忽略' }, 400);
        if (!store.canFinalize(card))
          throw new Conflict('任务关联已失效或已有固定版本，请刷新后查看任务结果。');
      }
      if (choice === 'commit') {
        const pair = store.detail(card.uid)?.card.images;
        if (
          pair &&
          (typeof committedState['审核意见'] !== 'string' ||
            ![...pair.map((i) => i.label), '退回修改'].includes(committedState['审核意见']))
        )
          return json(res, { error: '请选择一版图片或退回修改' }, 400);
      }
      let attachments;
      if (files.length) {
        try {
          attachments = await prepareFeedback(home, files);
        } catch {
          return json(res, { error: 'Invalid feedback attachment' }, 400);
        }
      }
      const snapshot = store.commit(
        card,
        choice,
        committedState,
        note,
        data.revisionRequested === true,
        attachments,
        references,
        finalize,
      );
      changed(card.sessionId, snapshot);
      return json(res, {
        commitId: snapshot.commitId,
        commitSeq: snapshot.commitSeq,
        deliveryStatus: snapshot.deliveryStatus,
        message: `Queued for delivery to ${card.sessionName || card.sessionId}.`,
      });
    }
    const openMatch = /^\/open\/([^/]+)$/.exec(path);
    if (get && openMatch) {
      const openUid = decodeURIComponent(openMatch[1]);
      const openCard = store.cards.get(openUid);
      if (!openCard) return json(res, { error: 'Not found' }, 404);
      const purpose =
        `${req.headers.purpose ?? ''} ${req.headers['sec-purpose'] ?? ''} ${req.headers['x-moz'] ?? ''}`.toLowerCase();
      const isPrefetch = purpose.includes('prefetch') || purpose.includes('prerender');
      if (!isPrefetch && openCard.kind === 'brief' && openCard.status === 'unread') {
        const updated = store.markRead(openCard);
        if (updated) changed(openCard.sessionId, undefined, updated);
      }
      res.writeHead(302, { Location: `/tasks?review=${encodeURIComponent(openCard.uid)}` }).end();
      return;
    }
    const uid = /^\/cards\/([^/]+)$/.exec(path)?.[1];
    if (get && (uid || path === '/')) {
      const params = new URLSearchParams();
      if (uid) {
        params.set('review', decodeURIComponent(uid));
        if (query.has('revision')) params.set('revision', query.get('revision')!);
      } else {
        const view = query.get('view');
        params.set('view', view === 'history' || view === 'archive' ? view : 'reviews');
      }
      const session = query.get('session');
      res
        .writeHead(302, {
          Location: '/tasks?' + params + (session ? '#' + encodeURIComponent(session) : ''),
        })
        .end();
      return;
    }
    json(res, { error: 'Not found' }, 404);
  }

  function handler(req: IncomingMessage, res: ServerResponse) {
    route(req, res).catch((error) => {
      if (res.headersSent) return res.destroy();
      if (error instanceof Conflict) return json(res, { error: error.message }, 409);
      if (error instanceof SyntaxError || error instanceof URIError)
        return json(res, { error: 'Invalid request' }, 400);
      if (error instanceof RangeError) return json(res, { error: 'Payload too large' }, 413);
      json(res, { error: 'Unable to process request' }, 500);
    });
  }

  const servers = [createServer(handler)];
  const heartbeat = setInterval(() => {
    for (const res of streams.keys()) res.write(': keepalive\n\n');
  }, 15000).unref();
  async function stop() {
    clearInterval(heartbeat);
    await Promise.all(
      servers.map(
        (server) =>
          new Promise<void>((resolve) => {
            server.close(() => resolve());
            server.closeAllConnections();
          }),
      ),
    );
  }

  let info: DaemonInfo;
  try {
    const port = await listen(servers[0], bindHost, preferredPort).catch((error) => {
      if (pinned !== undefined || error.code !== 'EADDRINUSE') throw error;
      return listen(servers[0], bindHost, 0);
    });
    if (
      !['0.0.0.0', '127.0.0.1', '::'].includes(bindHost) &&
      servers[0].address() &&
      (servers[0].address() as { address: string }).address !== '127.0.0.1'
    ) {
      const local = createServer(handler);
      servers.push(local);
      await listen(local, '127.0.0.1', port);
    }
    const lanAddresses = sortLanAddresses(
      Object.values(networkInterfaces())
        .flat()
        .filter(
          (n) =>
            n &&
            !n.internal &&
            n.family === 'IPv4' &&
            ['0.0.0.0', '::', n.address].includes(bindHost),
        )
        .map((n) => n!.address),
    );
    const lanUrls = lanAddresses.map((address) => `http://${address}:${port}`);
    info = {
      version: 1,
      capabilities,
      pid: process.pid,
      bindHost,
      port,
      localUrl: `http://127.0.0.1:${port}`,
      lanUrls,
      localIPCKey,
      startedAt: new Date().toISOString(),
    };
    atomicWrite(configPath, {
      preferredPort: pinned === undefined ? port : (config?.preferredPort ?? 4320),
      bindHost: config?.bindHost ?? bindHost,
    });
    atomicWrite(join(home, 'daemon.json'), info);
    // Keep startup independent of image decoding and skip superseded revisions.
    void store
      .migrateInlinePairs()
      .then(() => invalidate())
      .catch(() => {});
    return { info, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
