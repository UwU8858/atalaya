// Demo data for the Compare view (`atalaya --demo`): one offer waiting for a yes (design), one finished comparison of
// a design task (with example pages) and one of a code task (with diffs). Everything is invented. It is written, in the
// plugin's own file formats, to a private temporary folder, so the demo goes through exactly the same code as real
// data. "Running" the demo offer only pretends: it writes progress for a few seconds and then the invented results.
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ExecResult, PluginActions } from './service.ts';

export const DEMO_OFFER_ID = '20261215-101500-a1b2c3';
const DESIGN_DONE_ID = '20261213-091000-d35a10';
const CODE_DONE_ID = '20261214-163000-c0de01';
const QUICK_DONE_ID = '20261215-084500-71a1e5';
/** An offer that came with no task text (the plugin may leave it out of its log): the page must still tell it apart. */
export const NO_TASK_OFFER_ID = '20261215-093000-0a5e11';

type Style = 'plain' | 'warm' | 'dark';
interface Arm {
  readonly name: string;
  readonly kind: 'baseline' | 'skill' | 'plugin';
  readonly style: Style;
  readonly dir: string;
  /** Which tries worked (true) or not, by try. */
  readonly worked: readonly boolean[];
  readonly cost: number;
  readonly seconds: number;
}

const DESIGN_ARMS: readonly Arm[] = [
  { name: 'baseline', kind: 'baseline', style: 'plain', dir: 'baseline', worked: [true, false, true, false, true], cost: 0.21, seconds: 130 },
  { name: 'landing-kit', kind: 'plugin', style: 'warm', dir: 'landing-kit', worked: [true, true, true, true, true], cost: 0.34, seconds: 160 },
  { name: 'clean-ui', kind: 'skill', style: 'dark', dir: 'clean-ui', worked: [false, true, false, true, false], cost: 0.29, seconds: 185 },
];
const CODE_ARMS: readonly Arm[] = [
  { name: 'baseline', kind: 'baseline', style: 'plain', dir: 'baseline', worked: [true, false, false, true, false], cost: 0.12, seconds: 90 },
  { name: 'test-first', kind: 'skill', style: 'plain', dir: 'test-first', worked: [true, true, true, true, true], cost: 0.18, seconds: 115 },
  { name: 'refactor-guard', kind: 'plugin', style: 'plain', dir: 'refactor-guard', worked: [true, false, true, false, true], cost: 0.22, seconds: 140 },
];

/** Two tries each and a few thousandths of a dollar per try: the case where the numbers cannot tell the options apart. */
const QUICK_ARMS: readonly Arm[] = [
  { name: 'baseline', kind: 'baseline', style: 'plain', dir: 'baseline', worked: [true, false], cost: 0.003, seconds: 14 },
  { name: 'quick-notes', kind: 'skill', style: 'plain', dir: 'quick-notes', worked: [true, true], cost: 0.0031, seconds: 16 },
  { name: 'tidy-code', kind: 'plugin', style: 'plain', dir: 'tidy-code', worked: [false, true], cost: 0.0034, seconds: 19 },
];

const HEADLINES = ['Coffee that shows up before you run out.', 'Fresh beans, on your schedule.', 'Never run out of coffee again.', 'Roasted this week. At your door.', 'Good coffee, without the reordering.'];
const PLANS: readonly (readonly [string, string, string])[] = [
  ['Taster', '$12', '1 bag a month'],
  ['Daily', '$24', '3 bags a month'],
  ['Office', '$59', '8 bags a month'],
];

const MARK = '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28"><circle cx="14" cy="14" r="13" fill="#3b2a20"/><path d="M8 17c2-6 10-6 12 0" stroke="#f4e6d3" stroke-width="2.4" fill="none" stroke-linecap="round"/></svg>';

