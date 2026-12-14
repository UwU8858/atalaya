// Starts the server on 127.0.0.1. The address is not a parameter: there is no way to listen elsewhere.
import type { FastifyInstance } from 'fastify';
import type { TerminalEvent } from '../shared/api.ts';
import { buildApp, buildSnapshot, WEB_DIR } from './app.ts';
import { AuthStore } from './auth.ts';
import { BIND_ADDRESS, DEFAULT_PORT, ServerConfig } from './config.ts';
import { Rejections, type Context } from './context.ts';
import { createDemoSource } from './demo.ts';
import { createEmptySource, type StateSource } from './source.ts';
import { EventHub } from './sse.ts';

export interface StartOptions {
  readonly port?: number;
  readonly demo?: boolean;
  readonly version: string;
  /** Tests: replace the data source. */
  readonly source?: StateSource;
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
  const source = options.source ?? (options.demo === true ? createDemoSource() : createEmptySource());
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

  source.start((event: TerminalEvent) => {
    ctx.hub.publish('terminal', event);
  });

  return {
    app,
    ctx,
    port: address.port,
    url: `${config.origin}/#k=${ctx.auth.startKey}`,
    async close() {
      source.stop();
      ctx.hub.closeAll('stopping');
      await app.close();
    },
  };
}
