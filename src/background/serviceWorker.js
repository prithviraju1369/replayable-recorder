import { downloadFromResponse } from '../services/downloadDetect.js';
import BadgeService from '../services/BadgeService.js';
import { sameRequest } from '../services/NetworkCapture.js';
import { customHeadersFromRequest, mergeCapturedByHost } from '../services/HeaderCapture.js';
import { performBackendFetch } from '../services/backendFetch.js';
import { endedText, savedText, endedNoteFor, hostOfUrl } from '../services/saveMessages.js';
import { createBrowserRunner } from '../replay/BrowserRunner.js';
import { derivedDashboardUrl, isDashboardOrigin } from '../services/dashboardOrigin.js';
import { signedInFor } from '../services/pageBridge.js';
import { browserRunPlan } from '../replay/runSites.js';
import { knownTest, rememberTest } from '../replay/knownTests.js';
import { startClean } from '../replay/startClean.js';
import { normalizeSpeed } from '../replay/replaySpeed.js';
import { resolveBackend } from '../config.js';
import { recordablePage, ownOrigins, UNRECORDABLE_MESSAGE } from '../services/recordablePage.js';
import { completeFromWorker, createCaptureListeners } from './workerComplete.js';
import { registerWelcome } from './welcome.js';
import { createInsertSender, newInsertState, addedRange, INSERT_STATE_KEY } from './insertSender.js';
import { recordIntoStartUrl, recordIntoRefusal } from './recordInto.js';

// Registered at the top level, synchronously: Chrome delivers onInstalled only to a
// listener that exists when the worker first starts.
registerWelcome();

const state = { isRecording: false, starting: false, isPaused: false, isInspecting: false, tabId: null, networkEventBuffer: [], networkBufferBytes: 0, networkEvicted: 0, ownBackend: null, actionCount: 0, capturedHeaders: {},
  // The recorded tab's latest main-frame commit: { id, url, transitionType, transitionQualifiers, timeStamp }.
  // With `lastInteractionAt` (when the last click / fill / key press step was recorded) the
  // content script of the page that loads next decides whether the load is a `navigate`
  // or a `wait-for-url` step. Both live here because that page's predecessor is gone.
  navigation: null, lastInteractionAt: null,
  // Every tab of this recording in the order it opened: [{ id, open }]. Index = the
  // tab's ordinal (0 = the tab the recording started in). A closed tab keeps its place,
  // so an ordinal never means another tab later. `tabId` above is the one being recorded
  // right now (null between a closed tab and the person choosing another).
  tabs: [],
  // switch-tab / close-tab steps the tab that takes over still has to record:
  // [{ kind: 'switch-tab' | 'close-tab', ordinal, index, at }] (see followTab).
  pendingTabSteps: [],
  // What the recorded page last said about its recorder, for the content scripts inside
  // its frames: { active, assertMode, assertKind, suppressed }.
  frameState: null,
  // "Record into an existing test" (QA_RECORD_INTO): { sessionId, afterSequence, testName }
  // while the steps of this recording are inserted into that test (background/insertSender.js).
  insert: null };
// Latest main-frame commit of each tab of the recording that is not the one being
// recorded (a tab that just opened commits before the recording moves to it).
const tabNavigations = new Map();
// What the recorded page said when a move in the browser's history was about to leave it
// ({ value, times, key, userInitiated, at }), until the load it belongs to commits.
let leavingMove = null;
// Step kinds that can cause a page load (mirrors recorder/navigationStep.js).
const INTERACTION_TYPES = new Set(['click', 'press', 'fill', 'select', 'check', 'dblclick']);
// Sign-in hand-off in progress: { code, secret, base, expiresAt, state: waiting|done|failed, error, timer }.
let handoff = null;

// Network buffer limits. The buffer feeds the panel after a navigation and the network
// checks of "Run in this browser", so it must hold a whole session: when full, the OLDEST
// events are evicted (the checks look at recent requests). `unlimitedStorage` in the
// manifest lifts chrome.storage.local's default 10 MB quota.
const MAX_BUFFER_EVENTS = 1000;
const MAX_BUFFER_BYTES = 20 * 1024 * 1024;
const PERSIST_DEBOUNCE_MS = 250;

// The extension's own sync calls to the Replayable backend come from the recorded tab
// (content-script fetches carry the page's origin), so webRequest cannot tell them
// apart by initiator; filter them by URL instead.
async function loadOwnBackend() {
  const { backendUrl } = await chrome.storage.local.get('backendUrl');
  state.ownBackend = `${resolveBackend(backendUrl)}/api/`;
}
function isOwnTraffic(url) { return !!(state.ownBackend && url && url.startsWith(state.ownBackend)); }

// Restore state from storage each time the service worker wakes — SW is ephemeral in MV3
// and its in-memory state resets when Chrome terminates it between page navigations.
// This is async, so anything that reads `state` before it resolves (e.g. GET_STATE) must
// await `rehydrated` first — otherwise a freshly-woken SW reports isRecording: false even
// when storage says a recording is genuinely in progress, and callers that treat that as
// authoritative (the popup's stale-storage cleanup) will incorrectly mark the session
// completed while the background/content script are still actually recording.
const rehydrated = new Promise((resolve) => {
  chrome.storage.local.get(['swRecordingState', 'swNetworkBuffer', 'backendUrl'], ({ swRecordingState, swNetworkBuffer, backendUrl }) => {
    state.networkEventBuffer = swNetworkBuffer || [];
    state.networkBufferBytes = state.networkEventBuffer.reduce((n, e) => n + sizeOf(e), 0);
    state.ownBackend = `${resolveBackend(backendUrl)}/api/`;
    // A recording that was still being started when this worker went away never began on
    // its page (see beginRecording): it is not brought back.
    if (swRecordingState?.isRecording && swRecordingState.starting) chrome.storage.local.set({ swRecordingState: { ...swRecordingState, isRecording: false, starting: false, tabId: null } });
    else if (swRecordingState?.isRecording) {
      state.isRecording = swRecordingState.isRecording;
      state.isPaused = swRecordingState.isPaused ?? false;
      state.pausedUrl = swRecordingState.pausedUrl ?? null;
      state.tabId = swRecordingState.tabId ?? null;
      state.actionCount = swRecordingState.actionCount ?? 0;
      state.stepCount = swRecordingState.stepCount ?? swRecordingState.actionCount ?? 0;
      state.capturedHeaders = swRecordingState.capturedHeaders || {};
      state.navigation = swRecordingState.navigation || null;
      state.lastInteractionAt = swRecordingState.lastInteractionAt || null;
      state.tabs = Array.isArray(swRecordingState.tabs) && swRecordingState.tabs.length ? swRecordingState.tabs : (state.tabId != null ? [{ id: state.tabId, open: true }] : []);
      state.pendingTabSteps = swRecordingState.pendingTabSteps || [];
      state.frameState = swRecordingState.frameState || null;
      state.insert = swRecordingState.insert || null;
      state.isPaused ? BadgeService.setPaused() : BadgeService.setRecording();
    }
    resolve();
  });
});

function persistRecordingState() {
  chrome.storage.local.set({
    swRecordingState: { isRecording: state.isRecording, starting: !!state.starting, isPaused: state.isPaused, pausedUrl: state.pausedUrl || null, tabId: state.tabId, actionCount: state.actionCount || 0, stepCount: state.stepCount || 0, capturedHeaders: state.capturedHeaders || {}, navigation: state.navigation || null, lastInteractionAt: state.lastInteractionAt || null, tabs: state.tabs || [], pendingTabSteps: state.pendingTabSteps || [], frameState: state.frameState || null, insert: state.insert || null },
  });
}

// Writing a multi-megabyte buffer on every single request was quadratic on busy pages;
// writes are coalesced. The debounce is short enough that an idle service worker is not
// torn down before the trailing write (Chrome gives ~30 s).
let persistTimer = null;
function schedulePersist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => { persistTimer = null; persistNetworkBuffer().catch(() => {}); }, PERSIST_DEBOUNCE_MS);
}
async function persistNetworkBuffer() {
  if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
  await chrome.storage.local.set({ swNetworkBuffer: state.networkEventBuffer });
}

async function clearNetworkBuffer() {
  if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
  state.networkEventBuffer = [];
  state.networkBufferBytes = 0;
  state.networkEvicted = 0;
  await chrome.storage.local.remove('swNetworkBuffer');
}

function sizeOf(event) {
  if (event._bytes) return event._bytes;
  try { event._bytes = JSON.stringify(event).length; } catch { event._bytes = 1024; }
  return event._bytes;
}

// Appends an event, evicting the oldest ones past the caps. Tells the recording tab once
// per recording that the list is no longer complete.
function pushBuffered(event) {
  state.networkEventBuffer.push(event);
  state.networkBufferBytes += sizeOf(event);
  let evicted = 0;
  while (state.networkEventBuffer.length > MAX_BUFFER_EVENTS || (state.networkBufferBytes > MAX_BUFFER_BYTES && state.networkEventBuffer.length > 1)) {
    const old = state.networkEventBuffer.shift();
    state.networkBufferBytes -= sizeOf(old);
    evicted++;
  }
  if (evicted) {
    if (!state.networkEvicted && state.tabId) chrome.tabs.sendMessage(state.tabId, { type: 'NETWORK_BUFFER_CAP_REACHED' }).catch(() => {});
    state.networkEvicted += evicted;
  }
}

// The unload batch of a page (SyncService.flushSync) is stored as `pendingActions` before it
// is sent. Once the backend has confirmed a batch, its actions are taken out of that copy
// here, where the page's death cannot interrupt it; what remains is re-sent by the next page.
let pendingWrites = Promise.resolve();
function dropConfirmedPending(requestBody, responseText) {
  const run = async () => {
    try {
      const answer = JSON.parse(responseText || '{}');
      if (answer.ok === false) return;
      const sent = new Set((JSON.parse(requestBody || '{}').actions || []).map(a => a.clientId).filter(Boolean));
      if (!sent.size) return;
      const { pendingActions } = await chrome.storage.local.get('pendingActions');
      if (!pendingActions?.actions?.length) return;
      const actions = pendingActions.actions.filter(a => !sent.has(a.clientId));
      if (actions.length) await chrome.storage.local.set({ pendingActions: { ...pendingActions, actions } });
      else await chrome.storage.local.remove('pendingActions');
    } catch { /* an unparseable answer confirms nothing */ }
  };
  pendingWrites = pendingWrites.then(run, run);
  return pendingWrites;
}

function replaceBuffered(idx, event) {
  state.networkBufferBytes += sizeOf(event) - sizeOf(state.networkEventBuffer[idx]);
  state.networkEventBuffer[idx] = event;
}

// Request start times from webRequest.onBeforeRequest, keyed by requestId, so a completed
// request can be anchored to the step that was current when it STARTED (a slow response
// must not be attributed to a later click). Bounded; entries are removed on completion.
const requestStarts = new Map();
const MAX_REQUEST_STARTS = 2000;
// Of those, the ones not answered yet, with their tab: a list check asks whether the next page of the
// list is still on its way (OPEN_REQUESTS), which the page itself cannot see.
const openRequests = new Map();
function noteRequestStart(details) {
  if (details.type !== 'ping') openRequests.set(String(details.requestId), { tabId: details.tabId, at: details.timeStamp });
  if (openRequests.size > MAX_REQUEST_STARTS) openRequests.delete(openRequests.keys().next().value);
  requestStarts.set(String(details.requestId), details.timeStamp);
  if (requestStarts.size > MAX_REQUEST_STARTS) requestStarts.delete(requestStarts.keys().next().value);
}
function takeRequestStart(requestId) {
  const id = String(requestId);
  openRequests.delete(id);
  const ts = requestStarts.get(id);
  requestStarts.delete(id);
  return ts ?? null;
}

