// Back and Forward pressed in the browser while recording, on a site that changes its
// pages without loading them (a "single-page" site: the address changes, the document
// stays). Nothing was recorded for it, so a test in which the person went back to the
// product list replayed the next click on the wrong page (usability review, 2026-12-06).
//
// What is known for certain, without any new permission, from the page's own Navigation
// API (window.navigation, readable from the content script):
//   - `navigate` says a move in the history is about to happen (`navigationType:
//     'traverse'`), where it leads (`destination.index` against `currentEntry.index`: back
//     or forward, and how many entries), whether the document stays (`destination
//     .sameDocument`) and whether the PERSON asked for it through the browser
//     (`userInitiated`: the Back button, its keyboard shortcut, a mouse button, a swipe)
//     or the page did (`history.back()` behind a button of the site);
//   - `currententrychange` says it happened.
// Recorded, as the `history` step both replay engines already have ("Go back" / "Go
// forward"): a move the person asked for, inside the same document, once it has happened.
// Not recorded here:
//   - the page's own history.back(): the click on the site's button is the step, and the
//     replay's click makes the page go back by itself;
//   - a browser without the Navigation API: nothing is guessed.
//
// A move to ANOTHER document (a site whose pages load: Back from a product's page to the
// list) is a page load, and was recorded as "Go to <address>": the test then opened the
// list by its address where the person had pressed Back (third review round, 2026-12-07).
// Two documents know parts of it, and neither needs a new permission:
//   - the page being LEFT hears the same `navigate` event (`destination.sameDocument:
//     false`) and hands what it says to the service worker (`leavingMove`: back or
//     forward, how many entries, who asked), which keeps it for the page that loads;
//   - the page that LOADED knows how it came to be shown: `navigation.activation`
//     (`navigationType: 'traverse'`, the entry it came `from` against its own).
// `decideLoadedMove` joins them with what the service worker saw of the load (the
// browser's own "forward_back" mark) and says: a "Go back" / "Go forward" step, the effect
// of the step before it (the site's own back button: no such step), or nothing known
// (the load is recorded as it always was).
export const MAX_MOVES = 5;   // one press of Back held down can jump several entries

// Pure. `event`: the `navigate` event; `fromIndex`: navigation.currentEntry.index when it
// fires. → { value: 'back' | 'forward', times, key } or null.
export function decideHistoryMove(event, fromIndex) {
  if (!event || event.navigationType !== 'traverse' || event.userInitiated !== true) return null;
  const to = event.destination;
  if (!to || to.sameDocument !== true) return null;
  if (fromIndex == null || to.index == null) return null;
  const a = Number(fromIndex), b = Number(to.index);
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0 || a === b) return null;
  return { value: b < a ? 'back' : 'forward', times: Math.min(Math.abs(b - a), MAX_MOVES), key: to.key ?? null };
}

// Watches `win.navigation`; calls onMove({ value, times }) after the move has happened.
// Returns a function that stops watching (a no-op where the API is missing).
export function watchHistoryMoves(win, onMove) {
  const nav = win && win.navigation;
  if (!nav || typeof nav.addEventListener !== 'function') return () => {};
  let pending = null;
  const onNavigate = (e) => {
    let index = null;
    try { index = nav.currentEntry ? nav.currentEntry.index : null; } catch { index = null; }
    pending = decideHistoryMove(e, index);
  };
  const onChange = (e) => {
    const move = pending;
    pending = null;
    if (!move || (e && e.navigationType && e.navigationType !== 'traverse')) return;
    let key = null;
    try { key = nav.currentEntry ? nav.currentEntry.key : null; } catch { key = null; }
    if (move.key != null && key != null && key !== move.key) return;   // it ended somewhere else: not guessed
    try { onMove({ value: move.value, times: move.times }); } catch { /* the recorder's own failure must not reach the page */ }
  };
  nav.addEventListener('navigate', onNavigate);
  nav.addEventListener('currententrychange', onChange);
  return () => { nav.removeEventListener('navigate', onNavigate); nav.removeEventListener('currententrychange', onChange); };
}

