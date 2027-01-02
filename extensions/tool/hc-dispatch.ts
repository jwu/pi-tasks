import type {
  ExtensionAPI,
  ExtensionContext,
  ToolResultEvent,
} from '@earendil-works/pi-coding-agent';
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

export function captureHcDispatch(state: TaskState, event: ToolResultEvent): TaskState | undefined {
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
  const id = Number(labels?.[dispatchLabel] ?? labels?.['pi-tasks.todo-id'] ?? marker?.[1]);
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
  return { ...state, hcDispatches: [...prior, dispatch] };
}

export function registerHcDispatchObserver(
  pi: ExtensionAPI,
  publish?: (ctx: ExtensionContext) => void,
): void {
  pi.on('tool_result', (event, ctx) => {
    if (!isHcDispatchTool(event.toolName)) return;
    const session = sid(ctx);
    const next = captureHcDispatch(getState(session), event);
    if (!next) return;
    pi.appendEntry(STATE_ENTRY_TYPE, { action: 'list', params: {}, ...next });
    commitState(session, next);
    publish?.(ctx);
  });
}
