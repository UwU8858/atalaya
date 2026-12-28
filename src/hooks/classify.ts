// What each PermissionRequest is, in plain words. Never throws: what it does not know is a generic permission.
// Every text that reaches the screen is sanitized (control characters, invisible characters and secrets
// removed) and cut: none of it is stored.
import { NEEDS_INPUT_TOOLS, questionsOf, type PermissionInput } from '../../plugin/hooks/protocol.ts';
import { sanitize, sanitizeChecked, type Sanitized } from '../util/sanitize.ts';
import { OPTIONS_SHOWN, type WaitKind, type WaitQuestion } from '../shared/waits.ts';

const SUMMARY_MAX = 200;
export const DETAIL_MAX = 2_000;
/** A plan is read, not run: much more of it is shown than of a command. Real plans are often several pages. */
export const PLAN_MAX = 30_000;
/** The longest tool name the hook accepts (see readPermissionInput), so a name is never cut here. */
const TOOL_MAX = 200;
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
   * to fit or is missing. Then "Allow" is not offered (only "Deny"): the person answers in the terminal. A plan that
   * was cut cannot be approved here either (asking for changes still works).
   */
  readonly complete: boolean;
  /** Something of what is shown was hidden as a possible secret, or invisible characters were taken out of it. */
  readonly masked: boolean;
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

/** More lines than this: a box with a scroll bar can hide the end, so the request is incomplete (deny only). */
const MAX_LINES = 200;