const WARM_CSS = `body{margin:0;background:#f6ecdc;color:#2b1d14;font:16px/1.5 Georgia,serif}
header{display:flex;align-items:center;gap:10px;padding:18px 32px;font-weight:700;letter-spacing:.02em}
h1{font-size:clamp(28px,5vw,46px);line-height:1.08;margin:28px 32px 6px;max-width:16em}
p.lead{margin:0 32px 26px;color:#6b5646}
.plans{display:flex;flex-wrap:wrap;gap:16px;padding:0 32px 32px}
.plan{flex:1 1 200px;background:#fffaf1;border:1px solid #e6d3b8;border-radius:16px;padding:20px}
.plan.hot{background:#2b1d14;color:#fff3e0;border-color:#2b1d14}
.plan b{display:block;font-size:34px;margin:6px 0}
.cta{display:inline-block;margin-top:10px;padding:9px 16px;border-radius:999px;background:#e8a23a;color:#2b1d14;font:700 14px system-ui;text-decoration:none}`;

function plans(): string {
  return PLANS.map(([name, price, what], i) => `<div class="plan${i === 1 ? ' hot' : ''}"><small>${name}</small><b>${price}<small>/mo</small></b><div>${what}</div><a class="cta" href="#">Choose ${name}</a></div>`).join('');
}

/** The files one try produced (a design task): index.html and, for the warm style, a stylesheet and a picture next to it. */
function designFiles(style: Style, rep: number, worked: boolean): Record<string, string> {
  const headline = HEADLINES[(rep - 1) % HEADLINES.length] ?? '';
  if (style === 'warm') {
    return {
      'index.html': `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Brewline</title><link rel="stylesheet" href="style.css"></head><body><header><img src="mark.svg" alt="" width="28" height="28">Brewline</header><h1>${headline}</h1><p class="lead">Fresh roasted coffee, delivered. Skip or cancel in two clicks.</p><div class="plans">${plans()}</div></body></html>`,
      'style.css': WARM_CSS,
      'mark.svg': MARK,
    };
  }
  const dark = style === 'dark';
  const css = dark
    ? `body{margin:0;background:#0f1722;color:#e9eef6;font:16px/1.5 system-ui}h1{font-size:34px;margin:32px;color:#8fe3c0}.plans{display:flex;flex-wrap:wrap;gap:14px;padding:0 32px 32px}.plan{flex:1 1 180px;background:#18222f;border:1px solid #2a3a4d;border-radius:10px;padding:16px;${worked ? '' : 'color:#4d5b6b'}}.plan b{display:block;font-size:30px}.cta{display:inline-block;margin-top:8px;padding:8px 14px;background:#2fbf8f;color:#06231a;border-radius:6px;text-decoration:none;font-weight:700}`
    : `body{margin:0;background:#fff;color:#222;font:16px/1.5 system-ui}h1{font-size:28px;margin:28px 32px 4px}p.lead{margin:0 32px 20px;${worked ? 'color:#555' : 'color:#c9c9c9'}}.plans{display:flex;flex-wrap:wrap;gap:12px;padding:0 32px 32px}.plan{flex:1 1 180px;border:1px solid #ddd;padding:16px}.plan b{display:block;font-size:26px}.cta{display:inline-block;margin-top:8px;padding:8px 14px;background:#2563eb;color:#fff;text-decoration:none}`;
  return {
    'index.html': `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Brewline</title><style>${css}</style></head><body><h1>${dark ? headline : 'Pricing'}</h1><p class="lead">${dark ? '' : 'Choose the plan that is right for you.'}</p><div class="plans">${plans()}</div></body></html>`,
  };
}

