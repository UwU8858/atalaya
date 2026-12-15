// Demo data (`atalaya --demo`): invented terminals that change state over time. It never reads
// ~/.claude and never runs `claude`. Used for screenshots, trying the dashboard and tests.
import type { FlowEvent, SourceHealth, TerminalEvent, TerminalView } from '../shared/api.ts';
import type { FlowNode, NodeState } from '../shared/flow.ts';
import type { TerminalState } from '../shared/state.ts';
import type { StateSource } from './source.ts';

interface Script {
  readonly view: Omit<TerminalView, 'sinceMs'>;
  /** The states this terminal walks through, in a loop. */
  readonly cycle: readonly { readonly state: TerminalState; readonly lastLine: string | null }[];
}

const SCRIPTS: readonly Script[] = [
  {
    view: { id: 'demo-0001', name: 'docs-site', project: 'demo-docs', branch: 'main', state: 'working', lastLine: 'Reading the changelog' },
    cycle: [
      { state: 'working', lastLine: 'Reading the changelog' },
      { state: 'needs_permission', lastLine: 'Wants to run: npm run build' },
      { state: 'working', lastLine: 'Building the site' },
      { state: 'ready', lastLine: 'Done: 12 pages updated' },
    ],
  },
  {
    view: { id: 'demo-0002', name: 'api-refactor', project: 'demo-api', branch: 'refactor/routes', state: 'asking', lastLine: 'Which database should the tests use?' },
    cycle: [
      { state: 'asking', lastLine: 'Which database should the tests use?' },
      { state: 'working', lastLine: 'Splitting the routes file' },
      { state: 'plan_pending', lastLine: 'Plan ready: move 6 handlers' },
      { state: 'working', lastLine: 'Moving handlers' },
    ],
  },
  {
    view: { id: 'demo-0003', name: 'release-notes', project: 'demo-app', branch: 'main', state: 'ready', lastLine: 'Release notes drafted' },
    cycle: [{ state: 'ready', lastLine: 'Release notes drafted' }],
  },
  {
    view: { id: 'demo-0004', name: 'ui-polish', project: 'demo-app', branch: 'feature/dark-mode', state: 'waits_in_terminal', lastLine: 'A dialog is open in its terminal' },
    cycle: [
      { state: 'waits_in_terminal', lastLine: 'A dialog is open in its terminal' },
      { state: 'working', lastLine: 'Adjusting colors' },
    ],
  },
  {
    view: { id: 'demo-0005', name: 'migration-check', project: 'demo-api', branch: 'chore/migrations', state: 'failed', lastLine: 'The test run failed' },
    cycle: [
      { state: 'failed', lastLine: 'The test run failed' },
      { state: 'stopped', lastLine: null },
    ],
  },
];

const ROOT = 'session';

function node(id: string, parentId: string | null, kind: FlowNode['kind'], label: string, state: NodeState, startedMs: number, endedMs: number | null, lastLine: string | null = null): FlowNode {
  return { id, parentId, kind, label, state, startedMs, endedMs, lastLine, model: kind === 'session' || kind === 'workflow' ? null : 'haiku' };
}

/** The invented flow of a demo terminal at one step of its cycle (the page draws it as a tree). */
function demoFlow(id: string, step: number, now: number): FlowNode[] {
  const t = (secondsAgo: number): number => now - secondsAgo * 1000;
  if (id === 'demo-0001') {
    const states: readonly (readonly [NodeState, NodeState, NodeState])[] = [
      ['done', 'working', 'working'],
      ['done', 'needs_permission', 'working'],
      ['done', 'done', 'working'],
      ['done', 'done', 'done'],
    ];
    const [a, b, c] = states[step % states.length] ?? states[0] ?? ['working', 'working', 'working'];
    const all = step % states.length === 3;
    return [
      node(ROOT, null, 'session', 'docs-site', all ? 'done' : 'working', t(300), null),
      node('wf-demo', ROOT, 'workflow', 'Check every link', all ? 'done' : 'working', t(120), all ? t(2) : null),
      node('ag-1', 'wf-demo', 'workflow_agent', 'Check /guide', a, t(110), a === 'done' ? t(60) : null, 'All 14 links work'),
      node('ag-2', 'wf-demo', 'workflow_agent', 'Check /api', b, t(110), b === 'done' ? t(20) : null, b === 'needs_permission' ? 'Wants to run: npm run build' : 'Reading the changelog'),
      node('ag-3', 'wf-demo', 'workflow_agent', 'Check /blog', c, t(100), c === 'done' ? t(2) : null, 'Opening pages'),
    ];
  }
  if (id === 'demo-0002') {
    const done = step % 2 === 1;
    return [
      node(ROOT, null, 'session', 'api-refactor', done ? 'working' : 'waiting', t(500), null),
      node('sub-1', ROOT, 'subagent', 'Map the route handlers', 'done', t(480), t(400), '6 handlers found'),
      node('sub-2', ROOT, 'subagent', 'Find unused routes', done ? 'done' : 'working', t(470), done ? t(30) : null, 'Comparing with the tests'),
    ];
  }
  return [];
}

export interface DemoOptions {
  readonly now?: () => number;
  /** How often a terminal moves to the next state. */
  readonly intervalMs?: number;
}

export function createDemoSource(options: DemoOptions = {}): StateSource {
  const now = options.now ?? Date.now;
  const intervalMs = options.intervalMs ?? 4_000;
  const startedAt = now();
  const views = new Map<string, TerminalView>(
    SCRIPTS.map((script, index) => [script.view.id, { ...script.view, sinceMs: startedAt - (index + 1) * 90_000 }]),
  );
  const steps = new Map<string, number>(SCRIPTS.map((script) => [script.view.id, 0]));
  const flowIds = SCRIPTS.map((script) => script.view.id).filter((id) => demoFlow(id, 0, 0).length > 0);
  const flowsNow = (): Record<string, readonly FlowNode[]> => Object.fromEntries(flowIds.map((id) => [id, demoFlow(id, steps.get(id) ?? 0, now())]));
  let timer: NodeJS.Timeout | null = null;
  let turn = 0;

  return {
    demo: true,
    health: (): SourceHealth => 'demo',
    terminals: () => [...views.values()],
    flows: flowsNow,
    start(onChange: (event: TerminalEvent) => void, onFlow: (event: FlowEvent) => void) {
      if (timer !== null) return;
      timer = setInterval(() => {
        // One terminal moves per tick, in turn, so the dashboard changes gently.
        const script = SCRIPTS[turn % SCRIPTS.length];
        turn++;
        if (script === undefined || script.cycle.length < 2) return;
        const next = ((steps.get(script.view.id) ?? 0) + 1) % script.cycle.length;
        steps.set(script.view.id, next);
        const step = script.cycle[next];
        if (step === undefined) return;
        const changes = { state: step.state, lastLine: step.lastLine, sinceMs: now() };
        const current = views.get(script.view.id);
        if (current === undefined) return;
        views.set(script.view.id, { ...current, ...changes });
        onChange({ id: script.view.id, changes });
        if (flowIds.includes(script.view.id)) onFlow({ id: script.view.id, nodes: demoFlow(script.view.id, next, now()) });
      }, intervalMs);
      timer.unref();
    },
    stop() {
      if (timer !== null) clearInterval(timer);
      timer = null;
    },
  };
}
