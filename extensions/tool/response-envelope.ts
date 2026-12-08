import { selectTaskActivity } from '../state/selectors.ts';
import type { TaskState } from '../state/state.ts';
import type { Op } from '../state/state-reducer.ts';
import { deriveBlocks } from '../state/task-graph.ts';
import { sanitizeTerminalText } from './sanitize.ts';
import type { HcDispatch, Task, TaskAction, TaskDetails, TaskMutationParams } from './types.ts';

/**
 * Format a single task as a `[status] #id subject [(activeForm)] [⛓ #dep,…]`
 * line. Used by the `list` content branch only — the overlay and `/tasks`
 * formatting paths use `view/format.ts` for richer presentations.
 */
function formatListLine(t: Task, state: TaskState, workingHc?: ReadonlySet<string>): string {
  const block = t.blockedBy?.length ? ` ⛓ ${t.blockedBy.map((id) => `#${id}`).join(',')}` : '';
  const activity =
    t.status === 'working' || t.status === 'need_you'
      ? selectTaskActivity(state, t, workingHc)
      : undefined;
  const form = activity ? ` (${sanitizeTerminalText(activity)})` : '';
  return `[${t.status}] #${t.id} ${sanitizeTerminalText(t.subject)}${form}${block}`;
}

/**
 * Multi-line presentation for the `get` action. Order of rows is pinned by
 * pre-refactor `task.ts:354-376` — description, activeForm, blockedBy, blocks,
 * owner — so envelope-level snapshot tests stay byte-equivalent.
 */
function formatGetLines(task: Task, state: TaskState): string {
  const blocks = deriveBlocks(state.tasks).get(task.id) ?? [];
  const lines = [`#${task.id} [${task.status}] ${sanitizeTerminalText(task.subject)}`];
  if (task.description) lines.push(`  description: ${sanitizeTerminalText(task.description)}`);
  if (task.activeForm) lines.push(`  activeForm: ${sanitizeTerminalText(task.activeForm)}`);
  if (task.blockedBy?.length) {
    lines.push(`  blockedBy: ${task.blockedBy.map((id) => `#${id}`).join(', ')}`);
  }
  if (blocks.length) {
    lines.push(`  blocks: ${blocks.map((id) => `#${id}`).join(', ')}`);
  }
  if (task.owner) lines.push(`  owner: ${sanitizeTerminalText(task.owner)}`);
  if (task.needYou) lines.push(`  Need you: ${sanitizeTerminalText(task.needYou)}`);
  for (const dispatch of state.hcDispatches ?? []) {
    if (dispatch.taskId === task.id) lines.push(`  ${formatDispatch(dispatch)}`);
  }
  return lines.join('\n');
}

function formatDispatch(dispatch: HcDispatch): string {
  const name = dispatch.name
    ? `${sanitizeTerminalText(dispatch.name)} (${dispatch.address})`
    : dispatch.address;
  return `Dispatch #${dispatch.id} · ${name} · ${dispatch.delivery} · ${sanitizeTerminalText(dispatch.summary)}`;
}

/**
 * Pure formatter: `(op, state) → string`. Closed switch on `op.kind` —
 * adding a new `Op` variant fails to compile here until a branch is added.
 * The strings on each branch are byte-equivalent to pre-refactor `task.ts`
 * reducer output.
 */
export function formatContent(op: Op, state: TaskState, workingHc?: ReadonlySet<string>): string {
  switch (op.kind) {
    case 'create': {
      // Defensive — each `op.taskIds` entry resolves on the success path.
      return op.taskIds
        .map((id) => {
          const created = state.tasks.find((x) => x.id === id);
          if (!created) return `Created #${id}`;
          return `Created #${created.id}: ${sanitizeTerminalText(created.subject)} (pending)`;
        })
        .join('\n');
    }
    case 'update': {
      if (!op.changed) {
        return `No change: #${op.id} already matches the requested values (status: ${op.toStatus})`;
      }
      const transition =
        op.fromStatus !== op.toStatus ? ` (${op.fromStatus} → ${op.toStatus})` : '';
      return `Updated #${op.id}${transition}`;
    }
    case 'delete':
      return `Deleted #${op.id}: ${sanitizeTerminalText(op.subject)}`;
    case 'clear':
      return `Cleared ${op.count} tasks`;
    case 'list': {
      let view = state.tasks;
      if (!op.includeDeleted) view = view.filter((t) => t.status !== 'deleted');
      if (op.statusFilter) view = view.filter((t) => t.status === op.statusFilter);
      const lines = view.map((task) => formatListLine(task, state, workingHc));
      if (!op.statusFilter) {
        const liveIds = new Set(
          state.tasks.filter((task) => task.status !== 'deleted').map(({ id }) => id),
        );
        const unassigned = (state.hcDispatches ?? []).filter(
          ({ taskId }) => taskId === undefined || !liveIds.has(taskId),
        );
        if (unassigned.length)
          lines.push('Unassigned HC dispatches', ...unassigned.map(formatDispatch));
      }
      return lines.length ? lines.join('\n') : 'No tasks';
    }
    case 'get':
      return formatGetLines(op.task, state);
    case 'error':
      return `Error: ${op.message}`;
  }
}

/**
 * Build the LLM-facing tool envelope after the store has committed the
 * reducer's new state. `details` is the persistence + replay snapshot —
 * `state/replay.ts` consumes this exact shape on session lifecycle events.
 *
 * Mirrors `packages/rpiv-ask-user-question/tool/response-envelope.ts:13-47`.
 */
export function buildToolResult(
  action: TaskAction,
  params: TaskMutationParams,
  state: TaskState,
  op: Op,
  workingHc?: ReadonlySet<string>,
): { content: Array<{ type: 'text'; text: string }>; details: TaskDetails } {
  const text = formatContent(op, state, workingHc);
  const details: TaskDetails = {
    action,
    params: params as Record<string, unknown>,
    tasks: state.tasks,
    nextId: state.nextId,
    ...(state.hcDispatches?.length ? { hcDispatches: state.hcDispatches } : {}),
    ...(op.kind === 'error' ? { error: op.message } : {}),
  };
  return { content: [{ type: 'text', text }], details };
}