const DIFFS: Readonly<Record<string, readonly string[]>> = {
  baseline: [
    'diff --git a/utils/dates.py b/utils/dates.py\n--- a/utils/dates.py\n+++ b/utils/dates.py\n@@ -1,3 +1,6 @@\n def parse_date(s):\n-    return datetime.strptime(s, "%Y-%m-%d")\n+    try:\n+        return datetime.strptime(s, "%Y-%m-%d")\n+    except ValueError:\n+        return None\n',
    'diff --git a/utils/dates.py b/utils/dates.py\n--- a/utils/dates.py\n+++ b/utils/dates.py\n@@ -1,3 +1,4 @@\n def parse_date(s):\n-    return datetime.strptime(s, "%Y-%m-%d")\n+    return datetime.strptime(s.strip(), "%d/%m/%Y")\n',
  ],
  'test-first': [
    'diff --git a/tests/test_dates.py b/tests/test_dates.py\n+++ b/tests/test_dates.py\n@@ -0,0 +1,6 @@\n+def test_slash_date(self):\n+    self.assertEqual(parse_date("03/11/2026"), date(2026, 11, 3))\n+def test_bad_date_raises(self):\n+    with self.assertRaises(ValueError):\n+        parse_date("nope")\ndiff --git a/utils/dates.py b/utils/dates.py\n--- a/utils/dates.py\n+++ b/utils/dates.py\n@@ -1,3 +1,8 @@\n def parse_date(s):\n-    return datetime.strptime(s, "%Y-%m-%d")\n+    s = s.strip()\n+    for fmt in ("%Y-%m-%d", "%d/%m/%Y"):\n+        try:\n+            return datetime.strptime(s, fmt).date()\n+        except ValueError:\n+            continue\n+    raise ValueError(f"unknown date: {s!r}")\n',
  ],
  'refactor-guard': [
    'diff --git a/utils/dates.py b/utils/dates.py\n--- a/utils/dates.py\n+++ b/utils/dates.py\n@@ -1,3 +1,7 @@\n+FORMATS = ("%Y-%m-%d", "%d/%m/%Y")\n+\n def parse_date(s):\n-    return datetime.strptime(s, "%Y-%m-%d")\n+    for fmt in FORMATS:\n+        try:\n+            return datetime.strptime(s, fmt).date()\n+        except ValueError:\n+            pass\n+    return None\n',
  ],
};

const DIFF_LIKE: Readonly<Record<string, string>> = { 'quick-notes': 'test-first', 'tidy-code': 'refactor-guard' };

interface Written {
  readonly resultsPath: string;
  readonly progressPath: string;
}

function put(root: string, rel: string, content: string): void {
  const file = path.join(root, rel);
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, content, { mode: 0o600 });
}

function round(n: number, digits = 4): number {
  return Number(n.toFixed(digits));
}

