// The built page (web/), served by the server itself: no CDN, no external fonts or scripts.
// Only files inside the folder are served (no links that escape it, no hidden files).
import { readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { MESSAGES, sendError } from './replies.ts';

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

/** Real path of the requested file inside `root`, or null if it does not exist, escapes or is hidden. */
export function resolveFile(root: string, requested: string): string | null {
  let relative: string;
  try {
    relative = decodeURIComponent(requested.split('?')[0] ?? '');
  } catch {
    return null;
  }
  if (relative.includes('\0')) return null;
  const parts = relative.split('/').filter((p) => p !== '');
  if (parts.some((p) => p.startsWith('.') || p.includes('\\'))) return null;
  let realRoot: string;
  try {
    realRoot = realpathSync(root);
  } catch {
    return null;
  }
  const candidate = path.resolve(realRoot, ...parts);
  if (candidate !== realRoot && !candidate.startsWith(realRoot + path.sep)) return null;
  try {
    const real = realpathSync(candidate);
    if (real !== realRoot && !real.startsWith(realRoot + path.sep)) return null;
    return statSync(real).isFile() ? real : null;
  } catch {
    return null;
  }
}

export function registerStatic(app: FastifyInstance, root: string): void {
  // The page shell is public, except that a wildcard never makes an /api-looking path public: unknown /api
  // paths still need a session (see security.ts). Fastify adds the HEAD route of each GET by itself.
  app.route({
    method: 'GET',
    url: '/*',
    config: { public: true },
    handler: (req, reply) => {
      const route = req.url.split('?')[0] ?? '/';
      // /api never serves files: an unknown API route is a plain 404.
      if (/^\/api(?:\/|$)/.test(route)) return sendError(reply, 404, 'not_found', MESSAGES.notFound);
      const file = resolveFile(root, route === '/' ? '/index.html' : route);
      if (file === null) return sendError(reply, 404, 'not_found', MESSAGES.notFound);
      const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
      return reply
        .code(200)
        .type(type)
        .header('Cache-Control', 'no-cache')
        .send(req.method === 'HEAD' ? '' : readFileSync(file));
    },
  });
}
