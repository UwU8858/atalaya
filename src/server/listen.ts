// Starts the server on 127.0.0.1. The address is not a parameter: there is no way to listen elsewhere.
import { homedir } from 'node:os';
import type { FastifyInstance } from 'fastify';
import { AllowedFolders } from '../actions/folders.ts';
import { TerminalOpener } from '../actions/open.ts';
import { channelPaths } from '../../plugin/hooks/protocol.ts';
import type { PluginActions } from '../compare/service.ts';
import { HookChannel } from '../hooks/channel.ts';
import { HookNotices } from '../hooks/notices.ts';
import { WaitService } from '../hooks/service.ts';
import type { FlowEvent, TerminalEvent } from '../shared/api.ts';
import { buildApp, buildSnapshot, WEB_DIR } from './app.ts';
import { AuthStore } from './auth.ts';
import { BIND_ADDRESS, DEFAULT_PORT, ServerConfig } from './config.ts';
import { Rejections, type Context } from './context.ts';
import { createDemoSource } from './demo.ts';
import { setupCompare } from './start-compare.ts';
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

/** The source of the terminals: invented (demo), given (tests) or the live one. `waits` is looked up later, once the wait service exists. */
function chooseSource(options: StartOptions, planPending: (sid: string) => boolean): StateSource {
  if (options.source !== undefined) return options.source;
  if (options.demo === true) return createDemoSource();
  return createLiveSource({ ...options.live, ...(options.onlyUnder === undefined ? {} : { onlyUnder: options.onlyUnder }), planPending });
}

function createWaitService(options: StartOptions, hub: EventHub, source: StateSource, rejections: Rejections, writable: boolean): WaitService {
  return new WaitService({
    now: options.now ?? Date.now,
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
}

/** The private channel of the hooks and the notes the hook guard leaves: only where answering is possible. */
function createHookParts(options: StartOptions, writable: boolean, service: WaitService, hub: EventHub, rejections: Rejections): { channel: HookChannel | null; notices: HookNotices | null } {
  if (!writable || options.stateDir === undefined) return { channel: null, notices: null };
  return {
    channel: new HookChannel({
      stateDir: options.stateDir,
      service,
      onRejected: () => {
        rejections.count('hook');
      },
    }),
    notices: new HookNotices({
      runDir: channelPaths(options.stateDir).runDir,
      publish: (list) => {
        hub.publish('notices', list);
      },
    }),
  };
}

/** Sends what the source reports to the page, and the health of the watching (it changes rarely: looked at every 2 s). Returns the timer. */
function startWatching(ctx: Context, service: WaitService): NodeJS.Timeout {
  const { source, hub, history } = ctx;
  source.start(
    (event: TerminalEvent) => {
      history.apply(event);
      hub.publish('terminal', event);
      if (event.removed === true) service.onTerminalState(event.id, 'removed');
      else if (event.changes.state !== undefined) service.onTerminalState(event.id, event.changes.state);
    },
    (event: FlowEvent) => {
      hub.publish('flow', event);
    },
    (type, data) => {
      hub.publish(type, data);
    },
  );
  let lastHealth = source.health();
  const timer = setInterval(() => {
    const current = source.health();
    if (current === lastHealth) return;
    lastHealth = current;
    hub.publish('health', { health: current });
  }, 2_000);
  timer.unref();
  return timer;
}

export async function startServer(options: StartOptions): Promise<RunningServer> {
  const config = new ServerConfig(options.port ?? DEFAULT_PORT);
  const now = options.now ?? Date.now;
  let waits: WaitService | null = null;
  const source = chooseSource(options, (sid) => waits?.planPending(sid) ?? false);
  // Writing (answering, opening) is only for the real thing: never in demo mode or when asked to only watch.
  const writable = !source.demo && options.viewOnly !== true;
  const hub = new EventHub(options.version);
  const rejections = new Rejections();
  const service = createWaitService(options, hub, source, rejections, writable);
  waits = service;
  const folders = new AllowedFolders(writable ? (options.folders ?? []) : [], options.home ?? homedir());
  const opener = new TerminalOpener({
    folders,
    launcher: source.launcher ?? null,
    writable,
    onOpened: () => {
      source.poke?.(null, true);
    },
    ...(options.openExtraArgs === undefined ? {} : { extraArgs: options.openExtraArgs }),
  });
  const { compare, compareDataDir, demoCompare } = setupCompare(options, source, hub);
  const { channel, notices } = createHookParts(options, writable, service, hub, rejections);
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
  const healthTimer = startWatching(ctx, service);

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
