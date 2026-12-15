// Reads the critical-thinking plugin's files (version 0.3.0, schema_version 1) and turns them into the small, clean
// views of src/shared/compare.ts. Nothing here writes. Everything in those files is untrusted text:
//  - strings are cleaned (control and invisible characters removed, secrets masked, length capped);
//  - every path goes through safe-path.ts (relative, plain, no symbolic link, inside its folder);
//  - a document with a higher `schema_version` than we know is refused, and a broken one is skipped, never guessed at.
import path from 'node:path';
import {
  OFFER_ID,
  OFFER_STATUSES,
  PLUGIN_SCHEMA,
  TRUST_LEVELS,
  type ArmView,
  type ArtifactView,
  type AttemptView,
  type CandidateView,
  type CompareError,
  type OfferStatus,
  type OfferView,
  type ReputationView,
  type ProgressView,
  type ResultView,
  type TaskKind,
  type Trust,
  type Verdict,
} from '../shared/compare.ts';
import { sanitize } from '../util/sanitize.ts';
import { isPlainRelative, readBoundedSafe, readWholeSafe, resolveInside } from './safe-path.ts';

export const OFFERS_FILE = 'offers.jsonl';
const MAX_OFFERS_BYTES = 4 * 1024 * 1024;
const MAX_JSON_BYTES = 8 * 1024 * 1024;
const MAX_DIFF_CHARS = 100_000;
const MAX_TOTAL_DIFF_CHARS = 1_500_000;
const MAX_ATTEMPTS = 50;
const MAX_ARMS = 12;

/** Types an artifact may be served as: by extension, from an allow-list. */
export const ARTIFACT_TYPES: Readonly<Record<string, string>> = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
});

export type ReadProblem = 'newer_schema' | 'broken';

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const text = (x: unknown, max: number): string => sanitize(x, max, true) ?? '';
/** Text from a file that may say "null" or "undefined" in words when it has nothing: that is no data. */
const detail = (x: unknown, max: number): string => {
  const t = text(x, max);
  return /^(?:null|undefined|none|n\/a)$/i.test(t) ? '' : t;
};

function readBounded(file: string, maxBytes: number): string | null {
  return readWholeSafe(file, maxBytes)?.toString('utf8') ?? null;
}

/** Parses a JSON document of the plugin: the object, or why not. */
function readDocument(file: string | null, kind: string): { doc: Record<string, unknown> } | { problem: ReadProblem } | null {
  if (file === null) return null;
  const raw = readBounded(file, MAX_JSON_BYTES);
  if (raw === null) return { problem: 'broken' };
  let doc: unknown;
  try {
    doc = JSON.parse(raw);
  } catch {
    return { problem: 'broken' };
  }
  if (!isObject(doc) || doc.kind !== kind) return { problem: 'broken' };
  const version = num(doc.schema_version);
  if (version === null) return { problem: 'broken' };
  if (version > PLUGIN_SCHEMA) return { problem: 'newer_schema' };
  return { doc };
}

// ---------------------------------------------------------------------------------------------------------------
// Adopt: the lines to copy. Atalaya never runs them.

// GitHub owner: letters, digits and single hyphens, never starting with a hyphen, at most 39. A repository and a plugin
// name never start with `.` or `-` (so never `.` or `..`).
const OWNER = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const SAFE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/;
const GITHUB = /^https:\/\/github\.com\/([A-Za-z0-9._-]{1,100})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/;

function githubParts(url: unknown): { owner: string; repo: string } | null {
  if (typeof url !== 'string') return null;
  const match = GITHUB.exec(url);
  const [owner, repo] = [match?.[1], match?.[2]];
  return owner !== undefined && repo !== undefined && OWNER.test(owner) && SAFE_NAME.test(repo) ? { owner, repo } : null;
}

export function plainGithubUrl(url: unknown): string {
  return githubParts(url) === null ? '' : (url as string);
}

