import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { call, events } from './client.ts';
import { ensureDaemon } from './daemon/bootstrap.ts';
import {
  cardUrls,
  isObject,
  normalizeCardLinks,
  validatePublication,
  type CardLink,
  type Commit,
} from './protocol.ts';
import { normalizeRemote } from './remote.ts';

function origin(cwd: string) {
  try {
    const remote = execFileSync('git', ['config', '--get', 'remote.origin.url'], {
      cwd,
      encoding: 'utf8',
      timeout: 1200,
      maxBuffer: 8192,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return remote.includes(':') ? normalizeRemote(remote) : undefined;
  } catch {
    return undefined;
  }
}

// A clear restarts task numbering. Use its branch entry as the list identity.
function taskScope(ctx: ExtensionContext) {
  return ctx.sessionManager
    .getBranch()
    .findLast(
      (e) =>
        e.type === 'custom' &&
        e.customType === 'pi-tasks-state' &&
        isObject(e.data) &&
        e.data.action === 'clear' &&
        !e.data.error,
    )?.id;
}

const customType = 'pi-tasks/review';

const parameters = Type.Object({
  task_id: Type.Optional(
    Type.Integer({
      minimum: 1,
      description:
        'Task number in this session. Link decisions and deliverable briefs so completed tasks can reopen their results.',
    }),
  ),
  images: Type.Optional(
    Type.Array(
      Type.Object({
        label: Type.String(),
        src: Type.Optional(Type.String()),
        path: Type.Optional(Type.String()),
      }),
      {
        minItems: 2,
        maxItems: 2,
        description:
          'Native image comparison decision. Two labeled JPEG, PNG or WebP images. Use path (absolute or relative to the current working directory) or src (data URL) per image. Omit HTML and script.',
      },
    ),
  ),
  attachments: Type.Optional(
    Type.Array(
      Type.Object({ path: Type.String({ minLength: 1 }), label: Type.Optional(Type.String()) }),
      {
        maxItems: 24,
        description:
          'Local deliverables to copy and make available for download. In a decision without a native image pair, the first MP4 or WebM plays inline alongside the HTML and images, regardless of its position in the attachment list. Only include files intended for the reviewer.',
      },
    ),
  ),
  card_id: Type.String({
    minLength: 1,
    description:
      'Reuse the same card_id and task_id for revisions of one deliverable. Use distinct IDs for separate works.',
  }),
  title: Type.String({
    minLength: 1,
    description:
      'Short title shown in the TUI pending list. For a revision, briefly summarize what changed and use summary_markdown to state what the reviewer should confirm this round.',
  }),
  kind: Type.Enum(['brief', 'decision'] as const, { type: 'string' }),
  summary_markdown: Type.String({
    minLength: 1,
    description:
      'Self-contained summary for session history. Specify what needs review this round.',
  }),
  links: Type.Optional(
    Type.Array(
      Type.Object({
        label: Type.String({ minLength: 1, description: 'Short clickable link label.' }),
        url: Type.String({ minLength: 1, description: 'Absolute http:// or https:// URL.' }),
        group: Type.Optional(
          Type.String({
            description: 'Optional free-form group label (e.g. Workbench, GitHub, Docs).',
          }),
        ),
        note: Type.Optional(Type.String({ description: 'Optional short context for the link.' })),
      }),
      {
        maxItems: 50,
        description:
          'Optional host-rendered clickable links (rendered above the card iframe with no popup restrictions).',
      },
    ),
  ),
  html: Type.Optional(
    Type.String({
      description:
        'Required unless images or attachments are provided. Show the work read-only by default in an isolated HTML fragment. The page footer handles feedback and submission. Avoid duplicate edit fields and submit buttons. For structured choices use ui.setDraft. ui.commit only prefills a draft for manual submission.',
    }),
  ),
  script: Type.Optional(Type.String()),
  initial_state: Type.Optional(
    Type.Unsafe<Record<string, unknown>>({
      type: 'object',
      additionalProperties: {},
      description: 'Initial JSON object exposed as window.ui.state.',
    }),
  ),
  action: Type.Optional(
    Type.Enum(['publish', 'close'] as const, { type: 'string', default: 'publish' }),
  ),
});

function decodeInitialState(value: unknown) {
  if (value === undefined) return undefined;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      throw new Error('initial_state must contain valid JSON');
    }
  }
  if (!isObject(value)) throw new Error('initial_state must be a JSON object');
  return value;
}

function decodeLinks(value: unknown): CardLink[] | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      throw new Error('links must contain valid JSON');
    }
  }
  return normalizeCardLinks(value);
}

function referenceMarker(label: string, position: number) {
  return `【${JSON.stringify(label).slice(1, -1)} #${position + 1}】`;
}

function percent(value: number) {
  return `${Number((value * 100).toPrecision(8))}%`;
}

