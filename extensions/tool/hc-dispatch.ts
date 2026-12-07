import type { ExtensionAPI, ToolResultEvent } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { TaskState } from '../state/state.ts';
import { commitState, getState, sid } from '../state/store.ts';
import { sanitizeTerminalText } from './sanitize.ts';
import { STATE_ENTRY_TYPE, type HcDispatch } from './types.ts';

const dispatchLabel = 'pi-tasks.task-id';
const markerPattern = /^\[hc-task:([1-9]\d*)\](?=\s|$)/;
const addressPattern = /^[a-zA-Z0-9_-]+$/;

export function isHcDispatchTool(name: string): name is 'hc_subagent' | 'hc_renew' {
  return name === 'hc_subagent' || name === 'hc_renew';
}

export function captureHcDispatch(
  state: TaskState,
  event: ToolResultEvent,
  taskId?: number,
): TaskState | undefined {
  if (!isHcDispatchTool(event.toolName)) return;
  const details = event.details as
    | {
        terminal?: { address?: unknown; name?: unknown };
        first_message?: { sent?: boolean | null; started?: boolean | null };
      }
    | undefined;
  const address = details?.terminal?.address;
  if (typeof address !== 'string' || !addressPattern.test(address)) return;
  const prior = state.hcDispatches ?? [];
  if (prior.some(({ callId }) => callId === event.toolCallId)) return;

  const instruction = typeof event.input.task === 'string' ? event.input.task.trim() : '';
  const marker = markerPattern.exec(instruction);
  const labels = event.input.labels as Record<string, unknown> | undefined;
  const id =
    taskId ?? Number(labels?.[dispatchLabel] ?? labels?.['pi-tasks.todo-id'] ?? marker?.[1]);
  const task = state.tasks.find((item) => item.id === id && item.status !== 'deleted');
  const name =
    details?.terminal?.name ??
    event.input.name ??
    prior.findLast((item) => item.address === address)?.name;
  const firstMessage = details?.first_message;
  const delivery =
    firstMessage?.sent === false
      ? 'failed'
      : firstMessage?.sent === true && firstMessage.started === true
        ? 'started'
        : 'unconfirmed';
  const dispatch: HcDispatch = {
    id: (prior.at(-1)?.id ?? 0) + 1,
    callId: event.toolCallId,
    taskId: task?.id,
    address,
    name: typeof name === 'string' ? sanitizeTerminalText(name) : undefined,
    summary: sanitizeTerminalText(
      instruction
        .slice(marker?.[0].length ?? 0)
        .trimStart()
        .split(/\r?\n/, 1)[0] ?? '',
    ).slice(0, 160),
    delivery,
  };
  const tasks =
    task?.status === 'pending' && delivery === 'started'
      ? state.tasks.map((item) => (item === task ? { ...item, status: 'working' as const } : item))
      : state.tasks;
  return { ...state, tasks, hcDispatches: [...prior, dispatch] };
}

export function registerHcDispatch(pi: ExtensionAPI): void {
  const linkedCalls = new Map<string, Map<string, number>>();
  pi.on('tool_result', (event, ctx) => {
    if (event.toolName === 'task' && event.input.action === 'clear' && !event.isError) {
      linkedCalls.delete(sid(ctx));
      return;
    }
    if (!isHcDispatchTool(event.toolName)) return;
    const session = sid(ctx);
    const taskId =
      event.parentToolCallId === undefined
        ? undefined
        : linkedCalls.get(session)?.get(event.parentToolCallId);
    const next = captureHcDispatch(getState(session), event, taskId);
    if (!next) return;
    pi.appendEntry(STATE_ENTRY_TYPE, { action: 'list', params: {}, ...next });
    commitState(session, next);
  });

  pi.registerTool({
    name: 'task_dispatch',
    label: 'Dispatch HC subagent',
    description:
      'Start or renew an HC subagent, optionally attaching this dispatch to an existing task by taskId. Use name to launch a new child or target to renew a child.',
    promptSnippet: 'Dispatch an HC subagent with an optional task ID',
    reachesTools: ({ target }) => [target ? 'hc_renew' : 'hc_subagent'],
    parameters: Type.Object({
      taskId: Type.Optional(
        Type.Integer({
          minimum: 1,
          description:
            'Existing task ID. Reuse the same ID for parallel agents, reviews, or retry rounds serving the same outcome. Omit for standalone dispatches.',
        }),
      ),
      name: Type.Optional(
        Type.String({
          pattern: '^[a-z0-9_-]{1,32}$',
          description: 'Name of a new HC subagent. Supply name or target.',
        }),
      ),
      target: Type.Optional(
        Type.String({
          pattern: addressPattern.source,
          description: 'Address of an existing direct HC child to renew. Supply target or name.',
        }),
      ),
      task: Type.String({
        minLength: 1,
        maxLength: 16_000,
        description:
          'Self-contained brief for this subagent, including its scope and the evidence to report.',
      }),
      agent: Type.Optional(
        Type.String({ minLength: 1, description: 'Agent profile for a new child.' }),
      ),
      model: Type.Optional(Type.String({ description: 'Model for a new child.' })),
      cwd: Type.Optional(Type.String({ description: 'Working directory for a new child.' })),
      tab: Type.Optional(
        Type.Unsafe<'hidden' | 'new' | 'shared' | 'self'>({
          type: 'string',
          enum: ['hidden', 'new', 'shared', 'self'],
          description: 'Herdr tab placement for a new child.',
        }),
      ),
      labels: Type.Optional(
        Type.Record(Type.String(), Type.String(), {
          description: 'Extra Herdr labels for a new child.',
        }),
      ),
    }),
    async execute(id, { taskId, name, target, task, ...launchOptions }, signal, onUpdate, ctx) {
      if (Boolean(name) === Boolean(target))
        throw new Error('Supply exactly one of name or target.');
      if (target && Object.values(launchOptions).some((value) => value !== undefined)) {
        throw new Error('agent, model, cwd, tab, and labels apply to a new child only.');
      }
      const session = sid(ctx);
      let calls: Map<string, number> | undefined;
      if (taskId !== undefined) {
        const task = getState(session).tasks.find(({ id }) => id === taskId);
        if (!task || task.status === 'deleted')
          throw new Error(`No task #${taskId} on this branch.`);
        calls = linkedCalls.get(session) ?? new Map();
        calls.set(id, taskId);
        linkedCalls.set(session, calls);
      }
      try {
        const { result, isError } = await ctx.executeTool(
          target ? 'hc_renew' : 'hc_subagent',
          target ? { target, task } : { ...launchOptions, name, task },
          { signal, onUpdate },
        );
        return { ...result, isError };
      } finally {
        calls?.delete(id);
        if (calls?.size === 0 && linkedCalls.get(session) === calls) linkedCalls.delete(session);
      }
    },
  });
}