// Awaits rehydration before reading state, so a webRequest/webNavigation event that
// fires right after a SW wake doesn't see the pre-rehydration default (isRecording:
// false) and get silently dropped.
async function getRecordingState() {
  await rehydrated;
  return { isRecording: state.isRecording, tabId: state.isRecording ? state.tabId : null };
}

// Network events are buffered for the recorded tab and, during "Run in this browser",
// for the tab the test replays in (its network checks read this buffer). Never both:
// a replay refuses to start while recording and vice versa.
async function getCaptureState() {
  await rehydrated;
  if (state.isRecording) return { capturing: true, tabId: state.tabId };
  const replayTab = browserRunner.replayTabId();
  return { capturing: replayTab != null, tabId: replayTab };
}

// Dashboard origin for a backend URL (local dev runs them on 5001 and 3000; deployed
// builds serve both from one host).
function dashboardUrlFor(backend) { return derivedDashboardUrl(backend); }
// The dashboard the server names for this backend (GET /auth/config → dashboardUrl),
// cached with the backend it belongs to; the derived address is only the fallback. In
// production the dashboard is rarely on the API's host, and the page ↔ extension bridge
// trusts exactly this origin (services/dashboardOrigin.js).
// The sign-in hand-off (POST /api/auth/handoff/start, then poll …/claim with the secret
// until someone approves the code). From the popup it opens /connect in a tab; from the
// dashboard bridge the page approves it itself, so no tab opens and the popup is not
// forced open over the page that asked. Either way a short ✓ on the toolbar icon says it
// worked when no popup is there to show it (cleared when the popup opens).
async function startHandoff(base, { openTab }) {
  if (handoff?.timer) clearTimeout(handoff.timer);
  handoff = null;
  const res = await fetch(`${base}/api/auth/handoff/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client: 'extension', label: 'Chrome extension' }) });
  const h = await res.json().catch(() => ({}));
  if (!res.ok || !h.ok) throw new Error(h.error || `Could not start sign-in (${res.status})`);
  handoff = { code: h.code, secret: h.secret, base, expiresAt: h.expiresAt, state: 'waiting', error: null, connectUrl: h.connectUrl, via: openTab ? 'popup' : 'dashboard' };
  if (openTab) await chrome.tabs.create({ url: h.connectUrl });
  const poll = async () => {
    if (!handoff || handoff.code !== h.code) return;
    try {
      const r = await fetch(`${base}/api/auth/handoff/${encodeURIComponent(h.code)}/claim`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ secret: h.secret }) });
      if (r.status === 202) {
        if (new Date(h.expiresAt) < new Date()) { handoff = { ...handoff, state: 'failed', error: 'The sign-in code expired. Try again.' }; return; }
        handoff.timer = setTimeout(poll, (h.pollSeconds || 2) * 1000); return;
      }
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data.ok || !data.token) throw new Error(data.error || `Sign-in failed (${r.status})`);
      await chrome.storage.local.set({ backendUrl: base, backendApiKey: data.token });
      state.ownBackend = `${base}/api/`;
      handoff = { code: h.code, state: 'done', error: null, via: handoff.via };
      await showSignedInBadge();
      if (openTab) { try { await chrome.action.openPopup(); } catch { /* needs a user gesture on older Chrome */ } }
    } catch (err) {
      handoff = { ...handoff, state: 'failed', error: String(err?.message || err) };
    }
  };
  handoff.timer = setTimeout(poll, 1500);
  return { ok: true, code: h.code, connectUrl: h.connectUrl };
}

// ✓ on the toolbar icon for a few seconds after a sign-in. Never over REC / pause / a
// replay count: those badges say more.
const SIGNED_IN_BADGE_MS = 6000;
let signedInBadgeTimer = null;
async function showSignedInBadge() {
  await rehydrated;
  if (state.isRecording || browserRunner.status()) return;
  BadgeService.setSignedIn();
  clearTimeout(signedInBadgeTimer);
  signedInBadgeTimer = setTimeout(clearSignedInBadge, SIGNED_IN_BADGE_MS);
}
// By the badge's own text, not only the timer: a service worker that slept in between has
// lost the timer but Chrome kept the ✓.
async function clearSignedInBadge() {
  clearTimeout(signedInBadgeTimer); signedInBadgeTimer = null;
  const text = await chrome.action.getBadgeText({}).catch(() => '');
  if (text === '✓') BadgeService.setIdle();
}

async function resolveDashboardUrl(backend) {
  const base = resolveBackend(backend);
  try {
    const { dashboardInfo } = await chrome.storage.local.get('dashboardInfo');
    if (dashboardInfo && dashboardInfo.backend === base && dashboardInfo.url && Date.now() - (dashboardInfo.at || 0) < 24 * 3600 * 1000) return dashboardInfo.url;
    const res = await fetch(`${base}/api/auth/config`, { cache: 'no-store' });
    const cfg = await res.json().catch(() => ({}));
    const url = /^https?:\/\//.test(String(cfg.dashboardUrl || '')) ? String(cfg.dashboardUrl).replace(/\/$/, '') : null;
    if (url) { await chrome.storage.local.set({ dashboardInfo: { backend: base, url, at: Date.now() } }); return url; }
  } catch { /* offline or an older server: fall back */ }
  return dashboardUrlFor(base);
}

// Where a dashboard page opens: inside the desktop app when it is running on this machine
// (its localhost endpoint answers /health; see desktop/src/openServer.js), otherwise a new
// tab. The probe is quick so a missing app costs no noticeable delay.
const DESKTOP_OPEN_PORT = 4712;
const DESKTOP_PROBE_MS = 400;
async function desktopAppRunning() {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), DESKTOP_PROBE_MS);
  try {
    const r = await fetch(`http://127.0.0.1:${DESKTOP_OPEN_PORT}/health`, { signal: ctl.signal, cache: 'no-store' });
    const j = r.ok ? await r.json() : null;
    return !!(j && j.ok && j.app === 'Replayable');
  } catch { return false; } finally { clearTimeout(t); }
}
// Returns { where: 'desktop' | 'tab', url }.
// `beside`: the tab the person is on stays in front, and the page opens in a tab right
// after it (Stop: they are still on the site they were testing; owner, 2026-12-18).
async function openDashboardPath(dashboardPath, backend, { beside = null } = {}) {
  const url = `${await resolveDashboardUrl(backend)}${dashboardPath}`;
  if (await desktopAppRunning()) {
    try {
      // POST: Chrome puts the extension's Origin on POST requests only, and the app checks it.
      const r = await fetch(`http://127.0.0.1:${DESKTOP_OPEN_PORT}/open?path=${encodeURIComponent(dashboardPath)}`, { method: 'POST', cache: 'no-store' });
      if (r.ok) return { where: 'desktop', url };
    } catch { /* fall back to a tab */ }
  }
  if (beside != null) {
    try {
      const tab = await chrome.tabs.get(beside);
      await chrome.tabs.create({ url, active: false, windowId: tab.windowId, index: tab.index + 1, openerTabId: tab.id });
      return { where: 'tab', url, beside: true };
    } catch { /* that tab is gone: in front, as before */ }
  }
  await chrome.tabs.create({ url, active: true });
  return { where: 'tab', url };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handler = messageHandlers[message.type];
  // Through a promise whatever the handler returns: two handlers (HANDOFF_STATUS,
  // HANDOFF_CANCEL) are plain functions, and `.then` on their answer threw, so the popup
  // waiting on a sign-in never heard back.
  if (handler) { Promise.resolve().then(() => handler(message, sender)).then(sendResponse).catch(err => sendResponse({ error: err.message })); return true; }
  sendResponse({ error: `Unknown message type: ${message.type}` });
  return false;
});

async function ensureContentScript(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'PING' });
  } catch {
    // Content script not injected — inject it now
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content.js'],
    });
    // Wait for it to initialize
    await new Promise(r => setTimeout(r, 500));
  }
}

// ── "Copy an element" ──
// Started from the popup, or with the keyboard shortcut (an open menu of the page closes
// when the popup opens, so the shortcut is how something in a menu is copied).
const COPY_ELEMENT_SAID = {
  nothing: 'This element could not be copied. Try the one around it.',
  frame: 'This element could not be copied: the frame it is in cannot be found again.',
  clipboard: 'The browser did not allow copying on this page. Click the page once, then try again.',
};
let copyingIn = null;       // the tab an element is being picked in
async function endCopyElement(inTab = null) {
  const tab = copyingIn ?? inTab; copyingIn = null;
  if (tab != null) await chrome.tabs.sendMessage(tab, { type: 'COPY_ELEMENT_END' }).catch(() => {});
}
// A frame that opens during the pick takes part in it too (a payment frame that loads late).
chrome.webNavigation.onCompleted.addListener(({ tabId, frameId }) => {
  if (tabId !== copyingIn) return;
  if (frameId === 0) { copyingIn = null; return; }
  chrome.tabs.sendMessage(tabId, { type: 'COPY_ELEMENT_PICK' }, { frameId }).catch(() => {});
});
async function startCopyElement(tabId) {
  await rehydrated;
  if (browserRunner.isReplaying()) return { error: 'A test is running in this browser. Wait for it to finish, then copy an element.' };
  if (state.isRecording && (state.tabId === tabId || openTabOrdinal(tabId) >= 0)) return { error: 'Stop the recording first, then copy an element.' };
  let frames = [];
  try { frames = await chrome.webNavigation.getAllFrames({ tabId }) || []; } catch { frames = []; }
  if (!frames.length) frames = [{ frameId: 0 }];
  const started = await Promise.all(frames.map(async ({ frameId }) => {
    const pick = () => chrome.tabs.sendMessage(tabId, { type: 'COPY_ELEMENT_PICK' }, { frameId });
    try { if ((await pick())?.ok) return true; } catch { /* a tab opened before the extension was installed or updated */ }
    try { await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, files: ['content.js'] }); await new Promise(r => setTimeout(r, 150)); return !!(await pick())?.ok; } catch { return false; }
  }));
  const top = frames.findIndex(f => f.frameId === 0);
  if (started[top]) copyingIn = tabId;
  return started[top] ? { ok: true } : { error: 'This page cannot be used. Open your site and try again.' };
}
chrome.commands?.onCommand.addListener((command, tab) => {
  if (command !== 'copy-element') return;
  Promise.resolve(tab || chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(t => t[0])).then(async (t) => {
    if (!t?.id) return;
    const r = await startCopyElement(t.id);
    if (r.error) chrome.tabs.sendMessage(t.id, { type: 'COPY_ELEMENT_END', ok: false, said: r.error }, { frameId: 0 }).catch(() => {});
  }).catch(() => {});
});

async function injectNetworkInterceptor(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['networkInterceptor.js'],
      world: 'MAIN',
    });
  } catch {
    // Tab may not be injectable (e.g. chrome:// pages) — ignore
  }
}

const INTERCEPTOR_SCRIPT_ID = 'qa-network-interceptor';

