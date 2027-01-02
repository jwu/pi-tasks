import { mkdirSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ExtensionUIContext } from '@earendil-works/pi-coding-agent';
import * as rpivConfig from '@juicesharp/rpiv-config';
import { createMockCtx, createMockPi, createMockUI } from '@juicesharp/rpiv-test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetState,
  registerTaskTool,
  setActiveRenderSession,
  type TaskAction,
} from '../extensions/task.ts';
import { TaskOverlay } from '../extensions/task-overlay.ts';

const CONFIG_PATH = join(process.env.XDG_CONFIG_HOME!, 'pi-tasks', 'config.json');

function writeConfigFile(contents: string): void {
  mkdirSync(dirname(CONFIG_PATH), { recursive: true });
  writeFileSync(CONFIG_PATH, contents, 'utf-8');
}
function removeConfigFile(): void {
  rmSync(CONFIG_PATH, { force: true });
}

const identityTheme = {
  fg: (_c: string, s: string) => s,
  bg: (_c: string, s: string) => s,
  bold: (s: string) => s,
  strikethrough: (s: string) => s,
};

async function setup(
  actions: Array<{ action: TaskAction; [k: string]: unknown }>,
  uiOverrides: Partial<Omit<ExtensionUIContext, 'theme'>> = {},
) {
  __resetState();
  setActiveRenderSession('test-session');
  const { pi, captured } = createMockPi();
  registerTaskTool(pi);
  const tool = captured.tools.get('task')!;
  const ctx = createMockCtx();
  for (const p of actions) {
    await tool.execute?.('tc', p as never, undefined as never, undefined as never, ctx as never);
  }
  const ui = createMockUI(uiOverrides) as unknown as ExtensionUIContext;
  const overlay = new TaskOverlay();
  overlay.setUICtx(ui);
  overlay.update();
  const setWidget = ui.setWidget as ReturnType<typeof vi.fn>;
  const factory = setWidget.mock.calls[0][1] as (
    tui: { requestRender: () => void },
    theme: typeof identityTheme,
  ) => { render: (w: number) => string[]; invalidate: () => void };
  const widget = factory({ requestRender: vi.fn() }, identityTheme);
  return { widget, tool, ui, overlay };
}

beforeEach(() => {
  __resetState();
  removeConfigFile();
});
afterEach(() => {
  __resetState();
  removeConfigFile();
  vi.restoreAllMocks();
});

it.each([{}, { maxWidgetLines: 3 }])(
  'refreshes cached %j after five seconds even when file metadata is unchanged',
  async (initial) => {
    const { widget } = await setup([{ action: 'create', tasks: [{ subject: 'Demo' }] }]);
    writeConfigFile('{"maxWidgetLines":0}');
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    // Simulate a transient failure or a same-size edit on a coarse filesystem.
    const load = vi.spyOn(rpivConfig, 'loadJsonConfig').mockReturnValueOnce(initial);
    expect(widget.render(40)).not.toEqual([]);
    clock.mockReturnValue(4999);
    expect(widget.render(40)).not.toEqual([]);
    expect(load).toHaveBeenCalledTimes(1);
    clock.mockReturnValue(5000);
    expect(widget.render(40)).toEqual([]);
    clock.mockReturnValue(9999);
    expect(widget.render(40)).toEqual([]);
    expect(load).toHaveBeenCalledTimes(2);
  },
);

