// The hook client: what Claude Code runs for each of the five hooks of the Atalaya plugin.
//   node client.ts permission | session-start | user-prompt-submit | stop | session-end
//
// It FAILS OPEN: whatever goes wrong (Atalaya off, no socket, bad token, unreadable input, an error of
// its own) it exits with 0 and prints nothing, never to stderr either, so the terminal goes on exactly as if
// Atalaya did not exist. The only thing it ever prints is one of the outputs built by `buildOutput`.
//
// Node only, no dependencies, nothing outside this folder.
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { request, type ClientRequest } from 'node:http';
import { homedir } from 'node:os';
import {
  buildOutput,
  channelPaths,
  filterHeader,
  HOOK_HEADERS,
  HOOK_ROUTES,
  isHookEvent,
  readPermissionInput,
  stateDirectory,
  UUID_PATTERN,
  type PermissionInput,
} from './protocol.ts';

/** `timeout` installed in hooks.json for PermissionRequest is 7200 s; this client stops 5 s earlier. */
const DEADLINE_MS = 7_195_000;
const NO_BYTES_MS = 45_000;
const WATCH_PARENT_MS = 2_000;
const STDIN_MAX = 16 * 1024 * 1024;
const EVENT_TOTAL_MS = 800;

/** Tests may SHORTEN a time with a variable; they can never make it longer. */
function shortened(name: string, normal: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? Math.min(value, normal) : normal;
}

let finished = false;

function leave(output?: string): void {
  if (finished) return;
  finished = true;
  if (output === undefined) process.exit(0);
  const done = (): never => process.exit(0);
  setTimeout(done, 1_000).unref();
  process.stdout.on('error', done);
  process.stdout.write(output, done);
}

process.on('uncaughtException', () => {
  leave();
});
process.on('unhandledRejection', () => {
  leave();
});

function readStdin(max: number): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    process.stdin.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > max) {
        resolve(null);
        process.stdin.destroy();
        return;
      }
      chunks.push(chunk);
    });
    process.stdin.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    process.stdin.on('error', () => {
      resolve(null);
    });
  });
}

interface Channel {
  readonly socket: string;
  readonly authorization: string;
}

/**
 * The socket and the token, or null when Atalaya is not running. The socket must be a socket that belongs to
 * this user: the token is never sent anywhere else.
 */
function openChannel(): Channel | null {
  const paths = channelPaths(stateDirectory(process.env, homedir()));
  try {
    const socket = lstatSync(paths.socket);
    if (!socket.isSocket() || (process.getuid !== undefined && socket.uid !== process.getuid())) return null;
    const file = lstatSync(paths.headers);
    if (!file.isFile() || (process.getuid !== undefined && file.uid !== process.getuid())) return null;
    for (const line of readFileSync(paths.headers, 'utf8').split('\n')) {
      const match = /^Authorization:\s*(Bearer [A-Za-z0-9_-]{20,200})\s*$/.exec(line);
      if (match?.[1] !== undefined) return { socket: paths.socket, authorization: match[1] };
    }
  } catch {
    // no socket or no token: Atalaya is not running
  }
  return null;
}

function sessionHeaders(): Record<string, string> {
  const sessionId = filterHeader(process.env.CLAUDE_CODE_SESSION_ID);
  return {
    [HOOK_HEADERS.session]: UUID_PATTERN.test(sessionId) ? sessionId : '',
    [HOOK_HEADERS.pid]: filterHeader(process.env.CLAUDE_PID),
    [HOOK_HEADERS.entry]: filterHeader(process.env.CLAUDE_CODE_ENTRYPOINT),
  };
}

/** SessionStart, UserPromptSubmit, Stop, SessionEnd: tell Atalaya something happened. Never waits for anything. */
async function reportEvent(event: string, channel: Channel): Promise<void> {
  const stdin = await readStdin(STDIN_MAX);
  if (stdin === null) { leave(); return; }
  let sessionId: unknown;
  try {
    sessionId = (JSON.parse(stdin.toString('utf8')) as { session_id?: unknown }).session_id;
  } catch {
    leave(); return;
  }
  if (typeof sessionId !== 'string' || !UUID_PATTERN.test(sessionId)) { leave(); return; }
  // Only the session and the kind of event travel: never the prompt, never the tool input.
  const body = JSON.stringify({ session_id: sessionId, event });
  setTimeout(() => {
    leave();
  }, EVENT_TOTAL_MS).unref();
  const req = request({
    socketPath: channel.socket,
    method: 'POST',
    path: HOOK_ROUTES.event,
    timeout: EVENT_TOTAL_MS,
    headers: { Authorization: channel.authorization, 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(body)), ...sessionHeaders() },
  });
  req.on('response', (res) => {
    res.resume();
    leave();
  });
  req.on('timeout', () => req.destroy());
  req.on('error', () => {
    leave();
  });
  req.end(body);
}

