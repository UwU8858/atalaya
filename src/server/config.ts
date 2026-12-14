// Server settings. The server listens on 127.0.0.1 and nowhere else: there is no option for it.

/** The only address Atalaya binds to. Written literally on purpose; never "localhost", 0.0.0.0 or ::. */
export const BIND_ADDRESS = '127.0.0.1';

export const DEFAULT_PORT = 4377;

export class ServerConfig {
  #port: number;

  constructor(port: number) {
    this.#port = port;
  }

  get port(): number {
    return this.#port;
  }

  /** Set once the server is listening (a requested port of 0 means "pick a free one"). */
  bindPort(port: number): void {
    this.#port = port;
  }

  /** The one origin the page is served from. A browser sends exactly this in `Origin`. */
  get origin(): string {
    return `http://localhost:${String(this.#port)}`;
  }

  /** The only `Host` header values accepted. Anything else is a DNS-rebinding attempt: 421. */
  get allowedHosts(): ReadonlySet<string> {
    return new Set([`localhost:${String(this.#port)}`, `127.0.0.1:${String(this.#port)}`]);
  }
}

export function parsePort(text: string): number | null {
  if (!/^\d{1,5}$/.test(text)) return null;
  const port = Number(text);
  return port >= 0 && port <= 65535 ? port : null;
}
