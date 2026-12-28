// The waits: what the hook of the plugin has open right now, and how each one ends.
//
// A wait is born when a PermissionRequest reaches the private channel (the hook's connection stays open) and
// ends in exactly ONE of these ways, whichever happens first:
//   answered  the person answered in the dashboard (the answer travels back through that connection);
//   terminal  the terminal was answered (or abandoned) first: its state left "waiting for you", or the hook
//             went away. Claude Code does NOT kill the hook then, so Atalaya watches the state to let it go;
//   expired   the deadline passed (a little before the hook's own timeout);
//   ended     the session sent Stop, UserPromptSubmit or SessionEnd, or its terminal vanished;
//   released  Atalaya is stopping.
// Letting a wait go is always harmless: the hook exits without a decision and the terminal's own prompt, which was
// open all along, stays in charge. After a wait ended, any later answer is turned away (409).
import { randomBytes } from 'node:crypto';
import type { IncomingHttpHeaders, ServerResponse } from 'node:http';
import {
  ANSWER_MAX_CHARS,
  cleanMessage,
  filterHeader,
  MULTISELECT_SEPARATOR,
  HOOK_HEADERS,
  isHookEvent,
  MESSAGE_MAX_CHARS,
  problemWithAnswers,
  questionsOf,
  readPermissionInput,
  type Envelope,
  type PermissionInput,
} from '../../plugin/hooks/protocol.ts';
import type { EventType } from '../shared/api.ts';
import { HOOK_WAITS } from '../shared/constants.ts';
import { WAITING_FOR_YOU, type TerminalState } from '../shared/state.ts';
import { ACCEPTS, OPTIONS_SHOWN, type AnswerBody, type WaitClosedEvent, type WaitOutcome, type WaitView } from '../shared/waits.ts';
import { classifyRequest } from './classify.ts';
import { PendingWaits, type LiveWait } from './pending-waits.ts';

interface WaitServiceOptions {
  readonly now: () => number;
  readonly publish: (type: Extract<EventType, 'wait' | 'wait_closed'>, data: WaitView | WaitClosedEvent) => void;
  /** Something happened in a session: look at `claude agents` soon and classify its terminal again. */
  readonly poke: (sessionId: string, urgent: boolean) => void;
  /** The state the terminal list has for a session now, or null when it is not known. */
  readonly stateOf: (sessionId: string) => TerminalState | null;
  /** False in --view-only mode and in demo mode: nothing is held open, nothing can be answered. */
  readonly writable: boolean;
  /** A request of the channel was turned away for a reason worth counting (never its content). */
  readonly onSuspicious?: (reason: string) => void;
  readonly heartbeatMs?: number;
  readonly maxOpen?: number;
  readonly maxPerSession?: number;
}

type AnswerResult =
  | { readonly ok: true; readonly outcome: 'answered' }
  | { readonly ok: false; readonly status: 400 | 403 | 404 | 409; readonly code: string; readonly message: string };

interface OpenWait {
  readonly view: WaitView;
  readonly input: PermissionInput;
  sawWaiting: boolean;
}

const REMEMBERED_CLOSED = 500;
/** Longest a wait may be held open, whatever the client asks. */
const MAX_DEADLINE_MS = HOOK_WAITS.hookTimeoutS * 1000;

function fail(status: 400 | 403 | 404 | 409, code: string, message: string): AnswerResult {
  return { ok: false, status, code, message };
}

/**
 * Turns what the page picked (positions and free text) into the answers Claude Code expects: the terminal's OWN question
 * as the key and its OWN option labels as the value. Returns a sentence when the picks do not fit the questions.
 */
export function answersFromPicks(questions: NonNullable<ReturnType<typeof questionsOf>>, picks: unknown): Record<string, string> | string {
  if (!Array.isArray(picks) || picks.length !== questions.length) return 'there must be one answer per question';
  // No prototype: a question may be called "__proto__" or "constructor" and is still just a key.
  const answers = Object.create(null) as Record<string, string>;
  for (const [index, question] of questions.entries()) {
    const pick: unknown = picks[index];
    if (typeof pick !== 'object' || pick === null || Array.isArray(pick)) return 'an answer is not an object';
    const { text, options } = pick as { text?: unknown; options?: unknown };
    if (text !== undefined && typeof text !== 'string') return 'an answer is not text';
    // What was typed goes to Claude without characters nobody can see (pasted text often brings them), like a reason does.
    const typed = typeof text === 'string' ? cleanMessage(text, ANSWER_MAX_CHARS) : '';
    if (typed !== '') {
      answers[question.question] = typed;
      continue;
    }
    const chosen: unknown[] = Array.isArray(options) ? (options as unknown[]) : [];
    if (chosen.length === 0) return 'a question is missing its answer';
    const shown = Math.min(question.options.length, OPTIONS_SHOWN);
    const labels: string[] = [];
    for (const position of [...new Set(chosen)].sort((a, b) => Number(a) - Number(b))) {
      const label = typeof position === 'number' && Number.isInteger(position) && position >= 0 && position < shown ? question.options[position]?.label : undefined;
      if (label === undefined) return 'an option does not exist';
      labels.push(label);
    }
    if (!question.multiSelect && labels.length !== 1) return 'that question takes one option only';
    answers[question.question] = labels.join(MULTISELECT_SEPARATOR);
  }
  return answers;
}

