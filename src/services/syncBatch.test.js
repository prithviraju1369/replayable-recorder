import { test } from 'node:test';
import assert from 'node:assert/strict';
import SyncService, { backoffDelay, isAuthFailure } from './SyncService.js';

function mockChromeStorageWith(values) {
  global.chrome = {
    storage: {
      local: {
        get(keys, cb) { const key = Array.isArray(keys) ? keys[0] : keys; cb({ [key]: values[key] }); },
        set(obj, cb) { cb(); },
        remove(keys, cb) { cb(); },
      },
    },
  };
}

test('startSession: attaches an Authorization header from the stored backend API key', async () => {
  mockChromeStorageWith({ backendUrl: 'http://backend', backendApiKey: 'my-secret-key' });
  const originalFetch = global.fetch;
  let captured;
  global.fetch = async (url, opts) => {
    captured = { url, opts };
    return { json: async () => ({ ok: true, session: { id: 'sess1' } }) };
  };
  try {
    await SyncService.startSession('proj1', 'Test Session');
  } finally {
    global.fetch = originalFetch;
    SyncService._stopAutoFlush();
  }
  assert.equal(captured.url, 'http://backend/api/sessions');
  assert.equal(captured.opts.headers.Authorization, 'Bearer my-secret-key');
});

// ---- queueAction hands back the id the backend stored the action under ----
function withFetchAnswering(body) {
  const originalFetch = global.fetch;
  global.fetch = async () => ({ ok: true, status: 200, json: async () => body });
  return () => { global.fetch = originalFetch; };
}

test('queueAction: resolves with the backend id matched by arrivalIndex', async () => {
  mockChromeStorageWith({ backendUrl: 'http://backend', backendApiKey: 'k', sessionState: { sessionId: 's1', actionCount: 0 } });
  const restore = withFetchAnswering({ ok: true, inserted: 2, actions: [
    { id: 'id-b', sequence: 2, actionType: 'spacing-check', arrivalIndex: 1 },
    { id: 'id-a', sequence: 1, actionType: 'visual-check', arrivalIndex: 0 },
  ] });
  try {
    SyncService._queue = []; SyncService._resolvers = new Map(); SyncService._flushing = false; SyncService._retryAt = 0; SyncService._failCount = 0; SyncService._arrivalNext = 0;
    const a = SyncService.queueAction({ actionType: 'visual-check' });
    const b = SyncService.queueAction({ actionType: 'spacing-check' });
    await SyncService._flush();
    assert.deepEqual(await a, { id: 'id-a', sequence: 1 });
    assert.deepEqual(await b, { id: 'id-b', sequence: 2 });
    assert.equal(SyncService._resolvers.size, 0);
  } finally { restore(); }
});

test('queueAction: resolves null when the backend answers without ids', async () => {
  mockChromeStorageWith({ backendUrl: 'http://backend', backendApiKey: 'k', sessionState: { sessionId: 's1', actionCount: 0 } });
  const restore = withFetchAnswering({ ok: true, inserted: 1 });
  try {
    SyncService._queue = []; SyncService._resolvers = new Map(); SyncService._flushing = false; SyncService._retryAt = 0; SyncService._failCount = 0; SyncService._arrivalNext = 0;
    const p = SyncService.queueAction({ actionType: 'visual-check' });
    await SyncService._flush();
    assert.equal(await p, null);
  } finally { restore(); }
});

