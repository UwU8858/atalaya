// Child processes: always spawn with an argument list and no shell, an absolute path, stdin closed,
// a deadline, a kill of the whole process group and an allow-listed environment.
import { spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import path from 'node:path';

/** Variables that reach child processes. Everything else stays out (above all CLAUDE_* and ANTHROPIC_*). */
export const ALLOWED_VARIABLES = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'LANG',
  'LC_ALL',
  'TERM',
  'TZ',
  'TMPDIR',
  'XDG_RUNTIME_DIR',
  'WSL_DISTRO_NAME',
  'WSL_INTEROP',
  // Where the running Atalaya keeps its private channel: a terminal it opens must find the same one.
  'ATALAYA_STATE_DIR',
] as const;

/** Never passed on, even if somebody adds them to the list by mistake. */
const FORBIDDEN_VARIABLES = /^(?:CLAUDECODE$|CLAUDE_|ANTHROPIC_)/;

/** A copy of `env` with only the allow-listed variables. */
export function allowedEnvironment(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const result: Record<string, string> = {};
  for (const name of ALLOWED_VARIABLES) {
    const value = env[name];
    if (value !== undefined && !FORBIDDEN_VARIABLES.test(name)) result[name] = value;
  }
  return result;
}

/**
 * Resolves `command` to an absolute path. An absolute command is only checked for being executable;
 * a bare name is looked up in the absolute folders of `pathText`. Returns null when nothing matches.
 */
export function resolveExecutable(command: string, pathText: string = process.env.PATH ?? ''): string | null {
  if (path.isAbsolute(command)) return isExecutable(command) ? command : null;
  if (command.includes('/')) return null;
  for (const folder of pathText.split(path.delimiter)) {
    if (folder === '' || !path.isAbsolute(folder)) continue;
    const candidate = path.join(folder, command);
    if (isExecutable(candidate)) return candidate;
  }
  return null;
}

function isExecutable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export interface ProcessResult {
  readonly code: number | null;
  readonly signal: string | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly ms: number;
  /** The deadline passed and the process group was killed. */
  readonly timedOut: boolean;
  /** One of the outputs hit the byte cap and the rest was dropped. */
  readonly truncated: boolean;
  /** The process could not start (for example ENOENT); null otherwise. */
  readonly error: string | null;
}

export interface ProcessOptions {
  readonly timeoutMs: number;
  readonly cwd?: string;
  readonly env?: Record<string, string>;
  /** Cap, in characters, kept from each output. Default 64 KiB. */
  readonly maxBytes?: number;
}

function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
}

/** Runs a child and waits for it to end (or for the deadline, when its process group is killed). */
export function runProcess(file: string, args: readonly string[], options: ProcessOptions): Promise<ProcessResult> {
  if (!path.isAbsolute(file)) return Promise.reject(new Error(`runProcess: the path must be absolute (${file})`));
  const maxBytes = options.maxBytes ?? 64 * 1024;
  const start = performance.now();
  return new Promise((resolve) => {
    const child = spawn(file, [...args], {
      cwd: options.cwd ?? '/',
      env: options.env ?? allowedEnvironment(),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
      shell: false,
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let truncated = false;
    let finished = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child.pid);
    }, options.timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (stdout.length + chunk.length > maxBytes) truncated = true;
      if (stdout.length < maxBytes) stdout += chunk.slice(0, maxBytes - stdout.length);
    });
    child.stderr.on('data', (chunk: string) => {
      if (stderr.length + chunk.length > maxBytes) truncated = true;
      if (stderr.length < maxBytes) stderr += chunk.slice(0, maxBytes - stderr.length);
    });
    const finish = (code: number | null, signal: string | null, error: string | null): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr, ms: Math.round(performance.now() - start), timedOut, truncated, error });
    };
    child.on('error', (error) => {
      finish(null, null, error.message);
    });
    child.on('close', (code, signal) => {
      finish(code, signal, null);
    });
  });
}
