import { fileURLToPath } from 'node:url';
import { verifyShipManifest } from '@juicesharp/rpiv-test-utils';
import { describe, expect, it } from 'vitest';

describe('publish manifest', () => {
  it('`package.json` `files` array covers every production .ts module across the tree', () => {
    const production = verifyShipManifest(
      fileURLToPath(new URL('../', import.meta.url)),
    ).missing.filter((file) => !file.startsWith('tests/') && file !== 'vitest.config.ts');
    expect(production).toEqual([]);
  });
});
