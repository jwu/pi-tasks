import type { Task, TaskStatus } from '../tool/types.ts';
import { sanitizeTerminalText } from '../tool/sanitize.ts';
import type { TaskState } from './state.ts';

/** Tasks excluding deleted tombstones — the canonical "what's visible". */
export function selectVisibleTasks(state: TaskState): readonly Task[] {
  return state.tasks.filter((t) => t.status !== 'deleted');
}

const activityLength = 20;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function shortenActivity(value: string): string {
  const text = sanitizeTerminalText(value).trim();
  const characters = Array.from(graphemes.segment(text), ({ segment }) => segment);
  const ellipsis = '...';
  return characters.length > activityLength
    ? characters.slice(0, activityLength - ellipsis.length).join('') + ellipsis
    : text;
}

/** Feed the row suffix through the activity field without mutating saved tasks. */
export function projectTaskActivity(state: TaskState): Task[] {
  return state.tasks.map((task) => {
    if (task.status !== 'working' && task.status !== 'need_you') return task;
    const activity = selectTaskActivity(task);
    return activity === task.activeForm ? task : { ...task, activeForm: activity };
  });
}

export function selectTaskActivity(task: Task): string | undefined {
  if (task.status === 'need_you') {
    return task.needYou ? shortenActivity(task.needYou) : undefined;
  }
  const team = Object.entries(task.agentActivity ?? {})
    .map(([address, activity]) => [address, shortenActivity(activity)] as const)
    .filter(([, activity]) => activity)
    .map(([address, activity]) => `${address}: ${activity}`)
    .join(', ');
  return team || task.activeForm;
}

/**
 * Group visible tasks by status. Iteration order at the call site uses
 * (`done`, `inProgress`, `pending`) to match the `/tasks` header part
 * order pinned by `task.command.test.ts`.
 */
export interface TasksByStatus {
  pending: readonly Task[];
  inProgress: readonly Task[];
  needYou: readonly Task[];
  done: readonly Task[];
}
export function selectTasksByStatus(state: TaskState): TasksByStatus {
  const visible = selectVisibleTasks(state);
  return {
    pending: visible.filter((t) => t.status === 'pending'),
    inProgress: visible.filter((t) => t.status === 'working'),
    needYou: visible.filter((t) => t.status === 'need_you'),
    done: visible.filter((t) => t.status === 'done'),
  };
}

/** Total counts for the overlay heading (`Tasks (n/m)`) and `/tasks` header. */
export interface TaskCounts {
  total: number;
  pending: number;
  inProgress: number;
  needYou: number;
  done: number;
}
export function selectTaskCounts(state: TaskState): TaskCounts {
  const groups = selectTasksByStatus(state);
  return {
    total:
      groups.pending.length + groups.inProgress.length + groups.needYou.length + groups.done.length,
    needYou: groups.needYou.length,
    pending: groups.pending.length,
    inProgress: groups.inProgress.length,
    done: groups.done.length,
  };
}

/**
 * Whether any visible task carries a `blockedBy` reference. The overlay uses
 * this to gate the `#id` prefix on per-task rows — without at least one
 * `⛓ #N` suffix, the per-row id has no anchor.
 */
export function selectShowTaskIds(state: TaskState): boolean {
  return selectVisibleTasks(state).some((t) => t.blockedBy?.length || t.needYou);
}

/**
 * Resolve a task's subject by id from the live state for renderCall's
 * accent label. `undefined` when the id is unknown — caller falls back to
 * `#id` plain rendering.
 */
export function selectTaskSubjectById(state: TaskState, id: number): string | undefined {
  return state.tasks.find((t) => t.id === id)?.subject;
}

/**
 * Overlay layout decision. Encapsulates the "drop done first, then
 * truncate non-done tail" rule. `budget` is the body-slot count (caller passes
 * `getMaxWidgetLines() - 1` to reserve the heading row); on overflow the
 * selector reserves one more slot internally for the summary row. Returns
 * the visible task slice plus the overflow summary parts.
 */
export interface OverlayLayout {
  visible: readonly Task[];
  hiddenCompleted: number;
  truncatedTail: number;
}
export function selectOverlayLayout(state: TaskState, budget: number): OverlayLayout {
  const visibleTasks = selectVisibleTasks(state);
  const all = [
    ...visibleTasks.filter((t) => t.status === 'need_you'),
    ...visibleTasks.filter((t) => t.status !== 'need_you'),
  ];
  if (all.length <= budget) {
    return { visible: all, hiddenCompleted: 0, truncatedTail: 0 };
  }
  const innerBudget = budget - 1;
  const nonCompleted = all.filter((t) => t.status !== 'done');
  const totalCompleted = all.length - nonCompleted.length;
  if (nonCompleted.length <= innerBudget) {
    const kept = new Set<Task>(nonCompleted);
    for (const t of all) {
      if (kept.size >= innerBudget) break;
      if (t.status === 'done') kept.add(t);
    }
    const visible = all.filter((t) => kept.has(t));
    const shownCompleted = visible.filter((t) => t.status === 'done').length;
    return { visible, hiddenCompleted: totalCompleted - shownCompleted, truncatedTail: 0 };
  }
  const visible = nonCompleted.slice(0, innerBudget);
  const truncatedTail = nonCompleted.length - innerBudget;
  return { visible, hiddenCompleted: totalCompleted, truncatedTail };
}

/**
 * Helper: whether any visible task is `pending` or `working`. The overlay
 * uses this to pick the heading icon (`accent`+`●` vs `dim`+`○`).
 */
export function selectHasActive(state: TaskState): boolean {
  return selectVisibleTasks(state).some((t) => ACTIVE_STATUSES.has(t.status));
}

export const ACTIVE_STATUSES: ReadonlySet<TaskStatus> = new Set(['pending', 'working', 'need_you']);
