// The Compare service: what the page shows (offers, progress) and the only two things it can do, both through the
// plugin's own script and nothing else:
//   python3 <ctDir>/scripts/offer.py run <id> --yes     (spends money: runs Claude and other people's code)
//   python3 <ctDir>/scripts/offer.py dismiss <id>       (writes one line to the plugin's log)
// Rules for the run: execFile-style spawn with an argument list and no shell, an offer id that matches a strict
// pattern and that exists and is waiting, only one run at a time, and a deadline after which the process group dies.
import path from 'node:path';
import { OFFER_ID, type CompareSummary, type OfferView } from '../shared/compare.ts';
import { allowedEnvironment, resolveExecutable, runProcess } from '../util/process.ts';
import { sanitize } from '../util/sanitize.ts';
import { findOffer, OFFERS_FILE, readOffers, readProgress } from './store.ts';
import { statSync } from 'node:fs';

export const COMPARE_TIMEOUT_MS = 30 * 60_000;
const DISMISS_TIMEOUT_MS = 20_000;

export interface ExecResult {
  readonly ok: boolean;
  /** Why not, in a few words (already cleaned). */
  readonly error?: string;
}

/** What the plugin can be asked to do. The real one runs its scripts; the demo one only pretends. */
export interface PluginActions {
  run(id: string): Promise<ExecResult>;
  dismiss(id: string): Promise<ExecResult>;
}

const EXIT_REASONS: Readonly<Record<number, string>> = {
  2: 'The plugin refused the offer (bad input or state).',
  4: 'Nothing was left to compare after the safety scan.',
  5: 'The estimate is above the offer budget.',
  6: 'The claude program was not found.',
};

export function pluginActions(options: { ctDir: string; dataDir: string; timeoutMs?: number; claudeBin?: string; budgetPerRun?: number | null }): PluginActions {
  const script = path.join(options.ctDir, 'scripts', 'offer.py');
  const call = async (args: readonly string[], timeoutMs: number): Promise<ExecResult> => {
    const python = resolveExecutable('python3');
    if (python === null) return { ok: false, error: 'python3 was not found.' };
    const env: Record<string, string> = { ...allowedEnvironment(), CT_JOURNAL_DIR: options.dataDir };
    if (options.claudeBin !== undefined) env.CT_CLAUDE_BIN = options.claudeBin;
    const result = await runProcess(python, [script, ...args], { timeoutMs, cwd: options.dataDir, env, maxBytes: 16 * 1024 });
    if (result.timedOut) return { ok: false, error: 'It took too long and was stopped.' };
    if (result.error !== null) return { ok: false, error: 'The plugin could not be started.' };
    if (result.code === 0) return { ok: true };
    return { ok: false, error: EXIT_REASONS[result.code ?? -1] ?? sanitize(result.stderr.split('\n').filter(Boolean).pop(), 200, true) ?? 'The plugin stopped with an error.' };
  };
  return {
    run: (id) => call(['run', id, '--yes', ...(options.budgetPerRun === undefined || options.budgetPerRun === null ? [] : ['--budget-per-run', String(options.budgetPerRun)])], options.timeoutMs ?? COMPARE_TIMEOUT_MS),
    dismiss: (id) => call(['dismiss', id], DISMISS_TIMEOUT_MS),
  };
}

export type StartResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly status: number; readonly code: string; readonly message: string };

const refuse = (status: number, code: string, message: string): StartResult => ({ ok: false, status, code, message });

export interface ServiceOptions {
  readonly dataDir: string;
  /** Null: the plugin was not found, so nothing can be run (the page says how to install it). */
  readonly actions: PluginActions | null;
  /** False in --view-only: nothing may be run or dismissed. */
  readonly writable: boolean;
  readonly publish: (summary: CompareSummary) => void;
  readonly pollMs?: number;
  /** What the page tells the person each run is capped at; null when the plugin cannot take a cap. */
  readonly budgetPerRun?: number | null;
}

export class CompareService {
  readonly #options: ServiceOptions;
  #busyId: string | null = null;
  #lastError: CompareSummary['lastError'] = null;
  #timer: NodeJS.Timeout | null = null;
  #last = '';
  #sig = '';
  #cache: ReturnType<typeof readOffers> = { offers: [], problem: null };

