import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, vi } from 'vitest';

vi.mock('@juicesharp/rpiv-config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@juicesharp/rpiv-config')>();
  return {
    ...actual,
    loadJsonConfigWithLegacyFallback: (name: string) =>
      actual.loadJsonConfig(actual.configPath(name)),
  };
});

const configRoot = mkdtempSync(join(tmpdir(), 'pi-tasks-tests-'));
process.env.XDG_CONFIG_HOME = configRoot;

beforeEach(async () => {
  (await import('../extensions/task.ts')).__resetState();
  delete (globalThis as Record<symbol, unknown>)[Symbol.for('rpiv-i18n')];
});

afterAll(() => rmSync(configRoot, { recursive: true, force: true }));
