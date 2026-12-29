import { parseConditionSpec, unmetConditions, CONDITION_NOT_MET } from './conditions.js';
import { parseApiSpec, resolveApiUrl, apiHeadersFor, apiWords, apiNoAnswerMessage, apiNoAnswerDetails, judgeApiCall, API_BODY_MAX } from './apiCallSpec.js';
import { resolveSubject } from '../services/networkChecks.js';
import { redactBodyText, isSensitiveField, REDACTED_VALUE } from '../recorder/bodyRedaction.js';
import { SENSITIVE_HEADERS } from '../recorder/networkInterceptorHelpers.js';
import { parseDownloadSpec, downloadTimeoutOf, evaluateDownloadRules, downloadFailureMessage, noDownloadMessage, downloadNotCheckedMessage } from './downloadCheck.js';
import { mergeDownloads, DOWNLOAD_MERGE_MS } from '../services/downloadDetect.js';
import { resolveBackend } from '../config.js';
// "Run in this browser": replays a recorded session inside the user's own Chrome, driven
// from the service worker. The backend creates the run and hands back the steps
// (POST /api/sessions/:id/run with execution 'browser'); this module opens a tab, sends
// each DOM step to the content script (stepExecutor.js), handles navigation, waits,
// screenshots and network checks itself, and reports every step to the same results
// endpoints a worker uses. Because the page runs in the user's real browser, the site
// sees the user's cookies, extensions and headers, which is what makes this path pass on
// sites that refuse automated browsers.
//
// The service worker is ephemeral: progress is persisted (`swBrowserRun`) so a restart
// mid-run can be reported as a failed run instead of a run stuck in "running".
import { mayNavigate, hostOf, runHosts } from './runHosts.js';
import { performBackendFetch } from '../services/backendFetch.js';
import { assertNetworkRequest, assertNetworkNotCalled, evaluateSpec } from './networkAssert.js';
import { unresolvedVariable, unresolvedVariableMessage, substituteRemembered } from './variables.js';
import { parsePageSpec, judgePage, pageFailureMessage } from './valueCompare.js';
import { parseListSpec, listPageLimit, LIST_SLOW_PAGE_MS } from './listCheck.js';
import { urlPatternOf, pathMatchesPattern, waitForUrlMessage, WAIT_FOR_URL_TIMEOUT_MS } from './urlPattern.js';
import { SLOW_STEP_MS, normalizeSpeed, pausesAfter } from './replaySpeed.js';
import { STOPPED_REASON, STOPPED_THERE, STOPPED_STEP_MESSAGE, NOT_RUN_MESSAGE } from './replayMessages.js';
import { onlyIfShown, notShownResult } from './onlyIfShown.js';
import { isTurnedOff, turnedOffMessage, TURNED_OFF_DETAILS, withoutTurnedOff } from './turnedOff.js';
import { frameChainOf, pickFrameByUrl, frameNotFoundMessage, FRAME_TIMEOUT_MS, FRAME_URL_GRACE_MS } from './frameMatch.js';
import { parseDialogSpec, dialogLookahead, installDialogOverrides, noDialogMessage, wrongDialogMessage, saysEnough, wrongWordsMessage, DIALOG_WAIT_MS, DIALOG_EVENT, DIALOG_STORAGE_PREFIX } from './dialogs.js';

export const STORAGE_KEY = 'swBrowserRun';
const NAVIGATION_TIMEOUT_MS = 30_000;
const CONTENT_SCRIPT_TIMEOUT_MS = 8_000;
const SETTLE_MS = 1000;           // like the runner's 1 s networkidle wait after a step
const CLICK_NAVIGATION_WAIT_MS = 3000;
const MAX_SCREENSHOT_WIDTH = 1280;
const KEEPALIVE_MS = 20_000;
// How often a run here asks whether somebody stopped it on the platform (the next step's result says it too).
const STILL_WANTED_MS = 5_000;
const MIN_CAPTURE_GAP_MS = 600;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const LIGHT_NAVIGATION_WATCH_MS = 500;
const STEP_TIMEOUT_MS = 15_000;
const ASSERT_TIMEOUT_MS = 10_000;
const NEW_TAB_WAIT_MS = 5000;
const MAX_RESENDS = 4;
// A list check that walks several pages is sent again after every page that LOADS (the
// page takes the step with it; stepExecutor.listCheck goes on from what it noted). It may
// be sent once per page, and has each page's time on top of a step's.
export function resendAllowance(action, stepMs) {
  if (action?.action_type !== 'assert-list') return { resends: MAX_RESENDS, ms: stepMs };
  let pages = 1;
  try { pages = listPageLimit(parseListSpec(action.value)); } catch { pages = 1; }
  return pages <= 1 ? { resends: MAX_RESENDS, ms: stepMs } : { resends: MAX_RESENDS + pages, ms: stepMs + pages * (LIST_SLOW_PAGE_MS + 3000) };
}
// A `navigate` that loads the page although it is open (runner actionHandlers.js LOADS_AGAIN).
export const LOADS_AGAIN = new Set(['reload', 'fresh']);
export const ACTING_KEY = 'swBrowserRunActing'; // written by stepExecutor.markActing

const CONTENT_STEPS = new Set(['click', 'element', 'fill', 'select', 'drag', 'drag-offset', 'scroll', 'press', 'hover', 'dblclick', 'rightclick', 'check', 'upload', 'assert-element-visible', 'assert-element-not-visible', 'assert-element-has', 'assert-accessible', 'remember', 'assert-list', 'assert-compare', 'assert-page-health', 'assert-page', 'condition', 'assert-text-visible', 'assert-text-not-visible', 'assert-storage', 'assert-cookie', 'visual-check', 'spacing-check']);
// Steps that only look at the page: sending them again to a page that navigated under
// them cannot do anything twice.
const REPEAT_SAFE = new Set(['assert-element-visible', 'assert-element-not-visible', 'assert-element-has', 'assert-accessible', 'remember', 'assert-list', 'assert-compare', 'assert-page-health', 'assert-page', 'condition', 'assert-text-visible', 'assert-text-not-visible', 'assert-storage', 'assert-cookie', 'visual-check', 'spacing-check']);
// tabs.sendMessage rejects like this when the page that was to answer went away.
const CHANNEL_CLOSED = /receiving end does not exist|message channel closed|message port closed|context invalidated|back\/forward cache|no answer from the page/i;

// Same split as the runner's navigationSettleFor: a click and Enter may navigate only
// after an API round trip (watch 3 s); dblclick, check and other keys navigate at once
// if at all (watch 0.5 s).
export function navigationSettleFor(action) {
  const type = action.action_type;
  if (type === 'click') return 'full';
  if (type === 'press') return /(^|\+)(Enter|NumpadEnter)$/.test(String(action.value || '').trim()) ? 'full' : 'light';
  if (type === 'dblclick' || type === 'check') return 'light';
  return null;
}

