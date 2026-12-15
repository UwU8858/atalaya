// Tolerant readers of what Claude Code writes about subagents and workflows. None of these formats is
// documented, so every function takes only what it understands and ignores the rest; none throws.
//
// What is read (all of it under `<projects>/<folder>/`):
//  - `<sid>.jsonl`                                  the main transcript (launches, results, notifications)
//  - `<sid>/subagents/agent-<id>.jsonl|.meta.json`  one subagent (meta: description, model, `finished`)
//  - `<sid>/subagents/workflows/<run>/agent-<id>.*` one agent of a workflow, plus `journal.jsonl`
//  - `<sid>/workflows/<run>.json`                   summary of a finished workflow run
import { sanitize } from '../util/sanitize.ts';
import type { NodeState } from '../shared/flow.ts';

export const MAX_LABEL = 120;
export const MAX_LINE = 200;
/** Rows bigger than this are never parsed whole (a tool result can weigh megabytes). */
const MAX_PARSE_BYTES = 256 * 1024;
/** The row `type` is always near the start; looking only there avoids scanning huge lines. */
const HEAD = /"type":"(assistant|user|system)"/;
const HEAD_BYTES = 2_000;

export type Obj = Record<string, unknown>;

export function asObject(value: unknown): Obj | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Obj) : null;
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** Ids that name a file or folder are checked before they are ever put into a path. */
export const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export function safeId(value: unknown): string | null {
  return typeof value === 'string' && SAFE_ID.test(value) ? value : null;
}

/** Maps a status word (task notification, run summary) to a node state; null when it is not a final one. */
export function finalState(status: string | null): NodeState | null {
  switch (status?.toLowerCase()) {
    case 'completed':
    case 'complete':
    case 'done':
    case 'success':
    case 'succeeded':
      return 'done';
    case 'failed':
    case 'error':
    case 'errored':
      return 'failed';
    case 'killed':
    case 'stopped':
    case 'cancelled':
    case 'canceled':
    case 'aborted':
      return 'stopped';
    default:
      return null;
  }
}

// ---- transcript rows -------------------------------------------------------------------------------------

export type RowEvent =
  | { readonly type: 'launch'; readonly toolUseId: string; readonly kind: 'agent' | 'workflow'; readonly label: string | null; readonly model: string | null; readonly ts: number | null }
  | {
      readonly type: 'tool_result';
      readonly toolUseId: string;
      readonly ts: number | null;
      readonly isError: boolean;
      /** From the row's `toolUseResult`, when it describes a launched agent or workflow. */
      readonly result: { readonly status: string | null; readonly agentId: string | null; readonly runId: string | null; readonly taskId: string | null; readonly workflowName: string | null; readonly taskType: string | null } | null;
    }
  | { readonly type: 'stop_request'; readonly toolUseId: string; readonly taskId: string; readonly ts: number | null }
  | { readonly type: 'notification'; readonly taskId: string; readonly toolUseId: string | null; readonly status: string | null; readonly summary: string | null; readonly ts: number | null }
  | { readonly type: 'text'; readonly text: string; readonly ts: number | null }
  | { readonly type: 'tool_use'; readonly id: string; readonly name: string; readonly question: string | null; readonly ts: number | null }
  | { readonly type: 'turn_end'; readonly ts: number | null };

export interface ParseOptions {
  /** A subagent transcript: only what it says and the tools it waits on (no launches, no results parsing). */
  readonly lite?: boolean;
}

