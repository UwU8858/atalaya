// The live flow of one terminal: the main session, its subagents and its workflows (with the agents of
// each one) as a flat list of nodes. The page draws the tree from `parentId`.

export const NODE_STATES = ['working', 'needs_permission', 'waiting', 'done', 'failed', 'stopped', 'unknown'] as const;
export type NodeState = (typeof NODE_STATES)[number];

export const NODE_KINDS = ['session', 'subagent', 'workflow', 'workflow_agent'] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

export interface FlowNode {
  readonly id: string;
  /** `null` for the root (the main session). */
  readonly parentId: string | null;
  readonly kind: NodeKind;
  /** What it is: the task description, the workflow name or the terminal name. Sanitized. */
  readonly label: string;
  readonly state: NodeState;
  /** ms since the epoch (UTC); `null` when unknown. */
  readonly startedMs: number | null;
  /** Set once the node finished (done, failed or stopped). */
  readonly endedMs: number | null;
  /** The last thing it said, one line, sanitized. */
  readonly lastLine: string | null;
  readonly model: string | null;
}

/** Nodes that mean "still running" for the terminal ("a workflow keeps going after the main turn ended"). */
export function isLive(state: NodeState): boolean {
  return state === 'working' || state === 'needs_permission';
}