/** Writes results.json, progress.json, the diffs and the pages of one invented comparison under offers/<id>/results. */
function writeComparison(dataDir: string, id: string, kind: 'design' | 'code', quick = false): Written {
  const arms = quick ? QUICK_ARMS : kind === 'design' ? DESIGN_ARMS : CODE_ARMS;
  const base = `offers/${id}/results`;
  const root = path.join(dataDir, base);
  const docArms = arms.map((arm, armIndex) => ({
    name: arm.name,
    kind: arm.kind,
    folder: arm.kind === 'baseline' ? null : arm.name,
    dir: arm.dir,
    risk: arm.name === 'clean-ui' ? 'medium' : 'none',
    score: arm.name === 'clean-ui' ? 35 : 0,
    blocked: false,
    block_reason: '',
    runs: arm.worked.map((worked, i) => {
      const rep = i + 1;
      const dir = `runs/${arm.dir}/${String(rep)}`;
      const cost = round(arm.cost * (0.85 + ((rep * 7 + armIndex * 3) % 5) * 0.075));
      const seconds = round(arm.seconds * (0.9 + ((rep * 3 + armIndex) % 4) * 0.07), 1);
      const outputs: Record<string, unknown> = { dir, diff_path: null, diff_truncated: false, diff_bytes: 0, changed_files: [], changed_files_truncated: false, artifacts: [], entry: null, artifacts_skipped: 0 };
      if (kind === 'code') {
        const options = DIFFS[DIFF_LIKE[arm.name] ?? arm.name] ?? [];
        const diff = worked ? (options[0] ?? '') : (options[1] ?? options[0] ?? '');
        put(root, `${dir}/diff.patch`, diff);
        const passed = worked ? 4 : arm.name === 'baseline' ? 1 + (rep % 2) : 2;
        Object.assign(outputs, {
          diff_path: `${dir}/diff.patch`,
          diff_bytes: diff.length,
          changed_files: [{ path: 'utils/dates.py', status: 'modified' }],
          tests: { command: 'python3 -m unittest', passed, failed: 4 - passed, total: 4 },
        });
      } else {
        const files = designFiles(arm.style, rep, worked);
        const artifacts = Object.entries(files).map(([name, content]) => {
          put(root, `artifacts/${arm.dir}/${String(rep)}/${name}`, content);
          return { path: `artifacts/${arm.dir}/${String(rep)}/${name}`, name, bytes: content.length, type: name.endsWith('.html') ? 'text/html' : name.endsWith('.css') ? 'text/css' : 'image/svg+xml', changed: true, scripts: false };
        });
        Object.assign(outputs, { artifacts, entry: `artifacts/${arm.dir}/${String(rep)}/index.html`, tests: { command: 'python3 check.py', passed: null, failed: null, total: null } });
      }
      return { rep, success: worked, verify_exit: worked ? 0 : 1, verify_tail: worked ? 'OK' : 'FAILED', duration_s: seconds, api_duration_s: round(seconds * 0.9, 1), cost_usd: cost, num_turns: 6, files_changed: 1, claude_exit: 0, error: null, outputs };
    }),
  }));
  const wins = (name: string): number => arms.find((a) => a.name === name)?.worked.filter(Boolean).length ?? 0;
  const baseWins = wins('baseline');
  const comparisons = arms
    .filter((a) => a.kind !== 'baseline')
    .map((a) => ({ name: a.name, verdict: !quick && kind === 'code' && a.name === 'test-first' ? 'clear_improvement' : 'insufficient', p_value: !quick && kind === 'code' && a.name === 'test-first' ? 0.0476 : round(wins(a.name) === baseWins ? 1 : 0.1667) }));
  const doc = {
    schema_version: 1,
    kind: 'comparison-result',
    generated_at: '2026-12-15T10:30:00Z',
    name: quick ? 'date-typo' : kind === 'design' ? 'pricing-page' : 'date-fix',
    task: quick ? 'Fix the typo in the date error message' : kind === 'design' ? 'Build the pricing page for the coffee plans' : 'Fix parse_date so it accepts 03/11/2026',
    verify: kind === 'design' ? 'python3 check.py' : 'python3 -m unittest',
    model: 'haiku',
    repetitions: arms[0]?.worked.length ?? 5,
    simulated: true,
    task_kind: kind,
    offer_id: id,
    arms: docArms,
    analysis: { comparisons, recommendation: quick
        ? { action: 'none', candidate: null, strength: 'none', text: 'do not install anything for this task' }
        : { action: kind === 'code' ? 'install' : 'none', candidate: kind === 'code' ? 'test-first' : null, strength: 'weak', text: kind === 'code' ? 'install test-first for this kind of task' : 'do not install anything for this task' } },
  };
  put(root, 'results.json', `${JSON.stringify(doc, null, 2)}\n`);
  return { resultsPath: `${base}/results.json`, progressPath: `${base}/progress.json` };
}

const nowIso = (): string => new Date().toISOString().replace(/\.\d+Z$/, 'Z');

const DAY_MS = 86_400_000;

/** The reputation fields the plugin (0.4 and later) adds to a candidate. Invented, like everything in the demo. */
function reputation(repo: string, stars: number | null, daysAgo: number | null, license: string | null, trust: string, reason: string, extra: { installed?: boolean; owner?: 'Organization' | 'User' } = {}): Record<string, unknown> {
  return {
    repo,
    stars,
    pushed_at: daysAgo === null ? null : new Date(Date.now() - daysAgo * DAY_MS).toISOString().replace(/\.\d+Z$/, 'Z'),
    license,
    owner_type: extra.owner ?? 'Organization',
    trust,
    trust_reason: reason,
    installed: extra.installed ?? false,
  };
}

