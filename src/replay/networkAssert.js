// Network checks evaluated by the extension when a run replays in the user's own browser
// ("Run in this browser"). Mirrors runner/src/engine/assertHandlers.js (window selection,
// occurrence, candidate pre-filter, failure messages) so a check gives the same verdict
// here as on a worker. The per-rule vocabulary comes from networkChecks.js, which the
// network panel's builder also uses, so the live preview and the run agree.
import { resolveSubject, applyOp, asText, globToRegex, compareCount } from '../services/networkChecks.js';
import { withOtherSiteNote } from './otherSite.js';

export { globToRegex };
export const NETWORK_ASSERT_TIMEOUT_MS = 10_000;
export const NETWORK_NOT_CALLED_GRACE_MS = 1_500;
const BODY_PREVIEW = 4000;

// Steps without a recorded type (older timelines) count as anchorable.
export function isAnchorableStep(actionType) {
  return !actionType || !/^(assert-|visual-check$|spacing-check$|remember$)/.test(actionType);
}
// A step that can cause network requests: an interaction or a real navigation.
export function isTriggerStep(step) {
  if (!step || !isAnchorableStep(step.actionType)) return false;
  // A wait, a wait-for-url, a dialog answer and a downloaded file observe what an earlier
  // step caused; an API step's request is the test's own, not the page's.
  if (['wait', 'wait-for-url', 'dialog', 'download', 'api-call', 'force-response', 'set-offline', 'db-query', 'condition', 'email'].includes(step.actionType)) return false;
  if (step.actionType === 'navigate' && step.noop) return false;
  return true;
}

// Same rules as the runner's stepWindowFor: an explicit anchor that is a wait or a no-op
// navigate walks back to the interaction before it; without an anchor the last trigger
// step before the check is used. 'strict'/'page-load' bound the window at endTs + 2 s.
export function stepWindowFor(assertionSequence, timeline, spec) {
  if (!Array.isArray(timeline) || timeline.length === 0) return { startTs: 0, endTs: null };
  const windowMode = spec?.windowMode ?? 'since';
  let anchor;
  if (windowMode === 'page-load') {
    anchor = timeline.find(s => s.actionType === 'navigate');
    if (!anchor) return { startTs: 0, endTs: null };
  } else if (spec?.anchorStep != null) {
    anchor = timeline.find(s => s.sequence === spec.anchorStep);
    if (anchor && !isTriggerStep(anchor)) anchor = timeline.filter(s => s.sequence < anchor.sequence && isTriggerStep(s)).at(-1) || anchor;
  }
  if (!anchor) {
    anchor = timeline.filter(s => s.sequence < assertionSequence && isTriggerStep(s)).at(-1)
      || timeline.filter(s => s.sequence < assertionSequence && isAnchorableStep(s.actionType)).at(-1);
  }
  if (!anchor) return { startTs: 0, endTs: null, anchorSequence: null, anchorType: null };
  const info = { anchorSequence: anchor.sequence, anchorType: anchor.actionType };
  if (windowMode === 'strict' || windowMode === 'page-load') return { startTs: anchor.startTs, endTs: anchor.endTs != null ? anchor.endTs + 2000 : null, ...info };
  return { startTs: anchor.startTs, endTs: null, ...info };
}

// Older recordings used `jsonpath` on a body check and `headerName` on a header check.
function normalizeCheck(raw) {
  const check = { ...raw };
  if (check.jsonpath && !check.path) check.path = check.jsonpath;
  if (check.headerName && !check.name) check.name = check.headerName;
  return check;
}

function evaluateCheck(raw, event) {
  const check = normalizeCheck(raw);
  const { field, op, value, path } = check;
  const name = check.name;
  // A `warnOnly` rule reports a miss as a warning instead of failing the step.
  const soften = (r) => (!r.passed && check.warnOnly ? { ...r, passed: true, warned: true } : r);
  try {
    const subject = resolveSubject(check, event);
    const negative = ['notExists', 'isEmpty', 'notEquals', 'notContains'].includes(op);
    if (subject.message && !negative) return soften({ passed: false, field, op, path, name, expected: value, actual: undefined, message: subject.message });
    const { passed, message } = applyOp(op, subject, value);
    const actual = subject.found ? asText(subject.actual) : undefined;
    return soften({ passed, field, op, path, name, expected: value, actual, ...(message ? { message } : {}) });
  } catch (err) {
    return soften({ passed: false, field, op, path, name, expected: value, actual: undefined, message: err.message });
  }
}

