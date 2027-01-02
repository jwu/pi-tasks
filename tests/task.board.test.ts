import { createMockCtx, createMockPi } from '@juicesharp/rpiv-test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import register from '../extensions/index.ts';
import { __resetState, getTasks } from '../extensions/state/store.ts';

afterEach(() => __resetState());

function setup() {
  const { pi, captured } = createMockPi();
  register(pi);
  const ctx = createMockCtx({ sessionId: 's', cwd: '/work' });
  const request = vi
    .mocked(pi.events.on)
    .mock.calls.find(([name]) => name === 'pi-tasks:request')![1];
  const boards = () => captured.eventsEmitted.get('pi-tasks:board') ?? [];
  const fire = (name: string, event = {}) => captured.events.get(name)![0](event, ctx);
  const run = (params: object) =>
    captured.tools.get('task')!.execute!('call', params as never, undefined, undefined, ctx);
  return { pi, ctx, request, boards, fire, run };
}

it('publishes detached, public task fields and resends the current board until shutdown', async () => {
  const { ctx, fire, run, request, boards } = setup();
  request({});
  expect(boards()).toHaveLength(0);
  await fire('session_start');
  const header = { sessionId: 's', cwd: '/work', leafId: null };
  expect(boards()).toEqual([{ ...header, tasks: [] }]);
  await run({ action: 'create', subject: 'First' });
  await run({
    action: 'create',
    subject: 'Second',
    description: 'private',
    owner: 'private',
    metadata: { private: true },
    blockedBy: [1],
  });
  await run({
    action: 'update',
    id: 2,
    status: 'working',
    activeForm: 'testing',
    agentActivity: { t1: 'checking' },
  });
  const expected = {
    ...header,
    tasks: [
      { id: 1, subject: 'First', status: 'pending' },
      {
        id: 2,
        subject: 'Second',
        status: 'working',
        activeForm: 'testing',
        agentActivity: { t1: 'checking' },
        blockedBy: [1],
      },
    ],
  };
  expect(boards().at(-1)).toStrictEqual(expected);
  const sent = boards().at(-1) as typeof expected;
  sent.tasks[1].blockedBy!.push(9);
  sent.tasks[1].agentActivity!.t1 = 'changed';
  vi.mocked(ctx.sessionManager.getLeafId).mockReturnValue('new');
  request({});
  expect(boards().at(-1)).toStrictEqual({ ...expected, leafId: 'new' });
  await run({ action: 'update', id: 2, needYou: 'Choose format' });
  expect(boards().at(-1)).toMatchObject({
    tasks: [{ id: 1 }, { id: 2, status: 'need_you', needYou: 'Choose format' }],
  });
  await run({ action: 'delete', id: 2 });
  expect(boards().at(-1)).toMatchObject({ tasks: [expected.tasks[0]] });
  await run({ action: 'clear' });
  expect(boards().at(-1)).toMatchObject({ tasks: [] });
  await fire('session_shutdown');
  const count = boards().length;
  request({});
  expect(boards()).toHaveLength(count);
});

it('publishes replayed branches, compaction and HC changes without dispatch details', async () => {
  const { ctx, fire, boards } = setup();
  const task = { id: 1, subject: 'Restored', status: 'pending' };
  vi.mocked(ctx.sessionManager.getBranch).mockReturnValue([
    { type: 'custom', customType: 'pi-tasks-state', data: { tasks: [task], nextId: 2 } } as never,
  ]);
  await fire('session_start', { reason: 'resume' });
  await fire('tool_result', {
    toolName: 'hc_subagent',
    toolCallId: 'hc',
    input: { task: '[hc-task:1] private' },
    details: { terminal: { address: 'a1' } },
  });
  await fire('session_compact');
  vi.mocked(ctx.sessionManager.getBranch).mockReturnValue([]);
  await fire('session_tree');
  const board = { sessionId: 's', cwd: '/work', leafId: null, tasks: [task] };
  expect(boards()).toStrictEqual([board, board, board, { ...board, tasks: [] }]);
});

it('keeps task mutations working if the event bus throws', async () => {
  const { pi, run } = setup();
  vi.mocked(pi.events.emit).mockImplementation(() => {
    throw new Error('subscriber');
  });
  await run({ action: 'create', subject: 'Saved' });
  expect(getTasks('s')[0].subject).toBe('Saved');
  expect(pi.appendEntry).toHaveBeenCalledOnce();
});
