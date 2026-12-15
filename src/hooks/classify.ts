// What each PermissionRequest is, in plain words. Never throws: what it does not know is a generic permission.
// Every text that reaches the screen is sanitized (control characters, invisible characters and secrets
// removed) and cut: none of it is stored.
import { questionsOf, type PermissionInput } from '../../plugin/hooks/protocol.ts';
import { sanitize } from '../util/sanitize.ts';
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
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function line(value: unknown, max = SUMMARY_MAX): string {
  return sanitize(value, max, true) ?? '';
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
    };
  }
  switch (input.toolName) {
    case 'Bash':
      return { kind: 'permission', tool, title: 'Wants to run a command', summary: line(entry.command), detail: sanitize(entry.command, DETAIL_MAX), questions: null };
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit': {
      const file = text(entry.file_path) ?? text(entry.notebook_path) ?? '';
      const body = input.toolName === 'Write' ? text(entry.content) : (text(entry.new_string) ?? text(entry.new_source));
      return {
        kind: 'permission',
        tool,
        title: input.toolName === 'Write' ? 'Wants to create or overwrite a file' : 'Wants to change a file',
        summary: line(file),
        detail: sanitize(`${file}${body === null ? '' : `\n\n${body}`}`, DETAIL_MAX),
        questions: null,
      };
    }
    case 'WebFetch':
      return { kind: 'permission', tool, title: 'Wants to open a web page', summary: line(entry.url), detail: null, questions: null };
    case 'WebSearch':
      return { kind: 'permission', tool, title: 'Wants to search the web', summary: line(entry.query), detail: null, questions: null };
    default: {
      const title = input.toolName.startsWith('mcp__')
        ? `Wants to use a connector (${line(input.toolName.split('__')[1] ?? 'unknown', 40)})`
        : input.toolName === 'Agent' || input.toolName === 'Task'
          ? 'Wants to start a subagent'
          : `Wants to use ${tool}`;
      const json = JSON.stringify(entry, null, 2);
      return { kind: 'permission', tool, title, summary: line(json.replace(/\s+/g, ' ')), detail: sanitize(json, DETAIL_MAX), questions: null };
    }
  }
}