export function evaluateSpec(spec, event) {
  if (Array.isArray(spec.checks) && spec.checks.length > 0) return spec.checks.map(c => evaluateCheck(c, event));
  const results = [];
  if (spec.expectedStatus != null) {
    const actual = String(event.status ?? '');
    results.push({ passed: actual === String(spec.expectedStatus), field: 'status', op: 'equals', expected: String(spec.expectedStatus), actual });
  }
  if (spec.requestBodyContains) {
    const actual = event.requestBody ?? '';
    results.push({ passed: actual.includes(spec.requestBodyContains), field: 'requestBody', op: 'contains', expected: spec.requestBodyContains, actual });
  }
  if (spec.responseBodyContains) {
    const actual = event.responseBody ?? '';
    results.push({ passed: actual.includes(spec.responseBodyContains), field: 'responseBody', op: 'contains', expected: spec.responseBodyContains, actual });
  }
  return results;
}

export function describeCandidate(c, checkResults) {
  return {
    method: c.method, url: c.url, ...(c.finalUrl ? { finalUrl: c.finalUrl } : {}), status: c.status ?? null, duration: c.duration ?? null,
    requestBody: typeof c.requestBody === 'string' ? c.requestBody.slice(0, BODY_PREVIEW) : null,
    responseBody: typeof c.responseBody === 'string' ? c.responseBody.slice(0, BODY_PREVIEW) : null,
    ...(c.responseBodyTruncated ? { responseBodyTruncated: true } : {}), ...(c.responseBodyStreaming ? { responseBodyStreaming: true } : {}),
    requestHeaders: c.requestHeaders ?? null, responseHeaders: c.responseHeaders ?? null,
    checkResults: checkResults ?? null,
  };
}

// Warnings a passing check still carries: rules marked warn-only that missed, and other
// matching calls in the window that would not have passed (first-passing can hide those).
export function collectWarnings(spec, results, checkable, passingIndex) {
  const warnings = [];
  for (const r of results || []) if (r.warned) warnings.push(`${r.field}${r.path ? ` ${r.path}` : r.name ? ` "${r.name}"` : ''}[${r.op}] missed (warn only): expected ${JSON.stringify(r.expected)}, got ${JSON.stringify(r.actual)}${r.message ? ` (${r.message})` : ''}`);
  // Another call that was answered with an error, which the first passing one would hide. One that only says
  // something else is another message to the same address (analytics, GraphQL): nothing is wrong with it.
  if (checkable && checkable.length > 1 && passingIndex != null) {
    const failing = checkable.filter((c, i) => i !== passingIndex && Number(c.status) >= 400 && !evaluateSpec(spec, c).every(r => r.passed));
    if (failing.length) warnings.push(`${failing.length} of ${checkable.length} matching call(s) did not pass; the check passed on call #${passingIndex + 1}`);
  }
  return warnings;
}

export function parseSpec(value) {
  if (!value) throw new Error('This check does not say what the page should send or receive');
  try { return JSON.parse(value); } catch { throw new Error('The settings of this check cannot be read (its value is not valid JSON)'); }
}

const trim = (s, n) => (String(s).length <= n ? String(s) : String(s).slice(0, n) + '…');
// A request is placed by when it STARTED: the interceptor's timeStamp, or the start the
// service worker saw for a webRequest-only row (its `ts` is the completion time).
const tsOf = (e) => e.startedAt ?? e.timeStamp ?? e.ts ?? e.capturedAt ?? 0;
// A redirected call is matched by the URL the page asked for or the one it ended up at.
const urlMatches = (re, e) => re.test(e.url) || (e.finalUrl != null && re.test(e.finalUrl));

function fail(message, details, final = false) { return Object.assign(new Error(message), { details, ...(final ? { final: true } : {}) }); }