  constructor(options: ServiceOptions) {
    this.#options = options;
  }

  get busyId(): string | null {
    return this.#busyId;
  }

  #signature(): string {
    try {
      const s = statSync(path.join(this.#options.dataDir, OFFERS_FILE));
      return `${String(s.size)}:${String(s.mtimeMs)}`;
    } catch {
      return 'none';
    }
  }

  summary(): CompareSummary {
    const sig = this.#signature();
    const live = this.#cache.offers.some((o) => o.status === 'running') || this.#busyId !== null;
    if (sig !== this.#sig || live) {
      this.#sig = sig;
      this.#cache = readOffers(this.#options.dataDir);
    }
    const offers: OfferView[] = this.#cache.offers.map((o) => {
      // Between the click and the plugin writing "running" the offer already counts as running.
      if (o.id === this.#busyId && o.status !== 'running') return { ...o, status: 'running' };
      return o;
    });
    return {
      pluginFound: this.#options.actions !== null,
      canRun: this.#options.writable,
      busyId: this.#busyId,
      offers,
      problem: this.#cache.problem,
      lastError: this.#lastError,
      budgetPerRun: this.#options.budgetPerRun ?? null,
    };
  }

  /** Looks again and tells the page when something changed. */
  refresh(): void {
    const summary = this.summary();
    const json = JSON.stringify(summary);
    if (json === this.#last) return;
    this.#last = json;
    this.#options.publish(summary);
  }

  start(): void {
    if (this.#timer !== null) return;
    // The page gets the summary in its snapshot: only later changes are events.
    this.#last = JSON.stringify(this.summary());
    this.#timer = setInterval(() => {
      this.refresh();
    }, this.#options.pollMs ?? 1_500);
    this.#timer.unref();
  }

  stop(): void {
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
  }

  /** The progress of one offer, straight from its progress.json (null when there is none). */
  progressOf(id: string): ReturnType<typeof readProgress> {
    const found = findOffer(this.#options.dataDir, id);
    return found === null ? null : readProgress(this.#options.dataDir, found.record.progress_path);
  }

  /** Starts the comparison. Answers at once; the run goes on in the background and the page follows it. */
  run(id: string): StartResult {
    const { actions, writable } = this.#options;
    if (!writable) return refuse(403, 'view_only', 'Atalaya was started with --view-only.');
    if (!OFFER_ID.test(id)) return refuse(400, 'bad_id', 'That is not an offer id.');
    if (actions === null) return refuse(409, 'no_plugin', 'The critical-thinking plugin was not found.');
    if (this.#busyId !== null) return refuse(409, 'busy', 'Another comparison is running. Wait for it to end.');
    const found = findOffer(this.#options.dataDir, id);
    if (found === null) return refuse(404, 'not_found', 'There is no such offer.');
    if (found.view.status !== 'pending' && found.view.status !== 'failed') return refuse(409, 'not_runnable', 'That offer is not waiting for a yes.');
    // Taken before anything else can happen, so two clicks at once cannot both start.
    this.#busyId = id;
    this.#lastError = null;
    this.refresh();
    void actions
      .run(id)
      .catch((): ExecResult => ({ ok: false, error: 'The comparison could not be started.' }))
      .then((result) => {
        this.#busyId = null;
        if (!result.ok) this.#lastError = { offerId: id, message: result.error ?? 'The comparison failed.' };
        this.#sig = '';
        this.refresh();
      });
    return { ok: true };
  }

  async dismiss(id: string): Promise<StartResult> {
    const { actions, writable } = this.#options;
    if (!writable) return refuse(403, 'view_only', 'Atalaya was started with --view-only.');
    if (!OFFER_ID.test(id)) return refuse(400, 'bad_id', 'That is not an offer id.');
    if (actions === null) return refuse(409, 'no_plugin', 'The critical-thinking plugin was not found.');
    const found = findOffer(this.#options.dataDir, id);
    if (found === null) return refuse(404, 'not_found', 'There is no such offer.');
    if (id === this.#busyId || found.view.status === 'running') return refuse(409, 'busy', 'That comparison is running.');
    const result = await actions.dismiss(id);
    this.#sig = '';
    this.refresh();
    return result.ok ? { ok: true } : refuse(502, 'dismiss_failed', result.error ?? 'The offer could not be dismissed.');
  }
}