/** PermissionRequest: ask Atalaya and wait (up to ~2 hours) for the person to decide there. */
async function askPermission(channel: Channel): Promise<void> {
  const stdin = await readStdin(STDIN_MAX);
  if (stdin === null) { leave(); return; }
  let input: PermissionInput | null;
  try {
    input = readPermissionInput(JSON.parse(stdin.toString('utf8')));
  } catch {
    input = null;
  }
  // `claude -p` has nobody to ask, and an unreadable input is not worth a wait.
  if (input === null || process.env.CLAUDE_CODE_ENTRYPOINT === 'sdk-cli') { leave(); return; }
  const deadline = shortened('ATALAYA_HOOK_DEADLINE_MS', DEADLINE_MS);
  const noBytes = shortened('ATALAYA_HOOK_NO_BYTES_MS', NO_BYTES_MS);
  const started = Date.now();
  const body = JSON.stringify({ session_id: input.sessionId, tool_name: input.toolName, tool_input: input.toolInput, cwd: input.cwd, agent_id: input.agentId });
  const parent = process.ppid;
  const claudePid = Number(process.env.CLAUDE_PID ?? 0);
  let current: ClientRequest | null = null;

  setTimeout(() => {
    current?.destroy();
    leave();
  }, deadline).unref();

  // Every 2 s: is my parent (and claude) still there? If not, nobody waits for me any more.
  setInterval(() => {
    if (process.ppid !== parent) leave();
    if (Number.isInteger(claudePid) && claudePid > 1) {
      try {
        process.kill(claudePid, 0);
      } catch {
        leave();
      }
    }
  }, WATCH_PARENT_MS).unref();

  const req = request({
    socketPath: channel.socket,
    method: 'POST',
    path: HOOK_ROUTES.permission,
    headers: {
      Authorization: channel.authorization,
      'Content-Type': 'application/json',
      'Content-Length': String(Buffer.byteLength(body)),
      ...sessionHeaders(),
      [HOOK_HEADERS.deadlineMs]: String(Math.max(1, deadline - (Date.now() - started))),
    },
  });
  current = req;
  // 45 s without a byte (also before the headers): the server is stuck. The heartbeat keeps this quiet.
  let watchdog = setTimeout(() => req.destroy(new Error('no-bytes')), noBytes);
  const rearm = (): void => {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => req.destroy(new Error('no-bytes')), noBytes);
  };
  req.on('response', (res) => {
    rearm();
    if (res.statusCode !== 200) {
      // 204 (nobody to ask), 4xx (not accepted) or anything else: no decision.
      res.resume();
      leave(); return;
    }
    let text = '';
    res.setEncoding('utf8');
    res.on('data', (chunk: string) => {
      rearm();
      if (text.length < 1024 * 1024) text += chunk;
    });
    res.on('end', () => {
      clearTimeout(watchdog);
      if (!res.complete || text.trim() === '') { leave(); return; }
      const built = buildOutput(input, text.trim());
      if (built.ok) leave(built.output);
      else leave();
    });
    // A connection cut half way (Atalaya restarted or stopped) is NOT "no decision" from the person, but
    // the safe thing is the same: leave, and the terminal asks as usual.
    res.on('close', () => {
      clearTimeout(watchdog);
      if (!res.complete) leave();
    });
  });
  req.on('error', () => {
    clearTimeout(watchdog);
    leave();
  });
  req.end(body);
}

export async function main(argv: readonly string[]): Promise<void> {
  const kind = argv[0] ?? '';
  if (process.env.ATALAYA_HOOKS === 'off') { leave(); return; }
  if (kind !== 'permission' && !isHookEvent(kind)) { leave(); return; }
  const channel = openChannel();
  if (channel === null) { leave(); return; }
  if (kind === 'permission') return askPermission(channel);
  return reportEvent(kind, channel);
}

/** Is this file the one that was started? Compared by real path: through a link (macOS /tmp, a linked plugin folder) the texts differ. */
function startedDirectly(): boolean {
  const started = process.argv[1];
  if (started === undefined) return false;
  try {
    return realpathSync(started) === realpathSync(import.meta.filename);
  } catch {
    return started === import.meta.filename;
  }
}

if (startedDirectly()) {
  process.stdin.on('error', () => undefined);
  void main(process.argv.slice(2));
}