// One evaluation pass. Throws (with `details` for the dashboard) when the check fails.
export function evaluateNetworkRequestOnce(spec, sequence, networkLog, timeline) {
  const win = stepWindowFor(sequence, timeline, spec);
  const inWindow = (networkLog || []).filter(e => tsOf(e) >= win.startTs && (win.endTs == null || tsOf(e) <= win.endTs));
  const urlRegex = globToRegex(spec.urlPattern);
  const candidates = inWindow.filter(e => urlMatches(urlRegex, e) && (!spec.method || e.method === spec.method));
  // How many calls the step made. Too few may still arrive (retried by the caller); too
  // many is final.
  if (spec.expectedCalls && typeof spec.expectedCalls === 'object') {
    const { op = 'equals', value } = spec.expectedCalls;
    if (!compareCount(op, candidates.length, value)) {
      const tooMany = candidates.length > Number(value);
      throw fail(`Expected ${op === 'gte' ? 'at least' : op === 'lte' ? 'at most' : 'exactly'} ${value} call(s) to network:${spec.urlPattern}, saw ${candidates.length}`,
        { kind: 'network', urlPattern: spec.urlPattern, callCount: candidates.length, expectedCalls: { op, value }, candidates: candidates.map(c => describeCandidate(c, null)) }, tooMany && op !== 'gte');
    }
  }
  if (candidates.length === 0) {
    const windowDesc = win.anchorSequence != null ? `since step ${win.anchorSequence} (${win.anchorType})` : 'since the start of the run';
    const summary = inWindow.length === 0
      ? `no XHR/fetch requests happened ${windowDesc}`
      : `saw ${inWindow.length} request(s) ${windowDesc}, none matched URL/method: ` + inWindow.slice(0, 5).map(e => `${e.method} ${e.status ?? 'ERR'} ${trim(e.url, 80)}`).join('; ');
    throw fail(`Expected network:${spec.urlPattern} — ${summary}`, { kind: 'network', urlPattern: spec.urlPattern, window: windowDesc, seen: inWindow.slice(0, 20).map(e => ({ method: e.method, url: e.url, status: e.status ?? null })), candidates: [] });
  }
  let ordered = candidates;
  if (spec.occurrence !== 'all' && spec.occurrence != null) {
    const sorted = [...candidates].sort((a, b) => tsOf(a) - tsOf(b));
    const idx = spec.occurrence > 0 ? spec.occurrence - 1 : sorted.length + spec.occurrence;
    if (idx < 0 || idx >= sorted.length) throw fail(`Expected occurrence ${spec.occurrence} of network:${spec.urlPattern} but only ${sorted.length} call(s) matched`, { kind: 'network', urlPattern: spec.urlPattern, candidates: sorted.map(c => describeCandidate(c, null)) });
    ordered = [sorted[idx]];
  }
  const checksArr = Array.isArray(spec.checks) && spec.checks.length > 0 ? spec.checks : [];
  const needsResponseBody = checksArr.some(c => c.field === 'responseBody') || spec.responseBodyContains != null;
  const needsRequestBody = checksArr.some(c => c.field === 'requestBody') || spec.requestBodyContains != null;
  const needsStatus = checksArr.some(c => c.field === 'status') || spec.expectedStatus != null;
  let checkable = ordered.filter(c => !(needsStatus && c.status == null) && !(needsResponseBody && c.responseBody == null) && !(needsRequestBody && c.requestBody == null));
  if (spec.method === 'WS' && spec.direction) checkable = checkable.filter(c => c.direction === spec.direction);
  if (checkable.length === 0) checkable = ordered;

  const describeFails = (results) => results.filter(r => !r.passed).map(r => `${r.field}[${r.op}]: expected ${JSON.stringify(r.expected)}, got ${JSON.stringify(r.actual)}${r.message ? ` (${r.message})` : ''}`);

  if (spec.occurrence === 'all') {
    const failures = [];
    let last;
    checkable.forEach((c, i) => {
      const results = evaluateSpec(spec, c); last = results;
      if (!results.every(r => r.passed)) failures.push(`  call ${i + 1} (${c.method} ${c.status ?? 'no-status'} ${trim(c.url, 60)}): ${describeFails(results).join('; ')}`);
    });
    if (failures.length) throw fail(`Network assertion (all) failed for ${spec.urlPattern} — ${failures.length}/${checkable.length} call(s) did not pass:\n${failures.join('\n')}`, { kind: 'network', urlPattern: spec.urlPattern, candidates: checkable.map(c => describeCandidate(c, evaluateSpec(spec, c))) });
    const allResults = checkable.map(c => evaluateSpec(spec, c));
    const warnings = allResults.flatMap(r => collectWarnings(spec, r, null, null));
    return { selectorUsed: `network:${spec.urlPattern}`, ...(warnings.length ? { warned: true } : {}), visualComparison: { kind: 'network', checkResults: last, passed: true, allMode: true, count: checkable.length, matched: checkable.map((c, i) => describeCandidate(c, allResults[i])), ...(warnings.length ? { warnings } : {}) } };
  }
  let lastResults;
  const passingIndex = checkable.findIndex(c => { lastResults = evaluateSpec(spec, c); return lastResults.every(r => r.passed); });
  const passing = passingIndex === -1 ? null : checkable[passingIndex];
  if (!passing) {
    const summaries = checkable.map((c, i) => `  candidate ${i + 1} (${c.method} ${c.status ?? 'no-status'} ${trim(c.url, 60)}): ${describeFails(evaluateSpec(spec, c)).join('; ')}`).join('\n');
    throw fail(`Network assertion failed for ${spec.urlPattern} — ${checkable.length} matching request(s) found, none passed:\n${summaries}`, { kind: 'network', urlPattern: spec.urlPattern, candidates: checkable.map(c => describeCandidate(c, evaluateSpec(spec, c))) });
  }
  const warnings = collectWarnings(spec, lastResults, checkable, passingIndex);
  // `spec.remember`: values of the call that passed, kept for later steps as {{NAME}}.
  const kept = rememberFromCall(spec, passing);
  return { selectorUsed: `network:${spec.urlPattern}`, ...(warnings.length ? { warned: true } : {}), ...(kept.names.length ? { remembered: kept.remembered } : {}), visualComparison: { kind: 'network', checkResults: lastResults, passed: true, matched: [describeCandidate(passing, lastResults)], ...(warnings.length ? { warnings, others: checkable.filter((_, i) => i !== passingIndex).map(c => describeCandidate(c, evaluateSpec(spec, c))) } : {}), ...(kept.names.length ? { remembered: kept.remembered } : {}) } };
}

