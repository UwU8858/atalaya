// The private channel of the hooks: HTTP/1.1 over a Unix socket in a folder only this user can enter
// (700), the socket itself 600, and a Bearer token in a file 600 that is new at every start. No browser
// and no other user reaches it. Everything in memory dies with the process; the two files are removed at
// stop, and a stale socket left by a crash is only ever a refused connection (the hooks then fail open).
//
//   POST /hook/v1/event       204 at once; the session and the kind of event, nothing else
//   POST /hook/v1/permission  204 (no decision) or a long 200 held open by the wait service
//   GET  /hook/v1/health      204
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { channelPaths, HOOK_ROUTES } from '../../plugin/hooks/protocol.ts';
import type { WaitService } from './service.ts';

/** Largest body a hook sends (a Write with a big file is the usual cause). More: 413, and the hook gives up. */
export const CHANNEL_BODY_MAX = 4 * 1024 * 1024;

export interface ChannelOptions {
  readonly stateDir: string;
  readonly service: WaitService;
  readonly onRejected?: (reason: string) => void;
}

function tokenMatches(header: string | undefined, token: string): boolean {
  if (header?.startsWith('Bearer ') !== true) return false;
  const a = createHash('sha256').update(header.slice(7)).digest();
  const b = createHash('sha256').update(token).digest();
  return timingSafeEqual(a, b);
}

/** A folder that exists, is a real folder (not a link) and belongs to this user, with mode 700. */
function privateFolder(folder: string): void {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const info = lstatSync(folder);
  if (!info.isDirectory()) throw new Error(`${folder} is not a folder.`);
  if (process.getuid !== undefined && info.uid !== process.getuid()) throw new Error(`${folder} belongs to another user.`);
  chmodSync(folder, 0o700);
}

/** Is something already listening on that socket? (Another Atalaya using the same folder.) */
function inUse(socketPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = net.connect(socketPath);
    probe.once('connect', () => {
      probe.destroy();
      resolve(true);
    });
    probe.once('error', () => {
      resolve(false);
    });
  });
}

function parseJson(body: Buffer): unknown {
  try {
    return JSON.parse(body.toString('utf8')) as unknown;
  } catch {
    return null;
  }
}

export class HookChannel {
  readonly #o: ChannelOptions;
  readonly #paths: ReturnType<typeof channelPaths>;
  readonly #token = randomBytes(32).toString('base64url');
  #server: Server | null = null;

  constructor(options: ChannelOptions) {
    this.#o = options;
    this.#paths = channelPaths(options.stateDir);
  }

  get socketPath(): string {
    return this.#paths.socket;
  }

  get headersPath(): string {
    return this.#paths.headers;
  }

  async start(): Promise<void> {
    privateFolder(this.#o.stateDir);
    privateFolder(this.#paths.runDir);
    if (lstatSync(this.#paths.socket, { throwIfNoEntry: false }) !== undefined) {
      if (await inUse(this.#paths.socket)) throw new Error('Another Atalaya is already running with the same state folder.');
      rmSync(this.#paths.socket, { force: true });
    }
    const server = createServer((req, res) => {
      this.#serve(req, res);
    });
    // A wait lasts up to two hours: the limits are on receiving the request, not on the answer.
    server.requestTimeout = 30_000;
    server.headersTimeout = 10_000;
    server.keepAliveTimeout = 1_000;
    server.timeout = 0;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.#paths.socket, () => {
        server.off('error', reject);
        resolve();
      });
    });
    chmodSync(this.#paths.socket, 0o600);
    // The token is written only after the socket is up and private; the hooks need both.
    const temporary = path.join(this.#o.stateDir, `.hook-headers.${String(process.pid)}`);
    writeFileSync(temporary, `Authorization: Bearer ${this.#token}\n`, { mode: 0o600 });
    renameSync(temporary, this.#paths.headers);
    this.#server = server;
  }

  async close(): Promise<void> {
    const server = this.#server;
    this.#server = null;
    // Never touch the files unless this channel is the one that made them (a second Atalaya that was refused must
    // leave the first one's socket and token alone).
    if (server === null) return;
    rmSync(this.#paths.headers, { force: true });
    this.#o.service.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
    rmSync(this.#paths.socket, { force: true });
  }

  #reject(req: IncomingMessage, res: ServerResponse, status: number, reason: string): void {
    this.#o.onRejected?.(reason);
    req.resume();
    res.writeHead(status).end();
  }

  #serve(req: IncomingMessage, res: ServerResponse): void {
    if (!tokenMatches(req.headers.authorization, this.#token)) { this.#reject(req, res, 401, 'token'); return; }
    const route = (req.url ?? '').split('?')[0] ?? '';
    if (req.method === 'GET' && route === HOOK_ROUTES.health) {
      req.resume();
      res.writeHead(204).end();
      return;
    }
    if (req.method !== 'POST' || (route !== HOOK_ROUTES.event && route !== HOOK_ROUTES.permission)) { this.#reject(req, res, 404, 'route'); return; }
    const chunks: Buffer[] = [];
    let total = 0;
    let tooBig = false;
    req.on('data', (chunk: Buffer) => {
      if (tooBig) return;
      total += chunk.length;
      if (total > CHANNEL_BODY_MAX) {
        tooBig = true;
        chunks.length = 0;
        res.writeHead(413, { Connection: 'close' }).end();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooBig) return;
      try {
        const payload = parseJson(Buffer.concat(chunks));
        if (route === HOOK_ROUTES.event) {
          res.writeHead(204).end();
          this.#o.service.handleEvent(payload);
        } else {
          this.#o.service.handlePermission(req.headers, payload, res);
        }
      } catch {
        // Fail open: no decision, and the terminal goes on as usual.
        if (!res.headersSent) res.writeHead(204).end();
        else if (!res.writableEnded) res.end();
      }
    });
    req.on('error', () => {
      res.destroy();
    });
  }
}
