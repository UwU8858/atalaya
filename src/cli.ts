// The `atalaya` command: starts the server, prints the link and opens the browser.
//   atalaya [--port <n>] [--demo] [--folder <dir>]... [--view-only] [--no-open] [--help] [--version]
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { stateDirectory } from '../plugin/hooks/protocol.ts';
import { FolderConfigError } from './actions/folders.ts';
import { openBrowser, type LaunchedBrowser } from './util/open-browser.ts';
import { packageRoot } from './util/root.ts';
import { DEFAULT_PORT, parsePort } from './server/config.ts';
import { DEFAULT_BUDGET_PER_RUN, MAX_BUDGET_PER_RUN } from './shared/constants.ts';
import { findPlugin } from './compare/plugin.ts';
import { Claude, claudeNotice } from './watcher/claude.ts';
import { startServer } from './server/listen.ts';

interface CliOptions {
  readonly port: number;
  readonly demo: boolean;
  readonly onlyUnder: string | null;
  readonly folders: readonly string[];
  readonly viewOnly: boolean;
  readonly ctDir: string | null;
  readonly budgetPerRun: number;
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
  --ct-dir <dir>
               The folder of the critical-thinking plugin, for the Compare view (default: the one installed
               in ~/.claude/plugins). Its data is read from $CT_JOURNAL_DIR or ~/.critical-thinking
  --compare-budget-per-run <usd>
               The most one comparison run may spend, passed to the plugin (default ${String(DEFAULT_BUDGET_PER_RUN)}).
               Needs critical-thinking 0.3.1 or later; with an older plugin runs have no cap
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
  let ctDir: string | null = null;
  let budgetPerRun: number = DEFAULT_BUDGET_PER_RUN;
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
    else if (arg === '--ct-dir' || arg.startsWith('--ct-dir=')) {
      const raw = arg === '--ct-dir' ? argv[++i] : arg.slice('--ct-dir='.length);
      if (raw === undefined || raw === '' || !path.isAbsolute(raw)) return { error: `--ct-dir needs an absolute folder (got "${raw ?? ''}")` };
      ctDir = raw;
    }
    else if (arg === '--compare-budget-per-run' || arg.startsWith('--compare-budget-per-run=')) {
      const raw = arg === '--compare-budget-per-run' ? argv[++i] : arg.slice('--compare-budget-per-run='.length);
      const value = raw !== undefined && /^\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : Number.NaN;
      if (!(value > 0 && value <= MAX_BUDGET_PER_RUN)) return { error: `--compare-budget-per-run needs an amount in dollars above 0 and up to ${String(MAX_BUDGET_PER_RUN)} (got "${raw ?? ''}")` };
      budgetPerRun = value;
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
  // The demo uses invented data only: it never reads a real data folder or runs a real plugin.
  if (demo && ctDir !== null) return { error: '--ct-dir cannot be used with --demo (the demo uses invented data and never runs a real plugin)' };
  return { port, demo, onlyUnder, folders, viewOnly, ctDir, budgetPerRun, open, help, version };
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

function isFolder(folder: string): boolean {
  try {
    return statSync(folder).isDirectory();
  } catch {
    return false;
  }
}

/** The real path of a file (through links), or the path itself when it cannot be resolved. */
function realpathOr(file: string): string {
  try {
    return realpathSync(file);
  } catch {
    return file;
  }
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
  const envDir = process.env.CT_JOURNAL_DIR;
  // In demo mode the environment is ignored on purpose: CT_JOURNAL_DIR and CT_CLAUDE_BIN point at real things.
  const dataDirFromEnv = !parsed.demo && envDir !== undefined && path.isAbsolute(envDir) ? envDir : undefined;
  if (parsed.ctDir !== null && !parsed.demo && findPlugin(homedir(), parsed.ctDir) === null) {
    console.error(`atalaya: --ct-dir ${parsed.ctDir} does not look like the critical-thinking plugin (scripts/offer.py is missing).`);
    return 2;
  }
  // A folder that is not there would show an empty page with no reason given (a typo looks like "nothing is running").
  if (parsed.onlyUnder !== null && !parsed.demo && !isFolder(parsed.onlyUnder)) {
    console.error(`atalaya: --only-under ${parsed.onlyUnder} is not a folder that exists.`);
    return 2;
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
      compare: {
        ...(parsed.ctDir === null ? {} : { ctDir: parsed.ctDir }),
        budgetPerRun: parsed.budgetPerRun,
        ...(dataDirFromEnv === undefined ? {} : { dataDir: dataDirFromEnv }),
        ...(parsed.demo || process.env.CT_CLAUDE_BIN === undefined || process.env.CT_CLAUDE_BIN === '' ? {} : { claudeBin: process.env.CT_CLAUDE_BIN }),
      },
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
  if (!parsed.demo) {
    const warning = await claudeNotice(new Claude({ home: homedir(), cwd: tmpdir() }));
    if (warning !== null) console.warn(`Warning: ${warning}\n`);
  }
  console.log('Press Ctrl+C to stop.');
  // The key never goes on a command line: the browser opens a private file that redirects to the link.
  const launched: LaunchedBrowser = parsed.open ? openBrowser(server.url) : { cleanup: () => undefined };

  await new Promise<void>((resolve) => {
    const stop = (): void => {
      resolve();
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
  launched.cleanup();
  await server.close();
  return 0;
}

if (process.argv[1] !== undefined && realpathOr(path.resolve(process.argv[1])) === realpathOr(import.meta.filename)) {
  process.exitCode = await main(process.argv.slice(2));
}