export class WaitService {
  readonly #o: WaitServiceOptions;
  readonly #waits: PendingWaits;
  readonly #records = new Map<string, OpenWait>();
  /** Recently ended waits, so a late answer says "already answered" and not "never existed". */
  readonly #ended = new Map<string, WaitOutcome>();

  constructor(options: WaitServiceOptions) {
    this.#o = options;
    this.#waits = new PendingWaits(options.now, options.heartbeatMs);
  }

  get writable(): boolean {
    return this.#o.writable;
  }

  /** Open waits, oldest first. */
  list(): WaitView[] {
    return [...this.#records.values()].map((r) => r.view);
  }

  get open(): number {
    return this.#records.size;
  }

  /** A hook said a plan is waiting: the terminal list uses it to tell a plan from a plain permission. */
  planPending(sessionId: string): boolean {
    for (const r of this.#records.values()) if (r.view.terminalId === sessionId && r.view.kind === 'plan') return true;
    return false;
  }

  // ---- the hook's side -------------------------------------------------------------------------------------

  /** POST /hook/v1/permission. Always answers: 204 (no decision) or a 200 that stays open. */
  handlePermission(headers: IncomingHttpHeaders, payload: unknown, res: ServerResponse): void {
    const noDecision = (): void => {
      res.writeHead(204).end();
    };
    if (!this.#o.writable) { noDecision(); return; }
    if (filterHeader(headers[HOOK_HEADERS.entry]) === 'sdk-cli') { noDecision(); return; }
    const input = readPermissionInput(payload);
    if (input === null) { noDecision(); return; }
    const fromEnvironment = filterHeader(headers[HOOK_HEADERS.session]);
    if (fromEnvironment !== '' && fromEnvironment !== input.sessionId) {
      this.#o.onSuspicious?.('session-mismatch');
      noDecision(); return;
    }
    const perSession = [...this.#records.values()].filter((r) => r.view.terminalId === input.sessionId).length;
    if (this.#records.size >= (this.#o.maxOpen ?? 50) || perSession >= (this.#o.maxPerSession ?? 10)) {
      this.#o.onSuspicious?.('too-many-waits');
      noDecision(); return;
    }

    const now = this.#o.now();
    const asked = Number(filterHeader(headers[HOOK_HEADERS.deadlineMs]));
    const deadlineMs = Number.isFinite(asked) && asked > 0 ? Math.min(asked, MAX_DEADLINE_MS) : MAX_DEADLINE_MS - 5_000;
    const untilMs = now + Math.max(0, deadlineMs - HOOK_WAITS.serverMarginMs);
    const pidText = Number(filterHeader(headers[HOOK_HEADERS.pid]));
    const pid = Number.isInteger(pidText) && pidText > 1 ? pidText : null;

    const c = classifyRequest(input);
    const id = randomBytes(8).toString('hex');
    const view: WaitView = {
      id,
      terminalId: input.sessionId,
      kind: c.kind,
      tool: c.tool,
      title: c.title,
      summary: c.summary,
      detail: c.detail,
      questions: c.questions,
      // Incomplete: a permission can only be denied, a plan can only be sent back with changes.
      accepts: c.complete ? ACCEPTS[c.kind] : ACCEPTS[c.kind].filter((d) => d === 'deny' || d === 'change_plan'),
      partial: !c.complete,
      masked: c.masked,
      sinceMs: now,
      untilMs,
    };
    const state = this.#o.stateOf(input.sessionId);
    this.#records.set(id, { view, input, sawWaiting: state !== null && WAITING_FOR_YOU.has(state) });
    this.#waits.open(
      { kind: c.kind === 'permission' ? 'permission' : 'question', key: id, sessionId: input.sessionId, pid, untilMs, requestId: id },
      res,
      { 'Content-Type': 'application/json; charset=utf-8', [HOOK_HEADERS.wait]: id },
      {
        onExpire: (wait: LiveWait) => {
          this.#end(wait.key, 'expired', false);
        },
        onDrop: (wait: LiveWait) => {
          this.#end(wait.key, 'terminal', false);
        },
      },
    );
    this.#o.publish('wait', view);
    this.#o.poke(input.sessionId, true);
  }

  /** POST /hook/v1/event: only the session and the kind of event arrive, never what was typed. */
  handleEvent(payload: unknown): void {
    if (typeof payload !== 'object' || payload === null) return;
    const { session_id: sessionId, event } = payload as { session_id?: unknown; event?: unknown };
    if (typeof sessionId !== 'string' || !isHookEvent(event)) return;
    this.#o.poke(sessionId, false);
    // A new prompt, a finished turn or a closed session: whatever the terminal itself asked is not being asked any more.
    // What one of its subagents asked still is (a subagent in the background outlives the turn), until the session ends:
    // such a wait closes when it is answered, when its hook goes away or when the terminal stops waiting.
    if (event === 'user-prompt-submit' || event === 'stop' || event === 'session-end') {
      for (const r of this.#ofSession(sessionId)) {
        if (event === 'session-end' || r.input.agentId === null) this.#end(r.view.id, 'ended', true);
      }
    }
  }

  // ---- the terminal list's side ----------------------------------------------------------------------------

  /** The state of a terminal changed (or it vanished): a wait whose terminal stopped waiting was answered there. */
  onTerminalState(sessionId: string, state: TerminalState | 'removed'): void {
    for (const r of this.#ofSession(sessionId)) {
      if (state === 'removed') this.#end(r.view.id, 'ended', true);
      else if (WAITING_FOR_YOU.has(state)) r.sawWaiting = true;
      else if (r.sawWaiting) this.#end(r.view.id, 'terminal', true);
    }
  }

  // ---- the dashboard's side --------------------------------------------------------------------------------

  /** First answer wins: after this the wait is gone, and so is the chance of a second answer. */
  answer(id: string, body: AnswerBody): AnswerResult {
    if (!this.#o.writable) return fail(403, 'view_only', 'Atalaya was started to only watch: it does not answer.');
    const record = this.#records.get(id);
    if (record === undefined) {
      const outcome = this.#ended.get(id);
      if (outcome === undefined) return fail(404, 'wait_not_found', 'That question does not exist (any more).');
      return fail(409, 'wait_closed', outcome === 'answered' ? 'That question was already answered.' : 'That question was already closed.');
    }
    const built = this.#envelope(record, body);
    if (!('v' in built)) return built;
    if (!this.#waits.deliver(id, JSON.stringify(built))) {
      // The hook's connection is already gone: the terminal got there first.
      this.#end(id, 'terminal', false);
      return fail(409, 'wait_closed', 'That question was already closed.');
    }
    this.#end(id, 'answered', false);
    return { ok: true, outcome: 'answered' };
  }

  #envelope(record: OpenWait, body: AnswerBody): Envelope | AnswerResult {
    const { view, input } = record;
    if (!(view.accepts as readonly string[]).includes(body.decision)) {
      return fail(400, 'wrong_answer', `This ${view.kind} cannot be answered with "${body.decision}".`);
    }
    const message = body.message === undefined ? '' : cleanMessage(body.message, MESSAGE_MAX_CHARS);
    switch (body.decision) {
      case 'allow':
        return { v: 1, decision: 'allow' };
      case 'deny':
        return message === '' ? { v: 1, decision: 'deny' } : { v: 1, decision: 'deny', message };
      case 'approve_plan':
        return { v: 1, decision: 'approve_plan' };
      case 'change_plan':
        return message === '' ? fail(400, 'message_needed', 'Write the changes you want in the plan.') : { v: 1, decision: 'change_plan', message };
      case 'answer': {
        const questions = questionsOf(input.toolInput);
        if (questions === null) return fail(400, 'wrong_answer', 'This question cannot be answered from here.');
        if (body.picks !== undefined && body.answers !== undefined) return fail(400, 'invalid_answers', 'The answers are not valid: send picks or answers, not both.');
        const answers = body.picks === undefined ? body.answers : answersFromPicks(questions, body.picks);
        if (typeof answers === 'string') return fail(400, 'invalid_answers', `The answers are not valid: ${answers}.`);
        const problem = problemWithAnswers(questions, answers);
        if (problem !== null) return fail(400, problem === 'two questions have the same text' ? 'wrong_answer' : 'invalid_answers', `The answers are not valid: ${problem}.`);
        return { v: 1, decision: 'answer', answers: { ...answers } };
      }
      default:
        return fail(400, 'wrong_answer', 'Unknown answer.');
    }
  }

  // ---- ending ----------------------------------------------------------------------------------------------

  #ofSession(sessionId: string): OpenWait[] {
    return [...this.#records.values()].filter((r) => r.view.terminalId === sessionId);
  }

  /** Forgets a wait, tells the dashboard and, when asked, lets the hook go (empty body = no decision). */
  #end(id: string, outcome: WaitOutcome, release: boolean): void {
    const record = this.#records.get(id);
    if (record === undefined) return;
    this.#records.delete(id);
    if (release) this.#waits.release(id);
    this.#ended.set(id, outcome);
    if (this.#ended.size > REMEMBERED_CLOSED) {
      const oldest = this.#ended.keys().next();
      if (oldest.done !== true) this.#ended.delete(oldest.value);
    }
    this.#o.publish('wait_closed', { id, terminalId: record.view.terminalId, outcome });
    this.#o.poke(record.view.terminalId, outcome === 'answered');
  }

  /** Shutdown: every hook is let go, so no terminal is left waiting for a dashboard that is gone. */
  close(): void {
    for (const id of [...this.#records.keys()]) this.#end(id, 'released', true);
    this.#waits.releaseAll();
  }
}
