// Node skips native TypeScript stripping inside node_modules. Keep the fallback
// local to this package and the detached process for npm installations.
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { registerHooks, stripTypeScriptTypes } from 'node:module';

const root = new URL('../', import.meta.url).href;
if (root.includes('/node_modules/')) {
  registerHooks({
    load(url, context, next) {
      if (!url.startsWith(root) || !url.endsWith('.ts')) return next(url, context);
      return { format: 'module', source: stripTypeScriptTypes(readFileSync(new URL(url), 'utf8')), shortCircuit: true };
    }
  });
}

const { startServer } = await import('./server.ts');
const { stop } = await startServer();
const { readJson, stateHome } = await import('./store.ts');
async function shutdown() {
  await stop();
  const lock = join(stateHome(), 'daemon.lock');
  if (readJson(lock)?.pid === process.pid) rmSync(lock, { force: true });
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
