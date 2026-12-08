import {
  STATE_ENTRY_TYPE,
  TASK_STATUSES,
  TOOL_NAME,
  type HcDispatch,
  type Task,
  type TaskDetails,
} from '../tool/types.ts';
import { EMPTY_STATE, type TaskState } from './state.ts';

const LEGACY_STATE_ENTRY_TYPE = 'rpiv-todo-state';
const LEGACY_TOOL_NAME = 'todo';
type StoredTask = Omit<Task, 'status'> & { status: Task['status'] | 'in_progress' | 'completed' };
type StoredTaskDetails = Omit<TaskDetails, 'tasks'> & { tasks: StoredTask[] };
const STORED_STATUSES: ReadonlySet<unknown> = new Set([
  ...TASK_STATUSES,
  'in_progress',
  'completed',
]);

const optional = (value: unknown, valid: (v: unknown) => boolean): boolean =>
  value === undefined || valid(value);
const isString = (v: unknown): boolean => typeof v === 'string';

function isTask(value: unknown): value is StoredTask {
  if (!value || typeof value !== 'object') return false;
  const t = value as Record<string, unknown>;
  return (
    Number.isSafeInteger(t.id) &&
    typeof t.subject === 'string' &&
    STORED_STATUSES.has(t.status) &&
    optional(t.description, isString) &&
    optional(t.activeForm, isString) &&
    optional(
      t.agentActivity,
      (v) =>
        typeof v === 'object' &&
        v !== null &&
        !Array.isArray(v) &&
        Object.entries(v).every(
          ([address, activity]) => /^[a-zA-Z0-9_-]+$/.test(address) && isString(activity),
        ),
    ) &&
    optional(t.owner, isString) &&
    optional(t.needYou, isString) &&
    optional(t.blockedBy, (v) => Array.isArray(v) && v.every((id) => Number.isSafeInteger(id))) &&
    optional(t.metadata, (v) => typeof v === 'object' && v !== null)
  );
}

function isHcDispatch(value: unknown): value is HcDispatch {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return (
    Number.isSafeInteger(item.id) &&
    typeof item.callId === 'string' &&
    typeof item.address === 'string' &&
    /^[a-zA-Z0-9_-]+$/.test(item.address) &&
    typeof item.summary === 'string' &&
    optional(item.name, isString) &&
    optional(item.taskId, Number.isSafeInteger) &&
    (item.delivery === 'started' || item.delivery === 'failed' || item.delivery === 'unconfirmed')
  );
}

/**
 * Discriminator for `details` envelopes that match the persisted `TaskDetails`
 * shape, down to every task. Defensive — a snapshot from an older or corrupt
 * session (e.g. a `tasks[]` another extension truncated with a marker string)
 * is skipped whole, so replay keeps the last valid one.
 */
export function isTaskDetails(value: unknown): value is StoredTaskDetails {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    Array.isArray(v.tasks) &&
    v.tasks.every(isTask) &&
    Number.isSafeInteger(v.nextId) &&
    optional(v.hcDispatches, (entries) => Array.isArray(entries) && entries.every(isHcDispatch))
  );
}

export function restoreTask({ status, needYou, ...task }: StoredTask): Task {
  if (status === 'need_you' || (status === 'in_progress' && needYou?.trim())) {
    return { ...task, status: 'need_you', needYou: needYou?.trim() || 'Waiting for user input' };
  }
  return {
    ...task,
    status: status === 'in_progress' ? 'working' : status === 'completed' ? 'done' : status,
  };
}

/** Fresh `TaskState` from a persisted snapshot with current task statuses. */
function stateOf(details: StoredTaskDetails): TaskState {
  return {
    tasks: details.tasks.map(restoreTask),
    nextId: details.nextId,
    ...(details.hcDispatches
      ? { hcDispatches: details.hcDispatches.map((item) => ({ ...item })) }
      : {}),
  };
}

