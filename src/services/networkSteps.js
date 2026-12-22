// Which step a captured request is shown under in the network panel.
//
// A request carries `anchorStep`: the number of the last step recorded before the request
// started (NetworkCapture.anchorFor). That step can be a check, a wait or an arrival
// (`wait-for-url`), none of which can cause a request. Replay walks back from such a step
// to the interaction before it (`isTriggerStep`, replay/networkAssert.js, mirrored from
// the runner), and the backend rewrites a check's anchor the same way (networkAnchors.js).
// The panel groups by that same trigger step, so what a person sees under "Click Sign in"
// is what a check added there will look at when the test runs.
//
// `stepLog` is { [stepNumber]: { label, actionType } }, kept by the content script for the
// whole recording (storage key `networkStepLog`), so a step of an earlier page still has
// its words after a navigation.
import { isTriggerStep } from '../replay/networkAssert.js';
import { eventTime, shortHost } from './NetworkCapture.js';
import { ordinal } from './stepWords.js';

export const STEP_LOG_DEPTH = 2000;

// The running number of the last step of a recording, for a page that takes it over
// (a page load, a move to another tab). The count kept with the test in storage is the
// number of steps the SERVER has: it lags by the steps still waiting to be sent, and the
// step that makes a page load is nearly always among those. A page that started from it
// numbered its first step with a number an earlier step already had: a request of the new
// page was then listed under that earlier step ("demo products" under "Click “Password”"
// instead of "Click “Sign in”", found 2026-12-18) and the earlier step's words were
// overwritten. The service worker is told every step at once (`workerCount`), and the
// step log is written at once: the highest of the three is the number.
export function resumeCount({ storedCount = 0, workerCount = 0, stepLog = {} } = {}) {
  const logged = Object.keys(stepLog || {}).map(Number).filter(n => Number.isInteger(n) && n > 0);
  const n = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : 0);
  return Math.max(n(storedCount), n(workerCount), logged.length ? Math.max(...logged) : 0);
}

// The trigger step of an anchor: { step, label }. `label` is null when the log has no
// entry for the step (a buffer from before the log existed, or a step older than the log
// keeps); the panel then says "Step N".
export function triggerStepFor(anchorStep, stepLog = {}) {
  let n = Number(anchorStep) || 1;
  // Walk back over steps that only observe (checks, waits, arrivals). Stop at the first
  // step that can cause a request, at a step the log does not know, or at step 1.
  while (n > 1 && stepLog[n] && !isTriggerStep({ actionType: stepLog[n].actionType })) n--;
  const entry = stepLog[n];
  return { step: n, label: entry?.label || null };
}

function pageKey(event) {
  const address = event.pageUrl || event.url;
  if (!address) return '';
  try { return event.pageUrl ? `${shortHost(address)}${new URL(address).pathname}` : shortHost(address); } catch { return shortHost(address); }
}

// Two steps that read the same ("Click “Add to cart”" twice) are told apart by which one
// they are among the steps of the whole recording that read so: "(1st)", "(2nd)". Counted
// over the recording, not over the groups shown, so a filter never renumbers them.
// Null when the words are unique (or unknown).
export function repeatOf(step, label, stepLog = {}) {
  if (!label) return null;
  const same = Object.keys(stepLog).map(Number).filter(n => Number.isFinite(n) && stepLog[n]?.label === label && isTriggerStep({ actionType: stepLog[n].actionType })).sort((a, b) => a - b);
  if (same.length < 2) return null;
  const at = same.indexOf(step);
  return at === -1 ? null : at + 1;
}

// Groups in step order, each with its requests in the order they started:
// [{ step, label, repeat, pages: [string], items: [event] }]. A response that arrives
// late is still listed under the step that started the request.
export function groupByStep(events = [], stepLog = {}) {
  const groups = new Map();
  for (const e of events) {
    const { step, label } = triggerStepFor(e.anchorStep, stepLog);
    let g = groups.get(step);
    if (!g) { g = { step, label, repeat: repeatOf(step, label, stepLog), pages: [], items: [] }; groups.set(step, g); }
    g.items.push(e);
    const page = pageKey(e);
    if (page && !g.pages.includes(page)) g.pages.push(page);
  }
  const list = [...groups.values()].sort((a, b) => a.step - b.step);
  for (const g of list) g.items.sort((a, b) => eventTime(a) - eventTime(b));
  return list;
}

// The words of a group's header: the step's own description (with "(2nd)" when another
// step reads the same), or its number when unknown.
export function groupTitle(group) {
  if (!group?.label) return `Step ${group?.step ?? 1}`;
  return group.repeat ? `${group.label} (${ordinal(group.repeat)})` : group.label;
}

// "1 message", "12 messages".
export function requestCount(n) {
  return `${n} ${n === 1 ? 'message' : 'messages'}`;
}

// What the check dialog says about when the check runs. One trigger for every selected
// request → its words; several → null (each check follows the step that made its call).
export function sharedTrigger(requests = [], stepLog = {}) {
  let found = null;
  for (const r of requests) {
    const t = triggerStepFor(r.anchorStep, stepLog);
    if (found && found.step !== t.step) return null;
    found = t;
  }
  return found ? { step: found.step, title: groupTitle({ ...found, repeat: repeatOf(found.step, found.label, stepLog) }) } : null;
}

// How long a check waits for its request, in seconds, or null for the usual time (10 s). A
// request that came late after its step comes late in a run too: a chat's answer was
// reported 17.6 s after the question, the check gave up at 10 s and then blamed the only
// request to that address it had seen, which was another one.
// Twice what it took, in steps of 5 s; a run goes on as soon as the request is there.
const USUAL_S = 10, LONGEST_S = 120;
export function waitSecondsFor(requests = []) {
  let longest = 0;
  for (const r of requests) {
    const began = (r._rich === false ? r.startedAt : r.startedAt ?? r.ts) || 0;
    if (!began || !r.anchorCapturedAt || began <= r.anchorCapturedAt) continue;
    longest = Math.max(longest, began - r.anchorCapturedAt + (Number(r.duration) > 0 ? Number(r.duration) : 0));
  }
  const seconds = Math.min(LONGEST_S, Math.ceil((longest * 2) / 5000) * 5);
  return seconds > USUAL_S ? seconds : null;
}
