// A "wait": a permission, a question or a plan a terminal is asking you, held open by the hook of the plugin
// until somebody answers (in the dashboard or in the terminal). Shapes that travel to the browser.

export const WAIT_KINDS = ['permission', 'question', 'plan'] as const;
export type WaitKind = (typeof WAIT_KINDS)[number];

export interface WaitQuestion {
  readonly question: string;
  readonly header: string | null;
  readonly options: readonly { readonly label: string; readonly description: string | null }[];
  readonly multiSelect: boolean;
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
  /** The answers this wait accepts. A `partial` permission accepts only `deny`. */
  readonly accepts: readonly AnswerDecision[];
  /**
   * True when something of what would be approved was hidden (a possible secret), cut or missing, so the page cannot
   * show all of it. The page then offers no "Allow": it says to answer in the terminal. Denying is still possible.
   */
  readonly partial: boolean;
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
export type AnswerDecision = (typeof ANSWER_DECISIONS)[number];

/** Body of POST /api/waits/:id/answer. */
export interface AnswerBody {
  readonly decision: AnswerDecision;
  /** A reason when denying, or the changes asked of a plan. */
  readonly message?: string;
  /** One text per question: the label of the option, the labels joined with ", " (several), or free text. */
  readonly answers?: Record<string, string>;
}

/** What each kind of wait accepts. Nothing like "always allow" or a permission mode exists. */
export const ACCEPTS: Readonly<Record<WaitKind, readonly AnswerDecision[]>> = Object.freeze({
  permission: ['allow', 'deny'],
  question: ['answer'],
  plan: ['approve_plan', 'change_plan'],
});

/** Largest text of an answer (reason, changes or one free-text answer). */
export const ANSWER_TEXT_MAX = 2000;