/** Fields with a value (not undefined, null or false) that the page does not already show, as `field: value` lines. */
function extraFields(entry: Record<string, unknown>, shown: readonly string[]): string[] {
  const lines: string[] = [];
  for (const [key, value] of Object.entries(entry)) {
    if (shown.includes(key) || value === undefined || value === null || value === false) continue;
    lines.push(`${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);
  }
  return lines;
}

interface Detail {
  readonly text: string | null;
  readonly complete: boolean;
  readonly masked: boolean;
}

/**
 * Sanitizes what will be shown for approval, adding the fields the page does not otherwise show. Text with too many
 * lines is not complete. (The page itself keeps "Allow" off until the end of a long request was scrolled into view.)
 */
function detailOf(main: string | null, entry: Record<string, unknown>, shownFields: readonly string[]): Detail {
  const raw = [...(main === null ? [] : [main]), ...extraFields(entry, shownFields)].join('\n\n');
  const shown = sanitizeChecked(raw, DETAIL_MAX);
  const lines = raw.split('\n').length;
  return { text: shown.text, complete: approvable(shown) && lines <= MAX_LINES, masked: shown.altered && !shown.cut };
}

/**
 * A request whose one main field (the command, the address, the search) is text. When it is not text it does not count as
 * shown: it is listed with the other fields, and the request cannot be allowed from the page.
 */
function mainField(entry: Record<string, unknown>, key: string): { readonly shown: Detail; readonly whole: boolean } {
  const main = text(entry[key]);
  const shown = detailOf(main, entry, main === null ? [] : [key]);
  return { shown, whole: main !== null && shown.text !== null && shown.complete };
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
    options: q.options.slice(0, OPTIONS_SHOWN).map((o) => ({ label: sanitize(o.label, LABEL_MAX, true) ?? '', description: sanitize(o.description, 400, true) })),
    multiSelect: q.multiSelect,
    moreOptions: Math.max(0, q.options.length - OPTIONS_SHOWN),
  }));
}

/** `mcp__server__action` -> the server and the action (which may itself contain `__`). */
function connectorParts(toolName: string): { readonly server: string; readonly action: string } {
  const [, server = '', ...rest] = toolName.split('__');
  return { server, action: rest.join('__') };
}

export function classifyRequest(input: PermissionInput): Classification {
  const toolShown = sanitizeChecked(input.toolName, TOOL_MAX, true);
  const tool = toolShown.text ?? 'unknown';
  // The name says WHAT would be allowed (for a connector, which action): it must be shown exactly as it is.
  const toolWhole = !toolShown.altered && toolShown.text === input.toolName;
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
        // Claude Code takes the answers by the text of each question: two with the same text cannot be told apart, so
        // they are answered in the terminal (the page says so from the start, not after the form was filled in).
        complete: new Set(raw.map((q) => q.question)).size === raw.length,
        masked: false,
      };
    }
  }
  if (input.toolName === 'ExitPlanMode') {
    const plan = text(entry.plan) ?? '';
    const shown = sanitizeChecked(plan, PLAN_MAX);
    return {
      kind: 'plan',
      tool,
      title: 'Proposes a plan',
      summary: line(firstLine(plan) || 'Plan without a title'),
      detail: shown.text,
      questions: null,
      // A plan is not run by approving it: every tool it later uses asks on its own. But nobody should approve a plan
      // whose end the page could not show: then only "ask for changes" is offered, and approving happens in the terminal.
      complete: !shown.cut,
      masked: shown.altered && !shown.cut,
    };
  }
  switch (input.toolName) {
    case 'Bash': {
      const { shown, whole } = mainField(entry, 'command');
      return { kind: 'permission', tool, title: 'Wants to run a command', summary: line(entry.command), detail: shown.text, questions: null, complete: whole, masked: shown.masked };
    }
    case 'Edit':
    case 'Write':
    case 'NotebookEdit': {
      // Only what is really drawn counts as shown. A request that carries both `file_path` and `notebook_path` (or both
      // `new_string` and `new_source`) has the second one listed with the other fields, in sight: it may be the one the
      // tool uses.
      const fileKey = text(entry.file_path) === null ? 'notebook_path' : 'file_path';
      const file = text(entry[fileKey]) ?? '';
      const bodyKey = input.toolName === 'Write' ? 'content' : text(entry.new_string) === null ? 'new_source' : 'new_string';
      const body = text(entry[bodyKey]);
      const shown = detailOf(`${file}${body === null ? '' : `\n\n${body}`}`, entry, [...(file === '' ? [] : [fileKey]), ...(body === null ? [] : [bodyKey])]);
      return {
        kind: 'permission',
        tool,
        title: input.toolName === 'Write' ? 'Wants to create or overwrite a file' : 'Wants to change a file',
        summary: line(file),
        detail: shown.text,
        questions: null,
        complete: file !== '' && shown.complete && (body !== null || input.toolName === 'NotebookEdit'),
        masked: shown.masked,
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
        masked: shown.masked,
      };
    }
    case 'WebFetch': {
      const { shown, whole } = mainField(entry, 'url');
      return { kind: 'permission', tool, title: 'Wants to open a web page', summary: line(entry.url), detail: shown.text, questions: null, complete: whole, masked: shown.masked };
    }
    case 'WebSearch': {
      const { shown, whole } = mainField(entry, 'query');
      return { kind: 'permission', tool, title: 'Wants to search the web', summary: line(entry.query), detail: shown.text, questions: null, complete: whole, masked: shown.masked };
    }
    default: {
      const connector = connectorParts(input.toolName);
      const title = input.toolName.startsWith('mcp__')
        ? `Wants to run ${line(connector.action) || 'something'} on the connector ${line(connector.server) || 'unknown'}`
        : input.toolName === 'Agent' || input.toolName === 'Task'
          ? 'Wants to start a subagent'
          : `Wants to use ${tool}`;
      const json = JSON.stringify(entry, null, 2);
      const shown = detailOf(json, {}, []);
      return {
        kind: 'permission',
        tool,
        title,
        summary: line(json.replace(/\s+/g, ' ')),
        detail: shown.text,
        questions: null,
        // A question or a plan that could not be read is not something to "allow": those two tools need an answer, and
        // the hook would drop a bare allow. Only denying is offered, and the terminal has the rest.
        complete: toolWhole && shown.text !== null && shown.complete && !NEEDS_INPUT_TOOLS.has(input.toolName),
        masked: shown.masked || !toolWhole,
      };
    }
  }
}

/** One entry of MultiEdit's `edits`, as text: what is replaced and with what. Null when it is not readable. */
function describeEdit(edit: unknown): string | null {
  if (typeof edit !== 'object' || edit === null) return null;
  const { old_string: before, new_string: after } = edit as { old_string?: unknown; new_string?: unknown };
  if (typeof before !== 'string' || typeof after !== 'string') return null;
  // Whatever else the change carries (replace_all, or a field nobody expected) is listed under it.
  const extra = Array.isArray(edit) ? [] : extraFields(edit as Record<string, unknown>, ['old_string', 'new_string']);
  return [`replace:\n${before}\nwith:\n${after}`, ...extra].join('\n');
}
