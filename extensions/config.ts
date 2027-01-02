import { statSync, type BigIntStats } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { GuidanceFields } from '@juicesharp/rpiv-config';
import {
  configPath,
  loadJsonConfig,
  loadJsonConfigWithLegacyFallback,
  validateGuidanceFields,
} from '@juicesharp/rpiv-config';

interface TaskConfig {
  web?: boolean;
  guidance?: GuidanceFields;
  maxWidgetLines?: number;
  /**
   * Key spec for the overlay collapse/expand shortcut, in the same format as
   * pi-coding-agent keybinding ids (`modifier+key`, e.g. `ctrl+shift+t`, `alt+o`).
   * Defaults to `"ctrl+shift+t"`. Pass `"off"` to disable the collapse shortcut
   * entirely. Validation happens in `resolveCollapseKey`, not at load.
   */
  collapseKey?: string;
}

/** Default content-row budget when the config is missing/invalid — the prior
 *  hardcoded value, preserved as the fallback. */
export const DEFAULT_MAX_WIDGET_LINES = 12;

/** Key spec for the overlay collapse/expand shortcut, e.g. `"ctrl+shift+t"` or `"alt+o"`. */
export type CollapseKeySpec = string;

/** Default collapse/expand key when `collapseKey` is missing/empty/blank/invalid. */
export const DEFAULT_COLLAPSE_KEY: CollapseKeySpec = 'ctrl+shift+t';

/** Sentinel value for `collapseKey` that disables the collapse shortcut entirely. */
export const COLLAPSE_KEY_OFF: CollapseKeySpec = 'off';

export function loadConfig(): TaskConfig {
  return {
    ...loadJsonConfigWithLegacyFallback<TaskConfig>('rpiv-todo'),
    ...loadJsonConfigWithLegacyFallback<TaskConfig>('pi-tasks'),
  };
}

// Keep one entry per source per overlay. Probe the same paths as rpiv-config
// on every render so a newly created XDG file immediately shadows ~/.config.
function configReader(name: string) {
  let previous:
    { path: string; stat: BigIntStats; config: TaskConfig; expiresAt: number } | undefined;
  return (): TaskConfig => {
    let path = configPath(name);
    let stat: BigIntStats | undefined;
    try {
      stat = statSync(path, { bigint: true, throwIfNoEntry: false });
      if (!stat) {
        const legacy = join(homedir(), '.config', name, 'config.json');
        if (legacy !== path) {
          path = legacy;
          stat = statSync(path, { bigint: true, throwIfNoEntry: false });
        }
      }
    } catch {
      previous = undefined;
      return loadJsonConfigWithLegacyFallback<TaskConfig>(name);
    }
    if (!stat) {
      previous = undefined;
      return {};
    }
    // An atomic replacement can preserve both size and modification time.
    if (
      previous?.path === path &&
      previous.stat.dev === stat.dev &&
      previous.stat.ino === stat.ino &&
      previous.stat.size === stat.size &&
      previous.stat.mtimeNs === stat.mtimeNs &&
      previous.stat.ctimeNs === stat.ctimeNs &&
      performance.now() < previous.expiresAt
    ) {
      return previous.config;
    }
    const config = loadJsonConfig<TaskConfig>(path);
    // Bound stale reads after same-size edits on coarse filesystems or transient
    // read errors, without retrying malformed JSON on every frame.
    previous = { path, stat, config, expiresAt: performance.now() + 5000 };
    return config;
  };
}

export function createOverlayConfigReader() {
  const readOld = configReader('rpiv-todo');
  const readCurrent = configReader('pi-tasks');
  return (): TaskConfig => ({ ...readOld(), ...readCurrent() });
}

/** Content-row budget for the overlay, read fresh on every call (per-render —
 *  no `/reload`). Mirrors warp's getHeartbeatMs: `0` turns the overlay off; a
 *  non-number or any other value below the floor of 3 falls back to the default;
 *  no ceiling. */
export function getMaxWidgetLines(config = loadConfig()): number {
  const lines = config.maxWidgetLines;
  if (lines === 0) return 0; // off
  if (typeof lines !== 'number' || lines < 3) return DEFAULT_MAX_WIDGET_LINES;
  return lines;
}

// Named keys accepted by pi-tui's `matchesKey` (keys.js switch on the parsed base key).
// parseKeyId lowercases the id before matching, so lowercase spellings are canonical.
const SPECIAL_KEYS = new Set([
  'escape',
  'esc',
  'enter',
  'return',
  'tab',
  'space',
  'backspace',
  'delete',
  'insert',
  'clear',
  'home',
  'end',
  'pageup',
  'pagedown',
  'up',
  'down',
  'left',
  'right',
  ...Array.from({ length: 12 }, (_, i) => `f${i + 1}`),
]);

const MODIFIERS = new Set(['ctrl', 'shift', 'alt', 'super']);

/** Validate a collapse-key spec against pi-tui's KeyId grammar (verbatim port from
 *  rpiv-ask-user-question). Exported for unit tests. */
export function isValidCollapseKeySpec(spec: string): boolean {
  // Mirror pi-tui's KeyId grammar strictly: zero or more distinct modifiers, then a
  // base key that is a single printable character or a named special key. A loose
  // check is not enough — pi-tui's `parseKeyId` takes the LAST `+`-part as the key
  // and ignores unknown parts, so a typo like `ctr+]` would silently match every
  // bare `]` keypress (and the raw terminal listener would consume them globally).
  if (!spec) return false;
  if (spec.startsWith('+') || spec.endsWith('+') || spec.includes('++')) return false;
  const parts = spec.split('+');
  const base = parts[parts.length - 1] ?? '';
  const modifiers = parts.slice(0, -1);
  if (modifiers.length !== new Set(modifiers).size) return false;
  if (!modifiers.every((m) => MODIFIERS.has(m))) return false;
  return base.length === 1
    ? /[a-z0-9_\-!@#$%^&*()|~`'":;,./<>?[\]{}=\\]/.test(base)
    : SPECIAL_KEYS.has(base);
}

/** Resolve the collapse/expand key from config, read fresh on every call
 *  (per-render / per-registration — no `/reload`); mirrors getMaxWidgetLines().
 *  Returns DEFAULT_COLLAPSE_KEY when the field is missing/non-string/empty/blank/
 *  invalid, COLLAPSE_KEY_OFF when set to the sentinel, or the lowercased validated
 *  spec. */
export function resolveCollapseKey(config = loadConfig()): CollapseKeySpec {
  const raw =
    typeof config.collapseKey === 'string' ? config.collapseKey.trim().toLowerCase() : undefined;
  if (raw === undefined || raw === '') return DEFAULT_COLLAPSE_KEY;
  if (raw === COLLAPSE_KEY_OFF) return COLLAPSE_KEY_OFF;
  return isValidCollapseKeySpec(raw) ? raw : DEFAULT_COLLAPSE_KEY;
}

export { validateGuidanceFields };
