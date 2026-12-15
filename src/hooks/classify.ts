// What each PermissionRequest is, in plain words. Never throws: what it does not know is a generic permission.
// Every text that reaches the screen is sanitized (control characters, invisible characters and secrets
// removed) and cut: none of it is stored.
import { questionsOf, type PermissionInput } from '../../plugin/hooks/protocol.ts';
import { sanitize, sanitizeChecked, type Sanitized } from '../util/sanitize.ts';
import type { WaitKind, WaitQuestion } from '../shared/waits.ts';

export const SUMMARY_MAX = 200;
export const DETAIL_MAX = 2_000;
const TOOL_MAX = 60;
const LABEL_MAX = 200;

export interface Classification {
  readonly kind: WaitKind;
  readonly tool: string;
  readonly title: string;
  readonly summary: string;
  readonly detail: string | null;
  readonly questions: readonly WaitQuestion[] | null;
  /**
   * Is what the page shows the WHOLE of what would be approved? False when something was masked as a secret, cut
   * to fit or is missing. Then "Allow" is not offered (only "Deny"): the person answers in the terminal.
   */
  readonly complete: boolean;
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function line(value: unknown, max = SUMMARY_MAX): string {
  return sanitize(value, max, true) ?? '';
}

/** What a person is asked to approve: `shown` is complete only if it exists and nothing was hidden or cut. */
function approvable(shown: Sanitized): boolean {
  return shown.text !== null && !shown.altered;
}

/** More lines than this: the detail starts with a notice that it has to be scrolled. */
export const LONG_LINES = 40;
/** More lines than this: a box with a scroll bar can hide the end, so the request is incomplete (deny only). */
export const MAX_LINES = 200;

/** Fields with a value (not undefined, null or false) that the page does not already show, as `field: value` lines. */
function extraFields(entry: Record<string, unknown>, shown: readonly string[]): string[] {
  const lines: string[] = [];
  for (const [key, value] of Object.entries(entry)) {
    if (shown.includes(key) || value === undefined || value === null || value === false) continue;
    lines.push(`${key}: ${typeof value === 'string' ? value : (JSON.stringify(value) ?? String(value))}`);
  }
  return lines;
}

interface Detail {
  readonly text: string | null;
  readonly complete: boolean;
}

/**
 * Sanitizes what will be shown for approval, adding the fields the page does not otherwise show. Long text starts
 * with a notice; text so long that its end could hide behind a scroll bar is not complete.
 */
function detailOf(main: string | null, entry: Record<string, unknown>, shownFields: readonly string[]): Detail {
  const raw = [...(main === null ? [] : [main]), ...extraFields(entry, shownFields)].join('\n\n');
  const shown = sanitizeChecked(raw, DETAIL_MAX);
  const lines = raw.split('\n').length;
  const text = shown.text !== null && lines > LONG_LINES ? `Long request: ${String(lines)} lines. Scroll to read all of them.\n\n${shown.text}` : shown.text;
  return { text, complete: approvable(shown) && lines <= MAX_LINES };
}

function firstLine(planText: string): string {
  const found = planText
    .split('\n')
    .map((l) => l.replace(/^#+\s*/, '').trim())
    .find((l) => l !== '');
  return found ?? '';
}

function sanitizedQuestions(raw: NonNullable<ReturnType<typeof questionsOf>>): WaitQuestion[] {
  return raw.map((q) => ({
    question: sanitize(q.question, 500) ?? '',
    header: sanitize(q.header, LABEL_MAX, true),
    options: q.options.slice(0, 12).map((o) => ({ label: sanitize(o.label, LABEL_MAX, true) ?? '', description: sanitize(o.description, 400, true) })),
    multiSelect: q.multiSelect,
  }));
}

export function classifyRequest(input: PermissionInput): Classification {
  const tool = line(input.toolName, TOOL_MAX) || 'unknown';
  const entry = input.toolInput;
  if (input.toolName === 'AskUserQuestion') {
    const raw = questionsOf(entry);
    if (raw !== null) {
      const questions = sanitizedQuestions(raw);
      const more = questions.length > 1 ? ` (and ${String(questions.length - 1)} more)` : '';
      return {
        kind: 'question',
        tool,
        title: questions.length > 1 ? `Asks you ${String(questions.length)} questions` : 'Asks you something',
        summary: line(`${questions[0]?.question ?? ''}${more}`),
        detail: null,
        questions,
        complete: true,
      };
    }
  }
  if (input.toolName === 'ExitPlanMode') {
    const plan = text(entry.plan) ?? '';
    return {
      kind: 'plan',
      tool,
      title: 'Proposes a plan',
      summary: line(firstLine(plan) || 'Plan without a title'),
      detail: sanitize(plan, DETAIL_MAX),
      questions: null,
      // A plan is not run by approving it: every tool it later uses asks on its own.
      complete: true,
    };
  }
  switch (input.toolName) {
    case 'Bash': {
      const shown = detailOf(text(entry.command), entry, ['command']);
      return { kind: 'permission', tool, title: 'Wants to run a command', summary: line(entry.command), detail: shown.text, questions: null, complete: shown.text !== null && shown.complete };
    }
    case 'Edit':
    case 'Write':
    case 'NotebookEdit': {
      const file = text(entry.file_path) ?? text(entry.notebook_path) ?? '';
      const body = input.toolName === 'Write' ? text(entry.content) : (text(entry.new_string) ?? text(entry.new_source));
      const shown = detailOf(`${file}${body === null ? '' : `\n\n${body}`}`, entry, ['file_path', 'notebook_path', 'content', 'new_string', 'new_source']);
      return {
        kind: 'permission',
        tool,
        title: input.toolName === 'Write' ? 'Wants to create or overwrite a file' : 'Wants to change a file',
        summary: line(file),
        detail: shown.text,
        questions: null,
        complete: file !== '' && shown.complete && (body !== null || input.toolName === 'NotebookEdit'),
      };
    }
    case 'MultiEdit': {
      const file = text(entry.file_path) ?? '';
      const edits: unknown = entry.edits;
      const changes = Array.isArray(edits) ? (edits as unknown[]).map(describeEdit) : [];
      // Every change is shown, in order. One that cannot be read, or none at all, makes the whole thing incomplete.
      const readable = changes.length > 0 && changes.every((c) => c !== null);
      const shown = detailOf([file, ...changes.map((c, i) => `Change ${String(i + 1)} of ${String(changes.length)}:\n${c ?? '(unreadable)'}`)].join('\n\n'), entry, ['file_path', 'edits']);
      return {
        kind: 'permission',
        tool,
        title: 'Wants to change a file',
        summary: line(file),
        detail: shown.text,
        questions: null,
        complete: file !== '' && readable && shown.complete,
      };
    }
    case 'WebFetch': {
      const shown = detailOf(text(entry.url), entry, ['url']);
      return { kind: 'permission', tool, title: 'Wants to open a web page', summary: line(entry.url), detail: shown.text, questions: null, complete: shown.text !== null && shown.complete };
    }
    case 'WebSearch': {
      const shown = detailOf(text(entry.query), entry, ['query']);
      return { kind: 'permission', tool, title: 'Wants to search the web', summary: line(entry.query), detail: shown.text, questions: null, complete: shown.text !== null && shown.complete };
    }
    default: {
      const title = input.toolName.startsWith('mcp__')
        ? `Wants to use a connector (${line(input.toolName.split('__')[1] ?? 'unknown', 40)})`
        : input.toolName === 'Agent' || input.toolName === 'Task'
          ? 'Wants to start a subagent'
          : `Wants to use ${tool}`;
      const json = JSON.stringify(entry, null, 2);
      const shown = detailOf(json, {}, []);
      return { kind: 'permission', tool, title, summary: line(json.replace(/\s+/g, ' ')), detail: shown.text, questions: null, complete: shown.text !== null && shown.complete };
    }
  }
}

/** One entry of MultiEdit's `edits`, as text: what is replaced and with what. Null when it is not readable. */
function describeEdit(edit: unknown): string | null {
  if (typeof edit !== 'object' || edit === null) return null;
  const { old_string: before, new_string: after } = edit as { old_string?: unknown; new_string?: unknown };
  if (typeof before !== 'string' || typeof after !== 'string') return null;
  return `replace:\n${before}\nwith:\n${after}`;
}
