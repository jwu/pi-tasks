import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { createMockCtx, createMockPi } from '@juicesharp/rpiv-test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetState,
  registerTasksCommand,
  registerTaskTool,
  TOOL_NAME,
} from '../extensions/task.ts';

function setup() {
  __resetState();
  const { pi, captured } = createMockPi();
  registerTaskTool(pi);
  registerTasksCommand(pi);
  const tool = captured.tools.get(TOOL_NAME);
  if (!tool) throw new Error('tool not registered');
  const cmd = captured.commands.get('tasks');
  if (!cmd) throw new Error('command not registered');
  return { tool, cmd };
}

async function seed(
  tool: ReturnType<typeof setup>['tool'],
  actions: Array<Record<string, unknown>>,
) {
  const ctx = createMockCtx();
  for (const p of actions) {
    await tool.execute?.('tc', p as never, undefined as never, undefined as never, ctx as never);
  }
}

beforeEach(() => {
  __resetState();
});
afterEach(() => {
  __resetState();
  vi.restoreAllMocks();
});

describe('/tasks command — registration', () => {
  it("registers a command named 'tasks' with a description", () => {
    const { cmd } = setup();
    expect(cmd.description).toContain('tasks');
  });
});

describe('/tasks command — guard branches', () => {
  it('notifies an error when the session has no UI', async () => {
    const { cmd } = setup();
    const ctx = createMockCtx({ hasUI: false });
    await cmd.handler('', ctx as never);
    const notify = ctx.ui.notify as ReturnType<typeof vi.fn>;
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('interactive'), 'error');
  });

  it('notifies an info message when there are no visible tasks', async () => {
    const { cmd } = setup();
    const ctx = createMockCtx({ hasUI: true });
    await cmd.handler('', ctx as never);
    const notify = ctx.ui.notify as ReturnType<typeof vi.fn>;
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('No tasks'), 'info');
  });

  it('treats all-deleted tasks as empty (info notify, not group render)', async () => {
    const { tool, cmd } = setup();
    await seed(tool, [
      { action: 'create', subject: 'a' },
      { action: 'update', id: 1, status: 'deleted' },
    ]);
    const ctx = createMockCtx({ hasUI: true });
    await cmd.handler('', ctx as never);
    const notify = ctx.ui.notify as ReturnType<typeof vi.fn>;
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('No tasks'), 'info');
  });
});

describe('/tasks command — grouped output', () => {
  function grabOutput(ctx: ExtensionContext): string {
    const notify = ctx.ui.notify as ReturnType<typeof vi.fn>;
    expect(notify).toHaveBeenCalledTimes(1);
    const [text, level] = notify.mock.calls[0];
    expect(level).toBe('info');
    return text as string;
  }

  it('puts Need you first with the request and omits deleted tasks', async () => {
    const { tool, cmd } = setup();
    await seed(tool, [
      {
        action: 'create',
        tasks: [{ subject: 'Queued' }, { subject: 'Review patch' }, { subject: 'Removed' }],
      },
      { action: 'update', id: 2, status: 'need_you', needYou: 'Accept the patch' },
      { action: 'delete', id: 3 },
    ]);
    const ctx = createMockCtx({ hasUI: true });
    await cmd.handler('', ctx as never);
    const out = grabOutput(ctx);
    expect(out).toContain('! #2 Review patch (Accept the patch)');
    expect(out.indexOf('── Need you ──')).toBeLessThan(out.indexOf('── Pending ──'));
    expect(out).not.toContain('Removed');
  });

  it("renders 'Pending' group with ○ glyph and task id", async () => {
    const { tool, cmd } = setup();
    await seed(tool, [
      { action: 'create', subject: 'research' },
      { action: 'create', subject: 'review' },
    ]);
    const ctx = createMockCtx({ hasUI: true });
    await cmd.handler('', ctx as never);
    const out = grabOutput(ctx);
    expect(out).toContain('── Pending ──\n  ○ #2 review\n  ○ #1 research');
    expect(out).toContain('2 pending');
  });

  it("renders 'Working' group with ◐ glyph and activeForm suffix", async () => {
    const { tool, cmd } = setup();
    await seed(tool, [
      { action: 'create', subject: 'build', activeForm: 'Building' },
      { action: 'update', id: 1, status: 'working' },
    ]);
    const ctx = createMockCtx({ hasUI: true });
    await cmd.handler('', ctx as never);
    const out = grabOutput(ctx);
    expect(out).toContain('── Working ──');
    expect(out).toContain('◐ #1 build (Building)');
    expect(out).toContain('1 working');
  });

  it("renders 'Done' group with ✓ glyph and 'N/M done' header", async () => {
    const { tool, cmd } = setup();
    await seed(tool, [
      { action: 'create', subject: 'ship' },
      { action: 'update', id: 1, status: 'done' },
    ]);
    const ctx = createMockCtx({ hasUI: true });
    await cmd.handler('', ctx as never);
    const out = grabOutput(ctx);
    expect(out).toContain('── Done ──');
    expect(out).toContain('✓ #1 ship');
    expect(out).toContain('1/1 done');
  });

  it("emits the header parts in 'done · working · pending' order", async () => {
    const { tool, cmd } = setup();
    await seed(tool, [
      { action: 'create', subject: 'p' },
      { action: 'create', subject: 'ip' },
      { action: 'update', id: 2, status: 'working' },
      { action: 'create', subject: 'done' },
      { action: 'update', id: 3, status: 'done' },
    ]);
    const ctx = createMockCtx({ hasUI: true });
    await cmd.handler('', ctx as never);
    const out = grabOutput(ctx);
    const header = out.split('\n')[0];
    const iC = header.indexOf('done');
    const iIP = header.indexOf('working');
    const iP = header.indexOf('pending');
    expect(iC).toBeGreaterThanOrEqual(0);
    expect(iIP).toBeGreaterThan(iC);
    expect(iP).toBeGreaterThan(iIP);
  });

  it("appends '⛓ #deps' suffix for tasks with blockedBy", async () => {
    const { tool, cmd } = setup();
    await seed(tool, [
      { action: 'create', subject: 'base' },
      { action: 'create', subject: 'follow-up', blockedBy: [1] },
    ]);
    const ctx = createMockCtx({ hasUI: true });
    await cmd.handler('', ctx as never);
    const out = grabOutput(ctx);
    expect(out).toContain('⛓ #1');
  });

  it('omits deleted tombstones from the grouped output', async () => {
    const { tool, cmd } = setup();
    await seed(tool, [
      { action: 'create', subject: 'keep' },
      { action: 'create', subject: 'drop' },
      { action: 'update', id: 2, status: 'deleted' },
    ]);
    const ctx = createMockCtx({ hasUI: true });
    await cmd.handler('', ctx as never);
    const out = grabOutput(ctx);
    expect(out).toContain('keep');
    expect(out).not.toContain('drop');
  });
});