/** The lines to copy to adopt a candidate; none when any part (owner, repository, name) is not plainly safe. */
export function adoptLines(kind: 'skill' | 'plugin', name: string, source: string, url: string): string[] {
  const parts = githubParts(url);
  if (!SAFE_NAME.test(name) || parts === null) return [];
  const { owner, repo } = parts;
  if (kind === 'plugin') {
    const market = SAFE_NAME.test(source) ? source : repo;
    return [`/plugin marketplace add ${owner}/${repo}`, `/plugin install ${name}@${market}`];
  }
  return [`git clone ${url} ~/.claude/skills/${name}`];
}

// ---------------------------------------------------------------------------------------------------------------
// Offers

// Reputation (critical-thinking 0.4 and later). Everything is checked against limits: a value that does not fit is
// dropped (null), never shown and never guessed at.
const MAX_STARS = 10_000_000;
const MIN_PUSH_MS = Date.UTC(2008, 0, 1);
const MAX_PUSH_MS = Date.UTC(2100, 0, 1);
const LICENSE = /^[A-Za-z0-9][A-Za-z0-9.+() -]{0,59}$/;
const REPUTATION_KEYS = ['stars', 'pushed_at', 'license', 'owner_type', 'trust', 'trust_reason', 'repo', 'installed'] as const;

const trustOf = (x: unknown): Trust | null => TRUST_LEVELS.find((level) => level === x) ?? null;

function reputationOf(value: Record<string, unknown>): ReputationView | null {
  if (!REPUTATION_KEYS.some((key) => Object.hasOwn(value, key))) return null;
  const stars = typeof value.stars === 'number' && Number.isInteger(value.stars) && value.stars >= 0 && value.stars <= MAX_STARS ? value.stars : null;
  const pushed = typeof value.pushed_at === 'string' && value.pushed_at.length <= 40 ? Date.parse(value.pushed_at) : Number.NaN;
  const license = typeof value.license === 'string' && LICENSE.test(value.license) && !/^(?:noassertion|none)$/i.test(value.license) ? value.license : null;
  const [owner, name] = typeof value.repo === 'string' ? value.repo.split('/') : [];
  const repo = typeof value.repo === 'string' && value.repo.split('/').length === 2 && owner !== undefined && name !== undefined && OWNER.test(owner) && SAFE_NAME.test(name) ? value.repo : null;
  return {
    stars,
    pushedMs: Number.isFinite(pushed) && pushed >= MIN_PUSH_MS && pushed < MAX_PUSH_MS ? pushed : null,
    license,
    ownerType: value.owner_type === 'Organization' || value.owner_type === 'User' ? value.owner_type : null,
    trust: trustOf(value.trust) ?? 'unknown',
    trustReason: text(value.trust_reason, 160),
    repo,
    installed: value.installed === true,
  };
}

function candidateOf(value: unknown): CandidateView | null {
  if (!isObject(value)) return null;
  const name = text(value.name, 80);
  if (name === '') return null;
  const kind = value.kind === 'plugin' ? 'plugin' : 'skill';
  const source = detail(value.source, 80);
  const url = plainGithubUrl(value.url);
  return { name, kind, source, url, risk: text(value.risk, 12) || 'none', score: num(value.score) ?? 0, adopt: adoptLines(kind, name, source, url), reputation: reputationOf(value) };
}

