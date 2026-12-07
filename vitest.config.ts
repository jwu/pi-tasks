import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@juicesharp/rpiv-test-utils': fileURLToPath(
        new URL('./tests/upstream/index.ts', import.meta.url),
      ),
    },
  },
  test: {
    setupFiles: ['./tests/setup.ts'],
    maxWorkers: 4,
    unstubGlobals: true,
    clearMocks: true,
    restoreMocks: true,
  },
});
