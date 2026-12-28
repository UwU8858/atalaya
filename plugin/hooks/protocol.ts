// What the Atalaya plugin and the Atalaya server say to each other, and the ONLY outputs the hook may print.
// Pure: no files, no network, no dependencies. The plugin cannot import anything outside its own folder,
// so the server imports THIS file (one copy, nothing to keep in step).
//
// Safety rules, all enforced in `buildOutput`:
//  - The hook prints a decision only from an envelope the server sent over the private socket, and builds
//    it from its OWN stdin. The server can never inject a different tool input.
//  - Never `updatedPermissions` ("always allow"), never a permission mode, never `interrupt: true`.
//  - A plain `allow` is refused for the two tools that need an answer (AskUserQuestion, ExitPlanMode).

import path from 'node:path';

/**
 * The folder where the running Atalaya keeps its private channel (a socket and a token file, both only
 * for this user). `ATALAYA_STATE_DIR` wins, then `$XDG_STATE_HOME/atalaya`, then `~/.local/state/atalaya`.
 */
export function stateDirectory(env: Readonly<Record<string, string | undefined>>, home: string): string {
  const explicit = env.ATALAYA_STATE_DIR;
  if (explicit !== undefined && path.isAbsolute(explicit)) return path.resolve(explicit);
  const xdg = env.XDG_STATE_HOME;
  const base = xdg !== undefined && path.isAbsolute(xdg) ? xdg : path.join(home, '.local', 'state');
  return path.join(base, 'atalaya');
}

/** The Unix socket and the token file inside the state folder. */
export function channelPaths(state: string): { readonly socket: string; readonly headers: string; readonly runDir: string } {
  const runDir = path.join(state, 'run');
  return { runDir, socket: path.join(runDir, 'hooks.sock'), headers: path.join(state, 'hook-headers') };
}

/** Routes of the private channel (HTTP/1.1 over a Unix socket). */
export const HOOK_ROUTES = Object.freeze({
  event: '/hook/v1/event',
  permission: '/hook/v1/permission',
  health: '/hook/v1/health',
});

/** Headers the hook sends, lower case as node:http delivers them. Every value is filtered. */
export const HOOK_HEADERS = Object.freeze({
  session: 'x-atalaya-session',
  pid: 'x-atalaya-pid',
  entry: 'x-atalaya-entry',
  deadlineMs: 'x-atalaya-deadline-ms',
  /** Sent by the server on an open wait: its id. */
  wait: 'x-atalaya-wait',
});

/** Events the async hooks report. Anything else is ignored. */
export const HOOK_EVENTS = ['session-start', 'user-prompt-submit', 'stop', 'session-end'] as const;
type HookEvent = (typeof HOOK_EVENTS)[number];

export function isHookEvent(value: unknown): value is HookEvent {
  return typeof value === 'string' && (HOOK_EVENTS as readonly string[]).includes(value);
}

const OUTSIDE_FILTER = /[^A-Za-z0-9/._:-]/g;

/** Every header value is cut to [A-Za-z0-9/._:-] and 200 characters. */
export function filterHeader(value: unknown): string {
  const text = Array.isArray(value) ? String(value[0] ?? '') : typeof value === 'string' ? value : '';
  return text.replace(OUTSIDE_FILTER, '').slice(0, 200);
}

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Tools that are answered with an `updatedInput`, never with a bare `allow`. */
export const NEEDS_INPUT_TOOLS: ReadonlySet<string> = new Set(['AskUserQuestion', 'ExitPlanMode']);

export interface PermissionInput {
  readonly sessionId: string;
  readonly toolName: string;
  readonly toolInput: Record<string, unknown>;
  readonly cwd: string | null;
  readonly agentId: string | null;
}