function formatNote({ note, references, referenceFiles, revision }: Commit) {
  if (!references?.length || !referenceFiles?.length) return note;
  let text = '';
  let cursor = 0;
  for (const { start, end, source, index, region, time } of references) {
    const position = referenceFiles.findIndex(
      (file) => file.source === source && file.index === index,
    );
    if (position < 0) continue;
    text += note.slice(cursor, start) + referenceMarker(note.slice(start, end), position);
    if (time) {
      const interval =
        time.endMs === undefined
          ? `时间点 ${time.startMs} ms`
          : `片段 ${time.startMs}–${time.endMs} ms`;
      text += `（revision ${revision}，${interval}）`;
    }
    if (region) {
      const { x, y, width, height } = region;
      text += `（${time ? '按视频画面方向' : 'revision ' + revision + '，按原图显示方向'}，区域左上角 x=${percent(x)}、y=${percent(y)}，宽 ${percent(width)}、高 ${percent(height)}）`;
    }
    cursor = end;
  }
  return text + note.slice(cursor);
}

function formatFinalization({ finalized, finalAsset, finalAssetIndex }: Commit) {
  if (!finalized) return '';
  let text =
    finalAssetIndex === undefined
      ? '本轮稿件整体定稿。'
      : `已选定稿件文件 ${finalAssetIndex + 1}。`;
  if (finalAsset)
    text = `选定文件（本机共享原件只读，如需编辑请先另存副本）\n\n    ${JSON.stringify(finalAsset.name)}\n    ${finalAsset.path}`;
  return `${text}\n\n定稿不会自动完成任务，请按任务验收条件核对剩余工作。\n\n`;
}

function format(commit: Commit) {
  const revise =
    commit.revisionRequested ||
    (commit.action === 'commit' && commit.committedState['审核意见'] === '退回修改');
  const referenced = commit.referenceFiles ?? [];
  const otherFiles = commit.attachments?.filter(
    (_, index) => !referenced.some((file) => file.source === 'attachment' && file.index === index),
  );
  const verb = commit.finalized
    ? '已确认并采用'
    : revise
      ? '退回修改'
      : commit.action === 'dismiss'
        ? 'Dismissed'
        : 'Committed';
  return (
    `**${verb} ${commit.kind} — ${commit.title}** (${commit.cardId})\n\n` +
    formatFinalization(commit) +
    (revise
      ? `请根据审核意见修改原稿，使用 present_ui 重新送审。沿用原来的 ${commit.taskId ? 'task_id=' + commit.taskId + ' 和 ' : ''}card_id=${JSON.stringify(commit.cardId)}，并说明本轮修改内容。\n\n`
      : '') +
    `Submitted state\n\n    ${JSON.stringify(commit.committedState)}\n\n` +
    (commit.note ? `Note\n\n${formatNote(commit)}\n\n` : '') +
    (referenced.length
      ? `审核意见引用（共享原件只读，请勿原地修改。如需编辑，请先另存副本。）\n\n${referenced.map(({ label, source, index, name, path }, position) => `    ${referenceMarker(label, position)}（${source === 'asset' ? '稿件文件' : '审核意见附件'} ${index + 1}）→ ${JSON.stringify(name)}\n    ${path}`).join('\n\n')}\n\n`
      : '') +
    (otherFiles?.length
      ? `审核意见附件\n\n以下本机路径指向审核人提供的附件。共享原件只读，请勿原地修改。如需编辑，请先另存副本。\n\n${otherFiles.map(({ name, bytes, path }) => `    ${JSON.stringify(name)}（${bytes} 字节）\n    ${path}`).join('\n\n')}\n\n`
      : '') +
    `Commit ${commit.commitSeq} · ${commit.committedAt}`
  );
}

async function subscribe(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  sessionId: string,
  onReady: Ready,
  signal: AbortSignal,
) {
  const appended = new Set<string>();
  const sent = new Set<string>();
  for (const entry of ctx.sessionManager.getEntries()) {
    if (
      (entry.type !== 'custom' && entry.type !== 'custom_message') ||
      entry.customType !== customType
    )
      continue;
    const payload = entry.type === 'custom' ? entry.data : entry.details;
    if (
      isObject(payload) &&
      payload.sessionId === sessionId &&
      typeof payload.commitId === 'string'
    ) {
      (entry.type === 'custom' ? appended : sent).add(payload.commitId);
    }
  }
  let reported = false;
  while (!signal.aborted) {
    try {
      const info = await ensureDaemon();
      if (signal.aborted) return;
      onReady(boardUrl(info.localUrl, sessionId));
      for await (const event of events(info, sessionId, signal)) {
        if (signal.aborted || ctx.sessionManager.getSessionId() !== sessionId) return;
        if (event.event === 'session.summary') {
          const urls = new Map<number, string>();
          for (const item of event.data.items ?? []) {
            if (item.kind !== 'decision' || !item.taskId) continue;
            const id = item.taskId;
            urls.set(
              id,
              urls.has(id)
                ? info.localUrl + '/tasks?task=' + id + '#' + encodeURIComponent(sessionId)
                : info.localUrl + '/tasks?review=' + encodeURIComponent(item.uid),
            );
          }
          const results = new Map<number, string>();
          for (const id of event.data.resultTaskIds ?? [])
            results.set(
              id,
              info.localUrl + '/tasks?results=' + id + '#' + encodeURIComponent(sessionId),
            );
          onReady(boardUrl(info.localUrl, sessionId), urls, results);
          continue;
        }
        if (event.event !== 'card.committed') continue;
        const payload = event.data;
        if (payload.sessionId !== sessionId) continue;
        if (!appended.has(payload.commitId)) {
          pi.appendEntry(customType, payload);
          appended.add(payload.commitId);
        }
        if (!sent.has(payload.commitId)) {
          pi.sendMessage(
            { customType, content: format(payload), display: true, details: payload },
            { triggerTurn: true, deliverAs: 'followUp' },
          );
          sent.add(payload.commitId);
        }
        await call(info, `/api/commits/${payload.commitId}/ack`, {});
        reported = false;
      }
    } catch (error) {
      if (!signal.aborted) onReady(undefined);
      if (!signal.aborted && !reported && ctx.hasUI) {
        ctx.ui.notify(`Tasks Web reconnecting. ${String(error)}`, 'warning');
        reported = true;
      }
    }
    await delay(1000, undefined, { signal, ref: false }).catch(() => {});
  }
}