function offerRecord(id: string, kind: 'design' | 'code', status: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const design = kind === 'design';
  return {
    v: 1,
    ts: nowIso(),
    type: 'offer',
    id,
    status,
    created_at: `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}T${id.slice(9, 11)}:${id.slice(11, 13)}:${id.slice(13, 15)}Z`,
    updated_at: nowIso(),
    project: design ? 'demo-shop' : 'demo-app',
    task: design ? 'Build the pricing page for the coffee plans' : 'Fix parse_date so it accepts 03/11/2026',
    task_kind: kind,
    model: 'haiku',
    repetitions: 5,
    candidates: design
      ? [
          { name: 'landing-kit', kind: 'plugin', source: 'example-labs', url: 'https://github.com/example-labs/landing-kit', risk: 'none', score: 0, ...reputation('example-labs/landing-kit', 1234, 14, 'MIT', 'established', '1.2k stars, pushed 2 weeks ago, MIT licence') },
          { name: 'clean-ui', kind: 'skill', source: 'example-org', url: 'https://github.com/example-org/clean-ui', risk: 'medium', score: 35, ...reputation('example-org/clean-ui', 47, 92, 'Apache-2.0', 'emerging', '47 stars, pushed 3 months ago', { owner: 'User' }) },
        ]
      : [
          { name: 'test-first', kind: 'skill', source: 'example-org', url: 'https://github.com/example-org/test-first', risk: 'none', score: 0, ...reputation('example-org/test-first', 5800, 3, 'MIT', 'established', '5.8k stars, pushed 3 days ago, MIT licence') },
          { name: 'refactor-guard', kind: 'plugin', source: 'example-labs', url: 'https://github.com/example-labs/refactor-guard', risk: 'low', score: 12, ...reputation('example-labs/refactor-guard', 23, 40, null, 'emerging', '23 stars, pushed last month, no licence found', { owner: 'User' }) },
        ],
    min_trust: 'emerging',
    excluded: design
      ? [
          { name: 'shiny-hooks', kind: 'plugin', source: '', url: '', risk: 'high', score: 90, reason: 'scan_skill.py reported high risk; it never enters an offer', ...reputation('example-labs/shiny-hooks', 310, 20, 'MIT', 'established', '310 stars, pushed 3 weeks ago') },
          { name: 'tiny-pricing', kind: 'skill', source: '', url: '', risk: 'none', score: 0, reason: 'trust is unknown (3 stars); the minimum to offer is emerging.', ...reputation('example-org/tiny-pricing', 3, 200, null, 'unknown', '3 stars', { owner: 'User' }) },
        ]
      : [],
    estimate: { runs: 15, approx_cost_per_run_usd: 0.28, approx_total_usd: design ? 4.2 : 2.1 },
    trial_path: `offers/${id}/trial.json`,
    results_path: null,
    progress_path: null,
    report_path: null,
    measured_cost_usd: null,
    error: null,
    ...extra,
  };
}

const quickOffer = {
  task: 'Fix the typo in the date error message',
  repetitions: 2,
  candidates: [
    { name: 'quick-notes', kind: 'skill', source: 'example-org', url: 'https://github.com/example-org/quick-notes', risk: 'none', score: 0, ...reputation('example-org/quick-notes', 18400, 1, 'MIT', 'official', 'published by the official marketplace', { installed: true }) },
    { name: 'tidy-code', kind: 'plugin', source: 'example-labs', url: 'https://github.com/example-labs/tidy-code', risk: 'none', score: 0, ...reputation('example-labs/tidy-code', 61, 700, 'MIT', 'stale', 'no push for 23 months', { installed: true }) },
  ],
  estimate: { runs: 6, approx_cost_per_run_usd: 0.003, approx_total_usd: 0.019 },
};

/** Folders of demos that are still open: removed when the process ends, even if close() was never reached. */
const openDirs = new Set<string>();
process.once('exit', () => {
  for (const dir of openDirs) rmSync(dir, { recursive: true, force: true });
});

export interface DemoCompare {
  readonly dataDir: string;
  readonly actions: PluginActions;
  close(): void;
}

