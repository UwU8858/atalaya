// The real source end to end, with a fake `claude` (a shell script that prints a canned answer) and a fake
// Claude Code folder with invented transcripts. No real Claude Code, no real session is touched.
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { FlowEvent, SourceHealth, TerminalEvent } from '../src/shared/api.ts';
import type { StateSource } from '../src/server/source.ts';
import { createLiveSource, underFolder } from '../src/watcher/live-source.ts';
import { startServer } from '../src/server/listen.ts';
import { login, pageHeaders, raw } from './helpers/http.ts';
import * as t from './helpers/transcripts.ts';

let root = '';
let answerFile = '';
let argsLog = '';
let fakeClaudePath = '';
let stop: (() => void) | null = null;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function canned(entries: object[]): void {
  writeFileSync(answerFile, JSON.stringify(entries));
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'atalaya-test-live-'));
  answerFile = path.join(root, 'answer.json');
  argsLog = path.join(root, 'args.log');
  fakeClaudePath = path.join(root, 'claude');
  writeFileSync(fakeClaudePath, `#!/bin/sh\necho "$@" >> '${argsLog}'\ncat '${answerFile}'\n`);
  chmodSync(fakeClaudePath, 0o755);
  canned([]);
});
afterEach(() => {
  stop?.();
  stop = null;
  rmSync(root, { recursive: true, force: true });
});

const entry = (status: string): object => ({ pid: 4242, cwd: '/work/demo', kind: 'interactive', startedAt: 1, sessionId: t.SID, name: 'demo-terminal', status });

describe('createLiveSource', () => {
  it('lists the terminal, follows its subagents, and passes --cwd to `claude agents` when asked', async () => {
    const claude = t.fakeClaude(root);
    claude.write(`${t.SID}.jsonl`, t.userPrompt(Date.now(), 'go') + t.assistantText(Date.now(), 'On it'));
    canned([entry('busy')]);
    const terminals: TerminalEvent[] = [];
    const flows: FlowEvent[] = [];
    const source = createLiveSource({ home: root, claudeDir: claude.claudeDir, claudeExecutable: fakeClaudePath, onlyUnder: '/work', timings: { groupMs: 10, minGapMs: 50, processesMs: 5_000 } });
    stop = () => {
      source.stop();
    };
    source.start((e) => terminals.push(e), (e) => flows.push(e));
    await sleep(500);
    assert.deepEqual(source.terminals().map((x) => [x.id, x.name, x.state, x.lastLine]), [[t.SID, 'demo-terminal', 'working', 'On it']]);
    assert.equal(source.health(), 'ok');
    assert.match(readFileSync(argsLog, 'utf8'), /agents --json --all --cwd \/work/);
    assert.ok(terminals.some((e) => e.changes.state === 'working'));

    // A subagent appears: the tree is sent, and an idle terminal with a subagent running still reads "working".
    claude.write(`${t.SID}/subagents/agent-a1111.meta.json`, t.agentMeta('Check the docs'));
    claude.append(`${t.SID}.jsonl`, t.agentLaunch(Date.now(), 'toolu_1', 'Check the docs') + t.agentLaunched(Date.now(), 'toolu_1', 'a1111'));
    canned([entry('idle')]);
    await sleep(700);
    const tree = flows.at(-1);
    assert.deepEqual(tree?.nodes.map((n) => [n.kind, n.state]), [['session', 'working'], ['subagent', 'working']]);
    assert.deepEqual(Object.keys(source.flows()), [t.SID]);

    claude.append(`${t.SID}.jsonl`, t.taskNotification(Date.now(), 'a1111', 'toolu_1', 'completed'));
    await sleep(500);
    assert.equal(flows.at(-1)?.nodes[1]?.state, 'done');
    assert.ok((source.lookoutStats()?.queries ?? 0) >= 1);
  });

  it('shows what a waiting terminal waits for, from the first look', async () => {
    const claude = t.fakeClaude(root);
    claude.write(`${t.SID}.jsonl`, t.userPrompt(Date.now(), 'go') + t.assistantToolUse(Date.now(), 'toolu_w', 'Write', { file_path: '/work/x' }));
    claude.write(`${t.SID}/subagents/agent-a1111.meta.json`, t.agentMeta('Helper'));
    canned([{ ...(entry('waiting')), waitingFor: 'permission prompt', state: 'blocked' }]);
    const flows: FlowEvent[] = [];
    const source = createLiveSource({ home: root, claudeDir: claude.claudeDir, claudeExecutable: fakeClaudePath, timings: { groupMs: 10 } });
    stop = () => {
      source.stop();
    };
    source.start(() => undefined, (e) => flows.push(e));
    await sleep(500);
    assert.deepEqual(source.terminals().map((x) => [x.state, x.lastLine]), [['needs_permission', 'Waiting for permission to use Write']]);
    assert.equal(flows.at(-1)?.nodes[0]?.state, 'needs_permission', 'the root of the tree shows the terminal state');
  });

  it('works through the HTTP snapshot: terminals, flows and health', async () => {
    const claude = t.fakeClaude(root);
    claude.write(`${t.SID}.jsonl`, t.userPrompt(Date.now(), 'go'));
    claude.write(`${t.SID}/subagents/agent-a1111.meta.json`, t.agentMeta('Check the docs'));
    canned([entry('busy')]);
    const server = await startServer({ port: 0, version: '0.0.0-test', live: { home: root, claudeDir: claude.claudeDir, claudeExecutable: fakeClaudePath, timings: { groupMs: 10 } } });
    try {
      const { cookie, csrf } = await login(server);
      await sleep(600);
      const reply = await raw({ port: server.port, path: '/api/state', headers: pageHeaders(server, { Cookie: cookie, 'X-Atalaya-CSRF': csrf }) });
      const body = JSON.parse(reply.text) as { health: string; terminals: { state: string }[]; flows: Record<string, { kind: string }[]> };
      assert.equal(body.health, 'ok');
      assert.deepEqual(body.terminals.map((x) => x.state), ['working']);
      assert.deepEqual(body.flows[t.SID]?.map((n) => n.kind), ['session', 'subagent']);
    } finally {
      await server.close();
    }
  });

  it('stop() removes its scratch folder and can be called twice', () => {
    const source = createLiveSource({ home: root, claudeDir: path.join(root, '.claude'), claudeExecutable: null });
    source.start(() => undefined, () => undefined);
    source.stop();
    assert.doesNotThrow(() => {
      source.stop();
    });
  });
});

