// Helpers for the hook tests: a real server with its private channel in a temporary folder, the real hook client run as a
// child process (as Claude Code runs it), and plain HTTP calls to the answer routes. No real Claude Code involved.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { StateSource } from '../../src/server/source.ts';
import { startServer, type RunningServer, type StartOptions } from '../../src/server/listen.ts';
import { login, pageHeaders, raw, type LoggedIn, type Reply } from './http.ts';

export const SID = '11111111-1111-4111-8111-111111111111';
export const SID2 = '22222222-2222-4222-8222-222222222222';

export const CLIENT = path.resolve(import.meta.dirname, '..', '..', 'plugin', 'hooks', 'client.ts');
export const RUN_SH = path.resolve(import.meta.dirname, '..', '..', 'plugin', 'hooks', 'run.sh');

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** A source that is not demo and shows nothing: the server believes it is the real thing. */
export function quietSource(states: Map<string, string> = new Map()): StateSource {
  return {
    demo: false,
    health: () => 'ok',
    terminals: () => [],
    flows: () => ({}),
    stateOf: (sid) => (states.get(sid) as ReturnType<NonNullable<StateSource['stateOf']>>) ?? null,
    start: () => undefined,
    stop: () => undefined,
  };
}

const made = new Set<string>();
// Every file of tests runs in its own process: its temporary folders are removed when that process ends.
process.once('exit', () => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

export function tempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), `atalaya-test-${prefix}-`));
  made.add(dir);
  return dir;
}

export interface HookServer {
  readonly server: RunningServer;
  readonly session: LoggedIn;
  readonly stateDir: string;
}

export async function hookServer(options: Partial<StartOptions> = {}): Promise<HookServer> {
  const stateDir = options.stateDir ?? path.join(tempDir('state'), 'atalaya');
  const server = await startServer({ port: 0, version: '0.0.0-test', source: quietSource(), stateDir, heartbeatMs: 200, ...options });
  const session = await login(server);
  return { server, session, stateDir };
}

export interface Exit {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly ms: number;
}

export interface Client {
  readonly child: ChildProcess;
  stdout: string;
  stderr: string;
  readonly exit: Promise<Exit>;
}

export interface ClientOptions {
  readonly stateDir: string;
  readonly stdin?: string;
  readonly env?: Record<string, string>;
  /** Run the guard script (what Claude Code really runs) instead of the client directly. */
  readonly viaGuard?: boolean;
}

export function runHook(kind: string, options: ClientOptions): Client {
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    HOME: process.env.HOME ?? '',
    ATALAYA_STATE_DIR: options.stateDir,
    CLAUDE_CODE_SESSION_ID: SID,
    CLAUDE_PID: String(process.pid),
    CLAUDE_CODE_ENTRYPOINT: 'cli',
    ...options.env,
  };
  const started = Date.now();
  const [file, args] = options.viaGuard === true ? ['/bin/sh', [RUN_SH, kind]] : [process.execPath, ['--no-warnings', CLIENT, kind]];
  const child = spawn(file, args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
  const client: Client = {
    child,
    stdout: '',
    stderr: '',
    exit: new Promise((resolve) => {
      child.on('close', (code, signal) => {
        resolve({ code, signal, ms: Date.now() - started });
      });
    }),
  };
  child.stdout.on('data', (chunk: Buffer) => {
    client.stdout += chunk.toString('utf8');
  });
  child.stderr.on('data', (chunk: Buffer) => {
    client.stderr += chunk.toString('utf8');
  });
  child.stdin.on('error', () => undefined);
  child.stdin.end(options.stdin ?? '');
  return client;
}

/** The stdin Claude Code gives a PermissionRequest hook (trimmed to what matters). */
export function permissionStdin(toolName: string, toolInput: Record<string, unknown>, sessionId: string = SID): string {
  return JSON.stringify({ session_id: sessionId, cwd: '/work/demo', permission_mode: 'default', hook_event_name: 'PermissionRequest', tool_name: toolName, tool_input: toolInput });
}

export function eventStdin(sessionId: string = SID, prompt = 'a prompt that must never travel'): string {
  return JSON.stringify({ session_id: sessionId, prompt, hook_event_name: 'UserPromptSubmit' });
}

export async function until(check: () => boolean, ms = 4_000): Promise<void> {
  const limit = Date.now() + ms;
  while (!check()) {
    if (Date.now() > limit) throw new Error('timed out waiting for a condition');
    await sleep(20);
  }
}

/** Headers of a request made by the page, with its session. */
export function pageAuth(hs: HookServer, extra: Record<string, string> = {}): Record<string, string> {
  return pageHeaders(hs.server, { Cookie: hs.session.cookie, 'X-Atalaya-CSRF': hs.session.csrf, ...extra });
}

export function post(hs: HookServer, route: string, body: unknown, extra: Record<string, string> = {}): Promise<Reply> {
  return raw({ port: hs.server.port, method: 'POST', path: route, headers: pageAuth(hs, extra), body: JSON.stringify(body) });
}

export function answer(hs: HookServer, id: string, body: unknown): Promise<Reply> {
  return post(hs, `/api/waits/${id}/answer`, body);
}

/** The id of the only open wait, waiting for it to appear. */
export async function openWaitId(hs: HookServer, count = 1): Promise<string> {
  await until(() => hs.server.ctx.waits.list().length >= count);
  const id = hs.server.ctx.waits.list().at(count - 1)?.id;
  if (id === undefined) throw new Error('no wait');
  return id;
}
