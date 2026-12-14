// Project name and branch of a working folder, reading `.git` directly: no `git` process is launched (no
// children, no lock files) and it is cheap (two or three small reads). Results are cached per folder.
//  - `.git` folder: a normal repository. `.git` file ("gitdir: ..."): a worktree; the project is the main
//    repository (the folder that holds the shared `.git`).
//  - Isolated copies made by `claude --bg` (`<repo>/.claude/worktrees/<x>`): the project is <repo> and the
//    copy is flagged.
//  - HEAD "ref: refs/heads/<branch>" -> <branch>; a detached HEAD -> the first 7 characters of the commit.
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export interface GitInfo {
  readonly project: string | null;
  readonly branch: string | null;
  /** The folder is an isolated copy made by `claude --bg` (under `.claude/worktrees`). */
  readonly isolatedWorktree: boolean;
}

const TTL_MS = 60_000;
const MAX_LEVELS = 40;
const MAX_CACHE_ENTRIES = 500;

function readSmall(file: string): string | null {
  try {
    const st = statSync(file);
    if (!st.isFile() || st.size > 4096) return null;
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function isDirectory(file: string): boolean {
  try {
    return statSync(file).isDirectory();
  } catch {
    return false;
  }
}

function branchFromHead(head: string | null): string | null {
  if (head === null) return null;
  const line = head.trim();
  const ref = /^ref: refs\/heads\/(.{1,200})$/.exec(line);
  if (ref?.[1] !== undefined) return ref[1];
  if (/^[0-9a-f]{40,64}$/.test(line)) return line.slice(0, 7);
  return null;
}

/** Looks upward from `cwd` for its `.git` and reads its HEAD. */
export function readGitInfo(cwd: string): GitInfo {
  const isolatedWorktree = /\/\.claude\/worktrees\//.test(`${cwd}/`);
  let folder = path.resolve(cwd);
  for (let i = 0; i < MAX_LEVELS; i++) {
    const dot = path.join(folder, '.git');
    if (isDirectory(dot)) {
      return { project: path.basename(folder), branch: branchFromHead(readSmall(path.join(dot, 'HEAD'))), isolatedWorktree };
    }
    const file = readSmall(dot);
    if (file !== null) {
      const m = /^gitdir:\s*(.+)$/m.exec(file);
      if (m?.[1] !== undefined) {
        const gitdir = path.resolve(folder, m[1].trim());
        const branch = branchFromHead(readSmall(path.join(gitdir, 'HEAD')));
        // <main>/.git/worktrees/<name> -> the project is <main>.
        const common = readSmall(path.join(gitdir, 'commondir'));
        const commonGit = common === null ? gitdir : path.resolve(gitdir, common.trim());
        const main = path.basename(commonGit) === '.git' ? path.dirname(commonGit) : folder;
        return { project: path.basename(main), branch, isolatedWorktree };
      }
    }
    const parent = path.dirname(folder);
    if (parent === folder) break;
    folder = parent;
  }
  // No git: the working folder itself (or the repo an isolated copy belongs to).
  const withoutCopy = cwd.replace(/\/\.claude\/worktrees\/.*$/, '');
  return { project: path.basename(withoutCopy) || null, branch: null, isolatedWorktree };
}

/** The same, cached for one minute per folder. */
export class GitInfoCache {
  readonly #cache = new Map<string, { readonly info: GitInfo; readonly until: number }>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  read(cwd: string | null): GitInfo {
    if (cwd === null || !path.isAbsolute(cwd)) return { project: null, branch: null, isolatedWorktree: false };
    const now = this.#now();
    const cached = this.#cache.get(cwd);
    if (cached !== undefined && cached.until > now) return cached.info;
    const info = readGitInfo(cwd);
    this.#cache.set(cwd, { info, until: now + TTL_MS });
    if (this.#cache.size > MAX_CACHE_ENTRIES) this.#cache.clear();
    return info;
  }
}