export function boardUrl(base: string, session: string) {
  return base + '/tasks#' + encodeURIComponent(session);
}

type Ready = (
  url: string | undefined,
  reviews?: ReadonlyMap<number, string>,
  results?: ReadonlyMap<number, string>,
) => void;
export function registerWeb(pi: ExtensionAPI, onReady: Ready) {
  let active:
    | { id: string; boardVersion?: number; controller: AbortController; ctx: ExtensionContext }
    | undefined;
  // Stamp before async daemon discovery. A newer event can supersede a queued snapshot.
  let version = 0;
  let writes = Promise.resolve();
  const unsubscribe = pi.events.on('pi-tasks:board', (data) => {
    const owner = active;
    if (!owner || !isObject(data) || data.sessionId !== owner.id) return;
    version = Math.max(
      version + 1,
      Math.round((performance.timeOrigin + performance.now()) * 1000),
    );
    owner.boardVersion = version;
    const snapshot = { ...data, version, taskScope: taskScope(owner.ctx) };
    writes = writes.then(async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        if (snapshot.version !== owner.boardVersion) return;
        try {
          await call(await ensureDaemon(), '/api/boards', snapshot);
          return;
        } catch (error) {
          if (attempt && active === owner && owner.ctx.hasUI)
            owner.ctx.ui.notify(`Tasks Web board sync failed. ${String(error)}`, 'warning');
        }
      }
    });
  });

  function detach() {
    active?.controller.abort();
    onReady(undefined);
    active = undefined;
  }
  function bind(_: unknown, ctx: ExtensionContext) {
    detach();
    const id = ctx.sessionManager.getSessionId();
    const controller = new AbortController();
    active = { id, ctx, controller };
    void subscribe(pi, ctx, id, onReady, controller.signal);
    pi.events.emit('pi-tasks:request', { sessionId: id });
  }
  pi.on('session_start', bind);
  pi.on('session_shutdown', () => {
    unsubscribe();
    detach();

    return writes;
  });

  pi.registerTool({
    name: 'present_ui',
    label: 'Present UI',
    description:
      'Publish or close a local briefing or decision. Returns a URL immediately. A later human submission wakes this session.',
    parameters,
    async execute(_callId, params, _signal, _onUpdate, ctx) {
      const sessionId = ctx.sessionManager.getSessionId();
      const {
        card_id: cardId,
        title,
        kind,
        summary_markdown: summaryMarkdown,
        html,
        script,
        action = 'publish',
      } = params;
      const initialState = decodeInitialState(params.initial_state);
      const links = decodeLinks(params.links);
      const input = {
        sessionId,
        sessionName: ctx.sessionManager.getSessionName(),
        cwd: ctx.cwd,
        gitRemote: origin(ctx.cwd),
        taskId: params.task_id,
        taskScope: taskScope(ctx),
        images: params.images,
        attachments: params.attachments,
        cardId,
        title,
        kind,
        summaryMarkdown,
        links,
        html,
        script,
        initialState,
        action,
      };
      validatePublication(input);
      if (!active) bind(undefined, ctx);
      const info = await ensureDaemon();
      const { uid, status } = await call<{ uid: string; status: string }>(
        info,
        '/api/cards',
        input,
        params.attachments?.length || params.images?.some((i) => i.path) ? 120000 : 5000,
      );
      const details = {
        status,
        cardId,
        uid,
        sessionId,
        kind,
        title,
        action,
        ...cardUrls(info, uid),
        summaryMarkdown,
      };
      return {
        content: [
          { type: 'text', text: `${title} (${status})\n${details.url}\n\n${summaryMarkdown}` },
        ],
        details,
      };
    },
  });
}