function offerOf(record: Record<string, unknown>, progress: ProgressView | null): OfferView | null {
  const id = record.id;
  if (typeof id !== 'string' || !OFFER_ID.test(id)) return null;
  const status = record.status;
  if (typeof status !== 'string' || !(OFFER_STATUSES as readonly string[]).includes(status)) return null;
  const estimate = isObject(record.estimate) ? record.estimate : {};
  const created = typeof record.created_at === 'string' ? Date.parse(record.created_at) : NaN;
  const candidates = (Array.isArray(record.candidates) ? record.candidates : []).slice(0, 12).map(candidateOf).filter((c) => c !== null);
  const excluded = (Array.isArray(record.excluded) ? record.excluded : [])
    .slice(0, 12)
    .filter(isObject)
    .map((e) => ({ name: text(e.name, 80), risk: text(e.risk, 12), reason: text(e.reason, 300), trust: trustOf(e.trust), stars: reputationOf(e)?.stars ?? null }));
  return {
    id,
    status: status as OfferStatus,
    createdMs: Number.isFinite(created) ? created : 0,
    project: text(record.project, 80),
    task: text(record.task, 200),
    taskKind: record.task_kind === 'design' ? 'design' : 'code',
    model: text(record.model, 40),
    repetitions: Math.max(1, Math.min(50, num(record.repetitions) ?? 3)),
    candidates,
    excluded,
    minTrust: trustOf(record.min_trust),
    estimateUsd: num(estimate.approx_total_usd),
    estimateRuns: num(estimate.runs),
    measuredUsd: num(record.measured_cost_usd),
    resultsReady: status === 'done' && typeof record.results_path === 'string' && isPlainRelative(record.results_path),
    error: record.error === null || record.error === undefined ? null : text(record.error, 300) || null,
    progress,
  };
}

export interface OffersRead {
  readonly offers: readonly OfferView[];
  readonly problem: ReadProblem | null;
}

/** The raw latest record per offer id (the log's last line wins), oldest first. */
function latestRecords(dataDir: string): { records: Map<string, Record<string, unknown>>; problem: ReadProblem | null } {
  const records = new Map<string, Record<string, unknown>>();
  const raw = readBounded(path.join(dataDir, OFFERS_FILE), MAX_OFFERS_BYTES);
  if (raw === null) return { records, problem: null };
  let problem: ReadProblem | null = null;
  for (const line of raw.split('\n')) {
    if (line.trim() === '') continue;
    let record: unknown;
    try {
      record = JSON.parse(line);
    } catch {
      problem ??= 'broken';
      continue;
    }
    if (!isObject(record) || record.type !== 'offer' || typeof record.id !== 'string') continue;
    const version = num(record.v);
    if (version !== null && version > PLUGIN_SCHEMA) {
      problem = 'newer_schema';
      continue;
    }
    records.set(record.id, record);
  }
  return { records, problem };
}

export function readProgress(dataDir: string, progressPath: unknown): ProgressView | null {
  const file = typeof progressPath === 'string' ? resolveInside(dataDir, progressPath) : null;
  const read = readDocument(file, 'comparison-progress');
  if (read === null || 'problem' in read) return null;
  const doc = read.doc;
  const state = doc.state === 'done' || doc.state === 'failed' ? doc.state : 'running';
  const runs = (Array.isArray(doc.runs) ? doc.runs : [])
    .slice(0, 200)
    .filter(isObject)
    .map((r) => ({
      arm: text(r.arm, 80),
      rep: num(r.rep) ?? 0,
      status: r.status === 'error' ? ('error' as const) : ('done' as const),
      success: typeof r.success === 'boolean' ? r.success : null,
      durationS: num(r.duration_s),
      costUsd: num(r.cost_usd),
    }));
  const current = isObject(doc.current) ? { arm: text(doc.current.arm, 80), rep: num(doc.current.rep) ?? 0 } : null;
  return {
    state,
    runsTotal: num(doc.runs_total) ?? 0,
    runsDone: num(doc.runs_done) ?? runs.length,
    current,
    costUsdSoFar: num(doc.cost_usd_so_far) ?? 0,
    elapsedS: num(doc.elapsed_s) ?? 0,
    runs,
  };
}

/** Every offer that is not dismissed, newest first. Running offers carry their progress. */
export function readOffers(dataDir: string): OffersRead {
  const { records, problem } = latestRecords(dataDir);
  const offers: OfferView[] = [];
  for (const record of records.values()) {
    if (record.status === 'dismissed') continue;
    const progress = record.status === 'running' ? readProgress(dataDir, record.progress_path) : null;
    const offer = offerOf(record, progress);
    if (offer !== null) offers.push(offer);
  }
  offers.sort((a, b) => b.createdMs - a.createdMs || (a.id < b.id ? 1 : -1));
  return { offers: offers.slice(0, 50), problem };
}

