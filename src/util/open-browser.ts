// Opens the Atalaya link in the default browser WITHOUT putting the one-time start key on a command line: any user of
// the machine can read the arguments of every process. Instead a small page is written to a private file (folder 700,
// file 600) that redirects to the link, and the browser is asked to open THAT file (Jupyter does the same).
// Best effort: when something fails the link is already printed.
import { execFile } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export interface LaunchedBrowser {
  /** Removes the file and its folder (also done by itself after a while). Safe to call twice. */
  cleanup: () => void;
}

export interface OpenDeps {
  readonly platform?: NodeJS.Platform;
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Runs the opener with the file as its only argument. */
  readonly run?: (command: string, args: string[]) => void;
  readonly folder?: string;
}

/** How long the launcher file stays on disk if nobody asks for cleanup earlier. */
const LAUNCHER_LIFETIME_MS = 120_000;

/** Only our own link is ever written into the page: http://localhost:<port>/ with an optional #k=<key>. */
const OWN_LINK = /^http:\/\/localhost:\d{1,5}\/(?:#k=[A-Za-z0-9_-]+)?$/;

function defaultRun(command: string, args: string[]): void {
  const child = execFile(command, args, { timeout: 5_000 }, () => undefined);
  child.on('error', () => undefined);
  child.unref();
}

function page(url: string): string {
  return `<!doctype html>
<meta charset="utf-8">
<title>Atalaya</title>
<meta http-equiv="refresh" content="0;url=${url}">
<p>Opening Atalaya. If nothing happens, <a href="${url}">click here</a>.</p>
<script>location.replace(${JSON.stringify(url)})</script>
`;
}

export function openBrowser(url: string, deps: OpenDeps = {}): LaunchedBrowser {
  const nothing: LaunchedBrowser = { cleanup: () => undefined };
  if (!OWN_LINK.test(url)) return nothing;
  const platform = deps.platform ?? process.platform;
  const env = deps.env ?? process.env;
  const run = deps.run ?? defaultRun;
  let folder: string;
  let file: string;
  try {
    folder = mkdtempSync(path.join(deps.folder ?? tmpdir(), 'atalaya-open-'));
    chmodSync(folder, 0o700);
    file = path.join(folder, 'open.html');
    writeFileSync(file, page(url), { mode: 0o600 });
    chmodSync(file, 0o600);
  } catch {
    return nothing;
  }
  let done = false;
  const cleanup = (): void => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    rmSync(folder, { recursive: true, force: true });
  };
  const timer = setTimeout(cleanup, LAUNCHER_LIFETIME_MS);
  timer.unref();
  const command = platform === 'darwin' ? 'open' : env.WSL_DISTRO_NAME !== undefined ? 'wslview' : 'xdg-open';
  try {
    run(command, [file]);
  } catch {
    // The link is printed anyway.
  }
  return { cleanup };
}
