// Reads only what a growing file gained since the last call, split into whole lines. Transcripts are
// append-only `.jsonl` files whose lines can be very long (one is a whole system prompt), so this works on
// bytes: it never reads more than `chunkBytes` at once and never returns a half written line.
//  - First call: with `tailBytes` it starts near the end of the file (the first partial line is dropped).
//  - If the file was replaced (new inode) or shrank, it starts again from the beginning.
//  - A line longer than `chunkBytes` is skipped, not buffered.
import { closeSync, fstatSync, openSync, readSync, statSync } from 'node:fs';

interface LineReaderOptions {
  /** Start this many bytes before the end on the first read (default: from the beginning). */
  readonly tailBytes?: number;
  /** Most bytes read per call (default 4 MiB). More is read on the next call. */
  readonly chunkBytes?: number;
}

interface LineBatch {
  readonly lines: readonly string[];
  /** The file was replaced or shrank and is being read again from the start. */
  readonly restarted: boolean;
  /** There is more to read right now (the chunk limit was hit). */
  readonly more: boolean;
}

const EMPTY: LineBatch = { lines: [], restarted: false, more: false };

export class LineReader {
  readonly path: string;
  readonly #tailBytes: number | null;
  readonly #chunkBytes: number;
  #offset = 0;
  #inode: number | null = null;
  #started = false;
  /** Inside a line that was too long to keep: drop everything up to its end. */
  #skipping = false;

  constructor(filePath: string, options: LineReaderOptions = {}) {
    this.path = filePath;
    this.#tailBytes = options.tailBytes ?? null;
    this.#chunkBytes = options.chunkBytes ?? 4 * 1024 * 1024;
  }

  /** Bytes of the file already consumed. */
  get offset(): number {
    return this.#offset;
  }

  /** The new complete lines since the last call (empty ones are left out). */
  read(): LineBatch {
    let fd: number;
    try {
      fd = openSync(this.path, 'r');
    } catch {
      return EMPTY; // not there (yet), or gone
    }
    try {
      const stat = fstatSync(fd);
      let restarted = false;
      if (this.#inode !== null && (stat.ino !== this.#inode || stat.size < this.#offset)) {
        this.#offset = 0;
        restarted = true;
      }
      this.#inode = stat.ino;
      if (restarted) this.#skipping = false;
      if (!this.#started) {
        this.#started = true;
        if (this.#tailBytes !== null && stat.size > this.#tailBytes) {
          this.#offset = stat.size - this.#tailBytes;
          this.#skipping = true;
        }
      }
      if (stat.size <= this.#offset) return restarted ? { lines: [], restarted, more: false } : EMPTY;
      const length = Math.min(stat.size - this.#offset, this.#chunkBytes);
      const buffer = Buffer.allocUnsafe(length);
      let filled = 0;
      while (filled < length) {
        const n = readSync(fd, buffer, filled, length - filled, this.#offset + filled);
        if (n === 0) break;
        filled += n;
      }
      let view = buffer.subarray(0, filled);
      let consumedExtra = 0;
      if (this.#skipping) {
        const first = view.indexOf(0x0a);
        if (first < 0) {
          this.#offset += filled; // still inside the line being skipped
          return { lines: [], restarted, more: stat.size > this.#offset };
        }
        view = view.subarray(first + 1);
        consumedExtra = first + 1;
        this.#skipping = false;
      }
      const last = view.lastIndexOf(0x0a);
      if (last < 0) {
        // The line that was being skipped just ended and the next one is not whole in this chunk. That says nothing about
        // its length (it started in the middle of the chunk): read it again from its own start.
        if (consumedExtra > 0) {
          this.#offset += consumedExtra;
          return { lines: [], restarted, more: stat.size > this.#offset };
        }
        // No complete line yet. If the chunk is full the line is too long to keep: skip it.
        if (filled === length && length === this.#chunkBytes) {
          this.#offset += consumedExtra + view.length;
          this.#skipping = true;
        }
        return { lines: [], restarted, more: stat.size > this.#offset && filled === length && length === this.#chunkBytes };
      }
      this.#offset += consumedExtra + last + 1;
      const lines = view
        .subarray(0, last)
        .toString('utf8')
        .split('\n')
        .filter((line) => line.trim() !== '');
      return { lines, restarted, more: stat.size > this.#offset && filled === length };
    } catch {
      return EMPTY;
    } finally {
      closeSync(fd);
    }
  }

  /** Current size of the file, or null when it is not there. */
  static size(filePath: string): number | null {
    try {
      return statSync(filePath).size;
    } catch {
      return null;
    }
  }
}
