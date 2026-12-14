import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readAgents } from '../src/watcher/agents.ts';

const SESSION_A = '11111111-1111-4111-8111-111111111111';
const SESSION_B = '22222222-2222-4222-8222-222222222222';

test('readAgents returns null for output that is not a JSON array', () => {
  assert.equal(readAgents(''), null);
  assert.equal(readAgents('not json'), null);
  assert.equal(readAgents('{"sessionId":"x"}'), null);
  assert.equal(readAgents('[{"sessionId":'), null);
});

test('readAgents reads a complete entry', () => {
  const output = JSON.stringify([
    {
      sessionId: SESSION_A,
      id: '11111111',
      kind: 'background',
      status: 'waiting',
      state: 'blocked',
      waitingFor: 'permission prompt',
      pid: 4242,
      cwd: '/projects/demo-app',
      name: 'demo',
      startedAt: 1_700_000_000_000,
    },
  ]);
  const reading = readAgents(output);
  assert.ok(reading);
  assert.equal(reading.discarded, 0);
  assert.deepEqual(reading.oddities, []);
  assert.deepEqual(reading.agents, [
    {
      sessionId: SESSION_A,
      id8: '11111111',
      kind: 'background',
      status: 'waiting',
      state: 'blocked',
      waitingFor: 'permission prompt',
      pid: 4242,
      cwd: '/projects/demo-app',
      name: 'demo',
      startedAt: 1_700_000_000_000,
    },
  ]);
});

test('readAgents discards entries without a valid sessionId or that are not objects', () => {
  const output = JSON.stringify([
    { sessionId: '' },
    { sessionId: 'abc' },
    { kind: 'interactive' },
    'text',
    null,
    [1, 2],
    { sessionId: SESSION_B, kind: 'interactive' },
  ]);
  const reading = readAgents(output);
  assert.ok(reading);
  assert.equal(reading.discarded, 6);
  assert.deepEqual(
    reading.agents.map((a) => a.sessionId),
    [SESSION_B],
  );
});

test('readAgents lowercases ids and keeps only the first of a repeated sessionId', () => {
  const output = JSON.stringify([
    { sessionId: SESSION_A.toUpperCase(), kind: 'interactive', name: 'first' },
    { sessionId: SESSION_A, kind: 'interactive', name: 'second' },
  ]);
  const reading = readAgents(output);
  assert.ok(reading);
  assert.equal(reading.agents.length, 1);
  assert.equal(reading.agents[0]?.sessionId, SESSION_A);
  assert.equal(reading.agents[0].name, 'first');
  assert.deepEqual(reading.oddities, ['repeated sessionId']);
});

test('readAgents reports unknown values as oddities without failing', () => {
  const output = JSON.stringify([
    { sessionId: SESSION_A, kind: 'remote', status: 'shell', state: 'paused', waitingFor: 'something new' },
  ]);
  const reading = readAgents(output);
  assert.ok(reading);
  assert.equal(reading.agents.length, 1);
  assert.deepEqual(reading.oddities, ['kind=remote', 'state=paused', 'status=shell', 'waitingFor=something new']);
});

test('readAgents only accepts an id8 that matches the start of the sessionId', () => {
  const id8Of = (id: string): { id8: string | null | undefined; oddities: readonly string[] } => {
    const reading = readAgents(JSON.stringify([{ sessionId: SESSION_A, kind: 'interactive', id }]));
    return { id8: reading?.agents[0]?.id8, oddities: reading?.oddities ?? [] };
  };
  assert.deepEqual(id8Of('11111111'), { id8: '11111111', oddities: [] });
  assert.deepEqual(id8Of('22222222'), { id8: null, oddities: ['id does not match the sessionId'] });
  assert.deepEqual(id8Of(''), { id8: null, oddities: [] });
});

test('readAgents tolerates wrong types and trims or caps text', () => {
  const output = JSON.stringify([
    { sessionId: SESSION_A, pid: -1, startedAt: 1.5, cwd: 42, name: `  ${'n'.repeat(300)}  `, status: '   ', kind: 7 },
  ]);
  const reading = readAgents(output);
  const agent = reading?.agents[0];
  assert.ok(agent);
  assert.equal(agent.pid, null);
  assert.equal(agent.startedAt, null);
  assert.equal(agent.cwd, null);
  assert.equal(agent.name?.length, 200);
  assert.equal(agent.status, null);
  assert.equal(agent.kind, 'unknown');
});