// spec.remember = [{ name, field, path?, headerName? }], the runner's rememberFromCall: a
// value that is not there fails the check, since a later step would run with nothing.
export function rememberFromCall(spec, call) {
  const list = Array.isArray(spec?.remember) ? spec.remember.filter(r => r && /^[A-Z][A-Z0-9_]*$/.test(String(r.name || ''))) : [];
  const remembered = {};
  for (const r of list) {
    const subject = resolveSubject({ field: r.field || 'responseBody', path: r.path, name: r.headerName }, call);
    const value = subject?.actual;
    if (!subject?.found || value == null || value === '') {
      throw fail(`Nothing to remember as ${r.name}: the call to network:${spec.urlPattern} has no ${r.field || 'responseBody'}${r.path ? ` ${r.path}` : r.headerName ? ` “${r.headerName}”` : ''}`, { kind: 'network', urlPattern: spec.urlPattern, candidates: [describeCandidate(call, null)] }, true);
    }
    remembered[r.name] = typeof value === 'object' ? JSON.stringify(value) : String(value);
  }
  return { names: Object.keys(remembered), remembered };
}

// Retries until it passes or `spec.timeoutMs` (default 10 s) elapses; a response can land
// after the previous step's short settle wait.
export async function assertNetworkRequest(action, { getNetworkLog, timeline, pollMs = 250, sleep = (ms) => new Promise(r => setTimeout(r, ms)) }) {
  const spec = parseSpec(action.value);
  const timeoutMs = Number.isFinite(spec.timeoutMs) ? spec.timeoutMs : NETWORK_ASSERT_TIMEOUT_MS;
  const started = Date.now();
  for (;;) {
    try { return evaluateNetworkRequestOnce(spec, action.sequence, getNetworkLog(), timeline); }
    // A message to another site in the background that was not seen: the failure says it may not be sent here (otherSite.js).
    catch (err) { if (err.final || Date.now() - started >= timeoutMs) throw withOtherSiteNote(err, spec); await sleep(pollMs); }
  }
}

export async function assertNetworkNotCalled(action, { getNetworkLog, timeline, graceMs, sleep = (ms) => new Promise(r => setTimeout(r, ms)) }) {
  const spec = parseSpec(action.value);
  const grace = graceMs ?? (Number.isFinite(spec.graceMs) ? spec.graceMs : NETWORK_NOT_CALLED_GRACE_MS);
  if (grace > 0) await sleep(grace);
  const win = stepWindowFor(action.sequence, timeline, spec);
  const inWindow = (getNetworkLog() || []).filter(e => tsOf(e) >= win.startTs && (win.endTs == null || tsOf(e) <= win.endTs));
  const urlRegex = globToRegex(spec.urlPattern);
  const match = inWindow.find(e => urlMatches(urlRegex, e) && (!spec.method || e.method === spec.method));
  if (match) throw fail(`Expected network:${spec.urlPattern} was NOT called, but it was called — ${match.method} ${match.status ?? 'ERR'} ${trim(match.url, 80)}`, { kind: 'network', urlPattern: spec.urlPattern, notCalled: true, candidates: [describeCandidate(match, null)] });
  return { selectorUsed: `not-called:${spec.urlPattern}`, visualComparison: { kind: 'network', notCalled: true, passed: true, seen: inWindow.length } };
}
