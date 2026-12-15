// Shapes of the Compare view: what the server reads from the critical-thinking plugin's files (offers, progress and
// results) after cleaning it, and what travels to the page. Nothing here carries a path of the computer.

/** `YYYYMMDD-HHMMSS-<6 hex>`: anything else is not an offer id. */
export const OFFER_ID = /^\d{8}-\d{6}-[0-9a-f]{6}$/;

/** The highest `schema_version` of the plugin's documents that this version understands. */
export const PLUGIN_SCHEMA = 1;

export type TaskKind = 'code' | 'design';
export const OFFER_STATUSES = ['pending', 'running', 'done', 'dismissed', 'failed'] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];

/** How much a repository can be trusted, best first (the critical-thinking plugin 0.4 and later decides it). */
export const TRUST_LEVELS = ['official', 'established', 'emerging', 'unknown', 'stale'] as const;
export type Trust = (typeof TRUST_LEVELS)[number];

/** What is known about a repository's reputation. Every part may be missing (offline, rate limit, an older plugin). */
export interface ReputationView {
  /** GitHub stars: a whole number from 0 to 10 million, or null. */
  readonly stars: number | null;
  /** Date of the last push (milliseconds since 1970), or null. */
  readonly pushedMs: number | null;
  /** SPDX id such as MIT, or null. */
  readonly license: string | null;
  readonly ownerType: 'Organization' | 'User' | null;
  readonly trust: Trust;
  /** The plugin's one-line reason for the trust level. */
  readonly trustReason: string;
  /** `owner/name`, or null. */
  readonly repo: string | null;
  /** Already installed on this machine. */
  readonly installed: boolean;
}

export interface CandidateView {
  readonly name: string;
  readonly kind: 'skill' | 'plugin';
  readonly source: string;
  /** Only a plain https GitHub link is kept; otherwise empty. */
  readonly url: string;
  /** none, low, medium (high never enters an offer). */
  readonly risk: string;
  readonly score: number;
  /** What the person would type to install it. Shown to copy: Atalaya never runs it. */
  readonly adopt: readonly string[];
  /** Null when the offer comes from a plugin version that does not report it (older than 0.4). */
  readonly reputation: ReputationView | null;
}

export interface ProgressRun {
  readonly arm: string;
  readonly rep: number;
  readonly status: 'done' | 'error';
  readonly success: boolean | null;
  readonly durationS: number | null;
  readonly costUsd: number | null;
}

export interface ProgressView {
  readonly state: 'running' | 'done' | 'failed';
  readonly runsTotal: number;
  readonly runsDone: number;
  readonly current: { readonly arm: string; readonly rep: number } | null;
  readonly costUsdSoFar: number;
  readonly elapsedS: number;
  readonly runs: readonly ProgressRun[];
}

export interface OfferView {
  readonly id: string;
  readonly status: OfferStatus;
  readonly createdMs: number;
  readonly project: string;
  readonly task: string;
  readonly taskKind: TaskKind;
  readonly model: string;
  readonly repetitions: number;
  readonly candidates: readonly CandidateView[];
  readonly excluded: readonly { readonly name: string; readonly risk: string; readonly reason: string; readonly trust: Trust | null; readonly stars: number | null }[];
  /** The lowest trust the plugin offered at (plugin 0.4 and later), or null. */
  readonly minTrust: Trust | null;
  readonly estimateUsd: number | null;
  readonly estimateRuns: number | null;
  readonly measuredUsd: number | null;
  /** The comparison finished and its results can be opened. */
  readonly resultsReady: boolean;
  readonly error: string | null;
  readonly progress: ProgressView | null;
}

/** Part of the snapshot and of the `compare` event. */
export interface CompareSummary {
  /** The plugin's scripts were found (--ct-dir or ~/.claude/plugins). Without them nothing can be run. */
  readonly pluginFound: boolean;
  /** This run may spend money: not in --view-only. */
  readonly canRun: boolean;
  /** The offer being compared right now (only one at a time), or null. */
  readonly busyId: string | null;
  /** Offers that are not dismissed, newest first. */
  readonly offers: readonly OfferView[];
  /** Something in the plugin's files could not be used. */
  readonly problem: 'newer_schema' | 'broken' | null;
  readonly lastError: { readonly offerId: string; readonly message: string } | null;
  /** The most one run may spend (USD), passed to the plugin as --budget-per-run; null when the installed plugin is too old to take it. */
  readonly budgetPerRun: number | null;
}

export type Verdict = 'baseline' | 'clear_improvement' | 'worse' | 'insufficient' | 'blocked' | 'no_runs';

export interface TestCounts {
  readonly command: string;
  readonly passed: number | null;
  readonly failed: number | null;
  readonly total: number | null;
}

export interface ArtifactView {
  readonly name: string;
  readonly type: string;
  /** Path of the artifact route, without a token (the page adds the `readToken` of the result). */
  readonly url: string;
}

export interface AttemptView {
  readonly rep: number;
  readonly success: boolean;
  readonly durationS: number | null;
  readonly costUsd: number | null;
  readonly error: string | null;
  readonly tests: TestCounts | null;
  readonly diff: string | null;
  readonly diffTruncated: boolean;
  readonly changedFiles: readonly { readonly path: string; readonly status: string }[];
  /** Design trials: the page this attempt produced. */
  readonly entry: ArtifactView | null;
  readonly scripts: boolean;
}

export interface ArmView {
  readonly name: string;
  readonly kind: 'baseline' | 'skill' | 'plugin';
  readonly risk: string;
  readonly score: number;
  readonly blocked: boolean;
  readonly attempts: readonly AttemptView[];
  readonly successes: number;
  readonly meanDurationS: number | null;
  readonly meanCostUsd: number | null;
  readonly verdict: Verdict;
  readonly pValue: number | null;
  readonly adopt: readonly string[];
  /** The reputation of this option's repository (not for Claude alone), or null when unknown. */
  readonly reputation: ReputationView | null;
}

export interface ResultView {
  readonly offerId: string;
  /** Read-only token for the artifact frames of this offer (added by the route; not the session token). */
  readonly readToken?: string;
  readonly taskKind: TaskKind;
  readonly name: string;
  readonly task: string;
  readonly model: string;
  readonly repetitions: number;
  readonly simulated: boolean;
  readonly verify: string;
  /** Baseline first, then the other options best first. */
  readonly arms: readonly ArmView[];
  readonly recommendation: { readonly action: 'install' | 'optional' | 'none'; readonly candidate: string | null; /** The plugin's own sentence, e.g. "do not install anything for this task". */ readonly text: string | null } | null;
  readonly totalCostUsd: number;
  readonly totalDurationS: number;
}

export interface CompareError {
  readonly error: 'not_found' | 'no_results' | 'newer_schema' | 'broken';
}