async function registerInterceptorScript() {
  // Register networkInterceptor.js as a document_start content script so it
  // patches XHR/fetch before the first request fires on every page, including
  // immediately after a navigation. Silently replace if already registered
  // (e.g. after a service-worker restart while recording).
  try {
    await chrome.scripting.unregisterContentScripts({ ids: [INTERCEPTOR_SCRIPT_ID] });
  } catch {}
  try {
    await chrome.scripting.registerContentScripts([{
      id: INTERCEPTOR_SCRIPT_ID,
      matches: ['<all_urls>'],
      js: ['networkInterceptor.js'],
      world: 'MAIN',
      runAt: 'document_start',
      allFrames: true,
      persistAcrossSessions: false,
    }]);
  } catch (err) {
    console.warn('registerContentScripts failed (falling back to executeScript):', err);
  }
}

async function unregisterInterceptorScript() {
  try {
    await chrome.scripting.unregisterContentScripts({ ids: [INTERCEPTOR_SCRIPT_ID] });
  } catch {}
}

const browserRunner = createBrowserRunner({
  registerInterceptor: registerInterceptorScript,
  unregisterInterceptor: unregisterInterceptorScript,
  clearNetworkBuffer,
  getNetworkLog: () => state.networkEventBuffer,
  isRecording: () => state.isRecording,
  onProgress: (p) => { if (p.done) BadgeService.setIdle(); else BadgeService.setCount(p.index); syncCaptureListeners(); },
});
rehydrated.then(() => { syncCaptureListeners(); return browserRunner.recoverAfterRestart(); }).catch(() => {});

// Everything a recording holds in the worker, back to idle.
async function resetRecordingState() {
  state.isRecording = false; state.starting = false; state.isPaused = false; state.isInspecting = false;
  state.tabId = null;
  state.capturedHeaders = {};
  state.navigation = null; state.lastInteractionAt = null;
  state.tabs = []; state.pendingTabSteps = []; state.frameState = null; tabNavigations.clear();
  state.insert = null;
  BadgeService.setIdle();
  persistRecordingState();
  syncCaptureListeners();
  await clearNetworkBuffer();
  if (!browserRunner.isReplaying()) await unregisterInterceptorScript();
}

async function finishFromWorker() {
  await pendingWrites.catch(() => {});
  const { backendUrl, sessionState } = await chrome.storage.local.get(['backendUrl', 'sessionState']);
  if (sessionState?.mode === 'insert') return finishInsertFromWorker(sessionState);
  try { return await completeFromWorker({ storage: chrome.storage.local, fetchBackend: performBackendFetch, backend: resolveBackend(backendUrl), capturedHeaders: state.capturedHeaders || {} }); }
  catch { return { unsent: 0, completed: false }; }
}

// The tab of a recording that adds steps to a test closed: what the page stored is
// inserted like the rest (same position, same de-duplication); there is no test to complete.
async function finishInsertFromWorker(sessionState) {
  try {
    const { pendingActions } = await chrome.storage.local.get('pendingActions');
    const left = pendingActions && pendingActions.sessionId === sessionState.sessionId && Array.isArray(pendingActions.actions) ? pendingActions.actions : [];
    if (left.length) {
      const r = await insertSender.send(sessionState.sessionId, left);
      if (!r.ok) {
        const unsent = left.length - (r.actions?.length || 0);
        await chrome.storage.local.set({ pendingActions: { sessionId: sessionState.sessionId, actions: left.slice(left.length - unsent) }, sessionState: { ...sessionState, status: 'unsaved', unsentCount: unsent } });
        return { unsent, completed: false, auth: r.status === 401 || r.status === 403 };
      }
      await chrome.storage.local.remove('pendingActions');
    }
    await chrome.storage.local.set({ sessionState: { ...sessionState, status: 'completed', unsentCount: 0 } });
    return { unsent: 0, completed: true };
  } catch { return { unsent: 0, completed: false }; }
}

// Insert mode: the steps are inserted by the worker, one at a time, in order (see
// insertSender.js). Its position lives in storage (`insertState`) so a restarted worker
// carries on where it was.
const insertSender = createInsertSender({
  storage: chrome.storage.local,
  fetchBackend: performBackendFetch,
  auth: async () => { const { backendUrl, backendApiKey } = await chrome.storage.local.get(['backendUrl', 'backendApiKey']); return { backend: resolveBackend(backendUrl), token: backendApiKey }; },
});

// After Stop: the test page, scrolled to the steps just added (`?added=first-last`, read
// by the dashboard's test page). Always opened: the person asked for this from that page.
async function openInsertedSteps(sessionId) {
  try {
    const { backendUrl } = await chrome.storage.local.get('backendUrl');
    const range = addedRange(await insertSender.state());
    await chrome.storage.local.remove(INSERT_STATE_KEY);
    return await openDashboardPath(`/sessions/${encodeURIComponent(sessionId)}${range ? `?added=${range.first}-${range.last}` : ''}`, backendUrl);
  } catch { return null; }
}

async function openSavedTest({ beside = null } = {}) {
  try {
    const { sessionState, backendUrl, openDashboardOnStop } = await chrome.storage.local.get(['sessionState', 'backendUrl', 'openDashboardOnStop']);
    if (openDashboardOnStop === false || !sessionState?.sessionId) return null;
    return await openDashboardPath(`/sessions/${sessionState.sessionId}`, backendUrl, { beside });
  } catch { return null; }
}

// What the test that was just closed holds, for the line that says it was saved: its
// name and the number of steps the platform kept (null when it cannot be read).
// The test just recorded here is this person's own: its first run is not asked about (replay/knownTests.js).
async function rememberRecorded() {
  try {
    const { sessionState, backendUrl, backendApiKey } = await chrome.storage.local.get(['sessionState', 'backendUrl', 'backendApiKey']);
    if (!sessionState?.sessionId || !backendApiKey) return;
    const { hosts, version } = await browserRunPlan({ base: resolveBackend(backendUrl), key: backendApiKey, sessionId: sessionState.sessionId });
    await rememberTest(chrome.storage.local, backendApiKey, sessionState.sessionId, { hosts, version });
  } catch { /* the box asks, as for any test */ }
}

async function savedSummary() {
  const none = { sessionId: null, title: '', steps: null };
  try {
    const { sessionState, backendUrl, backendApiKey } = await chrome.storage.local.get(['sessionState', 'backendUrl', 'backendApiKey']);
    if (!sessionState?.sessionId) return none;
    const out = { sessionId: sessionState.sessionId, title: sessionState.title || '', steps: null };
    try {
      const r = await performBackendFetch({ url: `${resolveBackend(backendUrl)}/api/sessions/${sessionState.sessionId}`, method: 'GET', headers: { Authorization: `Bearer ${backendApiKey}` } });
      if (r?.ok) { const d = JSON.parse(r.text || '{}'); if (Array.isArray(d.actions)) out.steps = d.actions.length; if (d.session?.title) out.title = d.session.title; }
    } catch { /* the line is said without the number */ }
    return out;
  } catch { return none; }
}

// A recording ended and the page it was on did not do it (the page was loading, could not
// be reached, or the recording was closed from somewhere else): the page says so, now if
// it can hear, otherwise when its next page loads (`recordingEnded`, asked for by the
// content script with RECORDING_ENDED_HERE). Before this the toolbar was simply gone
// (usability review, 2026-12-06).
const ENDED_KEY = 'recordingEnded';
// The line names the test, and it is drawn on the page: so it is kept with the site the tab
// was on when the recording ended, and a page of ANOTHER site that loads in that tab later
// gets the line without the test's name (`textElsewhere`; saveMessages.js endedNoteFor).
async function tellEnded(tabId, { text, textElsewhere = null, sessionId = null, saved = true }) {
  if (tabId == null || !text) return;
  try {
    let host = null;
    try { host = hostOfUrl((await chrome.tabs.get(tabId)).url); } catch { /* the tab is gone: no site is known */ }
    await chrome.storage.local.set({ [ENDED_KEY]: { tabId, text, textElsewhere, host, sessionId, saved, at: Date.now() } });
    const r = await chrome.tabs.sendMessage(tabId, { type: 'RECORDER_ENDED', text, sessionId, saved }, { frameId: 0 });
    if (r?.shown) await chrome.storage.local.remove(ENDED_KEY);
  } catch { /* no page there now: the next one asks */ }
}

// The recorded tab was closed. Its page stored what it had not sent on the way out
// (SyncService.flushSync) and may still have a last batch in flight, so the worker waits
// a moment, sends what is left, closes the test and clears the badge. The user is told
// where they will look next: the popup shows `recordingNotice` when it opens (and is
// opened if Chrome allows it), and a saved test opens on the dashboard as after Stop.
const TAB_CLOSED_GRACE_MS = 1500;
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const { isRecording, tabId: recorded } = await getRecordingState();
  if (!isRecording) return;
  // One of several tabs of the recording closed (a popup the test opened, usually): the
  // recording goes on in the others, with a close-tab step. Only the last one ends it.
  const wasOfRecording = openTabOrdinal(tabId) >= 0;
  if (await tabOfRecordingClosed(tabId)) return;
  // The recorded tab, or the last tab of the recording still open, is gone: it ends.
  if (tabId !== recorded && !wasOfRecording) return;
  state.tabId = null; // nothing is sent to a tab that no longer exists
  await new Promise(r => setTimeout(r, TAB_CLOSED_GRACE_MS));
  if (!state.isRecording) return; // stopped meanwhile
  const { unsent, completed } = await finishFromWorker();
  await resetRecordingState();
  const saved = unsent === 0 && completed;
  const summary = saved ? await savedSummary() : null;
  const text = saved
    ? endedText({ why: 'tab-closed', saved: summary.steps, title: summary.title })
    : `The tab you were recording was closed and the recording was stopped. ${unsent > 0 ? `${unsent} ${unsent === 1 ? 'step is' : 'steps are'} not saved yet` : 'The test could not be marked as finished'}: open the extension and press Retry save.`;
  await chrome.storage.local.set({ recordingNotice: { text, saved, at: Date.now() } });
  const opened = saved ? await openSavedTest() : null;
  // The popup then opens on "Test saved" with this note above it: its start screen looked
  // as if nothing had been kept (independent review, 2026-12-18).
  if (saved && summary?.sessionId) await chrome.storage.local.set({ justSaved: { sessionId: summary.sessionId, inserted: false, opened: opened?.where || null, at: Date.now() } });
  try { await chrome.action.openPopup(); } catch { /* needs a focused window; the notice waits in storage */ }
});

// ── Tabs the test opens ───────────────────────────────────────────────────────────────
// A link or script in a tab of the recording opened another tab: it joins the recording
// (`state.tabs`), and the recording moves to whichever of its tabs the person is looking
// at. The move is recorded as the step kind the replay engines already have for the AI
// agent, `switch-tab` (and `close-tab` when a tab of the recording closes), with the tab
// named by its opening order (`tab_ordinal`): see runner/src/engine/agentHandlers.js.
// Tabs the person opens themselves (a new tab, a bookmark) are not part of the test: no
// replay would have them.
const openTabOrdinal = (tabId) => state.tabs.findIndex(t => t.id === tabId && t.open);
// The index the same tab has among the tabs still open (what `context.pages()` gives an
// engine that does not know ordinals).
const liveIndexOf = (ordinal) => state.tabs.slice(0, ordinal).filter(t => t.open).length;

chrome.webNavigation.onCreatedNavigationTarget.addListener(async (details) => {
  const { isRecording } = await getRecordingState();
  if (!isRecording || openTabOrdinal(details.sourceTabId) < 0 || state.tabs.some(t => t.id === details.tabId)) return;
  state.tabs.push({ id: details.tabId, open: true });
  persistRecordingState();
});

