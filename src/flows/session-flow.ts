// The flow of ONE terminal, in memory: what its main transcript, its subagents and its workflows have said so
// far, and the tree of nodes that follows from it. It does no file access (the tracker feeds it), so every
// rule here is testable with invented rows.
//
// How a node's state is decided (first match wins):
//  1. A final word from Claude Code: a task notification, the run summary of a workflow, a journal result.
//  2. `finished` in a subagent's meta file.
//  3. No news for STALE_MS: `unknown` (the session may have died; it is not shown as running forever).
//  4. A tool waiting for an answer while the terminal itself waits for a permission: `needs_permission`.
//  5. Otherwise `working`.
import type { FlowNode, NodeState } from '../shared/flow.ts';
import { isLive } from '../shared/flow.ts';
import type { TerminalState } from '../shared/state.ts';
import { WAITING_FOR_YOU } from '../shared/state.ts';
import { finalState, type AgentMeta, type JournalEvent, type RowEvent, type RunSummary } from './parse.ts';

/** No sign of life for this long and a node is "unknown" instead of "working". */
export const STALE_MS = 10 * 60_000;
export const MAX_NODES = 300;
const MAX_PENDING_NOTES = 200;

interface AgentRecord {
  id: string;
  runId: string | null;
  toolUseId: string | null;
  label: string | null;
  model: string | null;
  phase: string | null;
  startedMs: number | null;
  endedMs: number | null;
  final: NodeState | null;
  lastLine: string | null;
  lastActivityMs: number | null;
  /** Tools this agent started and has not got an answer for. */
  pending: Set<string>;
}

interface RunRecord {
  id: string;
  taskId: string | null;
  name: string | null;
  startedMs: number | null;
  endedMs: number | null;
  final: NodeState | null;
  lastActivityMs: number | null;
}

interface Launch {
  readonly kind: 'agent' | 'workflow';
  readonly label: string | null;
  readonly model: string | null;
  readonly ts: number | null;
}

interface Note {
  readonly state: NodeState;
  readonly ts: number | null;
}

export interface FlowContext {
  readonly now: number;
  readonly terminalName: string;
  readonly terminalState: TerminalState;
}

export class SessionFlow {
  readonly #agents = new Map<string, AgentRecord>();
  readonly #runs = new Map<string, RunRecord>();
  readonly #launches = new Map<string, Launch>();
  /** Final words that arrived before the launch they belong to (the transcript is read from its tail). */
  readonly #earlyNotes = new Map<string, Note>();
  /** TaskStop calls waiting for their answer: tool use id -> the task it stops. */
  readonly #stops = new Map<string, string>();
  readonly #mainPending = new Map<string, { readonly name: string; readonly question: string | null }>();
  #mainLine: string | null = null;
  #mainLineMs: number | null = null;

