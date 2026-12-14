// Tolerant reader of `claude agents --json [--all]`. It is the OFFICIAL source of state, but its format can
// change with any update: we take only what we understand, count what we do not, and never throw.
// An empty or malformed id is never accepted: a lookup by empty id once matched a real session.
import { isSessionId, ID8_PATTERN } from '../shared/ids.ts';

export const KNOWN_KINDS: ReadonlySet<string> = new Set(['interactive', 'background']);
export const KNOWN_STATUSES: ReadonlySet<string> = new Set(['busy', 'waiting', 'idle']);
export const KNOWN_STATES: ReadonlySet<string> = new Set(['working', 'blocked', 'done', 'failed', 'stopped']);
export const KNOWN_WAITING: ReadonlySet<string> = new Set([
  'permission prompt',
  'input needed',
  'dialog open',
  'sandbox request',
  'worker request',
]);

/** One entry of `agents --json`, already validated. */
export interface Agent {
  readonly sessionId: string;
  /** Background sessions only, and only when it matches the start of the sessionId. */
  readonly id8: string | null;
  readonly kind: string;
  readonly status: string | null;
  readonly state: string | null;
  readonly waitingFor: string | null;
  readonly pid: number | null;
  readonly cwd: string | null;
  readonly name: string | null;
  readonly startedAt: number | null;
}

export interface AgentsReading {
  readonly agents: readonly Agent[];
  /** Entries that could not be used (no valid sessionId, not an object...). */
  readonly discarded: number;
  /** Values or shapes we do not know ("status=shell", "id does not match the sessionId"...), to flag format drift. */
  readonly oddities: readonly string[];
}

function text(value: unknown, max = 500): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.trim();
  return clean === '' ? null : clean.slice(0, max);
}

function integer(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** Reads the whole output. Returns null when it is not a JSON array (cut output, error, another format). */
export function readAgents(output: string): AgentsReading | null {
  let data: unknown;
  try {
    data = JSON.parse(output);
  } catch {
    return null;
  }
  if (!Array.isArray(data)) return null;
  const agents: Agent[] = [];
  const oddities = new Set<string>();
  const seen = new Set<string>();
  let discarded = 0;
  for (const entry of data as unknown[]) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      discarded++;
      continue;
    }
    const e = entry as Record<string, unknown>;
    const sessionId = typeof e.sessionId === 'string' ? e.sessionId.toLowerCase() : '';
    if (!isSessionId(sessionId)) {
      discarded++;
      continue;
    }
    if (seen.has(sessionId)) {
      oddities.add('repeated sessionId');
      continue;
    }
    seen.add(sessionId);
    const kind = text(e.kind, 40) ?? 'unknown';
    const status = text(e.status, 40);
    const state = text(e.state, 40);
    const waitingFor = text(e.waitingFor, 80);
    if (!KNOWN_KINDS.has(kind)) oddities.add(`kind=${kind}`);
    if (status !== null && !KNOWN_STATUSES.has(status)) oddities.add(`status=${status}`);
    if (state !== null && !KNOWN_STATES.has(state)) oddities.add(`state=${state}`);
    if (waitingFor !== null && !KNOWN_WAITING.has(waitingFor)) oddities.add(`waitingFor=${waitingFor}`);
    let id8: string | null = null;
    const id = typeof e.id === 'string' ? e.id.toLowerCase() : null;
    if (id !== null && id !== '') {
      if (ID8_PATTERN.test(id) && sessionId.startsWith(id)) id8 = id;
      else oddities.add('id does not match the sessionId');
    }
    agents.push({
      sessionId,
      id8,
      kind,
      status,
      state,
      waitingFor,
      pid: integer(e.pid),
      cwd: text(e.cwd, 4096),
      name: text(e.name, 200),
      startedAt: integer(e.startedAt),
    });
  }
  return { agents, discarded, oddities: [...oddities].sort() };
}
