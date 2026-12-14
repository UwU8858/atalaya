// Runs gitleaks over the working tree and the history. gitleaks is optional locally (CI always runs it):
// install a release binary into ~/.local/bin (no sudo) and this script will find it on PATH.
import { spawnSync } from 'node:child_process';

const probe = spawnSync('gitleaks', ['version'], { stdio: 'ignore' });
if (probe.error || probe.status !== 0) {
  console.warn('scan-secrets: gitleaks is not installed, skipping (see README, "Development").');
  process.exit(process.env.CI ? 1 : 0);
}
const dir = spawnSync('gitleaks', ['dir', '--no-banner', '--redact', '.'], { stdio: 'inherit' });
if (dir.status !== 0) process.exit(dir.status ?? 1);
const history = spawnSync('gitleaks', ['git', '--no-banner', '--redact', '.'], { stdio: 'inherit' });
process.exit(history.status ?? 1);
