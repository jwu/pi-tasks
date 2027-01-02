/**
 * task-overlay.ts — Persistent widget showing task list above the editor.
 *
 * Lifecycle controller for Pi's `setWidget` contract: factory-form
 * registration in widgetContainerAbove, register-once + requestRender()
 * refresh, configurable collapse-not-scroll (default 12 content rows via
 * getMaxWidgetLines(); plus a trailing spacer row so the widget renders up
 * to 13 lines), Pi tool-output expansion awareness, auto-hide when empty, off when
 * getMaxWidgetLines() is 0.
 *
 * Reads live state via `getRenderState()` (the ctx-less foreground slot) at render
 * time — NEVER `replayFromBranch` from `tool_execution_end` (branch is stale;
 * `message_end` runs after).
 */

import { spawn } from 'node:child_process';
import type { ExtensionUIContext, Theme } from '@earendil-works/pi-coding-agent';
import type { TuiMouseEvent, TuiMouseEventResult } from '@earendil-works/pi-tui';
import { hyperlink, type TUI, truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';
import {
  COLLAPSE_KEY_OFF,
  createOverlayConfigReader,
  getMaxWidgetLines,
  resolveCollapseKey,
} from './config.ts';
import { formatStatusLabel, t } from './state/i18n-bridge.ts';
import { selectHasActive, selectOverlayLayout, selectTaskCounts } from './state/selectors.ts';
import { getRenderState } from './state/store.ts';
import { formatOverlayTaskLine } from './view/format.ts';

const WIDGET_KEY = 'pi-tasks';

/** Local row index of the heading inside the rendered widget. */
const HEADING_ROW = 0;

// English fallbacks for localized overlay chrome strings.
const OVERLAY_HEADING = 'Tasks';
const OVERLAY_MORE = 'more';
const OVERLAY_EXPAND_HINT = '{key} to expand';
const OVERLAY_COLLAPSED = 'collapsed';

const WEB_LABEL = 'Web UI ↗';

const REVIEW_LABEL = '去审核 ↗';
const RESULT_LABEL = '查看成果 ↗';

function validWebUrl(url: string, taskId?: number, result = false): boolean {
  const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/tasks(.*)$/.exec(url);
  if (!match || Number(match[1]) > 65535) return false;
  const suffix = match[2];
  if (taskId !== undefined) {
    if (!Number.isSafeInteger(taskId) || taskId < 1) return false;
    if (result)
      return (
        /^\?results=([1-9]\d*)#[A-Za-z0-9._~!'()*%=&+:/?-]+$/.exec(suffix)?.[1] === String(taskId)
      );
    if (/^\?review=[\da-fA-F]{8}-(?:[\da-fA-F]{4}-){3}[\da-fA-F]{12}$/.test(suffix)) return true;
  }
  const fragment = /^(?:\?task=([1-9]\d*))?#[A-Za-z0-9._~!'()*%=&+:/?-]+$/.exec(suffix);
  return !!fragment && fragment[1] === taskId?.toString();
}

function openWebUrl(url: string): void {
  const command =
    process.platform === 'darwin'
      ? 'open'
      : process.platform === 'win32'
        ? 'rundll32.exe'
        : 'xdg-open';
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  const child = spawn(command, args, { shell: false, stdio: 'ignore' });
  // A headless host may lack an opener. The terminal link still works locally.
  child.on('error', () => {});
  child.unref();
}

export class TaskOverlay {
  private webUrl: string | undefined;
  private webLink: { start: number; end: number } | undefined;

  private reviewUrls = new Map<number, string>();
  private resultUrls = new Map<number, string>();
  private readonly reviewLinks = new Map<number, { start: number; end: number; url: string }>();

  setReviewUrls(
    urls: ReadonlyMap<number, string>,
    results: ReadonlyMap<number, string> = new Map(),
  ): void {
    const outputs = new Map([...results].filter(([id, url]) => validWebUrl(url, id, true)));
    const next = new Map<number, string>();
    for (const [id, url] of urls) {
      if (validWebUrl(url, id)) next.set(id, url);
    }
    if (
      outputs.size === this.resultUrls.size &&
      [...outputs].every(([id, url]) => this.resultUrls.get(id) === url) &&
      next.size === this.reviewUrls.size &&
      [...next].every(([id, url]) => this.reviewUrls.get(id) === url)
    )
      return;
    this.reviewUrls = next;
    this.resultUrls = outputs;
    this.reviewLinks.clear();
    this.tui?.requestRender();
  }

  setWebUrl(url: string | undefined): void {
    const next = url && validWebUrl(url) ? url : undefined;
    if (this.webUrl === next) return;
    this.webUrl = next;
    this.webLink = undefined;
    this.tui?.requestRender();
  }

  private uiCtx: ExtensionUIContext | undefined;
  private widgetRegistered = false;
  private tui: TUI | undefined;
  private completedTaskIdsPendingHide = new Set<number>();
  private hiddenCompletedTaskIds = new Set<number>();
  private lastNextId: number | undefined;
  private readonly readConfig = createOverlayConfigReader();
  private collapsed = false;

  setUICtx(ctx: ExtensionUIContext): void {
    // Identity-compare so repeat session_start handlers are idempotent;
    // on identity change (/reload) invalidate so update() re-registers.
    if (ctx !== this.uiCtx) {
      this.uiCtx = ctx;
      this.widgetRegistered = false;
      this.tui = undefined;
    }
  }

  update(): void {
    if (!this.uiCtx) return;
    const snapshot = this.getSnapshot();
    const visible = this.selectOverlayTasks(snapshot);

    if (visible.length === 0) {
      if (this.widgetRegistered) {
        this.uiCtx.setWidget(WIDGET_KEY, undefined);
        this.widgetRegistered = false;
        this.tui = undefined;
      }
      return;
    }

    if (!this.widgetRegistered) {
      this.uiCtx.setWidget(
        WIDGET_KEY,
        (tui, factoryTheme) => {
          this.tui = tui;
          return {
            render: (width: number) => this.renderWidget(this.uiCtx?.theme ?? factoryTheme, width),
            invalidate: () => {
              // No rendered strings are cached. Pi invalidates on theme changes;
              // the next render reads uiCtx.theme.
            },
            handleMouse: (event: TuiMouseEvent) => this.handleClick(event),
          };
        },
        { placement: 'aboveEditor' },
      );
      this.widgetRegistered = true;
    } else {
      this.tui?.requestRender();
    }
  }

  /** Leave modified clicks, selection and scrolling to the host. */
  private handleClick(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.type !== 'click' || event.button !== 'left') return undefined;
    if (event.shift || event.alt || event.ctrl) return undefined;
    if (event.y !== HEADING_ROW) {
      const link = this.reviewLinks.get(event.y);
      if (!link || event.x < link.start || event.x >= link.end) return undefined;
      openWebUrl(link.url);
      return { handled: true };
    }
    if (
      this.webUrl &&
      this.webLink &&
      event.x >= this.webLink.start &&
      event.x < this.webLink.end
    ) {
      openWebUrl(this.webUrl);
      return { handled: true };
    }
    this.toggleCollapse();
    return { handled: true };
  }

  resetCompletedDisplayState(hideRestored = false): void {
    this.completedTaskIdsPendingHide.clear();
    this.hiddenCompletedTaskIds.clear();
    this.lastNextId = undefined;
    if (hideRestored) {
      const { tasks, nextId } = getRenderState();
      this.lastNextId = nextId;
      for (const task of tasks) {
        if (task.status === 'done') this.hiddenCompletedTaskIds.add(task.id);
      }
    }
  }

  hideCompletedTasksFromPreviousTurn(): void {
    if (this.completedTaskIdsPendingHide.size === 0) return;
    for (const taskId of this.completedTaskIdsPendingHide) {
      this.hiddenCompletedTaskIds.add(taskId);
    }
    this.completedTaskIdsPendingHide.clear();
    // update(), not a bare repaint: hiding the last row must unregister the widget.
    this.update();
  }

  toggleCollapse(): void {
    this.collapsed = !this.collapsed;
    // Forced full redraw on the collapsed↔expanded height step, mirroring the
    // lane-dock's requestRender(shapeChanged); distinct from the non-forced
    // requestRender() refresh paths in update()/hideCompletedTasksFromPreviousTurn().
    this.tui?.requestRender(true);
  }

  isRegistered(): boolean {
    return this.widgetRegistered;
  }

  private getSnapshot() {
    const state = getRenderState();
    if (this.lastNextId !== undefined && state.nextId < this.lastNextId) {
      this.resetCompletedDisplayState();
    }
    this.lastNextId = state.nextId;
    const completedTaskIds = new Set(
      state.tasks.filter((task) => task.status === 'done').map((task) => task.id),
    );
    for (const taskId of this.completedTaskIdsPendingHide) {
      if (!completedTaskIds.has(taskId)) this.completedTaskIdsPendingHide.delete(taskId);
    }
    for (const taskId of this.hiddenCompletedTaskIds) {
      if (!completedTaskIds.has(taskId)) this.hiddenCompletedTaskIds.delete(taskId);
    }
    return { tasks: [...state.tasks], nextId: state.nextId };
  }

  private selectOverlayTasks(snapshot: ReturnType<TaskOverlay['getSnapshot']>) {
    return snapshot.tasks.filter(
      (task) => task.status !== 'deleted' && !this.shouldHideCompletedTask(task),
    );
  }

  private shouldHideCompletedTask(
    task: ReturnType<TaskOverlay['getSnapshot']>['tasks'][number],
  ): boolean {
    return (
      task.status === 'done' &&
      !this.reviewUrls.has(task.id) &&
      !this.resultUrls.has(task.id) &&
      this.hiddenCompletedTaskIds.has(task.id)
    );
  }

  private renderWidget(theme: Theme, width: number): string[] {
    // maxWidgetLines 0 turns the overlay off. Like the collapsed view below, return
    // before the done-display tracking: a task that is never shown must not be
    // queued for hide.
    this.webLink = undefined;
    this.reviewLinks.clear();
    const config = this.readConfig();
    const maxWidgetLines = getMaxWidgetLines(config);
    if (maxWidgetLines === 0) return [];

    const snapshot = this.getSnapshot();
    const overlayTasks = this.selectOverlayTasks(snapshot);
    if (overlayTasks.length === 0) return [];

    const overlayState = { tasks: overlayTasks, nextId: snapshot.nextId };
    const truncate = (line: string): string => truncateToWidth(line, width, '...');
    const counts = selectTaskCounts(overlayState);
    const hasActive = selectHasActive(overlayState);

    const headingColor = hasActive ? 'accent' : 'dim';
    const headingIcon = hasActive ? '●' : '○';
    const headingText = `${t('overlay.heading', OVERLAY_HEADING)} (${counts.done}/${counts.total})`;
    let heading = truncate(
      `${theme.fg(headingColor, headingIcon)} ${theme.fg(headingColor, headingText)}`,
    );
    if (this.webUrl) {
      const start = visibleWidth(heading) + 2;
      const end = start + visibleWidth(WEB_LABEL);
      if (end <= width) {
        heading += `  ${theme.fg('accent', hyperlink(WEB_LABEL, this.webUrl))}`;
        this.webLink = { start, end };
      }
    }

    // Collapsed view: just the heading + a dim "└─" expand hint, then the
    // trailing spacer. Short-circuit before the budget math and the done-
    // display tracking — nothing is shown to track, and skipping the tracking
    // when nothing is rendered is correctness, not optimization. The hint splices
    // the resolved key into the {key} placeholder (per-render, like the row
    // budget); a config edit needs /reload to re-bind the actual shortcut. The
    // "off" sentinel is reachable here mid-session (config edited after the
    // shortcut was bound and the overlay collapsed) — render a static collapsed
    // label instead of splicing the sentinel into the placeholder.
    if (this.collapsed) {
      const key = resolveCollapseKey(config);
      const hint =
        key === COLLAPSE_KEY_OFF
          ? t('overlay.collapsed', OVERLAY_COLLAPSED)
          : t('overlay.expandHint', OVERLAY_EXPAND_HINT).replace('{key}', key);
      return this.withTrailingSpacer([
        heading,
        truncate(`${theme.fg('dim', '└─')} ${theme.fg('dim', hint)}`),
      ]);
    }

    const lines: string[] = [heading];
    // Budget for content rows (heading + tasks/summary). The rendered widget is
    // one line taller — withTrailingSpacer() appends a blank row below the panel.
    // Pi's global tool-output expansion mode is read on every render so its
    // expand/collapse shortcut also expands this live widget. Optional chaining
    // preserves compatibility with hosts predating getToolsExpanded().
    const bodyBudget =
      this.uiCtx?.getToolsExpanded?.() === true ? overlayTasks.length : maxWidgetLines - 1;
    const layout = selectOverlayLayout(overlayState, bodyBudget, this.reviewUrls);
    for (const task of layout.visible) {
      const line = `${theme.fg('dim', '├─')} ${formatOverlayTaskLine(task, theme)}`;
      const review = this.reviewUrls.get(task.id);
      const url = review ?? (task.status === 'done' ? this.resultUrls.get(task.id) : undefined);
      const label = review ? REVIEW_LABEL : RESULT_LABEL;
      const size = visibleWidth(label);
      if (!url || width < size) {
        lines.push(truncate(line));
        continue;
      }
      const available = width - size - 2;
      const prefix = available > 0 ? `${truncateToWidth(line, available, '...')}  ` : '';
      this.reviewLinks.set(lines.length, {
        start: visibleWidth(prefix),
        end: visibleWidth(prefix) + size,
        url,
      });
      lines.push(`${prefix}${theme.fg('accent', hyperlink(label, url))}`);
    }

    const newlyDisplayedCompletedTaskIds = overlayTasks
      .filter(
        (task) =>
          task.status === 'done' &&
          !this.completedTaskIdsPendingHide.has(task.id) &&
          !this.hiddenCompletedTaskIds.has(task.id),
      )
      .map((task) => task.id);
    for (const taskId of newlyDisplayedCompletedTaskIds) {
      this.completedTaskIdsPendingHide.add(taskId);
    }

    if (layout.hiddenCompleted === 0 && layout.truncatedTail === 0) {
      const last = lines.length - 1;
      lines[last] = lines[last].replace('├─', '└─');
      return this.withTrailingSpacer(lines);
    }

    const totalHidden = layout.hiddenCompleted + layout.truncatedTail;
    const overflowParts: string[] = [];
    if (layout.hiddenCompleted > 0)
      overflowParts.push(`${layout.hiddenCompleted} ${formatStatusLabel('done')}`);
    if (layout.truncatedTail > 0) {
      const shown = new Set(layout.visible.map(({ id }) => id));
      const hidden = selectTaskCounts({
        ...overlayState,
        tasks: overlayTasks.filter(({ id }) => !shown.has(id)),
      });
      if (hidden.needYou > 0)
        overflowParts.push(`${hidden.needYou} ${formatStatusLabel('need_you')}`);
      if (hidden.inProgress > 0)
        overflowParts.push(`${hidden.inProgress} ${formatStatusLabel('working')}`);
      if (hidden.pending > 0)
        overflowParts.push(`${hidden.pending} ${formatStatusLabel('pending')}`);
    }
    const more = t('overlay.more', OVERLAY_MORE);
    const summary =
      overflowParts.length > 0
        ? `+${totalHidden} ${more} (${overflowParts.join(', ')})`
        : `+${totalHidden} ${more}`;
    lines.push(truncate(`${theme.fg('dim', '└─')} ${theme.fg('dim', summary)}`));
    return this.withTrailingSpacer(lines);
  }

  /**
   * Append a trailing blank line so the overlay isn't flush against the
   * editor box. Pi's host adds a leading spacer above the widget but none
   * below, which leaves the last "└─" row (or the "+N more" summary) glued
   * to the input box. The empty string gives the "Tasks" panel a little
   * breathing room.
   */
  private withTrailingSpacer(lines: string[]): string[] {
    if (lines.length === 0) return lines;
    lines.push('');
    return lines;
  }

  dispose(): void {
    if (this.uiCtx) this.uiCtx.setWidget(WIDGET_KEY, undefined);
    this.widgetRegistered = false;
    this.tui = undefined;
    this.uiCtx = undefined;
    this.reviewUrls.clear();
    this.resultUrls.clear();
    this.reviewLinks.clear();
    this.webUrl = undefined;
    this.webLink = undefined;
    this.collapsed = false;
    this.resetCompletedDisplayState();
  }
}
