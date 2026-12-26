// A tiny seeded random source for the simulation tests: the same seed gives the same cases on every machine, so a failure
// can be run again. (No dependency: the project keeps those few.)
export interface Random {
  /** A whole number from 0 up to (not including) `max`. */
  int(max: number): number;
  pick<T>(items: readonly T[]): T;
  /** Between `min` and `max` items (both included), each picked from `items`. */
  several<T>(items: readonly T[], min: number, max: number): T[];
}

export function random(seed: number): Random {
  let state = seed >>> 0;
  const next = (): number => {
    // mulberry32
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (max: number): number => Math.floor(next() * max);
  const pick = <T>(items: readonly T[]): T => items[int(items.length)] as T;
  return { int, pick, several: (items, min, max) => Array.from({ length: min + int(max - min + 1) }, () => pick(items)) };
}