/** Reads the stdin of a PermissionRequest hook (already parsed); null when it does not have the expected shape. */
export function readPermissionInput(data: unknown): PermissionInput | null {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;
  if (typeof d.session_id !== 'string' || !UUID_PATTERN.test(d.session_id)) return null;
  if (typeof d.tool_name !== 'string' || d.tool_name === '' || d.tool_name.length > 200) return null;
  if (typeof d.tool_input !== 'object' || d.tool_input === null || Array.isArray(d.tool_input)) return null;
  return {
    sessionId: d.session_id,
    toolName: d.tool_name,
    toolInput: d.tool_input as Record<string, unknown>,
    cwd: typeof d.cwd === 'string' && d.cwd !== '' ? d.cwd : null,
    agentId: typeof d.agent_id === 'string' && d.agent_id !== '' ? d.agent_id : null,
  };
}

interface Question {
  readonly question: string;
  readonly header: string | null;
  readonly options: readonly { readonly label: string; readonly description: string | null }[];
  readonly multiSelect: boolean;
}

/** The questions of an AskUserQuestion input; null when it has none or one is not a question. */
export function questionsOf(toolInput: Record<string, unknown>): Question[] | null {
  const list = toolInput.questions;
  if (!Array.isArray(list) || list.length === 0 || list.length > 20) return null;
  const questions: Question[] = [];
  for (const raw of list as unknown[]) {
    if (typeof raw !== 'object' || raw === null) return null;
    const q = raw as Record<string, unknown>;
    if (typeof q.question !== 'string' || q.question === '') return null;
    const options = (Array.isArray(q.options) ? (q.options as unknown[]) : [])
      .filter((o): o is Record<string, unknown> => typeof o === 'object' && o !== null && typeof (o as { label?: unknown }).label === 'string')
      .map((o) => ({ label: o.label as string, description: typeof o.description === 'string' ? o.description : null }));
    questions.push({ question: q.question, header: typeof q.header === 'string' ? q.header : null, options, multiSelect: q.multiSelect === true });
  }
  return questions;
}

/** Separator of the options chosen in a multi-select question. */
export const MULTISELECT_SEPARATOR = ', ';
/**
 * The longest reason for a denial, or request for changes to a plan, that goes back to Claude. ONE number for the three
 * places that touch that text: the field of the page, the server's check and this hook. (They used to differ: the page
 * took 2,000 characters and the hook passed on 500, so a long reason reached Claude cut in the middle of a sentence.)
 */
export const MESSAGE_MAX_CHARS = 2000;
/** The longest free-text answer to one question: the same number. */
export const ANSWER_MAX_CHARS = MESSAGE_MAX_CHARS;

/** Checks `answers` against the questions: one text answer per question, no more, no less. null when fine. */
export function problemWithAnswers(questions: readonly { readonly question: string }[], answers: unknown): string | null {
  if (questions.length === 0) return 'there are no questions';
  if (typeof answers !== 'object' || answers === null || Array.isArray(answers)) return 'answers is not an object';
  const prototype: unknown = Object.getPrototypeOf(answers);
  if (prototype !== Object.prototype && prototype !== null) return 'answers is not a plain object';
  const texts = questions.map((q) => q.question);
  if (new Set(texts).size !== texts.length) return 'two questions have the same text';
  const keys = Object.keys(answers);
  if (keys.length !== texts.length) return keys.length < texts.length ? 'a question is missing its answer' : 'there are extra answers';
  for (const text of texts) {
    if (!Object.hasOwn(answers, text)) return 'an answer matches no question';
    const value = (answers as Record<string, unknown>)[text];
    if (typeof value !== 'string') return 'an answer is not text';
    if (value.trim() === '' || Array.from(value).length > ANSWER_MAX_CHARS) return 'an answer is empty or too long';
  }
  return null;
}

/** What the server sends through an open wait. An empty body means "no decision". */
export type Envelope =
  | { readonly v: 1; readonly decision: 'allow' }
  | { readonly v: 1; readonly decision: 'deny'; readonly message?: string }
  | { readonly v: 1; readonly decision: 'answer'; readonly answers: Record<string, string> }
  | { readonly v: 1; readonly decision: 'approve_plan' }
  | { readonly v: 1; readonly decision: 'change_plan'; readonly message: string };

export const DENIED_WITHOUT_REASON = 'The user did not allow this from Atalaya.';
export const PLAN_CHANGES_PREFIX = 'The user asks for changes to the plan: ';

