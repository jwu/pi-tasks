import type { ExtensionUIContext } from '@earendil-works/pi-coding-agent';
import {
  createMockCtx,
  createMockPi,
  createMockUI,
  makeCustomEntry,
} from '@juicesharp/rpiv-test-utils';
import { describe, expect, it, vi } from 'vitest';
import registerTask from '../extensions/index.ts';
import { commitState, setActiveRenderSession } from '../extensions/state/store.ts';
import { TaskOverlay } from '../extensions/task-overlay.ts';

const theme = {
  fg: (_color: string, text: string) => text,
  strikethrough: (text: string) => text,
};

function mount(ui: ExtensionUIContext) {
  const setWidget = ui.setWidget as ReturnType<typeof vi.fn>;
  const factory = setWidget.mock.lastCall![1] as (
    tui: { requestRender: () => void },
    factoryTheme: typeof theme,
  ) => { render: (width: number) => string[] };
  return factory({ requestRender: vi.fn() }, theme);
}

async function completedParent() {
  const { pi, captured } = createMockPi();
  registerTask(pi);
  const parent = createMockCtx({ hasUI: true, sessionId: 'parent' });
  const emit = async (name: string, ctx = parent) => {
    for (const handler of captured.events.get(name) ?? []) {
      await handler({} as never, ctx as never);
    }
  };
  await emit('session_start');
  const tool = captured.tools.get('task')!;
  for (const params of [
    { action: 'create', subject: 'finished parent task' },
    { action: 'update', id: 1, status: 'done' },
  ]) {
    await tool.execute?.('tc', params as never, undefined as never, undefined as never, parent);
  }
  for (const handler of captured.events.get('tool_execution_end') ?? []) {
    await handler({ toolName: 'task', isError: false } as never, parent as never);
  }
  const widget = mount(parent.ui);
  expect(widget.render(100).join('\n')).toContain('finished parent task');
  const update = async (status: 'working' | 'done') => {
    await tool.execute?.(
      'tc',
      { action: 'update', id: 1, status } as never,
      undefined as never,
      undefined as never,
      parent,
    );
    for (const handler of captured.events.get('tool_execution_end') ?? []) {
      await handler({ toolName: 'task', isError: false } as never, parent as never);
    }
  };
  return { emit, parent, update, widget };
}

describe('done task visibility', () => {
  it('restores the live panel after reload without showing old completions or deleted tasks', async () => {
    const { pi, captured } = createMockPi();
    registerTask(pi);
    const ctx = createMockCtx({
      hasUI: true,
      branch: [
        makeCustomEntry('pi-tasks-state', {
          nextId: 4,
          tasks: [
            { id: 1, subject: 'Old completion', status: 'completed' },
            { id: 2, subject: 'Deleted task', status: 'deleted' },
            { id: 3, subject: 'Active task', status: 'working' },
          ],
        }),
      ],
    });
    for (const handler of captured.events.get('session_start') ?? []) {
      await handler({ reason: 'reload' } as never, ctx as never);
    }
    const widget = mount(ctx.ui);
    const lines = widget.render(100).join('\n');
    expect(lines).toContain('Active task');
    expect(lines).not.toMatch(/Old completion|Deleted task/);
    for (const handler of captured.events.get('session_compact') ?? []) {
      await handler({} as never, ctx as never);
    }
    expect(widget.render(100).join('\n')).toEqual(lines);

    await captured.commands.get('tasks')!.handler('', ctx as never);
    expect(ctx.ui.notify).toHaveBeenCalledWith(expect.stringContaining('Old completion'), 'info');
    expect(ctx.ui.notify).not.toHaveBeenCalledWith(expect.stringContaining('Deleted task'), 'info');

    await captured.tools
      .get('task')!
      .execute?.(
        'finish',
        { action: 'update', id: 3, status: 'done' } as never,
        undefined as never,
        undefined as never,
        ctx,
      );
    expect(widget.render(100).join('\n')).toContain('✓ #3 Active task');
  });
  it('hides displayed completions when the foreground session starts its next agent run', async () => {
    const { emit, widget } = await completedParent();
    await emit('agent_start');
    expect(widget.render(100)).toEqual([]);
  });

  it("does not let a child session's agent start hide foreground completions", async () => {
    const { emit, widget } = await completedParent();
    const child = createMockCtx({ hasUI: true, sessionId: 'child' });
    await emit('agent_start', child);
    expect(widget.render(100).join('\n')).toContain('finished parent task');
    await emit('agent_start');
    expect(widget.render(100)).toEqual([]);
  });

  it('shows a reopened completion again and hides it after it is completed a second time', async () => {
    const { emit, parent, update } = await completedParent();
    await emit('agent_start');
    expect(parent.ui.setWidget).toHaveBeenLastCalledWith('pi-tasks', undefined);

    await update('working');
    const reopened = mount(parent.ui);
    expect(reopened.render(100).join('\n')).toContain('◐ #1 finished parent task');

    await update('done');
    expect(reopened.render(100).join('\n')).toContain('✓ #1 finished parent task');
    await emit('agent_start');
    expect(parent.ui.setWidget).toHaveBeenLastCalledWith('pi-tasks', undefined);
  });

  it('unregisters the panel when its last displayed completion is hidden', () => {
    setActiveRenderSession('parent');
    commitState('parent', {
      tasks: [{ id: 1, subject: 'finished', status: 'done' }],
      nextId: 2,
    });
    const overlay = new TaskOverlay();
    const ui = createMockUI() as unknown as ExtensionUIContext;
    overlay.setUICtx(ui);
    overlay.update();
    mount(ui).render(100);
    overlay.hideCompletedTasksFromPreviousTurn();
    expect(overlay.isRegistered()).toBe(false);
    expect(ui.setWidget).toHaveBeenLastCalledWith('pi-tasks', undefined);
  });
});
