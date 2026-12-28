// Demo data (`atalaya --demo`): invented terminals that change state over time. It never reads
// ~/.claude and never runs `claude`. Used for screenshots, trying the dashboard and tests.
// The waits it shows are invented too and can never be answered: the server does not write in demo mode.
import type { EventType, FlowEvent, HistorySegment, SourceHealth, TerminalEvent, TerminalView } from '../shared/api.ts';
import type { FlowNode, NodeState } from '../shared/flow.ts';
import type { TerminalState } from '../shared/state.ts';
import { ACCEPTS, type WaitClosedEvent, type WaitView } from '../shared/waits.ts';
import type { StateSource } from './source.ts';

interface Step {
  readonly state: TerminalState;
  readonly lastLine: string | null;
}

interface Script {
  readonly view: Omit<TerminalView, 'sinceMs'>;
  /** The states this terminal walks through, in a loop. A step may repeat the state with another line. */
  readonly cycle: readonly Step[];
  /** Invented earlier stretches of the day: [minutes ago, state], oldest first. */
  readonly past: readonly (readonly [number, TerminalState])[];
}

const SCRIPTS: readonly Script[] = [
  {
    view: { id: 'demo-0001', name: 'docs-site', project: 'demo-docs', branch: 'main', state: 'needs_permission', lastLine: 'Wants to run: npm run build' },
    cycle: [
      { state: 'needs_permission', lastLine: 'Wants to run: npm run build' },
      { state: 'needs_permission', lastLine: 'Wants to run: npm run build (still waiting)' },
      { state: 'working', lastLine: 'Building the site' },
      { state: 'ready', lastLine: 'Done: 12 pages updated' },
    ],
    past: [
      [250, 'working'],
      [190, 'ready'],
      [120, 'working'],
    ],
  },
  {
    view: { id: 'demo-0002', name: 'api-refactor', project: 'demo-api', branch: 'refactor/routes', state: 'asking', lastLine: 'Which database should the tests use?' },
    cycle: [
      { state: 'asking', lastLine: 'Which database should the tests use?' },
      { state: 'asking', lastLine: 'Which database should the tests use? (still asking)' },
      { state: 'working', lastLine: 'Splitting the routes file' },
      { state: 'plan_pending', lastLine: 'Plan ready: move 6 handlers' },
      { state: 'working', lastLine: 'Moving handlers' },
    ],
    past: [
      [205, 'working'],
      [150, 'plan_pending'],
      [140, 'working'],
    ],
  },
  {
    view: { id: 'demo-0003', name: 'release-notes', project: 'demo-app', branch: 'main', state: 'ready', lastLine: 'Release notes drafted' },
    cycle: [{ state: 'ready', lastLine: 'Release notes drafted' }],
    past: [
      [280, 'working'],
      [235, 'asking'],
      [228, 'working'],
    ],
  },
  {
    view: { id: 'demo-0004', name: 'ui-polish', project: 'demo-app', branch: 'feature/dark-mode', state: 'working', lastLine: 'Checking contrast in dark mode' },
    cycle: [
      { state: 'working', lastLine: 'Checking contrast in dark mode' },
      { state: 'working', lastLine: 'Taking light and dark captures' },
      { state: 'waits_in_terminal', lastLine: 'A dialog is open in its terminal' },
    ],
    past: [
      [175, 'working'],
      [95, 'needs_permission'],
      [88, 'working'],
    ],
  },
  {
    view: { id: 'demo-0005', name: 'migration-check', project: 'demo-api', branch: 'chore/migrations', state: 'failed', lastLine: 'The test run failed' },
    cycle: [
      { state: 'failed', lastLine: 'The test run failed' },
      { state: 'stopped', lastLine: null },
    ],
    past: [[300, 'working']],
  },
];

const ROOT = 'session';

function node(id: string, parentId: string | null, kind: FlowNode['kind'], label: string, state: NodeState, startedMs: number, endedMs: number | null, lastLine: string | null = null): FlowNode {
  return { id, parentId, kind, label, state, startedMs, endedMs, lastLine, model: kind === 'session' || kind === 'workflow' ? null : 'haiku' };
}

