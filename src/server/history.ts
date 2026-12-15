// The lanes of the day: which state each terminal was in, and since when. Kept in memory only, cut to the
// last 24 hours and to a few hundred stretches per terminal, so it never grows without end.
import type { HistorySegment, TerminalEvent, TerminalView } from '../shared/api.ts';

const KEEP_MS = 24 * 3600_000;
const MAX_SEGMENTS = 300;

export class StateHistory {
  readonly #lanes = new Map<string, HistorySegment[]>();
  readonly #now: () => number;

  constructor(now: () => number) {
    this.#now = now;
  }

  /** Starts from what is known: invented past stretches (demo) or one stretch per terminal since its last change. */
  seed(terminals: readonly TerminalView[], past: Readonly<Record<string, readonly HistorySegment[]>> = {}): void {
    for (const t of terminals) {
      const earlier = (past[t.id] ?? []).filter((s) => s.fromMs < t.sinceMs);
      this.#lanes.set(t.id, [...earlier, { state: t.state, fromMs: t.sinceMs }]);
    }
  }

  apply(event: TerminalEvent): void {
    if (event.removed === true) {
      this.#lanes.delete(event.id);
      return;
    }
    const state = event.changes.state;
    if (state === undefined) return;
    const lane = this.#lanes.get(event.id) ?? [];
    const last = lane.at(-1);
    if (last?.state === state) return;
    lane.push({ state, fromMs: Math.max(event.changes.sinceMs ?? this.#now(), last?.fromMs ?? 0) });
    if (lane.length > MAX_SEGMENTS) lane.splice(0, lane.length - MAX_SEGMENTS);
    this.#lanes.set(event.id, lane);
  }

  snapshot(): Record<string, readonly HistorySegment[]> {
    const since = this.#now() - KEEP_MS;
    const out: Record<string, readonly HistorySegment[]> = {};
    for (const [id, lane] of this.#lanes) {
      // Keep the stretch that was running 24 h ago, so the lane starts full.
      const firstKept = lane.findIndex((s, i) => (lane[i + 1]?.fromMs ?? Infinity) > since);
      out[id] = firstKept <= 0 ? [...lane] : lane.slice(firstKept);
    }
    return out;
  }
}
