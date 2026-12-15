// Every path that comes out of the plugin's files passes through here before it is opened. The files are data written
// by a program we do not control (and, for the artifacts, by code that Claude ran), so a path in them is a request,
// not a fact. A path is accepted only when it is relative, plain, goes through no symbolic link and, once resolved,
// is still inside the folder it was resolved against.
import { lstatSync, realpathSync } from 'node:fs';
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
