// The `atalaya` command: starts the server, prints the link and opens the browser.
//   atalaya [--port <n>] [--demo] [--folder <dir>]... [--view-only] [--no-open] [--help] [--version]
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { stateDirectory } from '../plugin/hooks/protocol.ts';
import { FolderConfigError } from './actions/folders.ts';
import { packageRoot } from './util/root.ts';
import { DEFAULT_PORT, parsePort } from './server/config.ts';
import { startServer } from './server/listen.ts';

interface CliOptions {
  readonly port: number;
  readonly demo: boolean;
  readonly onlyUnder: string | null;
  readonly folders: readonly string[];
  readonly viewOnly: boolean;
  readonly open: boolean;
  readonly help: boolean;
  readonly version: boolean;
}

const HELP = `Atalaya: a local dashboard for your Claude Code terminals (not an official Anthropic product).

Usage: atalaya [options]

  --port <n>   Port to listen on, on 127.0.0.1 only (default ${String(DEFAULT_PORT)}; 0 picks a free one)
  --demo       Show invented terminals; never touches Claude Code
  --only-under <folder>
               Show only the terminals started under that folder
  --folder <dir>
               A folder where new terminals may be opened (repeat it for more). Without any, opening is off
  --view-only  Only watch: no answering and no opening of terminals
  --no-open    Print the link but do not open the browser
  --version    Print the version
  --help       Print this help
`;

export function parseArgs(argv: readonly string[]): CliOptions | { readonly error: string } {
  let port = DEFAULT_PORT;
  let demo = false;
  let onlyUnder: string | null = null;
  const folders: string[] = [];
  let viewOnly = false;
  let open = true;
  let help = false;
  let version = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (arg === '--demo') demo = true;
    else if (arg === '--no-open') open = false;
    else if (arg === '--view-only') viewOnly = true;
    else if (arg === '--folder' || arg.startsWith('--folder=')) {
      const raw = arg === '--folder' ? argv[++i] : arg.slice('--folder='.length);
      if (raw === undefined || raw === '' || !path.isAbsolute(raw)) return { error: `--folder needs an absolute folder (got "${raw ?? ''}")` };
      folders.push(raw);
    }
    else if (arg === '--help' || arg === '-h') help = true;
    else if (arg === '--version' || arg === '-v') version = true;
    else if (arg === '--only-under' || arg.startsWith('--only-under=')) {
      const raw = arg === '--only-under' ? argv[++i] : arg.slice('--only-under='.length);
      if (raw === undefined || raw === '' || !path.isAbsolute(raw)) return { error: `--only-under needs an absolute folder (got "${raw ?? ''}")` };
      onlyUnder = raw;
    } else if (arg === '--port' || arg.startsWith('--port=')) {
      const raw = arg === '--port' ? argv[++i] : arg.slice('--port='.length);
      const parsed = raw === undefined ? null : parsePort(raw);
      if (parsed === null) return { error: `--port needs a number from 0 to 65535 (got "${raw ?? ''}")` };
      port = parsed;
    } else return { error: `Unknown option: ${arg}` };
  }
  return { port, demo, onlyUnder, folders, viewOnly, open, help, version };
}

function readVersion(): string {
  try {
    const file = path.join(packageRoot(), 'package.json');
    const data = JSON.parse(readFileSync(file, 'utf8')) as { version?: unknown };
    return typeof data.version === 'string' ? data.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/**
 * Opens the link in the default browser. Best effort: when it fails the link is already printed.
 * Note: the link (with its one-time key) is visible in the process list for a moment; use --no-open
 * on a shared machine.
 */
function openBrowser(url: string): void {
  const wsl = process.env.WSL_DISTRO_NAME !== undefined;
  const [command, args]: [string, string[]] =
    process.platform === 'darwin' ? ['open', [url]] : wsl ? ['wslview', [url]] : ['xdg-open', [url]];
  const child = execFile(command, args, { timeout: 5_000 }, () => undefined);
  child.on('error', () => undefined);
  child.unref();
}

export async function main(argv: readonly string[]): Promise<number> {
  const parsed = parseArgs(argv);
  if ('error' in parsed) {
    console.error(`atalaya: ${parsed.error}\n\n${HELP}`);
    return 2;
  }
  if (parsed.help) {
    console.log(HELP);
    return 0;
  }
  const version = readVersion();
  if (parsed.version) {
    console.log(version);
    return 0;
  }
  let server;
  try {
    server = await startServer({
      port: parsed.port,
      demo: parsed.demo,
      version,
      viewOnly: parsed.viewOnly,
      stateDir: stateDirectory(process.env, homedir()),
      folders: parsed.folders,
      ...(parsed.onlyUnder === null ? {} : { onlyUnder: parsed.onlyUnder }),
    });
  } catch (cause) {
    if (cause instanceof FolderConfigError) {
      console.error(`atalaya: ${cause.message}`);
      return 2;
    }
    const code = (cause as { code?: unknown }).code;
    console.error(code === 'EADDRINUSE' ? `atalaya: port ${String(parsed.port)} is already in use. Try --port <another>.` : `atalaya: could not start: ${cause instanceof Error ? cause.message : String(cause)}`);
    return 1;
  }
  console.log(`Atalaya ${version}${parsed.demo ? ' (demo: invented data)' : ''} listening on 127.0.0.1:${String(server.port)}`);
  console.log(`\nOpen this link (it works once, for this run only):\n\n  ${server.url}\n`);
  if (!parsed.demo && !parsed.viewOnly) {
    console.log(`To answer from here, start Claude Code with the plugin:  claude --plugin-dir ${path.join(packageRoot(), 'plugin')}`);
    console.log('Without it Atalaya still shows your terminals, but cannot answer them.\n');
  }
  console.log('Press Ctrl+C to stop.');
  if (parsed.open) openBrowser(server.url);

  await new Promise<void>((resolve) => {
    const stop = (): void => {
      resolve();
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
  await server.close();
  return 0;
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === import.meta.filename) {
  process.exitCode = await main(process.argv.slice(2));
}
