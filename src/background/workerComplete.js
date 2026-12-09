// Finishing a recording from the service worker, for when no page can do it: the recorded
// tab was closed, or its content script no longer answers. The page's unload handler has
// stored what it could not confirm as `pendingActions` (SyncService.flushSync); this sends
// that, then completes the session. When the backend cannot be reached nothing is thrown
// away: the stored steps stay, the session is marked `unsaved`, and the popup offers
// "Retry save" (which calls this again).
const BATCH = 10;

export async function completeFromWorker({ storage, fetchBackend, backend, capturedHeaders = {} }) {
  const { sessionState, pendingActions, backendApiKey } = await storage.get(['sessionState', 'pendingActions', 'backendApiKey']);
  if (!sessionState?.sessionId || sessionState.status === 'completed' || sessionState.status === 'idle') return { unsent: 0, completed: true, nothingToDo: true };
  const id = sessionState.sessionId;
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${backendApiKey}` };
  const ok = (r) => { if (!r || !r.ok) return false; try { return JSON.parse(r.text || '{}').ok !== false; } catch { return true; } };
  let left = pendingActions && pendingActions.sessionId === id && Array.isArray(pendingActions.actions) ? pendingActions.actions.filter(a => a && a.clientId) : [];
  let added = 0;
  let auth = false;
  while (left.length) {
    const batch = left.slice(0, BATCH);
    let r = null;
    try { r = await fetchBackend({ url: `${backend}/api/sessions/${id}/actions`, method: 'PUT', headers, body: JSON.stringify({ actions: batch }) }); } catch { r = null; }
    if (!ok(r)) { auth = !!r && (r.status === 401 || r.status === 403); break; }
    try { const data = JSON.parse(r.text || '{}'); added += typeof data.inserted === 'number' ? data.inserted : batch.length; } catch { added += batch.length; }
    left = left.slice(batch.length);
    if (left.length) await storage.set({ pendingActions: { sessionId: id, actions: left } });
    else await storage.remove('pendingActions');
  }
  const actionCount = (sessionState.actionCount || 0) + added;
  if (left.length) {
    await storage.set({ sessionState: { ...sessionState, status: 'unsaved', actionCount, unsentCount: left.length } });
    return { unsent: left.length, completed: false, auth };
  }
  let r = null;
  try { r = await fetchBackend({ url: `${backend}/api/sessions/${id}/complete`, method: 'PUT', headers, body: JSON.stringify(Object.keys(capturedHeaders || {}).length ? { requestHeadersByHost: capturedHeaders } : {}) }); } catch { r = null; }
  if (!ok(r)) {
    await storage.set({ sessionState: { ...sessionState, status: 'unsaved', actionCount, unsentCount: 0 } });
    return { unsent: 0, completed: false, auth: !!r && (r.status === 401 || r.status === 403) };
  }
  await storage.set({ sessionState: { ...sessionState, status: 'completed', actionCount, unsentCount: 0 } });
  return { unsent: 0, completed: true };
}

// webRequest listeners exist only while something is being captured, and only for the
// tab being captured (the recorded tab, or the tab a test replays in). Chrome calls a
// webRequest listener for every request of every tab it is registered for; registered
// without a tab at all times, that was the whole browser's traffic waking this worker.
// `listeners`: [{ event, handler, filter, extra }]; `sync(tabId)` (re)registers them for
// that tab, `sync(null)` removes them.
export function createCaptureListeners(listeners) {
  let registeredFor = null;
  const remove = () => { for (const l of listeners) { try { l.event.removeListener(l.handler); } catch { /* not registered */ } } registeredFor = null; };
  return {
    sync(tabId) {
      const want = tabId == null ? null : tabId;
      if (want === registeredFor) return;
      remove();
      if (want == null) return;
      for (const l of listeners) {
        const filter = { ...l.filter, tabId: want };
        if (l.extra) l.event.addListener(l.handler, filter, l.extra); else l.event.addListener(l.handler, filter);
      }
      registeredFor = want;
    },
    registeredFor: () => registeredFor,
  };
}