// One move at a time: a second one waits for the first to have handed over.
let tabMoves = Promise.resolve();
function followTab(newTabId) {
  const run = async () => {
    if (!state.isRecording || state.tabId === newTabId) return state.isRecording && state.tabId === newTabId;
    const ordinal = openTabOrdinal(newTabId);
    if (ordinal < 0) return false;
    const old = state.tabId;
    if (old != null) {
      // The tab being left sends what it has and takes its toolbar down.
      try { await chrome.tabs.sendMessage(old, { type: 'RECORDER_HANDOFF' }, { frameId: 0 }); } catch { /* closed, or mid-navigation: its unload batch is in storage */ }
      if (state.navigation) tabNavigations.set(old, state.navigation);
    }
    await frameSteps.catch(() => {});
    state.tabId = newTabId;
    state.frameState = null;
    state.navigation = tabNavigations.get(newTabId) || null;
    tabNavigations.delete(newTabId);
    state.pendingTabSteps = [...state.pendingTabSteps.filter(s => s.kind !== 'switch-tab'), { kind: 'switch-tab', ordinal, index: liveIndexOf(ordinal), at: Date.now() }];
    persistRecordingState();
    syncCaptureListeners();
    await injectNetworkInterceptor(newTabId);
    return true;
  };
  tabMoves = tabMoves.then(run, run);
  return tabMoves;
}

// Returns true when the closed tab belonged to a recording that goes on in another tab.
async function tabOfRecordingClosed(tabId) {
  const ordinal = openTabOrdinal(tabId);
  if (ordinal < 0) return false;
  const others = state.tabs.filter(t => t.open && t.id !== tabId);
  if (others.length === 0) return false; // the last tab: the recording ends (below)
  const index = liveIndexOf(ordinal);
  state.tabs[ordinal] = { ...state.tabs[ordinal], open: false };
  tabNavigations.delete(tabId);
  const step = { kind: 'close-tab', ordinal, index, at: Date.now() };
  if (state.tabId == null) { state.pendingTabSteps.push(step); persistRecordingState(); return true; }
  if (state.tabId !== tabId) {
    // A tab in the background closed: the recorded tab records it.
    persistRecordingState();
    chrome.tabs.sendMessage(state.tabId, { type: 'RECORDER_TAB_STEPS', steps: [step] }, { frameId: 0 }).catch(() => {
      state.pendingTabSteps.push(step); persistRecordingState();
    });
    return true;
  }
  // The recorded tab itself closed. Its page stored what it had not sent; the tab that
  // takes over (the one Chrome shows next, when it is part of the recording) re-sends it
  // and records the close and the switch.
  state.tabId = null;
  state.frameState = null;
  state.pendingTabSteps.push(step);
  persistRecordingState();
  syncCaptureListeners();
  await new Promise(r => setTimeout(r, 300)); // Chrome picks the next tab
  for (const t of others) {
    let info = null;
    try { info = await chrome.tabs.get(t.id); } catch { info = null; }
    if (info && info.active) {
      if (await followTab(t.id)) chrome.tabs.sendMessage(t.id, { type: 'RECORDER_ADOPT' }, { frameId: 0 }).catch(() => {});
      break;
    }
  }
  return true;
}

// ── Frames ────────────────────────────────────────────────────────────────────────────
// A step recorded inside an iframe comes here from that frame's content script. The
// worker works out WHERE it happened: for every frame from that one up to the page, the
// parent frame's content script names the <iframe> element holding it (selectors, like a
// click's) and webNavigation gives the frame's address. Nothing goes through the page
// (no postMessage): a payment frame's steps are not shown to the page that embeds it.
const MAX_FRAME_DEPTH = 6;
async function frameChainFor(tabId, frameId) {
  const chain = [];
  let current = frameId;
  for (let depth = 0; current !== 0; depth++) {
    if (depth >= MAX_FRAME_DEPTH) return null;
    let info = null;
    try { info = await chrome.webNavigation.getFrame({ tabId, frameId: current }); } catch { info = null; }
    if (!info || info.parentFrameId == null || info.parentFrameId < 0) return null;
    // The frame introduces itself to its parent document with a one-time token, and the
    // parent says which <iframe> element that was (recorder/frameLocator.js).
    const token = crypto.randomUUID();
    let located = null;
    try {
      await chrome.tabs.sendMessage(tabId, { type: 'FRAME_ANNOUNCE', token }, { frameId: current });
      located = await chrome.tabs.sendMessage(tabId, { type: 'FRAME_LOCATE', token }, { frameId: info.parentFrameId });
    } catch { located = null; }
    const selectors = Array.isArray(located?.selectors) ? located.selectors.slice(0, 7) : [];
    const url = /^https?:/.test(info.url || '') ? info.url : null;
    if (!selectors.length && !url) return null; // nothing would find this frame again
    chain.unshift({ selectors, url, name: located?.name || null });
    current = info.parentFrameId;
  }
  return chain.length ? chain : null;
}

// Handing a frame's step to the recorded page. That page may be between two documents
// (the step caused a navigation): tried again for a few seconds.
async function deliverToRecorder(tabId, message, { tries = 20, gapMs = 300 } = {}) {
  for (let i = 0; i < tries; i++) {
    if (!state.isRecording || state.tabId !== tabId) return false;
    try { const r = await chrome.tabs.sendMessage(tabId, message, { frameId: 0 }); if (r && r.ok) return true; } catch { /* no page yet */ }
    await new Promise(r => setTimeout(r, gapMs));
  }
  return false;
}
// Steps from frames still on their way to the recorded page (Stop waits for them).
let frameSteps = Promise.resolve();

async function tellFrames(tabId, message) {
  let frames = [];
  try { frames = await chrome.webNavigation.getAllFrames({ tabId }) || []; } catch { frames = []; }
  return Promise.all(frames.filter(f => f.frameId !== 0).map(f =>
    Promise.race([chrome.tabs.sendMessage(tabId, message, { frameId: f.frameId }).catch(() => null), new Promise(r => setTimeout(() => r(null), 1500))])));
}

const OVERLAY_FONT_PATH = 'fonts/inter-latin-wght-normal.woff2';
let overlayFontBase64 = null;

const messageHandlers = {
  // How many requests the asking page made within a second of `since` (a press) have no answer yet.
  OPEN_REQUESTS: ({ since }, sender) => ({ open: [...openRequests.values()].filter(r => r.tabId === sender?.tab?.id && r.at >= since - 50 && r.at < since + 1500).length }),
  // "Copy an element": the popup starts it for the tab the person looks at.
  async COPY_ELEMENT_START(message) { return startCopyElement(message.tabId); },
  // An element inside a frame: the page it is on, and how to find the frame again.
  async COPY_ELEMENT_PLACE(_message, sender) {
    if (!sender?.tab) return { error: 'No page' };
    return { url: sender.tab.url || '', frameChain: await frameChainFor(sender.tab.id, sender.frameId) };
  },
  async COPY_ELEMENT_DONE(message, sender) {
    if (!sender?.tab) return { ok: false };
    copyingIn = null;
    const said = message.cancelled ? '' : message.ok ? `Copied${message.name ? ` “${message.name}”` : ''}. In Replayable, open the element and choose “Paste a copied element”.` : (COPY_ELEMENT_SAID[message.why] || COPY_ELEMENT_SAID.nothing);
    await chrome.tabs.sendMessage(sender.tab.id, { type: 'COPY_ELEMENT_END', ok: !!message.ok, said }).catch(() => {});
    return { ok: true };
  },
  // A picture of what the recorded tab shows now, for the recorder's own preview of a
  // "Looks the same as last time" check. Only for the tab that asks, and only its window.
  async CAPTURE_VISIBLE(_message, sender) {
    await rehydrated;
    // Only the top page of the tab that is being recorded, never a frame inside it or another tab.
    if (!sender?.tab?.windowId || sender.frameId !== 0 || !state.isRecording || sender.tab.id !== state.tabId) return { error: 'Only the page being recorded can ask for its own picture' };
    const dataUrl = await chrome.tabs.captureVisibleTab(sender.tab.windowId, { format: 'png' });
    return { dataUrl };
  },
  // From the popup's Record (see beginRecording). A failure throws: the popup gets `{ error }`.
  async START_RECORDING({ projectId, title, tabId }) {
    return beginRecording({ projectId, title, tabId });
  },
  // "Record steps here" on the dashboard's test page (QA_RECORD_INTO through the page
  // bridge): a recording whose steps are inserted into that test after `afterSequence`,
  // in a new tab on `startUrl` (or the page the test is on at that step). Refused when the
  // recorder is signed in to another workspace than the test's: the test is then not
  // there for this sign-in (404), and nothing opens.
  // Answers { ok: true, tabId } or { ok: false, error }.
  // "Open my site" on the dashboard's welcome page: the site, and this recorder's window on it, so that a
  // new person does not have to find an icon Chrome hides behind the puzzle piece. Answers at once.
  async OPEN_SITE({ url }, sender) {
    const { backendUrl } = await chrome.storage.local.get(['backendUrl']);
    const own = await resolveDashboardUrl(backendUrl);
    if (!sender?.tab || sender.frameId || !isDashboardOrigin(sender.origin || new URL(sender.url).origin, resolveBackend(backendUrl), own) || !/^https?:\/\//i.test(String(url))) return { ok: false };
    const tab = await chrome.tabs.create({ url, active: true, windowId: sender.tab.windowId });
    (async () => {
      await tabLoaded(tab.id);
      if ((await chrome.tabs.get(tab.id).catch(() => null))?.active) await chrome.action.openPopup({ windowId: tab.windowId });
    })().catch(() => { /* an older Chrome: the page says where the icon is */ });
    return { ok: true };
  },
  async RECORD_INTO({ sessionId, afterSequence, startUrl = null, testName = '', orgId = null }, sender) {
    await rehydrated;
    const { backendUrl, backendApiKey, dashboardInfo } = await chrome.storage.local.get(['backendUrl', 'backendApiKey', 'dashboardInfo']);
    const base = resolveBackend(backendUrl);
    const known = dashboardInfo && dashboardInfo.backend === base ? dashboardInfo.url : null;
    const origin = sender?.origin || (sender?.url ? (() => { try { return new URL(sender.url).origin; } catch { return null; } })() : null);
    if (!sender?.tab || sender.frameId || !origin || !isDashboardOrigin(origin, base, known || await resolveDashboardUrl(backendUrl))) return { ok: false, error: 'Only the Replayable dashboard can start this' };
    if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 100) return { ok: false, error: 'No test was named' };
    const after = Math.floor(Number(afterSequence));
    if (!Number.isFinite(after) || after < 0) return { ok: false, error: 'No position in the test was named' };
    if (browserRunner.isReplaying()) return { ok: false, error: 'A test is running in this browser. Wait for it to finish, then try again.' };
    if (state.isRecording) return { ok: false, error: 'The recorder is already recording. Stop that recording first.' };
    if (!signedInFor({ backendUrl, backendApiKey })) return { ok: false, error: 'The recorder is not signed in. Connect it first, then try again.' };
    const headers = { Authorization: `Bearer ${backendApiKey}` };
    let session = null; let actions = []; let status = 0; let me = null;
    try {
      const res = await fetch(`${base}/api/sessions/${encodeURIComponent(sessionId)}`, { headers, cache: 'no-store' });
      status = res.status;
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) { session = data.session; actions = data.actions || []; }
    } catch { return { ok: false, error: 'Replayable could not be reached. Check your connection and try again.' }; }
    try { const r = await fetch(`${base}/api/auth/me`, { headers, cache: 'no-store' }); me = await r.json().catch(() => null); } catch { me = null; }
    const refusal = recordIntoRefusal({ status, session, me, orgId });
    if (refusal) return { ok: false, error: refusal };
    const url = recordIntoStartUrl({ startUrl, actions, afterSequence: after });
    if (!url) return { ok: false, error: 'This test has no page to start on. Add a "Go to" step first, or record a new test.' };
    const page = recordablePage(url, { own: ownOrigins(base, known) });
    if (!page.ok) return { ok: false, error: UNRECORDABLE_MESSAGE };
    const tab = await chrome.tabs.create({ url, active: true, ...(sender.tab.windowId != null ? { windowId: sender.tab.windowId } : {}) });
    await tabLoaded(tab.id);
    const name = String(testName || session.title || 'this test').slice(0, 200);
    await chrome.storage.local.set({ [INSERT_STATE_KEY]: newInsertState({ sessionId, afterSequence: after, testName: name }) });
    try {
      await beginRecording({ projectId: session.project_id || null, title: name, tabId: tab.id, insert: { sessionId, afterSequence: after, testName: name } });
    } catch (err) {
      await chrome.storage.local.remove(INSERT_STATE_KEY);
      return { ok: false, error: String(err?.message || err) };
    }
    return { ok: true, tabId: tab.id };
  },
  // A batch of the insert-mode recording (SyncService._sendInsert), from the recorded tab.
  // Answers { ok, status, inserted, actions: [{ id, sequence, clientId, arrivalIndex }], error? }.
  async INSERT_ACTIONS({ sessionId, actions }, sender) {
    await rehydrated;
    if (!state.insert || state.insert.sessionId !== sessionId) return { ok: false, status: 409, error: 'This recording is not adding steps to that test' };
    if (sender?.tab?.id != null && openTabOrdinal(sender.tab.id) < 0) return { ok: false, status: 403, error: 'Not a tab of this recording' };
    const r = await insertSender.send(sessionId, Array.isArray(actions) ? actions : []);
    // The confirmed ones leave the page's unload copy, as for a normal batch.
    if (r.actions?.length) await dropConfirmedPending(JSON.stringify({ actions: r.actions }), JSON.stringify({ ok: true }));
    return r;
  },
  // Undo of a step this recording inserted: the next one goes where it was.
  async INSERT_STEP_REMOVED({ sequence }) {
    await rehydrated;
    if (!state.insert) return { ok: false };
    return insertSender.removed(sequence);
  },
};