/** The invented flow of a demo terminal at one step of its cycle (the page draws it as a tree). */
function demoFlow(id: string, step: number, startedAt: number, now: number): FlowNode[] {
  const t = (secondsAgo: number): number => now - secondsAgo * 1000;
  const s = (secondsAfterStart: number): number => startedAt + secondsAfterStart * 1000;
  if (id === 'demo-0001') {
    const phase = step % 4;
    const asks = phase < 2;
    const all = phase === 3;
    return [
      node(ROOT, null, 'session', 'docs-site', all ? 'done' : asks ? 'needs_permission' : 'working', s(-1800), null, asks ? 'Wants to run: npm run build' : null),
      node('sub-links', ROOT, 'subagent', 'List the pages that changed', 'done', s(-1700), s(-1590), '12 pages changed since the last release'),
      node('wf-demo', ROOT, 'workflow', 'Check every link', all ? 'done' : 'working', s(-1500), all ? t(2) : null),
      node('ag-1', 'wf-demo', 'workflow_agent', 'Check /guide', 'done', s(-1490), s(-1420), 'All 14 links work'),
      node('ag-2', 'wf-demo', 'workflow_agent', 'Check /api', asks ? 'needs_permission' : 'done', s(-1490), asks ? null : t(20), asks ? 'Wants to run: npm run build' : 'All 31 links work'),
      node('ag-3', 'wf-demo', 'workflow_agent', 'Check /blog', all ? 'done' : 'working', s(-1480), all ? t(2) : null, 'Opening pages'),
    ];
  }
  if (id === 'demo-0002') {
    const asking = step % 5 < 2;
    return [
      node(ROOT, null, 'session', 'api-refactor', asking ? 'waiting' : 'working', s(-2400), null),
      node('sub-1', ROOT, 'subagent', 'Map the route handlers', 'done', s(-2350), s(-2250), '6 handlers found'),
      node('sub-2', ROOT, 'subagent', 'Find unused routes', asking ? 'working' : 'done', s(-2300), asking ? null : t(30), 'Comparing with the tests'),
    ];
  }
  if (id === 'demo-0004') {
    const inTerminal = step % 3 === 2;
    return [
      node(ROOT, null, 'session', 'ui-polish', inTerminal ? 'waiting' : 'working', s(-840), null),
      node('sub-tokens', ROOT, 'subagent', 'Map the color tokens', 'done', s(-780), s(-678), 'Found 3 places that hard-code colors'),
      node('sub-uses', ROOT, 'subagent', 'Find every hard-coded color', 'done', s(-660), s(-588), '27 colors in 9 files'),
      node('wf-review', ROOT, 'workflow', 'review-dark-mode', 'working', s(-600), null),
      node('wa-contrast', 'wf-review', 'workflow_agent', 'Contrast check', 'working', s(-598), null, '41 of 48 color pairs pass; the muted text is too faint'),
      node('wa-charts', 'wa-contrast', 'workflow_agent', 'Chart colors', 'working', s(-240), null, 'Trying a lighter blue for the lines'),
      node('wa-shots', 'wf-review', 'workflow_agent', 'Screenshots', 'working', s(-597), null, 'Taking light and dark captures of 6 screens'),
      node('wa-style', 'wf-review', 'workflow_agent', 'Code style', 'done', s(-596), s(-548), 'No problems found'),
      node('wa-tests', 'wf-review', 'workflow_agent', 'Visual tests', 'failed', s(-595), s(-420), '2 snapshots differ: the header and the empty list'),
    ];
  }
  return [];
}

/** Invented waits, one per terminal that is asking something. Their ids are fixed (16 hex digits). */
function demoWait(id: string, state: TerminalState, sinceMs: number): WaitView | null {
  const until = sinceMs + 2 * 3600_000;
  if (id === 'demo-0001' && state === 'needs_permission') {
    return {
      id: 'de00000000000001',
      terminalId: id,
      kind: 'permission',
      tool: 'Bash',
      title: 'Wants to run a command',
      summary: 'npm run build -- --base /docs/',
      detail: 'npm run build -- --base /docs/',
      questions: null,
      accepts: ACCEPTS.permission,
      partial: false,
      masked: false,
      sinceMs,
      untilMs: until,
    };
  }
  if (id === 'demo-0002' && state === 'asking') {
    return {
      id: 'de00000000000002',
      terminalId: id,
      kind: 'question',
      tool: 'AskUserQuestion',
      title: 'Asks you something',
      summary: 'Which database should the tests use?',
      detail: null,
      questions: [
        {
          question: 'Which database should the tests use?',
          header: 'Tests',
          options: [
            { label: 'SQLite in memory', description: 'Fast, nothing to install' },
            { label: 'Postgres in a container', description: 'Same engine as production' },
          ],
          multiSelect: false,
          moreOptions: 0,
        },
      ],
      accepts: ACCEPTS.question,
      partial: false,
      masked: false,
      sinceMs,
      untilMs: until,
    };
  }
  if (id === 'demo-0002' && state === 'plan_pending') {
    return {
      id: 'de00000000000003',
      terminalId: id,
      kind: 'plan',
      tool: 'ExitPlanMode',
      title: 'Proposes a plan',
      summary: 'Move the 6 route handlers into their own files',
      detail: 'Move the 6 route handlers into their own files\n\n1. One file per resource under routes/\n2. Keep the old paths working\n3. Run the tests after each move',
      questions: null,
      accepts: ACCEPTS.plan,
      partial: false,
      masked: false,
      sinceMs,
      untilMs: until,
    };
  }
  return null;
}

