import type { TaskStatus } from '../tool/types.ts';

/**
 * Allowed transitions per source status. A completed task can be reopened
 * as `working`. `deleted` is terminal.
 *
 * Idempotent same→same is checked separately in `isTransitionValid` so this
 * table only enumerates actual transitions.
 */
export const VALID_TRANSITIONS: Record<TaskStatus, ReadonlySet<TaskStatus>> = {
  pending: new Set(['working', 'need_you', 'done', 'deleted']),
  working: new Set(['pending', 'need_you', 'done', 'deleted']),
  need_you: new Set(['pending', 'working', 'done', 'deleted']),
  done: new Set(['working', 'deleted']),
  deleted: new Set(),
};

export function isTransitionValid(from: TaskStatus, to: TaskStatus): boolean {
  if (from === to) return true;
  return VALID_TRANSITIONS[from].has(to);
}