// Waits (bounded) until a tab has finished loading, so the recorder can be started in it.
function tabLoaded(tabId, timeoutMs = 20000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (done) return; done = true; chrome.tabs.onUpdated.removeListener(onUpdated); clearTimeout(timer); resolve(); };
    const onUpdated = (id, info) => { if (id === tabId && info.status === 'complete') finish(); };
    const timer = setTimeout(finish, timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.get(tabId).then(t => { if (t?.status === 'complete') finish(); }).catch(finish);
  });
}

// Answers { ok: true } only when the recorder is running in the tab and the backend
// has the test (a new one, or for `insert` the one the steps go into). Anything else
// throws with the recording state rolled back: a start that failed must not leave the
// badge on REC and the popup on "Recording".
async function beginRecording({ projectId, title, tabId, insert = null }) {
  await rehydrated;
  if (browserRunner.isReplaying()) throw new Error('A test is running in this browser. Wait for it to finish before recording.');
  if (state.isRecording) throw new Error('A recording is already in progress. Stop it before starting another.');
  await endCopyElement(tabId); // its first click is the recording's
  let tab = null;
  try { tab = await chrome.tabs.get(tabId); } catch { tab = null; }
  const { backendUrl, dashboardInfo } = await chrome.storage.local.get(['backendUrl', 'dashboardInfo']);
  const base = resolveBackend(backendUrl);
  const page = recordablePage(tab?.url, { own: ownOrigins(base, dashboardInfo?.backend === base ? dashboardInfo.url : null) });
  if (!tab || !page.ok) throw new Error(UNRECORDABLE_MESSAGE);
  // `starting` until the page has answered RECORDER_START. On a page that is still loading
  // that takes seconds, and the page's own script loads in between: it saw "this tab is
  // being recorded" beside the PREVIOUS test (closed), took the recording for lost and
  // ended the new one with "The recording ended by itself" (owner, 2026-12-18: "recording
  // stopped but I just started recording"). While `starting`, a page that loads waits for
  // RECORDER_START (content/index.js restoreIfRecording) and RECORDING_LOST is refused.
  state.isRecording = true; state.starting = true; state.isPaused = false; state.pausedUrl = null; state.tabId = tabId; state.capturedHeaders = {};
  state.navigation = null; state.lastInteractionAt = null; state.actionCount = 0; state.stepCount = 0;
  // What an earlier recording left to be said (it ended while its page could not be told,
  // its tab was closed) is not said during this one.
  chrome.storage.local.remove(['justSaved', ENDED_KEY, 'recordingNotice']).catch(() => {});
  state.tabs = [{ id: tabId, open: true }]; state.pendingTabSteps = []; state.frameState = null; tabNavigations.clear();
  state.insert = insert || null;
  try {
    persistRecordingState();
    syncCaptureListeners();
    await loadOwnBackend();
    await clearNetworkBuffer();
    // Register interceptor as document_start so it captures bodies on every
    // navigation before the first request fires (not just after page load).
    await registerInterceptorScript();
    try { await ensureContentScript(tabId); }
    catch { throw new Error(UNRECORDABLE_MESSAGE); } // a page Chrome lets no extension into
    await injectNetworkInterceptor(tabId); // also inject immediately into current tab
    let reply = null;
    try { reply = await chrome.tabs.sendMessage(tabId, { type: 'RECORDER_START', projectId, title, ...(insert ? { insert } : {}) }, { frameId: 0 }); }
    catch { throw new Error('The page did not answer. Reload it and start again.'); }
    if (!reply || reply.ok === false) throw new Error(reply?.error || 'The recording could not be started on this page.');
  } catch (err) {
    await resetRecordingState();
    throw err;
  }
  state.starting = false;
  persistRecordingState();
  BadgeService.setRecording();
  return { ok: true };
}

