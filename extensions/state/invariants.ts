import type { TaskStatus } from '../tool/types.ts';

/**
 * Allowed forward transitions per source status. `done` is one-way to
 * `deleted` (never back to `working`); `deleted` is terminal.
 *
 * Idempotent same→same is checked separately in `isTransitionValid` so this
 * table only enumerates actual transitions.
 */
export const VALID_TRANSITIONS: Record<TaskStatus, ReadonlySet<TaskStatus>> = {
  pending: new Set(['working', 'need_you', 'done', 'deleted']),
  working: new Set(['pending', 'need_you', 'done', 'deleted']),
  need_you: new Set(['working', 'done', 'deleted']),
  done: new Set(['deleted']),
  deleted: new Set(),
};

export function isTransitionValid(from: TaskStatus, to: TaskStatus): boolean {
  if (from === to) return true;
  return VALID_TRANSITIONS[from].has(to);
}
