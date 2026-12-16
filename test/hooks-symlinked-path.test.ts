// The hook client must run when it is started through a path with a link in it (on macOS /tmp and /var are links, and
// a plugin folder may be linked anywhere). It used to compare its path with its real path as text, so through a link it
// never started and the terminal was silently never asked about.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { symlinkSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { answer, hookServer, openWaitId, permissionStdin, SID, tempDir, type HookServer } from './helpers/hooks.ts';

let hs: HookServer;
beforeEach(async () => {
  hs = await hookServer();
});
afterEach(async () => {
  await hs.server.close();
});

describe('the hook client through a linked folder', () => {
  it('still asks Atalaya and brings the answer back', async () => {
    const link = path.join(tempDir('hooks-link'), 'hooks');
    symlinkSync(path.resolve(import.meta.dirname, '..', 'plugin', 'hooks'), link);
    const env = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ATALAYA_STATE_DIR: hs.stateDir, CLAUDE_CODE_SESSION_ID: SID, CLAUDE_PID: String(process.pid), CLAUDE_CODE_ENTRYPOINT: 'cli' };
    const child = spawn(process.execPath, ['--no-warnings', path.join(link, 'client.ts'), 'permission'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    const closed = new Promise<number | null>((resolve) => child.on('close', resolve));
    child.stdin.end(permissionStdin('Bash', { command: 'npm run build' }));
    const id = await openWaitId(hs);
    assert.equal((await answer(hs, id, { decision: 'allow' })).status, 200);
    assert.equal(await closed, 0);
    assert.match(stdout, /"behavior":"allow"/);
  });
});