export function createBrowserRunner(deps) {
  const {
    tabs = chrome.tabs, windows = chrome.windows, webNavigation = (typeof chrome !== 'undefined' ? chrome.webNavigation : null), storage = chrome.storage.local, scripting = (typeof chrome !== 'undefined' ? chrome.scripting : null),
    registerInterceptor, unregisterInterceptor, clearNetworkBuffer, getNetworkLog, isRecording,
    captureScreenshot = defaultCaptureScreenshot, backendFetch = performBackendFetch, onProgress = () => {},
    apiFetch = (url, init) => fetch(url, init),   // what an API step is sent with (tests hand in their own)
    // The recorder's own version, said in the run request: the server refuses a step only a newer
    // recorder can do in one sentence that names both versions (replayable stepCode.js recorderNeeds).
    recorderVersion = () => (typeof chrome !== 'undefined' && chrome.runtime?.getManifest ? chrome.runtime.getManifest().version : null),
    // The time zone this browser is in, said in the run request: the days a run makes up for itself
    // ({{TODAY}}, {{TODAY_MINUS_18_YEARS}}) are the days where the browser that runs it is, and the
    // server makes them before the run comes here (replayable lib/generatedValues.js runTimezone).
    browserTimezone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; } },
    timeouts = {},   // tests shorten the waits; production uses the constants above
  } = deps;
  const T = {
    settle: SETTLE_MS, clickNavigation: CLICK_NAVIGATION_WAIT_MS, lightNavigation: LIGHT_NAVIGATION_WATCH_MS, captureGap: MIN_CAPTURE_GAP_MS,
    step: STEP_TIMEOUT_MS, frame: FRAME_TIMEOUT_MS, frameUrlGrace: FRAME_URL_GRACE_MS, assert: ASSERT_TIMEOUT_MS, waitForUrl: WAIT_FOR_URL_TIMEOUT_MS, dialog: DIALOG_WAIT_MS, newTab: NEW_TAB_WAIT_MS, contentScript: CONTENT_SCRIPT_TIMEOUT_MS,
    slowStep: SLOW_STEP_MS, pausedRepeat: 1500, stillWanted: STILL_WANTED_MS,
    ...timeouts,
  };
  let current = null;          // { runId, tabId, sessionId, total, index, startedAt }
  const navWaiters = new Map(); // tabId → resolve() for the next completed navigation

  // The Stop button on the replay banner. The run ends at once: the step in progress is
  // abandoned (reported as failed, since nobody knows how far it got), the steps after it
  // are reported as not run, and the run is failed with the reason. `STOP` is what the
  // step's own promise is raced against, so a 15 s wait does not hold the stop up.
  const STOP = Object.freeze({ stopRun: true });
  // The page is told the run ended the moment Stop takes effect (`tellStopped` in execute),
  // not after every step left has been reported to the platform: with a long test that
  // took many seconds, and the bar said "Stopping the test…" all that time (owner, 2026-12-18).
  let doneTold = false;
  // The platform has the run as stopped (services/stopService.js there): it takes nothing more of it, so
  // nothing more is sent. `stopWords`: who stopped it, as the page says it.
  let endedThere = false;
  let stopWords = STOPPED_REASON;
  function stoppedThere() {
    endedThere = true;
    if (!stopRequested) stopWords = STOPPED_THERE;
    stop();
  }
  // Stop pressed here: the platform is told in one request. One from before that, or a key that may not
  // (a stop is a person's), says no: then every step left is reported as not run, as before.
  async function endThere(runId) {
    if (endedThere) return;
    try { const r = await api(`/api/runs/${runId}/stop`, { method: 'POST' }); if (typeof r.stopped === 'number') endedThere = true; } catch { /* reported step by step */ }
  }
  const NOT_RUN_AT_ONCE = 4;   // "not run" results sent at a time
  let stopRequested = false;
  let stopWaiters = [];
  function stop() {
    if (!current || stopRequested) return !!current;
    stopRequested = true;
    for (const wake of stopWaiters.splice(0)) wake();
    return true;
  }
  function untilStopped() {
    const p = new Promise((_, reject) => { if (stopRequested) reject(STOP); else stopWaiters.push(() => reject(STOP)); });
    p.catch(() => {}); // raced; never an unhandled rejection
    return p;
  }

  // Replay speed (replaySpeed.js). "Slow" sleeps after each step; "step" waits for the
  // banner's "Next step" button (`next()`), telling the tab again every so often because a
  // page that loads while the run waits has lost its banner. Stop ends either wait at once.
  let nextWaiter = null;
  function next() {
    if (!current || !nextWaiter) return false;
    nextWaiter();
    return true;
  }
  async function pauseBetweenSteps(tabId, speed, payload) {
    const stopped = untilStopped().catch(() => {});
    if (speed === 'slow') { await Promise.race([sleep(T.slowStep), stopped]); return; }
    const pressed = new Promise((resolve) => { nextWaiter = resolve; });
    const tell = () => tabs.sendMessage(tabId, { type: 'REPLAY_PAUSED', ...payload }).catch(() => {});
    onProgress({ ...payload, paused: true });
    await tell();
    const again = setInterval(tell, T.pausedRepeat);
    try { await Promise.race([pressed, stopped]); } finally { clearInterval(again); nextWaiter = null; }
  }

  async function persist() { await storage.set({ [STORAGE_KEY]: current }); }
  async function clear() { current = null; await storage.remove(STORAGE_KEY); }

  async function api(path, init = {}) {
    const { backendUrl, backendApiKey } = await storage.get(['backendUrl', 'backendApiKey']);
    const base = resolveBackend(backendUrl);
    const res = await backendFetch({ url: `${base}${path}`, method: init.method || 'GET', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${backendApiKey}` }, body: init.body == null ? null : JSON.stringify(init.body) });
    let data = {};
    try { data = JSON.parse(res.text || '{}'); } catch { /* non-JSON error page */ }
    if (!res.ok || data.ok === false) {
      const err = new Error(data.error || `Backend returned ${res.status}`);
      err.code = data.code; err.status = res.status;
      throw err;
    }
    return data;
  }

  function status() {
    return current ? { runId: current.runId, tabId: current.tabId, sessionId: current.sessionId, index: current.index, total: current.total, startedAt: current.startedAt } : null;
  }

  // Called by the SW's webNavigation.onCompleted listener.
  function noteNavigationCompleted(tabId) {
    const resolve = navWaiters.get(tabId);
    if (resolve) { navWaiters.delete(tabId); resolve(); }
  }

  function waitForNavigation(tabId, timeoutMs = NAVIGATION_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { navWaiters.delete(tabId); reject(new Error(`Page did not finish loading within ${timeoutMs / 1000}s`)); }, timeoutMs);
      navWaiters.set(tabId, () => { clearTimeout(t); resolve(); });
    });
  }

  async function tabInfo(tabId) {
    try { return await tabs.get(tabId); }
    catch { throw Object.assign(new Error('The tab running the test was closed'), { fatal: true }); }
  }

  // The manifest content script attaches at document_idle; after a navigation it may not
  // be listening yet. Poll PING until it answers.
  async function waitForContentScript(tabId, timeoutMs = T.contentScript) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      await tabInfo(tabId);
      try { const r = await tabs.sendMessage(tabId, { type: 'PING' }); if (r?.ok) return; } catch { /* not yet */ }
      if (Date.now() >= deadline) throw new Error('The extension could not attach to the page (is it a chrome:// or store page?)');
      await sleep(150);
    }
  }

  // A click can start a navigation that only begins a moment later (form post, redirect).
  // Give it a short chance, then wait for the load to finish like the runner does.
  async function settleAfterClick(tabId, watchMs = T.clickNavigation, alreadyNavigating = false) {
    const deadline = Date.now() + watchMs;
    let loading = alreadyNavigating;
    while (Date.now() < deadline) {
      const t = await tabInfo(tabId);
      if (t.status === 'loading') { loading = true; break; }
      await sleep(100);
    }
    if (loading) {
      const deadline2 = Date.now() + NAVIGATION_TIMEOUT_MS;
      while (Date.now() < deadline2 && (await tabInfo(tabId)).status !== 'complete') await sleep(150);
      await waitForContentScript(tabId);
    }
    return loading;
  }

  // ── Native dialogs (see dialogs.js) ──────────────────────────────────────────────────
  // Answers for the dialog steps that follow the current step, injected into the page's
  // MAIN world. Every injection gets its own storage slot; the content script's relay
  // writes what the page saw there, so it is still readable after the page navigated.
  let armSeq = 0;
  let stepDialogs = { answers: [], slots: [], consumed: 0 };
  async function seenDialogs() {
    if (!stepDialogs.slots.length) return [];
    const keys = stepDialogs.slots.map(n => `${DIALOG_STORAGE_PREFIX}${n}`);
    const got = await storage.get(keys);
    return keys.flatMap(k => Array.isArray(got?.[k]) ? got[k] : []);
  }
  async function armDialogs(tabId) {
    if (!scripting?.executeScript) return;
    if (await offAgreedSite(tabId).catch(() => null)) return; // nothing is injected into a page outside the agreed sites
    const seen = await seenDialogs().catch(() => []);
    const slot = `${current?.runId ?? 'run'}:${++armSeq}`;
    stepDialogs.slots.push(slot);
    try {
      await scripting.executeScript({ target: { tabId, allFrames: true }, world: 'MAIN', func: installDialogOverrides, args: [stepDialogs.answers.slice(seen.length), slot, DIALOG_EVENT] });
    } catch { /* a page scripts cannot be injected into (chrome://, the store) */ }
  }
  async function beginStepDialogs(tabId, answers, arm = true) {
    const old = stepDialogs.slots.map(n => `${DIALOG_STORAGE_PREFIX}${n}`);
    if (old.length) { try { await storage.remove(old); } catch { /* best effort */ } }
    stepDialogs = { answers, slots: [], consumed: 0 };
    if (arm) await armDialogs(tabId);
  }
  async function expectDialog(action) {
    const spec = parseDialogSpec(action);
    const deadline = Date.now() + T.dialog;
    let got;
    for (;;) {
      got = (await seenDialogs())[stepDialogs.consumed];
      if (got || Date.now() >= deadline) break;
      await sleep(100);
    }
    if (!got) throw new Error(noDialogMessage(spec.type));
    stepDialogs.consumed++;
    const details = { kind: 'dialog', type: got.type, message: got.message, accepted: got.accepted, ...(got.promptText != null ? { promptText: got.promptText } : {}), ...(spec.message && spec.message !== got.message ? { recordedMessage: spec.message } : {}) };
    if (spec.type !== 'any' && got.type !== spec.type) throw Object.assign(new Error(wrongDialogMessage(spec.type, got.type)), { details });
    if (!saysEnough(spec, got.message)) throw Object.assign(new Error(wrongWordsMessage(spec, got.message)), { details });
    return { selectorUsed: null, visualComparison: details };
  }

  // "A file is downloaded" (`download`): the service worker tells of every download it
  // notices on the run's tab (noteDownload); the step takes the next one. This browser
  // cannot read the file itself, so rules about its size and content are said to be not
  // checked (downloadCheck.js), never passed silently.
  const downloadSigns = [];
  let downloadsTaken = 0;
  function noteDownload(download) {
    if (current && download && typeof download.fileName === 'string') downloadSigns.push({ ...download, at: Number(download.at) || Date.now() });
  }
  async function expectDownload(action) {
    const spec = parseDownloadSpec(action.value);
    const timeoutMs = Math.min(downloadTimeoutOf(spec), T.download ?? Infinity);
    const deadline = Date.now() + timeoutMs;
    let got = null;
    for (;;) {
      const merged = mergeDownloads(downloadSigns, DOWNLOAD_MERGE_MS);
      got = merged[downloadsTaken] || null;
      // A sign that just came may be joined by its second one (a link, then the server's
      // answer with the name the browser uses): given a moment.
      if (got && (Date.now() - got.at >= (T.downloadSettle ?? 900) || Date.now() >= deadline)) break;
      if (!got && Date.now() >= deadline) break;
      await sleep(100);
    }
    if (!got) throw new Error(noDownloadMessage(timeoutMs));
    downloadsTaken++;
    const facts = { fileName: got.fileName };
    const results = evaluateDownloadRules(spec, facts);
    const details = { kind: 'download', fileName: got.fileName, size: null, isText: null, results };
    if (!results.every(r => r.passed)) throw Object.assign(new Error(downloadFailureMessage(facts, results)), { details });
    const warning = downloadNotCheckedMessage(results);
    return { selectorUsed: null, visualComparison: details, ...(warning ? { warned: true, warning } : {}) };
  }

  // "Call an API" (`api-call`, apiCallSpec.js): sent from here, the service worker, with
  // the sign-in the person's browser has for that site (`as: 'browser'`) or without
  // cookies. Only to a site the person agreed to before the run (runHosts), and ONLY to
  // that address: a redirect is not followed. The browser would follow it by itself, with
  // the person's sign-in, to wherever the server says, before anything here could look at
  // where that is; and an extension is not shown a redirect's destination to follow it by
  // hand. So the step says that the call was answered with a redirect (the runner, which
  // can check every hop, follows it). Judged by the same rules as the runner.
  async function apiCall(tabId, action) {
    const spec = parseApiSpec(action.value);
    const t = await tabInfo(tabId);
    const url = resolveApiUrl(spec.url, t.url || '');
    if (!mayNavigate(url, current.allowedHosts)) throw new Error(`This run was not agreed to call ${hostOf(url) || 'that address'}: an API step may only call the sites the run was started for`);
    const headers = apiHeadersFor(spec);
    const ts = Date.now();
    let res, text = '', redirected = false;
    try {
      res = await apiFetch(url, { method: spec.method, headers, ...(spec.body != null ? { body: spec.body } : {}), credentials: spec.as === 'plain' ? 'omit' : 'include', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(spec.timeoutMs) });
      if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400 && res.status !== 304)) redirected = true;
      else text = await res.text();
    } catch (err) {
      const reason = err && err.name === 'TimeoutError' ? `no answer within ${Math.round(spec.timeoutMs / 1000)} s` : String(err?.message || err).split('\n')[0];
      throw Object.assign(new Error(apiNoAnswerMessage(spec, reason)), { details: apiNoAnswerDetails(spec) });
    }
    if (redirected) throw Object.assign(new Error(`The call ${apiWords(spec)} was answered with a redirect, which a run in your own browser does not follow: your sign-in would go with it to wherever the server points. Call the address it leads to, or run this test in the cloud, on a computer or from the command line, where each address is checked first`), { details: apiNoAnswerDetails(spec) });
    const endTs = Date.now();
    const truncated = text.length > API_BODY_MAX;
    const call = {
      url, method: spec.method, status: res.status, ts, endTs, duration: endTs - ts,
      requestHeaders: headers, requestBody: spec.body,
      responseHeaders: Object.fromEntries(res.headers.entries()), responseBody: truncated ? text.slice(0, API_BODY_MAX) : text,
      ...(truncated ? { responseBodyTruncated: true } : {}),
    };
    return judgeApiCall(spec, call, { evaluate: evaluateSpec, resolveSubject, tools: { redactBodyText, isSensitiveField, sensitiveHeader: SENSITIVE_HEADERS, REDACTED: REDACTED_VALUE } });
  }

  // wait-for-url and assert-url-contains read the tab's URL from here: it is there
  // whatever the page is doing, including while it navigates.
  async function waitForUrl(tabId, action) {
    const pattern = urlPatternOf(action);
    if (!pattern) throw new Error('This step does not say which page address to wait for');
    const deadline = Date.now() + T.waitForUrl;
    for (;;) {
      const t = await tabInfo(tabId);
      const url = t.url || '';
      if (pathMatchesPattern(pattern, url)) break;
      if (Date.now() >= deadline) throw new Error(waitForUrlMessage(pattern, url));
      await sleep(100);
    }
    const loadDeadline = Math.max(Date.now() + 1000, deadline);
    while (Date.now() < loadDeadline && (await tabInfo(tabId)).status !== 'complete') await sleep(100);
    await waitForContentScript(tabId).catch(() => {});
    return { selectorUsed: `url:${pattern}` };
  }
  async function assertUrlContains(tabId, action) {
    if (!action.value) throw new Error('This check does not say what the page address should contain');
    const deadline = Date.now() + T.assert;
    for (;;) {
      const url = (await tabInfo(tabId)).url || '';
      if (url.includes(action.value)) return { selectorUsed: null };
      if (Date.now() >= deadline) throw new Error(`URL "${url}" does not contain "${action.value}"`);
      await sleep(200);
    }
  }

  // "Page address or title" (assert-page), with the runner's judging (valueCompare.js).
  // A check of the page's text or of a tag in its code is the page's to answer (stepExecutor):
  // the tab has neither.
  function pageCheckReadsText(action) {
    try { return ['text', 'tag'].includes((typeof action.value === 'string' ? JSON.parse(action.value) : action.value)?.what); } catch { return false; }
  }
  async function assertPage(tabId, action) {
    const spec = parsePageSpec(action.value);
    const deadline = Date.now() + T.assert;
    for (;;) {
      const t = await tabInfo(tabId);
      const judged = judgePage(spec, { url: t.url || '', title: t.title || '' });
      const details = { kind: 'page', what: spec.what, op: spec.op, expected: spec.value, actual: judged.actual };
      if (judged.passed) return { selectorUsed: null, visualComparison: details };
      if (Date.now() >= deadline) throw Object.assign(new Error(pageFailureMessage(spec, judged)), { details });
      await sleep(200);
    }
  }

  // Sends a DOM step to the page. When the page navigates under the step the message
  // channel closes and tabs.sendMessage rejects; that used to fail the step. Now:
  //  - the step had noted "acting" (stepExecutor.markActing): it did its work and the
  //    navigation is its effect, so it passed (with the lookup's result from the note);
  //  - otherwise it had not acted, or only looks at the page: wait for the content script
  //    on the new page and send it again, within the step timeout.
  // ── Steps recorded inside an iframe ──────────────────────────────────────────────────
  // The rule is the runner's (replay/frameMatch.js): each hop's selectors are resolved by
  // the parent document's content script; only when they have found no frame for the
  // grace is the recorded address used (the one child frame at that address); this
  // repeats until the timeout, and then the step fails with the reason. Resolves to the
  // id of the frame the step is sent to.
  const frameHellos = new Map(); // token → { tabId, resolve }
  const newToken = () => ((typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
  function waitFrameHello(token, tabId) {
    let resolve; const got = new Promise(r => { resolve = r; });
    frameHellos.set(token, { tabId, resolve });
    const cancel = () => { frameHellos.delete(token); };
    return { cancel, answer: async (ms) => { const id = await Promise.race([got, sleep(ms).then(() => null)]); cancel(); return id; } };
  }
  // Called by the service worker's FRAME_HELLO handler.
  function noteFrameHello(token, tabId, frameId) {
    const waiting = frameHellos.get(token);
    if (waiting && waiting.tabId === tabId) waiting.resolve(frameId);
  }
  async function resolveFrameTarget(tabId, chain) {
    if (!webNavigation?.getAllFrames) throw new Error('This step was recorded inside a frame, which this browser cannot look into');
    const deadline = Date.now() + T.frame;
    let parent = 0;
    for (let i = 0; i < chain.length; i++) {
      const hop = chain[i];
      const hopStart = Date.now();
      let next = null;
      for (;;) {
        if (stopRequested) throw STOP;
        const remaining = deadline - Date.now();
        if (hop.selectors.length && remaining > 0) {
          // The parent document finds the <iframe> by the selectors and posts a one-time
          // token into it; the frame reports the token, which is how its id is learnt
          // (recorder/frameLocator.js).
          const token = newToken();
          const hello = waitFrameHello(token, tabId);
          let r = null;
          try { r = await tabs.sendMessage(tabId, { type: 'FRAME_RESOLVE', selectors: hop.selectors, token, timeoutMs: Math.max(200, Math.min(remaining, T.frameUrlGrace)) }, { frameId: parent }); } catch { r = null; }
          const id = r && r.asked ? await hello.answer(1500) : (hello.cancel(), null);
          if (typeof id === 'number') { next = id; break; }
        }
        if (hop.url && (!hop.selectors.length || Date.now() - hopStart >= T.frameUrlGrace)) {
          let all = [];
          try { all = await webNavigation.getAllFrames({ tabId }) || []; } catch { all = []; }
          const children = all.filter(f => f.parentFrameId === parent && f.frameId !== parent);
          const k = pickFrameByUrl(hop.url, children.map(f => f.url || ''));
          if (k >= 0) { next = children[k].frameId; break; }
        }
        if (Date.now() >= deadline) break;
        await sleep(200);
      }
      if (next == null) throw new Error(frameNotFoundMessage(hop, i, chain.length, T.frame));
      parent = next;
    }
    // The frame's own content script attaches when its document is idle.
    const ready = Date.now() + T.contentScript;
    for (;;) {
      try { const r = await tabs.sendMessage(tabId, { type: 'PING' }, { frameId: parent }); if (r?.ok) break; } catch { /* not yet */ }
      if (Date.now() >= ready) throw new Error('The extension could not attach to the frame this step was recorded in');
      await sleep(150);
    }
    return parent;
  }

  async function sendStep(tabId, action, job, startTime) {
    const chain = frameChainOf(action);
    const stepToken = `${job.runId}:${action.sequence}:${startTime}`;
    const allowance = resendAllowance(action, T.step);
    try { await storage.remove(ACTING_KEY); } catch { /* best effort */ }
    for (let attempt = 0; ; attempt++) {
      let r, failure = null;
      if (stopRequested) throw STOP; // a stopped run delivers nothing more to the page
      // Checked before every delivery, the resends after a navigation included, and once
      // more by the page itself when the step arrives (content/index.js): between this
      // check and the delivery the page can still move.
      const away = await offAgreedSite(tabId);
      if (away) throw offSiteError(away);
      try {
        const message = { type: 'REPLAY_STEP', action, ctx: { projectId: job.projectId, figma: job.figma, stepToken, allowedHosts: current?.allowedHosts ?? null } };
        // A step inside a frame goes to that frame alone; the frame is found again on
        // every delivery (a navigation gives it a new id).
        if (chain) r = await tabs.sendMessage(tabId, { ...message, inFrame: true }, { frameId: await resolveFrameTarget(tabId, chain) });
        else r = await tabs.sendMessage(tabId, message);
      }
      catch (err) { failure = err; }
      if (!failure && r && r.offSite) throw offSiteError(r.host || 'another site');
      if (!failure && !r) failure = new Error('No answer from the page');
      if (!failure) return r;
      if (!CHANNEL_CLOSED.test(String(failure.message || failure))) throw failure;
      let acting = null;
      try { acting = (await storage.get(ACTING_KEY))?.[ACTING_KEY] ?? null; } catch { /* treat as not acted */ }
      try { await tabInfo(tabId); } catch (gone) {
        // The tab itself is gone. When the step had acted and another tab of the test is
        // still open, the step closed its own tab (a popup's "Done" button): it passed, and
        // the run goes on in the tab opened most recently that is still there, as on the
        // runner. Otherwise the run has lost its tab, which is fatal.
        const rest = pages.filter(id => id !== tabId);
        if (acting && acting.token === stepToken && rest.length) return { ok: true, selectorUsed: acting.selectorUsed ?? null, locatorLog: acting.locatorLog ?? null, tabClosed: true };
        throw gone;
      }
      if (!REPEAT_SAFE.has(action.action_type) && acting && acting.token === stepToken) {
        return { ok: true, selectorUsed: acting.selectorUsed ?? null, locatorLog: acting.locatorLog ?? null, navigated: true };
      }
      if (attempt >= allowance.resends || Date.now() - startTime >= allowance.ms) throw new Error('The page kept navigating while the step was running, so it could not be completed');
      await settleAfterClick(tabId, 0, true);
      await armDialogs(tabId);
    }
  }

  // ── Tabs the test itself opens (agent-recorded switch-tab / close-tab) ───────────────
  // The runner indexes context.pages(); here that is the replay tab followed by the tabs
  // opened from it, in opening order.
  let pages = [];
  // The same tabs in the order they opened, closed ones kept in place: a step recorded by
  // the extension names a tab by this number (`tab_ordinal`), which does not shift when
  // another tab closes. Same rule and sentences as the runner's agentHandlers.js.
  let opened = [];
  const onTabCreated = (tab) => {
    if (!current || !tab || pages.includes(tab.id)) return;
    if (pages.includes(tab.openerTabId) || (tab.openerTabId == null && tab.windowId != null && tab.windowId === current.windowId)) { pages.push(tab.id); opened.push(tab.id); }
  };
  function tabSpec(action, type) {
    try { return JSON.parse(action.value || '{}') || {}; } catch { throw new Error(`The settings of this step cannot be read (its value is not valid JSON): ${String(action.value).slice(0, 80)}`); }
  }
  const ordinalIn = (spec) => (Number.isInteger(spec.tab_ordinal) && spec.tab_ordinal >= 0 ? spec.tab_ordinal : null);
  const neverOpened = (kind, ordinal) => new Error(`${kind}: tab ${ordinal + 1} of this test never opened (tabs opened so far: ${opened.length}). The step that opens it did not open a new tab this time`);
  const onTabRemoved = (tabId) => { pages = pages.filter(id => id !== tabId); };
  function tabIndexOf(action, type) {
    let spec;
    try { spec = JSON.parse(action.value || '{}') || {}; } catch { throw new Error(`The settings of this step cannot be read (its value is not valid JSON): ${String(action.value).slice(0, 80)}`); }
    const idx = spec.to_tab_index ?? spec.tab_index;
    if (typeof idx !== 'number' || idx < 0) throw new Error('This step does not say which tab it is about');
    return idx;
  }
  async function showTab(target) {
    await tabs.update(target, { active: true });
    const loadDeadline = Date.now() + 10_000;
    while (Date.now() < loadDeadline && (await tabInfo(target)).status !== 'complete') await sleep(150);
    await waitForContentScript(target).catch(() => {});
    return { selectorUsed: null, tabId: target };
  }
  async function switchTab(action) {
    const ordinal = ordinalIn(tabSpec(action, 'switch-tab'));
    if (ordinal != null) {
      const until = Date.now() + T.newTab;
      while (ordinal >= opened.length && Date.now() < until) await sleep(100);
      const target = opened[ordinal];
      if (target == null) throw neverOpened('switch-tab', ordinal);
      if (!pages.includes(target)) throw new Error(`Tab ${ordinal + 1} of this test has been closed, so the test cannot continue in it`);
      return showTab(target);
    }
    const idx = tabIndexOf(action, 'switch-tab');
    const deadline = Date.now() + T.newTab;
    while (idx >= pages.length && Date.now() < deadline) await sleep(100);
    const target = pages[idx];
    if (target == null) throw new Error(`There is no tab number ${idx + 1} to switch to (open tabs: ${pages.length})`);
    await tabs.update(target, { active: true });
    const loadDeadline = Date.now() + 10_000;
    while (Date.now() < loadDeadline && (await tabInfo(target)).status !== 'complete') await sleep(150);
    await waitForContentScript(target).catch(() => {});
    return { selectorUsed: null, tabId: target };
  }
  async function closeTab(action, tabId) {
    const spec = tabSpec(action, 'close-tab');
    const ordinal = ordinalIn(spec);
    if (ordinal != null) {
      const target = opened[ordinal];
      if (target == null) throw neverOpened('close-tab', ordinal);
      const already = !pages.includes(target);
      if (already && spec.if_open !== true) throw new Error(`Tab ${ordinal + 1} of this test is already closed`);
      const open = pages.filter(id => id !== target);
      if (open.length === 0) throw new Error('This step would close the last open tab');
      if (!already) { pages = open; await tabs.remove(target); }
      const before = opened.slice(0, ordinal).reverse().find(id => open.includes(id));
      const next = tabId !== target && open.includes(tabId) ? tabId : (before ?? open[0]);
      if (next !== tabId) await tabs.update(next, { active: true });
      return { selectorUsed: null, tabId: next };
    }
    const idx = tabIndexOf(action, 'close-tab');
    const target = pages[idx];
    if (target == null) throw new Error(`There is no tab number ${idx + 1} to close (open tabs: ${pages.length})`);
    const remaining = pages.filter(id => id !== target);
    if (remaining.length === 0) throw new Error('This step would close the last open tab');
    pages = remaining;
    await tabs.remove(target);
    const next = remaining.includes(tabId) ? tabId : remaining[Math.min(idx, remaining.length - 1)];
    await tabs.update(next, { active: true });
    return { selectorUsed: null, tabId: next };
  }

  // The run may only act on, and photograph, pages of the sites the user agreed to. A
  // step's own navigation is checked in navigate(); this covers everything else that can
  // move the tab (a link the test clicks, a redirect, a switched tab). A page that is not
  // a web page at all (the blank start tab) has nothing to act on and is let through.
  async function offAgreedSite(tabId) {
    const allowed = current?.allowedHosts;
    if (!Array.isArray(allowed)) return null;
    let url = '';
    try { url = (await tabInfo(tabId)).url || ''; } catch (err) { if (err.fatal) throw err; return null; }
    const host = hostOf(url);
    return host && !allowed.includes(host) ? host : null;
  }
  const offSiteError = (host) => Object.assign(new Error(`The test left the sites you agreed to: the page is now on ${host}. The run does not act on or capture pages there. Record the flow again if it should include that site.`), { offSite: true });

  // `value` 'reload' (a reload the person made) or 'fresh' (an address a test brought from
  // code opens): the page is loaded even when it is the one that is open; the runner's rule.
  async function navigate(tabId, url, value = null) {
    const t = await tabInfo(tabId);
    const strip = (u) => String(u || '').split('#')[0];
    const again = LOADS_AGAIN.has(value);
    if (!mayNavigate(url, current?.allowedHosts ?? null)) throw new Error(`This run is not allowed to open ${String(url).slice(0, 120)}: it is not a web page on a site you agreed to when starting the run.`);
    if (!again && strip(t.url) === strip(url) && strip(url)) return { noop: true };
    const same = (() => { try { return new URL(t.url).href === new URL(url).href; } catch { return t.url === url; } })();
    // Only the part after the "#" differs: the page's own move, with nothing loaded.
    const ownMove = !same && strip(t.url) === strip(url);
    const done = ownMove ? null : waitForNavigation(tabId);
    if (same && typeof tabs.reload === 'function') await tabs.reload(tabId);
    else await tabs.update(tabId, { url });
    if (done) await done; else await sleep(T.settle);
    await waitForContentScript(tabId);
    return { noop: false };
  }

  // "Go back" / "Go forward" in the tab's history, or load the open page again (`history`).
  // A move inside one document loads nothing, so the wait is for the address to change or
  // the load to finish.
  async function goInHistory(tabId, action) {
    if (String(action.value || '').trim() === 'reload') {
      const done = waitForNavigation(tabId);
      await tabs.reload(tabId);
      await done;
      await waitForContentScript(tabId);
      return { selectorUsed: null };
    }
    const forward = String(action.value || '').trim() === 'forward';
    const before = (await tabInfo(tabId)).url || '';
    // Asked of the page itself: Chrome's own Back passes by pages nobody clicked on, and to it a click of
    // the replay is none. Its own is the way for a page no script may run on.
    const moved = scripting?.executeScript ? await scripting.executeScript({ target: { tabId }, func: (f) => { if (f) window.history.forward(); else window.history.back(); return true; }, args: [forward] }).then(() => true, () => false) : false;
    try { if (!moved) await (forward ? tabs.goForward(tabId) : tabs.goBack(tabId)); }
    catch { throw new Error(`There is no page to go ${forward ? 'forward' : 'back'} to`); }
    const deadline = Date.now() + T.step;
    for (;;) {
      const t = await tabInfo(tabId);
      if ((t.url || '') !== before && t.status !== 'loading') break;
      if (Date.now() >= deadline) throw new Error(`There is no page to go ${forward ? 'forward' : 'back'} to`);
      await sleep(100);
    }
    await waitForContentScript(tabId);
    return { selectorUsed: null };
  }

  // A step another test brought into this run (the platform puts a used test's steps in
  // their place) says so on its result: this run has no job the platform could read the
  // step from. A label for the run page; nothing is decided by it.
  // The same for a step's round of a block (`in_block`: the platform unrolls a test's
  // repeats and conditions when it makes the run).
  let fromTests = new Map();
  let inBlocks = new Map();
  let conditions = {};          // whether each `condition` step of this run held, by its key
  async function report(runId, result) {
    if (endedThere) return;
    const from = fromTests.get(result?.sequence), round = inBlocks.get(result?.sequence);
    try { await api(`/api/runs/${runId}/results`, { method: 'PUT', body: { result: from || round ? { ...result, ...(from ? { fromTest: from } : {}), ...(round ? { inBlock: round } : {}) } : result } }); }
    catch (err) { if (err.code !== 'RUN_STOPPED') throw err; stoppedThere(); }
  }

  // Chrome allows two captureVisibleTab calls per second; assertion steps can finish
  // faster than that, so captures are spaced out and retried once on the quota error.
  let lastCaptureAt = 0;
  async function screenshot(tabId) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const wait = T.captureGap - (Date.now() - lastCaptureAt);
      if (wait > 0) await sleep(wait);
      lastCaptureAt = Date.now();
      try {
        const t = await tabInfo(tabId);
        // captureVisibleTab photographs whichever tab is in front in that window, not
        // "our" tab: it must be the run's tab, and on an agreed site, at this very moment.
        if (typeof tabs.query === 'function') {
          const [front] = await tabs.query({ active: true, windowId: t.windowId });
          if (!front || front.id !== tabId) return null;
          const allowed = current?.allowedHosts; const host = hostOf(front.url || '');
          if (Array.isArray(allowed) && host && !allowed.includes(host)) return null;
        }
        return await captureScreenshot(t.windowId);
      } catch (err) {
        if (err.fatal) throw err;
        if (attempt === 0 && /quota/i.test(err.message)) { await sleep(T.captureGap); continue; }
        console.warn('[QA-SW] screenshot skipped:', err.message);
        return null;
      }
    }
    return null;
  }

  async function sendProgress(tabId, payload) {
    onProgress(payload);
    try { await tabs.sendMessage(tabId, { type: 'REPLAY_PROGRESS', ...payload }); } catch { /* page mid-navigation */ }
  }

  async function execute(job, firstTabId, speed = 'normal') {
    const { runId, actions } = job;
    let tabId = firstTabId;   // switch-tab / close-tab continue on another tab
    pages = [tabId]; opened = [tabId];
    try { current.windowId = (await tabs.get(tabId)).windowId; } catch { /* unknown window: opener only */ }
    const timeline = [];
    let hasFailure = false;
    current.total = actions.length;
    // The window this run has, for the run page's header (the page's own size, as the checks measure in it).
    let screen = null;
    try { const t = await tabs.get(tabId); if (t && t.width > 0 && t.height > 0) screen = { width: Math.round(t.width), height: Math.round(t.height) }; } catch { /* unknown: the header says none */ }
    await api(`/api/runs/${runId}/status`, { method: 'PUT', body: { status: 'running', ...(screen ? { screen } : {}) } });
    let failedStep = null;      // 1-based position of the first step that failed
    let failedError = null;
    let stoppedAt = null;       // index of the first step that was not run
    // Stop took effect: the page says so now. The steps left are reported after it.
    const tellStopped = async () => {
      if (doneTold) return;
      const told = tabs.sendMessage(tabId, { type: 'REPLAY_DONE', failed: true, failedStep, error: stopWords, stopped: true, total: actions.length })
        .then(() => { doneTold = true; }).catch(() => { /* the page is loading: it is told when the run is closed */ });
      await Promise.race([told, sleep(500)]);
    };
    // The steps this run does: a dialog's answer is never armed for a step that is turned off.
    const live = withoutTurnedOff(actions);
    const remembered = {};
    // The dialog steps right after step `at`, with the values the run remembered until now.
    const withRemembered = (steps, at) => steps.map((a, n) => (n > at && a.action_type === 'dialog' ? substituteRemembered(a, remembered) : a));
    // One step's own work, apart from reporting it. Raced against the Stop button.
    const perform = async (action, i, startTime) => {
      let handlerResult;
      // A step that is turned off (turnedOff.js, the runner's rule) is left out: said, never done.
      if (isTurnedOff(action)) return { selectorUsed: null, skipped: true, note: turnedOffMessage(action), visualComparison: { ...TURNED_OFF_DETAILS }, noScreenshot: true };
      // A step of a block whose condition did not hold is not run (conditions.js, the
      // runner's rule). A condition that is itself not run did not hold.
      if (unmetConditions(action, conditions).length) {
        if (action.action_type === 'condition') { try { conditions[parseConditionSpec(action.value).key] = false; } catch { /* nothing to note */ } }
        return { selectorUsed: null, skipped: true, note: CONDITION_NOT_MET, visualComparison: { kind: 'block', skipped: true }, noScreenshot: true };
      }
      // Whatever is still a {{placeholder}} after the backend's substitution is a
      // variable this run does not have: fail the step instead of typing it.
      const missing = unresolvedVariable(action);
      if (missing) throw new Error(unresolvedVariableMessage(missing));
      if (action.action_type !== 'navigate') { const away = await offAgreedSite(tabId); if (away) throw offSiteError(away); }
      // Answers for the dialog steps right after this one are armed before it runs
      // (a navigate arms once its page has loaded).
      // A condition asks nothing itself: what the step before it opened is still for the dialog step to come.
      if (action.action_type !== 'dialog' && action.action_type !== 'condition') await beginStepDialogs(tabId, dialogLookahead(withRemembered(live, live.indexOf(actions[i])), live.indexOf(actions[i])), action.action_type !== 'navigate');
      if (action.action_type === 'navigate') {
        await sendProgress(tabId, { index: i + 1, total: actions.length, actionType: action.action_type });
        handlerResult = await navigate(tabId, action.url, action.value);
        if (!handlerResult.noop) { await armDialogs(tabId); await sleep(T.settle); }
      } else if (action.action_type === 'history') {
        await sendProgress(tabId, { index: i + 1, total: actions.length, actionType: action.action_type });
        handlerResult = await goInHistory(tabId, action);
        await armDialogs(tabId);
        await sleep(T.settle);
      } else if (action.action_type === 'dialog') {
        handlerResult = await expectDialog(action);
      } else if (action.action_type === 'wait-for-url') {
        handlerResult = await waitForUrl(tabId, action);
        await armDialogs(tabId);
      } else if (action.action_type === 'assert-url-contains') {
        handlerResult = await assertUrlContains(tabId, action);
      } else if (action.action_type === 'assert-page' && !pageCheckReadsText(action)) {
        handlerResult = await assertPage(tabId, action);
      } else if (action.action_type === 'download') {
        handlerResult = await expectDownload(action);
      } else if (action.action_type === 'api-call') {
        handlerResult = await apiCall(tabId, action);
      } else if (action.action_type === 'assert-looks-same') {
        // "Looks the same as last time": a picture taken by an extension in the person's own
        // browser (their zoom, their fonts, their window) is not the picture a run takes, so
        // no accepted picture is kept for it. Not pass, not fail: not compared.
        handlerResult = { selectorUsed: null, skipped: true, note: 'Not compared in this run: a run in your own browser takes no screenshot to compare. It is compared in the cloud, on a computer and from the command line.' };
      } else if (action.action_type === 'email') {
        // "Wait for an email": a browser cannot read a mailbox. Not pass, not fail: not done.
        handlerResult = { selectorUsed: null, skipped: true, note: 'Not done in this run: a browser cannot read a mailbox, so no email was waited for and nothing was remembered from one. It is done in the cloud, on a computer and from the command line.' };
      } else if (action.action_type === 'db-query') {
        // "Check the database": a browser cannot reach a database. Not pass, not fail: not done.
        handlerResult = { selectorUsed: null, skipped: true, note: 'Not done in this run: a browser cannot reach a database, so nothing was asked and nothing was remembered from it. It is done in the cloud, on a computer and from the command line.' };
      } else if (action.action_type === 'force-response') {
        // "Force a server's answer": an extension cannot answer a page's request in a
        // server's place (and the person's own browser should get what the site really
        // sends). Not pass, not fail: not done, so the steps after it see the real answers.
        handlerResult = { selectorUsed: null, skipped: true, note: 'Not done in this run: a run in your own browser does not change what a server answers, so the steps after this one get the real answers. It is done in the cloud, on a computer and from the command line.' };
      } else if (action.action_type === 'set-offline') {
        // "Go offline" / "Go back online": an extension cannot take the person's own
        // browser off its network (and should not). Not pass, not fail: not done.
        handlerResult = { selectorUsed: null, skipped: true, note: 'Not done in this run: a run in your own browser cannot take the browser offline. It is done in the cloud, on a computer and from the command line.' };
      } else if (action.action_type === 'storage-snapshot') {
        // Evidence the agent took for its review; nothing to assert on replay (the runner
        // passes it too).
        handlerResult = { selectorUsed: null };
      } else if (action.action_type === 'switch-tab' || action.action_type === 'close-tab') {
        handlerResult = action.action_type === 'switch-tab' ? await switchTab(action) : await closeTab(action, tabId);
        if (stopRequested) throw STOP;
        if (handlerResult.tabId !== tabId) { tabId = handlerResult.tabId; current.tabId = tabId; await persist(); onProgress({ index: i + 1, total: actions.length, tabChanged: true }); }
      } else if (action.action_type === 'browser') {
        handlerResult = await browserStep(action, tabId);
      } else if (action.action_type === 'wait') {
        handlerResult = { selectorUsed: null };
        const ms = Math.max(0, Number(action.value) || 1000);
        for (let left = ms; left > 0 && !stopRequested; left -= 5000) await sleep(Math.min(left, 5000));
      } else if (action.action_type === 'assert-network-request') {
        handlerResult = await assertNetworkRequest(action, { getNetworkLog, timeline });
      } else if (action.action_type === 'assert-network-not-called') {
        handlerResult = await assertNetworkNotCalled(action, { getNetworkLog, timeline });
      } else if (CONTENT_STEPS.has(action.action_type)) {
        if ((action.action_type === 'visual-check' || action.action_type === 'spacing-check') && frameChainOf(action)) throw new Error('Design and spacing checks inside a frame are not supported: the check would measure the page, not the frame');
        await waitForContentScript(tabId);
        await sendProgress(tabId, { index: i + 1, total: actions.length, actionType: action.action_type });
        // "Only if shown" inside a frame that is not there this time: skipped like the element.
        let r = await sendStep(tabId, action, job, startTime).catch((err) => { if (onlyIfShown(action) && frameChainOf(action) && /frame/i.test(String(err?.message))) return notShownResult(); throw err; });
        if (!r.ok && action.action_type === 'visual-check') r = notComparedAtThisWidth(r) || r;
        if (!r.ok) throw Object.assign(new Error(r.error || 'Step failed'), { details: r.details ?? null, visualComparison: r.visualComparison ?? null, locatorLog: r.locatorLog ?? null });
        handlerResult = r;
        // What a `condition` step found decides whether the steps of its block run.
        if (action.action_type === 'condition') { try { conditions[parseConditionSpec(action.value).key] = r.holds === true; } catch { /* its own step said why */ } }
        if (r.tabClosed) {
          pages = pages.filter(id => id !== tabId);
          tabId = [...opened].reverse().find(id => pages.includes(id)) ?? pages[0];
          current.tabId = tabId; await persist(); onProgress({ index: i + 1, total: actions.length, tabChanged: true });
          await tabs.update(tabId, { active: true }).catch(() => {});
        }
        const settle = navigationSettleFor(action);
        // A page that navigated (now, or under the step) gets the remaining answers too.
        if (r.navigated) { await settleAfterClick(tabId, 0, true); await armDialogs(tabId); }
        else if (settle && await settleAfterClick(tabId, settle === 'full' ? T.clickNavigation : T.lightNavigation)) await armDialogs(tabId);
        if (!action.action_type.startsWith('assert-') && action.action_type !== 'remember') await sleep(T.settle);
      } else {
        throw new Error(`Unknown action type: ${action.action_type}`);
      }
      return handlerResult;
    };
    // Values the run picks up on the way ("Remember a value", a network check's
    // `remember`), put into each later step when it starts (variables.js).
    // (`remembered` is declared above `perform`: what a dialog step will answer is put in place
    // before the step that opens the dialog.)
    for (let i = 0; i < actions.length; i++) {
      const action = substituteRemembered(actions[i], remembered);
      if (stopRequested) { stoppedAt = i; break; }
      current.index = i + 1; await persist();
      const startTime = Date.now();
      let result;
      try {
        const work = perform(action, i, startTime);
        work.catch(() => {}); // when Stop wins the race, the abandoned step's own error is nobody's
        const handlerResult = await Promise.race([work, untilStopped()]);
        if (handlerResult.remembered) Object.assign(remembered, handlerResult.remembered);
        // A step that is turned off did nothing: no screenshot of it.
        const shot = handlerResult.visualComparison?.kind === 'off' || (await offAgreedSite(tabId)) ? null : await screenshot(tabId);
        result = {
          // A handler may pass with warnings (warn-only network rules, other calls failing,
          // upload's placeholder file) or report that it could not check at all in this
          // browser (`skipped`, shown as "Not checked" like a grid run's network checks).
          actionId: action.id, sequence: action.sequence, status: handlerResult.skipped ? 'skipped' : handlerResult.warned ? 'warned' : 'passed',
          ...(handlerResult.skipped ? { errorMessage: handlerResult.note } : handlerResult.warned && handlerResult.warning ? { errorMessage: handlerResult.warning } : {}),
          selectorUsed: handlerResult.selectorUsed ?? null, locatorLog: handlerResult.locatorLog ?? null, noop: handlerResult.noop === true,
          visualComparison: handlerResult.visualComparison ?? null, executionTimeMs: Date.now() - startTime,
          ...(shot ? { screenshotStorage: 'device', screenshotUrl: shot, screenshotPath: `${runId}/step-${action.sequence}.jpg` } : {}),
        };
      } catch (err) {
        if (err === STOP || err.stopRun) {
          // Abandoned mid-step: it may or may not have acted, so it is not a pass.
          hasFailure = true;
          if (failedStep == null) { failedStep = i + 1; failedError = stopWords; }
          await tellStopped();
          await endThere(runId);
          await report(runId, { actionId: action.id, sequence: action.sequence, status: 'failed', errorMessage: STOPPED_STEP_MESSAGE, selectorUsed: null, executionTimeMs: Date.now() - startTime });
          stoppedAt = i + 1;
          break;
        }
        if (err.fatal) throw err;
        if (!action.warn_only) { hasFailure = true; if (failedStep == null) { failedStep = i + 1; failedError = err.message; } }
        // A menu that opens through CSS `:hover` only reacts to a real pointer, which a
        // page script cannot produce; say so instead of leaving a bare "not found".
        if (/^(?:Element not found|Not found on the page)/.test(err.message) && actions[i - 1]?.action_type === 'hover') {
          err.message += '. The step before it is a hover: a menu shown only by CSS :hover does not open when a test runs in this browser. Run it on a worker or the desktop app';
        }
        const shot = (await offAgreedSite(tabId)) ? null : await screenshot(tabId);
        result = {
          actionId: action.id, sequence: action.sequence, status: action.warn_only ? 'warned' : 'failed',
          errorMessage: err.message, selectorUsed: null, locatorLog: err.locatorLog ?? null,
          visualComparison: err.details ?? err.visualComparison ?? null, executionTimeMs: Date.now() - startTime,
          ...(shot ? { screenshotStorage: 'device', screenshotUrl: shot, screenshotPath: `${runId}/step-${action.sequence}.jpg` } : {}),
        };
      }
      if (result.locatorLog == null && result.visualComparison && result.visualComparison.locatorLog) {
        // A failed design check carries its lookup inside the comparison; report it as the step's.
        const { locatorLog, selectorUsed, ...rest } = result.visualComparison;
        result = { ...result, locatorLog, selectorUsed: result.selectorUsed ?? selectorUsed ?? null, visualComparison: rest };
      }
      if (!action.action_type.startsWith('assert-')) timeline.push({ sequence: action.sequence, actionType: action.action_type, startTs: startTime, endTs: Date.now(), noop: result.noop === true });
      await report(runId, result);
      // The pause for watching comes after the report: no step's time includes it.
      if (!stopRequested && pausesAfter(actions, i, speed)) await pauseBetweenSteps(tabId, speed, { index: i + 1, total: actions.length });
    }
    const stopped = stoppedAt != null;
    if (stopped) {
      // Every step has exactly one result: the ones never reached say so.
      hasFailure = true;
      if (failedStep == null) { failedStep = Math.min(stoppedAt + 1, actions.length); failedError = stopWords; }
      await tellStopped();
      await endThere(runId);
      // A few at a time: one after the other, a long test kept the run open for many seconds.
      let next = stoppedAt;
      const send = async () => {
        while (next < actions.length && !endedThere) {
          const a = actions[next++];
          try { await report(runId, { actionId: a.id, sequence: a.sequence, status: 'skipped', errorMessage: NOT_RUN_MESSAGE, selectorUsed: null, executionTimeMs: 0 }); } catch { /* the run is failed below either way */ }
        }
      };
      await Promise.all(Array.from({ length: Math.min(NOT_RUN_AT_ONCE, actions.length - stoppedAt) }, send));
    }
    if (!endedThere) {
      try { await api(`/api/runs/${runId}/status`, { method: 'PUT', body: { status: hasFailure ? 'failed' : 'completed' } }); }
      catch (err) { if (err.code !== 'RUN_STOPPED') throw err; stoppedThere(); }
    }
    // Stopped there while its last step was reported: over, and not a pass.
    if (endedThere && !stopped) return { failed: true, failedStep: failedStep ?? actions.length, error: stopWords, stopped: true };
    return { failed: hasFailure, ...(hasFailure ? { failedStep, error: stopped ? stopWords : failedError } : {}), ...(stopped ? { stopped: true } : {}) };
  }

  // "Make the window W × H" in the person's own browser: the window is resized until the
  // page area is that size, and put back when the run ends (`restoreWindow`). A browser
  // window cannot be made as narrow as a phone, so the step then says the size it got (a
  // warning: the steps after it run at that size) and where the exact size can be had. The
  // other things a browser step does (cookies, storage, the clock, the location) need the
  // run engine: said plainly, where "Unknown action type" used to be.
  let windowBefore = null;
  // The size the last "Make the window" step asked for and did not get, until one succeeds.
  // A design's part that is then not on the page is not a fault of the page: the design was
  // made for a width this window cannot have, so the check is "not compared", with that
  // reason (the review of 2026-12-21: "The button “Menu” was not found" read as a broken
  // site, and the real cause was one step up, as a warning).
  let windowShort = null;
  function notComparedAtThisWidth(r) {
    const vc = r?.visualComparison;
    if (!windowShort || !vc || vc.verdict !== 'missing') return null;
    const missing = (vc.parts || []).filter(p => !p.off && p.found === false);
    if (!missing.length || missing.some(p => p.reason)) return null;   // "another element now" is a finding at any width
    const { want, got } = windowShort;
    // Only what was not found: "so it could not be compared with the design …" is said by this sentence's own end.
    const what = String(r.error || 'A part of the page was not found').replace(/, so it could not be compared.*$/s, '').replace(/[.\s]+$/, '');
    const message = `The window could not be made ${want.width} × ${want.height} in your own browser${got ? ` (the page area is ${got.width} wide)` : ''}. ${what}: it may only be shown on a narrower page. So this design was not compared. Run the test on a computer or in the cloud for the exact size.`;
    return { ok: true, warned: true, warning: message, selectorUsed: r.selectorUsed ?? null, locatorLog: r.locatorLog ?? null, visualComparison: { ...vc, verdict: 'not-compared', errorMessage: message, notCompared: { code: 'window-size', message } } };
  }
  async function browserStep(action, tabId) {
    let spec = {};
    try { spec = JSON.parse(action.value || '{}') || {}; } catch { /* said below */ }
    if (spec.do !== 'windowSize') throw new Error('This step changes the browser itself (cookies, storage, the clock, the location, a new tab, or closing it and opening it again), which a run in your own browser does not do. Run the test on a computer or in the cloud');
    const want = { width: Math.round(Number(spec.width)), height: Math.round(Number(spec.height)) };
    if (!(want.width >= 100 && want.width <= 5000 && want.height >= 100 && want.height <= 5000)) throw new Error('The width and the height are numbers from 100 to 5000');
    const details = (got) => ({ kind: 'browser', do: 'windowSize', wanted: want, ...(got ? { got } : {}) });
    const cannot = (got) => {
      const warning = `The window could not be made ${want.width} × ${want.height} in your own browser${got ? `: the page area is ${got.width} × ${got.height}, and the steps after this one run at that size` : ''}. A browser window cannot be as narrow as a phone; run the test on a computer or in the cloud for the exact size`;
      windowShort = { want, got };
      return { selectorUsed: null, warned: true, warning, visualComparison: details(got) };
    };
    if (!windows?.update || !windows?.get) return cannot(null);
    const sizeOf = async () => { const t = await tabs.get(tabId); return { windowId: t.windowId, width: Math.round(t.width), height: Math.round(t.height) }; };
    let now = await sizeOf();
    const win = await windows.get(now.windowId);
    if (!windowBefore) windowBefore = { windowId: win.id, state: win.state, width: win.width, height: win.height, left: win.left, top: win.top };
    // Twice: the first change may take the window out of "maximized", which changes its frame.
    for (let round = 0; round < 2 && (Math.abs(now.width - want.width) > 1 || Math.abs(now.height - want.height) > 1); round++) {
      const w = await windows.get(now.windowId);
      await windows.update(now.windowId, { state: 'normal', width: Math.round(w.width + (want.width - now.width)), height: Math.round(w.height + (want.height - now.height)) });
      await sleep(T.windowResize ?? 350);
      now = await sizeOf();
    }
    const got = { width: now.width, height: now.height };
    if (Math.abs(got.width - want.width) > 2 || Math.abs(got.height - want.height) > 2) return cannot(got);
    windowShort = null;
    return { selectorUsed: null, visualComparison: details(got) };
  }
  async function restoreWindow() {
    const before = windowBefore; windowBefore = null; windowShort = null;
    if (!before || !windows?.update) return;
    try {
      if (before.state === 'normal') await windows.update(before.windowId, { state: 'normal', width: before.width, height: before.height, left: before.left, top: before.top });
      else await windows.update(before.windowId, { state: before.state });
    } catch { /* the window was closed */ }
  }

  // One read of Figma for all the designs of a file this run compares (Figma allows few
  // reads a minute): the platform keeps it for the steps, which then ask one by one.
  async function primeDesigns(job) {
    const byFile = new Map();
    for (const a of job.actions || []) {
      const d = a.action_type === 'visual-check' && !isTurnedOff(a) ? a.visual_check_data : null;
      if (!d?.figmaNodeId) continue;
      const file = d.figmaFileKey || job.figma?.fileKey || '';
      byFile.set(file, [...(byFile.get(file) || []), d.figmaNodeId]);
    }
    const projectId = job.figma?.projectId || job.projectId;
    if (!projectId) return;
    for (const [file, ids] of byFile) {
      try { await api(`/api/projects/${projectId}/figma/nodes`, { method: 'POST', body: { file: file || null, ids: [...new Set(ids)], fresh: true } }); } catch { /* each design check says why itself */ }
    }
  }

  // Where the replay page opens: a tab in the current window, or its own window
  // (`newWindow`, the extension's "Open in a new window" setting) so the run does not sit
  // among the user's tabs. Same profile either way: cookies and extensions are shared,
  // which is the point of this path; isolation is the desktop app's job.
  async function openReplayPage(newWindow) {
    if (newWindow) {
      const win = await windows.create({ url: 'about:blank', focused: true, type: 'normal' });
      const tab = win?.tabs?.[0] || (await tabs.query({ windowId: win.id }))[0];
      if (tab) return tab;
    }
    return tabs.create({ url: 'about:blank', active: true });
  }

  // `row`: a row of the test's data, 'none' (as recorded), or null: the server decides, as in the cloud.
  async function start({ sessionId, environmentId = null, row = null, openResults = false, dashboardUrl = null, newWindow = false, allowedHosts = null, speed = 'normal', prepare = null }) {
    if (current) throw new Error('A test is already running in this browser');
    stopRequested = false; stopWaiters = []; nextWaiter = null; doneTold = false; endedThere = false; stopWords = STOPPED_REASON;
    speed = normalizeSpeed(speed);
    if (isRecording && isRecording()) throw new Error('Stop the recording before running a test');
    const { run, job } = await api(`/api/sessions/${sessionId}/run`, { method: 'POST', body: { execution: 'browser', environmentId: environmentId || undefined, ...(row === 'none' ? { datasets: [] } : row ? { rows: [row] } : {}), triggeredBy: 'extension', recorder: recorderVersion() || undefined, timezone: browserTimezone() || undefined } });
    if (!job?.actions?.length) throw new Error('The backend returned no steps to run');
    // What was shown to the user came from the recorded steps; the job has variables filled
    // in (a {{BASE_URL}} may point somewhere else). It must not add a site.
    if (Array.isArray(allowedHosts)) {
      const extra = runHosts(job.actions).filter(h => !allowedHosts.includes(h));
      if (extra.length) {
        await api(`/api/runs/${run.id}/status`, { method: 'PUT', body: { status: 'failed' } }).catch(() => {});
        throw new Error(`This run would open ${extra.join(', ')}, which was not among the sites you agreed to. Start the run again to review them.`);
      }
    }
    // "Start clean" (startClean.js): the last moment before the site opens. The run must not go on without it.
    if (prepare) {
      try { await prepare(); } catch (err) { await api(`/api/runs/${run.id}/status`, { method: 'PUT', body: { status: 'failed' } }).catch(() => {}); throw err; }
    }
    const tab = await openReplayPage(newWindow);
    current = { runId: run.id, tabId: tab.id, sessionId, total: job.actions.length, index: 0, startedAt: Date.now(), allowedHosts };
    downloadSigns.length = 0; downloadsTaken = 0;   // this run's downloads only
    fromTests = new Map(job.actions.filter(a => a && a.from_test).map(a => [a.sequence, a.from_test]));
    inBlocks = new Map(job.actions.filter(a => a && a.in_block).map(a => [a.sequence, a.in_block]));
    conditions = {};
    await persist();
    const keepalive = setInterval(() => storage.get(STORAGE_KEY).catch(() => {}), KEEPALIVE_MS);
    const stillWanted = setInterval(() => { if (!stopRequested) api(`/api/runs/${run.id}`).then(d => { if (d.run?.stopped_at && current?.runId === run.id) stoppedThere(); }).catch(() => { /* asked again */ }); }, T.stillWanted);
    tabs.onCreated?.addListener(onTabCreated);
    tabs.onRemoved?.addListener(onTabRemoved);
    (async () => {
      let outcome = null;
      try {
        await clearNetworkBuffer();
        await registerInterceptor();
        await primeDesigns(job);
        outcome = await execute(job, tab.id, speed);
      } catch (err) {
        if (err.code === 'RUN_STOPPED') { stoppedThere(); outcome = { failed: true, stopped: true, error: stopWords, failedStep: current?.index || null }; return; }
        console.error('[QA-SW] browser run failed:', err);
        try { await report(run.id, { actionId: job.actions[Math.max(0, (current?.index || 1) - 1)]?.id, sequence: job.actions[Math.max(0, (current?.index || 1) - 1)]?.sequence, status: 'failed', errorMessage: err.message, executionTimeMs: 0 }); } catch { /* best effort */ }
        try { await api(`/api/runs/${run.id}/status`, { method: 'PUT', body: { status: 'failed' } }); } catch { /* best effort */ }
        outcome = { failed: true, error: err.message, failedStep: current?.index || null };
      } finally {
        clearInterval(keepalive); clearInterval(stillWanted);
        await restoreWindow();
        tabs.onCreated?.removeListener(onTabCreated);
        tabs.onRemoved?.removeListener(onTabRemoved);
        const lastTab = current?.tabId ?? tab.id;
        try { await storage.remove([ACTING_KEY, ...stepDialogs.slots.map(n => `${DIALOG_STORAGE_PREFIX}${n}`)]); } catch { /* best effort */ }
        if (!doneTold) { try { await tabs.sendMessage(lastTab, { type: 'REPLAY_DONE', ...outcome, total: job.actions.length }); } catch { /* tab gone */ } }
        if (!(isRecording && isRecording())) await unregisterInterceptor();
        await clear();
        onProgress({ done: true, runId: run.id, ...outcome });
        // A run the person stopped does not take them to its results: they know what happened,
        // and a new tab in front of their site is one more thing to close (review, 2026-12-18).
        if (openResults && dashboardUrl && !outcome?.stopped) { try { await tabs.create({ url: `${dashboardUrl}/runs/${run.id}/results` }); } catch { /* ignore */ } }
      }
    })();
    return { runId: run.id, tabId: tab.id, total: job.actions.length, speed };
  }

  // On a service-worker wake: a run that was in flight when the worker died cannot be
  // resumed (its in-memory loop is gone), so close it out honestly.
  async function recoverAfterRestart() {
    const { [STORAGE_KEY]: stale } = await storage.get(STORAGE_KEY);
    if (!stale || current) return;
    try { await api(`/api/runs/${stale.runId}/status`, { method: 'PUT', body: { status: 'failed' } }); } catch { /* backend may be down */ }
    try { await tabs.sendMessage(stale.tabId, { type: 'REPLAY_DONE', failed: true, failedStep: stale.index || null, error: 'The extension restarted during the run' }); } catch { /* tab gone */ }
    await storage.remove(STORAGE_KEY);
  }

  return { start, stop, next, status, noteNavigationCompleted, noteFrameHello, noteDownload, recoverAfterRestart, isReplaying: () => !!current, replayTabId: () => current?.tabId ?? null };
}

// JPEG of the visible tab, downscaled so a result row stays small (data URL, ~100 KB).
async function defaultCaptureScreenshot(windowId) {
  const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 70 });
  try {
    const blob = await (await fetch(dataUrl)).blob();
    const bitmap = await createImageBitmap(blob);
    if (bitmap.width <= MAX_SCREENSHOT_WIDTH) return dataUrl;
    const scale = MAX_SCREENSHOT_WIDTH / bitmap.width;
    const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const out = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.7 });
    return await new Promise((resolve) => { const fr = new FileReader(); fr.onload = () => resolve(fr.result); fr.readAsDataURL(out); });
  } catch { return dataUrl; }
}
