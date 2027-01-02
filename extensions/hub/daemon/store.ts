import { createHash, randomUUID } from 'node:crypto';
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  linkedTask,
  isObject,
  type Asset,
  type Board,
  type BoardTask,
  type Card,
  type CardDetail,
  type Commit,
  type Publication,
  type Snapshot,
  type State,
  type Summary,
  type SummaryItem,
  type Task,
} from '../protocol.ts';
import { normalizeRemote } from '../remote.ts';
import { inlinePair, publicAssets, publicFiles } from './assets.ts';
import { Conflict, reviseTask } from './task.ts';

export function stateHome() {
  const home = process.env.PI_TASKS_WEB_HOME || join(homedir(), '.pi', 'agent', 'pi-tasks-web');
  mkdirSync(home, { recursive: true, mode: 0o700 });
  return home;
}

export function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

export function atomicWrite(file: string, data: unknown) {
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(data), { flag: 'wx', mode: 0o600 });
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
}

function directory(path: string) {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  return readdirSync(path).filter((name) => name.endsWith('.json'));
}

// The source file is authoritative. An interrupted second rename leaves a stale fingerprint.
function collection<T, M>(home: string, name: string, project: (value: T) => M, indexVersion = 3) {
  const dir = join(home, name);
  const index = join(home, 'index', name);
  mkdirSync(index, { recursive: true, mode: 0o700 });
  const rows = new Map<string, M>();
  function stamp(file: string) {
    const stat = statSync(join(dir, file), { bigint: true });
    return `${indexVersion}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
  }
  function cache(file: string, value: T) {
    const row = project(value);
    rows.set(file.slice(0, -5), row);
    try {
      atomicWrite(join(index, file), { stamp: stamp(file), row });
    } catch {
      /* A cache write failure must not undo a successful publication or receipt. */
    }
  }
  for (const file of directory(dir)) {
    let cached;
    try {
      cached = readJson<{ stamp: string; row: M }>(join(index, file));
    } catch {
      /* Rebuild corrupt metadata. */
    }
    if (cached?.row && cached.stamp === stamp(file)) rows.set(file.slice(0, -5), cached.row);
    else cache(file, readJson<T>(join(dir, file))!);
  }
  function write(id: string, value: T) {
    atomicWrite(join(dir, `${id}.json`), value);
    cache(`${id}.json`, value);
    return value;
  }
  function read(id: string) {
    if (!rows.has(id)) throw new Error('Unknown record');
    return readJson<T>(join(dir, `${id}.json`))!;
  }
  return { rows, write, read };
}

function requestsRevision(action: Commit['action'], state: State, explicit?: boolean) {
  return action === 'commit' && (explicit === true || state['审核意见'] === '退回修改');
}

function publicationTime(card?: Card) {
  // Legacy cards kept their original timestamp only until first read or resolution.
  return card && (card.publishedAt ?? (isOpen(card) ? card.updatedAt : undefined));
}

export type Receipt = Snapshot & { publication?: Card; order?: number; closed?: boolean };
function receiptRow({ committedState, note, references, publication, ...row }: Receipt) {
  return {
    ...row,
    hasPublication: !!publication,
    publishedAt: publicationTime(publication),
    taskId: publication && linkedTask(publication),
    taskScope: publication?.taskScope,
    revisionRequested: requestsRevision(row.action, committedState, row.revisionRequested),
    assets: publication?.assets,
  };
}
type ReceiptRow = ReturnType<typeof receiptRow>;
function cardRow({
  images,
  html,
  script,
  initialState,
  links,
  publicationTask,
  ...row
}: Card): Card {
  return { ...row, summaryMarkdown: row.summaryMarkdown.slice(0, 1024) };
}

type BriefSnapshot = { card: Card; order: number };
function briefRow({ card, order }: BriefSnapshot) {
  const { uid, sessionId, cardId, taskScope, revision, title, updatedAt, kind, assets } = card;
  return {
    uid,
    sessionId,
    cardId,
    taskScope,
    taskId: linkedTask(card),
    revision,
    title,
    updatedAt,
    kind,
    assets,
    order,
    closed: card.status === 'closed',
  };
}
type ResultRow = ReturnType<typeof briefRow> & Pick<Commit, 'finalized' | 'finalAssetIndex'>;

function isOpen(card: Card) {
  return card.status === 'unread' || card.status === 'pending';
}
function eligible(card: Card) {
  return !isOpen(card) && card.deliveryStatus !== 'pending_delivery';
}

function boardTask(value: unknown): BoardTask {
  if (!isObject(value)) throw new SyntaxError();
  const { id, subject, status, activeForm, needYou, blockedBy, agentActivity } = value;
  if (
    typeof id !== 'number' ||
    !Number.isSafeInteger(id) ||
    typeof subject !== 'string' ||
    !subject.trim() ||
    (status !== 'pending' && status !== 'working' && status !== 'need_you' && status !== 'done') ||
    (activeForm !== undefined && typeof activeForm !== 'string') ||
    (needYou !== undefined && typeof needYou !== 'string') ||
    (blockedBy !== undefined &&
      (!Array.isArray(blockedBy) || !blockedBy.every(Number.isSafeInteger))) ||
    (agentActivity !== undefined &&
      (!isObject(agentActivity) || Object.values(agentActivity).some((v) => typeof v !== 'string')))
  ) {
    throw new SyntaxError();
  }
  const item: BoardTask = { id, subject, status };
  if (activeForm !== undefined) item.activeForm = activeForm;
  if (needYou !== undefined) item.needYou = needYou;
  if (blockedBy !== undefined) item.blockedBy = blockedBy;
  if (agentActivity !== undefined) item.agentActivity = agentActivity as Record<string, string>;
  return item;
}

// Keep the last version after clearing so delayed writes cannot resurrect a board.
type BoardRecord = { sessionId: string; version: number; taskScope?: string; board?: Board };
function openBoards(home: string) {
  const dir = join(home, 'boards');
  const records = new Map<string, BoardRecord>();
  for (const name of directory(dir)) {
    const record = readJson<BoardRecord>(join(dir, name))!;
    records.set(record.sessionId, record);
  }
  function saveBoard({ sessionId, cwd, leafId, tasks, version, taskScope }: State) {
    if (
      typeof sessionId !== 'string' ||
      !sessionId.trim() ||
      (taskScope !== undefined && typeof taskScope !== 'string') ||
      typeof cwd !== 'string' ||
      (leafId !== null && typeof leafId !== 'string') ||
      !Array.isArray(tasks) ||
      typeof version !== 'number' ||
      !Number.isSafeInteger(version)
    )
      throw new SyntaxError();
    const previous = records.get(sessionId);
    if (previous && version <= previous.version) return false;
    const items = tasks.map(boardTask);
    if (new Set(items.map((item) => item.id)).size !== items.length) throw new SyntaxError();
    const current = previous?.board;
    const changed =
      previous?.taskScope !== taskScope ||
      (items.length
        ? current?.cwd !== cwd ||
          current.leafId !== leafId ||
          !isDeepStrictEqual(current.tasks, items)
        : !!current);
    const board = !changed
      ? current
      : items.length
        ? { sessionId, cwd, leafId, taskScope, tasks: items, updatedAt: new Date().toISOString() }
        : undefined;
    const record = { sessionId, version, taskScope, board };
    const id = createHash('sha256').update(sessionId).digest('hex');
    atomicWrite(join(dir, `${id}.json`), record);
    records.set(sessionId, record);
    return changed;
  }
  function boards() {
    return [...records.values()]
      .flatMap((record) => record.board ?? [])
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  return { boards, saveBoard, scopeOf: (id: string) => records.get(id)?.taskScope };
}

export function openStore(home: string) {
  const boardStore = openBoards(home);
  const taskDir = join(home, 'tasks');
  const tasks = new Map<string, Task>();
  for (const name of directory(taskDir)) {
    const task = readJson<Task>(join(taskDir, name))!;
    tasks.set(task.sessionId, task);
  }
  function saveTask(task: Task) {
    const id = createHash('sha256').update(task.sessionId).digest('hex');
    atomicWrite(join(taskDir, `${id}.json`), task);
    tasks.set(task.sessionId, task);
    return task;
  }

  const records = collection(home, 'cards', cardRow);
  const cards = records.rows;
  const receipts = collection(home, 'commits', receiptRow, 4);
  const snapshots = [...receipts.rows.values()].sort((a, b) => a.commitSeq - b.commitSeq);
  let seq = snapshots.at(-1)?.commitSeq ?? 0;
  // Publication order survives timestamp ties, restarts and late delivery ACKs.
  let order = seq;
  const briefs = collection(home, 'briefs', briefRow);
  const historyByUid = new Map<string, Map<string, ResultRow>>();
  function indexBrief(row: ResultRow) {
    let history = historyByUid.get(row.uid);
    if (!history) historyByUid.set(row.uid, (history = new Map()));
    history.set(row.revision, row);
    order = Math.max(order, row.order);
  }
  for (const row of briefs.rows.values()) indexBrief(row);
  const adoptions = collection(
    home,
    'adoptions',
    (value: { revision: string | null; order?: number }) => value,
  );
  for (const row of adoptions.rows.values()) order = Math.max(order, row.order ?? 0);
  const pending = new Map<string, Receipt>();
  const versions = new Map<string, Map<string, ReceiptRow>>();
  let sorted: Card[] | undefined;

  // Only the projection can lag a durable receipt. Keep its fields visible to every
  // reader until the next successful write, ACK retry or restart repairs the file.
  const deferred = new Map<
    string,
    Pick<Card, 'status' | 'deliveryStatus' | 'updatedAt' | 'archived'>
  >();
  function readCard(uid: string) {
    return { ...records.read(uid), ...deferred.get(uid) };
  }

  function save(card: Card) {
    if (eligible(card) && !card.restored && tasks.get(card.sessionId)?.status === 'done')
      card.archived = true;
    sorted = undefined;
    records.write(card.uid, card);
    deferred.delete(card.uid);
    return card;
  }

  // The receipt is authoritative if the daemon stopped between the two renames.
  function resolve(snapshot: ReceiptRow) {
    order = Math.max(order, snapshot.order ?? snapshot.commitSeq);
    let history = versions.get(snapshot.uid);
    if (!history) versions.set(snapshot.uid, (history = new Map()));
    history.set(snapshot.revision, snapshot);
    const card = cards.get(snapshot.uid);
    if (card?.revision !== snapshot.revision) return;
    const status =
      card.status === 'closed'
        ? 'closed'
        : snapshot.action === 'dismiss'
          ? 'dismissed'
          : 'committed';
    if (
      card.status !== status ||
      card.deliveryStatus !== snapshot.deliveryStatus ||
      deferred.has(card.uid)
    ) {
      const updatedAt = card.status === status ? card.updatedAt : snapshot.committedAt;
      const next = {
        ...readCard(card.uid),
        status,
        deliveryStatus: snapshot.deliveryStatus,
        updatedAt,
      } satisfies Card;
      try {
        save(next);
      } catch {
        cards.set(card.uid, cardRow(next));
        deferred.set(card.uid, {
          status,
          deliveryStatus: next.deliveryStatus,
          updatedAt,
          archived: next.archived,
        });
      }
    }
  }
  for (const snapshot of snapshots) {
    resolve(snapshot);
    if (snapshot.deliveryStatus === 'pending_delivery')
      pending.set(snapshot.commitId, receipts.read(snapshot.commitId));
  }
  function finish(sessionId?: string) {
    for (const card of cards.values()) {
      if (
        (!sessionId || card.sessionId === sessionId) &&
        !card.archived &&
        !card.restored &&
        eligible(card) &&
        tasks.get(card.sessionId)?.status === 'done'
      )
        save(readCard(card.uid));
    }
  }
  finish();

  function list() {
    return (sorted ??= [...cards.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
  }

  function resultGroups(card: Card) {
    const groups = new Map<number, ResultRow[]>();
    const { uid, sessionId, cardId, taskScope } = card;
    if (taskScope !== boardStore.scopeOf(sessionId)) return groups;
    function add(row: ResultRow) {
      if (
        row.closed ||
        !row.taskId ||
        row.taskScope !== taskScope ||
        row.sessionId !== sessionId ||
        row.cardId !== cardId
      )
        return;
      const group = groups.get(row.taskId);
      if (group) group.push(row);
      else groups.set(row.taskId, [row]);
    }
    if (card.kind === 'brief' && (card.status === 'read' || card.status === 'unread'))
      add(briefRow({ card, order: Infinity }));
    const history = versions.get(uid);
    for (const row of historyByUid.get(uid)?.values() ?? []) {
      if (row.revision !== card.revision && !history?.has(row.revision)) add(row);
    }
    for (const row of history?.values() ?? []) {
      const current = row.revision === card.revision;
      if (row.action !== 'commit' || row.revisionRequested || (current && card.status === 'closed'))
        continue;
      const publication = !row.hasPublication && current ? card : undefined;
      add({
        ...row,
        closed: !!row.closed,
        updatedAt: row.committedAt,
        order: row.order ?? row.commitSeq,
        taskId: publication ? linkedTask(publication) : row.taskId,
        taskScope: publication ? publication.taskScope : row.taskScope,
        assets: publication ? publication.assets : row.assets,
      });
    }
    return groups;
  }

  // A final receipt is itself an adoption. Manual choices (including follow-latest)
  // supersede all receipts through the publication order observed at the time.
  function selectedRevision(uid: string, taskId: number, rows: ResultRow[]) {
    const manual = adoptions.rows.get(`${uid}-${taskId}`);
    let selected = manual?.revision;
    let through = manual?.order ?? 0;
    for (const row of rows) {
      if (row.finalized && row.order > through) {
        selected = row.revision;
        through = row.order;
      }
    }
    return rows.find((row) => row.revision === selected)?.revision ?? null;
  }

  function canFinalize(card: Card): boolean {
    const current = cards.get(card.uid);
    if (
      current?.revision !== card.revision ||
      current.kind !== 'decision' ||
      current.status !== 'pending' ||
      current.archived ||
      current.taskScope !== boardStore.scopeOf(current.sessionId)
    )
      return false;
    const taskId = linkedTask(current);
    if (!taskId) return false;
    return !selectedRevision(current.uid, taskId, resultGroups(current).get(taskId) ?? []);
  }

  function result(card: Card, taskId: number, rows: ResultRow[]) {
    const { uid, sessionId } = card;
    const versions = rows
      .sort((a, b) => b.order - a.order)
      .map(({ revision, title, updatedAt, kind, assets, finalized, finalAssetIndex }) => ({
        finalized,
        finalAssetIndex,
        revision,
        title,
        updatedAt,
        kind,
        historical: revision !== card.revision,
        assets: publicFiles({ uid, revision, assets }).assets ?? [],
      }));
    const selected = selectedRevision(uid, taskId, rows);
    const adopted = versions.find((v) => v.revision === selected);
    const { revision, title, updatedAt, kind, historical } = adopted ?? versions[0];
    return {
      uid,
      sessionId,
      taskId,
      revision,
      title,
      updatedAt,
      kind,
      historical,
      adoptedRevision: adopted?.revision ?? null,
      versions,
    };
  }

  function results(sessionId?: string) {
    const outputs: ReturnType<typeof result>[] = [];
    for (const card of cards.values()) {
      if (sessionId !== undefined && card.sessionId !== sessionId) continue;
      for (const [taskId, rows] of resultGroups(card)) outputs.push(result(card, taskId, rows));
    }
    return outputs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  function adopt(uid: string, { taskId, revision, latestRevision, adoptedRevision }: State) {
    if (
      typeof taskId !== 'number' ||
      !Number.isSafeInteger(taskId) ||
      taskId < 1 ||
      !(revision === null || (typeof revision === 'string' && revision)) ||
      typeof latestRevision !== 'string' ||
      !latestRevision ||
      !(adoptedRevision === null || (typeof adoptedRevision === 'string' && adoptedRevision))
    )
      throw new SyntaxError();
    const card = cards.get(uid);
    if (!card) return;
    const rows = resultGroups(card).get(taskId);
    if (!rows) throw new Conflict('Result unavailable');
    const current = result(card, taskId, rows);
    if (
      current.versions[0].revision !== latestRevision ||
      current.adoptedRevision !== adoptedRevision ||
      (revision !== null && !rows.some((row) => row.revision === revision))
    )
      throw new Conflict('Result changed. Reload to review it.');
    adoptions.write(`${uid}-${taskId}`, { revision, order: ++order });
    return result(card, taskId, rows);
  }

  function summary(sessionId: string): Summary {
    const open = [...cards.values()]
      .filter((card) => card.sessionId === sessionId && isOpen(card))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const latest = open[0];
    const items: SummaryItem[] = open
      .sort((a, b) => Number(a.status === 'unread') - Number(b.status === 'unread'))
      .map(({ uid, cardId, taskId, taskScope, title, kind, status, updatedAt }) => ({
        taskId:
          taskScope === boardStore.scopeOf(sessionId) ? linkedTask({ taskId, cardId }) : undefined,
        uid,
        cardId,
        title,
        kind,
        status,
        updatedAt,
      }));
    const unreadBriefs = open.filter((card) => card.status === 'unread').length;
    return {
      resultTaskIds: [
        ...new Set(
          [...cards.values()]
            .filter((c) => c.sessionId === sessionId)
            .flatMap((c) => [...resultGroups(c).keys()]),
        ),
      ],
      unreadBriefs,
      pendingDecisions: open.length - unreadBriefs,
      latest: latest && { uid: latest.uid, title: latest.title },
      items,
    };
  }

  function task(sessionId: string, input: State) {
    const next = saveTask(reviseTask(sessionId, input, tasks.get(sessionId)));
    if (next.status === 'done') finish(sessionId);
    return next;
  }

  function publish(input: Publication, assets?: Asset[]) {
    const {
      sessionId,
      sessionName,
      cwd,
      cardId,
      title,
      kind,
      summaryMarkdown,
      links,
      html,
      script,
      initialState,
      action,
    } = input;
    const existing = [...cards.values()].find(
      (c) => c.sessionId === sessionId && c.cardId === cardId && c.taskScope === input.taskScope,
    );
    const updatedAt = new Date().toISOString();
    if (action === 'close')
      return existing && save({ ...readCard(existing.uid), status: 'closed', updatedAt });
    // For a legacy receipt this is the last chance to retain its matching publication.
    const previous = existing && versions.get(existing.uid)?.get(existing.revision);
    if (existing && previous && (!previous.hasPublication || existing.status === 'closed')) {
      const snapshot = receipts.read(previous.commitId);
      snapshot.publication ??= readCard(existing.uid);
      if (existing.status === 'closed') snapshot.closed = true;
      receipts.write(previous.commitId, snapshot);
      if (pending.has(previous.commitId)) pending.set(previous.commitId, snapshot);
      resolve(receiptRow(snapshot));
    }
    // Write history first. A failure replacing the current card leaves the duplicate
    // revision invisible, and the next publication safely overwrites it.
    if (
      existing &&
      !previous &&
      existing.kind === 'brief' &&
      linkedTask(existing) &&
      ['read', 'unread', 'closed'].includes(existing.status)
    ) {
      const snapshot = briefs.write(existing.revision, {
        card: readCard(existing.uid),
        order: ++order,
      });
      indexBrief(briefRow(snapshot));
    }
    return save({
      sessionId,
      sessionName,
      cwd,
      cardId,
      title,
      kind,
      summaryMarkdown,
      ...(links?.length ? { links } : {}),
      taskId: input.taskId,
      taskScope: input.taskScope,
      images: input.images,
      assets: assets?.length ? assets : undefined,
      html,
      script,
      initialState,
      action,
      gitRemote: normalizeRemote(input.gitRemote),
      publicationTask: tasks.get(sessionId),
      uid: existing?.uid ?? randomUUID(),
      revision: randomUUID(),
      publishedAt: updatedAt,
      updatedAt,
      status: kind === 'decision' ? 'pending' : 'unread',
    });
  }

  function markRead(card: Card): Card | undefined {
    if (card.status !== 'unread') return undefined;
    return save({ ...readCard(card.uid), status: 'read', updatedAt: new Date().toISOString() });
  }

  function commit(
    card: Card,
    action: Commit['action'],
    committedState: State,
    note: string,
    revisionRequested = false,
    attachments?: Asset[],
    references?: Commit['references'],
    finalize = false,
  ) {
    const current = cards.get(card.uid);
    if (
      current?.revision !== card.revision ||
      current.archived ||
      versions.get(card.uid)?.has(card.revision) ||
      !['pending', 'unread', 'read'].includes(current.status)
    )
      throw new Conflict('Card already resolved');
    const { uid, cardId, sessionId, title, kind, revision } = current;
    const publication = readCard(uid);
    let finalAssetIndex: number | undefined;
    if (finalize) {
      if (action !== 'commit' || requestsRevision(action, committedState, revisionRequested))
        throw new Conflict('退回或关闭审核时不能定稿。');
      if (!canFinalize(current))
        throw new Conflict(
          '任务关联已失效或成果已有采用版本。请刷新页面，或在成果中恢复跟随最新版本。',
        );
      if (publication.images) {
        const image = publication.images.find(({ label }) => label === committedState['审核意见']);
        const index = /^asset:(\d+)$/.exec(image?.src ?? '')?.[1];
        if (index === undefined || !publication.assets?.[Number(index)])
          throw new Conflict('请选择有效的定稿图片。');
        finalAssetIndex = Number(index);
      }
    }
    const snapshot: Receipt = {
      ...(finalize ? { finalized: true } : {}),
      ...(finalAssetIndex !== undefined ? { finalAssetIndex } : {}),
      uid,
      cardId,
      sessionId,
      title,
      kind,
      revision,
      action,
      ...(revisionRequested ? { revisionRequested: true } : {}),
      committedState,
      note,
      ...(attachments?.length ? { attachments } : {}),
      ...(references?.length ? { references } : {}),
      commitId: randomUUID(),
      commitSeq: ++seq,
      order: ++order,
      committedAt: new Date().toISOString(),
      deliveryStatus: 'pending_delivery',
      publication,
    };
    receipts.write(snapshot.commitId, snapshot);
    pending.set(snapshot.commitId, snapshot);
    resolve(receiptRow(snapshot));
    return snapshot;
  }

  function ack(commitId: string) {
    const snapshot = pending.get(commitId);
    if (!snapshot) {
      const delivered = receipts.rows.get(commitId);
      if (delivered && deferred.has(delivered.uid)) resolve(delivered);
      return;
    }
    const delivered = receipts.write(commitId, { ...snapshot, deliveryStatus: 'delivered' });
    pending.delete(commitId);
    resolve(receiptRow(delivered));
    return snapshot.sessionId;
  }

  function archive(card: Card, archived: boolean) {
    if (!eligible(card)) throw new Conflict('Resolve the card and wait for delivery first');
    return save({ ...readCard(card.uid), archived, restored: !archived });
  }

  function archiveSession(current: Task, archived: boolean) {
    const owned = list().filter((card) => card.sessionId === current.sessionId);
    if (
      archived &&
      (owned.some((card) => !eligible(card)) ||
        [...pending.values()].some((p) => p.sessionId === current.sessionId))
    ) {
      throw new Conflict('Resolve outstanding messages and wait for delivery first');
    }
    for (const card of owned) if (!!card.archived !== archived) archive(card, archived);
    return saveTask({ ...current, archived, revision: randomUUID() });
  }

  function detail(uid: string, revision?: string, panel = false): CardDetail | undefined {
    const row = cards.get(uid);
    if (!row) return;
    const history = versions.get(uid);
    const match = history?.get(revision ?? row.revision);
    const historical = revision !== undefined && revision !== row.revision;
    const brief = historical && !match ? historyByUid.get(uid)?.get(revision) : undefined;
    if (historical && !match && !brief) return;
    const task = tasks.get(row.sessionId);
    if (panel) return { card: row, task, historical, versions: [] };
    const receipt = match && receipts.read(match.commitId);
    const card =
      historical && receipt
        ? {
            ...receipt.publication,
            uid,
            revision: receipt.revision,
            sessionId: receipt.sessionId,
            cardId: receipt.cardId,
            title: receipt.title,
            kind: receipt.kind,
            cwd: receipt.publication?.cwd ?? '',
            summaryMarkdown: receipt.publication?.summaryMarkdown ?? '',
            status: receipt.closed
              ? ('closed' as const)
              : receipt.action === 'commit'
                ? ('committed' as const)
                : ('dismissed' as const),
            updatedAt: receipt.committedAt,
            deliveryStatus: receipt.deliveryStatus,
          }
        : brief
          ? briefs.read(brief.revision).card
          : readCard(uid);
    const entries = [...(history?.values() ?? [])]
      .filter((entry) => {
        const legacy = !entry.hasPublication && entry.revision === row.revision;
        const scope = legacy ? row.taskScope : entry.taskScope;
        const taskId = legacy ? linkedTask(row) : entry.taskId;
        return scope === card.taskScope && taskId === linkedTask(card);
      })
      .reverse()
      .map(
        ({
          revision,
          title,
          action,
          publishedAt,
          committedAt,
          deliveryStatus,
          revisionRequested,
        }) => ({
          revision,
          title,
          action,
          publishedAt,
          committedAt,
          deliveryStatus,
          revisionRequested: revisionRequested || undefined,
        }),
      );
    return {
      card,
      task,
      historical,
      answer:
        receipt && payload(receipt, publicAssets(uid, card.revision, receipt.attachments, true)),
      versions: entries,
      publishedAt: receipt ? publicationTime(receipt.publication) : publicationTime(card),
    };
  }
  return {
    ...boardStore,
    finalized(uid: string, revision: string) {
      return versions.get(uid)?.get(revision)?.finalized;
    },
    revisionRequested(uid: string, revision: string) {
      return versions.get(uid)?.get(revision)?.revisionRequested || undefined;
    },
    results,
    adopt,
    async migrateInlinePairs() {
      for (const row of cards.values()) {
        if (row.assets?.length || row.status !== 'pending') continue;
        const card = readCard(row.uid);
        const migrated = await inlinePair(home, card).catch(() => undefined);
        if (migrated && cards.get(row.uid) === row) save(migrated);
      }
    },
    feedback(uid: string, revision: string, index: number) {
      return versions.get(uid)?.get(revision)?.attachments?.[index];
    },
    referencedFiles() {
      const keys = new Set<string>();
      for (const rows of [cards, receipts.rows, briefs.rows])
        for (const row of rows.values())
          for (const asset of row.assets ?? []) keys.add(asset.digest);
      for (const receipt of receipts.rows.values())
        for (const asset of receipt.attachments ?? []) keys.add(asset.digest);
      return keys;
    },
    cards,
    list,
    pending,
    summary,
    publish,
    markRead,
    canFinalize,
    commit,
    ack,
    tasks,
    task,
    archive,
    archiveSession,
    detail,
  };
}

export function payload<T>(snapshot: Receipt, attachments?: T[]): Commit<T> {
  const {
    uid,
    cardId,
    sessionId,
    title,
    kind,
    commitId,
    commitSeq,
    action,
    committedState,
    note,
    committedAt,
  } = snapshot;
  return {
    uid,
    cardId,
    ...(attachments?.length ? { attachments } : {}),
    ...(snapshot.finalized ? { finalized: true } : {}),
    ...(snapshot.finalAssetIndex !== undefined
      ? { finalAssetIndex: snapshot.finalAssetIndex }
      : {}),
    ...(snapshot.references?.length ? { references: snapshot.references } : {}),
    taskId: snapshot.publication && linkedTask(snapshot.publication),
    revisionRequested:
      requestsRevision(action, committedState, snapshot.revisionRequested) || undefined,
    sessionId,
    title,
    kind,
    commitId,
    commitSeq,
    action,
    committedState,
    note,
    committedAt,
  };
}
