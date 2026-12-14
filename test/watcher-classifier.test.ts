import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classify, type ClassifiableEntry, type ClassificationContext } from '../src/watcher/classifier.ts';

const CONTEXT: ClassificationContext = { now: 1_700_000_000_000, planPending: false, backgroundWork: false };

function entry(partial: Partial<ClassifiableEntry>): ClassifiableEntry {
  return { kind: 'interactive', status: null, state: null, waitingFor: null, ...partial };
}

test('busy is working', () => {
  assert.deepEqual(classify(entry({ status: 'busy', state: 'working' }), CONTEXT), { state: 'working', unrecognized: false });
});

test('status wins over state: idle with state working is ready, not working', () => {
  assert.deepEqual(classify(entry({ status: 'idle', state: 'working' }), CONTEXT), { state: 'ready', unrecognized: false });
});

test('idle with background work still running is working', () => {
  const result = classify(entry({ status: 'idle', state: 'working' }), { ...CONTEXT, backgroundWork: true });
  assert.deepEqual(result, { state: 'working', unrecognized: false });
});

test('waiting for a permission prompt is needs_permission, or plan_pending when a hook says so', () => {
  const waiting = entry({ status: 'waiting', state: 'blocked', waitingFor: 'permission prompt' });
  assert.equal(classify(waiting, CONTEXT).state, 'needs_permission');
  assert.equal(classify(waiting, { ...CONTEXT, planPending: true }).state, 'plan_pending');
  assert.equal(classify(waiting, CONTEXT).unrecognized, false);
});

test('waiting for input is asking', () => {
  const result = classify(entry({ status: 'waiting', waitingFor: 'input needed' }), CONTEXT);
  assert.deepEqual(result, { state: 'asking', unrecognized: false });
});

test('other known waiting values wait in the terminal and are recognized', () => {
  for (const waitingFor of ['dialog open', 'sandbox request', 'worker request']) {
    const result = classify(entry({ status: 'waiting', waitingFor }), CONTEXT);
    assert.deepEqual(result, { state: 'waits_in_terminal', unrecognized: false }, waitingFor);
  }
});

test('an unknown or missing waiting value waits in the terminal; only an unknown value is flagged', () => {
  assert.deepEqual(classify(entry({ status: 'waiting', waitingFor: 'brand new' }), CONTEXT), {
    state: 'waits_in_terminal',
    unrecognized: true,
  });
  assert.deepEqual(classify(entry({ status: 'waiting', waitingFor: null }), CONTEXT), {
    state: 'waits_in_terminal',
    unrecognized: false,
  });
});

test('without status, an interactive session is working', () => {
  assert.deepEqual(classify(entry({ kind: 'interactive' }), CONTEXT), { state: 'working', unrecognized: false });
});

test('without status, a background session follows its state', () => {
  const cases: [string, string][] = [
    ['working', 'working'],
    ['blocked', 'waits_in_terminal'],
    ['done', 'ready'],
    ['failed', 'failed'],
    ['stopped', 'stopped'],
  ];
  for (const [state, expected] of cases) {
    const result = classify(entry({ kind: 'background', state }), CONTEXT);
    assert.deepEqual(result, { state: expected, unrecognized: false }, state);
  }
});

test('without status, a background session with an unknown or missing state is unknown', () => {
  assert.deepEqual(classify(entry({ kind: 'background', state: 'paused' }), CONTEXT), { state: 'unknown', unrecognized: true });
  assert.deepEqual(classify(entry({ kind: 'background', state: null }), CONTEXT), { state: 'unknown', unrecognized: true });
});

test('an unknown status value is unknown and flagged', () => {
  assert.deepEqual(classify(entry({ status: 'hibernating', state: 'working' }), CONTEXT), { state: 'unknown', unrecognized: true });
});