test('queueAction: a failed batch keeps its promise pending and settles on the retry', async () => {
  mockChromeStorageWith({ backendUrl: 'http://backend', backendApiKey: 'k', sessionState: { sessionId: 's1', actionCount: 0 } });
  const originalFetch = global.fetch;
  let calls = 0;
  let sent; global.fetch = async (url, opts) => { calls++; if (calls === 1) throw new Error('offline'); sent = JSON.parse(opts.body).actions[0]; return { ok: true, json: async () => ({ ok: true, actions: [{ id: 'id-x', sequence: 1, arrivalIndex: sent.arrivalIndex }] }) }; };
  try {
    SyncService._queue = []; SyncService._resolvers = new Map(); SyncService._flushing = false; SyncService._retryAt = 0; SyncService._failCount = 0; SyncService._arrivalNext = 0; SyncService.onSyncError = null;
    const p = SyncService.queueAction({ actionType: 'spacing-check' });
    await SyncService._flush();            // fails, re-queued
    assert.equal(SyncService._queue.length, 1);
    await SyncService._flush({ force: true }); // the retry (forced: the automatic one waits out a backoff)
    assert.deepEqual(await p, { id: 'id-x', sequence: 1 });
  } finally { global.fetch = originalFetch; }
});


// ---- Sync rules: clientId, session-wide arrivalIndex, failed saves, unload, stop ----
// A storage that really stores, so counters and the unload copy can be followed.
function mockChromeStore(initial = {}) {
  const store = { ...initial };
  global.chrome = {
    storage: { local: {
      get(keys, cb) { const out = {}; for (const k of (Array.isArray(keys) ? keys : [keys])) if (k in store) out[k] = store[k]; cb(out); },
      set(obj, cb) { Object.assign(store, JSON.parse(JSON.stringify(obj))); cb && cb(); },
      remove(keys, cb) { for (const k of (Array.isArray(keys) ? keys : [keys])) delete store[k]; cb && cb(); },
    } },
  };
  return store;
}
function resetService() {
  SyncService._stopAutoFlush();
  SyncService._queue = []; SyncService._inflight = []; SyncService._resolvers = new Map(); SyncService._flushing = false;
  SyncService._failCount = 0; SyncService._retryAt = 0; SyncService._arrivalNext = 0; SyncService._arrivalLimit = 0;
  SyncService._pendingPersisted = false; SyncService._sessionWrites = Promise.resolve();
  SyncService.onSyncError = null; SyncService.onSyncOk = null;
  SyncService.setCachedState('s1', 'http://backend', 'k');
}
// Answers like the backend: every action of the request, with the clientId and arrivalIndex it was sent with.
function echoBackend(log = []) {
  let nextId = 1;
  return async (url, opts) => {
    const body = JSON.parse(opts.body || '{}');
    log.push({ url, body });
    const actions = (body.actions || []).map(a => ({ id: `id-${nextId++}`, sequence: a.sequence ?? null, actionType: a.actionType, arrivalIndex: a.arrivalIndex, clientId: a.clientId }));
    return { ok: true, status: 200, json: async () => ({ ok: true, inserted: actions.length, actions }) };
  };
}
const settled = () => new Promise(r => setTimeout(r, 10));

test('queueAction stamps clientId once and a session-wide arrivalIndex that keeps counting across batches', async () => {
  mockChromeStore({ backendUrl: 'http://backend', backendApiKey: 'k', sessionState: { sessionId: 's1', actionCount: 0 } });
  resetService();
  const log = [];
  const originalFetch = global.fetch; global.fetch = echoBackend(log);
  try {
    const a = { actionType: 'click' }; const b = { actionType: 'fill' };
    SyncService.queueAction(a); SyncService.queueAction(b);
    assert.match(a.clientId, /^[0-9a-f-]{36}$/);
    assert.notEqual(a.clientId, b.clientId);
    assert.deepEqual([a.arrivalIndex, b.arrivalIndex], [0, 1]);
    await SyncService._flush();
    const c = { actionType: 'press' };
    SyncService.queueAction(c);
    await SyncService._flush();
    assert.equal(c.arrivalIndex, 2, 'not restarted for the second batch');
    assert.deepEqual(log.flatMap(l => l.body.actions.map(x => x.arrivalIndex)), [0, 1, 2]);
    assert.ok(log.every(l => l.body.actions.every(x => x.clientId)));
  } finally { global.fetch = originalFetch; }
});

