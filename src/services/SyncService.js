import StorageService from './StorageService.js';
import { backendFetch, responseLike } from './backendFetch.js';

// How many arrival indices are set aside in storage at a time. The counter runs in memory
// (queueAction is synchronous); storage only holds the upper bound of the block in use, so
// a page that dies before its last write still leaves the next page a number above
// everything this one handed out. Gaps between blocks are harmless: only the order counts.
const ARRIVAL_BLOCK = 500;
const ARRIVAL_REFILL_AT = 100;
const BACKOFF_BASE_MS = 1000;
const BACKOFF_MAX_MS = 30_000;
// Stop waits for the queue to drain; a backend that keeps failing must not hold it forever.
const DRAIN_MAX_FAILURES = 4;
const DRAIN_RETRY_MS = 400;
const PENDING_KEY = 'pendingActions';

function newClientId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

/** Pure: how long to wait before retry number `failCount` (1-based). */
export function backoffDelay(failCount) {
  if (failCount <= 0) return 0;
  return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (failCount - 1));
}

/** Pure: an HTTP status that means the stored sign-in no longer works. */
export function isAuthFailure(status) { return status === 401 || status === 403; }

const SyncService = {
  _queue: [],
  _flushing: false,
  _inflight: [],       // the batch a flush has taken off the queue and not yet had answered
  _batchSize: 10,
  _flushIntervalMs: 2000,
  _intervalId: null,
  _failCount: 0,
  _retryAt: 0,         // no automatic flush before this time (backoff after a failure)
  // clientId → resolve(fn) of the promise queueAction returned for that action
  _resolvers: new Map(),
  _sessionId: null,
  _backendUrl: null,
  _apiKey: null,
  // Session-wide arrival counter: next index to hand out, and the bound persisted in
  // sessionState.arrivalReserved.
  _arrivalNext: 0,
  _arrivalLimit: 0,
  _sessionWrites: Promise.resolve(),
  _lastFailure: null,       // { auth, message } of the last failed save; null once one succeeds
  _pendingPersisted: false, // storage holds a copy of unsent actions written by this page
  // "Record into an existing test" (QA_RECORD_INTO): the steps are inserted into a test
  // that already exists, at one position, instead of being appended to a new one. The
  // service worker does the inserting (background/insertSender.js); this queue, the
  // retries and the unload copy work exactly as for a new recording.
  _insert: false,
  onSyncError: null,   // (message, failCount, { auth, status, pending })
  onSyncOk: null,      // () after a flush succeeds again

  // `viewport` ({ width, height }): the size of the page area the recording starts at. The
  // platform keeps it with the test, and a run that names no device replays at that size.
  async startSession(projectId, title, { viewport = null } = {}) {
    this._queue = [];  // Bug 2: discard any leftover items from the previous session
    this._inflight = [];
    this._resolvers = new Map();
    this._insert = false;
    const backendUrl = await StorageService.getBackendUrl();
    const apiKey = await StorageService.getBackendApiKey();
    this._backendUrl = backendUrl;
    this._apiKey = apiKey;
    const res = await backendFetch(`${backendUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ projectId, title, ...(viewport ? { viewport } : {}) }),
    });
    let data = null;
    try { data = await res.json(); } catch { /* not ours, or an error page */ }
    if (!data || !data.ok || !data.session) {
      // The popup shows this as the reason recording did not start.
      const err = new Error(isAuthFailure(res.status) ? 'Your sign-in is no longer accepted. Sign in again from the extension.' : (data && data.error) || `Replayable could not start the test (it answered ${res.status || 'with an error'}).`);
      err.status = res.status;
      throw err;
    }
    this._sessionId = data.session.id;
    this._failCount = 0;
    this._retryAt = 0;
    this._arrivalNext = 0;
    this._arrivalLimit = ARRIVAL_BLOCK;
    this._pendingPersisted = false;
    this._lastFailure = null;
    await StorageService.remove(PENDING_KEY);
    await StorageService.setSessionState({ sessionId: data.session.id, projectId, title, status: 'recording', actionCount: 0, arrivalReserved: this._arrivalLimit });
    this._startAutoFlush();
    return data.session;
  },

  // Adding steps to an existing test (the service worker has set up its position). Same
  // bookkeeping as startSession, without creating a test: `sessionState.mode` says
  // 'insert', so every page of the recording sends its steps the same way.
  async startInsert({ sessionId, projectId = null, title = '' }) {
    this._queue = [];
    this._inflight = [];
    this._resolvers = new Map();
    this._insert = true;
    this._sessionId = sessionId;
    this._backendUrl = await StorageService.getBackendUrl();
    this._apiKey = await StorageService.getBackendApiKey();
    this._failCount = 0;
    this._retryAt = 0;
    this._arrivalNext = 0;
    this._arrivalLimit = ARRIVAL_BLOCK;
    this._pendingPersisted = false;
    this._lastFailure = null;
    await StorageService.remove(PENDING_KEY);
    await StorageService.setSessionState({ sessionId, projectId, title, status: 'recording', mode: 'insert', actionCount: 0, arrivalReserved: this._arrivalLimit });
    this._startAutoFlush();
  },

  setCachedState(sessionId, backendUrl, apiKey, { insert = false } = {}) {
    this._sessionId = sessionId;
    this._backendUrl = backendUrl;
    this._apiKey = apiKey;
    this._insert = !!insert;
  },

  // sessionState is read-modify-written from several places (flush counts, the arrival
  // bound); the writes are chained so one cannot overwrite the other's field.
  _updateSessionState(patch) {
    const run = async () => {
      const state = await StorageService.getSessionState();
      const next = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
      await StorageService.setSessionState(next);
      return next;
    };
    this._sessionWrites = this._sessionWrites.then(run, run);
    return this._sessionWrites;
  },

  // On a page load during a recording, before anything is queued: continue the arrival
  // counter above everything earlier pages used, and take back the actions the previous
  // page could not confirm as sent (its unload batch). Sending one of those twice is
  // safe: the backend ignores a clientId it already stored.
  async resumeSession(sessionState) {
    const state = sessionState || await StorageService.getSessionState();
    this._arrivalNext = Math.max(this._arrivalNext, Number(state?.arrivalReserved) || 0);
    this._arrivalLimit = this._arrivalNext + ARRIVAL_BLOCK;
    await this._updateSessionState({ arrivalReserved: this._arrivalLimit });
    let pending = null;
    try { pending = await StorageService.get(PENDING_KEY); } catch { pending = null; }
    if (pending && pending.sessionId === state?.sessionId && Array.isArray(pending.actions) && pending.actions.length) {
      const known = new Set(this._queue.map(a => a.clientId));
      const leftovers = pending.actions.filter(a => a && a.clientId && !known.has(a.clientId));
      this._queue.unshift(...leftovers);
      this._pendingPersisted = true; // cleared by the flush that gets them through
      return leftovers.length;
    }
    if (pending) await StorageService.remove(PENDING_KEY); // another session's leftovers
    return 0;
  },

  _nextArrivalIndex() {
    const index = this._arrivalNext++;
    if (this._arrivalLimit - this._arrivalNext < ARRIVAL_REFILL_AT) {
      this._arrivalLimit = this._arrivalNext + ARRIVAL_BLOCK;
      this._updateSessionState({ arrivalReserved: this._arrivalLimit }).catch(() => {});
    }
    return index;
  },

  _send(actions, { backendUrl = this._backendUrl, sessionId = this._sessionId, apiKey = this._apiKey } = {}) {
    if (this._insert) return this._sendInsert(actions, sessionId);
    return backendFetch(`${backendUrl}/api/sessions/${sessionId}/actions`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ actions }),
      keepalive: true,
      // Lets the service worker take confirmed actions out of the stored unload copy.
      confirmsPending: true,
    });
  },

  // Insert mode: the service worker inserts the batch one step at a time and answers like
  // PUT /actions does ({ ok, inserted, actions: [{ id, sequence, clientId, arrivalIndex }] }),
  // so the rest of this service cannot tell the difference. It also takes the confirmed
  // steps out of the stored unload copy, as BACKEND_FETCH does for a normal batch.
  async _sendInsert(actions, sessionId = this._sessionId) {
    let r = null;
    try { r = await chrome.runtime.sendMessage({ type: 'INSERT_ACTIONS', sessionId, actions }); }
    catch (err) { throw new TypeError(`Failed to fetch: ${err?.message || err}`); }
    if (!r) throw new TypeError('Failed to fetch: no response from the service worker');
    const body = r.ok ? { ok: true, inserted: r.inserted, actions: r.actions || [] } : { ok: false, error: r.error || 'The steps could not be added to the test' };
    return responseLike({ ok: !!r.ok, status: r.status ?? (r.ok ? 200 : 500), text: JSON.stringify(body) });
  },

  // Anything but a 2xx with `ok` not false is a failed save: the caller keeps the batch.
  async _readSaveResponse(res) {
    let data = null;
    try { data = await res.json(); } catch { /* no body (tests, older backend) */ }
    if (!res.ok || data?.ok === false) {
      const err = new Error(data?.error || `Backend returned ${res.status || 'an error'}`);
      err.status = res.status;
      throw err;
    }
    return data;
  },

  // The page is going away. The unsent actions (and a batch still in flight) are written
  // to storage first, then sent; an action leaves storage only when the backend confirms
  // it (the service worker does that, since this page is usually gone by then). Whatever
  // is still stored when the next page loads is re-queued there (resumeSession).
  flushSync() {
    if (!this._sessionId || !this._backendUrl) return;
    const unsent = this._queue.splice(0);
    const all = [...this._inflight, ...unsent];
    if (!all.length) return;
    this._pendingPersisted = true;
    const persisted = StorageService.set(PENDING_KEY, { sessionId: this._sessionId, actions: all }).catch(() => {});
    if (!unsent.length) return;
    // In batches: one oversized keepalive request would be refused outright.
    const chunks = [];
    for (let i = 0; i < unsent.length; i += this._batchSize) chunks.push(unsent.slice(i, i + this._batchSize));
    Promise.all(chunks.map(async (chunk) => this._settle(chunk, await this._readSaveResponse(await this._send(chunk)))))
      .then(async () => {
        await persisted;
        if (this._queue.length === 0 && this._inflight.length === 0) { this._pendingPersisted = false; await StorageService.remove(PENDING_KEY); }
      })
      .catch(() => {
        // The page survived (a download link, a cancelled leave) and the send failed:
        // back on the queue for the normal retry. Already-stored ones are ignored by clientId.
        const queued = new Set(this._queue.map(a => a.clientId));
        this._queue.unshift(...unsent.filter(a => !queued.has(a.clientId)));
      });
  },

  // Resolves with { id, sequence } once the backend has stored the action, or null when
  // the backend answered without ids (older server) — never rejects: a failed batch is
  // re-queued and the promise waits for the retry.
  // The action is stamped here, once: `clientId` makes a re-sent action a no-op on the
  // backend, `arrivalIndex` is its place in the whole session's arrival order.
  queueAction(action) {
    if (!action.clientId) action.clientId = newClientId();
    if (action.arrivalIndex == null) action.arrivalIndex = this._nextArrivalIndex();
    const saved = new Promise(resolve => this._resolvers.set(action.clientId, resolve));
    this._queue.push(action);
    if (this._queue.length >= this._batchSize) this._flush();
    return saved;
  },

  // Hand each action of a stored batch the id the backend gave it. The response lists
  // every action with the clientId (and arrivalIndex) it was sent with.
  _settle(batch, data) {
    const rows = data?.actions || [];
    const byClientId = new Map(rows.filter(a => a.clientId).map(a => [a.clientId, a]));
    const byIndex = new Map(rows.map(a => [a.arrivalIndex, a]));
    for (const action of batch) {
      const resolve = this._resolvers.get(action.clientId);
      if (!resolve) continue;
      this._resolvers.delete(action.clientId);
      const row = byClientId.get(action.clientId) || byIndex.get(action.arrivalIndex);
      resolve(row ? { id: row.id, sequence: row.sequence } : null);
    }
  },

  // `force` ignores the backoff (Stop, and tests).
  async _flush({ force = false } = {}) {
    if (this._flushing || this._queue.length === 0) return;
    if (!force && this._retryAt && Date.now() < this._retryAt) return;
    this._flushing = true;
    const batch = this._queue.splice(0, this._batchSize);
    this._inflight = batch;
    try {
      // Bug 3: storage reads are inside try so _flushing is always cleared in finally
      const state = await StorageService.getSessionState();
      const backendUrl = await StorageService.getBackendUrl();
      const apiKey = await StorageService.getBackendApiKey();
      this._apiKey = apiKey; // a new sign-in during the recording is picked up by the unload path too
      const res = await this._send(batch, { backendUrl, sessionId: state.sessionId, apiKey });
      const data = await this._readSaveResponse(res);
      this._settle(batch, data);
      // `inserted` leaves out actions the backend already had (a re-send after an unload).
      const added = typeof data?.inserted === 'number' ? data.inserted : batch.length;
      await this._updateSessionState(s => ({ actionCount: (s.actionCount || 0) + added }));
      const recovered = this._failCount > 0;
      this._lastFailure = null;
      this._failCount = 0;
      this._retryAt = 0;
      this._inflight = [];
      if (this._pendingPersisted) {
        // The stored copy shrinks to what is still unsent, and goes when nothing is.
        if (this._queue.length) await StorageService.set(PENDING_KEY, { sessionId: state.sessionId, actions: [...this._queue] });
        else { this._pendingPersisted = false; await StorageService.remove(PENDING_KEY); }
      }
      if (recovered && this.onSyncOk) this.onSyncOk();
    } catch (err) {
      // The same objects go back to the front: they keep their clientId and arrivalIndex,
      // so the retry is the same request.
      this._inflight = [];
      this._queue.unshift(...batch);
      this._failCount++;
      this._lastFailure = { auth: isAuthFailure(err.status), message: err.message };
      this._retryAt = Date.now() + backoffDelay(this._failCount);
      if (this.onSyncError) this.onSyncError(err.message, this._failCount, { auth: isAuthFailure(err.status), status: err.status ?? null, pending: this._queue.length });
    } finally {
      this._flushing = false;
    }
  },

  _startAutoFlush() {
    if (this._intervalId) return;
    this._intervalId = setInterval(() => this._flush(), this._flushIntervalMs);
  },

  _stopAutoFlush() {
    if (this._intervalId) { clearInterval(this._intervalId); this._intervalId = null; }
  },

  // Stop. Resolves { unsent, completed, kept, auth }.
  // Saved and closed: { unsent: 0, completed: true }; the queue and the stored copy are gone.
  // Anything else is `kept: true` and NOTHING is thrown away: the steps the backend still
  // does not have after the bounded retries stay on the queue, a copy of them is in storage
  // (so a page load or a closed tab does not lose them either), the session is left open
  // and the background retries go on. The caller keeps the recording open and offers
  // "Retry save", which calls this again. `auth` says the sign-in was refused.
  async completeSession({ retryMs = DRAIN_RETRY_MS } = {}) {
    this._stopAutoFlush();
    // Bug 1: wait for any in-flight flush, then drain the entire queue (not just one batch)
    while (this._flushing) await new Promise(r => setTimeout(r, 50));
    let failures = 0;
    while (this._queue.length > 0 && failures < DRAIN_MAX_FAILURES) {
      const before = this._failCount;
      await this._flush({ force: true });
      if (this._failCount > before) { failures++; if (failures < DRAIN_MAX_FAILURES) await new Promise(r => setTimeout(r, retryMs * failures)); }
    }
    const unsent = this._queue.length;
    const state = await StorageService.getSessionState();
    if (unsent > 0) return this._keepOpen(state, unsent);
    // Steps added to an existing test: every one is in it, and the test itself was never
    // reopened, so there is nothing to complete (completing would refilter the test).
    if (this._insert) {
      this._lastFailure = null;
      this._pendingPersisted = false;
      await StorageService.remove(PENDING_KEY);
      await this._updateSessionState({ status: 'completed', unsentCount: 0 });
      return { unsent: 0, completed: true };
    }
    const backendUrl = await StorageService.getBackendUrl();
    const apiKey = await StorageService.getBackendApiKey();
    // Headers the browser added on its own while recording (bot-protection bypass and the
    // like) go to the project so every run sends them too. Asked for before the service
    // worker clears its recording state.
    let requestHeadersByHost = {};
    try { requestHeadersByHost = (await chrome.runtime.sendMessage({ type: 'GET_CAPTURED_HEADERS' }))?.headersByHost || {}; } catch { /* no SW in tests */ }
    let completed = true;
    let status = null;
    try {
      const res = await backendFetch(`${backendUrl}/api/sessions/${state.sessionId}/complete`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(Object.keys(requestHeadersByHost).length ? { requestHeadersByHost } : {}),
      });
      status = res.status ?? null;
      if (res.ok === false) completed = false;
    } catch { completed = false; }
    if (!completed) {
      this._lastFailure = isAuthFailure(status) ? { auth: true, message: 'sign-in refused' } : null;
      return this._keepOpen(state, 0);
    }
    this._lastFailure = null;
    this._pendingPersisted = false;
    await StorageService.remove(PENDING_KEY);
    await this._updateSessionState({ status: 'completed', unsentCount: 0 });
    return { unsent: 0, completed: true };
  },

  // The recording moves to another tab (the test opened one, or the person went back to
  // an earlier one). This page sends what it has; whatever the backend still does not
  // have is left in storage, exactly where a page that unloads leaves it, and the tab
  // that takes over re-queues it (resumeSession). Nothing stays queued here: two tabs
  // must never both be sending for one recording. Resolves with the number left in storage.
  async handOff() {
    this._stopAutoFlush();
    while (this._flushing) await new Promise(r => setTimeout(r, 50));
    let failures = 0;
    while (this._queue.length > 0 && failures < 2) {
      const before = this._failCount;
      await this._flush({ force: true });
      if (this._failCount > before) failures++;
    }
    const left = this._queue.splice(0);
    if (left.length) {
      try { await StorageService.set(PENDING_KEY, { sessionId: this._sessionId, actions: left }); } catch { /* lost only if storage itself fails */ }
    }
    this._pendingPersisted = false;
    await this._sessionWrites.catch(() => {});
    return left.length;
  },

  async _keepOpen(state, unsent) {
    if (unsent > 0) {
      this._pendingPersisted = true;
      try { await StorageService.set(PENDING_KEY, { sessionId: state.sessionId, actions: [...this._queue] }); } catch { /* the queue still holds them */ }
    }
    await this._updateSessionState({ unsentCount: unsent });
    this._startAutoFlush();
    return { unsent, completed: false, kept: true, auth: !!(this._lastFailure && this._lastFailure.auth) };
  },

  // Undo, for a step the backend does not have yet: taken off the queue, never sent.
  // Returns false when it is no longer there (sent, or being sent right now); the caller
  // then deletes it on the backend once its save has answered.
  removeQueued(clientId) {
    const at = this._queue.findIndex(a => a.clientId === clientId);
    if (at === -1) return false;
    this._queue.splice(at, 1);
    const resolve = this._resolvers.get(clientId);
    if (resolve) { this._resolvers.delete(clientId); resolve(null); }
    if (this._pendingPersisted) {
      const actions = [...this._inflight, ...this._queue];
      (actions.length ? StorageService.set(PENDING_KEY, { sessionId: this._sessionId, actions }) : StorageService.remove(PENDING_KEY)).catch?.(() => {});
    }
    return true;
  },

  // A saved step was deleted on the backend (undo): the stored count follows.
  noteActionDeleted() {
    return this._updateSessionState(s => ({ actionCount: Math.max(0, (s.actionCount || 0) - 1) })).catch(() => {});
  },

  pendingCount() { return this._queue.length + this._inflight.length; },

  // Create a project from the popup. The backend enforces the plan's project cap and
  // answers 403 CAP_REACHED; the error is surfaced with its code so the popup can offer
  // the Plan page.
  async createProject({ name, description = '' }) {
    const backendUrl = await StorageService.getBackendUrl();
    const apiKey = await StorageService.getBackendApiKey();
    const res = await backendFetch(`${backendUrl}/api/projects`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ name: String(name || '').trim(), description: String(description || '').trim() || undefined }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) { const err = new Error(data.error || `Could not create the project (HTTP ${res.status})`); err.code = data.code; throw err; }
    return data.project;
  },
  async fetchProjects() {
    const backendUrl = await StorageService.getBackendUrl();
    const apiKey = await StorageService.getBackendApiKey();
    const res = await backendFetch(`${backendUrl}/api/projects`, { headers: { Authorization: `Bearer ${apiKey}` } });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error);
    return data.projects;
  },
  // The popup's launcher: a project's tests with their last run (GET /api/sessions), and
  // one test with its steps (GET /api/sessions/:id) for the live list while recording.
  async fetchSessions(projectId) {
    const backendUrl = await StorageService.getBackendUrl();
    const apiKey = await StorageService.getBackendApiKey();
    const res = await backendFetch(`${backendUrl}/api/sessions?projectId=${encodeURIComponent(projectId)}`, { headers: { Authorization: `Bearer ${apiKey}` } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || `Could not load the tests (HTTP ${res.status})`);
    return data.sessions || [];
  },
  async fetchSession(sessionId) {
    const backendUrl = await StorageService.getBackendUrl();
    const apiKey = await StorageService.getBackendApiKey();
    const res = await backendFetch(`${backendUrl}/api/sessions/${encodeURIComponent(sessionId)}`, { headers: { Authorization: `Bearer ${apiKey}` } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || `Could not load the test (HTTP ${res.status})`);
    return { session: data.session, actions: data.actions || [] };
  },
};
export default SyncService;
