import { readFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';

// Only these assets are public. Never resolve request paths on disk.
const assets = new Map([
  ['/tasks', ['text/html', './dashboard/index.html']],
  ['/tasks/compare.css', ['text/css', './dashboard/compare.css']],
  ['/tasks/style.css', ['text/css', './dashboard/style.css']],
  ['/tasks/frames.js', ['text/javascript', '../assets/frames.js']],
  ['/tasks/dashboard.js', ['text/javascript', '../assets/dashboard.js']],
]);
const cache = new Map<string, Buffer>();

export function serveDashboard(path: string, res: ServerResponse) {
  const asset = assets.get(path);
  if (!asset) return false;
  const [type, file] = asset;
  const content = cache.get(path) ?? readFileSync(new URL(file, import.meta.url));
  cache.set(path, content);
  res
    .writeHead(200, {
      'Content-Type': `${type}; charset=utf-8`,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy':
        "default-src 'none'; frame-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    })
    .end(content);
  return true;
}
