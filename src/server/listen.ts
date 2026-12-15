// Starts the server on 127.0.0.1. The address is not a parameter: there is no way to listen elsewhere.
import type { FastifyInstance } from 'fastify';
import type { FlowEvent, TerminalEvent } from '../shared/api.ts';
import { buildApp, buildSnapshot, WEB_DIR } from './app.ts';
import { AuthStore } from './auth.ts';
import { BIND_ADDRESS, DEFAULT_PORT, ServerConfig } from './config.ts';
import { Rejections, type Context } from './context.ts';
import { createDemoSource } from './demo.ts';
import type { StateSource } from './source.ts';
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
  const source =
    options.source ??
    (options.demo === true ? createDemoSource() : createLiveSource({ ...options.live, ...(options.onlyUnder === undefined ? {} : { onlyUnder: options.onlyUnder }) }));
  const ctx: Context = {
    config,
    auth: new AuthStore(),
    hub: new EventHub(options.version),
    source,
    rejections: new Rejections(),
    version: options.version,
    now: options.now ?? Date.now,
  };
  ctx.hub.setSnapshot(() => buildSnapshot(ctx));
  const app = await buildApp(ctx, options.webDir ?? WEB_DIR);

  await app.listen({ host: BIND_ADDRESS, port: config.port });
  const address = app.server.address();
  if (address === null || typeof address === 'string') throw new Error('The server did not report a TCP address.');
  config.bindPort(address.port);

  source.start(
    (event: TerminalEvent) => {
      ctx.hub.publish('terminal', event);
    },
    (event: FlowEvent) => {
      ctx.hub.publish('flow', event);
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
      source.stop();
      ctx.hub.closeAll('stopping');
      await app.close();
    },
  };
}
