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
  expect(getRenderState().tasks[0].activeForm).toBe('Choose legacy ver...');
  const done = applyTaskMutation(latest, 'update', { id: 1, status: 'done' }).state;
  expect(done.tasks[0]).toMatchObject({ status: 'done' });
  expect(done.tasks[0].needYou).toBeUndefined();
  expect(done.hcDispatches?.map(({ taskId }) => taskId)).toEqual([1, 1, 1]);
});

it('displays explicitly recorded actions and falls back to activeForm when cleared', () => {
  const created = applyTaskMutation(EMPTY_STATE, 'create', {
    subject: 'Issue #22 Fix migration',
    activeForm: 'reviewing the patch',
  }).state;
  const observed = captureHcDispatch(created, launch('a', 't3c1', '1'))!;
  expect(observed.tasks).toBe(created.tasks);
  expect(observed.tasks[0].status).toBe('pending');

  const activities = { t3c1: '读'.repeat(16) + '👩‍💻开始写完', t3r5: 'Run checks' };
  const working = applyTaskMutation(observed, 'update', {
    id: 1,
    status: 'working',
    agentActivity: activities,
  }).state;
  commitState('lead', working);
  setActiveRenderSession('lead');

  const activity = 't3c1: ' + '读'.repeat(16) + '👩‍💻..., t3r5: Run checks';
  expect(getRenderState().tasks[0].activeForm).toBe(activity);
  expect(
    buildToolResult('list', {}, working, { kind: 'list', includeDeleted: false }).content[0].text,
  ).toBe(`[working] #1 Issue #22 Fix migration (${activity})`);
  expect(
    applyTaskMutation(working, 'update', { id: 1, agentActivity: activities }).op,
  ).toMatchObject({ changed: false });

  const cleared = applyTaskMutation(working, 'update', { id: 1, agentActivity: {} }).state;
  commitState('lead', cleared);
  expect(getRenderState().tasks[0].activeForm).toBe('reviewing the patch');
  expect(cleared.hcDispatches).toEqual(working.hcDispatches);
});

it('counts visible decision characters and keeps the full request available', () => {
  const prefix = '请'.repeat(16) + '👩‍💻';
  const request = prefix + '确认部署';
  const created = applyTaskMutation(EMPTY_STATE, 'create', { subject: '修复旧存档迁移' }).state;
  const waiting = applyTaskMutation(created, 'update', { id: 1, needYou: request }).state;
  const get = applyTaskMutation(waiting, 'get', { id: 1 });
  commitState('lead', waiting);
  setActiveRenderSession('lead');

  expect(getRenderState().tasks[0].activeForm).toBe(prefix + '...');
  expect(buildToolResult('get', {}, get.state, get.op).content[0].text).toContain(request);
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

it('replays a saved association from a retired task_dispatch call', () => {
  const snapshot = {
    type: 'custom',
    customType: 'pi-tasks-state',
    data: {
      action: 'list',
      params: {},
      nextId: 2,
      tasks: [{ id: 1, subject: 'Verify migration', status: 'working' }],
      hcDispatches: [
        {
          id: 1,
          callId: 'nested-hc-call',
          taskId: 1,
          address: 'reviewer',
          summary: 'Check legacy saves',
          delivery: 'started',
        },
      ],
    },
  };
  const branch = [
    snapshot,
    { type: 'message', message: { role: 'toolResult', toolName: 'task_dispatch', details: {} } },
  ];
  const restored = replayFromBranch({ sessionManager: { getBranch: () => branch } });
  expect(restored.tasks).toEqual(snapshot.data.tasks);
  expect(restored.hcDispatches).toEqual(snapshot.data.hcDispatches);
});