// The rest of the handlers (one object; split only so beginRecording sits next to START_RECORDING).
Object.assign(messageHandlers, {
  // Stop, from the popup or the toolbar (which only forwards the press here). The content
  // script saves what is left and closes the test; when it cannot, the recording stays
  // open and paused, the answer says `stillRecording`, and nothing is opened: both the
  // toolbar and the popup then offer "Retry save", which is this same message again.
  async STOP_RECORDING(_message, sender) {
    await rehydrated;
    const recordedTab = state.tabId;
    let unsent = 0;
    let completed = true;
    let reached = false;
    if (state.tabId) {
      // RECORDER_STOP answers only once the content script has drained its queue and
      // completed the session, so the dashboard opened below shows every step.
      try {
        const reply = await chrome.tabs.sendMessage(state.tabId, { type: 'RECORDER_STOP' }, { frameId: 0 });
        if (reply && reply.stillRecording) {
          state.isPaused = true; state.pausedUrl = (await chrome.tabs.get(state.tabId).catch(() => null))?.url || null; BadgeService.setPaused();
          persistRecordingState();
          return { ok: true, stillRecording: true, unsent: Number(reply.unsent) || 0, completed: false, auth: !!reply.auth };
        }
        if (reply && typeof reply.unsent === 'number') { reached = true; unsent = reply.unsent; completed = reply.completed !== false; }
      } catch { /* the page is gone or cannot be reached */ }
    }
    // No page finished the test (closed tab, a page the content script cannot run on):
    // the worker sends what the page stored and closes it.
    const silentTab = reached ? null : state.tabId;
    if (!reached) ({ unsent, completed } = await finishFromWorker());
    const insert = state.insert;
    await insertSender.idle();
    await resetRecordingState();
    // The page did not take part, so its toolbar would just be gone: it is told what happened.
    if (silentTab != null) {
      const done = unsent === 0 && completed;
      const summary = await savedSummary();
      tellEnded(silentTab, {
        sessionId: done ? summary.sessionId : null, saved: done,
        textElsewhere: done ? `✓ ${savedText({ title: '', steps: insert ? null : summary.steps, added: !!insert })}` : null,
        text: done
          ? `✓ ${savedText({ title: insert ? (insert.testName || summary.title) : summary.title, steps: insert ? null : summary.steps, added: !!insert })}`
          : `The recording was stopped, but ${unsent > 0 ? `${unsent} ${unsent === 1 ? 'step is' : 'steps are'} not saved yet` : 'the test could not be marked as finished'}. Open the recorder and press Retry save.`,
      });
    }
    if (!insert && unsent === 0 && completed) await rememberRecorded();
    // Take the user to the saved test (setting `openDashboardOnStop`, on unless turned off).
    // Never when something is unsaved: a dashboard page would look like a finished test.
    // Steps added to an existing test: its page, at the new steps.
    const opened = unsent === 0 && completed ? (insert ? await openInsertedSteps(insert.sessionId) : await openSavedTest({ beside: recordedTab })) : null;
    // The page answers the press with a short line that says where the test is (the person
    // is still on their site). Not after steps were added to a test: that page came to the front.
    if (reached && !insert && unsent === 0 && completed && recordedTab != null) {
      try {
        const { sessionState } = await chrome.storage.local.get(['sessionState']);
        chrome.tabs.sendMessage(recordedTab, { type: 'RECORDER_SAVED', sessionId: sessionState?.sessionId || null, title: sessionState?.title || '', where: (opened?.beside ? 'beside' : opened?.where) || null }, { frameId: 0 }).catch(() => {});
      } catch { /* the line is not said */ }
    }
    // Stop was pressed on the page, so the popup was not there to say "saved": it says so the
    // next time it is opened (`justSaved`, read by the popup, for ten minutes).
    const fromPage = !!sender?.tab && !String(sender.url || '').startsWith(chrome.runtime.getURL(''));
    if (fromPage && unsent === 0 && completed) {
      try {
        const { sessionState } = await chrome.storage.local.get(['sessionState']);
        if (sessionState?.sessionId) await chrome.storage.local.set({ justSaved: { sessionId: sessionState.sessionId, inserted: !!insert, opened: (opened?.beside ? 'beside' : opened?.where) || null, at: Date.now() } });
      } catch { /* the popup then opens on its start screen, as before */ }
    }
    return { ok: true, opened, unsent, completed, ...(insert ? { inserted: true } : {}) };
  },
  // "Retry save" in the popup for a test whose tab is gone (sessionState.status 'unsaved').
  async RETRY_SAVE() {
    await rehydrated;
    if (state.isRecording) return messageHandlers.STOP_RECORDING();
    const { unsent, completed } = await finishFromWorker();
    const opened = unsent === 0 && completed ? await openSavedTest() : null;
    return { ok: true, opened, unsent, completed };
  },
  // Request headers the browser added on its own during this recording (header-injecting
  // extensions, proxies). The content script sends them with the session so runs reuse them.
  // Shape: { host: { name: value } }; the backend keeps only hosts the session recorded on.
  // A page that loaded asks whether a recording ended on its tab without it (see tellEnded).
  async RECORDING_ENDED_HERE(_message, sender) {
    await rehydrated;
    const { [ENDED_KEY]: ended } = await chrome.storage.local.get(ENDED_KEY);
    if (!ended) return { mine: false };
    // A new recording is on: what the earlier one left is not said over it.
    if (state.isRecording) { await chrome.storage.local.remove(ENDED_KEY); return { mine: false }; }
    if (Date.now() - (Number(ended.at) || 0) > 3 * 60 * 1000) { await chrome.storage.local.remove(ENDED_KEY); return { mine: false }; }
    if (sender?.tab?.id == null || sender.tab.id !== ended.tabId) return { mine: false };
    await chrome.storage.local.remove(ENDED_KEY);
    return { mine: true, text: endedNoteFor(ended, sender.url || sender.tab.url), sessionId: ended.sessionId || null, saved: ended.saved !== false };
  },
  // The recorded page found that it cannot go on (its test is closed or gone, or the
  // recorder could not start on it): the recording ends here, the test is closed with
  // what it has, and the page says so itself. Only the recorded tab may ask.
  async RECORDING_LOST(_message, sender) {
    await rehydrated;
    if (!state.isRecording || state.starting || sender?.tab?.id == null || sender.tab.id !== state.tabId) return { ok: false };
    const { unsent, completed } = await finishFromWorker();
    await insertSender.idle();
    await resetRecordingState();
    const summary = await savedSummary();
    const text = endedText({ why: 'lost', saved: summary.steps, unsent, title: summary.title });
    await chrome.storage.local.set({ recordingNotice: { text, saved: unsent === 0 && completed, at: Date.now() } });
    if (unsent === 0 && completed && summary.sessionId) await chrome.storage.local.set({ justSaved: { sessionId: summary.sessionId, inserted: false, opened: null, at: Date.now() } });
    return { ok: true, text, sessionId: summary.sessionId, saved: unsent === 0 && completed };
  },
  async GET_CAPTURED_HEADERS() { await rehydrated; return { ok: true, headersByHost: { ...(state.capturedHeaders || {}) } }; },
  async PAUSE_RECORDING() {
    await rehydrated;
    // Where it was paused: resumed on another page, the test opens that one (content recordWhereResumed).
    if (!state.isPaused) state.pausedUrl = state.tabId ? (await chrome.tabs.get(state.tabId).catch(() => null))?.url || null : null;
    state.isPaused = true; BadgeService.setPaused();
    persistRecordingState();
    if (state.tabId) await chrome.tabs.sendMessage(state.tabId, { type: 'RECORDER_PAUSE' });
    return { ok: true };
  },
  async RESUME_RECORDING() {
    await rehydrated;
    const pausedUrl = state.pausedUrl || null;
    state.isPaused = false; state.pausedUrl = null; BadgeService.setRecording();
    persistRecordingState();
    if (state.tabId) await chrome.tabs.sendMessage(state.tabId, { type: 'RECORDER_RESUME', pausedUrl });
    return { ok: true };
  },
  // The popup's Undo: the same undo the toolbar's button does, in the recorded page (the
  // page owns the undo list; a step from an earlier page cannot be taken back).
  async UNDO_LAST_STEP() {
    await rehydrated;
    if (!state.isRecording || !state.tabId) return { ok: false, error: 'Nothing is being recorded' };
    const r = await chrome.tabs.sendMessage(state.tabId, { type: 'RECORDER_UNDO' }, { frameId: 0 }).catch(() => null);
    return r || { ok: false, error: 'The recorded page did not answer' };
  },
  async TOGGLE_INSPECTOR({ enabled }) {
    await rehydrated;
    state.isInspecting = enabled;
    if (state.tabId) await chrome.tabs.sendMessage(state.tabId, { type: 'INSPECTOR_TOGGLE', enabled });
    return { ok: true };
  },
  async SPACING_TOGGLE({ enabled }) {
    await rehydrated;
    if (state.tabId) await chrome.tabs.sendMessage(state.tabId, { type: 'SPACING_TOGGLE', enabled });
    return { ok: true };
  },
  // The network buffer can be megabytes; callers ask for it with GET_NETWORK_EVENTS.
  async GET_STATE(_message, sender) {
    await rehydrated;
    const { networkEventBuffer, ...rest } = state;
    // Whether the asking page is the tab being recorded: null when the caller is not a
    // tab (the popup) or nothing is recording. Other tabs (a dashboard opened from the
    // toolbar, a tab the user switches to) must not mount a recorder of their own.
    // (While the recording waits for the person to choose one of its tabs, no tab is.)
    const isRecordedTab = sender?.tab?.id != null && state.isRecording ? sender.tab.id === state.tabId : null;
    return { ...rest, isRecordedTab, networkEventCount: networkEventBuffer.length, replay: browserRunner.status() };
  },
  // Sign in through the dashboard: start a hand-off with the backend, open /connect in a tab,
  // poll for the approved session and store it like any other credential. Runs here because
  // the popup closes as soon as the tab takes focus. The popup reads HANDOFF_STATUS.
  async HANDOFF_START({ backendUrl }) { return startHandoff(resolveBackend(backendUrl), { openTab: true }); },
  // The dashboard's "Connect the recorder" (welcome page, Home), through the content-script
  // bridge: the same hand-off, but no /connect tab: the page approves the code with the
  // person's own session after an explicit click. Only the dashboard's exact origin may
  // ask (the content script checks too; this is the second lock). Already signed in to
  // this backend → { already: true } and nothing starts.
  async CONNECT_FROM_DASHBOARD(_message, sender) {
    const { backendUrl, backendApiKey, dashboardInfo } = await chrome.storage.local.get(['backendUrl', 'backendApiKey', 'dashboardInfo']);
    const base = resolveBackend(backendUrl);
    const known = dashboardInfo && dashboardInfo.backend === base ? dashboardInfo.url : null;
    const origin = sender?.origin || (sender?.url ? (() => { try { return new URL(sender.url).origin; } catch { return null; } })() : null);
    if (!sender?.tab || sender.frameId || !origin || !isDashboardOrigin(origin, base, known || await resolveDashboardUrl(backendUrl))) return { error: 'Only the Replayable dashboard can connect the recorder' };
    if (signedInFor({ backendUrl, backendApiKey })) return { already: true };
    const r = await startHandoff(base, { openTab: false });
    return { code: r.code };
  },
  HANDOFF_STATUS() { return handoff ? { code: handoff.code, state: handoff.state, error: handoff.error, connectUrl: handoff.connectUrl || null, via: handoff.via || 'popup' } : null; },
  // The popup opened: the person has seen it, the ✓ has done its job.
  async POPUP_OPENED() { await clearSignedInBadge(); return { ok: true }; },
  HANDOFF_CANCEL() { if (handoff?.timer) clearTimeout(handoff.timer); handoff = null; return { ok: true }; },
  // "Run in this browser": from the popup (the recording just saved) or from the dashboard
  // through the content-script bridge. Creates the run and replays it in a new tab, or in
  // a new window when the popup's "Open in a new window" setting is on (both entry points
  // honour the one stored preference).
  // `confirmedHosts`, `confirmedVersion` (the mark of the steps they were asked about): the sites the user agreed this run may open. A run replays clicks and
  // typing in the user's own signed-in browser and sends screenshots to the platform, and
  // its steps are written by whoever can edit the session, so the user is shown where it
  // will go before anything opens. Without (or with a stale) confirmation the answer is
  // { needsConfirm, hosts } and nothing runs.
  // `speed` (normal | slow | step, replay/replaySpeed.js): what the dashboard's run dialog
  // chose; without it the popup's stored "Speed" setting (`browserRunSpeed`) applies.
  // `environmentId` and `row`: what the person chose in the run window or the popup ('none' = without).
  // `clean`: forget the tested site first (replay/startClean.js); not said ("Run again"): as the last time.
  async START_BROWSER_RUN({ sessionId, environmentId = null, row = null, openResults = false, confirmedHosts = null, confirmedVersion = null, speed = null, clean = null }) {
    await rehydrated;
    if (!sessionId) throw new Error('sessionId is required');
    const { backendUrl, backendApiKey, browserRunNewWindow, browserRunSpeed } = await chrome.storage.local.get(['backendUrl', 'backendApiKey', 'browserRunNewWindow', 'browserRunSpeed']);
    const base = resolveBackend(backendUrl);
    const { hosts, version, othersEdit, clean: site } = await browserRunPlan({ base, key: backendApiKey, sessionId, environmentId, row });
    const known = await knownTest(chrome.storage.local, backendApiKey, sessionId).catch(() => null);
    const changed = othersEdit && !!known && !!version && known.version !== version;
    // A yes counts for the steps it was given for: the box may have stood open while a teammate changed them.
    const said = Array.isArray(confirmedHosts) && (!othersEdit || !version || confirmedVersion === version);
    const agreed = new Set(said ? confirmedHosts.map(String) : changed || confirmedHosts ? [] : known?.hosts || []);
    const forget = typeof clean === 'boolean' ? clean : !!known?.clean;
    if (hosts.some(h => !agreed.has(h))) return { needsConfirm: true, hosts, version, changed, forgets: forget ? site : null };
    await endCopyElement();
    const dashboardUrl = await resolveDashboardUrl(backendUrl);
    const prepare = forget ? () => startClean({ base, key: backendApiKey, sessionId, environmentId, row, dashboardUrl, hosts }) : null;
    const started = await browserRunner.start({ sessionId, environmentId, row, openResults, dashboardUrl, prepare, newWindow: !!browserRunNewWindow, allowedHosts: hosts, speed: normalizeSpeed(speed ?? browserRunSpeed) });
    syncCaptureListeners();
    await rememberTest(chrome.storage.local, backendApiKey, sessionId, { hosts, version, clean: forget }).catch(() => {});
    return started;
  },
  // "Next step" on the replay banner of a step-by-step run. Only the replay tab may press it.
  async NEXT_BROWSER_STEP(_message, sender) {
    const replayTab = browserRunner.replayTabId();
    if (sender?.tab?.id != null && sender.tab.id !== replayTab) return { ok: false, error: 'No test is running in this tab' };
    return { ok: browserRunner.next() };
  },
  // The Stop button on the replay banner (content/index.js). Only the tab the test is
  // running in may end it.
  async STOP_BROWSER_RUN(_message, sender) {
    const replayTab = browserRunner.replayTabId();
    if (sender?.tab?.id != null && sender.tab.id !== replayTab) return { ok: false, error: 'No test is running in this tab' };
    return { ok: browserRunner.stop() };
  },
  // Backend calls on behalf of content scripts (page CSP cannot block the extension origin).
  // Only the configured backend may be reached this way.
  // The overlay's font, as base64 bytes. A content script cannot load a file of the
  // extension unless it is web-accessible (which would let every site detect the extension),
  // and a font URL would be subject to the host page's CSP; a FontFace made from bytes is
  // neither. Read once per worker life.
  async GET_OVERLAY_FONT() {
    if (!overlayFontBase64) {
      const res = await fetch(chrome.runtime.getURL(OVERLAY_FONT_PATH));
      if (!res.ok) return { error: `font ${res.status}` };
      const bytes = new Uint8Array(await res.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      overlayFontBase64 = btoa(bin);
    }
    return { ok: true, data: overlayFontBase64 };
  },
  async BACKEND_FETCH(message) {
    const { backendUrl } = await chrome.storage.local.get('backendUrl');
    const base = resolveBackend(backendUrl);
    if (!String(message.url).startsWith(base + '/')) throw new Error('refused: not the configured backend');
    const result = await performBackendFetch(message);
    if (message.confirmsPending && result.ok) await dropConfirmedPending(message.body, result.text);
    return result;
  },
  // An error a script logged inside an iframe: the page's top frame keeps the page's errors
  // (for "Page is healthy" checks, while recording and during a run in this browser).
  async PAGE_ERROR_EVENT({ error }, sender) {
    if (sender?.tab?.id != null && sender.frameId) chrome.tabs.sendMessage(sender.tab.id, { type: 'PAGE_ERROR_FORWARD', error }, { frameId: 0 }).catch(() => {});
    return { ok: true };
  },
  // A file the page handed the browser through a link (recorder/downloadCapture.js), from
  // any frame: joined with what this worker sees itself (onNavigationResponse).
  async DOWNLOAD_EVENT({ download }, sender) {
    if (sender?.tab?.id != null) await noteDownload(sender.tab.id, download);
    return { ok: true };
  },
  // A native dialog answered inside an iframe: the top frame owns the recording.
  async DIALOG_EVENT({ dialog }, sender) {
    const { isRecording, tabId } = await getRecordingState();
    if (isRecording && sender?.tab?.id === tabId && sender.frameId) {
      chrome.tabs.sendMessage(tabId, { type: 'DIALOG_EVENT_FORWARD', dialog }, { frameId: 0 }).catch(() => {});
    }
    return { ok: true };
  },
  // Open the recording that is in progress (or just finished) on the dashboard's session
  // page, so the user can see every step and check saved so far. The content script
  // asks for this; it has no tab or dashboard-origin access of its own.
  async OPEN_SESSION_IN_DASHBOARD() {
    const { sessionState, backendUrl } = await new Promise(r => chrome.storage.local.get(['sessionState', 'backendUrl'], r));
    if (!sessionState?.sessionId) return { ok: false, error: 'No recording in progress' };
    const r = await openDashboardPath(`/sessions/${sessionState.sessionId}`, backendUrl);
    return { ok: true, ...r };
  },
  // Opens a check by its kind in the recorded tab. Only the extension's own pages can send
  // this (the automated end-to-end checks drive every kind of check with it; the toolbar's
  // menu offers people two).
  async START_CHECK({ kind }, sender) {
    await rehydrated;
    // From one of the extension's own pages (its address), never from a page's content script.
    const own = typeof sender?.url === 'string' && sender.url.startsWith(chrome.runtime.getURL(''));
    if (!own || typeof kind !== 'string' || !state.isRecording || state.tabId == null) return { ok: false };
    try { return await chrome.tabs.sendMessage(state.tabId, { type: 'START_CHECK', kind }, { frameId: 0 }); } catch { return { ok: false }; }
  },
  // Any dashboard path (the popup's "Open in dashboard", a run's results page).
  async OPEN_DASHBOARD_PATH({ path }) {
    if (typeof path !== 'string' || !path.startsWith('/')) throw new Error('path must start with /');
    const { backendUrl } = await new Promise(r => chrome.storage.local.get(['backendUrl'], r));
    const r = await openDashboardPath(path, backendUrl);
    return { ok: true, ...r };
  },
  // ── Frames and tabs (see the two sections above the handlers) ──
  // A step recorded inside an iframe of the recorded tab. Answers once the recorded page
  // has it (or could not be given it).
  async FRAME_STEP({ action }, sender) {
    const { isRecording, tabId } = await getRecordingState();
    if (!isRecording || !action || sender?.tab?.id !== tabId || !sender.frameId) return { ok: false };
    const run = async () => {
      const frameChain = await frameChainFor(tabId, sender.frameId);
      // A frame that cannot be named is not recorded as a step on the page: say so instead.
      if (!frameChain) { chrome.tabs.sendMessage(tabId, { type: 'RECORDER_NOTICE', notice: 'frame-unknown' }, { frameId: 0 }).catch(() => {}); return false; }
      // `url` is the page the step belongs to, like every other step; the frame's own
      // address is in the chain.
      let pageUrl = action.url;
      try { pageUrl = (await chrome.tabs.get(tabId)).url || pageUrl; } catch { /* keep the frame's */ }
      return deliverToRecorder(tabId, { type: 'FRAME_STEP_FORWARD', action: { ...action, url: pageUrl, frameChain } });
    };
    const done = frameSteps.then(run, run);
    frameSteps = done.catch(() => {});
    return { ok: await done.catch(() => false) };
  },
  // The recorded page says what its recorder is doing; the frames follow.
  async FRAME_STATE({ frameState }, sender) {
    const { isRecording, tabId } = await getRecordingState();
    if (!isRecording || sender?.tab?.id !== tabId || (sender.frameId || 0) !== 0) return { ok: false };
    state.frameState = frameState || null;
    persistRecordingState();
    await tellFrames(tabId, { type: 'FRAME_RECORDER_STATE', frameState: { recording: true, ...(state.frameState || {}) } });
    return { ok: true };
  },
  // A frame that has just loaded asks whether it is inside the recorded tab.
  async GET_FRAME_STATE(_message, sender) {
    const { isRecording, tabId } = await getRecordingState();
    if (!isRecording || sender?.tab?.id !== tabId) return { recording: false };
    return { recording: true, ...(state.frameState || { active: false }) };
  },
  // Stop (or a move to another tab): every frame records the text still being typed, and
  // the answer waits until those steps have reached the recorded page.
  async FLUSH_FRAMES(_message, sender) {
    const { isRecording, tabId } = await getRecordingState();
    if (!isRecording || sender?.tab?.id !== tabId) return { ok: false };
    await tellFrames(tabId, { type: 'FRAME_FLUSH' });
    await frameSteps.catch(() => {});
    return { ok: true };
  },
  // A page became the one the person is looking at. When it is a tab of the recording
  // other than the recorded one, the recording moves to it: { follow: true } tells that
  // page to take over (content/index.js adoptRecording).
  async TAB_ACTIVE(_message, sender) {
    const { isRecording, tabId } = await getRecordingState();
    const from = sender?.tab?.id;
    if (!isRecording || from == null || (sender.frameId || 0) !== 0) return { follow: false };
    if (from === tabId) return { follow: false, recorded: true };
    if (openTabOrdinal(from) < 0) return { follow: false };
    return { follow: await followTab(from) };
  },
  // "Run in this browser": a frame reports the token its parent document posted into it.
  async FRAME_HELLO({ token }, sender) {
    if (sender?.tab?.id != null && sender.frameId) browserRunner.noteFrameHello(token, sender.tab.id, sender.frameId);
    return { ok: true };
  },
  // The tab that took over has recorded the switch-tab / close-tab steps it was given.
  async TAB_STEPS_RECORDED({ upTo }, sender) {
    await rehydrated;
    if (sender?.tab?.id !== state.tabId) return { ok: false };
    state.pendingTabSteps = state.pendingTabSteps.filter(s => s.at > Number(upTo));
    persistRecordingState();
    return { ok: true };
  },

  // The recorded page is about to be left by a move in the browser's history (Back,
  // Forward, or the page's own history.back()): what it knows of the move, kept for the
  // page that loads (recorder/historyMoves.js). It goes with that load's `navigation`.
  async HISTORY_LEAVING({ move }, sender) {
    const { isRecording, tabId } = await getRecordingState();
    if (!isRecording || sender?.tab?.id !== tabId || sender?.frameId || !move || typeof move !== 'object') return { ok: false };
    const kept = { value: move.value === 'back' || move.value === 'forward' ? move.value : null, times: Number(move.times) || null, key: typeof move.key === 'string' ? move.key : null, userInitiated: move.userInitiated === true, at: Date.now() };
    // The load can be known here before the page's word arrives: it joins that load.
    const nav = state.navigation;
    if (nav && !nav.leaving && (nav.transitionQualifiers || []).includes('forward_back') && Date.now() - (Number(nav.timeStamp) || 0) < 3000) { nav.leaving = kept; persistRecordingState(); }
    else leavingMove = kept;
    return { ok: true };
  },

  async ACTION_RECORDED({ count, shown, actionType }) {
    await rehydrated;
    // `shown` is what a person is told: the steps the saved test will have
    // (services/keptSteps.js). An older page sends `count` alone.
    state.stepCount = Number.isFinite(Number(shown)) ? Number(shown) : count;
    BadgeService.setCount(state.stepCount);
    // Remembered so requests buffered while no content script is attached (page
    // navigation) are anchored to the current step instead of the session start.
    state.actionCount = count;
    if (INTERACTION_TYPES.has(actionType)) state.lastInteractionAt = Date.now();
    persistRecordingState();
    return { ok: true };
  },

  async NETWORK_EVENT_RICH({ event }, sender) {
    const { capturing, tabId } = await getCaptureState();
    if (!capturing || sender?.tab?.id !== tabId || isOwnTraffic(event?.url)) return { ok: true };
    // From an iframe's content script: hand it to the top frame, which owns the live list.
    if (state.isRecording && sender?.frameId && sender.frameId !== 0 && sender.tab?.id === tabId) {
      chrome.tabs.sendMessage(tabId, { type: 'NETWORK_EVENT_RICH_FORWARD', event }, { frameId: 0 }).catch(() => {});
    }

    // Deduplicate: replace the basic webRequest entry for the same request. The rich copy
    // carries the anchor the content script computed from the request's start time.
    const rich = { ...event, _rich: true };
    const idx = state.networkEventBuffer.findIndex(e => e.id === rich.id || (!e._rich && sameRequest(e, rich)));
    if (idx !== -1) {
      const prev = state.networkEventBuffer[idx];
      replaceBuffered(idx, { ...rich, anchorStep: rich.anchorStep ?? prev.anchorStep, anchorCapturedAt: rich.anchorCapturedAt ?? prev.anchorCapturedAt, pageUrl: prev.pageUrl ?? rich.pageUrl, _paired: true });
    } else {
      pushBuffered(rich);
    }

    schedulePersist();
    return { ok: true };
  },

  // The recorded page moved requests to a step that was stamped before they started (a
  // fill, stamped at its first keystroke): keep the buffered copies in step with it.
  async NETWORK_REANCHOR({ events = [] }, sender) {
    await rehydrated;
    if (sender?.tab?.id !== state.tabId || (sender.frameId || 0) !== 0 || !Array.isArray(events)) return { ok: true };
    let changed = false;
    for (const m of events.slice(0, 500)) {
      const step = Number(m?.anchorStep), at = Number(m?.anchorCapturedAt);
      if (!m?.id || !Number.isFinite(step) || step < 1 || !Number.isFinite(at)) continue;
      const idx = state.networkEventBuffer.findIndex(e => e.id === m.id);
      if (idx === -1) continue;
      replaceBuffered(idx, { ...state.networkEventBuffer[idx], anchorStep: step, anchorCapturedAt: at });
      changed = true;
    }
    if (changed) schedulePersist();
    return { ok: true };
  },

  // axe-core for an accessibility scan, into the frame that asked, in the extension's own
  // isolated world (the content script reads window.axe there; the page never sees it).
  // With `frames` (a scan that looks inside the frames of the page): into every frame of the tab that
  // has none yet, and each is told to answer a frame of another site too, as the runner tells it
  // (assertHandlers.js loadAxeInFrames). A frame the browser keeps extensions out of is passed by.
  async INJECT_AXE(message, sender) {
    const tabId = sender?.tab?.id;
    if (tabId == null) return { ok: false, error: 'no tab' };
    try {
      if (message?.frames === true) {
        const has = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => typeof window.axe === 'object' && typeof window.axe.run === 'function' });
        const without = (has || []).filter(r => r && r.result !== true).map(r => r.frameId);
        if (without.length) await chrome.scripting.executeScript({ target: { tabId, frameIds: without }, files: ['vendor/axe.js'] });
        await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => { try { window.axe.configure({ allowedOrigins: ['<unsafe_all_origins>'] }); } catch { /* no axe in this frame */ } } });
        return { ok: true };
      }
      await chrome.scripting.executeScript({ target: { tabId, frameIds: [sender.frameId || 0] }, files: ['vendor/axe.js'] });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  },

  async GET_NETWORK_EVENTS(_message, sender) {
    await rehydrated;
    // The buffer holds request and response bodies of the recorded tab. It goes to the
    // extension's own pages and to that tab's top frame; any other tab or frame (every page
    // runs this content script) gets nothing.
    const fromTab = sender?.tab?.id;
    if (fromTab != null && !(fromTab === state.tabId && (sender.frameId || 0) === 0)) return { ok: true, events: [] };
    return { ok: true, events: state.networkEventBuffer };
  },

  async CLEAR_NETWORK_EVENTS({ mode, trackedIds = [] }) {
    if (mode === 'tracked') {
      const tracked = new Set(trackedIds);
      state.networkEventBuffer = state.networkEventBuffer.filter(e => !tracked.has(e.id));
      state.networkBufferBytes = state.networkEventBuffer.reduce((n, e) => n + sizeOf(e), 0);
      await persistNetworkBuffer();
    } else {
      await clearNetworkBuffer();
    }
    return { ok: true, events: state.networkEventBuffer };
  },
});

