// Invented transcripts in the shape Claude Code 2.1.347 writes (recorded once from a throwaway session, then
// reduced and rewritten with made-up ids and words). Nothing here comes from a real conversation.
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const SID = '11111111-1111-4111-8111-111111111111';
export const SID_B = '22222222-2222-4222-8222-222222222222';
export const T0 = Date.parse('2026-01-01T10:00:00.000Z');

export function iso(ms: number): string {
  return new Date(ms).toISOString();
}

export function line(row: object): string {
  return `${JSON.stringify(row)}\n`;
}

const common = (ms: number): object => ({ timestamp: iso(ms), sessionId: SID, cwd: '/work/demo', isSidechain: false });

export function userPrompt(ms: number, text: string): string {
  return line({ type: 'user', ...common(ms), message: { role: 'user', content: text } });
}

export function assistantText(ms: number, text: string, endTurn = false): string {
  return line({ type: 'assistant', ...common(ms), message: { role: 'assistant', model: 'claude-haiku-5-5', stop_reason: endTurn ? 'end_turn' : null, content: [{ type: 'text', text }] } });
}

export function assistantToolUse(ms: number, id: string, name: string, input: object): string {
  return line({ type: 'assistant', ...common(ms), message: { role: 'assistant', model: 'claude-haiku-5-5', stop_reason: 'tool_use', content: [{ type: 'tool_use', id, name, input }] } });
}

export function agentLaunch(ms: number, toolUseId: string, description: string): string {
  return assistantToolUse(ms, toolUseId, 'Agent', { description, prompt: 'do the thing', model: 'haiku' });
}

/** The tool result of a background Agent launch: `toolUseResult.status` is "async_launched". */
export function agentLaunched(ms: number, toolUseId: string, agentId: string): string {
  return line({
    type: 'user',
    ...common(ms),
    toolUseResult: { isAsync: true, status: 'async_launched', agentId, description: 'x', resolvedModel: 'claude-haiku-5-5' },
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: [{ type: 'text', text: 'Async agent launched successfully.' }] }] },
  });
}

/** A foreground Agent: the result comes back at once. */
export function agentSyncResult(ms: number, toolUseId: string, agentId: string, isError = false): string {
  return line({
    type: 'user',
    ...common(ms),
    toolUseResult: { status: isError ? 'failed' : 'completed', agentId },
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, is_error: isError, content: [{ type: 'text', text: 'ok' }] }] },
  });
}

export function toolResult(ms: number, toolUseId: string): string {
  return line({ type: 'user', ...common(ms), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: 'ok' }] } });
}

export function taskNotification(ms: number, taskId: string, toolUseId: string, status: string, summary = 'finished'): string {
  const text = `<task-notification>\n<task-id>${taskId}</task-id>\n<tool-use-id>${toolUseId}</tool-use-id>\n<output-file>/work/out</output-file>\n<status>${status}</status>\n<summary>${summary}</summary>\n</task-notification>`;
  return line({ type: 'user', ...common(ms), origin: { kind: 'task-notification' }, message: { role: 'user', content: text } });
}

export function workflowLaunch(ms: number, toolUseId: string): string {
  return assistantToolUse(ms, toolUseId, 'Workflow', { script: 'export const meta = {}' });
}

export function workflowLaunched(ms: number, toolUseId: string, runId: string, taskId: string, workflowName: string): string {
  return line({
    type: 'user',
    ...common(ms),
    toolUseResult: { status: 'async_launched', taskId, taskType: 'local_workflow', workflowName, runId },
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: [{ type: 'text', text: 'Workflow launched in background.' }] }] },
  });
}

export function taskStop(ms: number, toolUseId: string, taskId: string): string {
  return assistantToolUse(ms, toolUseId, 'TaskStop', { task_id: taskId });
}

export function turnEnd(ms: number): string {
  return line({ type: 'system', ...common(ms), subtype: 'turn_duration' });
}

/** A long row like the ones Claude Code writes for the system prompt: it must never be parsed. */
export function hugeBlob(kb: number): string {
  return line({ type: 'api-request-blob', sessionId: SID, hash: 'abc', message: { role: 'system', content: [{ type: 'text', text: 'x'.repeat(kb * 1024) }] } });
}

export function agentMeta(description: string, extra: object = {}): string {
  return JSON.stringify({ agentType: 'general-purpose', description, toolUseId: 'toolu_none', model: 'haiku', ...extra });
}

export function journal(...rows: object[]): string {
  return rows.map((row) => line(row)).join('');
}

export function runSummary(runId: string, status: string, agents: { agentId: string; label: string; state: string; startedAt: number; durationMs: number }[], startTime: number): string {
  return JSON.stringify({
    runId,
    status,
    workflowName: 'demo-flow',
    startTime,
    durationMs: 3000,
    timestamp: iso(startTime + 3000),
    workflowProgress: [{ type: 'workflow_phase', index: 1, title: 'Say' }, ...agents.map((a) => ({ type: 'workflow_agent', phaseTitle: 'Say', resultPreview: 'ok', ...a }))],
  });
}

// ---- a fake Claude Code folder ----------------------------------------------------------------------------

export interface FakeClaude {
  readonly claudeDir: string;
  readonly projectDir: string;
  readonly sessionDir: string;
  write(relative: string, content: string): void;
  append(relative: string, content: string): void;
}

/** `<root>/.claude/projects/-work-demo/` with the helpers to write files in it. */
export function fakeClaude(root: string, sid = SID): FakeClaude {
  const claudeDir = path.join(root, '.claude');
  const projectDir = path.join(claudeDir, 'projects', '-work-demo');
  mkdirSync(projectDir, { recursive: true });
  const write = (relative: string, content: string): void => {
    const file = path.join(projectDir, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  };
  const append = (relative: string, content: string): void => {
    const file = path.join(projectDir, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    appendFileSync(file, content);
  };
  return { claudeDir, projectDir, sessionDir: path.join(projectDir, sid), write, append };
}
