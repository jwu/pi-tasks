/**
 * task tool + /tasks command — thin registration shell.
 *
 * Tool/command identity, schema, types, reducer, store, replay, response
 * envelope, selectors, and view formatters live in the layered modules under
 * `tool/`, `state/`, and `view/`. This file is the package-root registration
 * surface — it mirrors `packages/rpiv-ask-user-question/ask-user-question.ts`
 * which keeps the tool registration at the package root.
 *
 * Public re-exports below preserve the package-root import surface so that
 * `index.ts`, `task-overlay.ts`, and the global `test/setup.ts` `beforeEach`
 * continue to import from `./task.js`.
 */

import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { loadConfig, validateGuidanceFields } from './config.ts';
import { formatStatusLabel, t } from './state/i18n-bridge.ts';
import {
  projectTaskActivity,
  selectTasksByStatus,
  selectTaskCounts,
  selectVisibleTasks,
} from './state/selectors.ts';
import { applyTaskMutation, changesState } from './state/state-reducer.ts';
import { commitState, getRenderState, getState, sid } from './state/store.ts';
import { prepareTaskArguments } from './tool/normalize-params.ts';
import { buildToolResult } from './tool/response-envelope.ts';
import {
  COMMAND_NAME,
  ERR_REQUIRES_INTERACTIVE,
  MSG_NO_TASKS,
  STATE_ENTRY_TYPE,
  type TaskMutationParams,
  TOOL_LABEL,
  TOOL_NAME,
  TaskParamsSchema,
} from './tool/types.ts';
import { formatCommandTaskLine, renderTaskCall, renderTaskResult } from './view/format.ts';

// English fallbacks for localized /tasks section headers — the box-drawing
// decoration is part of the localized string so translators can adjust spacing.
const SECTION_NEED_YOU = '── Need you ──';
const SECTION_PENDING = '── Pending ──';
const SECTION_IN_PROGRESS = '── Working ──';
const SECTION_COMPLETED = '── Done ──';

// ---------------------------------------------------------------------------
// Public re-exports — existing consumers (overlay, tests, index.ts) keep
// importing from `./task.js`. New code may opt into deeper imports.
// ---------------------------------------------------------------------------

export { isTransitionValid } from './state/invariants.ts';
export { applyTaskMutation } from './state/state-reducer.ts';
export { __resetState, getNextId, getTasks, setActiveRenderSession, sid } from './state/store.ts';
export { deriveBlocks, detectCycle } from './state/task-graph.ts';
export type { Task, TaskAction, TaskDetails, TaskStatus } from './tool/types.ts';
export { TOOL_NAME } from './tool/types.ts';

// ---------------------------------------------------------------------------
// Tool registration
// ---------------------------------------------------------------------------

export const DEFAULT_PROMPT_SNIPPET =
  'Manage a task list of verifiable outcomes, dependencies, and HC assignees';
