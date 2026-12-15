// Opens a new terminal: `claude --bg -n <name> -- "Task: ..."` in one of the allowed folders. One at a time.
import { sanitize } from '../util/sanitize.ts';
import type { ProcessResult } from '../util/process.ts';
import { buildOpenArgs, idFromOutput, isNotTrusted, OpenArgumentError } from './args.ts';
import type { AllowedFolders } from './folders.ts';

/** What runs `claude` for this (a method of the live source); null when `claude` is not installed. */
export interface Launcher {
  run(args: readonly string[], cwd: string): Promise<ProcessResult | null>;
}

export interface OpenRequest {
  readonly folderId: unknown;
  readonly subfolder?: unknown;
  readonly name: unknown;
  readonly task: unknown;
}

export type OpenResult =
  | { readonly ok: true; readonly id: string | null; readonly name: string; readonly folder: string }
  | { readonly ok: false; readonly status: 400 | 403 | 404 | 409 | 502 | 503; readonly code: string; readonly message: string };

export interface OpenerOptions {
  readonly folders: AllowedFolders;
  readonly launcher: Launcher | null;
  /** False in --view-only and demo mode. */
  readonly writable: boolean;
  /** Called after a terminal was opened, so the list looks again soon. */
  readonly onOpened: () => void;
  /** Tests only: more arguments for `claude` (for example --plugin-dir). Never part of the public API. */
  readonly extraArgs?: readonly string[];
}

function fail(status: 400 | 403 | 404 | 409 | 502 | 503, code: string, message: string): OpenResult {
  return { ok: false, status, code, message };
}

export class TerminalOpener {
  readonly #o: OpenerOptions;
  #busy = false;

  constructor(options: OpenerOptions) {
    this.#o = options;
  }

  /** The page may offer "Open a terminal". */
  get canOpen(): boolean {
    return this.#o.writable && this.#o.launcher !== null && this.#o.folders.count > 0;
  }

  async open(request: OpenRequest): Promise<OpenResult> {
    if (!this.#o.writable) return fail(403, 'view_only', 'Atalaya was started to only watch: it does not open terminals.');
    let args: string[];
    try {
      args = buildOpenArgs(request.name as string, request.task as string);
    } catch (cause) {
      if (cause instanceof OpenArgumentError) return fail(400, cause.code, cause.message);
      throw cause;
    }
    const folder = this.#o.folders.resolve(request.folderId, request.subfolder);
    if (!folder.ok) return fail(folder.status, folder.code, folder.message);
    if (this.#o.launcher === null) return fail(503, 'no_claude', 'Atalaya cannot find the claude program.');
    if (this.#busy) return fail(409, 'busy', 'Another terminal is being opened. Wait a moment.');
    this.#busy = true;
    try {
      // The folder is checked again right before use (above), and `claude` runs with it as its working folder.
      const result = await this.#o.launcher.run([...args.slice(0, -2), ...(this.#o.extraArgs ?? []), ...args.slice(-2)], folder.cwd);
      if (result === null) return fail(503, 'no_claude', 'Atalaya cannot find the claude program.');
      const output = `${result.stdout}\n${result.stderr}`;
      if (isNotTrusted(output)) {
        return fail(409, 'not_trusted', 'Claude Code does not trust that folder yet. Open it once with claude in a terminal, accept the question, and try again.');
      }
      if (result.error !== null || result.timedOut || result.code !== 0) {
        return fail(502, 'claude_failed', `claude could not open the terminal${sanitize(result.stderr, 160, true) === null ? '.' : `: ${sanitize(result.stderr, 160, true) ?? ''}`}`);
      }
      this.#o.onOpened();
      return { ok: true, id: idFromOutput(output), name: args[2] ?? '', folder: folder.folder.name };
    } finally {
      this.#busy = false;
    }
  }
}
