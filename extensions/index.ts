/**
 * pi-tasks — Pi extension. Registers the `task` tool, `/tasks` slash
 * command, and the persistent TaskOverlay widget.
 *
 * TUI chrome strings localize at render time via the i18n bridge. Strings are
 * registered with rpiv-i18n here, once, at module init — but only when the
 * SDK is actually installed. If `@juicesharp/rpiv-i18n` is missing (standalone
 * install of just this package), the dynamic-load shim no-ops and the bridge's
 * `t(key, fallback)` returns the inline English literal at every call site.
 * The extension stays online either way.
 *
 * Adding a locale: drop `locales/<code>.json` next to en.json (mirroring the
 * key set). No edit needed here — `registerLocalesFromDir` iterates
 * `SUPPORTED_LOCALES` from the SDK. See `@juicesharp/rpiv-i18n` README →
 * "Contributing translations" for the full convention.
 *
 * Extracted from rpiv-pi@7525a5d. Tool name "task" and widget key
 * "pi-tasks" preserved verbatim so existing session history replays
 * correctly after upgrade.
 */

import type { ExtensionAPI, ExtensionUIContext } from '@earendil-works/pi-coding-agent';
import type { KeyId } from '@earendil-works/pi-tui';
import { COLLAPSE_KEY_OFF, resolveCollapseKey } from './config.ts';
import { I18N_NAMESPACE } from './state/i18n-bridge.ts';
import { replayFromBranch } from './state/replay.ts';
import {
  clearActiveRenderSession,
  evictSession,
  getActiveRenderSession,
  getRenderState,
  replaceState,
  setActiveRenderSession,
  sid,
} from './state/store.ts';
import { registerTasksCommand, registerTaskTool, TOOL_NAME } from './task.ts';
import { isHcDispatchTool, registerHcDispatch } from './tool/hc-dispatch.ts';
import type { TaskOverlay } from './task-overlay.ts';

type I18nLoader = {
  registerLocalesFromDir: (
    namespace: string,
    packageUrl: string,
    options?: { label?: string },
  ) => void;
};

/** Delay the overlay graph pre-warm until Pi's startup work has settled. */
export const PREWARM_DELAY_MS = 2000;

type TaskOverlayModule = typeof import('./task-overlay.ts');
type TaskOverlayImporter = () => Promise<TaskOverlayModule>;

/**
 * Marker shared by the loader's poisoned-namespace error and the
 * `isStaleOverlayModuleError` predicate that lets handlers re-throw it while
 * swallowing transient load failures.
 */
const STALE_OVERLAY_MESSAGE = 'Task overlay module cache is stale; restart Pi';

/** True for the loader's latched poisoned-namespace error (see below). */
export function isStaleOverlayModuleError(e: unknown): boolean {
  return String(e).includes(STALE_OVERLAY_MESSAGE);
}

/**
 * Memoize the overlay graph after a successful load, but drop a rejected
 * promise so a failed pre-warm does not permanently replay the same rejection.
 * The export guard turns jiti's poisoned-namespace failure into a useful restart
 * error instead of a bare "TaskOverlay is not a constructor" TypeError.
 */
export function makeTaskOverlayLoader(
  importOverlay: TaskOverlayImporter = () => import('./task-overlay.ts'),
): TaskOverlayImporter {
  let memo: Promise<TaskOverlayModule> | undefined;

  return async (): Promise<TaskOverlayModule> => {
    memo ??= importOverlay();
    const current = memo;
    let mod: TaskOverlayModule;
    try {
      mod = await current;
    } catch (error) {
      // Clear only OUR rejected promise: a late catch from a concurrent
      // awaiter must never clobber a fresh retry another caller installed.
      if (memo === current) memo = undefined;
      throw error;
    }
    if (typeof mod.TaskOverlay !== 'function') {
      // Deliberately latched: the memo keeps this resolved-but-poisoned
      // namespace, so every subsequent load re-throws instead of retrying.
      // Re-importing would hand back the same cached jiti namespace — a
      // retry can never heal this; only the restart the error asks for can.
      const keys = JSON.stringify(Object.keys(mod));
      throw new Error(`${STALE_OVERLAY_MESSAGE} (resolved namespace keys: ${keys})`);
    }
    return mod;
  };
}

