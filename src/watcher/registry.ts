// Hints from Claude Code's own session registry: `<sessions dir>/<pid>.json` (normally under ~/.claude/sessions).
// They give extra data and an immediate hint while the official `claude agents` query is on its way.
// The format is not documented: reading is tolerant and anything not understood is ignored.
//
// Only `<pid>.json` files are read, and only the fields used here. Never any `.key` file. Read-only.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { isSessionId } from '../shared/ids.ts';

const SESSION_FILE = /^(\d{1,9})\.json$/;
/** A registry file bigger than this is not a registry file (ignored without reading it whole). */
const MAX_BYTES = 64 * 1024;

/** What is used from `sessions/<pid>.json`. */
export interface RegistryEntry {
  readonly pid: number;
  readonly sessionId: string;
  readonly kind: string | null;
  /** Claude Code's value as is (`busy`, `idle`, `waiting`, `shell`...); see `normalizedStatus`. */
  readonly status: string | null;
  readonly waitingFor: string | null;
  /** `cli` or `sdk-cli` (the `-p` runs), among others. */
  readonly entrypoint: string | null;
  readonly name: string | null;
  readonly cwd: string | null;
  /** Process start time (field 22 of /proc/<pid>/stat): avoids mistaking a recycled pid for the session. */
  readonly procStart: string | null;
  readonly statusUpdatedAt: number | null;
  readonly startedAt: number | null;
  readonly version: string | null;
}

function text(value: unknown, max = 500): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.slice(0, max) : null;
}

function integer(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function readSmallJson(file: string): Record<string, unknown> | null {
  try {
    const content = readFileSync(file);
    if (content.length > MAX_BYTES) return null;
    const data: unknown = JSON.parse(content.toString('utf8'));
    return typeof data === 'object' && data !== null && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
  } catch {
    return null; // half written, deleted in the meantime or another format
  }
}

/** Field 22 of /proc/<pid>/stat (start time in ticks), or null when the process no longer exists. */
export function processStartTime(pid: number, procDir = '/proc'): string | null {
  try {
    const stat = readFileSync(path.join(procDir, String(pid), 'stat'), 'utf8');
    // The command name (field 2) may contain spaces and parentheses: count from the last ")".
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return fields[19] ?? null;
  } catch {
    return null;
  }
}

/** Signal 0 only asks whether the process exists ("not allowed" still means it does). */
export function aliveBySignal(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (cause) {
    return (cause as { code?: unknown }).code === 'EPERM';
  }
}

/** Is the process that wrote the entry still alive (same pid and same start)? */
export function isProcessAlive(pid: number, procStart: string | null, procDir = '/proc'): boolean {
  // Without /proc (macOS) the start time cannot be read: ask the system whether the process exists.
  if (procDir === '/proc' && !existsSync('/proc/self/stat')) return aliveBySignal(pid);
  const start = processStartTime(pid, procDir);
  if (start === null) return false;
  return procStart === null || procStart === start;
}

/** Reads one `sessions/<pid>.json`. Returns null when it is not understood. */
export function readRegistryEntry(file: string): RegistryEntry | null {
  const name = SESSION_FILE.exec(path.basename(file));
  if (name?.[1] === undefined) return null;
  const d = readSmallJson(file);
  if (d === null) return null;
  const pid = integer(d.pid) ?? Number(name[1]);
  const sessionId = typeof d.sessionId === 'string' ? d.sessionId.toLowerCase() : '';
  if (!isSessionId(sessionId) || pid <= 0) return null;
  return {
    pid,
    sessionId,
    kind: text(d.kind, 40),
    status: text(d.status, 40),
    waitingFor: text(d.waitingFor, 80),
    entrypoint: text(d.entrypoint, 40),
    name: text(d.name, 200),
    cwd: text(d.cwd, 4096),
    procStart: typeof d.procStart === 'string' || typeof d.procStart === 'number' ? String(d.procStart).slice(0, 40) : null,
    statusUpdatedAt: integer(d.statusUpdatedAt),
    startedAt: integer(d.startedAt),
    version: text(d.version, 40),
  };
}

/** Registry of the LIVE sessions: sessionId -> entry (when two files share a session, the newer one wins). */
export function readRegistry(dir: string, procDir = '/proc'): Map<string, RegistryEntry> {
  const result = new Map<string, RegistryEntry>();
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return result;
  }
  for (const name of names) {
    if (!SESSION_FILE.test(name)) continue; // never the .key files
    const entry = readRegistryEntry(path.join(dir, name));
    if (entry === null || !isProcessAlive(entry.pid, entry.procStart, procDir)) continue;
    const previous = result.get(entry.sessionId);
    if (previous === undefined || (entry.startedAt ?? 0) >= (previous.startedAt ?? 0)) result.set(entry.sessionId, entry);
  }
  return result;
}

/** Normalizes the registry status the way `agents` does: `shell` is reported there as `busy`. */
export function normalizedStatus(status: string | null): string | null {
  if (status === 'shell') return 'busy';
  return status;
}
