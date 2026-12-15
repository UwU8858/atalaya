// Every path that comes out of the plugin's files passes through here before it is opened. The files are data written
// by a program we do not control (and, for the artifacts, by code that Claude ran), so a path in them is a request,
// not a fact. A path is accepted only when it is relative, plain, goes through no symbolic link and, once resolved,
// is still inside the folder it was resolved against.
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import path from 'node:path';

/** Letters, digits and . _ ~ - /, the same alphabet the server accepts in a URL path. */
const PLAIN = /^[A-Za-z0-9._~/-]+$/;

/** True for a relative path made of plain parts: no `..`, `.`, empty part, backslash, drive, `~` or leading `/`. */
export function isPlainRelative(rel: unknown): rel is string {
  if (typeof rel !== 'string' || rel === '' || rel.length > 400) return false;
  if (rel.startsWith('/') || rel.startsWith('~') || !PLAIN.test(rel)) return false;
  return rel.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

/** Real path of `rel` inside `root`, or null. The file must exist. `root` itself is resolved first. */
export function resolveInside(root: string, rel: unknown): string | null {
  if (!isPlainRelative(rel)) return null;
  let base: string;
  try {
    base = realpathSync(root);
  } catch {
    return null;
  }
  let current = base;
  for (const part of rel.split('/')) {
    current = path.join(current, part);
    try {
      if (lstatSync(current).isSymbolicLink()) return null;
    } catch {
      return null;
    }
  }
  try {
    const real = realpathSync(current);
    return real === base || !real.startsWith(base + path.sep) ? null : real;
  } catch {
    return null;
  }
}

export interface BoundedRead {
  readonly bytes: Buffer;
  /** True when the file has more than `maxBytes`: `bytes` holds only the first `maxBytes`. */
  readonly truncated: boolean;
}

/**
 * The one way the plugin's data files are read. It opens the path itself without following a final symbolic link
 * (O_NOFOLLOW, so a link swapped in after the path was checked is refused) and without blocking (O_NONBLOCK, so a
 * named pipe cannot hang the server), checks on the open descriptor that it is a regular file (a pipe or a device
 * reports size 0 to `stat`), and reads at most `maxBytes` from that descriptor. null if it cannot be read safely.
 */
export function readBoundedSafe(file: string, maxBytes: number): BoundedRead | null {
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    if (!fstatSync(fd).isFile()) return null;
    const buffer = Buffer.allocUnsafe(maxBytes + 1);
    let length = 0;
    while (length < buffer.length) {
      const n = readSync(fd, buffer, length, buffer.length - length, null);
      if (n === 0) break;
      length += n;
    }
    return { bytes: buffer.subarray(0, Math.min(length, maxBytes)), truncated: length > maxBytes };
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

/** The whole file as a buffer, or null when it is missing, not a regular file or bigger than `maxBytes`. */
export function readWholeSafe(file: string, maxBytes: number): Buffer | null {
  const read = readBoundedSafe(file, maxBytes);
  return read === null || read.truncated ? null : read.bytes;
}
