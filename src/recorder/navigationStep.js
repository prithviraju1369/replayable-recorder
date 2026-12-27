// What a page load is recorded as. One step per load:
// - `navigate` (go to this address) when the user chose the address: typed it, picked a
//   bookmark, reloaded, went back or forward; and for the first step of a session;
// - `wait-for-url` (the flow arrives on this path) when a step on the previous page caused
//   the load: a link clicked, a form submitted, Enter pressed. Replaying an absolute
//   navigate there would skip what the click does and pin the test to recorded ids.
// The service worker supplies the transition from webNavigation.onCommitted and the time
// of the last interaction step (both survive the page load there; the content script that
// recorded the click is gone by the time the next page loads).
import { buildNavigateAction, buildWaitForUrlAction } from './ActionBuilder.js';

export const INTERACTION_WINDOW_MS = 10_000;
// Step kinds that can cause a page load.
export const INTERACTION_TYPES = new Set(['click', 'press', 'fill', 'select', 'check', 'dblclick']);
const USER_TRANSITIONS = new Set(['typed', 'generated', 'auto_bookmark', 'reload', 'keyword', 'keyword_generated', 'start_page']);
const USER_QUALIFIERS = new Set(['forward_back', 'from_address_bar']);

// Pure. navigation: { transitionType, transitionQualifiers, timeStamp } or null when the
// service worker did not see the commit (then nothing says a step caused it → navigate).
// `stepMadeIt`: the move in the history that loaded this page was made by the step before it
// (the site's own back button calls history.back(): recorder/historyMoves.js
// decideLoadedMove). The browser marks such a load "forward_back" like the person's own
// Back, but it is that step's effect, like the load after a link: the flow arrives here.
export function decideNavigationKind({ navigation = null, lastInteractionAt = null, isFirstStep = false, now = Date.now(), stepMadeIt = false } = {}) {
  if (isFirstStep || !navigation) return 'navigate';
  // For a move in the history the browser repeats how that entry was FIRST reached (a typed
  // address stays "typed"): it says nothing about this load, so it is not asked then.
  const moved = stepMadeIt && (navigation.transitionQualifiers || []).includes('forward_back');
  if (!moved && USER_TRANSITIONS.has(navigation.transitionType)) return 'navigate';
  if ((navigation.transitionQualifiers || []).some(q => USER_QUALIFIERS.has(q) && !(moved && q === 'forward_back'))) return 'navigate';
  const at = Number(navigation.timeStamp) || now;
  if (lastInteractionAt && at - lastInteractionAt <= INTERACTION_WINDOW_MS) return 'wait-for-url';
  return 'navigate';
}

// Does a load that a step caused need a step of its own? An ordinary click on a link gave
// three steps: "Click “next”", "Arrive on /catalogue/page-2.html", "Wait 2 seconds" (third
// look, 2026-12-07): the person did one thing. Both replay engines wait for the page a
// click, a key or a submit loads (the runner's navigationSettleFor watches 3 s for it), so
// a load that came QUICKLY after its step is that step's effect and nothing more is
// written. Only a load that took longer than the engines watch keeps its `wait-for-url`:
// without it the next step could act on the page that is about to go away. That one is
// worded as the recorder's own ("Wait for the page … to open", stepWords.js), never as
// something the person did. The settling "wait 2 seconds" is no longer written at all:
// every step that loads a page waits for the load itself.
export const QUICK_LOAD_MS = 2000;
export function loadNeedsStep({ kind, navigation = null, lastInteractionAt = null } = {}) {
  if (kind !== 'wait-for-url') return true;
  const at = Number(navigation?.timeStamp) || 0, last = Number(lastInteractionAt) || 0;
  if (!at || !last) return true;   // when it came is not known: as before
  return at - last > QUICK_LOAD_MS;
}

// The step itself. A server redirect commits once, on the final address, which is the one
// recorded; the step is stamped at the commit so the page's own first requests sort after it.
export function buildNavigationStep({ url, navigation = null, lastInteractionAt = null, isFirstStep = false, now = Date.now(), stepMadeIt = false } = {}) {
  const kind = decideNavigationKind({ navigation, lastInteractionAt, isFirstStep, now, stepMadeIt });
  const committedAt = Math.round(Number(navigation?.timeStamp)) || now;
  // Never before the step that caused it (a prerendered page commits ahead of the click
  // that shows it), never in the future.
  const capturedAt = Math.min(now, Math.max(committedAt, (Number(lastInteractionAt) || 0) + 1));
  const target = navigation?.url || url;
  if (kind === 'wait-for-url') return buildWaitForUrlAction(target, capturedAt);
  return buildNavigateAction(target, capturedAt, { reload: isReload({ navigation, isFirstStep }) });
}

// "Go back" / "Go forward" for a page that loaded because the person pressed Back or Forward
// in the browser (`move`: decideLoadedMove's { value, times }): one `history` step per entry
// moved, stamped like the load itself. Both replay engines have the step.
export function buildHistorySteps({ url, move, navigation = null, lastInteractionAt = null, now = Date.now() } = {}) {
  const committedAt = Math.round(Number(navigation?.timeStamp)) || now;
  const times = Math.max(1, Number(move?.times) || 1);
  const first = Math.min(now, Math.max(committedAt, (Number(lastInteractionAt) || 0) + 1));
  return Array.from({ length: times }, (_, i) => ({ sequence: 0, actionType: 'history', url, locatorType: null, locatorValues: [], inputType: null, value: move?.value === 'forward' ? 'forward' : 'back', visualCheckData: null, capturedAt: first + i }));
}

// Is the page a recording goes on at another one than where it was paused? Unknown = no.
export function resumedElsewhere(pausedUrl, url) {
  return typeof pausedUrl === 'string' && /^https?:/.test(pausedUrl) && /^https?:/.test(String(url || '')) && pausedUrl !== url;
}

// The person loaded the page they were on again (the reload button, F5, "Reload" in the
// menu): never the first step, which opens the page whatever Chrome calls the load.
export function isReload({ navigation = null, isFirstStep = false } = {}) {
  return !isFirstStep && navigation?.transitionType === 'reload';
}