  #agent(id: string): AgentRecord {
    let a = this.#agents.get(id);
    if (a === undefined) {
      a = { id, runId: null, toolUseId: null, label: null, model: null, phase: null, startedMs: null, endedMs: null, final: null, lastLine: null, lastActivityMs: null, pending: new Set() };
      this.#agents.set(id, a);
      const early = this.#earlyNotes.get(id);
      if (early !== undefined) this.#finishAgent(a, early.state, early.ts);
    }
    return a;
  }

  #run(id: string): RunRecord {
    let r = this.#runs.get(id);
    if (r === undefined) {
      r = { id, taskId: null, name: null, startedMs: null, endedMs: null, final: null, lastActivityMs: null };
      this.#runs.set(id, r);
    }
    return r;
  }

  #finishAgent(a: AgentRecord, state: NodeState, ts: number | null): void {
    a.final = state;
    a.endedMs = a.endedMs ?? ts;
    a.pending.clear();
  }

  #touch(a: AgentRecord | RunRecord, ts: number | null): void {
    if (ts !== null && ts > (a.lastActivityMs ?? 0)) a.lastActivityMs = ts;
  }

  /** Is there anything at all to draw? */
  get empty(): boolean {
    return this.#agents.size === 0 && this.#runs.size === 0;
  }

  // ---- feeding ---------------------------------------------------------------------------------------------

  applyMain(events: readonly RowEvent[]): void {
    for (const event of events) {
      switch (event.type) {
        case 'launch':
          this.#launches.set(event.toolUseId, { kind: event.kind, label: event.label, model: event.model, ts: event.ts });
          if (this.#launches.size > 2_000) this.#launches.delete(this.#launches.keys().next().value as string);
          break;
        case 'tool_use':
          this.#mainPending.set(event.id, { name: event.name, question: event.question });
          break;
        case 'text':
          this.#mainLine = event.text;
          this.#mainLineMs = event.ts;
          break;
        case 'stop_request':
          this.#stops.set(event.toolUseId, event.taskId);
          break;
        case 'tool_result':
          this.#mainPending.delete(event.toolUseId);
          this.#launchResult(event);
          this.#stopResult(event);
          break;
        case 'notification':
          this.#notification(event);
          break;
        case 'turn_end':
          break;
      }
    }
  }

  #launchResult(event: Extract<RowEvent, { type: 'tool_result' }>): void {
    const launch = this.#launches.get(event.toolUseId);
    const r = event.result;
    if (r === null) {
      // A launch that failed on the spot (bad arguments, denied): there is no agent to follow.
      return;
    }
    if (r.taskType === 'local_workflow' || r.runId !== null) {
      if (r.runId === null) return;
      const run = this.#run(r.runId);
      run.taskId = r.taskId ?? run.taskId;
      run.name = r.workflowName ?? launch?.label ?? run.name;
      run.startedMs = run.startedMs ?? launch?.ts ?? event.ts;
      const early = r.taskId === null ? undefined : this.#earlyNotes.get(r.taskId);
      if (early !== undefined && run.final === null) {
        run.final = early.state;
        run.endedMs = early.ts;
      }
      return;
    }
    if (r.agentId === null || launch?.kind === 'workflow') return;
    const agent = this.#agent(r.agentId);
    agent.toolUseId = event.toolUseId;
    agent.label = agent.label ?? launch?.label ?? null;
    agent.model = agent.model ?? launch?.model ?? null;
    agent.startedMs = agent.startedMs ?? launch?.ts ?? event.ts;
    // A launch that answers at once (not "async_launched") is a foreground subagent that already ended.
    if (r.status !== null && r.status !== 'async_launched') {
      this.#finishAgent(agent, finalState(r.status) ?? (event.isError ? 'failed' : 'done'), event.ts);
    }
  }

  /** `TaskStop` on a subagent or workflow: Claude Code sends no notification for a task that was stopped. */
  #stopResult(event: Extract<RowEvent, { type: 'tool_result' }>): void {
    const taskId = this.#stops.get(event.toolUseId);
    if (taskId === undefined) return;
    this.#stops.delete(event.toolUseId);
    if (event.isError) return;
    this.#notification({ type: 'notification', taskId, toolUseId: event.toolUseId, status: 'stopped', summary: null, ts: event.ts });
  }

  #notification(event: Extract<RowEvent, { type: 'notification' }>): void {
    const state = finalState(event.status);
    if (state === null) return;
    const agent = this.#agents.get(event.taskId);
    if (agent !== undefined) {
      this.#finishAgent(agent, state, event.ts);
      return;
    }
    for (const run of this.#runs.values()) {
      if (run.taskId === event.taskId) {
        run.final = state;
        run.endedMs = run.endedMs ?? event.ts;
        return;
      }
    }
    this.#earlyNotes.set(event.taskId, { state, ts: event.ts });
    if (this.#earlyNotes.size > MAX_PENDING_NOTES) this.#earlyNotes.delete(this.#earlyNotes.keys().next().value as string);
  }

  /** A subagent's meta file (`runId` is set for the agents of a workflow). */
  applyAgentMeta(agentId: string, runId: string | null, meta: AgentMeta, times: { readonly birthMs: number | null; readonly mtimeMs: number | null }): void {
    const agent = this.#agent(agentId);
    agent.runId = runId ?? agent.runId;
    agent.label = meta.description ?? agent.label;
    agent.model = meta.model ?? agent.model;
    agent.phase = meta.phase ?? agent.phase;
    agent.toolUseId = meta.toolUseId ?? agent.toolUseId;
    agent.startedMs = agent.startedMs ?? times.birthMs;
    this.#touch(agent, times.mtimeMs);
    if (meta.finished && agent.final === null) this.#finishAgent(agent, 'done', times.mtimeMs);
  }

  /** New lines of a subagent's own transcript. */
  applyAgentRows(agentId: string, runId: string | null, events: readonly RowEvent[], mtimeMs: number | null): void {
    const agent = this.#agent(agentId);
    agent.runId = runId ?? agent.runId;
    this.#touch(agent, mtimeMs);
    for (const event of events) {
      if (event.type === 'text') {
        agent.lastLine = event.text;
        this.#touch(agent, event.ts);
      } else if (event.type === 'tool_use') agent.pending.add(event.id);
      else if (event.type === 'tool_result') agent.pending.delete(event.toolUseId);
    }
  }

  applyJournal(runId: string, events: readonly JournalEvent[], now: number): void {
    const run = this.#run(runId);
    this.#touch(run, now);
    for (const event of events) {
      if (event.type === 'started') {
        const agent = this.#agent(event.agentId);
        agent.runId = runId;
        agent.label = event.label ?? agent.label;
        agent.phase = event.phase ?? agent.phase;
        agent.startedMs = agent.startedMs ?? now;
        run.startedMs = run.startedMs ?? now;
      } else if (event.type === 'result') {
        const agent = this.#agent(event.agentId);
        agent.runId = runId;
        agent.lastLine = event.text ?? agent.lastLine;
        if (agent.final === null) this.#finishAgent(agent, 'done', now);
      } else if (event.type === 'failed' && event.agentId !== null) {
        const agent = this.#agent(event.agentId);
        agent.runId = runId;
        agent.lastLine = event.text ?? agent.lastLine;
        if (agent.final === null) this.#finishAgent(agent, 'failed', now);
      }
    }
  }

  /** The summary Claude Code writes when a workflow run ends: exact states and times. */
  applyRunSummary(summary: RunSummary): void {
    const run = this.#run(summary.runId);
    run.name = summary.name ?? run.name;
    run.startedMs = summary.startedMs ?? run.startedMs;
    if (summary.state !== null) {
      run.final = summary.state;
      run.endedMs = summary.endedMs ?? run.endedMs;
    }
    for (const entry of summary.agents) {
      const agent = this.#agent(entry.agentId);
      agent.runId = summary.runId;
      agent.label = entry.label ?? agent.label;
      agent.phase = entry.phase ?? agent.phase;
      agent.lastLine = entry.lastLine ?? agent.lastLine;
      agent.startedMs = entry.startedMs ?? agent.startedMs;
      if (entry.state !== null) {
        agent.final = entry.state;
        agent.endedMs = entry.startedMs !== null && entry.durationMs !== null ? entry.startedMs + entry.durationMs : (agent.endedMs ?? summary.endedMs);
        agent.pending.clear();
      }
    }
  }

  // ---- reading ---------------------------------------------------------------------------------------------

  /** One line for the terminal list: what it asks, what it waits on, or the last thing it said. */
  terminalLine(state: TerminalState, now: number): string | null {
    if (state === 'asking') {
      for (const pending of this.#mainPending.values()) if (pending.question !== null) return pending.question;
    }
    if (state === 'needs_permission' || state === 'plan_pending') {
      const waiting = this.#waitingAgent(now);
      if (waiting !== undefined) return `A subagent waits for permission: ${waiting.label ?? waiting.id}`;
      const last = [...this.#mainPending.values()].pop();
      if (last !== undefined) return `Waiting for permission to use ${last.name}`;
    }
    return this.#mainLine;
  }

  #waitingAgent(now: number): AgentRecord | undefined {
    for (const agent of this.#agents.values()) {
      if (agent.final === null && agent.pending.size > 0 && !this.#stale(agent, now)) return agent;
    }
    return undefined;
  }

  #stale(record: AgentRecord | RunRecord, now: number): boolean {
    const last = record.lastActivityMs ?? record.startedMs;
    return last !== null && now - last > STALE_MS;
  }

  #agentState(agent: AgentRecord, context: FlowContext): NodeState {
    if (agent.final !== null) return agent.final;
    // The run it belongs to has ended and says nothing about this agent: it ended with it.
    const run = agent.runId === null ? undefined : this.#runs.get(agent.runId);
    if (run?.final !== null && run?.final !== undefined) return run.final === 'done' ? 'done' : 'stopped';
    if (this.#stale(agent, context.now)) return 'unknown';
    if (agent.pending.size > 0 && context.terminalState === 'needs_permission') return 'needs_permission';
    return 'working';
  }

  #runState(run: RunRecord, context: FlowContext): NodeState {
    if (run.final !== null) return run.final;
    // A run lives as long as one of its agents does.
    const last = Math.max(run.lastActivityMs ?? 0, ...[...this.#agents.values()].filter((a) => a.runId === run.id).map((a) => a.lastActivityMs ?? 0));
    if (last > 0 && context.now - last > STALE_MS) return 'unknown';
    return 'working';
  }

  /** Does anything of this session still run? (The main turn may have ended while a workflow goes on.) */
  hasLiveWork(context: FlowContext): boolean {
    return this.nodes(context).some((n) => n.kind !== 'session' && isLive(n.state));
  }

  /** The tree as a flat list; empty when there is nothing besides the main session. */
  nodes(context: FlowContext): FlowNode[] {
    if (this.empty) return [];
    const rootId = 'session';
    const root: FlowNode = {
      id: rootId,
      parentId: null,
      kind: 'session',
      label: context.terminalName,
      state: rootState(context.terminalState),
      startedMs: null,
      endedMs: null,
      lastLine: this.#mainLine,
      model: null,
    };
    const children: FlowNode[] = [];
    for (const run of this.#runs.values()) {
      const state = this.#runState(run, context);
      children.push({
        id: run.id,
        parentId: rootId,
        kind: 'workflow',
        label: run.name ?? 'workflow',
        state,
        startedMs: run.startedMs,
        endedMs: isLive(state) ? null : run.endedMs,
        lastLine: null,
        model: null,
      });
    }
    for (const agent of this.#agents.values()) {
      const state = this.#agentState(agent, context);
      const inRun = agent.runId !== null && this.#runs.has(agent.runId);
      children.push({
        id: agent.id,
        parentId: inRun && agent.runId !== null ? agent.runId : rootId,
        kind: agent.runId === null ? 'subagent' : 'workflow_agent',
        label: agent.label ?? 'agent',
        state,
        startedMs: agent.startedMs,
        endedMs: isLive(state) ? null : agent.endedMs,
        lastLine: agent.lastLine,
        model: agent.model,
      });
    }
    children.sort((a, b) => (a.startedMs ?? Infinity) - (b.startedMs ?? Infinity) || a.id.localeCompare(b.id));
    return [root, ...children.slice(-MAX_NODES)];
  }

  /** ms of the last text of the main session (for tests and "last seen"). */
  get mainLineMs(): number | null {
    return this.#mainLineMs;
  }
}

function rootState(state: TerminalState): NodeState {
  if (state === 'working') return 'working';
  if (state === 'needs_permission') return 'needs_permission';
  if (WAITING_FOR_YOU.has(state)) return 'waiting';
  if (state === 'ready') return 'done';
  if (state === 'stopped') return 'stopped';
  if (state === 'failed') return 'failed';
  return 'unknown';
}