test('the arrival counter stays monotonic across page loads (resumeSession continues above the reserved bound)', async () => {
  const store = mockChromeStore({ backendUrl: 'http://backend', backendApiKey: 'k', sessionState: { sessionId: 's1', actionCount: 0 } });
  resetService();
  await SyncService.resumeSession();
  const first = { actionType: 'click' };
  SyncService.queueAction(first);
  await settled();
  const reserved = store.sessionState.arrivalReserved;
  assert.ok(reserved > first.arrivalIndex, 'the bound in storage is above everything handed out');
  // The next page: a fresh module state, the same storage.
  resetService();
  await SyncService.resumeSession();
  const second = { actionType: 'click' };
  SyncService.queueAction(second);
  assert.ok(second.arrivalIndex >= reserved, `${second.arrivalIndex} continues after ${reserved}`);
  assert.ok(second.arrivalIndex > first.arrivalIndex);
});

test('a non-2xx answer is a failed flush: batch re-queued unchanged, promise pending, error reported', async () => {
  mockChromeStore({ backendUrl: 'http://backend', backendApiKey: 'k', sessionState: { sessionId: 's1', actionCount: 0 } });
  resetService();
  const originalFetch = global.fetch;
  const errors = []; let recovered = 0;
  SyncService.onSyncError = (msg, count, info) => errors.push({ msg, count, info });
  SyncService.onSyncOk = () => recovered++;
  let calls = 0; const echo = echoBackend();
  global.fetch = async (url, opts) => { calls++; if (calls === 1) return { ok: false, status: 500, json: async () => ({ ok: false, error: 'db down' }) }; return echo(url, opts); };
  try {
    const action = { actionType: 'click' };
    let resolved = false;
    const p = SyncService.queueAction(action); p.then(() => { resolved = true; });
    const { clientId, arrivalIndex } = action;
    await SyncService._flush();
    await settled();
    assert.equal(resolved, false, 'not treated as saved');
    assert.deepEqual(SyncService._queue, [action]);
    assert.equal(action.clientId, clientId); assert.equal(action.arrivalIndex, arrivalIndex);
    assert.equal(errors.length, 1);
    assert.equal(errors[0].msg, 'db down');
    assert.equal(errors[0].info.auth, false);
    assert.ok(SyncService._retryAt > Date.now(), 'backs off before the next automatic try');
    await SyncService._flush();
    assert.equal(calls, 1, 'an automatic flush inside the backoff window does not hit the backend');
    await SyncService._flush({ force: true });
    assert.deepEqual(await p, { id: 'id-1', sequence: null });
    assert.equal(recovered, 1);
    assert.equal(SyncService._retryAt, 0);
  } finally { global.fetch = originalFetch; }
});

test('ok:false in a 200 body is a failed flush too', async () => {
  mockChromeStore({ backendUrl: 'http://backend', backendApiKey: 'k', sessionState: { sessionId: 's1', actionCount: 0 } });
  resetService();
  const originalFetch = global.fetch;
  global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: false, error: 'session is completed' }) });
  try {
    SyncService.queueAction({ actionType: 'click' });
    await SyncService._flush();
    assert.equal(SyncService._queue.length, 1);
    assert.equal(SyncService._failCount, 1);
  } finally { global.fetch = originalFetch; }
});

test('401 / 403 are reported as an auth failure', async () => {
  mockChromeStore({ backendUrl: 'http://backend', backendApiKey: 'expired', sessionState: { sessionId: 's1', actionCount: 0 } });
  resetService();
  const originalFetch = global.fetch;
  const errors = [];
  SyncService.onSyncError = (msg, count, info) => errors.push(info);
  global.fetch = async () => ({ ok: false, status: 401, json: async () => ({ ok: false, error: 'Invalid token' }) });
  try {
    SyncService.queueAction({ actionType: 'click' });
    await SyncService._flush();
    assert.deepEqual(errors, [{ auth: true, status: 401, pending: 1 }]);
    assert.equal(isAuthFailure(403), true);
    assert.equal(isAuthFailure(500), false);
  } finally { global.fetch = originalFetch; }
});

