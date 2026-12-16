// Starts the server on 127.0.0.1. The address is not a parameter: there is no way to listen elsewhere.
import { homedir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { AllowedFolders } from '../actions/folders.ts';
import { TerminalOpener } from '../actions/open.ts';
import { createDemoCompare, type DemoCompare } from '../compare/demo.ts';
import { DEFAULT_BUDGET_PER_RUN } from '../shared/constants.ts';
import { acceptsBudget, EXPECTED_MARKETPLACE, findPlugin, refusedPlugins } from '../compare/plugin.ts';
import { CompareService, pluginActions, type PluginActions } from '../compare/service.ts';
import { channelPaths } from '../../plugin/hooks/protocol.ts';
import { HookChannel } from '../hooks/channel.ts';
import { HookNotices } from '../hooks/notices.ts';
import { WaitService } from '../hooks/service.ts';
import type { FlowEvent, TerminalEvent } from '../shared/api.ts';
import { buildApp, buildSnapshot, WEB_DIR } from './app.ts';
import { AuthStore } from './auth.ts';
import { BIND_ADDRESS, DEFAULT_PORT, ServerConfig } from './config.ts';
import { Rejections, type Context } from './context.ts';
import { createDemoSource } from './demo.ts';
import type { StateSource } from './source.ts';
import { StateHistory } from './history.ts';
import { EventHub } from './sse.ts';
import { createLiveSource, type LiveOptions } from '../watcher/live-source.ts';

export interface StartOptions {
  readonly port?: number;
  readonly demo?: boolean;
  readonly version: string;
  /** Tests: replace the data source. */
  readonly source?: StateSource;
  /** Real mode only: show only the terminals started under this folder. */
  readonly onlyUnder?: string;
  /** Real mode only (tests): where Claude Code keeps its files, and which `claude` to run. */
  readonly live?: Omit<LiveOptions, 'onlyUnder'>;
  readonly webDir?: string;
  readonly now?: () => number;
  /**
   * Where the private channel of the hooks lives. Without it there is no channel (demo mode and most tests):
   * nothing can be answered and no terminal asks Atalaya anything.
   */
  readonly stateDir?: string;
  /** Folders a new terminal may be opened in (absolute paths). Empty: opening is off. */
  readonly folders?: readonly string[];
  /** Watch only: no channel, no answers, no new terminals. */
  readonly viewOnly?: boolean;
  /** Home folder (default: the user's): `$HOME` is never an allowed place. */
  readonly home?: string;
  /** Tests: shorter heartbeat for the waits, and more arguments for the `claude` that opens terminals. */
  readonly heartbeatMs?: number;
  readonly waitLimits?: { readonly maxOpen?: number; readonly maxPerSession?: number };
  readonly openExtraArgs?: readonly string[];
  /** The Compare view. Without any of this: the plugin is looked for in ~/.claude/plugins and its data in ~/.critical-thinking. */
  readonly compare?: {
    /** `--ct-dir`: the folder of the critical-thinking plugin (it must hold scripts/offer.py). */
    readonly ctDir?: string;
    /** Where the plugin keeps offers.jsonl and the results (`CT_JOURNAL_DIR`). */
    readonly dataDir?: string;
    /** `CT_CLAUDE_BIN`, handed to the plugin: the program that stands in for `claude` (tests). */
    readonly claudeBin?: string;
    readonly timeoutMs?: number;
    readonly pollMs?: number;
    /** The most one run may spend, in USD (default 0.25). Only passed when the plugin accepts it. */
    readonly budgetPerRun?: number;
    /** Tests: replace what runs the plugin. */
    readonly actions?: PluginActions | null;
  };
}

export interface RunningServer {
  readonly app: FastifyInstance;
  readonly ctx: Context;
  readonly port: number;
  /** The link to open. The key travels after `#`, so it never goes over the network. */
  readonly url: string;
  close(): Promise<void>;
}

export async function startServer(options: StartOptions): Promise<RunningServer> {
  const config = new ServerConfig(options.port ?? DEFAULT_PORT);
  const now = options.now ?? Date.now;
  let waits: WaitService | null = null;
  const source =
    options.source ??
    (options.demo === true
      ? createDemoSource()
      : createLiveSource({
          ...options.live,
          ...(options.onlyUnder === undefined ? {} : { onlyUnder: options.onlyUnder }),
          planPending: (sid) => waits?.planPending(sid) ?? false,
        }));
  // Writing (answering, opening) is only for the real thing: never in demo mode or when asked to only watch.
  const writable = !source.demo && options.viewOnly !== true;
  const folders = new AllowedFolders(writable ? (options.folders ?? []) : [], options.home ?? homedir());
  const hub = new EventHub(options.version);
  const rejections = new Rejections();
  const service = new WaitService({
    now,
    writable: writable && options.stateDir !== undefined,
    publish: (type, data) => {
      hub.publish(type, data);
    },
    poke: (sid, urgent) => {
      source.poke?.(sid, urgent);
    },
    stateOf: (sid) => source.stateOf?.(sid) ?? null,
    onSuspicious: () => {
      rejections.count('hook');
    },
    ...(options.heartbeatMs === undefined ? {} : { heartbeatMs: options.heartbeatMs }),
    ...(options.waitLimits?.maxOpen === undefined ? {} : { maxOpen: options.waitLimits.maxOpen }),
    ...(options.waitLimits?.maxPerSession === undefined ? {} : { maxPerSession: options.waitLimits.maxPerSession }),
  });
  waits = service;
  const opener = new TerminalOpener({
    folders,
    launcher: source.launcher ?? null,
    writable,
    onOpened: () => {
      source.poke?.(null, true);
    },
    ...(options.openExtraArgs === undefined ? {} : { extraArgs: options.openExtraArgs }),
  });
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
        `atalaya: found a "critical-thinking" plugin from the marketplace "${refused.join('", "')}", not from "${EXPECTED_MARKETPLACE}" (UwU8858/critical-thinking-claude). It is not run. Install the right one or start Atalaya with --ct-dir <folder>.`,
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
  // The hook guard's notes ("this terminal's Node is too old"): only where the hooks channel exists.
  const notices =
    writable && options.stateDir !== undefined
      ? new HookNotices({
          runDir: channelPaths(options.stateDir).runDir,
          publish: (list) => {
            hub.publish('notices', list);
          },
        })
      : null;
  const history = new StateHistory(now);
  history.seed(source.terminals(), source.history?.() ?? {});
  const ctx: Context = {
    config,
    history,
    auth: new AuthStore(),
    hub,
    source,
    rejections,
    waits: service,
    folders,
    opener,
    compare,
    ...(notices === null ? {} : { notices }),
    compareDataDir,
    version: options.version,
    now,
  };
  ctx.hub.setSnapshot(() => buildSnapshot(ctx));
  const app = await buildApp(ctx, options.webDir ?? WEB_DIR);

  // The private channel of the hooks comes up first: if another Atalaya owns the folder, nothing else starts.
  const channel =
    writable && options.stateDir !== undefined
      ? new HookChannel({
          stateDir: options.stateDir,
          service,
          onRejected: () => {
            rejections.count('hook');
          },
        })
      : null;
  try {
    await channel?.start();
    await app.listen({ host: BIND_ADDRESS, port: config.port });
  } catch (cause) {
    // Nothing started, so nothing may be left behind: not the channel, not the demo's folder.
    demoCompare?.close();
    service.close();
    await channel?.close();
    await app.close();
    throw cause;
  }
  const address = app.server.address();
  if (address === null || typeof address === 'string') throw new Error('The server did not report a TCP address.');
  config.bindPort(address.port);

  compare.start();
  notices?.start();
  source.start(
    (event: TerminalEvent) => {
      history.apply(event);
      ctx.hub.publish('terminal', event);
      if (event.removed === true) service.onTerminalState(event.id, 'removed');
      else if (event.changes.state !== undefined) service.onTerminalState(event.id, event.changes.state);
    },
    (event: FlowEvent) => {
      ctx.hub.publish('flow', event);
    },
    (type, data) => {
      ctx.hub.publish(type, data);
    },
  );

  // The health of the watching changes rarely and is not an event of any terminal: look every 2 s.
  let lastHealth = source.health();
  const healthTimer = setInterval(() => {
    const now = source.health();
    if (now === lastHealth) return;
    lastHealth = now;
    ctx.hub.publish('health', { health: now });
  }, 2_000);
  healthTimer.unref();

  return {
    app,
    ctx,
    port: address.port,
    url: `${config.origin}/#k=${ctx.auth.startKey}`,
    async close() {
      clearInterval(healthTimer);
      compare.stop();
      notices?.stop();
      demoCompare?.close();
      service.close();
      await channel?.close();
      source.stop();
      ctx.hub.closeAll('stopping');
      await app.close();
    },
  };
}
