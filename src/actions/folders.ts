// The folders Atalaya may open a new terminal in. The list is given at start (`--folder`), and nothing outside it
// is ever used:
//  - the page only sends an opaque id (a hash of the real path) plus, optionally, a relative sub-folder;
//  - the final path is the REAL path (links followed) and must stay inside the allowed folder: `..` and a link
//    that points out of it are refused;
//  - $HOME itself is never allowed, nor a folder that contains it, nor `/`;
//  - the real path is checked again at the moment of opening.
import { createHash } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import path from 'node:path';

interface AllowedFolder {
  readonly id: string;
  readonly name: string;
  /** The real path (links followed). */
  readonly path: string;
}

export class FolderConfigError extends Error {}

type Resolution =
  | { readonly ok: true; readonly cwd: string; readonly folder: AllowedFolder }
  | { readonly ok: false; readonly status: 400 | 403 | 404 | 409; readonly code: string; readonly message: string };

const ID_PATTERN = /^[0-9a-f]{16}$/;
const SEGMENT_MAX = 100;
const SUBFOLDER_MAX = 300;
const DEPTH_MAX = 10;
// eslint-disable-next-line no-control-regex -- control characters are refused on purpose
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

export function folderId(realPath: string): string {
  return createHash('sha256').update(realPath, 'utf8').digest('hex').slice(0, 16);
}

/** Is `target` inside `base` (or is it `base`)? Both must be real paths. */
function isInside(target: string, base: string): boolean {
  const relative = path.relative(base, target);
  // ".." alone or "../x" leaves the folder; a folder whose NAME starts with two dots ("..x") does not.
  const leaves = relative === '..' || relative.startsWith(`..${path.sep}`);
  return relative === '' || (!leaves && !path.isAbsolute(relative));
}

function realDirectory(folder: string): string | null {
  try {
    const real = realpathSync(folder);
    return statSync(real).isDirectory() ? real : null;
  } catch {
    return null;
  }
}

function refuse(status: 400 | 403 | 404 | 409, code: string, message: string): Resolution {
  return { ok: false, status, code, message };
}

export class AllowedFolders {
  readonly #folders: readonly AllowedFolder[];
  readonly #home: string;

  /** Throws FolderConfigError when a folder is not usable: it is better to fail at start than to guess. */
  constructor(roots: readonly string[], home: string) {
    this.#home = realDirectory(home) ?? path.resolve(home);
    const folders: AllowedFolder[] = [];
    for (const root of roots) {
      if (!path.isAbsolute(root)) throw new FolderConfigError(`"${root}" is not an absolute path.`);
      const real = realDirectory(root);
      if (real === null) throw new FolderConfigError(`"${root}" is not a folder that exists.`);
      if (real === path.parse(real).root) throw new FolderConfigError('The root of the disk cannot be an allowed folder.');
      if (isInside(this.#home, real)) throw new FolderConfigError(`"${root}" contains your home folder: choose a narrower one.`);
      if (folders.some((f) => f.path === real)) continue;
      folders.push({ id: folderId(real), name: path.basename(real), path: real });
    }
    this.#folders = folders;
  }

  get count(): number {
    return this.#folders.length;
  }

  list(): readonly AllowedFolder[] {
    return this.#folders;
  }

  /** The real folder to open in, or why not. `subfolder` is a path relative to the allowed folder, or empty. */
  resolve(id: unknown, subfolder: unknown): Resolution {
    if (typeof id !== 'string' || !ID_PATTERN.test(id)) return refuse(400, 'bad_folder', 'That is not a folder id.');
    const folder = this.#folders.find((f) => f.id === id);
    if (folder === undefined) return refuse(404, 'folder_not_allowed', 'That folder is not in the allowed list.');
    // The allowed folder must still be the same real place it was at start.
    if (realDirectory(folder.path) !== folder.path) return refuse(409, 'folder_changed', 'That folder changed since Atalaya started. Restart Atalaya.');

    let segments: string[] = [];
    if (subfolder !== undefined && subfolder !== null && subfolder !== '') {
      if (typeof subfolder !== 'string' || subfolder.length > SUBFOLDER_MAX) return refuse(400, 'bad_subfolder', 'That sub-folder is not valid.');
      if (subfolder.startsWith('/') || subfolder.includes('\\') || CONTROL.test(subfolder)) return refuse(400, 'bad_subfolder', 'That sub-folder is not valid.');
      segments = subfolder.split('/');
      if (segments.length > DEPTH_MAX || segments.some((s) => s === '' || s === '.' || s === '..' || s.length > SEGMENT_MAX)) {
        return refuse(400, 'bad_subfolder', 'A sub-folder cannot contain "..", "." or empty parts.');
      }
    }
    const wanted = path.join(folder.path, ...segments);
    const real = realDirectory(wanted);
    if (real === null) return refuse(404, 'folder_missing', 'That folder does not exist.');
    if (!isInside(real, folder.path)) return refuse(403, 'outside_allowed_folder', 'That folder leads outside the allowed folder.');
    if (real === this.#home) return refuse(403, 'home_folder', 'Your home folder is never allowed.');
    return { ok: true, cwd: real, folder };
  }
}
