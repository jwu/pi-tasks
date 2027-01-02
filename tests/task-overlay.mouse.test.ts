import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ExtensionUIContext } from '@earendil-works/pi-coding-agent';
import { type TuiMouseEvent, visibleWidth } from '@earendil-works/pi-tui';
import { createMockCtx, createMockPi, createMockUI } from '@juicesharp/rpiv-test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetState,
  registerTaskTool,
  setActiveRenderSession,
  type TaskAction,
} from '../extensions/task.ts';
import { TaskOverlay } from '../extensions/task-overlay.ts';

vi.mock('node:child_process', { spy: true });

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

/** A normalized click on the heading row (local y=0), overridable per case. */
function headingClick(overrides: Partial<TuiMouseEvent> = {}): TuiMouseEvent {
  return {
    type: 'click',
    button: 'left',
    x: 3,
    y: 0,
    screenX: 13,
    screenY: 40,
    width: 120,
    height: 1,
    shift: false,
    alt: false,
    ctrl: false,
    ...overrides,
  };
}

async function setup(actions: Array<{ action: TaskAction; [k: string]: unknown }>) {
  __resetState();
  setActiveRenderSession('test-session');
  const { pi, captured } = createMockPi();
  registerTaskTool(pi);
  const tool = captured.tools.get('task')!;
  const ctx = createMockCtx();
  for (const p of actions) {
    await tool.execute?.('tc', p as never, undefined as never, undefined as never, ctx as never);
  }
  const ui = createMockUI() as unknown as ExtensionUIContext;
  const overlay = new TaskOverlay();
  overlay.setUICtx(ui);
  overlay.update();
  const setWidget = ui.setWidget as ReturnType<typeof vi.fn>;
  const factory = setWidget.mock.calls[0][1] as (
    tui: { requestRender: () => void },
    theme: typeof identityTheme,
  ) => {
    render: (w: number) => string[];
    invalidate: () => void;
    handleMouse?: (event: TuiMouseEvent) => { handled?: boolean } | undefined;
  };
  const requestRender = vi.fn();
  const widget = factory({ requestRender }, identityTheme);
  return { widget, tool, ui, overlay, requestRender };
}

const twoTasks = [
  { action: 'create' as TaskAction, subject: 'a' },
  { action: 'create' as TaskAction, subject: 'b' },
];