test('backoffDelay doubles and is capped', () => {
  assert.deepEqual([0, 1, 2, 3, 4].map(backoffDelay), [0, 1000, 2000, 4000, 8000]);
  assert.equal(backoffDelay(20), 30000);
});

test('resolvers settle by clientId, whatever order or arrivalIndex the answer uses', async () => {
  mockChromeStore({ backendUrl: 'http://backend', backendApiKey: 'k', sessionState: { sessionId: 's1', actionCount: 0 } });
  resetService();
  const originalFetch = global.fetch;
  const a = { actionType: 'visual-check' }; const b = { actionType: 'spacing-check' };
  global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, inserted: 2, actions: [
    { id: 'row-b', sequence: 9, clientId: b.clientId, arrivalIndex: 999 },
    { id: 'row-a', sequence: 8, clientId: a.clientId, arrivalIndex: 998 },
  ] }) });
  try {
    const pa = SyncService.queueAction(a); const pb = SyncService.queueAction(b);
    await SyncService._flush();
    assert.deepEqual(await pa, { id: 'row-a', sequence: 8 });
    assert.deepEqual(await pb, { id: 'row-b', sequence: 9 });
  } finally { global.fetch = originalFetch; }
});

test('flushSync stores the unsent batch before sending and clears it once the backend confirms', async () => {
  const store = mockChromeStore({ backendUrl: 'http://backend', backendApiKey: 'k', sessionState: { sessionId: 's1', actionCount: 0 } });
  resetService();
  const originalFetch = global.fetch;
  let release; const gate = new Promise(r => { release = r; });
  const echo = echoBackend();
  global.fetch = async (url, opts) => { await gate; return echo(url, opts); };
  try {
    const p = SyncService.queueAction({ actionType: 'click' });
    SyncService.queueAction({ actionType: 'fill' });
    SyncService.flushSync();
    assert.equal(store.pendingActions.sessionId, 's1');
    assert.equal(store.pendingActions.actions.length, 2, 'in storage while the request is still out');
    assert.equal(SyncService._queue.length, 0);
    release();
    assert.deepEqual(await p, { id: 'id-1', sequence: null });
    await settled();
    assert.equal(store.pendingActions, undefined, 'cleared on success');
  } finally { global.fetch = originalFetch; }
});

test('flushSync that fails keeps the stored copy; the next page re-queues it and a double send is the same request', async () => {
  const store = mockChromeStore({ backendUrl: 'http://backend', backendApiKey: 'k', sessionState: { sessionId: 's1', actionCount: 0 } });
  resetService();
  const originalFetch = global.fetch;
  global.fetch = async () => { throw new Error('page is gone'); };
  const log = [];
  try {
    const action = { actionType: 'click', sequence: 4 };
    SyncService.queueAction(action);
    SyncService.flushSync();
    await settled();
    assert.equal(store.pendingActions.actions.length, 1);
    // Next page load.
    resetService();
    global.fetch = echoBackend(log);
    const taken = await SyncService.resumeSession();
    assert.equal(taken, 1);
    assert.equal(SyncService._queue[0].clientId, action.clientId);
    assert.equal(SyncService._queue[0].arrivalIndex, action.arrivalIndex);
    const fresh = { actionType: 'press' };
    SyncService.queueAction(fresh);
    assert.ok(fresh.arrivalIndex > action.arrivalIndex);
    await SyncService._flush();
    assert.deepEqual(log[0].body.actions.map(a => a.clientId), [action.clientId, fresh.clientId], 'leftovers go first');
    assert.equal(store.pendingActions, undefined, 'the stored copy goes once they are through');
  } finally { global.fetch = originalFetch; }
});

