// The lookout decides WHEN to ask `claude agents --json --all`. Each question costs about half a second of
// CPU and ~140 MB of peak memory in the child, so it is never asked just because time passed:
//  - never two at once, and at least 3 s apart;
//  - requests that arrive together are merged (250 ms);
//  - triggers: start, a change in Claude Code's session registry (`sessions/<pid>.json`), a known process
//    that died (checked in /proc every 5 s: microseconds), and a safety question every minute;
//  - the registry already says busy/idle/waiting, so it is applied at once as a hint; a confirmation is only
//    asked soon when it matters (a new session, something waiting for a person, a session that ended). The
//    busy <-> idle back and forth is confirmed by the minute-by-minute safety question.
// If `claude` is missing or fails three times in a row the health says so; the list stays as it was.
import { watch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import type { SourceHealth } from '../shared/api.ts';
import { readAgents, type AgentsReading } from './agents.ts';
import type { Terminals } from './terminals.ts';
import { isProcessAlive, normalizedStatus, readRegistry, readRegistryEntry, type RegistryEntry } from './registry.ts';
import type { ProcessResult } from '../util/process.ts';

export interface LookoutTimings {
  readonly minGapMs: number;
  readonly groupMs: number;
  /** Longest wait for a request that is not urgent (the busy <-> idle back and forth). */
  readonly flapMs: number;
  readonly safetyMs: number;
  readonly processesMs: number;
  readonly retryWatchMs: number;
  readonly registryDebounceMs: number;
}

export const LOOKOUT_TIMINGS: LookoutTimings = Object.freeze({
  minGapMs: 3_000,
  groupMs: 250,
  flapMs: 60_000,
  safetyMs: 60_000,
  processesMs: 5_000,
  retryWatchMs: 60_000,
  registryDebounceMs: 100,
});

export type QueryReason = 'start' | 'registry' | 'process' | 'safety' | 'flap' | 'manual';

export interface LookoutOptions {
  /** Runs `claude agents --json --all`; null when `claude` is not installed. */
  readonly ask: () => Promise<ProcessResult | null>;
  readonly terminals: Terminals;
  /** Claude Code's folder (normally `~/.claude`). */
  readonly claudeDir: string;
  readonly now: () => number;
  /** Which terminals count (by working folder). Default: all. */
  readonly accept?: (cwd: string | null) => boolean;
  /** After every answer that was understood. */
  readonly onQuery?: () => void;
  readonly timings?: Partial<LookoutTimings>;
  /** Folder that stands in for /proc (tests). */
  readonly proc?: string;
}

export interface LookoutStats {
  readonly queries: number;
  readonly failed: number;
  readonly lastMs: number | null;
  readonly byReason: Readonly<Record<string, number>>;
  readonly health: SourceHealth;
}

const FAILURES_FOR_WARNING = 3;

export class Lookout {
  readonly #o: LookoutOptions;
  readonly #t: LookoutTimings;
  readonly #watchers = new Map<string, FSWatcher>();
  readonly #clocks: NodeJS.Timeout[] = [];
  readonly #pending = new Map<string, NodeJS.Timeout>();
  /** The last registry signature seen per pid: nothing is done when it did not change. */
  readonly #signatures = new Map<string, string>();
  #scheduled: { readonly at: number; readonly clock: NodeJS.Timeout } | null = null;
  #running: Promise<void> | null = null;
  #followUp: { readonly urgent: boolean; readonly reason: QueryReason } | null = null;
  #safety: NodeJS.Timeout | null = null;
  #deadAsked = new Set<string>();
  #lastStart = 0;
  #lastEnd: number | null = null;
  #failures = 0;
  #stopped = true;
  #queries = 0;
  #failed = 0;
  #health: SourceHealth = 'starting';
  readonly #byReason: Record<string, number> = {};

  constructor(options: LookoutOptions) {
    this.#o = options;
    this.#t = { ...LOOKOUT_TIMINGS, ...options.timings };
  }

  get stats(): LookoutStats {
    return { queries: this.#queries, failed: this.#failed, lastMs: this.#lastEnd, byReason: { ...this.#byReason }, health: this.#health };
  }

  get health(): SourceHealth {
    return this.#health;
  }

  get #sessionsDir(): string {
    return path.join(this.#o.claudeDir, 'sessions');
  }

  start(): void {
    if (!this.#stopped) return;
    this.#stopped = false;
    this.#watchRegistry();
    const processes = setInterval(() => {
      this.#checkProcesses();
    }, this.#t.processesMs);
    processes.unref();
    const retry = setInterval(() => {
      this.#watchRegistry();
    }, this.#t.retryWatchMs);
    retry.unref();
    this.#clocks.push(processes, retry);
    this.request('start', true);
  }

  stop(): void {
    this.#stopped = true;
    for (const clock of this.#clocks) clearInterval(clock);
    this.#clocks.length = 0;
    if (this.#scheduled !== null) clearTimeout(this.#scheduled.clock);
    this.#scheduled = null;
    if (this.#safety !== null) clearTimeout(this.#safety);
    this.#safety = null;
    for (const clock of this.#pending.values()) clearTimeout(clock);
    this.#pending.clear();
    for (const watcher of this.#watchers.values()) watcher.close();
    this.#watchers.clear();
  }

  /**
   * Asks for a query. Urgent: as soon as 3 s have passed since the last one. Not urgent: at most once
   * every `flapMs`. Requests made while a query runs are merged into one more query afterwards.
   */
  request(reason: QueryReason, urgent: boolean): void {
    if (this.#stopped) return;
    if (this.#running !== null) {
      if (this.#followUp === null || (urgent && !this.#followUp.urgent)) this.#followUp = { urgent, reason };
      return;
    }
    const now = Date.now();
    const gap = urgent ? this.#t.minGapMs : this.#t.flapMs;
    const at = Math.max(now + this.#t.groupMs, this.#lastStart + gap);
    if (this.#scheduled !== null) {
      if (this.#scheduled.at <= at) return;
      clearTimeout(this.#scheduled.clock);
    }
    const clock = setTimeout(() => {
      this.#scheduled = null;
      this.#running = this.#query(reason).finally(() => {
        this.#running = null;
        const next = this.#followUp;
        this.#followUp = null;
        if (next !== null) this.request(next.reason, next.urgent);
      });
    }, at - now);
    clock.unref();
    this.#scheduled = { at, clock };
  }

  async #query(reason: QueryReason): Promise<void> {
    if (this.#stopped) return;
    this.#lastStart = Date.now();
    this.#byReason[reason] = (this.#byReason[reason] ?? 0) + 1;
    try {
      const result = await this.#o.ask();
      if (result === null) {
        this.#health = 'no_claude';
        this.#failed++;
        return;
      }
      const reading = result.code === 0 && !result.timedOut && !result.truncated ? readAgents(result.stdout) : null;
      if (reading === null) {
        this.#failures++;
        this.#failed++;
        if (this.#failures >= FAILURES_FOR_WARNING) this.#health = 'failing';
        return;
      }
      this.#failures = 0;
      this.#queries++;
      this.#health = 'ok';
      this.#apply(reading);
      this.#lastEnd = Date.now();
      this.#o.onQuery?.();
    } catch {
      this.#failures++;
      this.#failed++;
      if (this.#failures >= FAILURES_FOR_WARNING) this.#health = 'failing';
    } finally {
      this.#scheduleSafety();
    }
  }

  #accepts(cwd: string | null): boolean {
    return this.#o.accept === undefined || this.#o.accept(cwd);
  }

  #apply(reading: AgentsReading): void {
    const registry = new Map<string, RegistryEntry>();
    for (const [sid, entry] of readRegistry(this.#sessionsDir, this.#o.proc)) {
      if (this.#accepts(entry.cwd)) registry.set(sid, entry);
    }
    for (const entry of registry.values()) this.#signatures.set(String(entry.pid), signature(entry));
    const accepted: AgentsReading = { ...reading, agents: reading.agents.filter((agent) => this.#accepts(agent.cwd)) };
    this.#o.terminals.applyQuery(accepted, registry, this.#o.now());
  }

  #scheduleSafety(): void {
    if (this.#stopped) return;
    if (this.#safety !== null) clearTimeout(this.#safety);
    this.#safety = setTimeout(() => {
      this.#safety = null;
      this.request('safety', false);
    }, this.#t.safetyMs);
    this.#safety.unref();
  }

  // ---- the registry ----------------------------------------------------------------------------------------

  #watchRegistry(): void {
    if (this.#stopped || this.#watchers.has(this.#sessionsDir)) return;
    try {
      const watcher = watch(this.#sessionsDir, { persistent: false }, (_type, name) => {
        if (typeof name === 'string') this.#registryChanged(name);
      });
      watcher.on('error', () => {
        watcher.close();
        this.#watchers.delete(this.#sessionsDir); // tried again at the next retry
      });
      this.#watchers.set(this.#sessionsDir, watcher);
    } catch {
      // No sessions folder yet (Claude Code has not run): tried again later.
    }
  }

  #registryChanged(name: string): void {
    const m = /^(\d{1,9})\.json$/.exec(name);
    if (m?.[1] === undefined) return; // `.key` files and temporary files are never read
    const pid = m[1];
    // Claude Code writes in bursts: wait for it to finish.
    const previous = this.#pending.get(pid);
    if (previous !== undefined) clearTimeout(previous);
    const clock = setTimeout(() => {
      this.#pending.delete(pid);
      this.#registryRead(pid, name);
    }, this.#t.registryDebounceMs);
    clock.unref();
    this.#pending.set(pid, clock);
  }

  #registryRead(pid: string, name: string): void {
    if (this.#stopped) return;
    const entry = readRegistryEntry(path.join(this.#sessionsDir, name));
    if (entry === null || !isProcessAlive(entry.pid, entry.procStart, this.#o.proc)) {
      // Deleted, or its process ended: `agents` will say what became of it.
      if (this.#signatures.delete(pid) && this.#o.terminals.knows(this.#knownSessionOf(pid))) this.request('registry', true);
      return;
    }
    if (!this.#accepts(entry.cwd)) return;
    const sig = signature(entry);
    const before = this.#signatures.get(pid);
    if (before === sig) return;
    this.#signatures.set(pid, sig);
    if (!this.#o.terminals.knows(entry.sessionId)) {
      this.request('registry', true); // a new session: `agents` says whether it is a terminal
      return;
    }
    this.#o.terminals.applyHint(entry);
    const status = normalizedStatus(entry.status);
    const matters = status === 'waiting' || (before?.startsWith('waiting|') ?? false) || before === undefined;
    this.request(matters ? 'registry' : 'flap', matters);
  }

  #knownSessionOf(pid: string): string {
    for (const p of this.#o.terminals.processes()) if (String(p.pid) === pid) return p.sid;
    return '';
  }

  /** A terminal's process ended: ask, so it leaves the list. */
  #checkProcesses(): void {
    let ask = false;
    const dead = new Set<string>();
    for (const p of this.#o.terminals.processes()) {
      if (isProcessAlive(p.pid, p.procStart, this.#o.proc)) continue;
      const key = `${p.sid}:${String(p.pid)}`;
      dead.add(key);
      // Once per process: if `agents` still lists it afterwards, asking again every 5 s would change nothing.
      if (!this.#deadAsked.has(key)) ask = true;
    }
    this.#deadAsked = dead;
    if (ask) this.request('process', true);
  }
}

function signature(entry: RegistryEntry): string {
  return `${normalizedStatus(entry.status) ?? '-'}|${entry.waitingFor ?? '-'}|${entry.name ?? '-'}`;
}