function isCollapsed(widget: { render: (w: number) => string[] }): boolean {
  return widget
    .render(200)
    .some((line) => line.includes('to expand') || line.includes('collapsed'));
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

describe('TaskOverlay — Web UI', () => {
  const url = 'http://127.0.0.1:31415/tasks#token=abc-123';
  const label = 'Web UI ↗';

  beforeEach(() => {
    vi.mocked(spawn)
      .mockClear()
      .mockReturnValue({ on: vi.fn(), unref: vi.fn() } as unknown as ReturnType<typeof spawn>);
  });

  const review = 'http://127.0.0.1:31415/tasks?review=12345678-abcd-4321-8765-abcdef123456';
  const multi = 'http://127.0.0.1:31415/tasks?task=3#test-session';
  const reviewLabel = '去审核 ↗';

  it('opens each review from its actual rendered row and cell range', async () => {
    const { overlay, widget, requestRender } = await setup([
      ...twoTasks,
      { action: 'create', subject: '第三项' },
      { action: 'delete', id: 1 },
    ]);
    const urls = new Map([
      [2, review],
      [3, multi],
    ]);
    overlay.setReviewUrls(urls);
    const rows = widget.render(120);
    overlay.setReviewUrls(new Map(urls));
    expect(requestRender).toHaveBeenCalledTimes(1);
    for (const [id, target] of urls) {
      const y = rows.findIndex((row) => row.includes(`#${id} `));
      expect(y).toBeGreaterThan(0);
      expect(rows[y]).toContain(`\x1b]8;;${target}\x1b\\${reviewLabel}\x1b]8;;\x1b\\`);
      const end = visibleWidth(rows[y]);
      const x = end - visibleWidth(reviewLabel);
      for (const event of [
        { x: x - 1 },
        { x: end },
        { ctrl: true },
        { button: 'right' },
        { type: 'drag' },
      ] as const) {
        expect(widget.handleMouse?.(headingClick({ y, x, ...event }))).toBeUndefined();
      }
      expect(widget.handleMouse?.(headingClick({ y, x: end - 1 }))?.handled).toBe(true);
      expect(spawn).toHaveBeenLastCalledWith(
        expect.any(String),
        expect.arrayContaining([target]),
        expect.objectContaining({ shell: false }),
      );
    }
    expect(spawn).toHaveBeenCalledTimes(2);
    urls.clear();
    overlay.setReviewUrls(urls);
    expect(
      widget.handleMouse?.(headingClick({ y: 1, x: visibleWidth(rows[1]) - 1 })),
    ).toBeUndefined();
    expect(widget.render(120).join('')).not.toContain(reviewLabel);
  });

  it('reserves room for the review and clears obsolete hit regions on redraw', async () => {
    const { overlay, widget } = await setup([{ action: 'create', subject: '测试'.repeat(20) }]);
    overlay.setReviewUrls(new Map([[1, review]]));
    const size = visibleWidth(reviewLabel);
    for (let width = 32; width > 0; width--) {
      const row = widget.render(width)[1];
      expect(visibleWidth(row)).toBeLessThanOrEqual(width);
      expect(row.includes(reviewLabel)).toBe(width >= size);
    }
    const click = headingClick({ y: 1, x: 0 });
    expect(widget.handleMouse?.(click)).toBeUndefined();
    widget.render(size);
    expect(widget.handleMouse?.(click)?.handled).toBe(true);
    overlay.toggleCollapse();
    expect(widget.render(size).join('')).not.toContain(reviewLabel);
    expect(widget.handleMouse?.(click)).toBeUndefined();
  });

  it('keeps result links on completed rows without giving them review priority', async () => {
    const { overlay, widget } = await setup([
      ...twoTasks,
      { action: 'update', id: 1, status: 'done' },
    ]);
    const result = 'http://127.0.0.1:31415/tasks?results=1#test-session';
    const urls = new Map([
      [1, result],
      [2, result.replace('=1', '=2')],
    ]);
    overlay.setReviewUrls(new Map(), urls);
    widget.render(120);
    overlay.hideCompletedTasksFromPreviousTurn();
    const rows = widget.render(120);
    expect(rows[1]).toContain('#2 ');
    expect(rows[1]).not.toContain('查看成果');
    expect(rows[2]).toContain('查看成果 ↗');
    const end = visibleWidth(rows[2]);
    expect(widget.handleMouse?.(headingClick({ y: 2, x: end }))).toBeUndefined();
    expect(widget.handleMouse?.(headingClick({ y: 2, x: end - 1 }))?.handled).toBe(true);
    expect(spawn).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.arrayContaining([result]),
      expect.objectContaining({ shell: false }),
    );
    overlay.setReviewUrls(new Map([[1, review]]), urls);
    expect(widget.render(120).join('')).toContain(reviewLabel);
    expect(widget.render(120).join('')).not.toContain('查看成果');
    overlay.setReviewUrls(new Map(), new Map([[1, result.replace('=1', '=2')]]));
    expect(widget.render(120).join('')).not.toContain('查看成果');
  });

  it('rejects unsafe review URLs and task ID mismatches', async () => {
    const { overlay, widget } = await setup(twoTasks);
    for (const invalid of [
      url,
      review.replace('127.0.0.1', 'localhost'),
      review.replace('31415', '65536'),
      review.slice(0, -1),
      review + '#session',
      multi,
      multi.replace('3#', '1#') + '\x1b\\',
      multi.replace('3#test-session', '1#'),
    ]) {
      overlay.setReviewUrls(new Map([[1, invalid]]));
      expect(widget.render(120).join('')).not.toContain(reviewLabel);
    }
  });

  it('links only the label and opens it without collapsing in either state', async () => {
    const { overlay, widget } = await setup(twoTasks);
    const prefix = widget.render(120)[0] + '  ';
    const start = visibleWidth(prefix);
    const end = start + visibleWidth(label);
    overlay.setWebUrl(url);
    expect(widget.render(end)[0]).toBe(`${prefix}\x1b]8;;${url}\x1b\\${label}\x1b]8;;\x1b\\`);
    expect(widget.handleMouse?.(headingClick({ x: start, ctrl: true }))).toBeUndefined();
    expect(spawn).not.toHaveBeenCalled();
    expect(widget.handleMouse?.(headingClick({ x: start }))?.handled).toBe(true);
    expect(isCollapsed(widget)).toBe(false);
    widget.handleMouse?.(headingClick({ x: start - 1 }));
    expect(isCollapsed(widget)).toBe(true);
    widget.handleMouse?.(headingClick({ x: end - 1 }));
    expect(isCollapsed(widget)).toBe(true);
    widget.handleMouse?.(headingClick({ x: end }));
    expect(isCollapsed(widget)).toBe(false);
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(spawn).toHaveBeenCalledWith(
      expect.any(String),
      expect.arrayContaining([url]),
      expect.objectContaining({ shell: false }),
    );
  });

  it('drops the entire link and its click region after resizing or clearing', async () => {
    const { overlay, widget } = await setup(twoTasks);
    const heading = widget.render(120)[0];
    const x = visibleWidth(heading) + 2;
    overlay.setWebUrl(url);
    expect(widget.render(120)[0]).toContain(label);
    expect(widget.render(x + visibleWidth(label) - 1)[0]).toBe(heading);
    widget.handleMouse?.(headingClick({ x }));
    expect(isCollapsed(widget)).toBe(true);
    overlay.setWebUrl(undefined);
    expect(widget.render(120)[0]).toBe(heading);
    widget.handleMouse?.(headingClick({ x }));
    expect(isCollapsed(widget)).toBe(false);
    expect(spawn).not.toHaveBeenCalled();
  });

  it('rejects foreign hosts, malformed ports, other routes and terminal escapes', async () => {
    const { overlay, widget } = await setup(twoTasks);
    const heading = widget.render(120)[0];
    for (const invalid of [
      url.replace('127.0.0.1', 'localhost'),
      url.replace('31415', '65536'),
      url.replace('31415', '0'),
      url.replace('/tasks', '/other'),
      url.split('#')[0],
      url + '\x1b\\',
    ]) {
      overlay.setWebUrl(invalid);
      expect(widget.render(120)[0]).toBe(heading);
    }
  });
});