/** One offer's view and its raw record (for the paths), by id; null when unknown or the id is not an id. */
export function findOffer(dataDir: string, id: string): { view: OfferView; record: Record<string, unknown> } | null {
  if (!OFFER_ID.test(id)) return null;
  const record = latestRecords(dataDir).records.get(id);
  if (record === undefined) return null;
  const view = offerOf(record, null);
  return view === null ? null : { view, record };
}

// ---------------------------------------------------------------------------------------------------------------
// Results

/** The folder the offer's results live in (a real, checked path), or null. */
export function resultsRoot(dataDir: string, record: Record<string, unknown>): string | null {
  const rel = record.results_path;
  if (typeof rel !== 'string' || !isPlainRelative(rel)) return null;
  const dir = path.posix.dirname(rel);
  return dir === '.' ? null : resolveInside(dataDir, dir);
}

/** True when the path is an artifact of a results folder that may be served: under artifacts/, allowed type. */
export function isServableArtifact(rel: unknown): rel is string {
  return isPlainRelative(rel) && rel.startsWith('artifacts/') && Object.hasOwn(ARTIFACT_TYPES, path.posix.extname(rel).toLowerCase());
}

const VERDICTS: readonly Verdict[] = ['clear_improvement', 'worse', 'insufficient', 'blocked', 'no_runs'];

function artifactOf(offerId: string, root: string, value: unknown): ArtifactView | null {
  if (typeof value !== 'string' || !isServableArtifact(value) || resolveInside(root, value) === null) return null;
  return { name: path.posix.basename(value), type: ARTIFACT_TYPES[path.posix.extname(value).toLowerCase()] ?? '', url: `/api/compare/${offerId}/file/${value}` };
}

function readDiff(root: string, rel: unknown, budget: { left: number }): { diff: string | null; truncated: boolean } {
  const file = typeof rel === 'string' ? resolveInside(root, rel) : null;
  if (file === null || budget.left <= 0) return { diff: null, truncated: false };
  const cap = Math.min(MAX_DIFF_CHARS, budget.left);
  // At most `cap` bytes are read (a character takes at least one byte): a huge diff never gets into memory.
  const read = readBoundedSafe(file, cap);
  if (read === null) return { diff: null, truncated: false };
  const raw = read.bytes.toString('utf8');
  const clean = sanitize(raw.slice(0, cap), cap) ?? '';
  budget.left -= clean.length;
  return { diff: clean, truncated: read.truncated || raw.length > cap };
}

function attemptOf(offerId: string, root: string, run: Record<string, unknown>, budget: { left: number }): AttemptView {
  const outputs = isObject(run.outputs) ? run.outputs : {};
  const tests = isObject(outputs.tests)
    ? { command: text(outputs.tests.command, 200), passed: num(outputs.tests.passed), failed: num(outputs.tests.failed), total: num(outputs.tests.total) }
    : null;
  const changed = (Array.isArray(outputs.changed_files) ? outputs.changed_files : [])
    .slice(0, 100)
    .filter(isObject)
    .map((f) => ({ path: text(f.path, 200), status: text(f.status, 12) }));
  const { diff, truncated } = readDiff(root, outputs.diff_path, budget);
  const entry = artifactOf(offerId, root, outputs.entry);
  const artifacts = Array.isArray(outputs.artifacts) ? outputs.artifacts.filter(isObject) : [];
  const scripts = artifacts.some((a) => a.scripts === true && a.path === outputs.entry);
  return {
    rep: num(run.rep) ?? 0,
    success: run.success === true,
    durationS: num(run.duration_s),
    costUsd: num(run.cost_usd),
    error: run.error === null || run.error === undefined ? null : text(run.error, 200) || null,
    tests,
    diff,
    diffTruncated: truncated || outputs.diff_truncated === true,
    changedFiles: changed,
    entry,
    scripts,
  };
}