// How the recorded tab's page load came about (typed address, link, form submit, reload,
// back/forward). Kept for the content script of the page being loaded, which asks with
// GET_STATE as soon as it runs and gets it again with PAGE_NAVIGATED. A server redirect
// commits once, on the final URL.
chrome.webNavigation.onCommitted.addListener(async (details) => {
  if (details.frameId !== 0) return;
  const { isRecording, tabId } = await getRecordingState();
  if (isRecording && details.tabId !== tabId && openTabOrdinal(details.tabId) >= 0) {
    // A tab of the recording that is not being recorded yet (it has just opened).
    tabNavigations.set(details.tabId, { id: Date.now(), url: details.url, transitionType: details.transitionType || null, transitionQualifiers: details.transitionQualifiers || [], timeStamp: details.timeStamp || Date.now() });
    return;
  }
  if (!isRecording || details.tabId !== tabId) return;
  // What the page that was left said of a move in the history (HISTORY_LEAVING), when it
  // spoke in the last seconds: it belongs to this load and to no later one.
  const leaving = leavingMove && Date.now() - leavingMove.at < 15000 ? leavingMove : null;
  leavingMove = null;
  state.navigation = {
    id: (state.navigation?.id || 0) + 1,
    url: details.url,
    transitionType: details.transitionType || null,
    transitionQualifiers: details.transitionQualifiers || [],
    timeStamp: details.timeStamp || Date.now(),
    ...(leaving ? { leaving } : {}),
  };
  persistRecordingState();
});