describe('TaskOverlay — header click toggles the panel', () => {
  it('collapses on an unmodified left click on the heading row', async () => {
    const { widget } = await setup(twoTasks);
    expect(isCollapsed(widget)).toBe(false);
    const result = widget.handleMouse?.(headingClick());
    expect(isCollapsed(widget)).toBe(true);
    expect(result?.handled).toBe(true);
  });

  it('expands again on the next heading click', async () => {
    const { widget } = await setup(twoTasks);
    widget.handleMouse?.(headingClick());
    expect(isCollapsed(widget)).toBe(true);
    widget.handleMouse?.(headingClick());
    expect(isCollapsed(widget)).toBe(false);
  });

  it('ignores clicks on task rows', async () => {
    const { widget } = await setup(twoTasks);
    const result = widget.handleMouse?.(headingClick({ y: 1 }));
    expect(isCollapsed(widget)).toBe(false);
    expect(result).toBeUndefined();
  });

  it('ignores modified clicks', async () => {
    for (const modifier of ['shift', 'alt', 'ctrl'] as const) {
      const { widget } = await setup(twoTasks);
      const result = widget.handleMouse?.(headingClick({ [modifier]: true }));
      expect(isCollapsed(widget)).toBe(false);
      expect(result).toBeUndefined();
    }
  });

  it('ignores non-left buttons', async () => {
    for (const button of ['right', 'middle'] as const) {
      const { widget } = await setup(twoTasks);
      const result = widget.handleMouse?.(headingClick({ button }));
      expect(isCollapsed(widget)).toBe(false);
      expect(result).toBeUndefined();
    }
  });

  it('ignores press, release, drag, move and wheel events', async () => {
    for (const type of ['press', 'release', 'drag', 'move', 'wheel'] as const) {
      const { widget } = await setup(twoTasks);
      const result = widget.handleMouse?.(headingClick({ type }));
      expect(isCollapsed(widget)).toBe(false);
      expect(result).toBeUndefined();
    }
  });

  it('toggles even when the keyboard shortcut is off', async () => {
    writeConfigFile(JSON.stringify({ collapseKey: 'off' }));
    const { widget } = await setup(twoTasks);
    widget.handleMouse?.(headingClick());
    expect(isCollapsed(widget)).toBe(true);
    widget.handleMouse?.(headingClick());
    expect(isCollapsed(widget)).toBe(false);
  });

  it('toggles a collapsed panel back open from the same heading row', async () => {
    const { widget, overlay } = await setup(twoTasks);
    overlay.toggleCollapse(); // collapsed via the shortcut path
    expect(isCollapsed(widget)).toBe(true);
    widget.handleMouse?.(headingClick());
    expect(isCollapsed(widget)).toBe(false);
  });
});