export const DEFAULT_PROMPT_GUIDELINES: string[] = [
  'Use `task` for complex work with 3+ steps, when the user gives you a list of tasks, or when new instructions change separate deliverables. Skip it for trivial work and purely conversational requests.',
  'Create one task per independently verifiable outcome. Record the intended result, relevant scope, and acceptance evidence in description. Combine implementation, review, verification, and retry dispatches for the same outcome under one task; split only when outcomes can be delivered or verified independently.',
  'Reuse or update an existing task when the work still serves its outcome. If more work is needed on a completed outcome, reopen the task with status working and keep its ID. Create a new task when a new outcome needs independent tracking.',
  'Mark a task working before starting work. Set activeForm to a short phrase naming the concrete step underway (e.g. “testing legacy saves” or “正在验证旧存档”) and update it when the step changes. Independent tasks can run in parallel. Use task update with agentActivity to record short actions by subagent address when they report progress. Supply the full set of actions to display, and clear it with {} when using activeForm again. Mark a task done as soon as the lead has verified its acceptance criteria.',
  'Use the orchestration tools directly to dispatch or message subagents. The task board observes HC launches and renewals. Link a launch with labels: {"pi-tasks.task-id": "1"}, or start a launch or renewal brief with "[hc-task:1]", using the matching task ID. Use the same ID for all dispatches serving that outcome. Use task list to find unassigned dispatches, task update with dispatchIds to attach them, and task get to review the linked attempts.',
  'Before asking the user to accept an outcome, resolve a disagreement, choose a name or scope, or approve a next step for a tracked task, first update that task to need_you and put a short, actionable request in needYou (e.g. “Choose save formats”). Keep the request within 20 characters when possible. The UI shows a 20-character preview and task get shows the full request. Do this before calling ask_user or asking in chat, including when ending a turn with a handoff for acceptance. Writing “waiting for the user” in activeForm or description leaves the status unchanged.',
  'For a new task that immediately needs a decision, call create without status or needYou, then call update with the returned id and needYou before presenting the options. For example, {"action":"update","id":3,"needYou":"Choose the name to use for the save migration"} enters need_you. Keep the task in need_you across unrelated reports or turns until the user resolves the request. After their answer, move it to working if work continues or done if the outcome was accepted. A child report does not establish acceptance.',
  'Task statuses are pending, working, need_you, done, and deleted. Use blockedBy for dependencies on other tasks.',
  'To change a task\'s status, call update with the task id and the target status, e.g. {"action":"update","id":3,"status":"done"} or {"action":"update","id":3,"status":"working","activeForm":"writing tests"}. status is the field that changes the task; an update without a mutable field (status or another) is rejected.',
  'Use blockedBy to express dependencies (A is blocked by B). On create, pass blockedBy as the initial set. On update, use addBlockedBy / removeBlockedBy (additive merge — do not resend the full array). Cycles are rejected.',
  'To create several independent tasks at once, pass create with tasks: [{subject}, ...]. Do not also pass subject. tasks[] cannot blockedBy each other (ids do not exist until the call commits); create the prerequisite first, then the dependent with blockedBy. Dependency chains stay single-create.',
  'list hides tombstoned (deleted) tasks by default; pass includeDeleted:true to see them. Pass status to filter by a single status.',
  "Choose the subject in this order: a GitHub issue tracking the outcome ('Issue #<number> <GitHub title>'), then a GitHub pull request tracking it ('PR #<number> <GitHub title>'), then a short, verb-led task title. Use the issue title when the PR implements or closes the issue. Use the PR title for work specific to that PR. Use the original GitHub title from available context. If a higher-priority reference becomes known later, update the existing subject and keep its ID and dispatches. Write ordinary subjects, activeForm, and needYou in the language of the user’s request unless they specify a preference.",
];

