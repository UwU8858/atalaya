// Raw HTTP for the attack tests: node:http lets a test set Host, Origin and every other header freely,
// which a browser (or fetch) would not.
import http from 'node:http';
import { createDemoSource } from '../../src/server/demo.ts';
import { startServer, type RunningServer } from '../../src/server/listen.ts';

export interface Reply {
  readonly status: number;
  readonly headers: http.IncomingHttpHeaders;
  readonly text: string;
}

export interface RequestOptions {
  readonly port: number;
  readonly method?: string;
  readonly path?: string;
  readonly headers?: Record<string, string>;
  readonly body?: string;
}

export function raw(options: RequestOptions): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: options.port, method: options.method ?? 'GET', path: options.path ?? '/', headers: options.headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') });
        });
      },
    );
    req.on('error', reject);
    req.end(options.body);
  });
}

/** Headers a real page of this app would send. */
export function pageHeaders(server: RunningServer, extra: Record<string, string> = {}): Record<string, string> {
  return {
    Host: `localhost:${String(server.port)}`,
    Origin: `http://localhost:${String(server.port)}`,
    'Sec-Fetch-Site': 'same-origin',
    'Content-Type': 'application/json',
    ...extra,
  };
}

export interface LoggedIn {
  readonly cookie: string;
  readonly csrf: string;
}

/** Exchanges the start key like the page does. */
export async function login(server: RunningServer): Promise<LoggedIn> {
  const reply = await raw({
    port: server.port,
    method: 'POST',
    path: '/api/session',
    headers: pageHeaders(server),
    body: JSON.stringify({ key: server.ctx.auth.startKey }),
  });
  if (reply.status !== 200) throw new Error(`login failed: ${String(reply.status)} ${reply.text}`);
  const setCookie = reply.headers['set-cookie']?.[0] ?? '';
  const cookie = setCookie.split(';')[0] ?? '';
  const csrf = (JSON.parse(reply.text) as { csrf: string }).csrf;
  return { cookie, csrf };
}

export function demoServer(intervalMs = 60_000): Promise<RunningServer> {
  return startServer({ port: 0, version: '0.0.0-test', source: createDemoSource({ intervalMs }) });
}
