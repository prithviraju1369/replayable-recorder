// SyncService in insert mode ("Record into an existing test"): the steps go to the service
// worker's INSERT_ACTIONS instead of PUT /actions, and Stop does not complete the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import SyncService from './SyncService.js';

function mockChrome(values, onMessage) {
  const store = { ...values };
  global.chrome = {
    storage: { local: {
      get(keys, cb) { const key = Array.isArray(keys) ? keys[0] : keys; cb({ [key]: store[key] }); },
      set(obj, cb) { Object.assign(store, obj); cb(); },
      remove(keys, cb) { for (const k of [].concat(keys)) delete store[k]; cb(); },
    } },
    runtime: { sendMessage: async (m) => onMessage(m) },
  };
  return store;
}

test('insert mode: batches go to INSERT_ACTIONS, ids come back, Stop completes nothing', async () => {
  const messages = [];
  const store = mockChrome({ backendUrl: 'http://backend', backendApiKey: 'k' }, (m) => {
    messages.push(m);
    if (m.type === 'INSERT_ACTIONS') return { ok: true, inserted: m.actions.length, actions: m.actions.map((a, i) => ({ id: `n${i}`, sequence: 5 + i, clientId: a.clientId, arrivalIndex: a.arrivalIndex })) };
    return null;
  });
  const originalFetch = global.fetch;
  global.fetch = async () => assert.fail('no direct backend call in insert mode');
  try {
    await SyncService.startInsert({ sessionId: 's9', projectId: 'p1', title: 'Checkout' });
    assert.equal(store.sessionState.mode, 'insert');
    assert.equal(store.sessionState.status, 'recording');
    const saved = SyncService.queueAction({ actionType: 'click', locatorValues: ['#ok'] });
    await SyncService._flush({ force: true });
    assert.deepEqual(await saved, { id: 'n0', sequence: 5 });
    assert.equal(messages[0].type, 'INSERT_ACTIONS');
    assert.equal(messages[0].sessionId, 's9');
    assert.equal(store.sessionState.actionCount, 1);
    const done = await SyncService.completeSession({ retryMs: 1 });
    assert.deepEqual(done, { unsent: 0, completed: true });
    assert.equal(store.sessionState.status, 'completed');
    assert.equal(messages.some(m => m.type === 'GET_CAPTURED_HEADERS'), false);
  } finally { global.fetch = originalFetch; SyncService._stopAutoFlush(); SyncService._insert = false; }
});

test('insert mode: a refused insert keeps the batch for the retry', async () => {
  let fail = true;
  mockChrome({ backendUrl: 'http://backend', backendApiKey: 'k' }, (m) => {
    if (m.type !== 'INSERT_ACTIONS') return null;
    return fail ? { ok: false, status: 403, error: 'Not allowed' } : { ok: true, inserted: 1, actions: [{ id: 'n1', sequence: 3, clientId: m.actions[0].clientId }] };
  });
  try {
    await SyncService.startInsert({ sessionId: 's9' });
    SyncService.queueAction({ actionType: 'click', locatorValues: ['#ok'] });
    await SyncService._flush({ force: true });
    assert.equal(SyncService._queue.length, 1);
    assert.equal(SyncService._lastFailure.auth, true);
    fail = false;
    await SyncService._flush({ force: true });
    assert.equal(SyncService._queue.length, 0);
  } finally { SyncService._stopAutoFlush(); SyncService._insert = false; }
});
