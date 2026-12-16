// How Atalaya talks to the local `claude`, only to READ:
//  - `claude agents --json --all`: the official state of the terminals.
//  - `claude --version`.
// Always execFile-style (argument list, no shell), with a deadline, a capped output, a fixed working
// folder WITHOUT a `.claude/` inside (`agents` reads the `.claude/settings.json` of its folder) and an
// allow-listed environment plus DISABLE_AUTOUPDATER=1. No child receives CLAUDE_*, CLAUDECODE or ANTHROPIC_*.
// Writes to a terminal only through `open`, with arguments built by actions/args.ts.
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { allowedEnvironment, resolveExecutable, runProcess, type ProcessResult } from '../util/process.ts';

/** Deadline of an `agents` query and its maximum output (2 MB). */
const AGENTS_TIMEOUT_MS = 5_000;
const AGENTS_MAX_BYTES = 2 * 1024 * 1024;
const VERSION_TIMEOUT_MS = 10_000;
const OPEN_TIMEOUT_MS = 30_000;

/**
 * Finds the `claude` executable: the PATH first, then next to the node that runs this program, then the
 * versions installed by nvm under `home`. Returns null when it is nowhere.
 */
export function resolveClaude(home: string, pathText: string = process.env.PATH ?? ''): string | null {
  const candidates: (string | null)[] = [resolveExecutable('claude', pathText)];
  try {
    candidates.push(path.join(path.dirname(realpathSync(process.execPath)), 'claude'));
  } catch {
    // no realpath: carry on with the rest
  }
  try {
    const nvm = path.join(home, '.nvm', 'versions', 'node');
    const versions = readdirSync(nvm)
      .filter((v) => /^v\d+\.\d+\.\d+$/.test(v))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    for (const v of versions.reverse()) candidates.push(path.join(nvm, v, 'bin', 'claude'));
  } catch {
    // no nvm
  }
  for (const candidate of candidates) {
    if (candidate !== null && existsSync(candidate)) {
      const resolved = resolveExecutable(candidate);
      if (resolved !== null) return resolved;
    }
  }
  return null;
}

/** Environment of the `claude` children: the allow list plus DISABLE_AUTOUPDATER=1. */
export function claudeEnvironment(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  return { ...allowedEnvironment(env), DISABLE_AUTOUPDATER: '1' };
}

interface ClaudeOptions {
  /** Home folder, used only to look for nvm installs. */
  readonly home: string;
  /** Fixed working folder where `agents` runs. It must not contain a `.claude/` folder. */
  readonly cwd: string;
  /** An already resolved executable (for tests or a user override); null forces "not found". */
  readonly executable?: string | null;
}

export class Claude {
  readonly #options: ClaudeOptions;
  #executable: string | null;

  constructor(options: ClaudeOptions) {
    this.#options = options;
    this.#executable = options.executable !== undefined ? options.executable : resolveClaude(options.home);
  }

  get executable(): string | null {
    return this.#executable;
  }

  async #run(args: readonly string[], timeoutMs: number, maxBytes: number, cwd: string = this.#options.cwd): Promise<ProcessResult | null> {
    if (this.#executable === null && this.#options.executable === undefined) this.#executable = resolveClaude(this.#options.home);
    if (this.#executable === null) return null;
    const result = await runProcess(this.#executable, args, { timeoutMs, cwd, env: claudeEnvironment(), maxBytes });
    // ENOENT (it moved with an update): look for it again next time.
    if (result.error !== null && /ENOENT/.test(result.error)) this.#executable = null;
    return result;
  }

  /**
   * `claude agents --json --all`: one call also brings the finished background sessions (same cost).
   * With `under`, only the sessions started under that folder (`--cwd`).
   */
  agents(under?: string): Promise<ProcessResult | null> {
    const args = ['agents', '--json', '--all', ...(under === undefined ? [] : ['--cwd', under])];
    return this.#run(args, AGENTS_TIMEOUT_MS, AGENTS_MAX_BYTES);
  }

  /**
   * Runs `claude <args>` with `cwd` as its working folder: how a new background terminal is opened. The caller
   * (actions/open.ts) has already checked the folder and built the arguments.
   */
  open(args: readonly string[], cwd: string): Promise<ProcessResult | null> {
    return this.#run(args, OPEN_TIMEOUT_MS, 64 * 1024, cwd);
  }

  async version(): Promise<string | null> {
    const result = await this.#run(['--version'], VERSION_TIMEOUT_MS, 4096);
    if (result?.code !== 0) return null;
    const m = /(\d+\.\d+\.\d+)/.exec(result.stdout);
    return m?.[1] ?? null;
  }
}

/** The Claude Code version Atalaya was tried with (the README and docs/how-it-works.md say the same). */
export const TESTED_CLAUDE_VERSION = '2.1.347';

function olderThan(version: string, than: string): boolean {
  const a = version.split('.').map(Number);
  const b = than.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x < y;
  }
  return false;
}

/**
 * The warning printed at start, or null when all is well: Claude Code is not installed, its version cannot be read, or it is
 * older than the one Atalaya was tried with. Only `version` and `executable` of the Claude are used.
 */
export async function claudeNotice(claude: Pick<Claude, 'executable' | 'version'>): Promise<string | null> {
  if (claude.executable === null) {
    return 'Claude Code was not found on this computer (no `claude` in the PATH), so there is nothing to show yet. Install it, or try --demo.';
  }
  const version = await claude.version();
  if (version === null) {
    return `Could not read the version of Claude Code (${claude.executable} --version failed). Atalaya was tried with ${TESTED_CLAUDE_VERSION}; terminals may not show right.`;
  }
  if (olderThan(version, TESTED_CLAUDE_VERSION)) {
    return `Claude Code ${version} is older than ${TESTED_CLAUDE_VERSION}, the one Atalaya was tried with: some terminals may not show right. Update Claude Code.`;
  }
  return null;
}