test('resumeSession ignores leftovers of another session', async () => {
  const store = mockChromeStore({ backendUrl: 'http://backend', backendApiKey: 'k', sessionState: { sessionId: 's1', actionCount: 0 }, pendingActions: { sessionId: 'old', actions: [{ clientId: 'x', actionType: 'click' }] } });
  resetService();
  assert.equal(await SyncService.resumeSession(), 0);
  assert.equal(SyncService._queue.length, 0);
  assert.equal(store.pendingActions, undefined);
});

test('completeSession drains every batch and reports nothing unsent', async () => {
  const store = mockChromeStore({ backendUrl: 'http://backend', backendApiKey: 'k', sessionState: { sessionId: 's1', actionCount: 0, status: 'recording' } });
  resetService();
  const originalFetch = global.fetch; const log = [];
  global.fetch = echoBackend(log);
  try {
    SyncService._batchSize = 1000; // queue without auto-flushing
    for (let i = 0; i < 25; i++) SyncService.queueAction({ actionType: 'click' });
    SyncService._batchSize = 10;
    const result = await SyncService.completeSession({ retryMs: 1 });
    assert.deepEqual(result, { unsent: 0, completed: true });
    assert.equal(log.filter(l => l.url.endsWith('/actions')).reduce((n, l) => n + l.body.actions.length, 0), 25);
    assert.ok(log.at(-1).url.endsWith('/sessions/s1/complete'));
    assert.equal(store.sessionState.status, 'completed');
    assert.equal(store.sessionState.actionCount, 25);
    assert.equal(store.sessionState.unsentCount, 0);
  } finally { global.fetch = originalFetch; SyncService._batchSize = 10; }
});

test('completeSession retries a bounded number of times, then keeps everything: the steps, the stored copy and the open session', async () => {
  const store = mockChromeStore({ backendUrl: 'http://backend', backendApiKey: 'k', sessionState: { sessionId: 's1', actionCount: 0, status: 'recording' } });
  resetService();
  const originalFetch = global.fetch;
  let actionCalls = 0; let completeCalls = 0; let down = true;
  const echo = echoBackend();
  global.fetch = async (url, opts) => {
    if (url.endsWith('/complete')) { completeCalls++; return { ok: true, status: 200, json: async () => ({ ok: true }) }; }
    actionCalls++;
    if (down) return { ok: false, status: 503, json: async () => ({ ok: false, error: 'unavailable' }) };
    return echo(url, opts);
  };
  try {
    let saved = false;
    SyncService.queueAction({ actionType: 'click' }).then(() => { saved = true; });
    SyncService.queueAction({ actionType: 'fill' });
    SyncService.queueAction({ actionType: 'press' });
    const result = await SyncService.completeSession({ retryMs: 1 });
    assert.deepEqual(result, { unsent: 3, completed: false, kept: true, auth: false });
    assert.equal(actionCalls, 4, 'bounded');
    assert.equal(completeCalls, 0, 'a session with unsaved steps is not closed');
    assert.equal(store.sessionState.status, 'recording', 'the recording stays open');
    assert.equal(store.sessionState.unsentCount, 3);
    assert.equal(SyncService._queue.length, 3, 'nothing is dropped');
    assert.equal(store.pendingActions.sessionId, 's1');
    assert.equal(store.pendingActions.actions.length, 3, 'and a copy survives the page');
    assert.equal(saved, false, 'callers keep waiting for the real save');
    // "Retry save" once the backend is back.
    down = false;
    assert.deepEqual(await SyncService.completeSession({ retryMs: 1 }), { unsent: 0, completed: true });
    assert.equal(completeCalls, 1);
    assert.equal(store.sessionState.status, 'completed');
    assert.equal(store.pendingActions, undefined);
    assert.equal(saved, true);
  } finally { global.fetch = originalFetch; SyncService._stopAutoFlush(); }
});