// ── A move that loads another document ──
// In the page being left. Pure. → { value, times, key, userInitiated } for a move in the
// history that leaves this document, or null. Told to the service worker as it is: who
// asked (`userInitiated`) is known here and nowhere else.
export function leavingMove(event, fromIndex) {
  if (!event || event.navigationType !== 'traverse') return null;
  const to = event.destination;
  if (!to || to.sameDocument !== false) return null;
  const a = Number(fromIndex), b = Number(to.index);
  const known = fromIndex != null && to.index != null && Number.isInteger(a) && Number.isInteger(b) && a >= 0 && b >= 0 && a !== b;
  return { value: known ? (b < a ? 'back' : 'forward') : null, times: known ? Math.min(Math.abs(b - a), MAX_MOVES) : null, key: to.key ?? null, userInitiated: event.userInitiated === true };
}
// Watches for it; calls onLeaving(move) the moment the page is told. → a function that stops.
export function watchLeaving(win, onLeaving) {
  const nav = win && win.navigation;
  if (!nav || typeof nav.addEventListener !== 'function') return () => {};
  const onNavigate = (e) => {
    let index = null;
    try { index = nav.currentEntry ? nav.currentEntry.index : null; } catch { index = null; }
    let move = null;
    try { move = leavingMove(e, index); } catch { move = null; }
    if (move) { try { onLeaving(move); } catch { /* the recorder's own failure must not reach the page */ } }
  };
  nav.addEventListener('navigate', onNavigate);
  return () => nav.removeEventListener('navigate', onNavigate);
}

// How long before the load a click or key step still counts as what caused the move, when
// the page that was left said nothing (it had no recorder listening).
export const JUST_BEFORE_MS = 1500;
const entryIndex = (e) => { const n = e == null ? null : Number(e.index); return n != null && Number.isInteger(n) && n >= 0 ? n : null; };

// In the page that loaded. Pure.
//   activation        window.navigation.activation ({ navigationType, from, entry }) or null
//   currentEntry      window.navigation.currentEntry
//   navigation        what the service worker saw of this load ({ transitionQualifiers,
//                     timeStamp, leaving }), `leaving` being what the page before said
//   lastInteractionAt when the last click / key / fill step was recorded
// → { kind: 'history', value: 'back' | 'forward', times }   the person pressed Back / Forward
//   { kind: 'effect' }    the step before made the page go back (the site's own button)
//   null                  not a move in the history, or it cannot be told: as before
export function decideLoadedMove({ activation = null, currentEntry = null, navigation = null, lastInteractionAt = null } = {}) {
  // Both the browser (the load's "forward_back" mark) and the page (how it was activated) say so.
  if (!navigation || !(navigation.transitionQualifiers || []).includes('forward_back')) return null;
  if (!activation || activation.navigationType !== 'traverse') return null;
  const to = activation.entry || currentEntry || null;
  const toKey = to && to.key != null ? to.key : null;
  const said = navigation.leaving && typeof navigation.leaving === 'object' ? navigation.leaving : null;
  // What the page before said counts only when it spoke of the entry this page is.
  const leaving = said && (said.key == null || toKey == null || said.key === toKey) ? said : null;
  const a = entryIndex(activation.from), b = entryIndex(to);
  let value = null, times = null;
  if (a != null && b != null && a !== b) { value = b < a ? 'back' : 'forward'; times = Math.min(Math.abs(b - a), MAX_MOVES); }
  else if (leaving && (leaving.value === 'back' || leaving.value === 'forward')) { value = leaving.value; times = Math.max(1, Math.min(Number(leaving.times) || 1, MAX_MOVES)); }
  else return null;   // which way is not known (the page before was another site's)
  if (leaving) return leaving.userInitiated === true ? { kind: 'history', value, times } : { kind: 'effect' };
  // Nothing was heard from the page before. A click or a key step recorded just before the
  // move made it: the click is the step, and its replay makes the page go back by itself.
  const at = Number(navigation.timeStamp) || 0, last = Number(lastInteractionAt) || 0;
  if (last && at && at - last >= -100 && at - last <= JUST_BEFORE_MS) return { kind: 'effect' };
  return { kind: 'history', value, times };
}