export function registerTaskTool(
  pi: ExtensionAPI,
  publish?: (ctx: ExtensionContext) => void,
): void {
  const guidance = validateGuidanceFields(loadConfig().guidance);
  pi.registerTool({
    name: TOOL_NAME,
    label: TOOL_LABEL,
    description:
      'Track independently verifiable work. Actions: create (one task or several via tasks[]), update (fields, status, blockers, needYou, agentActivity, or HC dispatchIds), list, get, delete, and clear. Before requesting a user decision, ruling, approval, or acceptance, set the corresponding task to need_you and write the exact request in needYou. Use dispatchIds to link observed HC dispatches to a task. Update progress and acceptance as the lead verifies results.',
    promptSnippet: guidance.promptSnippet ?? DEFAULT_PROMPT_SNIPPET,
    promptGuidelines: guidance.promptGuidelines ?? DEFAULT_PROMPT_GUIDELINES,
    parameters: TaskParamsSchema,
    // Undo a double-encoded tasks[] before Pi validates it (#244 shape).
    prepareArguments: prepareTaskArguments,

    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const result = applyTaskMutation(
        getState(sid(ctx)),
        params.action,
        params as TaskMutationParams,
      );
      commitState(sid(ctx), result.state);
      const toolResult = buildToolResult(
        params.action,
        params as TaskMutationParams,
        result.state,
        result.op,
      );
      // Persist the snapshot as a custom entry on the calling session's branch, however the
      // tool was reached: a call made through another tool (`ctx.executeTool`, e.g. codemode)
      // never lands as a standalone `toolResult`, so its `details` alone would not survive
      // replay. Pi's own codemode persists its `store()` the same way.
      if (changesState(result.op)) {
        pi.appendEntry(STATE_ENTRY_TYPE, toolResult.details);
        publish?.(ctx);
      }
      return toolResult;
    },

    // renderCall reflects the FOREGROUND slot, not the calling session's. Pi's
    // `ToolRenderContext` carries no session identity (no sessionManager/sessionId),
    // so this ctx-less hook cannot re-key by caller. For the foreground session's
    // own transcript that is exactly right. A detached/child call rendered in the
    // lane-transcript viewer whose task lives only in the child's slot misses the
    // foreground lookup and falls back to `#<id>` (see renderTaskCall). That is the
    // safe outcome: per-session ids restart at 1, so searching sibling slots could
    // surface the WRONG subject — the `#<id>` fallback is intentional, not a gap.
    renderCall(args, theme, _context) {
      return renderTaskCall(args as never, theme, getRenderState());
    },

    renderResult(result, _opts, theme, context) {
      return renderTaskResult(result, theme, context?.isError);
    },
  });
}

// ---------------------------------------------------------------------------
// /tasks slash command
// ---------------------------------------------------------------------------

export function registerTasksCommand(pi: ExtensionAPI, getUrl?: () => string | undefined): void {
  pi.registerCommand(COMMAND_NAME, {
    description: 'Show all tasks on the current branch, grouped by status',
    handler: async (_args, ctx) => {
      if (!ctx.hasUI) {
        ctx.ui.notify(t('command.requires_interactive', ERR_REQUIRES_INTERACTIVE), 'error');
        return;
      }
      if (_args?.trim() === 'web') {
        const url = getUrl?.();
        ctx.ui.notify(
          url ?? 'Tasks Web is disabled or still connecting.',
          url ? 'info' : 'warning',
        );
        return;
      }
      const state = getState(sid(ctx));
      const visible = selectVisibleTasks(state);
      if (visible.length === 0) {
        ctx.ui.notify(t('command.no_tasks', MSG_NO_TASKS), 'info');
        return;
      }
      const groups = selectTasksByStatus({
        ...state,
        tasks: projectTaskActivity(state),
      });
      const counts = selectTaskCounts(state);

      const header: string[] = [];
      if (counts.needYou > 0) header.push(`${counts.needYou} ${formatStatusLabel('need_you')}`);
      if (counts.done > 0)
        header.push(`${counts.done}/${counts.total} ${formatStatusLabel('done')}`);
      if (counts.inProgress > 0)
        header.push(`${counts.inProgress} ${formatStatusLabel('working')}`);
      if (counts.pending > 0) header.push(`${counts.pending} ${formatStatusLabel('pending')}`);

      const lines: string[] = [header.join(' · ')];
      if (groups.needYou.length > 0) {
        lines.push(t('command.section.need_you', SECTION_NEED_YOU));
        for (const task of groups.needYou) lines.push(formatCommandTaskLine(task));
      }
      if (groups.pending.length > 0) {
        lines.push(t('command.section.pending', SECTION_PENDING));
        for (const task of groups.pending) lines.push(formatCommandTaskLine(task));
      }
      if (groups.inProgress.length > 0) {
        lines.push(t('command.section.working', SECTION_IN_PROGRESS));
        for (const task of groups.inProgress) lines.push(formatCommandTaskLine(task));
      }
      if (groups.done.length > 0) {
        lines.push(t('command.section.done', SECTION_COMPLETED));
        for (const task of groups.done) lines.push(formatCommandTaskLine(task));
      }

      ctx.ui.notify(lines.join('\n'), 'info');
    },
  });
}
