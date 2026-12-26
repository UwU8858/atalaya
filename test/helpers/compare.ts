// Data in the plugin's formats, invented, for the Compare tests.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tempDir } from './hooks.ts';

export const ID = '20261215-101500-a1b2c3';
export const ID2 = '20261215-111500-b2c3d4';

export function offerRecord(id: string, status: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    v: 1,
    ts: '2026-12-15T10:15:00Z',
    type: 'offer',
    id,
    status,
    created_at: '2026-12-15T10:15:00Z',
    updated_at: '2026-12-15T10:15:00Z',
    project: 'demo-shop',
    task: 'Fix slugify so the tests pass.',
    task_kind: 'design',
    model: 'haiku',
    repetitions: 1,
    candidates: [{ name: 'helper-skill', kind: 'skill', source: 'example-org', url: 'https://github.com/example-org/helper-skill', risk: 'none', score: 0 }],
    excluded: [],
    estimate: { runs: 2, approx_cost_per_run_usd: 0.02, approx_total_usd: 0.05 },
    trial_path: `offers/${id}/trial.json`,
    results_path: status === 'done' ? `offers/${id}/results/results.json` : null,
    progress_path: status === 'running' || status === 'done' ? `offers/${id}/results/progress.json` : null,
    report_path: null,
    measured_cost_usd: null,
    error: null,
    ...extra,
  };
}

export function resultDoc(extra: Record<string, unknown> = {}, outputs: Record<string, unknown> = {}): Record<string, unknown> {
  const run = (rep: number, success: boolean, who: string): Record<string, unknown> => ({
    rep,
    success,
    duration_s: 10,
    cost_usd: 0.01,
    error: null,
    outputs: { dir: `runs/${who}/${String(rep)}`, diff_path: `runs/${who}/${String(rep)}/diff.patch`, diff_truncated: false, changed_files: [], tests: { command: 'x', passed: 1, failed: 0, total: 1 }, entry: `artifacts/${who}/${String(rep)}/index.html`, artifacts: [], ...outputs },
  });
  return {
    schema_version: 1,
    kind: 'comparison-result',
    name: 'demo',
    task: 'Fix slugify so the tests pass.',
    model: 'haiku',
    repetitions: 1,
    task_kind: 'design',
    arms: [
      { name: 'baseline', kind: 'baseline', risk: 'none', score: 0, blocked: false, runs: [run(1, false, 'baseline')] },
      { name: 'helper-skill', kind: 'skill', risk: 'none', score: 0, blocked: false, runs: [run(1, true, 'helper-skill')] },
    ],
    analysis: { comparisons: [{ name: 'helper-skill', verdict: 'insufficient', p_value: 1 }], recommendation: { action: 'none', candidate: null } },
    ...extra,
  };
}

export function put(root: string, rel: string, content: string | Buffer): void {
  const file = path.join(root, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

/** Says, as Claude Code does in its own list, which repository the plugin's marketplace was added from (the real one by default). */
export function knownMarketplace(home: string, repo = 'UwU8858/critical-thinking-claude'): void {
  put(home, '.claude/plugins/known_marketplaces.json', JSON.stringify({ 'critical-thinking-claude': { source: { source: 'github', repo }, installLocation: '/somewhere' } }));
}

export interface Data {
  readonly dir: string;
  /** The results folder of the offer. */
  readonly results: string;
}

/** A data folder with one finished offer whose results hold two options with one try each, and plain pages. */
export function makeData(options: { results?: unknown; offers?: Record<string, unknown>[] } = {}): Data {
  const dir = tempDir('compare');
  const results = path.join(dir, 'offers', ID, 'results');
  const lines = options.offers ?? [offerRecord(ID, 'done')];
  put(dir, 'offers.jsonl', `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
  const doc = options.results ?? resultDoc();
  put(results, 'results.json', typeof doc === 'string' ? doc : JSON.stringify(doc));
  for (const who of ['baseline', 'helper-skill']) {
    put(results, `artifacts/${who}/1/index.html`, `<!doctype html><title>${who}</title><p>${who}</p>`);
    put(results, `runs/${who}/1/diff.patch`, '--- a\n+++ b\n@@ -1 +1 @@\n-x\n+<b>y</b>\n');
  }
  return { dir, results };
}

/** The item at `index`, or a failure: tests read lists they know are long enough. */
export function at<T>(list: readonly T[], index: number): T {
  const item = list[index];
  if (item === undefined) throw new Error(`no item at ${String(index)}`);
  return item;
}
