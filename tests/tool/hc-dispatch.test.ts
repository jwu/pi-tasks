import type { ToolResultEvent } from '@earendil-works/pi-coding-agent';
import { expect, it } from 'vitest';
import { replayFromBranch } from '../../extensions/state/replay.ts';
import {
  commitState,
  getRenderState,
  setActiveRenderSession,
} from '../../extensions/state/store.ts';
import { EMPTY_STATE } from '../../extensions/state/state.ts';
import { applyTaskMutation } from '../../extensions/state/state-reducer.ts';
import { captureHcDispatch } from '../../extensions/tool/hc-dispatch.ts';
import { buildToolResult } from '../../extensions/tool/response-envelope.ts';

function launch(callId: string, name: string, taskId?: string, sent = true): ToolResultEvent {
  return {
    type: 'tool_result',
    toolName: 'hc_subagent',
    toolCallId: callId,
    isError: false,
    content: [],
    input: {
      name,
      task: `Brief for ${name}`,
      ...(taskId ? { labels: { 'pi-tasks.task-id': taskId } } : {}),
    },
    details: { terminal: { address: name, name }, first_message: { sent, started: sent } },
  };
}

it('collects native HC dispatches and attaches them atomically without changing acceptance status', () => {
  const created = applyTaskMutation(EMPTY_STATE, 'create', { subject: 'Verify migration' }).state;
  const failed = captureHcDispatch(created, launch('a', 'coder', '1', false))!;
  expect(failed.tasks[0].status).toBe('pending');
  const unassigned = captureHcDispatch(failed, launch('b', 'reviewer'))!;
  expect(captureHcDispatch(unassigned, launch('b', 'reviewer'))).toBeUndefined();
  expect(applyTaskMutation(unassigned, 'update', { id: 1, dispatchIds: [2, 99] }).state).toBe(
    unassigned,
  );
  const assigned = applyTaskMutation(unassigned, 'update', {
    id: 1,
    dispatchIds: [2],
    needYou: 'Choose legacy versions',
  }).state;
  const latest = captureHcDispatch(assigned, launch('c', 'tester', '1'))!;
  expect(latest.tasks[0]).toMatchObject({ status: 'need_you', needYou: 'Choose legacy versions' });
  commitState('lead', latest);
  setActiveRenderSession('lead');
  expect(getRenderState().tasks[0].activeForm).toBe(
    'Need you: Choose legacy versions · coder (coder) ×, reviewer (reviewer), tester (tester)',
  );
  const done = applyTaskMutation(latest, 'update', { id: 1, status: 'done' }).state;
  expect(done.tasks[0]).toMatchObject({ status: 'done' });
  expect(done.tasks[0].needYou).toBeUndefined();
  expect(done.hcDispatches?.map(({ taskId }) => taskId)).toEqual([1, 1, 1]);
});

it('restores earlier pi-tasks and local HC tasks without changing their associations', () => {
  const upstream = {
    type: 'custom',
    customType: 'pi-tasks-state',
    data: { tasks: [{ id: 1, subject: 'Earlier task', status: 'done' }], nextId: 2 },
  };
  const local = {
    type: 'custom',
    customType: 'pi-hc-tasks.change',
    data: {
      task: { id: 1, title: 'Check migration', status: 'need_you', note: 'Choose scope' },
      dispatches: [
        {
          id: 1,
          callId: 'dispatch',
          taskId: 1,
          address: 't1',
          summary: 'Check migration',
          delivery: 'started',
        },
      ],
    },
  };
  const replay = (...branch: unknown[]) =>
    replayFromBranch({ sessionManager: { getBranch: () => branch } });
  const migrated = replay(upstream, local);
  expect(migrated.tasks.map(({ id, subject }) => [id, subject])).toEqual([
    [1, 'Earlier task'],
    [2, 'Check migration'],
  ]);
  expect(migrated.hcDispatches?.[0].taskId).toBe(2);
  const persisted = buildToolResult('list', {}, migrated, {
    kind: 'list',
    includeDeleted: false,
  }).details;
  expect(replay(upstream, local, { ...upstream, data: persisted })).toEqual(migrated);
});
