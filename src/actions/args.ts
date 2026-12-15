// The exact command line Atalaya gives `claude` to open a terminal. Rules:
//  - the name and the task are validated first, and the task is the LAST argument, after `--` and with a fixed prefix, so it
//    is never read as an option;
//  - the folder is not an argument at all: it is the working directory of the child;
//  - the new terminal is born in `default` permission mode. Atalaya never skips permissions or picks another mode.
import { cleanMessage } from '../../plugin/hooks/protocol.ts';

/** Lower case letters, digits and hyphens, up to 40 characters. */
export const NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const TASK_PREFIX = 'Task: ';
export const TASK_MAX_CHARS = 2000;

export class OpenArgumentError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export function validName(name: unknown): string {
  if (typeof name !== 'string' || !NAME_PATTERN.test(name)) {
    throw new OpenArgumentError('bad_name', 'The name can only have lower case letters, digits and hyphens (up to 40).');
  }
  return name;
}

export function validTask(task: unknown): string {
  if (typeof task !== 'string') throw new OpenArgumentError('bad_task', 'Write the task.');
  const clean = cleanMessage(task, TASK_MAX_CHARS + 1);
  if (clean === '') throw new OpenArgumentError('bad_task', 'Write the task.');
  if (Array.from(clean).length > TASK_MAX_CHARS) throw new OpenArgumentError('bad_task', `The task is too long (up to ${String(TASK_MAX_CHARS)} characters).`);
  return clean;
}

export function buildOpenArgs(name: string, task: string): string[] {
  return ['--bg', '-n', validName(name), '--permission-mode', 'default', '--', `${TASK_PREFIX}${validTask(task)}`];
}

/** The id `claude --bg` prints: "backgrounded · eb44a402 · name". */
export function idFromOutput(text: string): string | null {
  const match = /backgrounded\s*·\s*([0-9a-f]{8})\b/.exec(text);
  return match?.[1] ?? null;
}

/** "Workspace not trusted": the folder never got the trust question accepted. Atalaya does not accept it for you. */
export function isNotTrusted(text: string): boolean {
  return /workspace not trusted/i.test(text);
}
