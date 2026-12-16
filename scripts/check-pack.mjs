// End to end check of what gets published: `npm pack`, the tarball unpacked the way npm installs it (inside
// node_modules, which is where Node refuses to run TypeScript), then `atalaya --demo` and the hook client against a
// test server, both run from the installed copy. Run by `npm run check:pack` and before every publish.
//
// Dependencies are linked from this checkout instead of downloaded, so the check needs no network.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
// A Unix socket path is limited to about 104 characters on macOS, and its temporary folder is long: use /tmp there.
const work = mkdtempSync(path.join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'atalaya-pack-'));
const problems = [];
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) problems.push(what);
};

try {
  // 1. Build as `prepack` does, then pack. `npm run` works even when the npm configuration says ignore-scripts (it does
  //    on some machines), where `npm pack` would silently skip prepack and ship a package without dist/.
  // `npm publish --dry-run` hands its dry-run setting down to this script: a pack made here must be a real one.
  const realPack = { ...process.env, npm_config_dry_run: 'false' };
  execFileSync('npm', ['run', 'prepack'], { cwd: root, env: realPack, stdio: ['ignore', 'inherit', 'inherit'] });
  const json = execFileSync('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', work], { cwd: root, env: realPack, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  const [packed] = JSON.parse(json);
  const files = packed.files.map((f) => f.path);

  // 2. The list of files: what must be there, and what must not.
  for (const required of ['package.json', 'LICENSE', 'NOTICE', 'SECURITY.md', 'README.md', 'bin/atalaya.js', 'dist/src/cli.js', 'dist/plugin/hooks/protocol.js', 'plugin/hooks/client.js', 'plugin/hooks/protocol.js', 'plugin/hooks/run.sh', 'plugin/hooks/hooks.json', 'plugin/.claude-plugin/plugin.json', 'web/index.html', 'web/app.js', 'web/lib/state.js', 'web/lib/render.js']) {
    check(files.includes(required), `the package has ${required}`);
  }
  const forbidden = files.filter((f) => /^(src|test|scripts|docs|\.github)\//.test(f) || /\.(ts|map|log|key|pem)$/.test(f) && !f.endsWith('.d.ts') || /(^|\/)\.env/.test(f) || /\.test\./.test(f) || f.startsWith('eslint') || f.startsWith('tsconfig'));
  check(forbidden.length === 0, `nothing that should stay home is packed${forbidden.length > 0 ? `: ${forbidden.join(', ')}` : ''}`);

  // 3. Unpack as npm installs it: <project>/node_modules/atalaya-cc, dependencies next to it.
  const project = path.join(work, 'project');
  const installed = path.join(project, 'node_modules', 'atalaya-cc');
  mkdirSync(installed, { recursive: true });
  execFileSync('tar', ['-xzf', path.join(work, packed.filename), '-C', installed, '--strip-components=1']);
  for (const name of readdirSync(path.join(root, 'node_modules'))) {
    if (name === '.bin' || name.startsWith('.') || name === 'atalaya-cc') continue;
    symlinkSync(path.join(root, 'node_modules', name), path.join(project, 'node_modules', name));
  }
  const env = { PATH: process.env.PATH ?? '', HOME: path.join(work, 'home') };
  mkdirSync(env.HOME);

  // 4. `atalaya --demo` from the installed copy: prints a link, the page loads, the key exchange works once.
  const cli = spawn(process.execPath, [path.join(installed, 'bin', 'atalaya.js'), '--demo', '--no-open', '--port', '0'], { cwd: project, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  cli.stderr.on('data', (c) => (err += c));
  const link = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 15_000);
    cli.stdout.on('data', (c) => {
      out += c;
      const m = /(http:\/\/localhost:\d+\/#k=\S+)/.exec(out);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    cli.on('exit', () => resolve(null));
  });
  check(link !== null, `atalaya --demo prints its link${link === null ? ` (stderr: ${err.slice(0, 300)})` : ''}`);
  if (link !== null) {
    const url = new URL(link);
    const origin = url.origin;
    const key = url.hash.slice('#k='.length);
    const page = await fetch(`${origin}/`);
    check(page.status === 200 && (await page.text()).includes('<html'), 'the page is served from the installed package');
    const font = await fetch(`${origin}/app.js`);
    check(font.status === 200, 'the page script is served');
    const session = await fetch(`${origin}/api/session`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ key }) });
    const body = await session.json().catch(() => ({}));
    check(session.status === 200 && body.demo === true && typeof body.csrf === 'string', 'the key exchange works and says it is the demo');
  }
  const exited = new Promise((resolve) => cli.once('exit', (code) => resolve(code)));
  cli.kill('SIGTERM');
  check((await exited) === 0, 'atalaya stops cleanly on SIGTERM');

  // 5. The hook client against a test server, both from the installed copy, through the guard script Claude Code runs.
  const stateDir = path.join(work, 'state', 'atalaya');
  const script = path.join(work, 'hook-check.mjs');
  writeFileSync(
    script,
    `import { spawn } from 'node:child_process';
const { startServer } = await import(${JSON.stringify(pathToFileURL(path.join(installed, 'dist', 'src', 'server', 'listen.js')).href)});
const source = { demo: false, health: () => 'ok', terminals: () => [], flows: () => ({}), stateOf: () => null, start: () => undefined, stop: () => undefined };
const server = await startServer({ port: 0, version: 'pack-check', source, stateDir: ${JSON.stringify(stateDir)} });
const sid = '33333333-3333-4333-8333-333333333333';
const run = spawn('/bin/sh', [${JSON.stringify(path.join(installed, 'plugin', 'hooks', 'run.sh'))}, 'permission'], { env: { PATH: process.env.PATH, HOME: process.env.HOME, ATALAYA_STATE_DIR: ${JSON.stringify(stateDir)}, CLAUDE_CODE_SESSION_ID: sid, CLAUDE_PID: String(process.pid), CLAUDE_CODE_ENTRYPOINT: 'cli' }, stdio: ['pipe', 'pipe', 'pipe'] });
let stdout = '';
let stderr = '';
run.stdout.on('data', (c) => (stdout += c));
run.stderr.on('data', (c) => (stderr += c));
run.stdin.end(JSON.stringify({ session_id: sid, cwd: '/work/demo', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm run build' } }));
const until = Date.now() + 10000;
while (server.ctx.waits.list().length === 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 25));
const wait = server.ctx.waits.list()[0];
const answered = wait === undefined ? null : server.ctx.waits.answer(wait.id, { decision: 'allow' });
const code = await Promise.race([new Promise((resolve) => run.on('close', resolve)), new Promise((resolve) => setTimeout(() => { run.kill(); resolve('timeout'); }, 15000))]);
const fs = await import('node:fs');
const facts = { sock: fs.existsSync(${JSON.stringify(path.join(stateDir, 'run', 'hooks.sock'))}), node: process.version, rejected: server.ctx.rejections.get('hook') };
let direct = null;
if (wait === undefined) {
  const sockPath = ${JSON.stringify(path.join(stateDir, 'run', 'hooks.sock'))};
  const headersPath = ${JSON.stringify(path.join(stateDir, 'hook-headers'))};
  const probe = (f) => { try { const st = fs.lstatSync(f); return { sock: st.isSocket(), file: st.isFile(), uid: st.uid, me: process.getuid?.() }; } catch (e) { return String(e.code); } };
  facts.socket = probe(sockPath);
  facts.headers = probe(headersPath);
  try { facts.token = /^Authorization:\\s*(Bearer [A-Za-z0-9_-]{20,200})\\s*$/m.test(fs.readFileSync(headersPath, 'utf8')); } catch (e) { facts.token = String(e.code); }
  // Diagnostic only: the same client run without the guard's 2>/dev/null, to see what it says.
  try {
    const http = await import('node:http');
    const token = /Bearer [A-Za-z0-9_-]+/.exec(fs.readFileSync(headersPath, 'utf8'))?.[0] ?? '';
    const body = JSON.stringify({ session_id: sid, cwd: '/work/demo', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm run build' } });
    facts.http = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve('no answer in 3 s'), 3000);
      const q = http.request({ socketPath: sockPath, method: 'POST', path: '/hook/v1/permission', headers: { Authorization: token, 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(body)), 'x-atalaya-session': sid } }, (resp) => { clearTimeout(timer); resolve(resp.statusCode); resp.destroy(); });
      q.on('error', (e) => { clearTimeout(timer); resolve(String(e.code ?? e.message)); });
      q.end(body);
    });
    facts.waitsAfterHttp = server.ctx.waits.list().length;
  } catch (e) { facts.http = String(e.message); }
  const d = spawn(process.execPath, ['--no-warnings', ${JSON.stringify(path.join(installed, 'plugin', 'hooks', 'client.js'))}, 'permission'], { env: { PATH: process.env.PATH, HOME: process.env.HOME, ATALAYA_STATE_DIR: ${JSON.stringify(stateDir)}, CLAUDE_CODE_SESSION_ID: sid, CLAUDE_PID: String(process.pid), CLAUDE_CODE_ENTRYPOINT: 'cli', ATALAYA_HOOK_DEADLINE_MS: '4000' }, stdio: ['pipe', 'pipe', 'pipe'] });
  let e = '';
  d.stderr.on('data', (c) => (e += c));
  d.stdin.end(JSON.stringify({ session_id: sid, cwd: '/work/demo', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm run build' } }));
  const until2 = Date.now() + 6000;
  while (server.ctx.waits.list().length === 0 && Date.now() < until2) await new Promise((r) => setTimeout(r, 25));
  direct = { sawWait: server.ctx.waits.list().length > 0, stderr: e.slice(0, 300), exit: d.exitCode };
  d.kill();
}
await server.close();
console.log(JSON.stringify({ sawWait: wait !== undefined, answered: answered?.ok ?? false, code, stdout, stderr, ...facts, direct }));
process.exit(0);
`,
  );
  const result = execFileSync(process.execPath, [script], { cwd: project, env, encoding: 'utf8', timeout: 90_000 });
  const hook = JSON.parse(result.trim().split('\n').at(-1));
  check(hook.sawWait, `the installed hook client reached the test server and opened a wait${hook.sawWait ? '' : ` (${JSON.stringify(hook).slice(0, 900)})`}`);
  check(hook.answered === true && hook.code === 0 && /"behavior":"allow"/.test(hook.stdout) && hook.stderr === '', 'the answer from the server came back out of the hook, with nothing on stderr');
  check(!existsSync(path.join(installed, 'plugin', 'hooks', 'client.ts')), 'the hook runs from compiled JavaScript (no .ts in the package)');
  check(/\.js"?\s/.test(readFileSync(path.join(installed, 'plugin', 'hooks', 'run.sh'), 'utf8')) || readFileSync(path.join(installed, 'plugin', 'hooks', 'run.sh'), 'utf8').includes('client.js'), 'the guard script knows client.js');
} finally {
  rmSync(work, { recursive: true, force: true });
}

if (problems.length > 0) {
  console.error(`\ncheck-pack: ${String(problems.length)} problem(s)`);
  process.exit(1);
}
console.log('\ncheck-pack: the package works from node_modules');
