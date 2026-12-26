// Sets up the Compare view for startServer: where the plugin and its data are, what runs it and how much a run may spend.
import { homedir } from 'node:os';
import path from 'node:path';
import { createDemoCompare, type DemoCompare } from '../compare/demo.ts';
import { acceptsBudget, EXPECTED_MARKETPLACE, EXPECTED_REPO, findPlugin, refusedPlugins } from '../compare/plugin.ts';
import { CompareService, pluginActions } from '../compare/service.ts';
import { DEFAULT_BUDGET_PER_RUN } from '../shared/constants.ts';
import type { StartOptions } from './listen.ts';
import type { EventHub } from './sse.ts';
import type { StateSource } from './source.ts';

interface CompareSetup {
  readonly compare: CompareService;
  readonly compareDataDir: string;
  /** The demo's private folder, to remove when the server stops (null outside demo mode). */
  readonly demoCompare: DemoCompare | null;
}

export function setupCompare(options: StartOptions, source: StateSource, hub: EventHub): CompareSetup {
  // Compare: invented data in demo mode (a private temporary folder), else the plugin's own folder.
  const home = options.home ?? homedir();
  // In demo mode ONLY invented data is used: a data folder, a plugin or a `claude` given in the options (or the
  // environment) is ignored, so the demo can never read real data or run, and spend on, the real plugin.
  const demoCompare: DemoCompare | null = source.demo ? createDemoCompare() : null;
  const compareDataDir = demoCompare?.dataDir ?? options.compare?.dataDir ?? path.join(home, '.critical-thinking');
  const ctDir = demoCompare === null ? findPlugin(home, options.compare?.ctDir) : null;
  if (demoCompare === null && ctDir === null && options.compare?.actions === undefined) {
    const refused = refusedPlugins(home);
    if (refused.length > 0) {
      console.error(
        `atalaya: found a "critical-thinking" plugin from the marketplace "${refused.join('", "')}", not from "${EXPECTED_MARKETPLACE}" as added from github.com/${EXPECTED_REPO}. It is not run. Install the right one or start Atalaya with --ct-dir <folder>.`,
      );
    }
  }
  const wantedBudget = options.compare?.budgetPerRun ?? DEFAULT_BUDGET_PER_RUN;
  // An older plugin (before 0.3.1) does not take the cap: it runs without it and the page says so.
  const budgetPerRun = ctDir !== null && !acceptsBudget(ctDir) ? null : wantedBudget;
  const actions =
    demoCompare !== null
      ? demoCompare.actions
      : options.compare?.actions !== undefined
        ? options.compare.actions
        : ctDir === null
          ? null
          : pluginActions({
              ctDir,
              dataDir: compareDataDir,
              budgetPerRun,
              ...(options.compare?.claudeBin === undefined ? {} : { claudeBin: options.compare.claudeBin }),
              ...(options.compare?.timeoutMs === undefined ? {} : { timeoutMs: options.compare.timeoutMs }),
            });
  const compare = new CompareService({
    dataDir: compareDataDir,
    actions,
    writable: options.viewOnly !== true,
    publish: (summary) => {
      hub.publish('compare', summary);
    },
    budgetPerRun,
    ...(options.compare?.pollMs === undefined ? {} : { pollMs: options.compare.pollMs }),
  });
  return { compare, compareDataDir, demoCompare };
}
