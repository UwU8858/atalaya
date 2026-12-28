// A "wait": a permission, a question or a plan a terminal is asking you, held open by the hook of the plugin
// until somebody answers (in the dashboard or in the terminal). Shapes that travel to the browser.

export const WAIT_KINDS = ['permission', 'question', 'plan'] as const;
export type WaitKind = (typeof WAIT_KINDS)[number];

export interface WaitQuestion {
  readonly question: string;
  readonly header: string | null;
  readonly options: readonly { readonly label: string; readonly description: string | null }[];
  readonly multiSelect: boolean;
  /** How many options the terminal offers beyond the ones listed here (the page lists the first few). 0 when all are listed. */
  readonly moreOptions: number;
}

/** One open wait as the dashboard shows it. Texts are already sanitized and trimmed. */
export interface WaitView {
  /** Opaque, random. The only handle the page has to answer. */
  readonly id: string;
  /** The terminal it belongs to (a Claude Code session id). */
  readonly terminalId: string;
  readonly kind: WaitKind;
  readonly tool: string;
  /** What it is, in plain words ("Wants to run a command"). */
  readonly title: string;
  /** One line: the command, the file, the first question or the plan's title. */
  readonly summary: string;
  /** The longer text to decide with (command, change, plan), or null. */
  readonly detail: string | null;
  readonly questions: readonly WaitQuestion[] | null;
  /** The answers this wait accepts. A `partial` permission accepts only `deny`; a `partial` plan only `change_plan`. */
  readonly accepts: readonly AnswerDecision[];
  /**
   * True when something of what would be approved was hidden (a possible secret), cut or missing, so the page cannot
   * show all of it. The page then offers no "Allow": it says to answer in the terminal. Denying is still possible.
   */
  readonly partial: boolean;
  /**
   * True when part of what is shown was hidden as a possible secret, or invisible characters were taken out of it. A
   * permission like that is also `partial`; a plan can still be approved, and the page says that something was hidden.
   */
  readonly masked: boolean;
  readonly sinceMs: number;
  /** After this the wait is let go and the terminal asks as usual. */
  readonly untilMs: number;
}

/** How a wait ended: answered here, answered or abandoned in the terminal, timed out, the session ended or Atalaya stopped. */
export const WAIT_OUTCOMES = ['answered', 'terminal', 'expired', 'ended', 'released'] as const;
export type WaitOutcome = (typeof WAIT_OUTCOMES)[number];

/** SSE `wait_closed`. */
export interface WaitClosedEvent {
  readonly id: string;
  readonly terminalId: string;
  readonly outcome: WaitOutcome;
}

export const ANSWER_DECISIONS = ['allow', 'deny', 'answer', 'approve_plan', 'change_plan'] as const;
type AnswerDecision = (typeof ANSWER_DECISIONS)[number];

/**
 * How the page answers ONE question: the positions of the options chosen (as the wait lists them), or free text, which
 * wins when both are given. The page never sends the words of a question or of an option back: what it has is the text
 * cleaned for the screen, which may differ from what the terminal asked. The server puts the original words in.
 */
export interface AnswerPick {
  readonly options?: readonly number[];
  readonly text?: string;
}

/** Body of POST /api/waits/:id/answer. */
export interface AnswerBody {
  readonly decision: AnswerDecision;
  /** A reason when denying, or the changes asked of a plan. */
  readonly message?: string;
  /** One pick per question, in the order of the wait's `questions`. What the page sends. */
  readonly picks?: readonly AnswerPick[];
  /**
   * The same answer spelled out, for callers that hold the terminal's own words: one text per question, keyed by the
   * EXACT text of the question. The value is the label of the option, the labels joined with ", " (several), or free
   * text. Not together with `picks`.
   */
  readonly answers?: Record<string, string>;
}

/** At most this many options of a question are shown (and can be picked by position). */
export const OPTIONS_SHOWN = 12;

/** What each kind of wait accepts. Nothing like "always allow" or a permission mode exists. */
export const ACCEPTS: Readonly<Record<WaitKind, readonly AnswerDecision[]>> = Object.freeze({
  permission: ['allow', 'deny'],
  question: ['answer'],
  plan: ['approve_plan', 'change_plan'],
});

/**
 * Largest text of an answer (reason, changes or one free-text answer). The same number as the hook's own maximum
 * (MESSAGE_MAX_CHARS in plugin/hooks/protocol.ts) and as the fields of the page, so nothing is cut on the way: a test
 * keeps the three in step.
 */
export const ANSWER_TEXT_MAX = 2000;
