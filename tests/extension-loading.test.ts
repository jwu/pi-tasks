import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DefaultResourceLoader, SettingsManager } from '@earendil-works/pi-coding-agent';
import { expect, test } from 'vitest';

test('Pi loads the single extension entry point from the package manifest', async () => {
  const packageDir = fileURLToPath(new URL('../', import.meta.url));
  const agentDir = await mkdtemp(join(tmpdir(), 'pi-tasks-load-'));
  try {
    const loader = new DefaultResourceLoader({
      cwd: agentDir,
      agentDir,
      settingsManager: SettingsManager.inMemory(),
      additionalExtensionPaths: [packageDir],
      noExtensions: true,
    });
    await loader.reload();
    const { extensions, errors } = loader.getExtensions();
    expect(errors).toEqual([]);
    expect(extensions.map(({ path }) => path)).toEqual([join(packageDir, 'extensions/index.ts')]);
  } finally {
    await rm(agentDir, { recursive: true, force: true });
  }
});