chrome.webNavigation.onCompleted.addListener(async (details) => {
  if (details.frameId !== 0) return;
  browserRunner.noteNavigationCompleted(details.tabId);
  const { isRecording, tabId } = await getRecordingState();
  if (isRecording && details.tabId === tabId) {
    await ensureContentScript(tabId);
    await injectNetworkInterceptor(tabId);
    // The page's own content script has normally recorded this load already (from
    // GET_STATE); the navigation id lets it tell, so a load is one step either way.
    chrome.tabs.sendMessage(tabId, { type: 'PAGE_NAVIGATED', url: details.url, navigation: state.navigation, lastInteractionAt: state.lastInteractionAt }).catch(() => {});
  }
});

// Forward XHR/fetch network events to the recording tab so the content script
// can list them for the user to select.
function bufferBasicEvent(raw) {
  // Shape into the NetworkCapture format that loadFromBuffer and the panel expect.
  // anchorStep is unknown at SW level; the content script will use addFromRaw for
  // live events (which sets the right step). This covers the reload-gap window only.
  const shaped = {
    id: `${raw.requestId}-${raw.timeStamp || Date.now()}`,
    url: raw.url,
    method: (raw.method || 'GET').toUpperCase(),
    status: typeof raw.statusCode === 'number' ? raw.statusCode : 0,
    ts: raw.timeStamp || Date.now(),
    startedAt: raw.startedAt || null,
    anchorStep: Math.max(1, state.actionCount || 1),
    pageUrl: null,
    error: raw.error || null,
    capturedAt: raw.startedAt || Date.now(),
    _rich: false,
  };
  // Deduplicate: a NETWORK_EVENT_RICH for the same request overwrites this entry, or
  // has already arrived (the interceptor usually reports first), in which case keep it.
  const idx = state.networkEventBuffer.findIndex(e => e.id === shaped.id || (e._rich && !e._paired && sameRequest(e, shaped)));
  if (idx !== -1) {
    if (state.networkEventBuffer[idx]._rich) { state.networkEventBuffer[idx]._paired = true; return; }
    replaceBuffered(idx, shaped);
  } else {
    pushBuffered(shaped);
  }
  schedulePersist();
}

function onRequestStarted(details) {
  if (details.type !== 'xmlhttprequest' && details.type !== 'fetch' && details.type !== 'ping') return;
  if (details.tabId < 0) return;
  noteRequestStart(details);
}

// Headers the browser itself adds to page navigations of the recorded tab (see HeaderCapture.js).
async function onNavigationHeaders(details) {
  if (details.type !== 'main_frame' && details.type !== 'sub_frame') return;
  const { isRecording, tabId } = await getRecordingState();
  if (!isRecording || details.tabId !== tabId) return;
  const found = customHeadersFromRequest(details);
  if (!found) return;
  state.capturedHeaders = mergeCapturedByHost(state.capturedHeaders, details.url, found);
  persistRecordingState();
}

// The server answers a navigation with a file to save (services/downloadDetect.js): a
// download, noticed here because no page ever sees that answer.
async function onNavigationResponse(details) {
  const found = downloadFromResponse(details);
  if (!found) return;
  const { capturing, tabId } = await getCaptureState();
  if (!capturing || details.tabId !== tabId) return;
  await noteDownload(details.tabId, found);
}
// One place for every sign of a download: the page that records hears of it (its top
// frame records the step), and so does a run in this browser (its `download` step).
async function noteDownload(tabId, download) {
  if (!download || typeof download.fileName !== 'string') return;
  const { isRecording, tabId: recordedTab } = await getRecordingState();
  if (isRecording && tabId === recordedTab) { chrome.tabs.sendMessage(tabId, { type: 'DOWNLOAD_EVENT_FORWARD', download }, { frameId: 0 }).catch(() => {}); return; }
  if (browserRunner.replayTabId() === tabId) browserRunner.noteDownload(download);
}

async function onRequestCompleted(details) {
    openRequests.delete(String(details.requestId));
    if (details.type !== 'xmlhttprequest' && details.type !== 'fetch' && details.type !== 'ping') return;
    if (details.url.startsWith('chrome-extension://')) return;
    const { capturing, tabId } = await getCaptureState();
    if (!capturing || details.tabId !== tabId || isOwnTraffic(details.url)) return;
    const event = {
      requestId: String(details.requestId),
      url: details.url,
      method: details.method,
      statusCode: details.statusCode,
      timeStamp: details.timeStamp,
      startedAt: takeRequestStart(details.requestId),
      fromCache: details.fromCache,
      type: details.type,
    };
    // Buffer so events survive the content-script reload gap on page navigation.
    // The content script reads them via GET_NETWORK_EVENTS once it re-initialises.
    bufferBasicEvent(event);
    chrome.tabs.sendMessage(tabId, { type: 'NETWORK_EVENT', event }).catch(() => {});
}

async function onRequestFailed(details) {
    openRequests.delete(String(details.requestId));
    if (details.type !== 'xmlhttprequest' && details.type !== 'fetch') return;
    const { capturing, tabId } = await getCaptureState();
    if (!capturing || details.tabId !== tabId || isOwnTraffic(details.url)) return;
    const event = {
      requestId: String(details.requestId),
      url: details.url,
      method: details.method,
      statusCode: 0,
      timeStamp: details.timeStamp,
      startedAt: takeRequestStart(details.requestId),
      error: details.error,
      type: details.type,
    };
    bufferBasicEvent(event);
    chrome.tabs.sendMessage(tabId, { type: 'NETWORK_EVENT', event }).catch(() => {});
}

// The four listeners above are registered only while a recording or a replay is capturing,
// and only for its tab (see createCaptureListeners). An idle extension has no webRequest
// listener at all, so other tabs' traffic never wakes this worker.
// The worker is short-lived: after a restart mid-recording the listeners come back once
// storage has been read (`rehydrated`), so the one request that woke the worker is not
// seen here. The page's own interceptor reports that request anyway, and browser-added
// headers repeat on the next navigation.
const REQUEST_TYPES = ['xmlhttprequest', 'ping'];
const captureListeners = createCaptureListeners([
  { event: chrome.webRequest.onBeforeRequest, handler: onRequestStarted, filter: { urls: ['<all_urls>'], types: REQUEST_TYPES } },
  { event: chrome.webRequest.onSendHeaders, handler: onNavigationHeaders, filter: { urls: ['<all_urls>'], types: ['main_frame', 'sub_frame'] }, extra: ['requestHeaders', 'extraHeaders'] },
  { event: chrome.webRequest.onHeadersReceived, handler: onNavigationResponse, filter: { urls: ['<all_urls>'], types: ['main_frame', 'sub_frame'] }, extra: ['responseHeaders'] },
  { event: chrome.webRequest.onCompleted, handler: onRequestCompleted, filter: { urls: ['<all_urls>'], types: REQUEST_TYPES } },
  { event: chrome.webRequest.onErrorOccurred, handler: onRequestFailed, filter: { urls: ['<all_urls>'], types: REQUEST_TYPES } },
]);
// A second signal for "the person went to another tab of the recording", next to the
// page's own announcement (TAB_ACTIVE): Chrome saying which tab is in front. Registered
// only while recording, like the request listeners, so an idle extension is not woken by
// every tab switch; the event that would have to wake a sleeping worker is the one the
// page's announcement covers.
async function onTabActivated({ tabId }) {
  const { isRecording, tabId: recorded } = await getRecordingState();
  if (!isRecording || tabId === recorded || openTabOrdinal(tabId) < 0) return;
  if (await followTab(tabId)) chrome.tabs.sendMessage(tabId, { type: 'RECORDER_ADOPT' }, { frameId: 0 }).catch(() => { /* still loading: it takes over when it has */ });
}
let watchingTabs = false;
function syncCaptureListeners() {
  if (state.isRecording && !watchingTabs) { chrome.tabs.onActivated.addListener(onTabActivated); watchingTabs = true; }
  else if (!state.isRecording && watchingTabs) { chrome.tabs.onActivated.removeListener(onTabActivated); watchingTabs = false; }
  const tabId = state.isRecording ? state.tabId : browserRunner.replayTabId();
  try { captureListeners.sync(tabId ?? null); } catch { /* a tab id Chrome no longer knows */ }
}