it('reuses unchanged config across frames and follows replacements and fallback paths', async () => {
  const { widget, overlay } = await setup([{ action: 'create', tasks: [{ subject: 'Demo' }] }]);
  overlay.toggleCollapse();
  const render = () => widget.render(40).join('\n');
  const old = join(process.env.XDG_CONFIG_HOME!, 'rpiv-todo', 'config.json');
  const legacy = join(process.env.XDG_CONFIG_HOME!, '.config', 'pi-tasks', 'config.json');
  const key = (letter: string) => JSON.stringify({ collapseKey: `alt+${letter}` });
  try {
    expect(render()).toContain('ctrl+shift+t');
    mkdirSync(dirname(old), { recursive: true });
    writeFileSync(old, key('a'));
    expect(render()).toContain('alt+a');
    mkdirSync(dirname(legacy), { recursive: true });
    writeFileSync(legacy, key('b'));
    expect(render()).toContain('alt+b');
    writeConfigFile(key('c'));
    utimesSync(CONFIG_PATH, 100, 100);
    const parse = vi.spyOn(JSON, 'parse');
    for (let i = 0; i < 100; i++) expect(render()).toContain('alt+c');
    overlay.toggleCollapse();
    for (let i = 0; i < 100; i++) widget.render(40);
    overlay.toggleCollapse();
    expect(parse.mock.calls.filter(([text]) => text === key('c'))).toHaveLength(1);
    expect(parse.mock.calls.filter(([text]) => text === key('a'))).toHaveLength(0);
    const replacement = `${CONFIG_PATH}.new`;
    writeFileSync(replacement, key('d'));
    utimesSync(replacement, 100, 100);
    renameSync(replacement, CONFIG_PATH);
    expect(render()).toContain('alt+d');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    writeConfigFile('{');
    // Malformed XDG config shadows the legacy path but still inherits rpiv-todo fields.
    expect(render()).toContain('alt+a');
    expect(render()).toContain('alt+a');
    expect(warn).toHaveBeenCalledTimes(1);
    writeConfigFile('{"maxWidgetLines":0}');
    expect(render()).toBe('');
    removeConfigFile();
    expect(render()).toContain('alt+b');
    rmSync(legacy);
    expect(render()).toContain('alt+a');
    rmSync(old);
    expect(render()).toContain('ctrl+shift+t');
  } finally {
    rmSync(old, { force: true });
    rmSync(legacy, { force: true });
  }
});

it('keeps an older user request when the overlay overflows and renders newest first', async () => {
  writeConfigFile(JSON.stringify({ maxWidgetLines: 4 }));
  const { widget } = await setup([
    {
      action: 'create',
      tasks: [
        { subject: 'Review patch' },
        { subject: 'Second' },
        { subject: 'Third' },
        { subject: 'Newest' },
        { subject: 'Removed' },
      ],
    },
    { action: 'update', id: 1, status: 'need_you', needYou: 'Accept the patch' },
    { action: 'delete', id: 5 },
  ]);
  const lines = widget.render(200);
  expect(lines[1]).toContain('○ #4 Newest');
  expect(lines[2]).toContain('! #1 Review patch (Accept the patch)');
  expect(lines[3]).toContain('2 pending');
  expect(lines.join('\n')).not.toContain('Removed');
});

