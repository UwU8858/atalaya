// Watcher of the Claude Code transcript tree. It uses one inotify watch per folder (never `recursive`,
// which is expensive on Linux) and skips `memory/` and `tool-results/`.
// Every change marks the file as "dirty". After `waitMs` without further changes (or at most `maxMs`
// after the first change) only the dirty files are read. New folders (a new session, its subagents, a
// workflow) are reported when they appear so the caller can scan them. With no changes there is no work:
// at rest it uses no CPU. If inotify fails, `failures` goes up and the caller should fall back to
// more frequent full scans.
import { existsSync, watch, type FSWatcher } from 'node:fs';
import path from 'node:path';

export interface TranscriptWatcherOptions {
  readonly root: string;
  /** Wait after the last change before reading (ms). */
  readonly waitMs: number;
  /** At most this long (ms) between reads when changes never stop. */
  readonly maxMs: number;
  /** Read these files (the ones that changed). */
  readonly onChange: (paths: ReadonlySet<string>) => void;
  /** A folder appeared: scan it (it may hold files inotify did not announce). */
  readonly onNewFolder: (folder: string) => void;
  /** File name endings that count as a change (default: `.jsonl` only). */
  readonly extensions?: readonly string[];
}

const IGNORED = new Set(['memory', 'tool-results']);

export class TranscriptWatcher {
  readonly #options: TranscriptWatcherOptions;
  readonly #extensions: readonly string[];
  readonly #watchers = new Map<string, FSWatcher>();
  readonly #dirty = new Set<string>();
  #timer: NodeJS.Timeout | null = null;
  #firstDirtyAt = 0;
  #failures = 0;
  #paused = false;

  constructor(options: TranscriptWatcherOptions) {
    this.#options = options;
    this.#extensions = options.extensions ?? ['.jsonl'];
  }

  /** How many folders are being watched. */
  get folders(): number {
    return this.#watchers.size;
  }

  /** inotify failed at some point (watch limit, odd folder...): full scans are advisable. */
  get failures(): number {
    return this.#failures;
  }

  /** Watch these folders (the ones a full scan found); stop watching those that are gone. */
  watchFolders(folders: readonly string[]): void {
    const wanted = new Set(folders.filter((f) => !f.split(path.sep).some((part) => IGNORED.has(part))));
    for (const [folder, watcher] of this.#watchers) {
      if (!wanted.has(folder)) {
        watcher.close();
        this.#watchers.delete(folder);
      }
    }
    for (const folder of wanted) this.#watchOne(folder);
  }

  #watchOne(folder: string): void {
    if (this.#watchers.has(folder)) return;
    try {
      const watcher = watch(folder, { persistent: false }, (type, name) => {
        if (typeof name !== 'string' || name === '') return;
        if (IGNORED.has(name)) return;
        const fullPath = path.join(folder, name);
        if (this.#extensions.some((extension) => name.endsWith(extension))) {
          this.#markDirty(fullPath);
        } else if (type === 'rename' && !name.includes('.') && existsSync(fullPath)) {
          // Could be a new folder (session, subagents/, workflows/...): let the caller scan it. It must exist: macOS also
          // reports the watched folder's own name (and names of things that just went away), which are no new folder.
          this.#options.onNewFolder(fullPath);
        }
      });
      watcher.on('error', () => {
        this.#failures++;
        watcher.close();
        this.#watchers.delete(folder);
      });
      this.#watchers.set(folder, watcher);
    } catch {
      this.#failures++;
    }
  }

  #markDirty(filePath: string): void {
    if (this.#dirty.size === 0) this.#firstDirtyAt = Date.now();
    this.#dirty.add(filePath);
    if (this.#paused) return;
    const now = Date.now();
    const limit = this.#firstDirtyAt + this.#options.maxMs;
    const fireAt = Math.min(now + this.#options.waitMs, limit);
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = setTimeout(
      () => {
        this.#timer = null;
        this.flush();
      },
      Math.max(0, fireAt - now),
    );
  }

  /** Read the dirty files now (a full scan also calls this, so nothing is read twice). */
  flush(): void {
    if (this.#timer !== null) {
      clearTimeout(this.#timer);
      this.#timer = null;
    }
    if (this.#dirty.size === 0 || this.#paused) return;
    const paths = new Set(this.#dirty);
    this.#dirty.clear();
    this.#options.onChange(paths);
  }

  /** Forget the dirty files (a full scan has already read them). */
  forget(): void {
    this.#dirty.clear();
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
  }

  pause(): void {
    this.#paused = true;
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
  }

  resume(): void {
    this.#paused = false;
    if (this.#dirty.size > 0) this.flush();
  }

  close(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    for (const watcher of this.#watchers.values()) watcher.close();
    this.#watchers.clear();
  }
}