function timestamp(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function tag(text: string, name: string): string | null {
  const m = new RegExp(`<${name}>([^<]*)</${name}>`).exec(text);
  const value = m?.[1]?.trim();
  return value === undefined || value === '' ? null : value;
}

function taskNotification(text: string, ts: number | null): RowEvent | null {
  const taskId = safeId(tag(text, 'task-id'));
  if (taskId === null) return null;
  return {
    type: 'notification',
    taskId,
    toolUseId: tag(text, 'tool-use-id'),
    status: tag(text, 'status'),
    summary: sanitize(tag(text, 'summary'), MAX_LINE, true),
    ts,
  };
}

function firstQuestion(input: Obj | null): string | null {
  const questions = input?.questions;
  if (!Array.isArray(questions)) return null;
  const texts = questions.map((q) => str(asObject(q)?.question)).filter((t): t is string => t !== null);
  return texts.length === 0 ? null : sanitize(texts.join(' / '), MAX_LINE, true);
}

function launchResult(value: unknown): Extract<RowEvent, { type: 'tool_result' }>['result'] {
  const r = asObject(value);
  if (r === null) return null;
  const agentId = safeId(r.agentId);
  const runId = safeId(r.runId);
  const taskId = safeId(r.taskId);
  if (agentId === null && runId === null && taskId === null) return null;
  return { status: str(r.status), agentId, runId, taskId, workflowName: sanitize(r.workflowName, MAX_LABEL, true), taskType: str(r.taskType) };
}

/** The events of one transcript line (usually zero or one; an assistant row can hold several tool uses). */
export function parseTranscriptLine(line: string, options: ParseOptions = {}): RowEvent[] {
  const head = HEAD.exec(line.length > HEAD_BYTES ? line.slice(0, HEAD_BYTES) : line);
  if (head === null) return [];
  const kind = head[1];
  const ts = (() => {
    const m = /"timestamp":"([^"]{10,40})"/.exec(line.length > 6_000 ? line.slice(0, 6_000) : line);
    return m?.[1] === undefined ? null : timestamp(m[1]);
  })();
  if (kind === 'user' && (options.lite === true || line.length > MAX_PARSE_BYTES)) {
    // Only the id of the tool result is needed (to know a tool is no longer waiting).
    const ids = [...line.matchAll(/"tool_use_id":"([A-Za-z0-9_-]{1,80})"/g)].map((m) => m[1]);
    return ids.filter((id): id is string => id !== undefined).map((toolUseId) => ({ type: 'tool_result', toolUseId, ts, isError: false, result: null }));
  }
  if (line.length > MAX_PARSE_BYTES) return [];
  let row: Obj | null;
  try {
    row = asObject(JSON.parse(line));
  } catch {
    return [];
  }
  if (row === null) return [];
  const rowTs = timestamp(row.timestamp) ?? ts;
  const message = asObject(row.message);
  if (row.type === 'system') return row.subtype === 'turn_duration' ? [{ type: 'turn_end', ts: rowTs }] : [];
  if (row.type === 'assistant' && message !== null) return assistantEvents(message, rowTs, options);
  if (row.type === 'user' && message !== null) return userEvents(row, message, rowTs);
  return [];
}

function assistantEvents(message: Obj, ts: number | null, options: ParseOptions): RowEvent[] {
  if (message.model === '<synthetic>') return [];
  const events: RowEvent[] = [];
  const content = Array.isArray(message.content) ? (message.content as unknown[]) : [];
  for (const raw of content) {
    const block = asObject(raw);
    if (block === null) continue;
    if (block.type === 'text') {
      const text = sanitize(block.text, MAX_LINE, true);
      if (text !== null) events.push({ type: 'text', text, ts });
    } else if (block.type === 'tool_use') {
      const id = str(block.id);
      const name = str(block.name);
      if (id === null || name === null) continue;
      const input = asObject(block.input);
      events.push({ type: 'tool_use', id, name: name.slice(0, 80), question: name === 'AskUserQuestion' ? firstQuestion(input) : null, ts });
      const stopped = name === 'TaskStop' ? safeId(input?.task_id) : null;
      if (options.lite !== true && stopped !== null) events.push({ type: 'stop_request', toolUseId: id, taskId: stopped, ts });
      if (options.lite !== true && (name === 'Agent' || name === 'Task')) {
        events.push({ type: 'launch', toolUseId: id, kind: 'agent', label: sanitize(input?.description, MAX_LABEL, true), model: sanitize(input?.model, 60, true), ts });
      } else if (options.lite !== true && name === 'Workflow') {
        events.push({ type: 'launch', toolUseId: id, kind: 'workflow', label: sanitize(input?.name ?? input?.workflow, MAX_LABEL, true), model: null, ts });
      }
    }
  }
  if (message.stop_reason === 'end_turn') events.push({ type: 'turn_end', ts });
  return events;
}

function userEvents(row: Obj, message: Obj, ts: number | null): RowEvent[] {
  const content = message.content;
  if (typeof content === 'string') {
    return content.trimStart().startsWith('<task-notification>') ? [taskNotification(content, ts)].filter((e): e is RowEvent => e !== null) : [];
  }
  if (!Array.isArray(content)) return [];
  const events: RowEvent[] = [];
  const result = launchResult(row.toolUseResult);
  for (const raw of content as unknown[]) {
    const block = asObject(raw);
    if (block?.type !== 'tool_result') continue;
    const toolUseId = str(block.tool_use_id);
    if (toolUseId === null) continue;
    events.push({ type: 'tool_result', toolUseId, ts, isError: block.is_error === true, result });
  }
  return events;
}

