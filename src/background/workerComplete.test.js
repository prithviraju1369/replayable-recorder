import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completeFromWorker, createCaptureListeners } from './workerComplete.js';

function memoryStorage(initial) {
  const store = { ...initial };
  return {
    store,
    get: async (keys) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(k => [k, store[k]])),
    set: async (obj) => { Object.assign(store, JSON.parse(JSON.stringify(obj))); },
    remove: async (keys) => { for (const k of Array.isArray(keys) ? keys : [keys]) delete store[k]; },
  };
}
const acts = (n) => Array.from({ length: n }, (_, i) => ({ clientId: `c${i}`, actionType: 'click' }));

test('sends the stored steps in batches, completes the session and clears the stored copy', async () => {
  const storage = memoryStorage({ backendApiKey: 'k', sessionState: { sessionId: 's1', status: 'recording', actionCount: 5 }, pendingActions: { sessionId: 's1', actions: acts(12) } });
  const calls = [];
  const fetchBackend = async (req) => { calls.push(req); return { ok: true, status: 200, text: JSON.stringify(req.url.endsWith('/actions') ? { ok: true, inserted: JSON.parse(req.body).actions.length } : { ok: true }) }; };
  const r = await completeFromWorker({ storage, fetchBackend, backend: 'https://b', capturedHeaders: { 'a.test': { 'x-bypass': '1' } } });
  assert.deepEqual(r, { unsent: 0, completed: true });
  assert.deepEqual(calls.map(c => c.url), ['https://b/api/sessions/s1/actions', 'https://b/api/sessions/s1/actions', 'https://b/api/sessions/s1/complete']);
  assert.equal(JSON.parse(calls[0].body).actions.length, 10);
  assert.deepEqual(JSON.parse(calls[2].body), { requestHeadersByHost: { 'a.test': { 'x-bypass': '1' } } });
  assert.equal(calls[0].headers.Authorization, 'Bearer k');
  assert.equal(storage.store.pendingActions, undefined);
  assert.equal(storage.store.sessionState.status, 'completed');
  assert.equal(storage.store.sessionState.actionCount, 17);
});

test('a backend that cannot be reached loses nothing: the steps stay and the session is unsaved', async () => {
  const storage = memoryStorage({ backendApiKey: 'k', sessionState: { sessionId: 's1', status: 'recording', actionCount: 0 }, pendingActions: { sessionId: 's1', actions: acts(3) } });
  const r = await completeFromWorker({ storage, fetchBackend: async () => { throw new TypeError('Failed to fetch'); }, backend: 'https://b' });
  assert.deepEqual(r, { unsent: 3, completed: false, auth: false });
  assert.equal(storage.store.pendingActions.actions.length, 3);
  assert.equal(storage.store.sessionState.status, 'unsaved');
  assert.equal(storage.store.sessionState.unsentCount, 3);
  // The retry gets them through.
  const again = await completeFromWorker({ storage, fetchBackend: async () => ({ ok: true, status: 200, text: '{"ok":true}' }), backend: 'https://b' });
  assert.deepEqual(again, { unsent: 0, completed: true });
  assert.equal(storage.store.sessionState.status, 'completed');
  assert.equal(storage.store.pendingActions, undefined);
});

test('a refused sign-in is reported as such; a partial send keeps only what is left', async () => {
  const storage = memoryStorage({ backendApiKey: 'old', sessionState: { sessionId: 's1', status: 'paused', actionCount: 0 }, pendingActions: { sessionId: 's1', actions: acts(15) } });
  let n = 0;
  const fetchBackend = async () => (++n === 1 ? { ok: true, status: 200, text: '{"ok":true}' } : { ok: false, status: 401, text: '{"ok":false,"error":"expired"}' });
  const r = await completeFromWorker({ storage, fetchBackend, backend: 'https://b' });
  assert.deepEqual(r, { unsent: 5, completed: false, auth: true });
  assert.deepEqual(storage.store.pendingActions.actions.map(a => a.clientId), ['c10', 'c11', 'c12', 'c13', 'c14']);
});

test('steps saved but the session not closed: unsaved with nothing unsent', async () => {
  const storage = memoryStorage({ backendApiKey: 'k', sessionState: { sessionId: 's1', status: 'recording', actionCount: 2 } });
  const r = await completeFromWorker({ storage, fetchBackend: async () => ({ ok: false, status: 500, text: '' }), backend: 'https://b' });
  assert.deepEqual(r, { unsent: 0, completed: false, auth: false });
  assert.equal(storage.store.sessionState.status, 'unsaved');
});

test('nothing to do for a finished session, and another session\'s leftovers are not sent', async () => {
  const done = memoryStorage({ sessionState: { sessionId: 's1', status: 'completed' } });
  assert.equal((await completeFromWorker({ storage: done, fetchBackend: async () => assert.fail('no call expected'), backend: 'https://b' })).nothingToDo, true);
  const other = memoryStorage({ backendApiKey: 'k', sessionState: { sessionId: 's2', status: 'recording' }, pendingActions: { sessionId: 's1', actions: acts(2) } });
  const urls = [];
  await completeFromWorker({ storage: other, fetchBackend: async (req) => { urls.push(req.url); return { ok: true, status: 200, text: '{"ok":true}' }; }, backend: 'https://b' });
  assert.deepEqual(urls, ['https://b/api/sessions/s2/complete']);
});

function fakeEvent() {
  const registered = [];
  return { registered, addListener: (handler, filter, extra) => registered.push({ handler, filter, extra }), removeListener: (handler) => { const i = registered.findIndex(r => r.handler === handler); if (i >= 0) registered.splice(i, 1); } };
}

test('capture listeners: none while idle, one tab while capturing, gone afterwards', () => {
  const completed = fakeEvent(), headers = fakeEvent();
  const onCompleted = () => {}, onHeaders = () => {};
  const capture = createCaptureListeners([
    { event: completed, handler: onCompleted, filter: { urls: ['<all_urls>'], types: ['xmlhttprequest'] } },
    { event: headers, handler: onHeaders, filter: { urls: ['<all_urls>'] }, extra: ['requestHeaders'] },
  ]);
  assert.equal(completed.registered.length, 0);
  capture.sync(null);
  assert.equal(completed.registered.length, 0);
  capture.sync(7);
  assert.deepEqual(completed.registered[0].filter, { urls: ['<all_urls>'], types: ['xmlhttprequest'], tabId: 7 });
  assert.deepEqual(headers.registered[0].extra, ['requestHeaders']);
  capture.sync(7);
  assert.equal(completed.registered.length, 1, 'no second registration for the same tab');
  capture.sync(9);
  assert.equal(completed.registered.length, 1);
  assert.equal(completed.registered[0].filter.tabId, 9, 'a replay that moved to another tab follows it');
  capture.sync(null);
  assert.equal(completed.registered.length, 0);
  assert.equal(headers.registered.length, 0);
  assert.equal(capture.registeredFor(), null);
});
