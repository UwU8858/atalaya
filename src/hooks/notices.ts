// Notes the hook guard leaves for the dashboard (plugin/hooks/run.sh): "this terminal's Node is missing or too old, so
// its hooks do nothing". The guard writes `run/needs-node.<session id>` with the Node version it found; this reads
// them so the page can say "this terminal cannot be answered: update Node". The files are Atalaya's own, in the private
// state folder, and are read bounded and cleaned before they are shown.
import { lstatSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { NodeNotice } from '../shared/api.ts';

const PREFIX = 'needs-node.';
const SESSION_ID = /^[0-9a-fA-F-]{1,64}$/;
const VERSION = /^\d{1,4}(?:\.\d{1,4}){0,3}$/;
/** A note about a terminal that has not spoken for this long is gone with the terminal. */
const STALE_MS = 24 * 3_600_000;

export interface NoticeOptions {
  readonly runDir: string;
  readonly publish: (notices: readonly NodeNotice[]) => void;
  readonly pollMs?: number;
  readonly now?: () => number;
}

export class HookNotices {
  readonly #o: NoticeOptions;
  #list: readonly NodeNotice[] = [];
  #timer: NodeJS.Timeout | null = null;

  constructor(options: NoticeOptions) {
    this.#o = options;
  }

  list(): readonly NodeNotice[] {
    return this.#list;
  }

  /** Reads the folder now and publishes when something changed. */
  scan(): void {
    const next: NodeNotice[] = [];
    const now = (this.#o.now ?? Date.now)();
    try {
      for (const name of readdirSync(this.#o.runDir)) {
        if (!name.startsWith(PREFIX)) continue;
        const id = name.slice(PREFIX.length);
        if (!SESSION_ID.test(id)) continue;
        const file = path.join(this.#o.runDir, name);
        const info = lstatSync(file, { throwIfNoEntry: false });
        if (info === undefined || !info.isFile() || info.size > 64) continue;
        if (now - info.mtimeMs > STALE_MS) {
          rmSync(file, { force: true });
          continue;
        }
        const text = readFileSync(file, 'utf8').trim();
        next.push({ id, reason: 'node', node: VERSION.test(text) ? text : null });
      }
    } catch {
      // no run folder yet
    }
    next.sort((a, b) => (a.id < b.id ? -1 : 1));
    if (JSON.stringify(next) === JSON.stringify(this.#list)) return;
    this.#list = next;
    this.#o.publish(next);
  }

  start(): void {
    this.scan();
    this.#timer = setInterval(() => {
      this.scan();
    }, this.#o.pollMs ?? 3_000);
    this.#timer.unref();
  }

  stop(): void {
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
  }
}