// ---- subagent meta files ---------------------------------------------------------------------------------

export interface AgentMeta {
  readonly description: string | null;
  readonly agentType: string | null;
  readonly model: string | null;
  readonly toolUseId: string | null;
  readonly phase: string | null;
  /** Claude Code sets this when a background subagent has finished. */
  readonly finished: boolean;
}

export function parseAgentMeta(text: string): AgentMeta | null {
  let data: Obj | null;
  try {
    data = asObject(JSON.parse(text));
  } catch {
    return null;
  }
  if (data === null) return null;
  return {
    description: sanitize(data.description, MAX_LABEL, true),
    agentType: sanitize(data.agentType, 60, true),
    model: sanitize(data.model, 60, true),
    toolUseId: str(data.toolUseId),
    phase: sanitize(data.workflowPhase, 80, true),
    finished: data.finished === true,
  };
}

// ---- workflow journal and run summary --------------------------------------------------------------------

export type JournalEvent =
  | { readonly type: 'launched' }
  | { readonly type: 'started'; readonly agentId: string; readonly label: string | null; readonly phase: string | null }
  | { readonly type: 'result'; readonly agentId: string; readonly text: string | null }
  | { readonly type: 'failed'; readonly agentId: string | null; readonly text: string | null };

export function parseJournalLine(line: string): JournalEvent | null {
  if (line.length > MAX_PARSE_BYTES) return null;
  let row: Obj | null;
  try {
    row = asObject(JSON.parse(line));
  } catch {
    return null;
  }
  const type = str(row?.type);
  if (row === null || type === null) return null;
  const agentId = safeId(row.agentId);
  if (type === 'launched') return { type };
  if (type === 'started' && agentId !== null) return { type, agentId, label: sanitize(row.label, MAX_LABEL, true), phase: sanitize(row.phase, 80, true) };
  if (type === 'result' && agentId !== null) return { type, agentId, text: sanitize(typeof row.result === 'string' ? row.result : null, MAX_LINE, true) };
  // Anything that says error, failed or aborted is a failure of that agent (the exact word is not documented).
  if (/error|fail|abort/i.test(type)) return { type: 'failed', agentId, text: sanitize(row.error ?? row.message, MAX_LINE, true) };
  return null;
}

export interface RunSummary {
  readonly runId: string;
  readonly name: string | null;
  readonly state: NodeState | null;
  readonly startedMs: number | null;
  readonly endedMs: number | null;
  readonly agents: readonly { readonly agentId: string; readonly label: string | null; readonly state: NodeState | null; readonly startedMs: number | null; readonly durationMs: number | null; readonly phase: string | null; readonly lastLine: string | null }[];
}

function ms(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

export function parseRunSummary(text: string): RunSummary | null {
  let data: Obj | null;
  try {
    data = asObject(JSON.parse(text));
  } catch {
    return null;
  }
  const runId = safeId(data?.runId);
  if (data === null || runId === null) return null;
  const startedMs = ms(data.startTime);
  const durationMs = ms(data.durationMs);
  const agents: RunSummary['agents'][number][] = [];
  const progress = Array.isArray(data.workflowProgress) ? (data.workflowProgress as unknown[]) : [];
  for (const raw of progress) {
    const entry = asObject(raw);
    const agentId = safeId(entry?.agentId);
    if (entry === null || entry.type !== 'workflow_agent' || agentId === null) continue;
    agents.push({
      agentId,
      label: sanitize(entry.label, MAX_LABEL, true),
      state: finalState(str(entry.state)),
      startedMs: ms(entry.startedAt),
      durationMs: ms(entry.durationMs),
      phase: sanitize(entry.phaseTitle, 80, true),
      lastLine: sanitize(entry.resultPreview, MAX_LINE, true),
    });
  }
  return {
    runId,
    name: sanitize(data.workflowName, MAX_LABEL, true),
    state: finalState(str(data.status)),
    startedMs,
    endedMs: startedMs !== null && durationMs !== null ? startedMs + durationMs : ms(typeof data.timestamp === 'string' ? Date.parse(data.timestamp) : null),
    agents,
  };
}
