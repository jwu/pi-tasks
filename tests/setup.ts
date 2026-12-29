import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach } from 'vitest';

const configRoot = mkdtempSync(join(tmpdir(), 'pi-tasks-tests-'));
// Exercise the real legacy fallback without reading the user's ~/.config.
process.env.HOME = process.env.USERPROFILE = configRoot;
process.env.XDG_CONFIG_HOME = configRoot;

beforeEach(async () => {
  (await import('../extensions/task.ts')).__resetState();
  delete (globalThis as Record<symbol, unknown>)[Symbol.for('rpiv-i18n')];
});

afterAll(() => rmSync(configRoot, { recursive: true, force: true }));