interface DemoOptions {
  readonly now?: () => number;
  /** How often a terminal moves to the next step. */
  readonly intervalMs?: number;
}

export function createDemoSource(options: DemoOptions = {}): StateSource {
  const now = options.now ?? Date.now;
  const intervalMs = options.intervalMs ?? 6_000;
  const startedAt = now();
  const views = new Map<string, TerminalView>(
    SCRIPTS.map((script, index) => [script.view.id, { ...script.view, sinceMs: startedAt - (index + 1) * 90_000 }]),
  );
  const steps = new Map<string, number>(SCRIPTS.map((script) => [script.view.id, 0]));
  const flowIds = SCRIPTS.map((script) => script.view.id).filter((id) => demoFlow(id, 0, 0, 0).length > 0);
  const flowsNow = (): Record<string, readonly FlowNode[]> => Object.fromEntries(flowIds.map((id) => [id, demoFlow(id, steps.get(id) ?? 0, startedAt, now())]));
  const waitsNow = (): WaitView[] => [...views.values()].map((v) => demoWait(v.id, v.state, v.sinceMs)).filter((w) => w !== null);
  let timer: NodeJS.Timeout | null = null;
  let turn = 0;

  return {
    demo: true,
    health: (): SourceHealth => 'demo',
    terminals: () => [...views.values()],
    flows: flowsNow,
    waits: waitsNow,
    // One invented terminal has a Node that is too old: its card shows the note the hook guard would have asked for.
    notices: () => [{ id: 'demo-0003', reason: 'node', node: '22.14.0' }],
    history: () =>
      Object.fromEntries(SCRIPTS.map((script) => [script.view.id, script.past.map(([minutes, state]): HistorySegment => ({ state, fromMs: startedAt - minutes * 60_000 }))])),
    start(
      onChange: (event: TerminalEvent) => void,
      onFlow: (event: FlowEvent) => void,
      onWait?: (type: Extract<EventType, 'wait' | 'wait_closed'>, data: WaitView | WaitClosedEvent) => void,
    ) {
      if (timer !== null) return;
      timer = setInterval(() => {
        // One terminal moves per tick, in turn, so the dashboard changes gently.
        const script = SCRIPTS[turn % SCRIPTS.length];
        turn++;
        if (script === undefined || script.cycle.length < 2) return;
        const next = ((steps.get(script.view.id) ?? 0) + 1) % script.cycle.length;
        steps.set(script.view.id, next);
        const step = script.cycle[next];
        const current = views.get(script.view.id);
        if (step === undefined || current === undefined) return;
        const moved = step.state !== current.state;
        const changes = moved ? { state: step.state, lastLine: step.lastLine, sinceMs: now() } : { lastLine: step.lastLine };
        const before = demoWait(current.id, current.state, current.sinceMs);
        const updated = { ...current, ...changes };
        views.set(script.view.id, updated);
        onChange({ id: script.view.id, changes });
        if (moved) {
          const after = demoWait(updated.id, updated.state, updated.sinceMs);
          if (before !== null && before.id !== after?.id) onWait?.('wait_closed', { id: before.id, terminalId: before.terminalId, outcome: 'terminal' });
          if (after !== null && after.id !== before?.id) onWait?.('wait', after);
        }
        if (flowIds.includes(script.view.id)) onFlow({ id: script.view.id, nodes: demoFlow(script.view.id, next, startedAt, now()) });
      }, intervalMs);
      timer.unref();
    },
    stop() {
      if (timer !== null) clearInterval(timer);
      timer = null;
    },
  };
}

/** Invented folders for the "Open a terminal" form in demo mode (nothing is ever opened). */
export const DEMO_FOLDERS: readonly { readonly id: string; readonly name: string; readonly path: string }[] = Object.freeze([
  { id: 'de0000000000f001', name: 'demo-projects', path: '/projects/demo-projects' },
  { id: 'de0000000000f002', name: 'demo-sandbox', path: '/projects/demo-sandbox' },
]);
