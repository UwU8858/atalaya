// Finding the critical-thinking plugin: its scripts are what runs a comparison, so Atalaya only needs the folder that
// holds `scripts/offer.py`. It comes from `--ct-dir`, or from the plugins Claude Code installed.
import { readFileSync, realpathSync, statSync, readdirSync } from 'node:fs';
import path from 'node:path';

const PLUGIN_NAME = 'critical-thinking';

/** The folder if it looks like the plugin (it has scripts/offer.py), as a real path; otherwise null. */
export function checkPluginDir(dir: string): string | null {
  try {
    const real = realpathSync(dir);
    return statSync(path.join(real, 'scripts', 'offer.py')).isFile() ? real : null;
  } catch {
    return null;
  }
}

function installedPaths(home: string): string[] {
  const found: string[] = [];
  try {
    const data = JSON.parse(readFileSync(path.join(home, '.claude', 'plugins', 'installed_plugins.json'), 'utf8')) as { plugins?: unknown };
    if (typeof data.plugins === 'object' && data.plugins !== null) {
      for (const [key, entries] of Object.entries(data.plugins)) {
        if (key.split('@')[0] !== PLUGIN_NAME || !Array.isArray(entries)) continue;
        for (const entry of entries as unknown[]) {
          const install = (entry as { installPath?: unknown } | null)?.installPath;
          if (typeof install === 'string' && path.isAbsolute(install)) found.push(install);
        }
      }
    }
  } catch {
    // no list, or not readable: the cache folder below may still have it
  }
  // The cache layout: plugins/cache/<marketplace>/<plugin>/<version>
  try {
    const cache = path.join(home, '.claude', 'plugins', 'cache');
    for (const market of readdirSync(cache)) {
      let versions: string[] = [];
      try {
        versions = readdirSync(path.join(cache, market, PLUGIN_NAME));
      } catch {
        continue;
      }
      for (const version of versions.sort().reverse()) found.push(path.join(cache, market, PLUGIN_NAME, version));
    }
  } catch {
    // no cache folder
  }
  return found;
}

/** The plugin's folder: `explicit` (from --ct-dir) if it is valid, else the installed one, else null. */
export function findPlugin(home: string, explicit: string | null | undefined): string | null {
  if (explicit !== null && explicit !== undefined) return checkPluginDir(explicit);
  for (const candidate of installedPaths(home)) {
    const ok = checkPluginDir(candidate);
    if (ok !== null) return ok;
  }
  return null;
}