export function createDemoCompare(options: { stepMs?: number } = {}): DemoCompare {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'atalaya-demo-compare-'));
  openDirs.add(dataDir);
  const stepMs = options.stepMs ?? 450;
  const log = path.join(dataDir, 'offers.jsonl');
  const add = (record: Record<string, unknown>): void => {
    appendFileSync(log, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  };
  const doneCode = writeComparison(dataDir, CODE_DONE_ID, 'code');
  const doneDesign = writeComparison(dataDir, DESIGN_DONE_ID, 'design');
  const doneQuick = writeComparison(dataDir, QUICK_DONE_ID, 'code', true);
  add(offerRecord(CODE_DONE_ID, 'code', 'done', { results_path: doneCode.resultsPath, progress_path: doneCode.progressPath, measured_cost_usd: 2.07 }));
  add(offerRecord(DESIGN_DONE_ID, 'design', 'done', { results_path: doneDesign.resultsPath, progress_path: doneDesign.progressPath, measured_cost_usd: 4.05 }));
  add(offerRecord(QUICK_DONE_ID, 'code', 'done', { ...quickOffer, results_path: doneQuick.resultsPath, progress_path: doneQuick.progressPath, measured_cost_usd: 0.019 }));
  add(offerRecord(NO_TASK_OFFER_ID, 'code', 'pending', { task: undefined, project: 'demo-api' }));
  add(offerRecord(DEMO_OFFER_ID, 'design', 'pending'));
  const timers = new Set<NodeJS.Timeout>();
  let closed = false;

  const run = (id: string): Promise<ExecResult> =>
    new Promise((resolve) => {
      if (id !== DEMO_OFFER_ID) {
        resolve({ ok: false, error: 'Only the demo offer can be run in demo mode.' });
        return;
      }
      const base = `offers/${id}/results`;
      const progressPath = `${base}/progress.json`;
      const total = DESIGN_ARMS.length * 5;
      const queue = DESIGN_ARMS.flatMap((arm) => arm.worked.map((worked, i) => ({ arm: arm.name, rep: i + 1, worked, cost: arm.cost, seconds: arm.seconds / 12 })));
      const started = Date.now();
      add(offerRecord(id, 'design', 'running', { progress_path: progressPath }));
      let done = 0;
      let cost = 0;
      const runs: Record<string, unknown>[] = [];
      const write = (state: string): void => {
        const current = queue[done];
        put(dataDir, progressPath, JSON.stringify({
          schema_version: 1, kind: 'comparison-progress', state, offer_id: id, name: 'pricing-page', started_at: nowIso(), updated_at: nowIso(),
          elapsed_s: round((Date.now() - started) / 1000, 1), runs_total: total, runs_done: done,
          current: state === 'running' && current !== undefined ? { arm: current.arm, rep: current.rep, status: 'running' } : null,
          cost_usd_so_far: round(cost), runs,
        }));
      };
      const tick = (): void => {
        if (closed) {
          resolve({ ok: false, error: 'stopped' });
          return;
        }
        const item = queue[done];
        if (item !== undefined) {
          cost += item.cost;
          runs.push({ arm: item.arm, rep: item.rep, status: 'done', success: item.worked, duration_s: round(item.seconds, 1), cost_usd: item.cost });
          done++;
        }
        if (done < total) {
          write('running');
          const t = setTimeout(() => {
            timers.delete(t);
            tick();
          }, stepMs);
          timers.add(t);
          return;
        }
        const written = writeComparison(dataDir, id, 'design');
        write('done');
        add(offerRecord(id, 'design', 'done', { results_path: written.resultsPath, progress_path: progressPath, measured_cost_usd: round(cost, 2) }));
        resolve({ ok: true });
      };
      write('running');
      const t = setTimeout(() => {
        timers.delete(t);
        tick();
      }, stepMs);
      timers.add(t);
    });

  return {
    dataDir,
    actions: {
      run,
      dismiss: (id) => {
        add(offerRecord(id, id === CODE_DONE_ID || id === QUICK_DONE_ID ? 'code' : 'design', 'dismissed'));
        return Promise.resolve({ ok: true });
      },
    },
    close() {
      closed = true;
      for (const t of timers) clearTimeout(t);
      openDirs.delete(dataDir);
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}
