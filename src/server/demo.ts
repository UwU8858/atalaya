// Demo data (`atalaya --demo`): invented terminals that change state over time. It never reads
// ~/.claude and never runs `claude`. Used for screenshots, trying the dashboard and tests.
import type { TerminalView } from '../shared/api.ts';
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
  let timer: NodeJS.Timeout | null = null;
  let turn = 0;

  return {
    demo: true,
    terminals: () => [...views.values()],
    start(onChange) {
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
      }, intervalMs);
      timer.unref();
    },
    stop() {
      if (timer !== null) clearInterval(timer);
      timer = null;
    },
  };
}