/**
 * Characters nobody can see, as the inside of a character class (for a RegExp with the `u` flag): every "format" character
 * (soft hyphen, bidi marks and overrides, zero-width spaces and joiners, word joiner and the invisible operators, the
 * BOM, the "tag" characters), the line and paragraph separators, the blank fillers (combining grapheme joiner, Hangul and
 * Khmer fillers) and the whole tag and variation-selector block, which is used to hide instructions from the eye.
 * ONE copy: the server's sanitizer (src/util/sanitize.ts) uses this same list.
 */
export const INVISIBLE_CLASS = '\\p{Cf}\\p{Zl}\\p{Zp}\\u034f\\u115f\\u1160\\u17b4\\u17b5\\u3164\\uffa0\\u{e0000}-\\u{e0fff}';
// eslint-disable-next-line no-misleading-character-class -- combining marks that draw nothing are listed one by one on purpose
const CONTROLS = new RegExp(`[\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f${INVISIBLE_CLASS}]`, 'gu');

/** Cleans a message that goes back to Claude: no control, bidi or invisible characters, and cut. */
export function cleanMessage(text: string, max: number): string {
  const points = Array.from(text.replace(CONTROLS, '').trim());
  return points.slice(0, max).join('');
}

function output(decision: Record<string, unknown>): string {
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } });
}

type BuiltOutput =
  | { readonly ok: true; readonly output: string; readonly result: string }
  | { readonly ok: false; readonly reason: string };

/** Turns the server's envelope into the exact stdout of the hook, or into "no decision". */
export function buildOutput(input: PermissionInput, envelopeText: string): BuiltOutput {
  let envelope: unknown;
  try {
    envelope = JSON.parse(envelopeText);
  } catch {
    return { ok: false, reason: 'unreadable-envelope' };
  }
  if (typeof envelope !== 'object' || envelope === null || Array.isArray(envelope)) return { ok: false, reason: 'unreadable-envelope' };
  const e = envelope as Record<string, unknown>;
  if (e.v !== 1) return { ok: false, reason: 'envelope-version' };
  const message = typeof e.message === 'string' ? e.message : '';
  switch (e.decision) {
    case 'allow':
      if (NEEDS_INPUT_TOOLS.has(input.toolName)) return { ok: false, reason: 'allow-needs-input' };
      return { ok: true, result: 'allow', output: output({ behavior: 'allow' }) };
    case 'deny':
      return {
        ok: true,
        result: 'deny',
        output: output({ behavior: 'deny', message: cleanMessage(message, MESSAGE_MAX_CHARS) || DENIED_WITHOUT_REASON, interrupt: false }),
      };
    case 'answer': {
      if (input.toolName !== 'AskUserQuestion') return { ok: false, reason: 'answer-without-question' };
      const questions = questionsOf(input.toolInput);
      if (questions === null) return { ok: false, reason: 'unreadable-questions' };
      const problem = problemWithAnswers(questions, e.answers);
      if (problem !== null) return { ok: false, reason: `answers: ${problem}` };
      return { ok: true, result: 'answer', output: output({ behavior: 'allow', updatedInput: { ...input.toolInput, answers: e.answers } }) };
    }
    case 'approve_plan':
      if (input.toolName !== 'ExitPlanMode') return { ok: false, reason: 'approve-without-plan' };
      return { ok: true, result: 'approve_plan', output: output({ behavior: 'allow', updatedInput: input.toolInput }) };
    case 'change_plan': {
      if (input.toolName !== 'ExitPlanMode') return { ok: false, reason: 'change-without-plan' };
      // The whole request, whatever the length of the sentence in front of it.
      const wanted = cleanMessage(message, MESSAGE_MAX_CHARS);
      if (wanted === '') return { ok: false, reason: 'change-plan-empty' };
      return { ok: true, result: 'change_plan', output: output({ behavior: 'deny', message: PLAN_CHANGES_PREFIX + wanted, interrupt: false }) };
    }
    default:
      return { ok: false, reason: 'unknown-decision' };
  }
}