/**
 * Walk the current branch in chronological order and return the last persisted
 * snapshot (last-write-wins). Two sources carry the same `TaskDetails` shape:
 *
 * - `custom` entries with the current or previous task snapshot key. Written by `task.ts` for every
 *   state-changing call, including calls made through another tool
 *   (`ctx.executeTool`, e.g. codemode) that never land as a `toolResult`.
 * - `toolResult` messages from the current or previous task tool — the `details` envelope.
 *
 * Once the branch carries any state entry, state entries are authoritative:
 * they are appended at commit time for every change, so a `toolResult`
 * snapshot can only repeat or predate them. Branches with no state entry
 * (sessions written before entries existed) replay from `toolResult` snapshots.
 * When neither exists, returns `EMPTY_STATE`.
 *
 * Pure of module state — `index.ts` writes the returned snapshot into the
 * store after this returns. The function explicitly does NOT touch the store
 * cell.
 */
type LegacyTask = { id: number; title: string; status: string; note?: string };

function includeLegacy(
  state: TaskState,
  tasks: Map<number, LegacyTask>,
  dispatches: Map<number, HcDispatch>,
): TaskState {
  if (!tasks.size && !dispatches.size) return state;
  const next = { ...state, tasks: [...state.tasks] };
  const remapped = new Map<number, number>();
  for (const task of tasks.values()) {
    const id = next.tasks.some((item) => item.id === task.id) ? next.nextId : task.id;
    next.nextId = Math.max(next.nextId, id + 1);
    remapped.set(task.id, id);
    const status =
      task.status === 'need_you' ||
      task.status === 'working' ||
      task.status === 'done' ||
      task.status === 'deleted'
        ? task.status
        : 'pending';
    next.tasks.push({
      id,
      subject: task.title,
      status,
      ...(task.status === 'need_you'
        ? { needYou: task.note || 'Waiting for user input' }
        : task.note
          ? { description: task.note }
          : {}),
    });
  }
  if (dispatches.size) {
    const prior = state.hcDispatches ?? [];
    const firstId = (prior.at(-1)?.id ?? 0) + 1;
    next.hcDispatches = [
      ...prior,
      ...[...dispatches.values()].map((dispatch, i) => ({
        ...dispatch,
        id: firstId + i,
        taskId: dispatch.taskId === undefined ? undefined : remapped.get(dispatch.taskId),
      })),
    ];
  }
  return next;
}

export function replayFromBranch(ctx: {
  sessionManager: { getBranch(): Iterable<unknown> };
}): TaskState {
  const legacyTasks = new Map<number, LegacyTask>();
  const legacyDispatches = new Map<number, HcDispatch>();
  let fromEntries: TaskState | undefined;
  let fromToolResults: TaskState | undefined;
  for (const entry of ctx.sessionManager.getBranch()) {
    const e = entry as {
      type?: string;
      customType?: string;
      data?: unknown;
      message?: { role?: string; toolName?: string; details?: unknown };
    };
    if (e.type === 'custom') {
      if (
        (e.customType === STATE_ENTRY_TYPE || e.customType === LEGACY_STATE_ENTRY_TYPE) &&
        isTaskDetails(e.data)
      ) {
        fromEntries = stateOf(e.data);
        legacyTasks.clear();
        legacyDispatches.clear();
      } else if (e.customType === 'pi-hc-tasks.change') {
        const change = e.data as { task?: LegacyTask; dispatches?: HcDispatch[] } | undefined;
        const task = change?.task;
        if (task && Number.isSafeInteger(task.id) && typeof task.title === 'string')
          legacyTasks.set(task.id, task);
        for (const dispatch of Array.isArray(change?.dispatches) ? change.dispatches : []) {
          if (isHcDispatch(dispatch)) legacyDispatches.set(dispatch.id, dispatch);
        }
      }
      continue;
    }
    if (e.type !== 'message') continue;
    const msg = e.message;
    if (
      msg?.role !== 'toolResult' ||
      (msg.toolName !== TOOL_NAME && msg.toolName !== LEGACY_TOOL_NAME)
    )
      continue;
    if (!isTaskDetails(msg.details)) continue;
    fromToolResults = stateOf(msg.details);
  }
  return includeLegacy(
    fromEntries ?? fromToolResults ?? { tasks: [...EMPTY_STATE.tasks], nextId: EMPTY_STATE.nextId },
    legacyTasks,
    legacyDispatches,
  );
}