const mean = (xs: readonly (number | null)[]): number | null => {
  const some = xs.filter((x) => x !== null);
  return some.length === 0 ? null : some.reduce((a, b) => a + b, 0) / some.length;
};

export function readResult(dataDir: string, offerId: string): ResultView | CompareError {
  const found = findOffer(dataDir, offerId);
  if (found === null) return { error: 'not_found' };
  const root = resultsRoot(dataDir, found.record);
  if (root === null) return { error: 'no_results' };
  const read = readDocument(resolveInside(root, path.posix.basename(String(found.record.results_path))), 'comparison-result');
  if (read === null) return { error: 'no_results' };
  if ('problem' in read) return { error: read.problem };
  const doc = read.doc;
  const analysis = isObject(doc.analysis) ? doc.analysis : {};
  const comparisons = new Map<string, Record<string, unknown>>();
  for (const c of Array.isArray(analysis.comparisons) ? analysis.comparisons : []) if (isObject(c) && typeof c.name === 'string') comparisons.set(c.name, c);
  const budget = { left: MAX_TOTAL_DIFF_CHARS };
  const arms: ArmView[] = [];
  for (const raw of (Array.isArray(doc.arms) ? doc.arms : []).slice(0, MAX_ARMS)) {
    if (!isObject(raw)) continue;
    const name = text(raw.name, 80);
    const kind = raw.kind === 'baseline' || raw.kind === 'plugin' ? raw.kind : raw.kind === 'skill' ? 'skill' : null;
    if (name === '' || kind === null) continue;
    const attempts = (Array.isArray(raw.runs) ? raw.runs : [])
      .slice(0, MAX_ATTEMPTS)
      .filter(isObject)
      .map((run) => attemptOf(offerId, root, run, budget));
    const blocked = raw.blocked === true;
    const comparison = comparisons.get(String(raw.name));
    const said = comparison?.verdict;
    const verdict: Verdict =
      kind === 'baseline' ? 'baseline' : blocked ? 'blocked' : attempts.length === 0 ? 'no_runs' : (VERDICTS.find((v) => v === said) ?? 'insufficient');
    const candidate = found.view.candidates.find((c) => c.name === name);
    arms.push({
      name,
      kind,
      risk: text(raw.risk, 12) || 'none',
      score: num(raw.score) ?? 0,
      blocked,
      attempts,
      successes: attempts.filter((a) => a.success).length,
      meanDurationS: mean(attempts.map((a) => a.durationS)),
      meanCostUsd: mean(attempts.map((a) => a.costUsd)),
      verdict,
      pValue: num(comparison?.p_value),
      adopt: candidate?.adopt ?? [],
      reputation: kind === 'baseline' ? null : (candidate?.reputation ?? null),
    });
  }
  if (arms.length === 0) return { error: 'broken' };
  const rec = isObject(analysis.recommendation) ? analysis.recommendation : null;
  const action = rec?.action;
  const taskKind: TaskKind = doc.task_kind === 'design' ? 'design' : 'code';
  const all = arms.flatMap((a) => a.attempts);
  return {
    offerId,
    taskKind,
    name: text(doc.name, 120),
    task: text(doc.task, 300),
    model: text(doc.model, 40),
    repetitions: num(doc.repetitions) ?? 0,
    simulated: doc.simulated === true,
    verify: text(doc.verify, 200),
    arms,
    recommendation: rec === null ? null : { action: action === 'install' || action === 'optional' ? action : 'none', candidate: typeof rec.candidate === 'string' ? text(rec.candidate, 80) : null, text: text(rec.text, 400) || null },
    totalCostUsd: all.reduce((sum, a) => sum + (a.costUsd ?? 0), 0),
    totalDurationS: all.reduce((sum, a) => sum + (a.durationS ?? 0), 0),
  };
}