it('shows older reviews above newer completed tasks and preserves newest-first within groups', async () => {
  const { widget } = await setup([
    {
      action: 'create',
      tasks: ['First', 'Second', 'Third', 'Fourth'].map((subject) => ({ subject })),
    },
    { action: 'update', id: 1, status: 'need_you', needYou: 'Review' },
    { action: 'update', id: 2, status: 'done' },
    { action: 'update', id: 3, status: 'need_you', needYou: 'Review' },
    { action: 'update', id: 4, status: 'done' },
  ]);
  expect(widget.render(200).join(' ').match(/#\d+/g)).toEqual(['#3', '#1', '#4', '#2']);
});

describe('TaskOverlay — heading', () => {
  it("includes 'Tasks (done/total)' count", async () => {
    const { widget } = await setup([
      { action: 'create', subject: 'a' },
      { action: 'create', subject: 'b' },
      { action: 'update', id: 1, status: 'done' },
    ]);
    const lines = widget.render(200);
    expect(lines[0]).toContain('Tasks (1/2)');
  });

  it("uses filled icon '●' when any task is active (pending/working)", async () => {
    const { widget } = await setup([{ action: 'create', subject: 'a' }]);
    expect(widget.render(200)[0]).toContain('●');
  });

  it("uses hollow icon '○' when all tasks are done", async () => {
    const { widget } = await setup([
      { action: 'create', subject: 'a' },
      { action: 'update', id: 1, status: 'done' },
    ]);
    expect(widget.render(200)[0]).toContain('○');
  });
});

describe('TaskOverlay — numbered rows', () => {
  it('renders every task with its ID in descending order', async () => {
    const { widget } = await setup([
      { action: 'create', subject: 'a' },
      { action: 'create', subject: 'b' },
      { action: 'create', subject: 'c' },
    ]);
    const lines = widget.render(200);
    expect(lines).toHaveLength(5); // heading + 3 + trailing spacer
    expect(lines[1]).toContain('├─ ○ #3 c');
    expect(lines[2]).toContain('├─ ○ #2 b');
    expect(lines[3]).toContain('└─ ○ #1 a');
    expect(lines[4]).toBe(''); // trailing spacer below the panel
  });

  it('omits deleted tasks from the rendered output', async () => {
    const { widget } = await setup([
      { action: 'create', subject: 'visible' },
      { action: 'create', subject: 'gone' },
      { action: 'update', id: 2, status: 'deleted' },
    ]);
    const out = widget.render(200).join('\n');
    expect(out).toContain('visible');
    expect(out).not.toContain('gone');
  });
});

describe('TaskOverlay — per-task formatting', () => {
  it("pending task uses '○' glyph", async () => {
    const { widget } = await setup([{ action: 'create', subject: 'pending-task' }]);
    expect(widget.render(200)[1]).toContain('○');
    expect(widget.render(200)[1]).toContain('pending-task');
  });

  it("working task uses '◐' glyph and appends (activeForm)", async () => {
    const { widget } = await setup([
      { action: 'create', subject: 'do it', activeForm: 'Doing it' },
      { action: 'update', id: 1, status: 'working' },
    ]);
    const line = widget.render(200)[1];
    expect(line).toContain('◐');
    expect(line).toContain('do it');
    expect(line).toContain('(Doing it)');
  });

  it('done task stays visible until the next agent turn starts', async () => {
    const { widget, overlay } = await setup([
      { action: 'create', subject: 'done' },
      { action: 'update', id: 1, status: 'done' },
    ]);
    const firstRender = widget.render(200);
    expect(firstRender[1]).toContain('✓');
    expect(firstRender[1]).toContain('done');
    expect(widget.render(200)[1]).toContain('done');
    overlay.hideCompletedTasksFromPreviousTurn();
    expect(widget.render(200)).toEqual([]);
  });
});

describe('TaskOverlay — dependencies', () => {
  it('shows the dependency suffix beside the numbered task', async () => {
    const { widget } = await setup([
      { action: 'create', subject: 'base' },
      { action: 'create', subject: 'follow-up', blockedBy: [1] },
    ]);
    const lines = widget.render(200);
    expect(lines[1]).toContain('○ #2 follow-up ⛓ #1');
    expect(lines[2]).toContain('○ #1 base');
  });
});

describe('TaskOverlay — overflow collapse', () => {
  it('drops done first when dropping is enough', async () => {
    // 12 total = 8 pending + 4 done. budget=10. All pending fit,
    // plus the 2 newest done tasks. 2 older done tasks are hidden.
    const actions: Array<{ action: TaskAction; [k: string]: unknown }> = [];
    for (let i = 1; i <= 8; i++) actions.push({ action: 'create', subject: `p${i}` });
    for (let i = 9; i <= 12; i++) {
      actions.push({ action: 'create', subject: `c${i}` });
      actions.push({ action: 'update', id: i, status: 'done' });
    }
    const { widget } = await setup(actions);
    const lines = widget.render(200);
    // heading + 10 visible + 1 summary + trailing spacer = 13
    expect(lines).toHaveLength(13);
    expect(lines[1]).toContain('○ #8 p8');
    expect(lines[9]).toContain('✓ #12 c12');
    expect(lines[10]).toContain('✓ #11 c11');
    expect(lines.join('\n')).not.toMatch(/#(?:9|10) /);
    // All pending present
    for (let i = 1; i <= 8; i++) expect(lines.join('\n')).toContain(`p${i}`);
    // Last row is the trailing spacer; the summary sits just above it
    expect(lines[lines.length - 1]).toBe('');
    expect(lines[lines.length - 2]).toContain('+2 more');
    expect(lines[lines.length - 2]).toContain('2 done');
  });

  it("truncates pending tail when dropping all done isn't enough", async () => {
    // 12 pending tasks → budget=10 → visible first 10, 2 pending truncated.
    const actions: Array<{ action: TaskAction; [k: string]: unknown }> = [];
    for (let i = 1; i <= 12; i++) actions.push({ action: 'create', subject: `t${i}` });
    const { widget } = await setup(actions);
    const lines = widget.render(200);
    expect(lines).toHaveLength(13);
    expect(lines[lines.length - 1]).toBe('');
    const summary = lines[lines.length - 2];
    expect(summary).toContain('+2 more');
    expect(summary).toContain('2 pending');
    expect(summary).not.toContain('done');
  });

  it("summary contains both 'done' and 'pending' when mixed overflow", async () => {
    // 12 pending + 3 done = 15 total. budget=10. All 12 pending won't
    // fit — visible = first 10 pending, truncatedTail = 2 pending, hidden
    // done = 3. Summary: "+5 more (3 done, 2 pending)".
    const actions: Array<{ action: TaskAction; [k: string]: unknown }> = [];
    for (let i = 1; i <= 12; i++) actions.push({ action: 'create', subject: `p${i}` });
    for (let i = 13; i <= 15; i++) {
      actions.push({ action: 'create', subject: `c${i}` });
      actions.push({ action: 'update', id: i, status: 'done' });
    }
    const { widget } = await setup(actions);
    // Last line is the trailing spacer, so the summary is the second-to-last.
    const summary = widget.render(200).slice(-2)[0];
    expect(summary).toContain('+5 more');
    expect(summary).toContain('3 done');
    expect(summary).toContain('2 pending');
  });

  it('hides overflowed done tasks on the next agent turn too', async () => {
    const actions: Array<{ action: TaskAction; [k: string]: unknown }> = [];
    for (let i = 1; i <= 11; i++) actions.push({ action: 'create', subject: `p${i}` });
    for (let i = 12; i <= 16; i++) {
      actions.push({ action: 'create', subject: `c${i}` });
      actions.push({ action: 'update', id: i, status: 'done' });
    }
    const { widget, overlay } = await setup(actions);
    const beforeNextTurn = widget.render(200).join('\n');
    expect(beforeNextTurn).toContain('Tasks (5/16)');
    expect(beforeNextTurn).toContain('+6 more');
    expect(beforeNextTurn).toContain('5 done');
    overlay.hideCompletedTasksFromPreviousTurn();
    const afterNextTurn = widget.render(200).join('\n');
    expect(afterNextTurn).toContain('Tasks (0/11)');
    expect(afterNextTurn).toContain('p11');
    expect(afterNextTurn).not.toContain('+1 more');
    expect(afterNextTurn).not.toContain('done');
  });

  it('does not engage overflow at exactly 11 visible tasks', async () => {
    // 11 tasks → all fit (heading + 11 = 12), plus trailing spacer = 13. No summary row.
    const actions: Array<{ action: TaskAction; [k: string]: unknown }> = [];
    for (let i = 1; i <= 11; i++) actions.push({ action: 'create', subject: `t${i}` });
    const { widget } = await setup(actions);
    const lines = widget.render(200);
    expect(lines).toHaveLength(13);
    // Last row is the trailing spacer; the row above is the last task row
    expect(lines[lines.length - 1]).toBe('');
    expect(lines[lines.length - 2]).not.toContain('+');
    expect(lines[lines.length - 2]).toContain('└─');
  });

  it("follows Pi's tool-output expansion mode and renders every task", async () => {
    let toolsExpanded = false;
    const actions: Array<{ action: TaskAction; [k: string]: unknown }> = [];
    for (let i = 1; i <= 17; i++) actions.push({ action: 'create', subject: `t${i}` });
    const { widget } = await setup(actions, { getToolsExpanded: () => toolsExpanded });

    const collapsed = widget.render(200).join('\n');
    expect(collapsed).toContain('+7 more');
    expect(collapsed).toContain('○ #17 t17');
    expect(collapsed).not.toContain('○ #1 t1');

    toolsExpanded = true;
    const expanded = widget.render(200);
    expect(expanded).toHaveLength(19); // heading + 17 tasks + trailing spacer
    expect(expanded[1]).toContain('○ #17 t17');
    expect(expanded[expanded.length - 2]).toContain('○ #1 t1');
    expect(expanded.join('\n')).not.toContain(' more');
    expect(expanded[expanded.length - 2]).toContain('└─');

    toolsExpanded = false;
    expect(widget.render(200).join('\n')).toContain('+7 more');
  });

  it('keeps the configured budget when the host has no expansion-state API', async () => {
    const actions: Array<{ action: TaskAction; [k: string]: unknown }> = [];
    for (let i = 1; i <= 17; i++) actions.push({ action: 'create', subject: `t${i}` });
    const { widget } = await setup(actions);
    expect(widget.render(200).join('\n')).toContain('+7 more');
  });
});

describe('TaskOverlay — collapse/expand render', () => {
  it('collapsed view returns exactly three lines: heading with (done/total), expand hint, trailing spacer', async () => {
    const { widget, overlay } = await setup([
      { action: 'create', subject: 'a' },
      { action: 'create', subject: 'b' },
      { action: 'update', id: 1, status: 'done' },
    ]);
    overlay.toggleCollapse(); // collapse
    const lines = widget.render(200);
    expect(lines).toHaveLength(3); // heading + hint + trailing spacer
    expect(lines[0]).toContain('Tasks (1/2)');
    expect(lines[1]).toContain('└─');
    expect(lines[1]).toContain('ctrl+shift+t to expand');
    expect(lines[2]).toBe(''); // trailing spacer
  });

  it('uncollapsed (default) yields the unchanged full render (regression-safe)', async () => {
    const { widget } = await setup([
      { action: 'create', subject: 'a' },
      { action: 'create', subject: 'b' },
    ]);
    // Full render: heading + 2 tasks + trailing spacer = 4 lines
    const lines = widget.render(200);
    expect(lines).toHaveLength(4);
    expect(lines.some((l) => l.includes('a'))).toBe(true);
    expect(lines.some((l) => l.includes('b'))).toBe(true);
  });

  it('collapsed render short-circuits before done-display tracking (no task queued for hide while collapsed)', async () => {
    const { widget, overlay } = await setup([
      { action: 'create', subject: 'done' },
      { action: 'update', id: 1, status: 'done' },
    ]);
    overlay.toggleCollapse(); // collapse
    widget.render(200); // collapsed render — must NOT queue the done task
    // Draining the pending-hide set is a no-op because nothing was queued.
    overlay.hideCompletedTasksFromPreviousTurn();
    overlay.toggleCollapse(); // expand
    // The done task is still visible: the collapsed render never queued it,
    // so the drain above couldn't hide it.
    const expanded = widget.render(200).join('\n');
    expect(expanded).toContain('done');
    expect(expanded).toContain('✓');
  });
});

describe('TaskOverlay — maxWidgetLines 0 turns the overlay off', () => {
  it('renders nothing while off, and the full panel on the next repaint after the config changes', async () => {
    writeConfigFile(JSON.stringify({ maxWidgetLines: 0 }));
    const { widget } = await setup([
      { action: 'create', subject: 'a' },
      { action: 'create', subject: 'b' },
    ]);
    expect(widget.render(200)).toEqual([]);
    removeConfigFile();
    const lines = widget.render(200);
    expect(lines).toHaveLength(4); // heading + 2 tasks + trailing spacer
    expect(lines[0]).toContain('Tasks (0/2)');
  });

  it("stays off in Pi's tool-output expansion mode", async () => {
    writeConfigFile(JSON.stringify({ maxWidgetLines: 0 }));
    const { widget } = await setup([{ action: 'create', subject: 'a' }], {
      getToolsExpanded: () => true,
    });
    expect(widget.render(200)).toEqual([]);
  });

  it('does not queue done tasks for hide while off — they were never shown', async () => {
    writeConfigFile(JSON.stringify({ maxWidgetLines: 0 }));
    const { widget, overlay } = await setup([
      { action: 'create', subject: 'done' },
      { action: 'update', id: 1, status: 'done' },
    ]);
    widget.render(200);
    overlay.hideCompletedTasksFromPreviousTurn();
    removeConfigFile();
    const shown = widget.render(200).join('\n');
    expect(shown).toContain('done');
    expect(shown).toContain('✓');
  });
});

describe('TaskOverlay — collapse hint resolves the key from config', () => {
  // resolveCollapseKey() runs at render time (per-render, like the row budget), so
  // the config MUST be written before widget.render(). setup() itself doesn't read
  // the collapse key — it constructs the overlay directly.

  it('renders the configured key in the collapsed hint (alt+o)', async () => {
    writeConfigFile(JSON.stringify({ collapseKey: 'alt+o' }));
    const { widget, overlay } = await setup([{ action: 'create', subject: 'a' }]);
    overlay.toggleCollapse(); // collapse
    const lines = widget.render(200);
    expect(lines[1]).toContain('alt+o to expand');
    // The placeholder is always spliced — never leaks the raw {key} token.
    expect(lines[1]).not.toContain('{key}');
    expect(lines[1]).not.toContain('ctrl+shift+t');
  });

  it('renders the default key in the collapsed hint when config is missing', async () => {
    const { widget, overlay } = await setup([{ action: 'create', subject: 'a' }]);
    overlay.toggleCollapse(); // collapse
    const lines = widget.render(200);
    expect(lines[1]).toContain('ctrl+shift+t to expand');
    expect(lines[1]).not.toContain('{key}');
  });

  it('renders the default key when the configured spec is invalid', async () => {
    writeConfigFile(JSON.stringify({ collapseKey: 'ctr+t' }));
    const { widget, overlay } = await setup([{ action: 'create', subject: 'a' }]);
    overlay.toggleCollapse(); // collapse
    const lines = widget.render(200);
    expect(lines[1]).toContain('ctrl+shift+t to expand');
  });

  it('renders a static collapsed label — not the sentinel — when the key resolves to off', async () => {
    // Reachable mid-session: collapse with a bound key, then edit the config to
    // "off" without /reload. The per-render resolver returns the sentinel; the
    // hint must not splice it into the {key} placeholder ("off to expand").
    const { widget, overlay } = await setup([{ action: 'create', subject: 'a' }]);
    overlay.toggleCollapse(); // collapse
    writeConfigFile(JSON.stringify({ collapseKey: 'off' }));
    const lines = widget.render(200);
    expect(lines[1]).toContain('collapsed');
    expect(lines[1]).not.toContain('off to expand');
    expect(lines[1]).not.toContain('{key}');
  });
});

describe('TaskOverlay — width truncation', () => {
  it('renders without throwing at small widths', async () => {
    const { widget } = await setup([
      { action: 'create', subject: 'a very long subject that would overflow a narrow column' },
    ]);
    expect(() => widget.render(20)).not.toThrow();
  });

  it('drops done tasks from counts after the next agent turn starts', async () => {
    const { widget, overlay } = await setup([
      { action: 'create', subject: 'done' },
      { action: 'update', id: 1, status: 'done' },
      { action: 'create', subject: 'next' },
    ]);
    expect(widget.render(200).join('\n')).toContain('Tasks (1/2)');
    const secondRender = widget.render(200).join('\n');
    expect(secondRender).toContain('Tasks (1/2)');
    expect(secondRender).toContain('next');
    expect(secondRender).toContain('done');
    overlay.hideCompletedTasksFromPreviousTurn();
    const hiddenRender = widget.render(200).join('\n');
    expect(hiddenRender).toContain('Tasks (0/1)');
    expect(hiddenRender).toContain('next');
    expect(hiddenRender).not.toContain('done');
  });

  it('re-renders reflect live state changes without re-registering', async () => {
    const { widget, tool } = await setup([{ action: 'create', subject: 'first' }]);
    const out1 = widget.render(200).join('\n');
    expect(out1).toContain('first');
    await tool.execute?.(
      'tc',
      { action: 'create', subject: 'second' } as never,
      undefined as never,
      undefined as never,
      createMockCtx() as never,
    );
    const out2 = widget.render(200).join('\n');
    expect(out2).toContain('first');
    expect(out2).toContain('second');
  });
});