// Dynamic import keeps `@juicesharp/rpiv-i18n` a soft optional peer: when the
// SDK is installed alongside this package the strings register and
// `/languages` flips them live; when it isn't, the import rejects here, we
// no-op, and the bridge's English-fallback shim keeps the extension online.
//
// The `/loader` subpath is used instead of the SDK entry so the i18n-ui +
// pi-tui modules are not pulled into our load graph just to register strings.
try {
  const sdk = (await import('@juicesharp/rpiv-i18n/loader')) as I18nLoader;
  sdk.registerLocalesFromDir(I18N_NAMESPACE, import.meta.url, { label: 'pi-tasks' });
} catch {
  // SDK absent — extension still loads with English-only UI.
}

// pi-core's ExtensionRunner throws this exact phrase from an invalidated ctx
// proxy after session replacement/reload. Match the stable substring so genuine
// replay bugs still propagate instead of being silently swallowed.
function isStaleCtxError(e: unknown): boolean {
  return /stale after session replacement/.test(String(e));
}

/**
 * Render a caught `unknown` as a human-readable message — the `instanceof Error`
 * dance collapsed to one place. Local copy of the `formatError` in
 * packages/rpiv-workflow/internal-utils.ts:56-58 (that module disclaims its
 * public surface, so the cross-package import is not available). M2 boundary
 * duplication: tracked as a documented-constant seam.
 */
