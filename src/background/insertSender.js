// "Record into an existing test" (QA_RECORD_INTO from the dashboard): every step recorded
// is inserted into that test at one position, POST /api/sessions/:id/actions/insert
// { afterSequence, action }, with `afterSequence` moving past each step inserted so the
// steps land in the order they were made.
//
// This runs in the service worker, not the page: an insert depends on the answer to the
// one before it (the new step's number), and a page that navigates mid-request would lose
// that answer, so the next page would insert at a stale position. The worker outlives the
// page, sends one insert at a time (a promise chain) and keeps its position in storage
// (`insertState`), so a worker that is restarted carries on where it was.
//
// The insert endpoint has no client id of its own, so re-sends are made harmless here:
// `sent` maps each action's clientId to the row it became, and an action sent again (a
// page that unloaded before it heard back, a retried batch) is answered with that row.
export const INSERT_STATE_KEY = 'insertState';
const MAX_SENT = 500;

// What an inserted step is sent with: the action as the recorder queued it. `sequence` is
// the page's own counter and means nothing to the test; the server numbers the step.
export function insertBody(afterSequence, action) {
  const { sequence, ...rest } = action || {};
  return { afterSequence, action: rest };
}

export function newInsertState({ sessionId, afterSequence, testName = '' }) {
  const after = Math.max(0, Math.floor(Number(afterSequence) || 0));
  return { sessionId: String(sessionId), testName: String(testName || ''), startAfter: after, afterSequence: after, sent: {}, order: [] };
}

// The steps this recording added, as a range of step numbers for the test page
// (`/sessions/:id?added=first-last`), or null when it added none.
export function addedRange(st) {
  if (!st || !(st.afterSequence > st.startAfter)) return null;
  return { first: st.startAfter + 1, last: st.afterSequence };
}

// storage: chrome.storage.local-like { get(keys), set(obj), remove(key) }
// fetchBackend: performBackendFetch-like ({ url, method, headers, body }) → { ok, status, text }
// auth(): Promise<{ backend, token }>
export function createInsertSender({ storage, fetchBackend, auth }) {
  let chain = Promise.resolve();
  const load = async () => (await storage.get(INSERT_STATE_KEY))?.[INSERT_STATE_KEY] || null;
  const save = (st) => storage.set({ [INSERT_STATE_KEY]: st });

  async function sendNow(sessionId, actions) {
    const st = await load();
    if (!st || st.sessionId !== String(sessionId)) return { ok: false, status: 409, error: 'This recording is no longer adding steps to that test' };
    const { backend, token } = await auth();
    const out = [];
    let inserted = 0;
    for (const action of actions || []) {
      const key = action && action.clientId ? String(action.clientId) : null;
      const known = key ? st.sent[key] : null;
      if (known) { out.push({ id: known.id, sequence: known.sequence, actionType: action.actionType, arrivalIndex: action.arrivalIndex ?? null, clientId: key }); continue; }
      let r = null;
      try {
        r = await fetchBackend({
          url: `${backend}/api/sessions/${encodeURIComponent(st.sessionId)}/actions/insert`, method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify(insertBody(st.afterSequence, action)),
        });
      } catch (err) { return { ok: false, status: 0, error: String(err?.message || err), inserted, actions: out }; }
      let data = null;
      try { data = JSON.parse(r.text || '{}'); } catch { data = null; }
      const row = data && data.action;
      if (!r.ok || !data || data.ok === false || !row) return { ok: false, status: r.status, error: (data && data.error) || `Replayable answered ${r.status}`, inserted, actions: out };
      const seq = Number(row.sequence);
      st.afterSequence = Number.isFinite(seq) ? seq : st.afterSequence + 1;
      if (key) {
        st.sent[key] = { id: row.id, sequence: st.afterSequence };
        st.order.push(key);
        while (st.order.length > MAX_SENT) delete st.sent[st.order.shift()];
      }
      inserted++;
      await save(st);
      out.push({ id: row.id, sequence: st.afterSequence, actionType: action.actionType, arrivalIndex: action.arrivalIndex ?? null, clientId: key });
    }
    return { ok: true, status: 200, inserted, actions: out };
  }

  // A step this recording inserted was taken back (Undo): the steps after it moved up one,
  // and so does the position the next one goes to.
  async function removedNow(sequence) {
    const st = await load();
    const seq = Number(sequence);
    if (!st || !Number.isFinite(seq)) return { ok: false };
    if (seq <= st.afterSequence) st.afterSequence = Math.max(st.startAfter, st.afterSequence - 1);
    for (const k of Object.keys(st.sent)) {
      if (st.sent[k].sequence === seq) { delete st.sent[k]; st.order = st.order.filter(o => o !== k); }
      else if (st.sent[k].sequence > seq) st.sent[k].sequence -= 1;
    }
    await save(st);
    return { ok: true, afterSequence: st.afterSequence };
  }

  const queued = (fn) => { const run = chain.then(fn, fn); chain = run.catch(() => {}); return run; };
  return {
    send: (sessionId, actions) => queued(() => sendNow(sessionId, actions)),
    removed: (sequence) => queued(() => removedNow(sequence)),
    state: () => queued(load),
    idle: () => chain,
  };
}