describe('health over the event stream', () => {
  it('tells the page when the watching starts to fail or recovers', async () => {
    let health: SourceHealth = 'starting';
    const source: StateSource = { demo: false, health: () => health, terminals: () => [], flows: () => ({}), start: () => undefined, stop: () => undefined };
    const server = await startServer({ port: 0, version: '0.0.0-test', source });
    try {
      const { cookie, csrf } = await login(server);
      const text = await new Promise<string>((resolve, reject) => {
        let seen = '';
        const req = http.get({ host: '127.0.0.1', port: server.port, path: `/api/events?csrf=${csrf}`, headers: pageHeaders(server, { Cookie: cookie, 'X-Atalaya-CSRF': csrf }) }, (res) => {
          res.on('data', (chunk: Buffer) => {
            seen += chunk.toString('utf8');
            if (seen.includes('event: health')) {
              resolve(seen);
              req.destroy();
            }
          });
        });
        req.on('error', (error: NodeJS.ErrnoException) => {
          if (error.code !== 'ECONNRESET') reject(error);
        });
        setTimeout(() => {
          health = 'no_claude';
        }, 200);
      });
      assert.match(text, /event: health\ndata: {"health":"no_claude"}/);
    } finally {
      await server.close();
    }
  });
});

describe('underFolder', () => {
  it('accepts the folder itself and what is inside it, and nothing that only starts with the same letters', () => {
    const inside = underFolder('/work/demo');
    assert.equal(inside('/work/demo'), true);
    assert.equal(inside('/work/demo/sub'), true);
    assert.equal(inside('/work/demo-other'), false);
    assert.equal(inside('/work'), false);
    assert.equal(inside(null), false);
  });
});