test('completeSession: a refused sign-in is reported, and a session that cannot be closed stays open', async () => {
  const store = mockChromeStore({ backendUrl: 'http://backend', backendApiKey: 'k', sessionState: { sessionId: 's1', actionCount: 0, status: 'recording' } });
  resetService();
  const originalFetch = global.fetch;
  global.fetch = async () => ({ ok: false, status: 401, json: async () => ({ ok: false, error: 'expired' }) });
  try {
    SyncService.queueAction({ actionType: 'click' });
    assert.deepEqual(await SyncService.completeSession({ retryMs: 1 }), { unsent: 1, completed: false, kept: true, auth: true });
    SyncService._stopAutoFlush();
    // Steps saved, but the closing call fails.
    resetService();
    global.fetch = async (url) => (url.endsWith('/complete') ? { ok: false, status: 500, json: async () => ({}) } : { ok: true, status: 200, json: async () => ({ ok: true }) });
    assert.deepEqual(await SyncService.completeSession({ retryMs: 1 }), { unsent: 0, completed: false, kept: true, auth: false });
    assert.notEqual(store.sessionState.status, 'completed');
  } finally { global.fetch = originalFetch; SyncService._stopAutoFlush(); }
});

test('removeQueued: an unsent step is dropped and never sent; a sent one is not there to drop', async () => {
  mockChromeStore({ backendUrl: 'http://backend', backendApiKey: 'k', sessionState: { sessionId: 's1', actionCount: 0, status: 'recording' } });
  resetService();
  const originalFetch = global.fetch; const log = [];
  global.fetch = echoBackend(log);
  try {
    const keep = { actionType: 'click' }, drop = { actionType: 'fill' };
    SyncService.queueAction(keep);
    const dropped = SyncService.queueAction(drop);
    assert.equal(SyncService.removeQueued(drop.clientId), true);
    assert.equal(await dropped, null);
    await SyncService._flush({ force: true });
    const sent = log.filter(l => l.url.endsWith('/actions')).flatMap(l => l.body.actions.map(a => a.actionType));
    assert.deepEqual(sent, ['click']);
    assert.equal(SyncService.removeQueued(keep.clientId), false, 'already on the backend');
    assert.equal(SyncService.removeQueued('no-such-id'), false);
  } finally { global.fetch = originalFetch; }
});

test('startSession: a refusal says why in words the popup can show', async () => {
  mockChromeStore({ backendUrl: 'http://backend', backendApiKey: 'k' });
  resetService();
  const originalFetch = global.fetch;
  try {
    global.fetch = async () => ({ ok: false, status: 401, json: async () => ({ ok: false, error: 'jwt expired' }) });
    await assert.rejects(SyncService.startSession('p', 't'), /Sign in again/);
    global.fetch = async () => ({ ok: false, status: 403, json: async () => { throw new SyntaxError('Unexpected token <'); } });
    await assert.rejects(SyncService.startSession('p', 't'), /Sign in again/);
    global.fetch = async () => ({ ok: false, status: 402, json: async () => ({ ok: false, error: 'This server allows 3 tests' }) });
    await assert.rejects(SyncService.startSession('p', 't'), /This server allows 3 tests/);
    global.fetch = async () => ({ ok: false, status: 502, json: async () => { throw new SyntaxError('Unexpected token <'); } });
    await assert.rejects(SyncService.startSession('p', 't'), /could not start the test \(it answered 502\)/);
  } finally { global.fetch = originalFetch; SyncService._stopAutoFlush(); }
});

test('completeSession succeeds when the backend recovers between retries', async () => {
  mockChromeStore({ backendUrl: 'http://backend', backendApiKey: 'k', sessionState: { sessionId: 's1', actionCount: 0, status: 'recording' } });
  resetService();
  const originalFetch = global.fetch; const echo = echoBackend(); let calls = 0;
  global.fetch = async (url, opts) => { if (url.endsWith('/complete')) return { ok: true, status: 200, json: async () => ({ ok: true }) }; calls++; if (calls <= 2) throw new Error('offline'); return echo(url, opts); };
  try {
    SyncService.queueAction({ actionType: 'click' });
    assert.deepEqual(await SyncService.completeSession({ retryMs: 1 }), { unsent: 0, completed: true });
  } finally { global.fetch = originalFetch; }
});