function formatError(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export default function (
  pi: ExtensionAPI,
  importOverlay: TaskOverlayImporter = () => import('./task-overlay.ts'),
) {
  let taskOverlay: TaskOverlay | undefined;
  const loadTaskOverlay = makeTaskOverlayLoader(importOverlay);
  let uiCtx: ExtensionUIContext | undefined;
  let lifecycleGeneration = 0;

  async function updateTaskOverlay(
    completedDisplay?: 'reset' | 'hide-restored',
    generation = lifecycleGeneration,
  ): Promise<void> {
    const hasVisibleTasks = getRenderState().tasks.some((task) => task.status !== 'deleted');
    if (!uiCtx || (!taskOverlay && !hasVisibleTasks)) return;

    const { TaskOverlay } = await loadTaskOverlay();
    if (generation !== lifecycleGeneration || !uiCtx) return;

    taskOverlay ??= new TaskOverlay();
    taskOverlay.setUICtx(uiCtx);
    if (completedDisplay)
      taskOverlay.resetCompletedDisplayState(completedDisplay === 'hide-restored');
    taskOverlay.update();
  }

  registerTaskTool(pi);
  registerHcDispatch(pi);
  registerTasksCommand(pi);

  // Collapse/expand hotkey for the task overlay. The key is resolved once at
  // factory scope from config (register-once contract: a config change needs
  // `/reload` to re-bind, same as lane-switcher's env hotkey) and the binding is
  // skipped entirely when collapseKey is "off". The handler closes over the
  // closure-local `taskOverlay` by reference and re-reads it at fire time, so an
  // overlay loaded after shortcut registration is picked up. No-op in headless
  // mode, before the overlay has loaded, or when the widget isn't currently
  // registered (auto-hidden on an empty list).
  const collapseKey = resolveCollapseKey();
  if (collapseKey !== COLLAPSE_KEY_OFF) {
    pi.registerShortcut(collapseKey as KeyId, {
      description: 'Collapse or expand the task overlay',
      handler: (ctx) => {
        if (!ctx.hasUI || !taskOverlay?.isRegistered()) return;
        taskOverlay.toggleCollapse();
      },
    });
  }

  // Re-key a session's slot from its branch, then refresh the overlay only when
  // the refreshed session IS the foreground. Shared by session_compact and
  // session_tree (verbatim-identical pre-extraction). A stale ctx (auto-compaction
  // races session disposal: pi-core invalidates the runner while still emitting the
  // event, so `ctx` may be a dead proxy whose getters throw) keeps current state —
  // the replacement session's session_start replays it. Other errors are real replay
  // bugs and must propagate. The render is sid-gated so a child never refreshes the
  // foreground overlay.
  const replayAndRefresh = async (
    ctx: Parameters<typeof sid>[0] & Parameters<typeof replayFromBranch>[0],
    resetDisplay: boolean,
  ): Promise<void> => {
    let isForeground = false;
    try {
      const id = sid(ctx);
      replaceState(id, replayFromBranch(ctx));
      isForeground = id === getActiveRenderSession();
    } catch (e) {
      if (!isStaleCtxError(e)) throw e;
    }
    if (isForeground) await updateTaskOverlay(resetDisplay ? 'reset' : undefined);
  };

  pi.on('session_start', async (event, ctx) => {
    let id: string;
    try {
      id = sid(ctx);
      // Every session replays into its OWN data slot (Phase 1 isolation).
      replaceState(id, replayFromBranch(ctx));
    } catch (e) {
      // Parity with compact/tree/shutdown: session_start is the fresh-ctx event
      // so the stale risk is low, but a stale/throwing ctx has nothing to bind —
      // swallow the known stale error and bail; let real replay bugs propagate.
      if (!isStaleCtxError(e)) throw e;
      return;
    }
    if (!ctx.hasUI) return;
    // First UI-bearing session_start claims the foreground (the interactive
    // launcher, by spawn-ordering) without eagerly loading the overlay.
    if (getActiveRenderSession() === '') setActiveRenderSession(id);
    // Only the foreground re-binds/refreshes the shared overlay. A child
    // (distinct sid) is skipped — does not rebind to a relay/stale ui.
    if (id !== getActiveRenderSession()) return;
    const generation = ++lifecycleGeneration;
    uiCtx = ctx.ui;
    await updateTaskOverlay(event.reason === 'reload' ? 'hide-restored' : 'reset', generation);
  });

  pi.on('session_compact', async (_event, ctx) => {
    await replayAndRefresh(ctx, false);
  });

  pi.on('session_tree', async (_event, ctx) => {
    await replayAndRefresh(ctx, true);
  });

  pi.on('session_shutdown', async (_event, ctx) => {
    // Best-effort sid: disposal can race a stale ctx (like compact). An
    // unknown/stale sid resolves to "" and is treated as foreground — the
    // safe pre-isolation default that disposes as before.
    let s: string;
    try {
      s = sid(ctx);
    } catch (e) {
      if (!isStaleCtxError(e)) throw e;
      s = '';
    }
    // The shutting-down session's own data slot is always evicted.
    evictSession(s);
    // Overlay teardown is sid-gated: a child shutdown (distinct sid) must not
    // dispose the foreground's overlay. Only the foreground's own shutdown
    // (or an unknown/stale sid) tears it down and clears the pointer.
    if (s === '' || s === getActiveRenderSession()) {
      // Invalidate pending imports before clearing the foreground binding so a
      // replaced session cannot inherit the stale overlay or UI context.
      lifecycleGeneration++;
      uiCtx = undefined;
      // `dispose()`'s first act is setWidget(KEY, undefined) on a possibly-stale
      // ui proxy, which can throw. evictSession(s) above already deleted this
      // slot, so leaving `activeRenderSession` pointing at it would resolve
      // getRenderState() to a fresh EMPTY_STATE (overlay silently renders empty).
      // try/finally guarantees the pointer-clear + overlay-drop run regardless.
      try {
        taskOverlay?.dispose();
      } finally {
        taskOverlay = undefined;
        clearActiveRenderSession();
      }
    }
  });

  // Reads getTasks() at render time; do NOT call replayFromBranch here
  // (branch is stale — message_end runs after tool_execution_end).
  pi.on('tool_execution_end', async (event) => {
    if (event.isError) return;
    if (
      event.toolName !== TOOL_NAME &&
      event.toolName !== 'task_dispatch' &&
      !isHcDispatchTool(event.toolName)
    )
      return;
    try {
      await updateTaskOverlay();
    } catch (e) {
      // The tool itself succeeded — a transient overlay-load failure only
      // costs this one refresh, and the loader's cleared memo lets the next
      // update retry. Don't surface that as an extension error. The latched
      // stale-namespace error still propagates: it never self-heals, and the
      // user needs its restart guidance.
      if (isStaleOverlayModuleError(e)) throw e;
      console.warn(
        `[pi-tasks] overlay refresh failed (will retry on next update): ${formatError(e)}`,
      );
    }
  });

  // Evaluate the lazy graph after startup while Pi's boot-time dependency paths
  // are still stable. This loads no widget and constructs no overlay; those stay
  // deferred until a foreground session has visible tasks. A rejected pre-warm
  // is intentionally swallowed after loadTaskOverlay clears its memo, allowing
  // the first real update to retry. unref avoids holding an embedder open.
  const prewarmTimer = setTimeout(
    () => void loadTaskOverlay().catch(() => undefined),
    PREWARM_DELAY_MS,
  );
  prewarmTimer.unref?.();

  pi.on('agent_start', async (_event, ctx) => {
    let id: string;
    try {
      id = sid(ctx);
    } catch (e) {
      if (!isStaleCtxError(e)) throw e;
      return;
    }
    // A child session's run must not hide rows the foreground has not moved past.
    if (id !== getActiveRenderSession()) return;
    taskOverlay?.hideCompletedTasksFromPreviousTurn();
  });
}
