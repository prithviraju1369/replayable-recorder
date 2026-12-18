import EventRecorder, { DEFAULT_ASSERT_KIND } from '../recorder/EventRecorder.js';
import { backendFetch } from '../services/backendFetch.js';
import { isDashboardOrigin } from '../services/dashboardOrigin.js';
import { bridgeReply, isSiteOrigin, signedInFor } from '../services/pageBridge.js';
import { redactKnownValues } from '../recorder/bodyRedaction.js';
import { noteSecret, redactEventSecrets } from '../recorder/secretSharing.js';
import ElementInspector from '../inspector/ElementInspector.js';
import SpacingMeasurer from '../inspector/SpacingMeasurer.js';
import FigmaNodeBrowser from '../inspector/FigmaNodeBrowser.js';
import { compareStyles, DEFAULT_GROUPS, normalizeGroups } from '../inspector/PropertyComparator.js';
import FigmaService from '../services/FigmaService.js';
import { buildVisualCheckAction, buildWaitAction, buildSpacingCheckAction, buildPaddingCheckAction, buildNetworkAssertionAction, buildNetworkNotCalledAction, buildElementHasAction, buildAccessibilityAction, buildTextAssertionAction, buildAssertionAction, buildUrlAssertionAction, buildPageAssertionAction, buildRememberAction, buildListAction, buildValuesAction, buildCompareAction, buildPageHealthAction, buildLooksSameAction, buildDialogAction, buildDownloadAction, visualCheckTarget, elementSummary, describeElement as labelForElement, checkLabel, SPACING_OVERLAP_MESSAGE } from '../recorder/ActionBuilder.js';
import { buildNavigationStep, buildHistorySteps, decideNavigationKind, loadNeedsStep } from '../recorder/navigationStep.js';
import { makeOwnsKey } from '../recorder/ownKeys.js';
import { watchHistoryMoves, watchLeaving, decideLoadedMove } from '../recorder/historyMoves.js';
import { signedInSign, morePagesSign, SIGNED_IN_LINE } from '../recorder/pageSigns.js';
import SyncService from '../services/SyncService.js';
import StorageService from '../services/StorageService.js';
import NetworkCapture, { checkCapturedAt, urlToDefaultPattern } from '../services/NetworkCapture.js';
import { mountOverlay as mountOverlayUI, renderOverlay, unmountOverlay as unmountOverlayUI } from '../overlay/OverlayManager.js';
import { loadOverlayFont } from '../overlay/overlayFont.js';
import { T, alpha, fontStack } from '../design/ui.js';
import { executeStep, findElement as findReplayElement } from '../replay/stepExecutor.js';
import { installFrameHandshake, announceToParent, locateAnnouncedFrame, askFrame } from '../recorder/frameLocator.js';
import { replayDoneText, replayProgressText, replayPausedText } from '../replay/replayMessages.js';
import { IS_DEV_BUILD } from '../config.js';
import { isInLayer } from '../recorder/layerDetect.js';
import { clipboardStep, encodeSteps, stepLabel } from '../services/stepClipboard.js';
import { noteOf, shownCount, countTip, keptCount, keptNotes, KEPT_LOG_DEPTH } from '../services/keptSteps.js';
import { checkSaid, plainStepWords } from '../services/stepWords.js';
import { notSavingText, endedText, savedText, SAVED_NEXT } from '../services/saveMessages.js';
import { STEP_LOG_DEPTH, resumeCount } from '../services/networkSteps.js';
import { elementLevels, shownLevels, factOptions, pageDateOrder, plainTitle, valueKindOf, starRating, itemAround, contextName, boxAround } from '../recorder/elementTree.js';
import { generateSelectors, detectLocatorType } from '../selectors/SelectorGenerator.js';
import { actedName } from '../recorder/elementTree.js';
import { startElementPicker } from '../recorder/elementPicker.js';
import { readElementFacts, factOptionsOf } from '../replay/elementFacts.js';
import { suggestName, uniqueName, partChoices, withRemembered, nameProblem, normalizeName, suggestLabel, labelProblem } from '../recorder/remember.js';
import { listCandidates, listFacts, keyColumn, rowKeyText, listFromExamples, eachCandidate, withoutItem, valueLabel, valueText, valueFrom } from '../recorder/listTree.js';
import { detectCompareKind } from '../replay/compareCheck.js';
import { readListItems } from '../replay/listCheck.js';
import { parseNumber } from '../replay/valueCompare.js';
import { backgroundOf } from '../services/networkBackground.js';
import { readPageHealth } from '../replay/pageHealth.js';
import { mergeDownloads, defaultDownloadRules, DOWNLOAD_MERGE_MS } from '../services/downloadDetect.js';
import { axeOptions, summarizeAxe, DEFAULT_STANDARD, DEFAULT_FAIL_ON } from '../replay/a11yCheck.js';
import { ensureAxe, axeContext } from '../replay/axeLoader.js';

// Nothing is written to the console of the page being recorded (it is the customer's
// site, and their own logs) unless this is a development build.
const DEBUG = IS_DEV_BUILD;
function debug(...args) { if (DEBUG) console.log('[QA-CS]', ...args); }

// --- Core state ---
let recorder = null;
let inspector = null;
let spacingMeasurer = null;
let figmaNodeBrowser = null;
let overlayMounted = false;
let overlayContainer = null;
let figmaConfig = null;
let currentProjectId = null;
let actionCount = 0;
let _beforeUnloadHandler = null;
// The navigation id (from the service worker) of the page load this document has recorded
// its step for; undefined until it has. See recordPageLoad.
let recordedNavId;
let authToastShown = false;
// checkKey → promise of the backend action id, for checks saved on this page load.
const checkIdPromises = new Map();

// --- UI state for the overlay ---
let uiState = {
  isPaused: false,
  isInspecting: false,
  isMeasuring: false,
  isAsserting: false,
  assertKind: DEFAULT_ASSERT_KIND, // what a click records in assert mode — see ASSERT_KINDS in EventRecorder
  activeCheck: null,               // { kind, added } while the user adds a check from the toolbar menu
  toolbarPosition: null,           // { x, y } after the user drags the toolbar; null = docked (bottom middle)
  isNetworkPanelOpen: false,
  networkEvents: [],
  networkSteps: {},   // { [stepNumber]: { label, actionType } }: the panel groups requests by step
  cardMode: false,    // the check in hand was opened as "Something on the page": small cards beside what was clicked, not the full panels
  cardAnchor: null,   // where on the screen the clicked thing is: the card opens beside it
  cardItem: null,     // the row or product it sits in: the card opens beside the whole of it where it can
  cardAvoid: [],      // where the values like it are: the card never sits on what the person may click next
  pageCard: null,     // "The whole page": { path, title, health: { errors, images, ready } }
  panelSide: 'right', // which side of the page a check's panel sits on: it opens away from what was clicked, and the person can move it
  elementHas: null,   // "Element has…" panel: { pickId, levels, shown, showAll, selected, options, facts } (see openElementHas)
  remember: null,     // "Remember a value…" panel: { pickId, levels, shown, showAll, selected, facts, parts, suggested } (see openRemember)
  remembered: {},     // the values this recording has remembered: { NAME: value as it was when recorded }
  looks: null,        // "Looks the same as last time" panel: { pickId, scope, levels, shown, selected, strictness, ignore, pickingIgnore } (see openLooks)
  pageHealth: null,   // "Page is healthy…" panel: { pickId, scan: { errors, images, times, links, linksBusy } } (see openPageHealth)
  list: null,         // "List or table…" panel: { pickId, candidates, selected, facts, table, clickedText, dateOrder, next, pickingNext } (see openList)
  a11y: null,         // "Page is accessible" panel: { pickId, scope, levels, shown, selected, standard, failOn, scan } (see openA11y)
  networkUntrackedCount: 0,
  networkHiddenCount: 0, // messages to other sites and background traffic the panel hides by default
  actionCount: 0,
  stepCount: 0,         // what the toolbar shows: the steps the saved test will have (services/keptSteps.js)
  // Inspector panel
  figmaNodes: [],          // Array of {id, name, type, visible}
  mappedElements: {},      // {figmaNodeId: {selector, tagName, element}}
  activeNodeId: null,      // Currently selected Figma node in accordion
  comparisonResult: null,  // Property comparison result (active node)
  comparisonResults: {},   // { figmaNodeId: comparisonResult } per-node results
  // Design and spacing checks this recording holds, in the order they were added:
  // { checkKey, id, kind: 'visual'|'spacing', label, sequence, data }. id is null until
  // the backend has answered the save (see saveCheck).
  savedChecks: [],
  activeInspectorTab: 'figma',
  // What a design check added from now on compares (PropertyComparator.PROPERTY_GROUPS);
  // the panel's choice, kept across pages in chrome.storage.local `designCompareGroups`.
  compareGroups: DEFAULT_GROUPS,
  figmaBrowserState: null, // FigmaNodeBrowser.getState()
  figmaConnected: false,   // Whether Figma URL + token is configured
  syncError: null,         // Sync error message to show in toolbar (stays until a save succeeds)
  syncReason: null,        // the same in a few words for the chip itself: "no connection", "the server is busy"
  syncAuthError: false,    // the backend refused the sign-in (401/403): the user has to sign in again
  networkCapReached: false, // True when SW buffer cap is hit
  childImages: {},         // { figmaNodeId: imageUrl }
  canUndo: false,          // a step recorded on this page can be taken back (see undoLastStep)
  notice: null,            // one line under the toolbar: something the recording does not cover
  // Stop pressed: 'saving' while the last steps go out, 'failed' when they could not be
  // saved (the recording then stays open, with "Retry save"); null otherwise.
  saveState: null,
  saveFailure: null,       // { unsent, auth } for saveState 'failed'
  canCopy: false,          // a step of this recording can be copied (toolbar "Copy last step")
  // Adding steps to an existing test (QA_RECORD_INTO): { testName, afterSequence } for the
  // line under the toolbar; null for an ordinary recording.
  insertInfo: null,
};

// ============================================================
// Chrome message listener
// ============================================================

// Inside an iframe the content script only relays the interceptor's events (see the
// bottom of this file); recording, the overlay and the backend session live in the top frame.
const IS_TOP_FRAME = window.top === window;

// What every document answers, page or frame: where its child frames are.
installFrameHandshake();
function handleFrameQuery(message, sendResponse) {
  if (message.type === 'FRAME_ANNOUNCE') {
    // Recording: this frame tells its parent document which window it is (frameLocator.js).
    sendResponse({ ok: announceToParent(message.token) });
    return false;
  }
  if (message.type === 'FRAME_LOCATE') {
    // Recording: which <iframe> element of this document holds the frame that announced.
    locateAnnouncedFrame(message.token).then(found => sendResponse(found || { selectors: [], name: null })).catch(() => sendResponse({ selectors: [], name: null }));
    return true;
  }
  if (message.type === 'FRAME_RESOLVE') {
    // Replay: the frame a hop's selectors point at (found like any element, heal grace included).
    const action = Object.fromEntries((message.selectors || []).map((s, i) => [`locator_value_${i + 1}`, s]));
    findReplayElement(action, Math.max(200, Number(message.timeoutMs) || 3000))
      .then(found => sendResponse({ asked: askFrame(found.el, message.token), selectorUsed: found.selectorUsed }))
      .catch(() => sendResponse({ asked: false }));
    return true;
  }
  return false;
}

// ── "Copy an element" (recorder/elementPicker.js), in every document of the page ──
let elementPick = null;       // { stop }
let elementPickHint = null;   // the line at the top of the page
function endElementPick() { elementPick?.stop(); elementPick = null; elementPickHint?.remove(); elementPickHint = null; }
function handleCopyElement(message, sendResponse) {
  if (message.type === 'COPY_ELEMENT_PICK') {
    endElementPick();
    elementPick = startElementPicker({
      colour: T.brand[500],
      onPick: (el) => { copyPickedElement(el).catch(() => tellElementCopied({ ok: false })); },
      onCancel: () => tellElementCopied({ cancelled: true }),
    });
    if (IS_TOP_FRAME) elementPickHint = showElementPickHint();
  } else {
    endElementPick();
    if (IS_TOP_FRAME && message.said) showToast(`<div>${escapeHtml(message.said)}</div>`, { border: message.ok ? T.brand[500] : T.neutral[500], duration: message.ok ? 5000 : 7000 });
  }
  sendResponse({ ok: true });
  return false;
}
// The worker ends the pick in every frame and has the page say how it went.
function tellElementCopied(result) { endElementPick(); chrome.runtime.sendMessage({ type: 'COPY_ELEMENT_DONE', ...result }).catch(() => {}); }
async function copyPickedElement(el) {
  const locatorValues = generateSelectors(el);
  if (!locatorValues.length) { tellElementCopied({ ok: false, why: 'nothing' }); return; }
  let place = { url: window.location.href, frameChain: null };
  if (!IS_TOP_FRAME) {
    place = await chrome.runtime.sendMessage({ type: 'COPY_ELEMENT_PLACE' });
    if (!place || place.error || !place.frameChain) { tellElementCopied({ ok: false, why: 'frame' }); return; }
  }
  // What is after ? and # of an address can be private (a session, a name), and so can a page's title: the
  // person cannot see what is in the copied text, so neither is put there.
  const bare = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? `${x.origin}${x.pathname}` : null; } catch { return null; } };
  place = { url: bare(place.url) || '', frameChain: place.frameChain && place.frameChain.map(h => ({ ...h, url: bare(h.url) })) };
  const text = encodeSteps([{ actionType: 'click', url: place.url, locatorType: detectLocatorType(locatorValues[0]), locatorValues, ...(place.frameChain ? { frameChain: place.frameChain } : {}) }], { url: place.url });
  let name = '';
  try { name = actedName(el)?.label || el.getAttribute('aria-label') || el.getAttribute('placeholder') || ''; } catch { name = ''; }
  const ok = await writeClipboard(text);
  tellElementCopied({ ok, name: String(name).slice(0, 60), ...(ok ? {} : { why: 'clipboard' }) });
}
function showElementPickHint() {
  const el = document.createElement('div');
  el.setAttribute('data-qa-extension', 'true');
  el.setAttribute('role', 'status');
  el.style.cssText = `all: initial; position: fixed; top: 12px; left: 50%; transform: translateX(-50%); z-index: 2147483646; pointer-events: none; box-sizing: border-box; max-width: calc(100vw - 24px); padding: 8px 12px; border-radius: ${T.radius.md}; background: ${T.neutral[900]}; color: ${T.neutral[100]}; border: 1px solid ${T.neutral[700]}; font: 500 13px/1.4 ${fontStack}; box-shadow: 0 6px 16px -6px ${alpha(T.neutral[950], 0.5)};`;
  el.textContent = 'Click the element to copy. It will not be pressed. Esc to stop.';
  document.documentElement.appendChild(el);
  // What is at the top of the page must be reachable too: the line goes to the other end.
  const away = (e) => {
    if (!el.isConnected) { window.removeEventListener('pointermove', away, true); return; }
    const low = e.clientY < 90, high = e.clientY > window.innerHeight - 90;
    if (low) { el.style.top = 'auto'; el.style.bottom = '12px'; } else if (high) { el.style.bottom = 'auto'; el.style.top = '12px'; }
  };
  window.addEventListener('pointermove', away, true);
  return el;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'COPY_ELEMENT_PICK' || message.type === 'COPY_ELEMENT_END') return handleCopyElement(message, sendResponse);
  if (message.type === 'FRAME_ANNOUNCE' || message.type === 'FRAME_LOCATE' || message.type === 'FRAME_RESOLVE') return handleFrameQuery(message, sendResponse);
  if (!IS_TOP_FRAME) return handleFrameMessage(message, sendResponse);
  switch (message.type) {
    case 'PING':
      sendResponse({ ok: true });
      return false;
    case 'FRAME_STEP_FORWARD':
      // A step recorded inside one of this page's frames (the service worker added where).
      sendResponse({ ok: recordFrameStep(message.action) });
      return false;
    case 'RECORDER_HANDOFF':
      // The recording moves to another of its tabs: send what is here, take the toolbar down.
      handOffRecording().then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: true }));
      return true;
    case 'RECORDER_ADOPT':
      // The recorded tab closed and this one is next: take the recording over.
      adoptRecording().then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false }));
      return true;
    case 'RECORDER_TAB_STEPS':
      // Another tab of the recording closed while this one is being recorded.
      if (!recorder) { sendResponse({ ok: false }); return false; }
      recordTabSteps(message.steps);
      sendResponse({ ok: true });
      return false;
    case 'NETWORK_EVENT_RICH_FORWARD': {
      // A request made inside an iframe (captured by that frame's interceptor).
      if (recorder) {
        // The frame cleaned it of the secrets typed in that frame; the page knows every
        // secret of the recording on this page (its own and all its frames',
        // recorder/secretSharing.js) and cleans it again. A copy that changed goes back
        // to the service worker so its buffer holds the cleaned one as well.
        const cleaned = redactEventSecrets(message.event, recorder.secretValues);
        if (cleaned.changed) chrome.runtime.sendMessage({ type: 'NETWORK_EVENT_RICH', event: cleaned.event }).catch(() => {});
        const stored = NetworkCapture.upsertRich(cleaned.event, actionCount, window.location.href);
        if (stored) { uiState.networkEvents = NetworkCapture.getEvents(); uiState.networkUntrackedCount = NetworkCapture.untrackedCount(); updateUI(); }
      }
      sendResponse({ ok: true });
      return false;
    }
    case 'START_CHECK':
      // From the extension itself (the automated end-to-end checks): open a check by its kind.
      if (recorder && typeof message.kind === 'string') startCheck(message.kind);
      sendResponse?.({ ok: !!recorder });
      return false;
    case 'RECORDER_START':
      // { ok: false, error } when the test could not be started; the service worker rolls
      // the recording back and the popup shows the reason. `insert`: the steps go into an
      // existing test ({ sessionId, afterSequence, testName }).
      startRecording(message.projectId, message.title, message.insert || null)
        .then((result) => sendResponse(result || { ok: true }))
        .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
      return true; // async
    case 'RECORDER_STOP':
      // { unsent, completed } once everything is saved; { stillRecording } when it could
      // not be (the recording stays open); { notRecording } when this page has no recorder.
      stopRecording()
        .then((result) => sendResponse({ ok: true, ...(result || { notRecording: true }) }))
        .catch(() => sendResponse({ ok: true, notRecording: true }));
      return true; // async
    case 'RECORDER_SAVED':
      // The person pressed Stop and is still on their site (since 1.0.37 the saved test
      // opens in a tab NEXT to it, not in front): the press is answered here, for a
      // moment, and the line says where the test is. Never in a tab that is not looked
      // at: before 1.0.36 the line waited there and met the person when they came back,
      // often to record the next test.
      if (!recorder && !document.hidden) {
        const where = message.where === 'beside' ? ' It is open in the next tab.' : message.where === 'desktop' ? ' It is open in the Replayable app.' : '';
        showSavedBanner({ sessionId: message.sessionId || null, text: `✓ ${savedText({ title: message.title || '' })}${where}` }, { lasts: SAVED_SHORT_MS, open: !where });
      }
      sendResponse({ ok: true });
      return false;
    case 'RECORDER_ENDED':
      // The recording was ended somewhere else (see the service worker's tellEnded): the
      // toolbar goes, and the page says what happened instead of it just being gone.
      takeDownRecorder();
      showSavedBanner({ sessionId: message.sessionId || null, text: String(message.text || 'The recording ended.'), tone: message.saved === false ? 'warning' : 'success' });
      sendResponse({ ok: true, shown: true });
      return false;
    case 'RECORDER_NOTICE':
      if (recorder && message.notice === 'frame-unknown') showNotice(FRAME_UNKNOWN_NOTICE);
      sendResponse({ ok: true });
      return false;
    case 'PAGE_ERROR_FORWARD':
      notePageError(message.error); // logged inside an iframe of this page
      sendResponse({ ok: true });
      return false;
    case 'DOWNLOAD_EVENT_FORWARD':
      noteDownload(message.download); // noticed by the service worker, or inside an iframe
      sendResponse({ ok: true });
      return false;
    case 'DIALOG_EVENT_FORWARD':
      recordDialog(message.dialog); // answered inside an iframe
      sendResponse({ ok: true });
      return false;
    case 'RECORDER_PAUSE':
      recorder?.pause();
      uiState.isPaused = true;
      updateUI();
      sendResponse({ ok: true });
      break;
    case 'RECORDER_RESUME':
      recorder?.resume();
      uiState.isPaused = false;
      uiState.saveState = null; uiState.saveFailure = null;
      updateUI();
      sendResponse({ ok: true });
      break;
    case 'RECORDER_UNDO':
      // From the popup's Undo (through the service worker): same as the toolbar's button.
      if (!recorder) { sendResponse({ ok: false, error: 'Nothing is being recorded on this page' }); return false; }
      undoLastStep().finally(() => sendResponse({ ok: true, canUndo: uiState.canUndo }));
      return true;
    case 'INSPECTOR_TOGGLE':
      message.enabled ? activateVisualTesting() : deactivateVisualTesting();
      sendResponse({ ok: true });
      break;
    case 'SPACING_TOGGLE':
      message.enabled ? activateSpacingMeasurer() : deactivateSpacingMeasurer();
      sendResponse({ ok: true });
      break;
    case 'NETWORK_EVENT':
      handleNetworkEvent(message.event);
      sendResponse({ ok: true });
      break;
    case 'NETWORK_BUFFER_CAP_REACHED':
      uiState.networkCapReached = true;
      updateUI();
      sendResponse({ ok: true });
      return false;
    case 'PAGE_NAVIGATED':
      handleNavigation(message);
      sendResponse({ ok: true });
      break;
    // "Run in this browser" (see replay/BrowserRunner.js): one DOM step at a time.
    case 'REPLAY_STEP': {
      // The last check is here, in the page the step would act on: a run only works on the
      // sites the user agreed to, whatever happened between the runner's check and now.
      const agreed = message.ctx?.allowedHosts;
      if (Array.isArray(agreed) && /^https?:$/.test(window.location.protocol) && !agreed.includes(window.location.host)) {
        sendResponse({ ok: false, offSite: true, host: window.location.host, error: `The test left the sites you agreed to: the page is now on ${window.location.host}.` });
        break;
      }
      executeStep(message.action, { ...message.ctx, pageErrors }).then(sendResponse).catch(err => sendResponse({ ok: false, error: err.message }));
      return true; // async
    }
    case 'REPLAY_PROGRESS':
      showReplayBanner(replayProgressText(message), { canStop: true });
      sendResponse({ ok: true });
      break;
    // A step-by-step run waits here until "Next step" is pressed. The runner repeats the
    // message (a page that loaded meanwhile has no banner), so one already answered for
    // this step is ignored.
    case 'REPLAY_PAUSED':
      if (replayNextPressedFor !== message.index) showReplayBanner(replayPausedText(message), { canStop: true, canNext: true, pausedAt: message.index });
      sendResponse({ ok: true });
      break;
    case 'REPLAY_DONE':
      showReplayBanner(replayDoneText(message), { done: true, failed: !!message.failed, stopped: !!message.stopped });
      sendResponse({ ok: true });
      break;
  }
  return false;
});

// A slim bar across the top of the page while a test replays here, so the user knows
// not to touch the page, with a Stop button to end the run. Lives outside the React
// overlay (which is only mounted while recording) and is invisible to the recorder
// through data-qa-extension. The bar lets clicks through; only its button takes them.
let replayBanner = null;
let replayStopping = false;
let replayNextPressedFor = null;   // the step after which "Next step" was last pressed
let replayPausedAt = null;
let replayBannerTimer = null;
// A result is read for 8 seconds. A run the person stopped themselves is no news to them: 3.
const REPLAY_DONE_SHOWN_MS = 8000, REPLAY_STOPPED_SHOWN_MS = 3000;
let replayDoneAt = 0;
function showReplayBanner(text, { done = false, failed = false, stopped = false, canStop = false, canNext = false, pausedAt = null } = {}) {
  // A progress message that was on its way when the run ended: the result stays.
  if (!done && Date.now() - replayDoneAt < 1500) return;
  if (!replayBanner) {
    replayBanner = document.createElement('div');
    replayBanner.id = 'qa-capture-replay-banner';
    replayBanner.setAttribute('data-qa-extension', 'true');
    Object.assign(replayBanner.style, {
      position: 'fixed', top: '0', left: '0', right: '0', zIndex: String(T.zIndex?.panel || 2147483646),
      padding: '8px 16px', font: `13px/1.4 ${T.font.sans}`, color: T.neutral[0], background: T.brand[600],
      boxShadow: `0 2px 8px ${alpha(T.neutral[900], 0.25)}`, pointerEvents: 'none',
      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '12px',
    });
    const label = document.createElement('span');
    const stop = document.createElement('button');
    stop.type = 'button';
    stop.textContent = 'Stop';
    stop.title = 'Stop this run. The steps that have not run are reported as not run.';
    Object.assign(stop.style, {
      pointerEvents: 'auto', cursor: 'pointer', font: `600 12px/1 ${T.font.sans}`, padding: '5px 12px',
      color: T.neutral[0], background: 'transparent', border: `1px solid ${alpha(T.neutral[0], 0.7)}`, borderRadius: '6px',
    });
    stop.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      if (replayStopping) return;
      replayStopping = true;
      stop.disabled = true; stop.style.cursor = 'default'; stop.style.opacity = '0.6';
      label.textContent = 'Stopping the test…';
      chrome.runtime.sendMessage({ type: 'STOP_BROWSER_RUN' }).catch(() => {});
    });
    // Step-by-step runs only: continue with the next step.
    const next = document.createElement('button');
    next.type = 'button';
    next.textContent = 'Next step';
    next.setAttribute('data-qa-replay-next', 'true');
    next.title = 'Run the next step';
    Object.assign(next.style, {
      pointerEvents: 'auto', cursor: 'pointer', font: `600 12px/1 ${T.font.sans}`, padding: '5px 12px', display: 'none',
      color: T.brand[700], background: T.neutral[0], border: `1px solid ${T.neutral[0]}`, borderRadius: '6px',
    });
    next.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      if (replayStopping) return;
      replayNextPressedFor = replayPausedAt;
      next.style.display = 'none';
      label.textContent = 'Running the next step…';
      chrome.runtime.sendMessage({ type: 'NEXT_BROWSER_STEP' }).catch(() => {});
    });
    replayBanner.append(label, next, stop);
    (document.body || document.documentElement).appendChild(replayBanner);
  }
  const [label, next, stop] = replayBanner.children;
  if (done) { replayStopping = false; replayDoneAt = Date.now(); }
  replayPausedAt = canNext ? pausedAt : null;
  // Once Stop is pressed the bar says so until the run reports its end.
  if (!replayStopping) label.textContent = text;
  next.style.display = canNext && !done && !replayStopping ? '' : 'none';
  stop.style.display = canStop && !done ? '' : 'none';
  replayBanner.style.background = done && !stopped ? (failed ? T.status.danger.solid : T.status.success.solid) : T.brand[600];
  clearTimeout(replayBannerTimer);
  if (done) replayBannerTimer = setTimeout(() => { replayBanner?.remove(); replayBanner = null; }, stopped ? REPLAY_STOPPED_SHOWN_MS : REPLAY_DONE_SHOWN_MS);
}

// ============================================================
// Recording lifecycle
// ============================================================

// Leaving the page: text still being typed becomes its fill step, then everything unsent
// goes out (and into storage, see SyncService.flushSync). `pagehide` covers the leaves
// that fire no `beforeunload`; whichever comes second finds nothing left to do.
function attachBeforeUnloadFlush() {
  if (_beforeUnloadHandler) return;
  _beforeUnloadHandler = () => { try { recorder?.noteChange?.(); recorder?.flushPending(); } catch { /* the send below still runs */ } SyncService.flushSync(); };
  window.addEventListener('beforeunload', _beforeUnloadHandler);
  window.addEventListener('pagehide', _beforeUnloadHandler);
}

function detachBeforeUnloadFlush() {
  if (!_beforeUnloadHandler) return;
  window.removeEventListener('beforeunload', _beforeUnloadHandler);
  window.removeEventListener('pagehide', _beforeUnloadHandler);
  _beforeUnloadHandler = null;
}

// What the toolbar says while saving fails. It stays until a save succeeds again: a note
// that vanished after five seconds left users recording into nothing without knowing.
// The same is kept in storage (`syncProblem` { sessionId, chip, full, auth }) while it
// lasts: the popup's recording view says it too (it said "Recording" while nothing was
// being saved), and the next page of the recording shows the chip at once instead of
// after three more failed saves (`restoreSyncProblem`).
const SYNC_PROBLEM_KEY = 'syncProblem';
let syncProblemSaid = null;
function noteSyncProblem(problem) {
  const said = problem ? JSON.stringify(problem) : null;
  if (said === syncProblemSaid) return;
  syncProblemSaid = said;
  try { (problem ? StorageService.set(SYNC_PROBLEM_KEY, { sessionId: SyncService._sessionId || null, ...problem }) : StorageService.remove(SYNC_PROBLEM_KEY))?.catch?.(() => {}); } catch { /* storage gone */ }
}
async function restoreSyncProblem(sessionId) {
  let kept = null;
  try { kept = await StorageService.get(SYNC_PROBLEM_KEY); } catch { kept = null; }
  if (!kept || !sessionId || kept.sessionId !== sessionId) { if (kept) noteSyncProblem(null); syncProblemSaid = null; return; }
  syncProblemSaid = JSON.stringify({ chip: kept.chip, full: kept.full, auth: !!kept.auth });
  uiState.syncAuthError = !!kept.auth;
  uiState.syncReason = kept.auth ? null : kept.chip || null;
  uiState.syncError = kept.full || kept.chip || null;
}
function wireSyncStatus() {
  SyncService.onSyncError = (msg, count, info = {}) => {
    if (info.auth) {
      uiState.syncAuthError = true;
      uiState.syncError = 'Sign in again: steps are not being saved';
      noteSyncProblem({ chip: 'Sign in again: steps are not being saved', full: 'Sign in again: steps are not being saved. Steps you record meanwhile are kept and saved once you are signed in.', auth: true });
      if (!authToastShown) {
        authToastShown = true;
        showInfoToast('Replayable no longer accepts this sign-in. Open the extension and sign in again. Steps you record meanwhile are kept on this page and saved once you are signed in.', { duration: 12000 });
      }
    } else if (count >= 3) {
      // Why, and what happens to the steps: a bare "Not saving" left people not knowing
      // whether to go on (usability review, 2026-12-06). Nothing is lost: the steps wait
      // on this page (and in the browser's storage across pages) and are sent again.
      const said = notSavingText({ message: msg, status: info.status, online: typeof navigator === 'undefined' ? true : navigator.onLine !== false, pending: info.pending });
      uiState.syncAuthError = false;
      uiState.syncReason = said.chip;
      uiState.syncError = said.full;
      noteSyncProblem({ chip: said.chip, full: said.full, auth: false });
    }
    updateUI();
  };
  SyncService.onSyncOk = () => {
    uiState.syncError = null;
    uiState.syncReason = null;
    uiState.syncAuthError = false;
    authToastShown = false;
    noteSyncProblem(null);
    updateUI();
  };
}

// One recorded step, from any source: counted, noted for network anchoring, queued for
// the backend, and reported to the service worker (badge; and, for the kinds that can
// cause a page load, the time the next page's navigation step is judged against).
// Nothing is said on the page when a step is recorded: the person is testing their site,
// not reading ours (owner, 2026-12-18: "we should be in the background observing, not
// populate messages to users"). A typed password is kept as a secret without a note about
// it, a download is a step without a note about it; both read plainly in the popup's list
// and on the test's page.
function recordStep(action, { undoable = true, element = null } = {}) {
  actionCount++;
  uiState.actionCount = actionCount;
  noteStepForNetwork(action);
  const saved = SyncService.queueAction(action);
  noteKept(action);
  if (undoable) noteUndoable(action, saved, { element });
  reportCount(action.actionType);
  return saved;
}

// ---- The step counter ---------------------------------------------------------------
// `actionCount` numbers what the recorder queued (the network panel anchors on it). What a
// person is SHOWN is how many steps the saved test will have (services/keptSteps.js): the
// platform drops the click that only put the cursor in a field, so "26 steps" was saved as
// 21. A short note of every queued step is kept for the whole recording in
// chrome.storage.local `keptStepLog` { sessionId, steps: [note] }, across page loads.
const KEPT_KEY = 'keptStepLog';
let keptLog = { sessionId: null, steps: [] };
let keptPersistTimer = null;
// Written at once: the click that leaves the page is a step too, and the page may be gone a moment later.
function persistKept() { clearTimeout(keptPersistTimer); try { StorageService.set(KEPT_KEY, keptLog).catch?.(() => {}); } catch { /* storage gone */ } }
function refreshShownCount() { uiState.stepCount = shownCount(keptLog.steps); uiState.stepTip = countTip(keptLog.steps); return uiState.stepCount; }
function noteKept(action) {
  keptLog.steps.push(noteOf(action));
  if (keptLog.steps.length > KEPT_LOG_DEPTH) keptLog.steps.splice(0, keptLog.steps.length - KEPT_LOG_DEPTH);
  refreshShownCount();
  persistKept();
}
function forgetKept(clientId) {
  const at = clientId ? keptLog.steps.map(n => n.id).lastIndexOf(clientId) : keptLog.steps.length - 1;
  if (at >= 0) keptLog.steps.splice(at, 1);
  refreshShownCount();
  persistKept();
}
async function loadKept(sessionId) {
  let stored = null;
  try { stored = await StorageService.get(KEPT_KEY); } catch { stored = null; }
  keptLog = stored && stored.sessionId === sessionId && Array.isArray(stored.steps) ? stored : { sessionId, steps: [] };
  refreshShownCount();
}
function resetKept(sessionId) {
  keptLog = { sessionId, steps: [] };
  uiState.stepCount = 0; uiState.stepTip = null;
  clearTimeout(keptPersistTimer);
  try { StorageService.set(KEPT_KEY, keptLog).catch?.(() => {}); } catch { /* storage gone */ }
}
// The service worker keeps both numbers: `count` for anchoring what the page sends,
// `shown` for the popup's counter.
function reportCount(actionType) {
  chrome.runtime.sendMessage({ type: 'ACTION_RECORDED', count: actionCount, shown: uiState.stepCount, ...(actionType ? { actionType } : {}) }).catch(() => {});
}

// ---- Undo last step -----------------------------------------------------------------
// The steps recorded on this page, newest last: { action, saved, checkKey }. "Undo" takes
// the newest back. A step still waiting on the queue is simply never sent; one the
// backend already has is deleted there (the same DELETE the Checks tab uses). The page
// load itself (the navigate / arrive step) is not on the list: there is nothing to take
// back about being on this page, so after a navigation Undo starts empty.
const UNDO_DEPTH = 50;
const undoStack = [];
function noteUndoable(action, saved, { checkKey = null, element = null } = {}) {
  undoStack.push({ action, saved, checkKey });
  if (undoStack.length > UNDO_DEPTH) undoStack.shift();
  uiState.canUndo = true;
  noteCopyable(action, element);
}
function clearUndo() { undoStack.length = 0; uiState.canUndo = false; }

// ---- Copy steps ---------------------------------------------------------------------
// Every step the person made (the ones Undo can take back: not the page loads and the
// waits the recorder adds itself) is kept, in the clipboard's shape, in
// chrome.storage.local `copyableSteps` { sessionId, steps: [{ step, clientId, at }] }, so
// "Copy last step" on the toolbar works after a page load and the popup can copy any step
// of the recording (services/stepClipboard.js). `inLayer` is decided here, where the
// element is: the dashboard pre-ticks "Only if shown" for such a step.
const COPY_KEY = 'copyableSteps';
const COPY_DEPTH = 200;
let copyLog = { sessionId: null, steps: [] };
let copyPersistTimer = null;
function noteCopyable(action, element) {
  let inLayer = false;
  try { inLayer = !!element && isInLayer(element); } catch { inLayer = false; }
  copyLog.steps.push({ step: clipboardStep(action, { inLayer }), clientId: action.clientId || null, at: action.capturedAt || Date.now(), title: String(document.title || '').slice(0, 200) });
  if (copyLog.steps.length > COPY_DEPTH) copyLog.steps.splice(0, copyLog.steps.length - COPY_DEPTH);
  uiState.canCopy = true;
  persistCopyLog();
}
function persistCopyLog() {
  clearTimeout(copyPersistTimer);
  copyPersistTimer = setTimeout(() => { StorageService.set(COPY_KEY, copyLog).catch?.(() => {}); }, 150);
}
function forgetCopyable(clientId) {
  if (!clientId) return;
  copyLog.steps = copyLog.steps.filter(e => e.clientId !== clientId);
  uiState.canCopy = copyLog.steps.length > 0;
  persistCopyLog();
}
async function loadCopyLog(sessionId) {
  let stored = null;
  try { stored = await StorageService.get(COPY_KEY); } catch { stored = null; }
  copyLog = stored && stored.sessionId === sessionId && Array.isArray(stored.steps) ? stored : { sessionId, steps: [] };
  uiState.canCopy = copyLog.steps.length > 0;
}
function resetCopyLog(sessionId) {
  copyLog = { sessionId, steps: [] };
  uiState.canCopy = false;
  clearTimeout(copyPersistTimer);
  StorageService.set(COPY_KEY, copyLog).catch?.(() => {});
}

// ---- Steps, for the network panel -----------------------------------------------------
// The words of every step of this recording by its running number, in chrome.storage.local
// `networkStepLog` { sessionId, steps: { [n]: { label, actionType } } }. The network panel
// groups requests under the step that caused them (services/networkSteps.js) and needs the
// words of steps recorded on earlier pages too, which is why this outlives a page load.
// Written at once, not debounced: the step that causes a navigation is the one most
// likely to be followed by the page going away.
const STEP_LOG_KEY = 'networkStepLog';
let stepLog = { sessionId: null, steps: {} };
function persistStepLog() { try { StorageService.set(STEP_LOG_KEY, stepLog).catch?.(() => {}); } catch { /* storage gone */ } }
function noteStepForNetwork(action) {
  // Requests sent while this step was being typed now belong to it; the service worker's
  // buffer (what the next page loads) is told, so they stay there after a navigation.
  const moved = NetworkCapture.noteActionCaptured(action.capturedAt, actionCount);
  if (moved.length) {
    uiState.networkEvents = NetworkCapture.getEvents();
    chrome.runtime.sendMessage({ type: 'NETWORK_REANCHOR', events: moved }).catch(() => {});
  }
  let label = '';
  try { label = String(stepLabel(clipboardStep(action)) || '').slice(0, 120); } catch { label = ''; }
  stepLog.steps[actionCount] = { label, actionType: action.actionType || null };
  delete stepLog.steps[actionCount - STEP_LOG_DEPTH];
  uiState.networkSteps = { ...stepLog.steps };
  persistStepLog();
}
// Undo: the step's words go, and the requests it caused move back to the step before it
// (its number is reused by the next step), in the page and in the service worker's buffer.
function forgetStepForNetwork(step) {
  const moved = NetworkCapture.forgetStep(step);
  if (moved.length) {
    uiState.networkEvents = NetworkCapture.getEvents();
    chrome.runtime.sendMessage({ type: 'NETWORK_REANCHOR', events: moved }).catch(() => {});
  }
  if (!(step in stepLog.steps)) return;
  delete stepLog.steps[step];
  uiState.networkSteps = { ...stepLog.steps };
  persistStepLog();
}
// ---- Remembered values ---------------------------------------------------------------
// `rememberedValues` { sessionId, values: { NAME: value } }: what "Remember a value" kept,
// as it was on the page when recorded. It outlives a page load, because the value is
// usually used on a LATER page: text typed there that holds it is recorded as {{NAME}}
// (applyRemembered), and a check may compare with it. A run remembers its own values.
const REMEMBERED_KEY = 'rememberedValues';
let rememberedLog = { sessionId: null, values: {} };
function persistRemembered() { try { StorageService.set(REMEMBERED_KEY, rememberedLog).catch?.(() => {}); } catch { /* storage gone */ } }
async function loadRemembered(sessionId) {
  let stored = null;
  try { stored = await StorageService.get(REMEMBERED_KEY); } catch { stored = null; }
  rememberedLog = stored && stored.sessionId === sessionId && stored.values && typeof stored.values === 'object' ? stored : { sessionId, values: {} };
  uiState.remembered = { ...rememberedLog.values };
}
function resetRemembered(sessionId) {
  rememberedLog = { sessionId, values: {} };
  uiState.remembered = {};
  persistRemembered();
}
function noteRemembered(name, value) {
  rememberedLog.values[name] = String(value ?? '');
  uiState.remembered = { ...rememberedLog.values };
  persistRemembered();
}
function forgetRemembered(name) {
  if (!(name in rememberedLog.values)) return;
  delete rememberedLog.values[name];
  uiState.remembered = { ...rememberedLog.values };
  persistRemembered();
}
// Text a person typed (or a text check they added) that holds a remembered value is saved
// with the name in its place: the test then types whatever the value is in each run.
// Never on a secret field. Returns the names put in.
const REMEMBERED_INTO = new Set(['fill', 'assert-text-visible', 'assert-text-not-visible']);
function applyRemembered(action) {
  if (!action || action.secretValue || !REMEMBERED_INTO.has(action.actionType) || typeof action.value !== 'string') return [];
  const { value, names } = withRemembered(action.value, rememberedLog.values);
  if (names.length) action.value = value;
  return names;
}

async function loadStepLog(sessionId) {
  let stored = null;
  try { stored = await StorageService.get(STEP_LOG_KEY); } catch { stored = null; }
  stepLog = stored && stored.sessionId === sessionId && stored.steps && typeof stored.steps === 'object' ? stored : { sessionId, steps: {} };
  uiState.networkSteps = { ...stepLog.steps };
}
function resetStepLog(sessionId) {
  stepLog = { sessionId, steps: {} };
  uiState.networkSteps = {};
  persistStepLog();
}

// The clipboard from a page: navigator.clipboard where the page allows it (a secure page,
// the click on the toolbar is the user's gesture), otherwise a hidden text box inside the
// overlay and the copy command (the recorder ignores everything under the overlay).
async function writeClipboard(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* insecure page, or refused */ }
  const box = document.createElement('textarea');
  box.value = text;
  box.setAttribute('data-qa-extension', 'true');
  box.setAttribute('readonly', '');
  box.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none;';
  (overlayContainer || document.body).appendChild(box);
  const had = document.activeElement;
  box.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  box.remove();
  try { had?.focus?.({ preventScroll: true }); } catch { /* gone */ }
  return ok;
}

async function copyLastStep() {
  recorder?.flushPending(); // text still being typed is the newest step
  const last = copyLog.steps[copyLog.steps.length - 1];
  if (!last) { showInfoToast('Nothing to copy yet: make a step first.'); return; }
  let text;
  try { text = encodeSteps([last.step], { url: last.step.url || window.location.href, title: last.title || document.title }); }
  catch (err) { showInfoToast(err.message); return; }
  if (!(await writeClipboard(text))) { showInfoToast('The browser did not allow copying here. Copy the step from the extension\'s popup instead.'); return; }
  showToast(`<div>Step copied. Paste it into a test on the dashboard.</div>`, { border: T.brand[500], duration: 2500 });
}

// An undo, and a check that was added, are confirmed where the person already looks: the
// step counter changes and blinks once. No note in the corner (owner, 2026-12-15 and again
// 2026-12-18).
function flashStepCount() {
  try {
    const el = document.querySelector('#qa-capture-overlay')?.shadowRoot?.querySelector('[data-testid="step-count"]') || document.querySelector('#qa-capture-overlay [data-testid="step-count"]');
    el?.animate?.([{ opacity: 0.2 }, { opacity: 1 }], { duration: 500 });
  } catch { /* no bar */ }
}

async function undoLastStep() {
  recorder?.flushPending(); // text still being typed is the newest step
  const entry = undoStack.pop();
  uiState.canUndo = undoStack.length > 0;
  if (!entry) { showInfoToast('Nothing to undo on this page.'); updateUI(); return; }
  const { action, saved, checkKey } = entry;
  forgetStepForNetwork(actionCount);
  actionCount = Math.max(0, actionCount - 1);
  uiState.actionCount = actionCount;
  forgetKept(action.clientId);
  reportCount();
  if (checkKey) {
    // A design or spacing check: its row and (for a design check) its mapping go too.
    const row = uiState.savedChecks.find(c => c.checkKey === checkKey);
    uiState.savedChecks = uiState.savedChecks.filter(c => c.checkKey !== checkKey);
    persistSavedChecks();
    if (row?.kind === 'visual' && row.data?.figmaNodeId) unmapNode(row.data.figmaNodeId);
  }
  // A remembered value that was taken back is no longer put into what is typed next.
  if (action.actionType === 'remember') { try { forgetRemembered(JSON.parse(action.value || '{}').name); } catch { /* not a spec */ } }
  flashStepCount();
  updateUI();
  forgetCopyable(action.clientId);
  if (SyncService.removeQueued(action.clientId)) return; // never sent
  try {
    const stored = await saved; // in flight: wait for the answer that names it
    if (!stored?.id) throw new Error('the step has no id yet');
    await actionRequest('DELETE', stored.id);
    SyncService.noteActionDeleted();
    // Adding steps to a test: the steps after it moved up, so does the insert position.
    if (SyncService._insert && stored.sequence != null) chrome.runtime.sendMessage({ type: 'INSERT_STEP_REMOVED', sequence: stored.sequence }).catch(() => {});
  } catch (err) {
    debug('Undo failed:', err);
    showInfoToast("The step could not be removed from the test. Remove it on the test's page in the dashboard.", { duration: 8000 });
  }
}

// ---- Notices ------------------------------------------------------------------------
// One line under the toolbar for things the recording does not cover, so a gap in the
// recorded steps is never silent.
// Steps inside frames are recorded (see "Frames" below). What is not: a design or spacing
// check picked inside a frame (those tools measure this document), and a frame nothing
// can name.
const FRAME_CHECK_NOTICE = "Design and spacing checks can't be added inside a frame yet: click something on the page itself. Clicks, typing and the visible / text checks inside a frame are recorded.";
const FRAME_UNKNOWN_NOTICE = "A step inside a frame could not be recorded: the frame could not be identified on the page.";
// `lasts` (ms): a line about something that is over (a check that was closed) goes away by
// itself after that long, and at the latest when the page changes: it stayed through the
// next pages until its × was pressed and read as a problem with the page the person was on
// by then (usability review, 2026-12-06). Every one of these lines is information only, so
// every one goes away like that, and when another instruction opens (`startCheck`): the
// line about Figma stayed under the next check's instruction (second review, 2026-12-07).
const NOTICE_LASTS_MS = 8000;
let noticeTimer = null;
function clearNotice() {
  clearInterval(noticeTimer); noticeTimer = null;
  if (uiState.notice) { uiState.notice = null; updateUI(); }
}
function showNotice(text, { lasts = NOTICE_LASTS_MS } = {}) {
  clearInterval(noticeTimer); noticeTimer = null;
  uiState.notice = text;
  if (lasts > 0 && text) {
    const on = location.href, until = Date.now() + lasts;
    noticeTimer = setInterval(() => {
      if (uiState.notice !== text) { clearInterval(noticeTimer); noticeTimer = null; return; }
      if (Date.now() < until && location.href === on) return;
      clearInterval(noticeTimer); noticeTimer = null;
      uiState.notice = null;
      updateUI();
    }, 250);
  }
  updateUI();
}

// Clicking inside an <iframe> moves the focus into it: this window blurs and the frame
// element becomes the active element. While the spacing measurer or a design-check pick
// owns the clicks, that click is lost to them (they see this document only): say so.
let frameWatchAttached = false;
function onWindowBlur() {
  setTimeout(() => {
    if (!recorder || !recorder.suppressed) return;
    const el = document.activeElement;
    if (!el || (el.tagName !== 'IFRAME' && el.tagName !== 'FRAME')) return;
    if (el.closest('#qa-capture-overlay') || el.closest('[data-qa-extension="true"]')) return;
    showNotice(FRAME_CHECK_NOTICE);
  }, 0);
}
function watchFrames() {
  if (frameWatchAttached) return;
  frameWatchAttached = true;
  window.addEventListener('blur', onWindowBlur);
  if (IS_TOP_FRAME) {
    const stopMoves = watchHistoryMoves(window, recordHistoryMove);
    // A move that leaves this document: the page that loads is told what this one knows.
    const stopLeaving = watchLeaving(window, (move) => {
      if (!recorder || !recorder.isActive) return;
      recorder.flushPending();   // text typed before going back comes first
      chrome.runtime.sendMessage({ type: 'HISTORY_LEAVING', move }).catch(() => {});
    });
    stopHistoryWatch = () => { stopMoves(); stopLeaving(); };
  }
}
function unwatchFrames() {
  if (!frameWatchAttached) return;
  frameWatchAttached = false;
  window.removeEventListener('blur', onWindowBlur);
  try { stopHistoryWatch?.(); } catch { /* nothing to stop */ }
  stopHistoryWatch = null;
}

// Back or Forward pressed in the browser, on a site that changes pages without loading
// them: the step "Go back" / "Go forward" (recorder/historyMoves.js says what is known and
// what is left alone). Not while paused; one step per entry moved.
let stopHistoryWatch = null;
function recordHistoryMove({ value, times = 1 }) {
  if (!recorder || !recorder.isActive) return;
  recorder.flushPending();   // text typed before going back comes first
  const at = Math.max(Date.now(), NetworkCapture.lastActionCapturedAt() + 1);
  for (let i = 0; i < times; i++) {
    recordStep({ sequence: 0, actionType: 'history', url: window.location.href, locatorType: null, locatorValues: [], inputType: null, value, visualCheckData: null, capturedAt: at + i });
  }
  updateUI();
}

// ---- Frames -------------------------------------------------------------------------
// A step inside an iframe is recorded by that frame's own content script (it is the only
// one that can see a cross-origin frame's document) with its own EventRecorder, and
// reaches this page through the service worker, which adds WHERE it happened
// (`frameChain`: the <iframe> elements from this page down, plus each frame's address).
// Here it is a step like any other: counted, queued, undoable.
//
// The frames need to know what this page's recorder is doing (recording, paused, picking
// a check, a tool that owns the clicks): `publishFrameState` tells them through the
// service worker whenever that changes.
let lastFrameStateKey = null;
function currentFrameState() {
  return {
    active: !!(recorder && recorder.isActive),
    assertMode: !!(recorder && uiState.isAsserting),
    assertKind: uiState.assertKind,
    suppressed: !!(recorder && recorder.suppressed),
  };
}
function publishFrameState() {
  if (!IS_TOP_FRAME) return;
  const frameState = currentFrameState();
  const key = JSON.stringify(frameState);
  if (key === lastFrameStateKey) return;
  // Nothing has ever been recording on this page: no message at all (an idle extension
  // does not wake its service worker).
  if (lastFrameStateKey === null && !frameState.active) return;
  lastFrameStateKey = key;
  chrome.runtime.sendMessage({ type: 'FRAME_STATE', frameState }).catch(() => {});
}
// Text still being typed inside a frame becomes its step, and the steps on their way
// from frames arrive, before the caller goes on (Stop, a move to another tab).
async function flushFrames() {
  try { await Promise.race([chrome.runtime.sendMessage({ type: 'FLUSH_FRAMES' }), new Promise(r => setTimeout(r, 4000))]); } catch { /* no frames, or no worker */ }
}
// Returns false when this page has no recorder yet (the worker tries again).
function recordFrameStep(action) {
  if (!recorder) return false;
  if (!action || !Array.isArray(action.frameChain) || !action.frameChain.length) return true;
  // A secret typed inside the frame: this page's capture must remove it too (the page
  // may be the one that posts it). Before anything else, whatever becomes of the step.
  noteSecret(recorder, action.secretValue);
  // Paused, or a tool owns the clicks: what the frame saw in the meantime is not a step.
  const isCheck = String(action.actionType || '').startsWith('assert-');
  if (!recorder.isActive || recorder.suppressed) return true;
  recorder.flushPending(); // text typed on the page before the person went into the frame
  recordStep(action);
  if (isCheck) { showAssertionFeedback(null, action, `inside ${frameLabel(action.frameChain)}`); noteCheckAdded(); if (uiState.activeCheck?.kind === 'thing') finishCheck(); }
  updateUI();
  return true;
}
function frameLabel(chain) {
  const last = chain[chain.length - 1] || {};
  return last.name ? `the frame "${last.name}"` : 'a frame';
}

// ---- Tabs ---------------------------------------------------------------------------
// The recording follows the person through the tabs the test itself opened (the service
// worker keeps the list, see "Tabs the test opens" there). Moving is two halves: the tab
// being left hands off (below), the tab arrived at adopts the recording, which is the
// same restore a page load does, and records the move as `switch-tab` (and `close-tab`
// for a tab that closed), named by opening order.
async function handOffRecording() {
  if (!recorder) return;
  finishCheck();
  deactivateVisualTesting();
  await flushFrames();
  recorder.flushPending();
  recorder.stop();
  recorder = null;
  publishFrameState();
  detachBeforeUnloadFlush();
  unwatchFrames();
  await SyncService.handOff();
  NetworkCapture.clear();
  uiState.networkEvents = []; uiState.networkUntrackedCount = 0;
  uiState.isNetworkPanelOpen = false; uiState.notice = null;
  clearUndo();
  unmountOverlay();
  figmaNodeBrowser = null;
}

// The recording ended without this page: everything of the recorder leaves the page.
// Nothing is sent from here (whoever ended it has saved what there was).
function takeDownRecorder() {
  try { finishCheck(); } catch { /* nothing open */ }
  try { deactivateVisualTesting(); } catch { /* not inspecting */ }
  try { recorder?.stop(); } catch { /* already stopped */ }
  recorder = null;
  try { publishFrameState(); } catch { /* no frames */ }
  detachBeforeUnloadFlush();
  unwatchFrames();
  SyncService._stopAutoFlush();
  NetworkCapture.clear();
  uiState.networkEvents = []; uiState.networkUntrackedCount = 0;
  uiState.isNetworkPanelOpen = false; uiState.notice = null;
  uiState.syncError = null; uiState.syncReason = null; uiState.syncAuthError = false;
  uiState.saveState = null; uiState.saveFailure = null; uiState.isPaused = false; uiState.insertInfo = null;
  clearUndo();
  unmountOverlay();
  figmaNodeBrowser = null;
  actionCount = 0;
}

// `{ tab_ordinal }` is the tab's place in opening order (what the engines use);
// `to_tab_index` / `tab_index` the place among the tabs still open, for an engine from
// before ordinals. `if_open`: the recorder cannot tell a tab the person closed from one
// that closed itself, so the replay closes it only if it is still there.
function buildTabStep(step, capturedAt) {
  const value = step.kind === 'close-tab'
    ? { tab_index: step.index, tab_ordinal: step.ordinal, if_open: true }
    : { to_tab_index: step.index, tab_ordinal: step.ordinal };
  return { sequence: 0, actionType: step.kind, url: window.location.href, locatorType: null, locatorValues: [], inputType: null, value: JSON.stringify(value), visualCheckData: null, capturedAt };
}
// Records the steps in the order they happened; returns the capture time of the last.
function recordTabSteps(steps, { notAfter = null, notBefore = 0 } = {}) {
  let last = notBefore;
  const sorted = [...(steps || [])].filter(s => s && (s.kind === 'switch-tab' || s.kind === 'close-tab')).sort((a, b) => a.at - b.at);
  if (!sorted.length) return null;
  recorder?.flushPending();
  for (const step of sorted) {
    let at = Number(step.at) || Date.now();
    if (notAfter != null) at = Math.min(at, notAfter);
    at = Math.max(at, last + 1);
    last = at;
    recordStep(buildTabStep(step, at), { undoable: false });
  }
  chrome.runtime.sendMessage({ type: 'TAB_STEPS_RECORDED', upTo: Math.max(...sorted.map(s => Number(s.at) || 0)) }).catch(() => {});
  updateUI();
  return last;
}

// This page is (again) the one the person is looking at. When it is a tab of the
// recording other than the recorded one, the service worker answers { follow } and this
// page takes the recording over. Storage is read first: with nothing recording, no
// message is sent and the worker stays asleep.
let announcing = null;
function announceActive({ onLoad = false } = {}) {
  if (!IS_TOP_FRAME || recorder || document.visibilityState !== 'visible') return Promise.resolve(false);
  if (announcing) return announcing;
  announcing = (async () => {
    try {
      const stored = await StorageService.get('swRecordingState');
      if (!stored?.isRecording) return false;
      const answer = await chrome.runtime.sendMessage({ type: 'TAB_ACTIVE' });
      if (!answer?.follow) return false;
      // On load the ordinary restore follows and records this page's load as well.
      if (!onLoad) await adoptRecording();
      return true;
    } catch { return false; } finally { announcing = null; }
  })();
  return announcing;
}
// Takes the recording over on a page that was already loaded: no page-load step.
async function adoptRecording() {
  await restoreSettled;
  if (recorder) return;
  await restoreIfRecording({ adopted: true });
}

// Exactly one step per page load: `navigate` when the user chose the address (and for the
// first step of a session), `wait-for-url` when a step on the previous page led here
// (recorder/navigationStep.js). Called when the content script starts on the new page and
// again from PAGE_NAVIGATED; the navigation id keeps the second call from repeating it,
// while a page restored from the back/forward cache (same document, new id) still gets one.
function recordPageLoad(navigation, { lastInteractionAt = null, isFirstStep = false, notBefore = 0 } = {}) {
  const id = navigation?.id ?? null;
  if (recordedNavId !== undefined && (id === null || id === recordedNavId)) return;
  recordedNavId = id;
  recorder?.flushPending();
  // Back or Forward pressed in the browser, to a page that loads: "Go back" / "Go forward",
  // not "Go to <address>" (recorder/historyMoves.js says what is known and from where).
  let move = null;
  if (!isFirstStep && IS_TOP_FRAME) {
    try { const nav = window.navigation; move = nav ? decideLoadedMove({ activation: nav.activation || null, currentEntry: nav.currentEntry || null, navigation, lastInteractionAt }) : null; } catch { move = null; }
  }
  let step;
  if (move && move.kind === 'history') {
    const steps = buildHistorySteps({ url: window.location.href, move, navigation, lastInteractionAt });
    for (const s of steps) {
      // After the switch-tab step that brought the recording to this tab.
      if (notBefore && s.capturedAt < notBefore) s.capturedAt = notBefore;
      notBefore = s.capturedAt + 1;
      recordStep(s, { undoable: false });
    }
    step = steps[steps.length - 1];
  } else {
    const stepMadeIt = !!move && move.kind === 'effect';
    // A page that a click, a key or a submit loaded at once is that step's effect: no step
    // of its own (navigationStep.js loadNeedsStep). The load is still remembered as seen.
    const kind = decideNavigationKind({ navigation, lastInteractionAt, isFirstStep, stepMadeIt });
    if (!loadNeedsStep({ kind, navigation, lastInteractionAt })) { updateUI(); return; }
    step = buildNavigationStep({ url: window.location.href, navigation, lastInteractionAt, isFirstStep, stepMadeIt });
    // After the switch-tab step that brought the recording to this tab.
    if (notBefore && step.capturedAt < notBefore) step.capturedAt = notBefore;
    recordStep(step, { undoable: false });
  }
  updateUI();
}

// A native alert / confirm / prompt the page opened and the user answered (reported by
// the MAIN-world hook, recorder/dialogInterceptor.js). Stamped after the step that
// opened it, like a network check, so the backend orders it right behind its trigger.
function recordDialog(dialog) {
  if (!recorder || !recorder.isActive || !dialog) return;
  recorder.flushPending(); // an Enter or typed text that led to the dialog comes first
  const capturedAt = Math.max(Number(dialog.openedAt) || Date.now(), NetworkCapture.lastActionCapturedAt() + 1);
  const action = buildDialogAction(dialog, capturedAt);
  if (!action) return;
  recordStep(action);
  updateUI();
}

// A file the page made the browser download (services/downloadDetect.js: the server's
// answer seen by the service worker, or a link the page handed the browser). One download
// can be noticed twice, a moment apart, so the signs are gathered for a moment and joined
// before the step is recorded: one `download` step per file, stamped right after the step
// that was the last one when the download began.
let downloadSigns = [];
let downloadTimer = null;
function noteDownload(download) {
  if (!recorder || !recorder.isActive || !download || typeof download.fileName !== 'string') return;
  recorder.flushPending(); // an Enter or typed text that led to the download comes first
  downloadSigns.push({ ...download, at: Number(download.at) || Date.now(), after: NetworkCapture.lastActionCapturedAt() });
  clearTimeout(downloadTimer);
  downloadTimer = setTimeout(recordDownloads, 900);
}
function recordDownloads() {
  clearTimeout(downloadTimer); downloadTimer = null;
  const signs = downloadSigns; downloadSigns = [];
  if (!recorder || !recorder.isActive || !signs.length) return;
  let stamp = 0;
  for (const d of mergeDownloads(signs, DOWNLOAD_MERGE_MS)) {
    const sign = signs.find(s => s.at === d.at) || signs[0];
    stamp = Math.max(d.at, (sign.after || 0) + 1, stamp + 1);
    const action = buildDownloadAction({ fileName: d.fileName, rules: defaultDownloadRules(d.fileName) }, stamp);
    recordStep(action);
  }
  updateUI();
}

// The page a recording starts on shows that someone is signed in (a "Log out" / "Sign out"
// control, also in a closed menu: recorder/pageSigns.js). A run opens this page fresh,
// signed out, so the test would replay on the sign-in page and fail there (second review,
// 2026-12-07). Said once, when the recording starts, as a line that goes away like the
// others; nothing is blocked. Looked for once more a moment later: a page that draws its
// menu after it has loaded.
let signedInTimer = null;
function saySignedIn() {
  clearTimeout(signedInTimer);
  const look = () => {
    if (!recorder || !recorder.isActive || !IS_TOP_FRAME) return true;
    let sign = null;
    try { sign = signedInSign(document); } catch { sign = null; }
    if (!sign) return false;
    showNotice(SIGNED_IN_LINE);
    return true;
  };
  if (!look()) signedInTimer = setTimeout(look, 1500);
}

async function startRecording(projectId, title, insert = null) {
  currentProjectId = projectId;
  actionCount = 0;
  uiState.savedChecks = [];
  checkIdPromises.clear();
  NetworkCapture.clear();
  uiState.networkEvents = [];
  uiState.networkUntrackedCount = 0;
  uiState.isNetworkPanelOpen = false;
  uiState.isPaused = false;
  uiState.notice = null; uiState.saveState = null; uiState.saveFailure = null;
  uiState.stepCount = 0; uiState.syncReason = null;
  hideSavedBanner();
  uiState.insertInfo = insert ? { testName: insert.testName || title || '', afterSequence: Number(insert.afterSequence) || 0 } : null;
  clearUndo();

  // Mount overlay FIRST — toolbar visible immediately
  mountOverlay();

  // Load Figma config from project
  const backendUrl = await StorageService.getBackendUrl();
  const apiKey = await StorageService.getBackendApiKey();
  NetworkCapture.setIgnoredPrefix(backendUrl);
  await loadProjectFigma(projectId);

  // Start backend session
  uiState.syncError = null;
  uiState.syncAuthError = false;
  syncProblemSaid = 'new'; noteSyncProblem(null);   // a new recording starts with none
  wireSyncStatus();
  try {
    // Adding steps to an existing test: no new test; the service worker inserts each step.
    if (insert) await SyncService.startInsert({ sessionId: insert.sessionId, projectId, title });
    // The size of the page area the flow is recorded at: a run that names no device
    // replays at this size.
    else await SyncService.startSession(projectId, title, { viewport: { width: window.innerWidth, height: window.innerHeight } });
  } catch (err) {
    // Bug 4: if the session can't be created the auto-flush is never started,
    // so recording silently drops all actions. Abort instead of recording into a void,
    // and say why: the service worker rolls the recording back and the popup shows this.
    debug('Failed to start backend session:', err);
    unmountOverlay();
    const unreachable = err instanceof TypeError || /Failed to fetch|NetworkError|Load failed/i.test(String(err?.message));
    return { ok: false, error: unreachable ? 'Replayable could not be reached, so the test was not started. Check your connection and try again.' : String(err?.message || 'The test could not be started.') };
  }

  // Init Figma node browser
  figmaNodeBrowser = new FigmaNodeBrowser();
  if (figmaConfig) {
    figmaNodeBrowser.configure(backendUrl, apiKey, figmaConfig.projectId, figmaConfig.override, [], (state) => {
      uiState.figmaBrowserState = state;
      updateUI();
    });
  }

  { const sid = (await StorageService.getSessionState())?.sessionId || null; resetCopyLog(sid); resetStepLog(sid); resetRemembered(sid); resetKept(sid); }
  // Start event recorder
  recorder = createRecorder();
  recorder.start();
  // The session's first step: where the flow starts. Steps added to an existing test
  // start where that test already is at that point (the tab opened on that page), so
  // this page load is not a step of its own; later page loads are.
  recordedNavId = undefined;
  if (insert) recordedNavId = null;
  else recordPageLoad(null, { isFirstStep: true });
  if (!insert) saySignedIn();
  attachBeforeUnloadFlush();
  watchFrames();
  publishFrameState();
  return { ok: true };
}

// The project's Figma file, when the project has one AND a token stored with it on the
// platform (`has_figma_token`; older servers do not say, and are taken at their word for
// the file). The token itself never reaches the extension: every Figma call goes through
// the backend's proxy, which uses the project's own.
async function loadProjectFigma(projectId) {
  figmaConfig = null;
  uiState.figmaConnected = false;
  try {
    const backendUrl = await StorageService.getBackendUrl();
    const apiKey = await StorageService.getBackendApiKey();
    const res = await backendFetch(`${backendUrl}/api/projects/${projectId}`, { headers: { Authorization: `Bearer ${apiKey}` } });
    const data = await res.json();
    if (data.ok && data.project.figma_file_key && data.project.has_figma_token !== false) {
      figmaConfig = { projectId, fileKey: data.project.figma_file_key, override: null };
      uiState.figmaConnected = true;
      await StorageService.setProjectConfig({ figmaFileKey: data.project.figma_file_key });
      return true;
    }
    await StorageService.remove('projectConfig');
  } catch (err) {
    debug('Failed to load Figma config:', err);
  }
  return false;
}

// Shared by startRecording and restoreIfRecording so both paths record identically.
function createRecorder() {
  const r = new EventRecorder((action, element) => {
    applyRemembered(action);
    recordStep(action, { element });
    if (action.actionType?.startsWith('assert-')) { showAssertionFeedback(element, action); noteCheckAdded(); }
    updateUI();
  });
  r.onAssertSkipped = (reason) => showInfoToast(reason);
  // Escape that closes something of the recorder's (a card, a panel, the bar, the "+ Add
  // check" menu), and one pressed again right after it, is not a step (recorder/ownKeys.js).
  r.ownsKey = makeOwnsKey(() => !!(uiState.activeCheck || uiState.isNetworkPanelOpen || uiState.isInspecting || uiState.elementHas || uiState.a11y || uiState.remember || uiState.list || uiState.pageHealth || uiState.looks || uiState.pageCard
    || overlayContainer?.querySelector?.('[role="menu"]')));
  r.onElementPicked = (el, kind) => (kind === 'thing' ? openThing(el) : kind === 'accessible' ? openA11y(el) : kind === 'remember' ? openRemember(el) : kind === 'list' ? openList(el) : kind === 'looks-same' ? pickedForLooks(el) : openElementHas(el));
  // Alt+click while recording: the same card, without the menu.
  r.onAltPick = (el) => { if (uiState.activeCheck) return; startCheck('thing'); openThing(el); };
  r.setAssertKind(uiState.assertKind);
  return r;
}

// Queue an assertion that did not originate from a DOM click (URL / typed text).
function recordManualAssertion(action, detail) {
  if (!action) return;
  recorder?.flushPending(); // text typed on the page before this check comes first
  actionCount++;
  uiState.actionCount = actionCount;
  noteStepForNetwork(action);
  noteUndoable(action, SyncService.queueAction(action));
  noteKept(action);
  showAssertionFeedback(null, action, detail);
  noteCheckAdded();
  updateUI();
  reportCount();
}

// Stop. Nothing is torn down until the backend has every step and has closed the test.
// When it has not (no connection, a sign-in that expired), the recording stays open and
// paused with the unsent steps on the queue and in storage, the toolbar says so and
// offers "Retry save" (which is Stop again), and the answer is { stillRecording } so
// nobody opens the dashboard as if the test were saved.
let stopInFlight = null;
function stopRecording() {
  if (!recorder && !overlayMounted) return Promise.resolve(undefined);
  if (!stopInFlight) stopInFlight = finishRecording().finally(() => { stopInFlight = null; });
  return stopInFlight;
}

async function finishRecording() {
  finishCheck();
  deactivateVisualTesting();
  if (recorder?.isActive) await flushFrames(); // text typed inside a frame just before Stop
  recorder?.flushPending(); // text typed just before Stop is still a step
  recorder?.pause();        // nothing new becomes a step while the last ones are saved
  uiState.isNetworkPanelOpen = false;
  uiState.saveState = 'saving'; // a retry keeps the failure line up, with its button busy
  updateUI();

  // Read before the save closes the test: its name and id, for the line that says it was saved.
  let finished = null;
  try { finished = await StorageService.getSessionState(); } catch { finished = null; }
  const insertName = uiState.insertInfo?.testName || '';

  // Design and spacing checks were queued the moment they were added; completeSession
  // drains whatever is still in the batch queue.
  let result;
  try { result = await SyncService.completeSession(); }
  catch { result = { unsent: SyncService.pendingCount(), completed: false, kept: true, auth: false }; }
  if (result.kept || !result.completed) {
    const auth = !!(result.auth || uiState.syncAuthError);
    uiState.saveState = 'failed';
    uiState.saveFailure = { unsent: result.unsent || 0, auth };
    uiState.isPaused = true;
    updateUI();
    return { unsent: result.unsent || 0, completed: false, stillRecording: true, auth };
  }

  detachBeforeUnloadFlush();
  unwatchFrames();
  recorder?.stop();
  NetworkCapture.clear();
  uiState.networkEvents = [];
  uiState.networkUntrackedCount = 0;
  uiState.syncError = null;
  uiState.syncAuthError = false;
  uiState.saveState = null;
  uiState.saveFailure = null;
  uiState.notice = null;
  uiState.isPaused = false;
  uiState.savedChecks = [];
  uiState.insertInfo = null;
  checkIdPromises.clear();
  clearUndo();

  unmountOverlay();
  recorder = null;
  publishFrameState();
  figmaNodeBrowser = null;
  figmaConfig = null;
  actionCount = 0;
  uiState.figmaConnected = false;
  uiState.activeInspectorTab = 'figma';
  await Promise.all([
    StorageService.remove('projectConfig'),
    StorageService.remove('savedChecks'),
  ]);
  // The press on Stop is answered by a short line where the toolbar was: the service
  // worker asks for it (RECORDER_SAVED) once it knows where the saved test was opened.
  return { unsent: 0, completed: true };
}

// ---- "Saved" on the page, after Stop -------------------------------------------------
// Outside the React overlay (which is gone once the recording ends), like the replay bar;
// invisible to a later recording through data-qa-extension. It stays until it is closed,
// the page is left, or a minute has passed.
let savedBanner = null;
const SAVED_LASTS_MS = 8000;   // a recording that ended by itself, or was not saved
const SAVED_SHORT_MS = 3000;   // a plain "Saved" after Stop
let savedBannerTimer = null;
function hideSavedBanner() { clearTimeout(savedBannerTimer); savedBanner?.remove(); savedBanner = null; }
function showSavedBanner({ sessionId = null, title = '', steps = null, added = false, text = null, tone = 'success' } = {}, { lasts = SAVED_LASTS_MS, open = true } = {}) {
  hideSavedBanner();
  const bar = document.createElement('div');
  bar.id = 'qa-capture-saved';
  bar.setAttribute('data-qa-extension', 'true');
  bar.setAttribute('role', 'status');
  Object.assign(bar.style, {
    all: 'initial', position: 'fixed', bottom: '12px', left: '50%', transform: 'translateX(-50%)', zIndex: '2147483646',
    display: 'flex', alignItems: 'center', gap: '12px', maxWidth: 'min(680px, calc(100vw - 24px))', boxSizing: 'border-box',
    padding: '5px 5px 5px 12px', borderRadius: '10px', background: T.neutral[900], color: T.neutral[100],
    border: `1px solid ${tone === 'success' ? T.neutral[700] : T.status.warning.solid}`,
    boxShadow: `0 6px 16px -6px ${alpha(T.neutral[950], 0.5)}`, font: `400 13px/1.45 ${fontStack}`, pointerEvents: 'auto',
  });
  const words = document.createElement('div');
  Object.assign(words.style, { display: 'block', minWidth: '0', font: `400 13px/1.45 ${fontStack}`, color: T.neutral[100] });
  const head = document.createElement('div');
  head.setAttribute('data-testid', 'saved-line');
  Object.assign(head.style, { display: 'block', font: `600 13px/1.45 ${fontStack}`, color: tone === 'success' ? T.status.success.border : T.status.warning.border });
  head.textContent = text || `✓ ${savedText({ title, steps, added })}`;
  const next = document.createElement('div');
  Object.assign(next.style, { display: 'block', font: `400 12px/1.45 ${fontStack}`, color: T.neutral[300], marginTop: '1px' });
  next.textContent = sessionId ? '' : 'The recorder is no longer recording on this page.';
  if (sessionId) bar.title = SAVED_NEXT;
  words.append(head, ...(sessionId ? [] : [next]));
  bar.append(words);
  const button = (label, primary) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = label;
    Object.assign(b.style, { all: 'initial', cursor: 'pointer', flexShrink: '0', font: `600 12px/1 ${fontStack}`, padding: '7px 10px', borderRadius: '7px', color: primary ? T.neutral[0] : T.neutral[300], background: primary ? T.brand[600] : 'transparent', border: `1px solid ${primary ? T.brand[600] : T.neutral[600]}`, whiteSpace: 'nowrap' });
    return b;
  };
  if (sessionId && open) {
    const open = button('Open the test', true);
    open.setAttribute('data-testid', 'saved-open');
    open.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      openOnDashboard({ type: 'OPEN_DASHBOARD_PATH', path: `/sessions/${encodeURIComponent(sessionId)}` }, 'The test');
    });
    bar.append(open);
  }
  const close = button('Close', false);
  close.setAttribute('aria-label', 'Close this message');
  close.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); hideSavedBanner(); });
  bar.append(close);
  (document.body || document.documentElement).appendChild(bar);
  savedBanner = bar;
  // A few seconds on screen (it stayed a minute and lay on the page's header: the owner,
  // 2026-12-15), longer while the pointer is on it, counted only while the person can see the page (after Stop the
  // dashboard opens in another tab: the line waits for them here).
  // The pointer often rests where Stop was, which is where this line appears: it waits for
  // the pointer once, not for ever.
  // The short line after Stop appears where Stop was, so the pointer is always on it: it
  // does not wait at all.
  let waited = lasts <= SAVED_SHORT_MS ? 1 : 0;
  const startTimer = () => { clearTimeout(savedBannerTimer); savedBannerTimer = setTimeout(() => { if (savedBanner === bar && bar.matches(':hover') && waited++ < 1) { startTimer(); return; } hideSavedBanner(); }, lasts); };
  if (document.hidden) { const onShow = () => { if (document.hidden) return; document.removeEventListener('visibilitychange', onShow); if (savedBanner === bar) startTimer(); }; document.addEventListener('visibilitychange', onShow); }
  else startTimer();
}

// ============================================================
// Saved checks
// A design or spacing check is a step of the recording the moment it is added, like every
// other check: no draft stage. `uiState.savedChecks` is the panel's list; `checkKey` in
// each action's visualCheckData ties a row to its backend action (ids arrive with the
// save response, or from the session itself after a navigation — reconcileSavedChecks).
// ============================================================

function newCheckKey() {
  return (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function persistSavedChecks() {
  StorageService.setSavedChecks(uiState.savedChecks).catch(() => {});
}

function savedCheckForNode(figmaNodeId) {
  return uiState.savedChecks.find(c => c.kind === 'visual' && c.data?.figmaNodeId === figmaNodeId) || null;
}

// Queue the action as a step and add its row to the list. The row shows "Saving…" until
// the backend has answered with the step's id.
function saveCheck(action, kind) {
  recorder?.flushPending();
  const data = action.visualCheckData || {};
  const entry = { checkKey: data.checkKey, id: null, kind, label: checkLabel(action.actionType, data), sequence: action.sequence, data };
  uiState.savedChecks = [...uiState.savedChecks, entry];
  actionCount++;
  uiState.actionCount = actionCount;
  noteStepForNetwork(action);
  const savedPromise = SyncService.queueAction(action);
  noteUndoable(action, savedPromise, { checkKey: entry.checkKey });
  const idPromise = savedPromise.then(saved => {
    const id = saved?.id || null;
    uiState.savedChecks = uiState.savedChecks.map(c => c.checkKey === entry.checkKey ? { ...c, id } : c);
    persistSavedChecks();
    updateUI();
    return id;
  });
  checkIdPromises.set(entry.checkKey, idPromise);
  persistSavedChecks();
  noteKept(action);
  noteCheckAdded();
  reportCount();
  updateUI();
  return entry;
}

async function backendActionId(entry) {
  if (entry.id) return entry.id;
  const pending = checkIdPromises.get(entry.checkKey);
  return pending ? await pending : null;
}

async function actionRequest(method, actionId, body) {
  const backendUrl = await StorageService.getBackendUrl();
  const apiKey = await StorageService.getBackendApiKey();
  const res = await backendFetch(`${backendUrl}/api/sessions/actions/${actionId}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok || data?.ok === false) throw new Error(data?.error || `Backend returned ${res.status}`);
  return data;
}

// Remove the row and the step behind it. The row goes at once; the backend call waits
// for the id if the save is still in flight.
async function deleteSavedCheck(checkKey) {
  const entry = uiState.savedChecks.find(c => c.checkKey === checkKey);
  if (!entry) return;
  uiState.savedChecks = uiState.savedChecks.filter(c => c.checkKey !== checkKey);
  persistSavedChecks();
  updateUI();
  try {
    const id = await backendActionId(entry);
    if (id) await actionRequest('DELETE', id);
  } catch (err) {
    debug('Removing the check failed:', err);
    showInfoToast("The check could not be removed from the test. Remove it on the test's page in the dashboard.");
  }
}

// Re-pick: change what a saved design check compares, in place, so the recording never
// holds two checks for one Figma node.
async function updateSavedCheckData(checkKey, patch) {
  const entry = uiState.savedChecks.find(c => c.checkKey === checkKey);
  if (!entry) return;
  const data = { ...entry.data, ...patch };
  uiState.savedChecks = uiState.savedChecks.map(c => c.checkKey === checkKey ? { ...c, data, label: checkLabel(c.kind === 'visual' ? 'visual-check' : 'spacing-check', data) } : c);
  persistSavedChecks();
  updateUI();
  try {
    const id = await backendActionId(entry);
    if (id) await actionRequest('PUT', id, { visual_check_data: data });
  } catch (err) {
    debug('Updating the check failed:', err);
    showInfoToast("The new part could not be saved to the test. Change it on the test's page in the dashboard.");
  }
}

// The session is the truth. After a page load, rebuild the list from the backend so checks
// added on earlier pages show as saved with their ids. A row that is not on the server yet
// and has no id is kept on the first pass (its batch may still be in flight) and dropped
// on the second (`final`), since nothing will deliver it any more.
async function reconcileSavedChecks(sessionId, { final = false } = {}) {
  try {
    const backendUrl = await StorageService.getBackendUrl();
    const apiKey = await StorageService.getBackendApiKey();
    const res = await backendFetch(`${backendUrl}/api/sessions/${sessionId}`, { headers: { Authorization: `Bearer ${apiKey}` } });
    const data = await res.json();
    if (!data?.ok) return;
    const fromServer = (data.actions || [])
      .filter(a => a.action_type === 'visual-check' || a.action_type === 'spacing-check')
      .map(a => ({
        checkKey: a.visual_check_data?.checkKey || `action-${a.id}`,
        id: a.id,
        kind: a.action_type === 'visual-check' ? 'visual' : 'spacing',
        label: checkLabel(a.action_type, a.visual_check_data),
        sequence: a.sequence,
        data: a.visual_check_data || {},
      }));
    // Adding steps to an existing test: the test's own checks are not this recording's
    // (the panel would offer to delete them); only the ones added here are listed.
    if (SyncService._insert) {
      const mine = new Set(uiState.savedChecks.map(c => c.checkKey));
      for (let i = fromServer.length - 1; i >= 0; i--) if (!mine.has(fromServer[i].checkKey)) fromServer.splice(i, 1);
    }
    const serverKeys = new Set(fromServer.map(c => c.checkKey));
    const stillLocal = final ? [] : uiState.savedChecks.filter(c => !c.id && !serverKeys.has(c.checkKey));
    uiState.savedChecks = [...fromServer, ...stillLocal];
    persistSavedChecks();
    updateUI();
  } catch (err) {
    debug('Could not load the saved checks:', err);
  }
}

// Save (first pick) or update (re-pick) the design check for a Figma node.
function saveVisualCheckForNode(figmaNodeId, element) {
  const selector = inspector?.getTreeSelector(element) || '';
  const node = uiState.figmaNodes.find(n => n.id === figmaNodeId);
  const child = uiState.childMatches?.find(m => m.figmaId === figmaNodeId);
  const figmaNodeName = (node?.name && node.name !== figmaNodeId) ? node.name : (child?.figmaName || figmaNodeId);
  const summary = elementSummary(element);
  const existing = savedCheckForNode(figmaNodeId);
  if (existing) {
    const elementLabel = seenPart(element) || labelForElement(summary);
    // The re-picked element's chain and text replace the old ones along with the selector.
    updateSavedCheckData(existing.checkKey, { elementSelector: selector, ...visualCheckTarget(element), elementLabel, figmaNodeName, label: `${figmaNodeName} → ${elementLabel}` });
    showToast(`<div style="color: ${T.status.success.solid}; font-weight: 700;">✓ Design check updated</div>
      <div style="color: ${T.neutral[400]}; font-size: 11px; margin-top: 2px;">${escapeHtml(`${capitalize(elementLabel)} is now compared with “${figmaNodeName}” in Figma`)}</div>`);
    return existing;
  }
  const action = buildVisualCheckAction(figmaNodeId, selector, [], figmaConfig, { checkKey: newCheckKey(), figmaNodeName, element: summary, node: element, compareGroups: uiState.compareGroups });
  namePartsPlainly(action, { first: element });
  const entry = saveCheck(action, 'visual');
  showCheckAdded(action, `Compared with “${figmaNodeName}” in Figma`);
  return entry;
}

// Forget a node's mapping in the panel and the check behind it, if one was saved.
function unmapNode(figmaNodeId) {
  const mappings = { ...uiState.mappedElements };
  delete mappings[figmaNodeId];
  uiState.mappedElements = mappings;
  const results = { ...uiState.comparisonResults };
  delete results[figmaNodeId];
  uiState.comparisonResults = results;
  if (uiState.activeNodeId === figmaNodeId) uiState.comparisonResult = null;
  uiState.childMatches = (uiState.childMatches || []).map(m => m.figmaId === figmaNodeId ? { ...m, matched: false, selector: undefined, tagName: undefined, textContent: undefined } : m);
  const total = (uiState.childMatches || []).length;
  const matched = (uiState.childMatches || []).filter(m => m.matched).length;
  if (uiState.childMatches) uiState.childStats = { total, matched, unmatched: total - matched };
  const check = savedCheckForNode(figmaNodeId);
  if (check) deleteSavedCheck(check.checkKey);
}

// ============================================================
// Visual Testing (Inspector Panel)
// ============================================================

function activateVisualTesting() {
  uiState.isInspecting = true;
  // The choice of what to compare, as it was left on the last page.
  try {
    chrome.storage.local.get('designCompareGroups').then(({ designCompareGroups }) => {
      const stored = normalizeGroups(designCompareGroups);
      if (stored && uiState.isInspecting) { uiState.compareGroups = stored; updateUI(); }
    }).catch(() => {});
  } catch { /* extension reloaded */ }

  // Create inspector — it stays dormant until user clicks "Select" on a node
  inspector = new ElementInspector(
    // onElementSelected — called when user confirms element pick
    (element, styles) => {
      if (uiState.activeCheck?.kind === 'figma-pick') { document.removeEventListener('keydown', onCheckEscape, true); uiState.activeCheck = null; recorder?.setSuppressed(false); }
      // Check if this is a child node pick
      if (inspector._pendingChildPick) {
        const figmaId = inspector._pendingChildPick;
        inspector._pendingChildPick = null;
        handleChildElementPicked(figmaId, element);
        return;
      }

      if (uiState.activeNodeId) {
        const selector = inspector.getTreeSelector(element);

        // Store the mapping
        uiState.mappedElements = {
          ...uiState.mappedElements,
          [uiState.activeNodeId]: {
            selector,
            tagName: element.tagName.toLowerCase(),
            element,
          },
        };

        // The pick is the check: saved to the recording now (a re-pick updates it).
        saveVisualCheckForNode(uiState.activeNodeId, element);
        inspector.showMappedElements(Object.values(uiState.mappedElements).map(m => m.selector).filter(Boolean));

        // Compare properties with Figma
        if (figmaConfig) {
          compareWithFigma(uiState.activeNodeId, element, styles);
        }
      }

      updateUI();
    },
    // onElementHover — optional
    () => {}
  );
  inspector.activate();

  // Load Figma nodes if we have config
  if (figmaConfig && figmaNodeBrowser) {
    loadFigmaNodes();
  }

  updateUI();
}

function deactivateVisualTesting() {
  if (uiState.activeCheck?.kind === 'figma-pick') finishCheck({ keepPanels: true });
  uiState.isInspecting = false;
  uiState.comparisonResult = null;
  uiState.activeNodeId = null;
  inspector?.deactivate();
  inspector = null;
  updateUI();
}

async function loadFigmaNodes() {
  // If we have a Figma file configured, try to get the root node's children
  // Nodes are added by pasting a frame link or node id; every element is picked by hand.
}

async function compareWithFigma(nodeId, element, webStyles) {
  if (!figmaConfig) return;
  try {
    const backendUrl = await StorageService.getBackendUrl();
    const apiKey = await StorageService.getBackendApiKey();
    const node = await FigmaService.getNodeData(backendUrl, apiKey, figmaConfig.projectId, nodeId, figmaConfig.override);
    const figmaStyles = FigmaService.extractStyles(node);
    const styles = webStyles || inspector?.getElementStyles(element);
    if (styles) {
      const result = compareStyles(figmaStyles, styles, { groups: uiState.compareGroups });
      uiState.comparisonResult = result;
      uiState.comparisonResults = { ...uiState.comparisonResults, [nodeId]: result };
      updateUI();
    }
  } catch (err) {
    debug('Comparison failed:', err);
  }
}

/** Run comparison for all mapped nodes (parent + children) */
async function compareAllMappedNodes() {
  if (!figmaConfig) return;
  const mapped = uiState.mappedElements || {};
  for (const [nodeId, mapping] of Object.entries(mapped)) {
    if (mapping?.element) {
      await compareWithFigma(nodeId, mapping.element);
    }
  }
}

// ============================================================
// Auto-map children
// ============================================================

async function fetchNodeChildren(nodeId) {
  if (!figmaConfig) return;

  uiState.childMatches = null;
  uiState.childStats = null;
  uiState.childImages = {};
  uiState.childLoading = true;
  updateUI();

  const backendUrl = await StorageService.getBackendUrl();
  const apiKey = await StorageService.getBackendApiKey();

  try {
    // Step 1: Fetch the frame's Figma children; each one is mapped by picking an element.
    const { flat: contentNodes, hierarchy } = await FigmaService.fetchContentChildren(
      backendUrl, apiKey, figmaConfig.projectId, nodeId, figmaConfig.override
    );

    // Build initial child entries (all unmatched)
    const children = contentNodes.map(n => ({
      figmaId: n.id, figmaName: n.name, figmaType: n.type,
      figmaText: n.characters || '', hasImage: n.hasImage || false,
      matched: false,
    }));

    uiState.childMatches = children;
    uiState.childStats = { total: children.length, matched: 0, unmatched: children.length };
    uiState.childLoading = false;
    updateUI();

    // Step 2: Batch-fetch preview images (async, update UI as they load)
    if (contentNodes.length > 0) {
      const nodeIds = contentNodes.map(n => n.id);
      FigmaService.getNodeImages(backendUrl, apiKey, figmaConfig.projectId, nodeIds, figmaConfig.override)
        .then(images => { uiState.childImages = { ...uiState.childImages, ...images }; updateUI(); })
        .catch(() => {});
    }

  } catch (err) {
    debug('Fetch children failed:', err);
    uiState.childLoading = false;
    uiState.childMatches = [];
    uiState.childStats = { total: 0, matched: 0, unmatched: 0 };
    updateUI();
  }
}

/** Called when user manually picks an element for a child node */
function handleChildElementPicked(figmaId, element) {
  const selector = inspector?.getTreeSelector(element) || '';
  const figmaName = uiState.childMatches?.find(m => m.figmaId === figmaId)?.figmaName || figmaId;
  const figmaType = uiState.childMatches?.find(m => m.figmaId === figmaId)?.figmaType || 'UNKNOWN';

  // Update the child match entry
  uiState.childMatches = (uiState.childMatches || []).map(m =>
    m.figmaId === figmaId ? {
      ...m, matched: true, selector, tagName: element.tagName.toLowerCase(),
      textContent: element.textContent?.trim().substring(0, 60) || '',
    } : m
  );

  // Update stats
  const matched = (uiState.childMatches || []).filter(m => m.matched).length;
  const total = (uiState.childMatches || []).length;
  uiState.childStats = { total, matched, unmatched: total - matched };

  // Save mapping
  uiState.mappedElements = {
    ...uiState.mappedElements,
    [figmaId]: { selector, tagName: element.tagName.toLowerCase(), element },
  };

  // The pick is the check: saved to the recording now (a re-pick updates it).
  saveVisualCheckForNode(figmaId, element);

  // Compare with Figma
  if (figmaConfig) {
    compareWithFigma(figmaId, element);
  }

  updateUI();
}

// ============================================================
// Spacing measurement
// ============================================================

function activateSpacingMeasurer() {
  uiState.isMeasuring = true;
  recorder?.setSuppressed(true);
  spacingMeasurer = new SpacingMeasurer();
  spacingMeasurer.activate(
    (measurement) => {
      if (measurement.padding) {
        // One element inside the other: a padding check. The person ticks the sides, and
        // the check is saved the moment they confirm.
        const measurer = spacingMeasurer;
        measurer.pickSides(measurement, (sides) => {
          const action = sides && sides.length ? buildPaddingCheckAction(measurement, sides, { checkKey: newCheckKey() }) : null;
          measurer._clearVisuals();
          if (!action) return;
          namePartsPlainly(action, { first: measurement.padding?.inner?.node, second: measurement.padding?.container?.node });
          saveCheck(action, 'spacing');
          const p = action.visualCheckData.expectedPadding;
          showCheckAdded();
          leaveSpacingSoon(300);
        }, { inner: seenPart(measurement.padding?.inner?.node), box: boxAround(measurement.padding?.inner?.node, measurement.padding?.container?.node) });
        return;
      }
      const action = buildSpacingCheckAction(measurement, { checkKey: newCheckKey() });
      if (!action) {
        // Overlapping without one being inside the other: there is no gap to compare at
        // replay, so the check could never pass. Nothing is saved; the marks go and the
        // user picks again.
        spacingMeasurer?._clearVisuals();
        showInfoToast(SPACING_OVERLAP_MESSAGE, { duration: 6000 });
        return;
      }
      namePartsPlainly(action, { first: measurement.element1?.node, second: measurement.element2?.node });
      saveCheck(action, 'spacing');
      showCheckAdded();
      leaveSpacingSoon();
    }
  );
  updateUI();
}

// A spacing check was added: the marks on the page show what was measured for a moment,
// then the recorder is back to recording by itself, like after every other check ("Done"
// had to be pressed to leave: independent review, 2026-12-18).
let spacingLeave = null;
function leaveSpacingSoon(ms = 1500) {
  clearTimeout(spacingLeave);
  spacingLeave = setTimeout(() => { if (uiState.activeCheck?.kind === 'spacing' && uiState.isMeasuring) finishCheck(); }, ms);
}

function deactivateSpacingMeasurer() {
  clearTimeout(spacingLeave);
  uiState.isMeasuring = false;
  recorder?.setSuppressed(false);
  spacingMeasurer?.deactivate();
  spacingMeasurer = null;
  updateUI();
}

// ============================================================
// Assert mode — click any element to record `assert-element-visible`
// ============================================================

const ASSERT_STYLE_ID = 'qa-assert-mode-style';
const ASSERT_TOAST_CONTAINER_ID = 'qa-assert-toast-container';
const ASSERT_FEEDBACK_STYLE_ID = 'qa-assert-feedback-style';

function ensureAssertFeedbackStyles() {
  if (document.getElementById(ASSERT_FEEDBACK_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = ASSERT_FEEDBACK_STYLE_ID;
  style.textContent = `
    @keyframes qa-assert-flash {
      0%   { opacity: 1; transform: scale(1); }
      70%  { opacity: 0.7; transform: scale(1.03); }
      100% { opacity: 0; transform: scale(1.06); }
    }
    @keyframes qa-assert-toast-in {
      from { opacity: 0; transform: translateX(20px); }
      to   { opacity: 1; transform: translateX(0); }
    }
    @keyframes qa-assert-toast-out {
      from { opacity: 1; transform: translateX(0); }
      to   { opacity: 0; transform: translateX(20px); }
    }
  `;
  document.head.appendChild(style);
}

function ensureToastContainer() {
  let container = document.getElementById(ASSERT_TOAST_CONTAINER_ID);
  if (container) return container;
  container = document.createElement('div');
  container.id = ASSERT_TOAST_CONTAINER_ID;
  container.setAttribute('data-qa-extension', 'true');
  container.style.cssText = `
    all: initial; position: fixed; bottom: 20px; right: 12px; z-index: 2147483646;
    display: flex; flex-direction: column; gap: 6px;
    pointer-events: none; font-family: ${fontStack}; font-feature-settings: "cv11", "ss01"; -webkit-font-smoothing: antialiased;
  `;
  document.body.appendChild(container);
  return container;
}
// A note must not sit on something of the page a person is about to press ("Copied" lay
// on the shop's "Finish" button: usability review, 2026-12-06). The corner at the bottom
// right is tried first, then bottom left, then the left edge under the top; the first one
// with nothing to click under it is taken. With something to click in every one, bottom right.
const TOAST_W = 280, TOAST_H = 84;
const TOAST_SPOTS = [
  { bottom: '20px', right: '12px', top: 'auto', left: 'auto', x: (w, cw) => w - 12 - cw, y: (h, ch) => h - 20 - ch },
  { bottom: '20px', left: '12px', top: 'auto', right: 'auto', x: () => 12, y: (h, ch) => h - 20 - ch },
  { top: '72px', left: '12px', bottom: 'auto', right: 'auto', x: () => 12, y: () => 72 },
  { top: '72px', right: '12px', bottom: 'auto', left: 'auto', x: (w, cw) => w - 12 - cw, y: () => 72 },
];
const PAGE_CONTROL = 'a[href], button, input, select, textarea, summary, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [onclick]';
// The notes are measured as they are (a long note, or two of them one above the other,
// take more room than one short line: the yellow "Check added: the page does not say …"
// lay on the shop's "Finish" button, third look 2026-12-07), and a place is never one that
// touches the recorder's own bar, the line under it or an open card: a note there was half
// hidden behind the bar.
function placeToasts(container) {
  const w = window.innerWidth, h = window.innerHeight;
  let cw = TOAST_W, ch = TOAST_H;
  try { const r = container.getBoundingClientRect(); if (r.width > 0) cw = Math.max(TOAST_W, r.width); if (r.height > 0) ch = Math.max(TOAST_H, r.height); } catch { /* the usual size */ }
  let own = [];
  try {
    own = Array.from(document.querySelectorAll('[data-qa-dock], #qa-capture-overlay [role="dialog"]')).map(el => {
      // The dock is a full-width strip in some layouts: what is drawn in it counts.
      const parts = el.hasAttribute('data-qa-dock') ? Array.from(el.children) : [el];
      return parts.map(p => p.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0);
    }).flat();
  } catch { own = []; }
  const boxOf = (spot) => { const x0 = spot.x(w, cw), y0 = spot.y(h, ch); return { left: x0, top: y0, right: x0 + cw, bottom: y0 + ch }; };
  const onOwn = (spot) => { const b = boxOf(spot); return own.some(r => r.left < b.right + 6 && r.right > b.left - 6 && r.top < b.bottom + 6 && r.bottom > b.top - 6); };
  const covers = (spot) => {
    const b = boxOf(spot);
    const xs = [], ys = [];
    for (let x = b.left + 10; x < b.right; x += 44) xs.push(x);
    xs.push(b.right - 10);
    for (let y = b.top + 10; y < b.bottom; y += 28) ys.push(y);
    ys.push(b.bottom - 10);
    for (const x of xs) for (const y of ys) {
      let under = [];
      try { under = document.elementsFromPoint(x, y) || []; } catch { under = []; }
      for (const el of under) {
        if (el.closest && el.closest('#qa-capture-overlay, [data-qa-extension]')) continue;
        if (el.closest && el.closest(PAGE_CONTROL)) return true;
        break;   // only what is on top at this point counts
      }
    }
    return false;
  };
  // Notes already showing stay where they are, unless the page changed under them and
  // their place now lies on something to press (a note from the sign-in page lay on the
  // last product's "Add to cart" once the shop had opened).
  if (container.childElementCount > 1 && container.__qaSpot && !covers(container.__qaSpot) && !onOwn(container.__qaSpot)) return;
  const spot = TOAST_SPOTS.find(s => !onOwn(s) && !covers(s)) || TOAST_SPOTS.find(s => !onOwn(s)) || TOAST_SPOTS[0];
  container.__qaSpot = spot;
  Object.assign(container.style, { top: spot.top, bottom: spot.bottom, left: spot.left, right: spot.right });
}

// What a person would call a part of the page, for a note: “$29.99”, the button “Checkout”.
// Never a tag (<div>) or a name from the site's code (button#checkout).
function seenPart(el) {
  if (!el || el.nodeType !== 1) return '';
  try { return plainTitle(el); } catch { return ''; }
}
const capitalize = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);
// A design or spacing check keeps readable names of its parts for the lists that show it.
// They are what a person sees, like every other name the recorder gives.
function namePartsPlainly(action, { first = null, second = null } = {}) {
  const d = action && action.visualCheckData;
  if (!d) return action;
  // The box of a "space inside" check is named by what it is (elementTree.js boxAround).
  const a = seenPart(first), b = d.mode === 'padding' && second ? boxAround(first, second) : seenPart(second);
  if (action.actionType === 'visual-check') {
    if (a) { d.elementLabel = a; d.label = `${d.figmaNodeName || 'Figma design'} → ${a}`; }
    return action;
  }
  // Two parts that read the same ("Add to cart" and "Add to cart") say whose each one is.
  let a1 = a, b1 = b;
  if (a && b && a === b && d.mode !== 'padding') {
    let ca = '', cb = '';
    try { ca = contextName(first); cb = contextName(second); } catch { ca = ''; cb = ''; }
    if (ca && cb && ca !== cb) { a1 = `${a} in “${ca}”`; b1 = `${b} in “${cb}”`; }
  }
  if (a1) d.element1Label = a1;
  if (b1) d.element2Label = b1;
  if (a1 && b1) d.label = d.mode === 'padding' ? `${a1} inside ${b1}` : `${a1} → ${b1}`;
  return action;
}
// A step as a note says it: "Check that the page does not say “Sold out”", "Type the saved
// password into “Password”", "Click “Add to cart”".
function saidStep(step) {
  if (!step) return 'Step';
  const said = checkSaid(step);
  if (said) return `Check that ${said}`;
  const type = step.actionType || step.action_type;
  if (type === 'fill' || type === 'remember') { const d = plainStepWords(step); return d.detail ? `${d.verb} ${d.detail}` : d.verb; }
  try { return stepLabel(step) || 'Step'; } catch { return 'Step'; }
}

// Toast content is built from page text / user input, so escape before innerHTML.
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function showToast(html, { border = T.status.success.solid, duration = 2500 } = {}) {
  ensureAssertFeedbackStyles();
  const container = ensureToastContainer();
  const toast = document.createElement('div');
  // One look for every note (there were five: orange blocks, purple and green edges):
  // dark, a thin neutral edge, and a small dot in the colour of its tone (`border`).
  toast.style.cssText = `
    display: flex; align-items: flex-start; gap: 8px;
    background: ${T.neutral[900]};
    color: ${T.neutral[100]};
    border: 1px solid ${T.neutral[700]};
    border-radius: ${T.radius.md};
    padding: 8px 10px;
    box-shadow: 0 6px 16px -6px ${alpha(T.neutral[950], 0.5)};
    line-height: 1.4;
    font-size: 12px;
    font-family: ${fontStack}; font-weight: 500; font-style: normal; letter-spacing: normal; text-transform: none; text-align: left;
    max-width: 280px; box-sizing: border-box;
    animation: qa-assert-toast-in 180ms ease-out;
    pointer-events: none;
  `;
  toast.setAttribute('data-qa-toast', 'true');
  toast.innerHTML = `<span aria-hidden="true" style="flex: none; width: 6px; height: 6px; margin-top: 5px; border-radius: 50%; background: ${border};"></span><div style="min-width: 0;">${html}</div>`;
  // Placed with the new note in it, so its real size is what must fit.
  container.appendChild(toast);
  placeToasts(container);
  setTimeout(() => {
    toast.style.animation = 'qa-assert-toast-out 220ms ease-in forwards';
    setTimeout(() => toast.remove(), 240);
  }, duration);
  return toast;
}

// A page of the dashboard, opened from this page. In Chrome it is a new tab, which a person
// sees. When the Replayable desktop app is running it opens THERE (the service worker's
// openDashboardPath), and on this page nothing moved: "What can I check?" and "Open the
// dashboard" looked broken (usability review, 2026-12-06). So that case is said, and so is
// a page that could not be opened.
function openOnDashboard(message, what = 'It') {
  return chrome.runtime.sendMessage(message)
    .then((r) => {
      if (r && r.where === 'desktop') showInfoToast(`${what} opened in the Replayable desktop app, which is running on this computer.`, { duration: 6000 });
      else if (!r || r.error || r.ok === false) showInfoToast(`${what} could not be opened. Open the Replayable dashboard yourself, in a new tab.`, { duration: 6000 });
      return r;
    })
    .catch(() => { showInfoToast(`${what} could not be opened. Open the Replayable dashboard yourself, in a new tab.`, { duration: 6000 }); return null; });
}

function showInfoToast(message, { duration } = {}) {
  showToast(`<div>${escapeHtml(message)}</div>`, { border: T.neutral[500], ...(duration ? { duration } : {}) });
}

// `detail` overrides the element description (used for URL / typed-text assertions).
function showAssertionFeedback(element, action, detail = null) {
  ensureAssertFeedbackStyles();

  // 1. Flash a green ring over the element's bounding rect.
  if (element && element.getBoundingClientRect) {
    const rect = element.getBoundingClientRect();
    const flash = document.createElement('div');
    flash.setAttribute('data-qa-extension', 'true');
    flash.style.cssText = `
      position: fixed;
      left: ${rect.left - 4}px; top: ${rect.top - 4}px;
      width: ${rect.width + 8}px; height: ${rect.height + 8}px;
      border: 3px solid ${T.status.success.solid};
      border-radius: 6px;
      box-shadow: 0 0 0 4px ${alpha(T.status.success.solid, 0.25)}, 0 0 20px ${alpha(T.status.success.solid, 0.5)};
      pointer-events: none;
      z-index: 2147483645;
      animation: qa-assert-flash 800ms ease-out forwards;
    `;
    document.body.appendChild(flash);
    setTimeout(() => flash.remove(), 850);
  }

  // 2. A note that says what was added, as a sentence a person recognises. Of what a
  // caller passes along only where it is ("inside the frame …") is a second line: the
  // rest said the same thing in other words.
  showCheckAdded();
}
// A check that was added is shown, not said: the ring above on what was checked, and the
// step counter going up with a blink. The note in the corner ("Check added: …", then
// "2 checks added") repeated what the card had just shown (owner, 2026-12-18). A check
// that is not true on the page now was already marked so on its card, where "Add anyway"
// was pressed.
function addingWith(_notNow, add) { add(); }
function showCheckAdded() { flashStepCount(); }

function setAssertMode(enabled) {
  uiState.isAsserting = !!enabled;
  recorder?.setAssertMode(uiState.isAsserting, uiState.assertKind);
  applyAssertModeStyles();
  updateUI();
}

function setAssertKind(kind) {
  uiState.assertKind = kind;
  recorder?.setAssertKind(kind);
  applyAssertModeStyles();
  updateUI();
}

// ============================================================
// "Add check" flow — one check at a time, chosen from the toolbar menu.
// A check kind maps onto the underlying tool (assert mode, spacing measurer,
// inspector pick, network panel); the prompt bar under the toolbar says what to do.
// ============================================================

const CLICK_CHECK_KINDS = new Set(['thing', 'element-visible', 'element-not-visible', 'text-visible', 'text-not-visible', 'element-has', 'accessible', 'remember', 'list', 'looks-same']);

function onCheckEscape(e) {
  if (e.key !== 'Escape') return;
  // This Escape is the recorder's (it closes a card or ends a check) and is stopped here,
  // before the recorder's own listener hears it: say so, or the press right after it
  // would be recorded as "Press Escape" (usability review, 2026-12-06).
  try { recorder?.ownsKey?.took?.(); } catch { /* no recorder */ }
  // An open "Element has…" panel closes first; the next Escape ends the check.
  // The small cards: one Escape closes the card AND the check (the bar that came back
  // after the first Escape read as a check still going on: usability review, 2026-12-06).
  if (uiState.cardMode && (uiState.elementHas || uiState.list)) { e.stopPropagation(); finishCheck(); return; }
  if (uiState.elementHas) { e.stopPropagation(); closeElementHas(); updateUI(); return; }
  if (uiState.remember) { e.stopPropagation(); closeRemember(); updateUI(); return; }
  if (uiState.pageHealth || uiState.pageCard) { e.stopPropagation(); finishCheck(); return; }
  if (uiState.looks) { e.stopPropagation(); if (uiState.looks.pickingIgnore) { uiState.looks = { ...uiState.looks, pickingIgnore: false }; updateUI(); } else if (pageCardKeep) finishCheck(); else { closeLooks(); updateUI(); } return; }
  // Escape while the panel waits for the "next page" button only ends that wait.
  if (uiState.list) { e.stopPropagation(); if (uiState.list.pickingNext) uiState.list = { ...uiState.list, pickingNext: false }; else closeList(); updateUI(); return; }
  // Opened from the whole-page card's "options": Escape goes back to that card, as Cancel
  // does (it left a bar asking to click a part of the page, with no card to go back to).
  if (uiState.a11y) { e.stopPropagation(); if (pageCardKeep) finishCheck(); else { closeA11y(); updateUI(); } return; }
  if (uiState.activeCheck) { e.stopPropagation(); finishCheck(); }
}

function startCheck(kind) {
  clearNotice();   // a line of information never sits on top of the next instruction
  finishCheck({ keepPanels: true });
  pageCardKeep = null;
  if (kind === 'network') { toggleNetworkPanel(true); return; }
  if (uiState.isNetworkPanelOpen) toggleNetworkPanel(false);   // one thing of the recorder's on the page at a time
  if (kind === 'figma') {
    // No Figma file on this project: said in one line, with where to add it. The panel
    // that used to open had nothing a person could do in it.
    if (!uiState.figmaConnected && !figmaConfig) { showNotice('This project has no Figma file yet, so there is nothing to compare with. Add one on the dashboard (the project’s settings, “Figma”), then continue here: the design check is offered from your next recording.'); updateUI(); return; }
    if (!uiState.isInspecting) activateVisualTesting();
    return;
  }
  if (kind === 'spacing') { activateSpacingMeasurer(); }
  else if (CLICK_CHECK_KINDS.has(kind)) { setAssertKind(kind); setAssertMode(true); }
  else if (kind === 'page-health') { openPageHealth(); }
  else if (kind === 'page') { openPageCard(); }
  else if (kind !== 'url-contains' && kind !== 'figma-pick') return;
  uiState.cardMode = kind === 'thing';
  uiState.activeCheck = { kind, added: 0 };
  checkStartedOn = location.href;
  document.addEventListener('keydown', onCheckEscape, true);
  updateUI();
}
// Where the page was when the check was started, to notice that it moved on (a single-page
// site changes its page without loading one).
let checkStartedOn = '';
// The card or panel that is open is about something that is no longer there (the person
// went Back, the page moved on): it closes, with a line that says so. A card left open
// did nothing when "Add check" was pressed and said nothing (usability review, 2026-12-06).
function closeCheckLeftBehind(why = 'gone') {
  if (!uiState.activeCheck) return;
  pageCardKeep = null;
  finishCheck();
  showNotice(why === 'moved'
    ? 'The page changed, so the check you were adding was closed. Nothing was added. Open “Add check” again on this page.'
    : 'What you clicked is no longer on the page, so the check you were adding was closed. Nothing was added.', { lasts: NOTICE_LASTS_MS });
  updateUI();
}

function finishCheck({ keepPanels = false } = {}) {
  const prev = uiState.activeCheck;
  document.removeEventListener('keydown', onCheckEscape, true);
  if (uiState.isAsserting) setAssertMode(false);
  if (uiState.elementHas) closeElementHas();
  if (uiState.remember) closeRemember();
  if (uiState.list) closeList();
  if (uiState.pageHealth) closePageHealth();
  if (uiState.looks) closeLooks();
  if (uiState.a11y) closeA11y();
  if (uiState.pageCard) closePageCard();
  uiState.cardMode = false;
  uiState.cardAnchor = null;
  uiState.cardItem = null;
  uiState.cardAvoid = [];
  if (uiState.isMeasuring) deactivateSpacingMeasurer();
  if (prev?.kind === 'figma-pick') { if (inspector?.isPickMode) { inspector._pendingChildPick = null; inspector.exitPickMode(); } recorder?.setSuppressed(false); }
  uiState.activeCheck = null;
  // A full panel that was opened from "The whole page" (its "options") goes back to that
  // card, with what was ticked there still ticked: before, those ticks were lost.
  if (!keepPanels && pageCardKeep && prev && ['page-health', 'looks-same', 'accessible'].includes(prev.kind)) {
    const keep = pageCardKeep; pageCardKeep = null;
    // The panel added its check and nothing else is ticked on the card: done, back to
    // recording. Before, the card came back and "Add check" had to be found a second
    // time with nothing left to add (independent review, 2026-12-18).
    if (pageCardDone(keep)) { updateUI(); return; }
    startCheck('page');
    if (uiState.pageCard) { uiState.pageCard = { ...uiState.pageCard, keep: keep.state, added: keep.added || {} }; updateUI(); }
    return;
  }
  if (!keepPanels) updateUI();
}
// "options" on "The whole page" opened a full panel: { state (the card's ticks and words), added, before }.
let pageCardKeep = null;
// Whether that panel added its check and the card has no other line waiting to be added.
function pageCardDone(keep) {
  const line = { 'page-health': 'healthy', 'looks-same': 'looks', accessible: 'accessible' }[keep.kind];
  const added = keep.added || {}, before = keep.before || {}, st = keep.state || {};
  if (!line || !added[line] || before[line]) return false;
  const words = (v) => !!String(v || '').trim();
  return !((st.addressOn && words(st.what === 'title' ? st.title : st.address)) || (st.saysOn && words(st.text))
    || (st.healthy && !added.healthy) || (st.looks && !added.looks) || (st.accessible && !added.accessible));
}

function noteCheckAdded() {
  if (uiState.activeCheck) uiState.activeCheck = { ...uiState.activeCheck, added: (uiState.activeCheck.added || 0) + 1 };
}

// The inspector's pick mode is a check too: show the instruction while it is active.
function beginFigmaPick(nodeId, childId = null) {
  if (!inspector) return;
  finishCheck({ keepPanels: true });
  uiState.activeNodeId = nodeId;
  inspector._pendingChildPick = childId;
  inspector.enterPickMode();
  recorder?.setSuppressed(true);
  uiState.activeCheck = { kind: 'figma-pick', added: 0 };
  document.addEventListener('keydown', onCheckEscape, true);
  updateUI();
}

// Crosshair + hover outline while asserting. Green for "should be visible" kinds,
// red for "should be hidden/absent" kinds so the user sees which they are recording.
function applyAssertModeStyles() {
  const existing = document.getElementById(ASSERT_STYLE_ID);
  if (existing) existing.remove();
  if (!uiState.isAsserting) return;

  const negative = uiState.assertKind.endsWith('not-visible');
  const color = negative ? T.status.danger.solid : T.status.success.solid;
  const style = document.createElement('style');
  style.id = ASSERT_STYLE_ID;
  style.textContent = `
    body, body * { cursor: crosshair !important; }
    body *:hover:not(:has(*:hover)) { outline: 2px solid ${color} !important; outline-offset: 1px !important; }
    #qa-capture-overlay, #qa-capture-overlay * { cursor: default !important; outline: none !important; }
  `;
  document.head.appendChild(style);
}

// ============================================================
// "Element has…" — a click in assert mode picks an element; the panel lists it and what
// it sits inside (recorder/elementTree.js), the person chooses the part and ticks what
// should be true, and one `assert-element-has` step is saved. The page's elements stay
// here; the panel gets their words, the chosen part's facts and live results.
// ============================================================

let elementHasEls = [];       // the levels' elements, nearest first (index = level)
let elementHasHover = null;   // level under the pointer in the panel's list
let elementHasTimer = null;   // live refresh of the chosen part's facts and outline
let elementHasPicks = 0;

function elementHasFacts(i) {
  const el = elementHasEls[i];
  if (!el || !el.isConnected) return { options: [], facts: {}, top: [], subject: '' };
  // The full panel (kept for the automated checks of every rule) also lists how it looks and
  // names from the page's code; the card a person gets does not.
  const { options, facts, top, cannot } = factOptions(el, { remembered: rememberedLog.values, full: !uiState.cardMode });
  const control = /^(button|a)$/i.test(el.tagName) || el.getAttribute('role') === 'button' || (el.tagName === 'INPUT' && ['submit', 'button', 'reset', 'checkbox', 'radio'].includes(String(el.type)));
  const holds = control ? '' : valueText(el);
  // The heading repeats the row that was picked in "Not this part?" (it used to name the
  // part by its first words while the row said "All 6 of them together").
  const level = uiState.elementHas?.levels?.[i] || elementHasLevelWords[i];
  const subject = i > 0 && level?.title ? level.title.charAt(0).toLowerCase() + level.title.slice(1) : plainTitle(el);
  // A button or a link that shows a number (a basket with "2" on it): "Check just the number".
  elementHasNumberEl = null;
  if (control && uiState.cardMode) {
    const leaves = Array.from(el.querySelectorAll('*')).filter(n => !n.children.length && /^\d{1,5}$/.test(String(n.textContent || '').trim()));
    if (leaves.length === 1) elementHasNumberEl = leaves[0];
  }
  const taken = Object.keys(rememberedLog.values);
  let label = suggestLabel(el);
  // Nothing on the page names it: what it is and whose it is ("price of Sauce Labs Backpack").
  if (label === 'value') { let seen = ''; try { seen = valueLabel(el); } catch { seen = ''; } const words = String(seen || '').replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 40).trim(); if (words && !labelProblem(words, [])) label = words.charAt(0).toLowerCase() + words.slice(1); }
  const firstLabel = label;
  for (let n = 2; taken.includes(normalizeName(label)) && n < 50; n++) label = `${firstLabel} ${n}`;
  return { options, facts, top, cannot: cannot || '', subject, numberInside: elementHasNumberEl ? String(elementHasNumberEl.textContent || '').trim() : '', rememberName: uniqueName(suggestName(el), taken), rememberLabel: label, rememberValue: holds };
}
let elementHasNumberEl = null;     // the number shown on the button or link the card is about
let elementHasLevelWords = [];     // the rows of "Not this part?", for the heading

// A panel opens on the side away from what was clicked: under the panel, the person could
// not see it or click the value beside it (second review, 2026-11-28).
function panelSideFor(el) {
  try { const r = el.getBoundingClientRect(); return r.right > window.innerWidth - 410 && r.left > 410 ? 'left' : 'right'; } catch { return 'right'; }
}

// ── "Something on the page": ONE way to check ───────────────────────────────
// A click opens a small card for that thing (what it says, that it can be clicked, that it
// is shown). A click on a SECOND value turns the two into a selection of values (sorted,
// how many, a sum). The person never chooses between "element" and "values" first: what
// they click decides. The cards reuse the state of the two full panels.
const rectOf = (el) => { try { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; } catch { return null; } };
// The values like the clicked one (the other prices of the list, the cells of its column):
// what a person is likely to click next, so the card keeps off them.
function likeRects(el) {
  let els = [];
  try { const c = listCandidates(el)[0]; if (c) els = c.itemEls.map(i => (c.part ? i.querySelector(c.part.selector) : i)); } catch { els = []; }
  const vh = window.innerHeight;
  return els.filter(e => e && e !== el && e.isConnected).map(textRectOf).filter(r => r && r.bottom > 0 && r.top < vh && r.right > r.left).slice(0, 60);
}
// The row or product the clicked thing sits in, and the rest of it (its price, its
// button, its picture): the card opens beside the whole item where the window allows and
// keeps off those parts, which are what its last line asks the person to click next.
function itemRects(el) {
  let item = null;
  try { item = itemAround(el); } catch { item = null; }
  if (!item) return { item: null, parts: [] };
  const vw = window.innerWidth, vh = window.innerHeight;
  const parts = [];
  let all = [];
  try { all = item.querySelectorAll('*'); } catch { all = []; }
  for (const n of all) {
    if (parts.length >= 40) break;
    if (n === el || n.contains(el) || el.contains(n)) continue;
    let pressed = false;
    try { pressed = n.matches('a, button, input, select, textarea, img, [role="button"], [role="link"]'); } catch { pressed = false; }
    if (!pressed && !(n.children.length === 0 && String(n.textContent || '').trim())) continue;
    const r = textRectOf(n);
    if (r && r.right > r.left && r.bottom > r.top && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw) parts.push(r);
  }
  return { item: rectOf(item), parts };
}
// Is this click on a value that is already taken (the same element, or a part around or
// inside it that reads the same)? Its place in `list`, or -1.
function sameValueAt(list, el) {
  const read = (e) => String(e?.innerText ?? e?.textContent ?? '').replace(/\s+/g, ' ').trim();
  return list.findIndex(p => p === el || (p && el && (p.contains(el) || el.contains(p)) && read(p) === read(el)));
}
function openThing(clicked) {
  const svg = clicked && clicked.closest ? clicked.closest('svg') : null;
  let el = svg || clicked;
  if (!el || el.nodeType !== 1) return;
  // One star of a rating is the rating: "3 of 5 stars" is what a person means by it.
  const stars = starRating(el);
  if (stars && stars.root && stars.root !== el) el = stars.root;
  uiState.cardControls = pageControlRects();
  if (uiState.list) {
    // Several values already: this click adds one, takes one out, or chooses the value to compare with.
    const waiting = uiState.list.pickingOther || uiState.list.pickingNext || uiState.list.pickingOut;
    openList(el);
    if (!waiting && uiState.list) { const around = itemRects(el); uiState.cardAnchor = textRectOf(el); uiState.cardItem = around.item; uiState.cardAvoid = [...likeRects(el), ...around.parts, ...listPicked.filter(e => e !== el).map(textRectOf).filter(Boolean)]; }
    // Back to one value: it is one thing again, with what fits one thing.
    if (!waiting && uiState.list && listPicked.length === 1 && !listOther) { const only = listPicked[0]; closeList(); openElementHas(only); }
    updateUI();
    return;
  }
  if (uiState.elementHas) {
    const first = elementHasEls[0];
    if (!first || !first.isConnected) return;
    // The same value again: nothing changes, and the card says what a second click is for.
    if (sameValueAt([first], el) >= 0) { showInfoToast('That is the value this card is about. Click another value to check them together, or tick a line and press “Add check”.', { duration: 5000 }); return; }
    closeElementHas();
    openList(first);
    openList(el);
    // Said in the card: one click turned "one thing" into "several values" without a word
    // (usability review, 2026-12-06).
    if (uiState.list) uiState.list = { ...uiState.list, joined: true };
    const around = itemRects(el);
    uiState.cardAnchor = textRectOf(el);
    uiState.cardItem = around.item;
    uiState.cardAvoid = [...likeRects(el), ...around.parts, textRectOf(first)].filter(Boolean);
    updateUI();
    return;
  }
  openElementHas(el);
}
// "Check just the number" on a button or a link that shows one.
function openThingNumber() {
  const el = elementHasNumberEl;
  if (!el || !el.isConnected) return;
  closeElementHas();
  openElementHas(el);
}
// Things of the page a person presses, where they are on the screen now: a card keeps
// off them when it can (it sat on "Checkout", the next thing to press).
function pageControlRects() {
  const out = [];
  const vw = window.innerWidth, vh = window.innerHeight;
  let all = [];
  try { all = document.querySelectorAll('a, button, input, select, textarea, summary, [role="button"], [role="link"], [role="tab"], [onclick]'); } catch { all = []; }
  for (const el of all) {
    if (out.length >= 200) break;
    if (el.closest('#qa-capture-overlay, [data-qa-extension]')) continue;
    const r = rectOf(el);
    if (!r || r.right <= r.left || r.bottom <= r.top || r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw) continue;
    if ((r.right - r.left) > vw * 0.8 && (r.bottom - r.top) > vh * 0.5) continue;   // a link around the whole page is not a button
    out.push(r);
  }
  return out;
}
// Where the WORDS of a value are: a heading's box runs the whole width of its row while
// its words take a fifth of it, and a card kept off the box had nowhere near to go.
function textRectOf(el) {
  const box = rectOf(el);
  if (!box) return null;
  try {
    if (el.children.length === 0 && String(el.textContent || '').trim()) {
      const range = document.createRange();
      range.selectNodeContents(el);
      const r = range.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.width < (box.right - box.left) - 24) return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    }
  } catch { /* the box */ }
  return box;
}

// "Remember it for later" on the card: the value of the chosen part under a name, for the steps after it.
// `said`: the name as the person typed it ("cart count"). It is kept as typed for every
// place a person reads it (`label` on the step); the engines get the form they need
// (CART_COUNT), made from it.
function rememberFromCard(said) {
  const eh = uiState.elementHas;
  if (!eh) return;
  const el = elementHasEls[eh.selected];
  if (!el || !el.isConnected) { showInfoToast('That part is no longer on the page. Click it again to choose it.'); return; }
  const label = String(said || '').replace(/\s+/g, ' ').trim();
  const problem = labelProblem(label, Object.keys(rememberedLog.values));
  if (problem) { showInfoToast(problem); return; }
  const name = normalizeName(label);
  const valueNow = valueText(el);
  recorder?.flushPending();
  const action = buildRememberAction(el, { name, label, sample: String(valueNow ?? '').slice(0, 80), from: valueFrom(el), pattern: null, target: eh.levels[eh.selected].target });
  recordStep(action, { element: el });
  noteRemembered(name, valueNow);
  showAssertionFeedback(el, action);
  noteCheckAdded();
  closeElementHas();
  finishCheck();
}

// ── "The whole page": what is true of the page, not of one thing on it ──────
let pageCardTimer = null;
async function scanPageCard() {
  if (!uiState.pageCard) return;
  let read = { images: [] };
  try { read = await readPageHealth({ images: true, links: false, times: false }); } catch { /* the page is going away */ }
  const pc = uiState.pageCard;
  if (!pc) return;
  const health = { ready: true, errors: pageErrors().length, images: (read.images || []).length, late: pageErrorsHeardLate };
  // The page moved on under the card (a single-page site): its lines were about the other page.
  if (checkStartedOn && location.href !== checkStartedOn) { closeCheckLeftBehind('moved'); return; }
  if (JSON.stringify(health) !== JSON.stringify(pc.health)) { uiState.pageCard = { ...pc, health }; updateUI(); }
}
function openPageCard() {
  let path = location.pathname + (location.search || '');
  if (path === '/') path = location.host;
  uiState.pageCard = { path, href: location.href, title: document.title || '', health: { ready: false, errors: 0, images: 0, late: false } };
  clearInterval(pageCardTimer);
  pageCardTimer = setInterval(scanPageCard, 1500);
  scanPageCard();
}
function closePageCard() {
  clearInterval(pageCardTimer); pageCardTimer = null;
  uiState.pageCard = null;
}
// One step for each line that was ticked, in the order of the card.
function addPageCardChecks({ address = null, says = null, healthy = false, looks = false, accessible = false }) {
  if (!uiState.pageCard) return;
  recorder?.flushPending();
  const made = [];
  if (address && String(address.value || '').trim()) made.push(buildPageAssertionAction({ what: address.what === 'title' ? 'title' : 'address', op: address.what === 'title' ? 'equals' : 'contains', value: String(address.value).trim() }));
  if (says && String(says.text || '').trim()) made.push(buildTextAssertionAction(null, String(says.text).trim(), says.negate ? 'assert-text-not-visible' : 'assert-text-visible'));
  if (healthy) made.push(buildPageHealthAction({ rules: [{ kind: 'errors' }, { kind: 'images' }] }));
  if (looks) made.push(buildLooksSameAction(null, { target: null, ignore: [], strictness: 'normal' }));
  if (accessible) made.push(buildAccessibilityAction(null, { standard: DEFAULT_STANDARD, failOn: DEFAULT_FAIL_ON, target: null, known: [] }));
  const actions = made.filter(Boolean);
  if (!actions.length) { showInfoToast('Tick what should be true of the page.'); return; }
  for (const action of actions) recordManualAssertion(action);
  finishCheck();
}

function openElementHas(clicked) {
  const levels = elementLevels(clicked);
  if (!levels.length) return;
  const around = uiState.cardMode ? itemRects(levels[0].el) : { item: null, parts: [] };
  uiState.cardAnchor = rectOf(levels[0].el);
  uiState.cardItem = around.item;
  uiState.cardAvoid = uiState.cardMode ? [...likeRects(levels[0].el), ...around.parts] : [];
  uiState.panelSide = panelSideFor(levels[0].el);
  elementHasEls = levels.map(l => l.el);
  elementHasHover = null;
  const words = levels.map(({ title, target, clicked: isClicked, meaningful }) => ({ title, target, clicked: isClicked, meaningful }));
  elementHasLevelWords = words;
  uiState.cardControls = pageControlRects();
  uiState.cardAnchor = textRectOf(levels[0].el);
  uiState.elementHas = { pickId: ++elementHasPicks, levels: words, showAll: false, shown: shownLevels(words, false), selected: 0, ...elementHasFacts(0) };
  clearInterval(elementHasTimer);
  elementHasTimer = setInterval(refreshElementHas, 800);
  window.addEventListener('scroll', drawElementHasOutline, true);
  window.addEventListener('resize', drawElementHasOutline);
  drawElementHasOutline();
  updateUI();
}

// The chosen part's facts again (a class that arrives a moment later turns its row green);
// the list of facts offered stays as it was when the part was chosen.
function refreshElementHas() {
  const eh = uiState.elementHas;
  if (!eh) return;
  const el = elementHasEls[eh.selected];
  drawElementHasOutline();
  if (!el || !el.isConnected) { if (uiState.cardMode) closeCheckLeftBehind('gone'); return; }
  const facts = readElementFacts(el, factOptionsOf(eh.options.map(o => o.rule)));
  if (JSON.stringify(facts) !== JSON.stringify(eh.facts)) { uiState.elementHas = { ...eh, facts }; updateUI(); }
}

// "Not this part?" → "All 6 of them together" turned the card into the several-values
// card with no way back but Cancel (second review, 2026-12-07): what was clicked first is
// kept, and "Back to the parts" opens its card again with the list of parts open.
let listBackTo = null;
function backToParts() {
  const el = listBackTo;
  listBackTo = null;
  if (!el || !el.isConnected || !uiState.list) return;
  closeList();
  openElementHas(el);
  if (uiState.elementHas) uiState.elementHas = { ...uiState.elementHas, partsOpen: true };
  updateUI();
}
function selectElementHasLevel(i) {
  if (!uiState.elementHas || !elementHasEls[i]) return;
  // "All 6 of them together" is a list: it gets the rules of a list (how many, each one
  // contains…), not the one line "It contains <the first words>" of an area.
  const row = uiState.elementHas.levels[i];
  if (uiState.cardMode && i > 0 && /^All \d+ (?:of them together$|items \()/.test(row?.title || '') && elementHasEls[i - 1]?.isConnected) {
    const one = elementHasEls[i - 1];
    const clickedFirst = elementHasEls[0];
    closeElementHas();
    openList(one);
    listBackTo = clickedFirst && clickedFirst.isConnected ? clickedFirst : null;
    if (uiState.list) {
      const at = listCands.findIndex(c => !c.each && c.itemEls && c.itemEls.includes(one) && !c.part);
      if (at >= 0) selectList(at);
      uiState.list = { ...uiState.list, fromRow: row.title };
      uiState.cardAnchor = rectOf(one);
      updateUI();
    }
    return;
  }
  uiState.elementHas = { ...uiState.elementHas, selected: i, ...elementHasFacts(i) };
  elementHasHover = null;   // the outline follows the choice: none is left behind on the row before
  drawElementHasOutline();
  updateUI();
}

function hoverElementHasLevel(i) {
  elementHasHover = i;
  drawElementHasOutline();
}

function showAllElementHasLevels() {
  const eh = uiState.elementHas;
  if (!eh) return;
  uiState.elementHas = { ...eh, showAll: true, shown: shownLevels(eh.levels, true) };
  updateUI();
}

function addElementHasCheck(rules) {
  const eh = uiState.elementHas;
  if (!eh || !Array.isArray(rules) || !rules.length) return;
  const el = elementHasEls[eh.selected];
  if (!el || !el.isConnected) { showInfoToast('That part is no longer on the page. Click it again to choose it.'); return; }
  recorder?.flushPending(); // text typed before this check comes first
  const action = buildElementHasAction(el, { target: eh.levels[eh.selected].target, rules });
  recordStep(action, { element: el });
  showAssertionFeedback(el, action);
  noteCheckAdded();
  closeElementHas();
  finishCheck();   // back to recording: what the person does next on the page is a step again

}

function closeElementHas() {
  clearInterval(elementHasTimer);
  elementHasTimer = null;
  window.removeEventListener('scroll', drawElementHasOutline, true);
  window.removeEventListener('resize', drawElementHasOutline);
  uiState.elementHas = null;
  elementHasEls = [];
  elementHasHover = null;
  drawElementHasOutline();
}

// Two boxes over the page: the chosen part (solid) and the one under the pointer in the
// list (dashed). Borders, not outlines: assert mode turns outlines off inside the overlay.
function elementHasBox(id, color, dashed) {
  let box = document.getElementById(id);
  if (!box) {
    box = document.createElement('div');
    box.id = id;
    box.setAttribute('data-qa-extension', 'true');
    box.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483645;border-radius:4px;box-sizing:border-box;display:none;';
    // On the body, not in the overlay root (React owns that element's children).
    document.body.appendChild(box);
  }
  box.style.border = `2px ${dashed ? 'dashed' : 'solid'} ${color}`;
  // Outline only: the tint washed over most of the window when the chosen part was a big
  // area of the page (review, 2026-12-15).
  box.style.background = 'transparent';
  return box;
}
function placeElementHasBox(box, el) {
  if (!el || !el.isConnected) { box.style.display = 'none'; return; }
  const r = el.getBoundingClientRect();
  if (!r.width && !r.height) { box.style.display = 'none'; return; }
  Object.assign(box.style, { display: 'block', left: `${r.left - 3}px`, top: `${r.top - 3}px`, width: `${r.width + 6}px`, height: `${r.height + 6}px` });
}
function drawElementHasOutline() {
  // The "Remember a value…" panel chooses a part the same way and shares the outline.
  const eh = uiState.elementHas || uiState.remember;
  if (!eh) { document.getElementById('qa-element-has-chosen')?.remove(); document.getElementById('qa-element-has-hover')?.remove(); return; }
  placeElementHasBox(elementHasBox('qa-element-has-chosen', T.brand[500], false), elementHasEls[eh.selected]);
  const hover = elementHasBox('qa-element-has-hover', T.neutral[300], true);
  if (elementHasHover != null && elementHasHover !== eh.selected) placeElementHasBox(hover, elementHasEls[elementHasHover]);
  else hover.style.display = 'none';
}

// ============================================================
// "Looks the same as last time" — a click in check mode (or "The whole page" in the bar)
// opens the panel: which part a run keeps a picture of, the parts left out of it because
// they change every time (the next click on the page chooses one; it is not passed to the
// page and is not a step), and how strict the comparison is. One `assert-looks-same` step.
// ============================================================
let looksPicks = 0;
let looksEls = [];           // the clicked element and its parents, nearest first
let looksIgnoreEls = [];     // the parts left out, in the panel's order
let looksHover = null;
function openLooks(clicked) {
  const levels = clicked ? elementLevels(clicked) : [];
  looksEls = levels.map(l => l.el);
  looksIgnoreEls = [];
  looksHover = null;
  const words = levels.map(({ title, target, clicked: isClicked, meaningful }) => ({ title, target, clicked: isClicked, meaningful }));
  uiState.looks = { pickId: ++looksPicks, scope: clicked ? 'part' : 'page', levels: words, showAll: false, shown: shownLevels(words, false), selected: 0, strictness: uiState.looks?.strictness || 'normal', ignore: [], pickingIgnore: false };
  window.addEventListener('scroll', drawLooksOutline, true);
  window.addEventListener('resize', drawLooksOutline);
  drawLooksOutline();
  updateUI();
  queueLooksPreview();
}
// A click on the page while the check is active: the part to keep a picture of, or, while
// "Leave a part out…" waits, a part that changes every time.
function pickedForLooks(el) {
  const l = uiState.looks;
  if (!l || !l.pickingIgnore) { openLooks(el); return; }
  const svg = el && el.closest ? el.closest('svg') : null;
  const part = svg || el;
  const selector = generateSelectors(part)[0];
  if (!selector) { showInfoToast('That part cannot be found again by a run. Click the box around it.'); return; }
  if (l.ignore.some(p => p.selector === selector)) { uiState.looks = { ...l, pickingIgnore: false }; updateUI(); return; }
  looksIgnoreEls.push(part);
  const level = elementLevels(part)[0];
  uiState.looks = { ...l, pickingIgnore: false, ignore: [...l.ignore, { selector, label: level ? level.title : 'A part' }] };
  drawLooksOutline();
  updateUI();
  queueLooksPreview();
}
// What a run will compare, shown now: a picture of the tab as it is, cut to the chosen part
// (or the window), with the parts left out painted over. The recorder's own panel and
// outlines are hidden for the one moment the picture is taken. It is only a look: a run
// takes its own picture, in its own browser.
// The picture holds whatever the tab shows, also what the page's own script may not read
// (a frame from another site). So it never becomes part of the page: it is drawn on a
// canvas inside a CLOSED shadow root on the panel's placeholder, which the page's script
// cannot look into, and it never leaves this (isolated) script as an address or a file.
let looksPreviewTimer = null, looksPreviewToken = 0;
const looksPreviewRoots = new WeakMap();   // placeholder element → its closed shadow root
function showLooksPreview(canvas) {
  const host = document.getElementById('qa-looks-preview');
  if (!host) return false;
  let root = looksPreviewRoots.get(host);
  if (!root) { try { root = host.attachShadow({ mode: 'closed' }); } catch { return false; } looksPreviewRoots.set(host, root); }
  root.replaceChildren();
  if (canvas) { canvas.style.cssText = 'display:block;max-width:100%;height:auto;border-radius:6px;'; root.appendChild(canvas); }
  return true;
}
const LOOKS_PREVIEW_WIDTH = 332;
function queueLooksPreview() {
  clearTimeout(looksPreviewTimer);
  looksPreviewTimer = setTimeout(() => { takeLooksPreview().catch(() => {}); }, 650);   // the browser gives two pictures a second
}
async function takeLooksPreview() {
  const l = uiState.looks;
  if (!l) return;
  const token = ++looksPreviewToken;
  const hidden = [document.getElementById('qa-capture-overlay'), ...document.querySelectorAll('.qa-looks-outline')].filter(Boolean);
  const before = hidden.map(n => n.style.visibility);
  hidden.forEach(n => { n.style.visibility = 'hidden'; });
  let shot = null;
  try {
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    shot = await chrome.runtime.sendMessage({ type: 'CAPTURE_VISIBLE' });
  } catch { shot = null; }
  finally { hidden.forEach((n, i) => { n.style.visibility = before[i]; }); }
  if (token !== looksPreviewToken || !uiState.looks || !shot || !shot.dataUrl) return;
  const el = uiState.looks.scope === 'part' ? looksEls[uiState.looks.selected] : null;
  const view = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  const box = el && el.isConnected ? el.getBoundingClientRect() : view;
  const cut = { left: Math.max(0, box.left), top: Math.max(0, box.top), right: Math.min(view.right, box.right), bottom: Math.min(view.bottom, box.bottom) };
  if (cut.right - cut.left < 2 || cut.bottom - cut.top < 2) { showLooksPreview(null); uiState.looks = { ...uiState.looks, preview: false, previewNote: 'That part is not in the window now. Scroll to it to see it here; a run finds it by itself.' }; updateUI(); return; }
  const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = shot.dataUrl; });
  const ratio = img.width / window.innerWidth;
  const w = cut.right - cut.left, h = cut.bottom - cut.top;
  const scale = Math.min(1, LOOKS_PREVIEW_WIDTH / w);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale)); canvas.height = Math.max(1, Math.round(h * scale));
  const g = canvas.getContext('2d');
  g.drawImage(img, cut.left * ratio, cut.top * ratio, w * ratio, h * ratio, 0, 0, canvas.width, canvas.height);
  // The parts left out, painted as a run paints them.
  g.fillStyle = '#FF00FF';
  for (const part of looksIgnoreEls) {
    if (!part.isConnected) continue;
    const r = part.getBoundingClientRect();
    g.fillRect((r.left - cut.left) * scale, (r.top - cut.top) * scale, r.width * scale, r.height * scale);
  }
  const clipped = el && (box.left < 0 || box.top < 0 || box.right > view.right || box.bottom > view.bottom);
  if (token !== looksPreviewToken || !uiState.looks) return;
  uiState.looks = { ...uiState.looks, preview: true, previewNote: clipped ? 'Only what is in the window now is shown here. A run takes all of the part.' : '' };
  updateUI();
  showLooksPreview(canvas);
}

function drawLooksOutline() {
  document.querySelectorAll('.qa-looks-outline').forEach(n => n.remove());
  const l = uiState.looks;
  if (!l) return;
  const box = (el, style) => {
    if (!el || !el.isConnected) return;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return;
    const n = document.createElement('div');
    n.className = 'qa-looks-outline';
    n.setAttribute('data-qa-extension', 'true');
    Object.assign(n.style, { position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, pointerEvents: 'none', zIndex: '2147483645', boxSizing: 'border-box', ...style });
    document.body.appendChild(n);
  };
  if (l.scope === 'part') box(looksEls[l.selected], { border: `2px solid ${T.brand[500]}`, borderRadius: '3px' });
  if (looksHover != null && looksEls[looksHover] && !(l.scope === 'part' && looksHover === l.selected)) box(looksEls[looksHover], { border: `2px dashed ${T.brand[400]}`, borderRadius: '3px' });
  // What is left out is painted over, as it will be in the picture.
  for (const el of looksIgnoreEls) box(el, { background: alpha(T.brand[500], 0.45), border: `1px solid ${T.brand[500]}` });
}
function addLooksCheck() {
  const l = uiState.looks;
  if (!l) return;
  const el = l.scope === 'part' ? looksEls[l.selected] : null;
  if (l.scope === 'part' && (!el || !el.isConnected)) { showInfoToast('That part is no longer on the page. Click it again, or keep a screenshot of the whole page.'); return; }
  recorder?.flushPending(); // text typed before this check comes first
  const action = buildLooksSameAction(el, { target: el ? l.levels[l.selected].target : null, ignore: l.ignore.map(p => p.selector), strictness: l.strictness });
  recordStep(action, { element: el });
  showAssertionFeedback(el, action);
  noteCheckAdded();
  closeLooks();
  if (pageCardKeep) pageCardKeep.added = { ...pageCardKeep.added, looks: true };
  finishCheck();   // back to recording: what the person does next on the page is a step again

}
function closeLooks() {
  window.removeEventListener('scroll', drawLooksOutline, true);
  window.removeEventListener('resize', drawLooksOutline);
  uiState.looks = null;
  clearTimeout(looksPreviewTimer); looksPreviewToken++;
  looksEls = []; looksIgnoreEls = []; looksHover = null;
  document.querySelectorAll('.qa-looks-outline').forEach(n => n.remove());
}

// ============================================================
// The errors this page's scripts have logged since it loaded (recorder/pageErrorCapture.js
// hears them in the page; frames hand theirs over through the service worker). Kept while
// recording and during a run in this browser, for "Page is healthy" checks. A new page is
// a new content script, so the list starts empty with every page.
// ============================================================
const PAGE_ERRORS_MAX = 200;
const pageErrorLog = [];
// Listening began after this page had started loading (recording started on a page that
// was already open): what its scripts logged before that was not heard.
let pageErrorsHeardLate = false;
function notePageError(error) {
  if (error && error.kind === 'hearing') { if (IS_TOP_FRAME) pageErrorsHeardLate = error.late === true; return; }
  if (!error || typeof error.text !== 'string' || !error.text.trim()) return;
  pageErrorLog.push({ kind: error.kind === 'console' ? 'console' : 'exception', text: error.text.slice(0, 2000) });
  if (pageErrorLog.length > PAGE_ERRORS_MAX) pageErrorLog.splice(0, pageErrorLog.length - PAGE_ERRORS_MAX);
  if (uiState.pageHealth) schedulePageHealthScan(50);
}
const pageErrors = () => pageErrorLog.map(e => ({ ...e }));

// ============================================================
// "Page is healthy…" — no click on the page: the menu entry opens the panel, which shows
// what the page has wrong NOW (errors since it loaded, images that did not load, how long
// it took) and saves one `assert-page-health` step with the rules the person ticks. Links
// are asked for only when the person presses the button: that sends a request per link.
// ============================================================
let pageHealthPicks = 0;
let pageHealthTimer = null;
let pageHealthScanTimer = null;
async function scanPageHealth() {
  if (!uiState.pageHealth) return;
  let read = { images: [], times: { loadMs: null, shownMs: null } };
  try { read = await readPageHealth({ images: true, links: false, times: true }); } catch { /* the page is going away */ }
  const ph = uiState.pageHealth;
  if (!ph) return;
  const scan = { ...ph.scan, errors: pageErrors(), heardLate: pageErrorsHeardLate, images: read.images, times: read.times };
  if (JSON.stringify(scan) !== JSON.stringify(ph.scan)) { uiState.pageHealth = { ...ph, scan }; updateUI(); }
}
function schedulePageHealthScan(ms) { clearTimeout(pageHealthScanTimer); pageHealthScanTimer = setTimeout(scanPageHealth, ms); }
function openPageHealth() {
  uiState.pageHealth = { pickId: ++pageHealthPicks, scan: { errors: pageErrors(), heardLate: pageErrorsHeardLate, images: [], times: { loadMs: null, shownMs: null }, links: null, linksBusy: false } };
  clearInterval(pageHealthTimer);
  pageHealthTimer = setInterval(scanPageHealth, 1500);
  scanPageHealth();
}
async function checkPageHealthLinks() {
  const ph = uiState.pageHealth;
  if (!ph || ph.scan.linksBusy) return;
  uiState.pageHealth = { ...ph, scan: { ...ph.scan, linksBusy: true } };
  updateUI();
  let links = { links: [], linksChecked: 0, linksLeftOut: 0 };
  try { const read = await readPageHealth({ images: false, links: true, maxLinks: 40, times: false }); links = { links: read.links, linksChecked: read.linksChecked, linksLeftOut: read.linksLeftOut }; } catch { /* the page went away */ }
  if (!uiState.pageHealth) return;
  uiState.pageHealth = { ...uiState.pageHealth, scan: { ...uiState.pageHealth.scan, links, linksBusy: false } };
  updateUI();
}
function addPageHealthCheck(rules) {
  if (!uiState.pageHealth || !Array.isArray(rules) || !rules.length) return;
  const action = buildPageHealthAction({ rules });
  if (!action) return;
  recordManualAssertion(action);
  if (pageCardKeep) pageCardKeep.added = { ...pageCardKeep.added, healthy: true };
  finishCheck();
}
function closePageHealth() {
  clearInterval(pageHealthTimer); pageHealthTimer = null;
  clearTimeout(pageHealthScanTimer); pageHealthScanTimer = null;
  uiState.pageHealth = null;
}

// ============================================================
// "Values…" (it was "List or table…") — the person SELECTS values by clicking them, and
// the recorder shows exactly what it took. One click finds the lists that value stands for
// (recorder/listTree.js: a table's column, the cards of a grid). More clicks add values:
// together they are examples ("all 24 like the 2 you clicked", listFromExamples) or the
// selection itself ("only the 3 you clicked", each found by its own selectors at a run).
// A click on a value already taken takes it out. What should be true of them can be
// ticked here, or left for the platform: the selection is saved either way as one
// `assert-list` step. "Compare with another value" makes the next click choose a value
// outside the selection (a "24 results" line against how many cards there are): that is
// an `assert-compare` step. The page's elements stay here; the panel gets words and texts.
// ============================================================

let listCands = [];      // the candidates, with their elements (index = the panel's line)
let listHover = null;    // the line under the pointer
let listTimer = null;    // live refresh of the chosen list's texts and outlines
let listPicks = 0;
let listOpens = 0;      // one per card opened (uiState.list.openId)
let listNext = null;     // the button for the next page: { el, label }
let listPicked = [];     // the elements the person clicked, in the order they were clicked
let listLabels = new Map();   // element → the name the person gave it (only "only these" uses names)
let listOther = null;    // a value outside the selection, to compare with: { el, label }
let listChosen = false;  // the person chose a line of the panel themselves (it then stays chosen)
let listWanted = null;   // 'like' | 'each': the kind of selection that is on, kept across clicks
const LIST_BOXES = 30;   // items outlined at most
const LIST_PICK_MAX = 30;

const listText = (el) => String(el?.innerText ?? el?.textContent ?? '').replace(/\s+/g, ' ').trim();
function listState(i) {
  const c = listCands[i];
  const dateOrder = pageDateOrder(document);
  if (!c || !c.container || !c.container.isConnected) return { facts: { texts: [], count: 0, by: 'text', order: null }, table: null, clickedText: '', dateOrder };
  const facts = listFacts(c, dateOrder);
  if (c.each) return { facts, table: null, clickedText: facts.texts[0] || '', dateOrder };
  let table = null;
  if (c.table) {
    // Every column's texts, row by row, so "the row where Order is …" shows true or not now.
    facts.columns = {};
    for (const col of c.columns) facts.columns[col.index] = readListItems(c.container, { items: c.items, part: c.part, wheres: [col.selector] }).items.map(it => it.where[0]);
    const key = keyColumn(c);
    table = { column: { index: c.column.index, label: c.column.label }, columns: c.columns.map(({ index, label }) => ({ index, label })), keyIndex: key ? key.index : null, keyText: key ? rowKeyText(c, key) : '', cellText: rowKeyText(c, c.column) };
  }
  const clickedPart = c.part && c.clickedItem.isConnected ? c.clickedItem.querySelector(c.part.selector) : c.clickedItem;
  return { facts, table, clickedText: listText(clickedPart).slice(0, 200), dateOrder };
}
// The lines of the panel for what has been clicked so far, the likeliest first.
function listCandidatesNow() {
  const picked = listPicked.filter(e => e && e.isConnected);
  const labels = picked.map(e => (listLabels.has(e) ? listLabels.get(e) : undefined));
  const only = eachCandidate(picked, labels);
  if (picked.length === 1) return [...listCandidates(picked[0]), only];
  const like = listFromExamples(picked);
  // "All like them" first when it takes in more than was clicked AND the others are the
  // same kind of thing; when the guess is doubtful (`doubt`), what was clicked is the
  // selection. The order of the two lines is decided at the second click and stays.
  if (!like) return [only];
  if (picked.length <= 2 || listOrder == null) listOrder = like.count > picked.length && !like.doubt ? 'like' : 'only';
  return listOrder === 'like' ? [like, only] : [only, like];
}
let listOrder = null;   // which line is first for this selection: 'like' | 'only'
// Does this list go on over more pages ("1000 results - showing 1 to 20", a "next" link,
// rel="next", a block of page numbers: recorder/pageSigns.js)? Then the check is about this
// page only, and the card says so in a line of its own.
function pageHasMorePages() {
  try { return !!morePagesSign(document, String(document.body?.innerText || '')); } catch { return false; }
}
function showList({ keep = false } = {}) {
  const before = uiState.list;
  listCands = listCandidatesNow();
  listHover = null;
  // The line the person had chosen stays chosen while it is still offered (by its kind).
  let selected = 0;
  // The choice that is on stays on while more values are clicked, whoever made it: the
  // recorder's first guess turned from "all like them" into "only these" at the sixth
  // click, and the rules offered changed with it (usability review, 2026-12-06).
  // `listWanted` is the kind that is on ('like' | 'each'): the recorder's guess at the second
  // click, or the line the person chose. A click that leaves only one kind possible (a
  // name among prices) does not change what is wanted when that click is taken back.
  if (keep && before && listCands.length && (listChosen || before.pickedCount >= 2)) {
    const was = before.candidates[before.selected];
    if (!listWanted && was && (was.each || was.byExample)) listWanted = was.each ? 'each' : 'like';
    const at = listWanted ? listCands.findIndex(c => (listWanted === 'each' ? !!c.each : !!c.byExample)) : -1;
    if (at >= 0) selected = at;
  }
  const c = listCands[selected];
  uiState.list = {
    pickId: ++listPicks, candidates: listCands.map(candidateWords), selected,
    // One card from the second click until it is added or closed: what the person ticked in
    // it stays ticked while they click more values or change which ones it takes (it used
    // to start afresh on each of those, and rules ticked before were lost without a word).
    openId: keep && before && before.openId ? before.openId : ++listOpens,
    next: keep && before ? before.next : null, pickingNext: false, pickingOther: false, pickingOut: false,
    picked: pickedWords(c), pickedCount: listPicked.length, other: otherWords(), ...listState(selected),
    kinds: listPicked.filter(e => e && e.isConnected).map(valueKindOf), paged: pageHasMorePages(),
    joined: !!(keep && before && before.joined) && listPicked.length === 2, fromRow: null,
  };
  drawListOutline();
  updateUI();
}
// A line of the panel: its title, what kind it is, and the first values it would take (so a
// person sees at once when a guess took in something that does not belong).
const candidateWords = (x) => {
  let sample = [];
  try { sample = listFacts(x, pageDateOrder(document)).texts.slice(0, 4); } catch { sample = []; }
  return { title: x.title, each: !!x.each, byExample: !!x.byExample, table: !!x.table, doubt: x.doubt || null, count: x.count, sample };
};
const pickedWords = (c) => (c && c.each ? c.els.map((el, i) => ({ label: c.labels[i] || '' })) : []);
const otherWords = () => (listOther && listOther.el.isConnected ? { label: listOther.label, text: valueText(listOther.el) } : null);
function openList(clicked) {
  const ls = uiState.list;
  // The panel is waiting for the button that shows the next page: this click chooses it.
  if (ls && ls.pickingNext) { chooseListNext(clicked); return; }
  // …or for a value outside the selection, to compare with.
  if (ls && ls.pickingOther) { chooseListOther(clicked); return; }
  // …or for one of the values taken, to leave it out.
  if (ls && ls.pickingOut) { leaveOutOfList(clicked); return; }
  const svg = clicked && clicked.closest ? clicked.closest('svg') : null;
  const el = svg || clicked;
  if (!el || el.nodeType !== 1) return;
  if (!ls) {
    listPicked = [el]; listLabels = new Map(); listOther = null; listNext = null; listChosen = false; listOrder = null; listWanted = null;
    uiState.panelSide = panelSideFor(el);
    clearInterval(listTimer);
    listTimer = setInterval(refreshList, 800);
    window.addEventListener('scroll', drawListOutline, true);
    window.addEventListener('resize', drawListOutline);
    showList();
    return;
  }
  // The panel is open: this click adds a value, or takes out one that was clicked before.
  // A value clicked again is taken out, also when the click landed on the part around or
  // inside it this time: it is never added twice.
  const at = sameValueAt(listPicked, el);
  if (at >= 0) {
    if (listPicked.length === 1) { showInfoToast('That is the only value selected. Click another one to add it, or close the panel.'); return; }
    listPicked.splice(at, 1);
  } else {
    if (listPicked.length >= LIST_PICK_MAX) { showInfoToast(`A selection holds at most ${LIST_PICK_MAX} values clicked one by one. Choose "All like them" for a longer list.`); return; }
    listPicked.push(el);
  }
  showList({ keep: true });
}
function leaveOutOfList(clicked) {
  const ls = uiState.list;
  const c = listCands[ls.selected];
  const next = withoutItem(c, clicked);
  if (!next) {
    uiState.list = { ...ls, pickingOut: false };
    showInfoToast(c && c.each ? 'Click that value again to take it out.' : 'Nothing tells that one apart from the others, so a run could not leave it out either. Choose "Only the ones you clicked", or tick a rule that allows for it.');
    updateUI();
    return;
  }
  listCands[ls.selected] = next;
  uiState.list = { ...ls, pickId: ++listPicks, pickingOut: false, candidates: listCands.map(candidateWords), ...listState(ls.selected) };
  drawListOutline();
  updateUI();
}
function chooseListOther(clicked) {
  const svg = clicked && clicked.closest ? clicked.closest('svg') : null;
  const el = svg || clicked;
  if (sameValueAt(listPicked, el) >= 0) { showInfoToast('That value is part of the selection. Click a value outside it.'); return; }
  // Several values are compared by how many they are or what they add up to: with words
  // ("Products") that says nothing ("Title is their sum" was offered and was never true).
  const shown = valueText(el);
  if (listPicked.length > 1 && parseNumber(String(shown ?? '')) == null) {
    // The card keeps waiting for the other value: the next click can be the number.
    showInfoToast(`“${String(shown ?? '').slice(0, 30)}” is not a number, so these values cannot be compared with it. Click a number: a total, a count.`, { duration: 6000 });
    updateUI();
    return;
  }
  // Named by what it says when the page gives it no label of its own.
  listOther = { el, label: valueLabel(el) || `“${String(shown ?? '').slice(0, 30)}”` };
  uiState.list = { ...uiState.list, other: otherWords(), pickingOther: false };
  drawListOutline();
  updateUI();
}
function setListLabel(i, text) {
  const c = uiState.list ? listCands[uiState.list.selected] : null;
  if (!c || !c.each || !c.els[i]) return;
  listLabels.set(c.els[i], String(text || '').slice(0, 60));
  c.labels[i] = listLabels.get(c.els[i]);
  uiState.list = { ...uiState.list, picked: pickedWords(c) };
  updateUI();
}
// The chosen list's texts again (a list sorted by a click a moment ago turns its row green).
function refreshList() {
  const ls = uiState.list;
  if (!ls) return;
  // Everything that was clicked is gone (the person went Back): the card closes and says so.
  if (uiState.cardMode && listPicked.length && !listPicked.some(e => e && e.isConnected)) { closeCheckLeftBehind('gone'); return; }
  drawListOutline();
  const next = listState(ls.selected);
  const other = otherWords();
  if (JSON.stringify(next.facts) !== JSON.stringify(ls.facts) || JSON.stringify(other) !== JSON.stringify(ls.other)) { uiState.list = { ...ls, facts: next.facts, other }; updateUI(); }
}
function selectList(i) {
  if (!uiState.list || !listCands[i]) return;
  listChosen = true;   // the person's own choice of line: kept while more values are clicked
  listWanted = listCands[i].each ? 'each' : listCands[i].byExample ? 'like' : null;
  uiState.list = { ...uiState.list, selected: i, picked: pickedWords(listCands[i]), ...listState(i) };
  listHover = null;
  drawListOutline();
  updateUI();
}
function chooseListNext(clicked) {
  const el = (clicked.closest && clicked.closest('button, a, [role="button"], [role="link"], input[type="button"], input[type="submit"]')) || clicked;
  const label = (listText(el) || el.getAttribute?.('aria-label') || el.getAttribute?.('title') || el.value || 'Next').slice(0, 40);
  listNext = { el, label };
  uiState.list = { ...uiState.list, next: { label }, pickingNext: false };
  updateUI();
}
// `compare`: { against: 'other' | 'remembered', name?, part: 'count' | 'sum' | 'this', op, plus? }
// (the panel's "Compare with another value"); `labels`: the names given to values clicked one by one.
function addListCheck({ rules = [], pages = null, compare = null }) {
  const ls = uiState.list;
  if (!ls || !Array.isArray(rules)) return;
  const c = listCands[ls.selected];
  if (!c || !c.container || !c.container.isConnected || (c.each && c.els.some(e => !e.isConnected))) { showInfoToast('Those values are no longer on the page. Click them again.'); return; }
  recorder?.flushPending(); // text typed before this check comes first
  const sample = ls.facts.texts;
  let saved = 0, shownFor = null;
  // The selection, with what should be true of it (nothing yet is fine: the platform adds it).
  if (rules.length || !compare) {
    let action;
    if (c.each) {
      action = buildValuesAction(c.els, { target: c.target, labels: c.labels, froms: c.els.map(valueFrom), rules, sample });
    } else {
      // A row rule names its column by number in the panel; the step holds the column's selector.
      const built = rules.map(r => {
        if (r.kind !== 'row') return r;
        const col = (c.columns || []).find(k => k.index === r.where.index);
        return { ...r, where: { selector: col ? col.selector : '', label: col ? col.label : '', op: r.where.op || 'equals', value: r.where.value } };
      }).filter(r => r.kind !== 'row' || r.where.selector);
      action = buildListAction(c.container, { target: c.target, items: c.items, part: c.part, rules: built, sample, pages: pages && listNext && listNext.el.isConnected ? { nextEl: listNext.el, max: pages.max } : null });
    }
    // A list that goes on over more pages, checked on this one only: the step says "on this page".
    if (action && !(pages && listNext) && pageHasMorePages()) { try { const spec = JSON.parse(action.value); if (spec && !spec.pages) { spec.morePages = true; action.value = JSON.stringify(spec); } } catch { /* as it is */ } }
    if (action) { recordStep(action, { element: c.container }); shownFor = action; saved++; }
  }
  // The selection against a value outside it, or against one remembered earlier.
  if (compare) {
    const action = compareActionFor(c, compare, ls);
    if (!action) { showInfoToast('Choose the value to compare with first.'); return; }
    recordStep(action, { element: compare.against === 'other' ? listOther.el : c.container });
    shownFor = shownFor || action;
    saved++;
  }
  if (!saved) return;
  showAssertionFeedback(c.container, shownFor, c.target);
  noteCheckAdded();
  closeList();
  if (!rules.length && !compare) showInfoToast('Selection saved. Say what should be true of it on the test\'s page.');
  finishCheck();   // back to recording: what the person does next on the page is a step again

}
// The selection as one side of a comparison: how many there are, their sum, or the one value itself.
function compareActionFor(c, compare, ls) {
  const side = [];
  const label = c.each ? null : c.target;
  if (compare.part === 'this' && c.each && c.els.length === 1) side.push({ kind: 'element', el: c.els[0], label: c.labels[0] || 'This value', from: valueFrom(c.els[0]) });
  else if (c.each) {
    if (compare.part === 'count') side.push({ kind: 'value', label: `how many values there are (${c.els.length})`, value: String(c.els.length) });
    else c.els.forEach((el, i) => side.push({ kind: 'element', el, label: c.labels[i] || `the ${i + 1}${['st', 'nd', 'rd'][i] || 'th'} value`, from: valueFrom(el) }));
  } else side.push({ kind: 'list', agg: compare.part === 'count' ? 'count' : 'sum', container: c.container, items: c.items, part: c.part, label });
  const texts = [...ls.facts.texts];
  const as = compare.part === 'count' ? 'number' : null;
  if (compare.against === 'other') {
    if (!listOther || !listOther.el.isConnected) return null;
    const otherText = valueText(listOther.el);
    const kind = as || (compare.part === 'this' ? detectCompareKind([otherText, texts[0]], ls.dateOrder) : 'number');
    return buildCompareAction({ left: { kind: 'element', el: listOther.el, label: listOther.label || 'The other value', from: valueFrom(listOther.el) }, op: compare.op, as: kind, dateOrder: ls.dateOrder, right: side });
  }
  // Against a value remembered earlier in this recording, with a number added when one is given.
  const name = String(compare.name || '');
  if (!name || side.length !== 1) return null;
  const was = name.toLowerCase().replace(/_+/g, ' ');
  const right = [{ kind: 'value', label: `what ${was} was`, value: `{{${name}}}` }];
  const plus = Number(compare.plus);
  if (Number.isFinite(plus) && plus !== 0) right.push({ kind: 'value', label: String(Math.abs(plus)), value: String(Math.abs(plus)), sign: plus < 0 ? '-' : '+' });
  const kind = as || (right.length > 1 ? 'number' : detectCompareKind([texts[0], rememberedLog.values[name]], ls.dateOrder));
  return buildCompareAction({ left: side[0], op: compare.op, as: kind, dateOrder: ls.dateOrder, right });
}
function closeList() {
  clearInterval(listTimer);
  listTimer = null;
  window.removeEventListener('scroll', drawListOutline, true);
  window.removeEventListener('resize', drawListOutline);
  uiState.list = null;
  listCands = [];
  listHover = null;
  listNext = null;
  listPicked = [];
  listLabels = new Map();
  listOther = null;
  drawListOutline();
}
// Every item of the chosen list is outlined (the part read, when there is one), so the
// person sees what "the items" are; the line under the pointer in dashes; the button for
// the next page in the accent colour.
function drawListOutline() {
  let layer = document.getElementById('qa-list-outline');
  const ls = uiState.list;
  if (!ls) { layer?.remove(); return; }
  if (!layer) {
    layer = document.createElement('div');
    layer.id = 'qa-list-outline';
    layer.setAttribute('data-qa-extension', 'true');
    layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483645;';
    document.body.appendChild(layer);   // on the body, not in the overlay root (React owns that)
  }
  const boxes = [];
  const outline = (c, color, dashed) => {
    if (!c || !c.container || !c.container.isConnected) return;
    let els = [];
    if (c.each) els = c.els.filter(e => e.isConnected);
    else { try { els = Array.from(c.container.querySelectorAll(c.items.selector)); } catch { els = []; } }
    for (const item of els) {
      if (boxes.length >= LIST_BOXES * 2) break;
      const el = !c.each && c.part ? item.querySelector(c.part.selector) : item;
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      boxes.push(`<div style="position:fixed;left:${r.left - 2}px;top:${r.top - 2}px;width:${r.width + 4}px;height:${r.height + 4}px;border:2px ${dashed ? 'dashed' : 'solid'} ${color};border-radius:4px;box-sizing:border-box;${dashed ? '' : `background:${alpha(color, 0.08)};`}"></div>`);
    }
  };
  outline(listCands[ls.selected], T.brand[500], false);
  if (listHover != null && listHover !== ls.selected) outline(listCands[listHover], T.neutral[300], true);
  // What was clicked, marked inside whatever is outlined; and the value to compare with.
  for (const el of listPicked) {
    if (!el.isConnected || boxes.length >= LIST_BOXES * 3) continue;
    const r = el.getBoundingClientRect();
    if (r.width || r.height) boxes.push(`<div style="position:fixed;left:${r.right - 5}px;top:${r.top - 5}px;width:10px;height:10px;border-radius:50%;background:${T.brand[500]};border:2px solid ${T.neutral[0]};box-sizing:border-box;"></div>`);
  }
  if (listOther && listOther.el.isConnected) {
    const r = listOther.el.getBoundingClientRect();
    boxes.push(`<div style="position:fixed;left:${r.left - 3}px;top:${r.top - 3}px;width:${r.width + 6}px;height:${r.height + 6}px;border:2px dashed ${T.status.success.solid};border-radius:6px;box-sizing:border-box;"></div>`);
  }
  if (listNext && listNext.el.isConnected) {
    const r = listNext.el.getBoundingClientRect();
    boxes.push(`<div style="position:fixed;left:${r.left - 3}px;top:${r.top - 3}px;width:${r.width + 6}px;height:${r.height + 6}px;border:2px solid ${T.status.success.solid};border-radius:6px;box-sizing:border-box;"></div>`);
  }
  // Positions and token colours only: nothing of the page's text goes into this markup.
  layer.innerHTML = boxes.join('');
}

// ============================================================
// "Remember a value…" — a click in check mode picks an element; the panel lists it and what
// it sits inside (the same part list as "Element has…"), the person chooses the part, what
// of it to keep and a name, and one `remember` step is saved. The value as it is now goes
// to the recording's remembered values, so text typed later that holds it is recorded as
// {{NAME}} (applyRemembered).
// ============================================================

let rememberPicks = 0;
function rememberState(i) {
  const el = elementHasEls[i];
  if (!el || !el.isConnected) return { facts: {}, parts: [], suggested: {} };
  const facts = readElementFacts(el, {});
  const parts = facts.valueKind === 'field' || facts.valueKind === 'option' ? [] : partChoices(facts.text);
  // A name for each choice, worked out here: the panel has no element to look at.
  const taken = Object.keys(rememberedLog.values);
  const suggested = { all: uniqueName(suggestName(el), taken) };
  parts.forEach((p) => { suggested[p.part] = uniqueName(suggestName(el, { part: p.part }), taken); });
  return { facts, parts, suggested };
}
function openRemember(clicked) {
  const levels = elementLevels(clicked);
  if (!levels.length) return;
  elementHasEls = levels.map(l => l.el);
  elementHasHover = null;
  const words = levels.map(({ title, target, clicked: isClicked, meaningful }) => ({ title, target, clicked: isClicked, meaningful }));
  uiState.remember = { pickId: ++rememberPicks, levels: words, showAll: false, shown: shownLevels(words, false), selected: 0, ...rememberState(0) };
  window.addEventListener('scroll', drawElementHasOutline, true);
  window.addEventListener('resize', drawElementHasOutline);
  drawElementHasOutline();
  updateUI();
}
function selectRememberLevel(i) {
  if (!uiState.remember || !elementHasEls[i]) return;
  uiState.remember = { ...uiState.remember, selected: i, ...rememberState(i) };
  drawElementHasOutline();
  updateUI();
}
function showAllRememberLevels() {
  const rm = uiState.remember;
  if (!rm) return;
  uiState.remember = { ...rm, showAll: true, shown: shownLevels(rm.levels, true) };
  updateUI();
}
function addRemember({ name, from, pattern, valueNow }) {
  const rm = uiState.remember;
  if (!rm || !name) return;
  const el = elementHasEls[rm.selected];
  if (!el || !el.isConnected) { showInfoToast('That part is no longer on the page. Click it again to choose it.'); return; }
  recorder?.flushPending(); // text typed before this step comes first
  const action = buildRememberAction(el, { name, from, pattern, target: rm.levels[rm.selected].target });
  recordStep(action, { element: el });
  noteRemembered(name, valueNow);
  showAssertionFeedback(el, action, `${name} = “${String(valueNow ?? '').slice(0, 60)}”`);
  noteCheckAdded();
  closeRemember();
  finishCheck();   // back to recording: what the person does next on the page is a step again

}
function closeRemember() {
  window.removeEventListener('scroll', drawElementHasOutline, true);
  window.removeEventListener('resize', drawElementHasOutline);
  uiState.remember = null;
  elementHasEls = [];
  elementHasHover = null;
  drawElementHasOutline();
}

// ============================================================
// "Page is accessible" — the prompt's "Check the whole page" or a click on a part opens the
// panel; axe-core (injected on first use, replay/axeLoader.js) scans the chosen scope live
// and the panel judges it with replay/a11yCheck.js. "Add check" saves one
// `assert-accessible` step: no locators for the whole page, the part's chain otherwise.
// ============================================================

let a11yEls = [];          // levels of the clicked part, nearest first
let a11yHover = null;      // level under the pointer in the part list
let a11yPicks = 0;
let a11yScanToken = 0;     // a newer scan makes an older one's result stale

function openA11y(clicked) {
  const levels = clicked ? elementLevels(clicked) : [];
  a11yEls = levels.map(l => l.el);
  a11yHover = null;
  const words = levels.map(({ title, target, clicked: isClicked, meaningful }) => ({ title, target, clicked: isClicked, meaningful }));
  const prev = uiState.a11y;
  uiState.a11y = {
    pickId: ++a11yPicks, scope: clicked ? 'part' : 'page', levels: words, showAll: false, shown: shownLevels(words, false), selected: 0,
    standard: prev?.standard || DEFAULT_STANDARD, failOn: prev?.failOn || DEFAULT_FAIL_ON, scan: { status: 'scanning' },
  };
  window.addEventListener('scroll', drawA11yOutline, true);
  window.addEventListener('resize', drawA11yOutline);
  drawA11yOutline();
  updateUI();
  runA11yScan();
}

async function runA11yScan() {
  const a = uiState.a11y;
  if (!a) return;
  const token = ++a11yScanToken;
  uiState.a11y = { ...a, scan: { status: 'scanning' } };
  updateUI();
  try {
    // As the step it adds will scan: inside the frames too (a11yCheck.js `frames`), so that what is
    // shown here, and accepted as known, is what a run finds.
    const axe = await ensureAxe(4000, { frames: true });
    const el = a.scope === 'part' ? a11yEls[a.selected] : null;
    if (a.scope === 'part' && (!el || !el.isConnected)) throw new Error('That part is no longer on the page. Click it again, or check the whole page.');
    const raw = await axe.run(axeContext(el), axeOptions({ standard: a.standard, frames: true }));
    if (token !== a11yScanToken || !uiState.a11y) return;
    uiState.a11y = { ...uiState.a11y, scan: { status: 'done', summary: summarizeAxe(raw) } };
  } catch (err) {
    if (token !== a11yScanToken || !uiState.a11y) return;
    uiState.a11y = { ...uiState.a11y, scan: { status: 'error', error: String(err?.message || err) } };
  }
  updateUI();
}

function selectA11yLevel(i) {
  if (!uiState.a11y || !a11yEls[i]) return;
  uiState.a11y = { ...uiState.a11y, scope: 'part', selected: i };
  drawA11yOutline();
  runA11yScan();
}
function a11yWholePage() {
  if (!uiState.a11y) return;
  uiState.a11y = { ...uiState.a11y, scope: 'page' };
  drawA11yOutline();
  runA11yScan();
}
function setA11yStandard(standard) {
  if (!uiState.a11y) return;
  uiState.a11y = { ...uiState.a11y, standard };
  runA11yScan();
}
function setA11yFailOn(failOn) {
  if (!uiState.a11y) return;
  uiState.a11y = { ...uiState.a11y, failOn };
  updateUI();
}
function showAllA11yLevels() {
  const a = uiState.a11y;
  if (!a) return;
  uiState.a11y = { ...a, showAll: true, shown: shownLevels(a.levels, true) };
  updateUI();
}
function hoverA11yLevel(i) { a11yHover = i == null ? null : { level: i }; drawA11yOutline(); }
// A problem's place, as axe names it (a selector; inside frames or shadow roots a chain we
// do not follow here).
function hoverA11yPlace(where) {
  let el = null;
  if (where && !where.includes(' >> ')) { try { el = document.querySelector(where); } catch { el = null; } }
  a11yHover = el ? { el } : null;
  drawA11yOutline();
}

function addA11yCheck({ standard, failOn, known }) {
  const a = uiState.a11y;
  if (!a) return;
  const el = a.scope === 'part' ? a11yEls[a.selected] : null;
  if (a.scope === 'part' && (!el || !el.isConnected)) { showInfoToast('That part is no longer on the page. Click it again, or check the whole page.'); return; }
  recorder?.flushPending(); // text typed before this check comes first
  const action = buildAccessibilityAction(el, { standard, failOn, target: el ? a.levels[a.selected].target : null, known });
  recordStep(action, { element: el });
  showAssertionFeedback(el, action);
  noteCheckAdded();
  closeA11y();
  if (pageCardKeep) pageCardKeep.added = { ...pageCardKeep.added, accessible: true };
  finishCheck();   // back to recording: what the person does next on the page is a step again

}

function closeA11y() {
  a11yScanToken++;
  window.removeEventListener('scroll', drawA11yOutline, true);
  window.removeEventListener('resize', drawA11yOutline);
  uiState.a11y = null;
  a11yEls = [];
  a11yHover = null;
  drawA11yOutline();
}

function drawA11yOutline() {
  const a = uiState.a11y;
  if (!a) { document.getElementById('qa-a11y-chosen')?.remove(); document.getElementById('qa-a11y-hover')?.remove(); return; }
  const chosen = elementHasBox('qa-a11y-chosen', T.brand[500], false);
  if (a.scope === 'part') placeElementHasBox(chosen, a11yEls[a.selected]); else chosen.style.display = 'none';
  const hover = elementHasBox('qa-a11y-hover', T.status.warning.solid, true);
  const target = a11yHover?.el || (a11yHover?.level != null && !(a.scope === 'part' && a11yHover.level === a.selected) ? a11yEls[a11yHover.level] : null);
  if (target) placeElementHasBox(hover, target); else hover.style.display = 'none';
}

// ============================================================
// Network capture — accumulate XHR/fetch events, expose to panel
// ============================================================

// When the page itself sent a message, from its own timing list: the latest start of that
// address that is not after the end the worker saw. Null when the page does not know.
function startOfMessage(raw) {
  try {
    const end = Number(raw.timeStamp) || Date.now();
    let best = null;
    for (const e of performance.getEntriesByName(String(raw.url), 'resource')) {
      const at = performance.timeOrigin + e.startTime;
      if (at <= end + 50 && (best == null || at > best)) best = at;
    }
    return best;
  } catch { return null; }
}
function handleNetworkEvent(rawEvent) {
  // The worker listens from the moment recording begins. Of a message the page sent
  // before that, while it opened, it sees only the end (15 seconds later when nothing
  // answered), and the message was listed under the step of that moment: a check on it
  // then waited, in every run, for something a run sends while step 1 opens the page
  // (usability review, 2026-12-06). The page knows when it sent it.
  const known = IS_TOP_FRAME && rawEvent && !rawEvent.startedAt ? startOfMessage(rawEvent) : null;
  const event = NetworkCapture.addFromRaw(known ? { ...rawEvent, startedAt: known } : rawEvent, actionCount, window.location.href);
  if (!event) return;
  // The worker's own copy (what the next page loads) is filed under the same step.
  if (known && event.anchorCapturedAt != null) chrome.runtime.sendMessage({ type: 'NETWORK_REANCHOR', events: [{ id: event.id, anchorStep: event.anchorStep, anchorCapturedAt: event.anchorCapturedAt }] }).catch(() => {});
  uiState.networkEvents = NetworkCapture.getEvents();
  uiState.networkUntrackedCount = NetworkCapture.untrackedCount();
  updateUI();
}

// `event` is the captured request the check is about, or null for a "must not be called"
// rule typed as a pattern. `config` comes from the panel: { notCalled?, urlPattern?, method?,
// checks?, occurrence?, timeoutMs?, graceMs?, expectedCalls?, coveredIds? }.
function trackNetworkRequest(event, config) {
  // A message to another site is found by that site too ("*://stats.example.net/collect*").
  const pattern = (config.urlPattern && String(config.urlPattern).trim()) || (event ? urlToDefaultPattern(event.url, { withHost: !!(config.background || backgroundOf(event, window.location.href))?.other }) : null);
  if (!pattern) return;
  recorder?.flushPending();

  if (config.notCalled) {
    // "Must not be made at this point": the point is now, when the user adds the check,
    // not when the request was first seen (it was seen, which is what makes it selectable).
    const action = buildNetworkNotCalledAction({
      urlPattern: pattern,
      method: event?.method ?? config.method ?? null,
      anchorStep: Math.max(1, actionCount || 1),
      pageUrl: window.location.href,
      capturedAt: Date.now(),
      graceMs: config.graceMs,
    });
    actionCount++;
    uiState.actionCount = actionCount;
    noteStepForNetwork(action);
    noteUndoable(action, SyncService.queueAction(action));
    noteKept(action);
    reportCount();
    showAssertionFeedback(null, action);
    for (const id of config.coveredIds || (event ? [event.id] : [])) NetworkCapture.markTracked(id);
    uiState.networkEvents = NetworkCapture.getEvents();
    uiState.networkUntrackedCount = NetworkCapture.untrackedCount();
    updateUI();
    return;
  }
  if (!event) return;

  const hasAssertion = config.assertMade || config.assertStatus || config.assertRequestBody || config.assertResponseBody || config.checks?.length || config.expectedCalls;
  if (!hasAssertion) return;

  // Build checks array: prefer explicit checks from UI; fall back to converting old flat booleans.
  let checks;
  if (config.checks?.length) {
    checks = config.checks;
  } else {
    checks = [];
    if (config.assertStatus) checks.push({ field: 'status', op: 'equals', value: String(event.status) });
    if (config.assertRequestBody && config.requestBodyValue) checks.push({ field: 'requestBody', op: 'contains', value: config.requestBodyValue });
    if (config.assertResponseBody && config.responseBodyValue) checks.push({ field: 'responseBody', op: 'contains', value: config.responseBodyValue });
  }

  const networkBackground = config.background || backgroundOf(event, window.location.href);
  const action = buildNetworkAssertionAction({
    urlPattern: pattern,
    method: event.method,
    direction: event.kind === 'websocket' ? event.direction : null,
    anchorStep: event.anchorStep,
    pageUrl: event.pageUrl,
    capturedAt: checkCapturedAt(event),
    checks,
    occurrence: config.occurrence ?? null,
    timeoutMs: config.timeoutMs,
    expectedCalls: config.expectedCalls,
    // Background traffic (another site, visitor counting, error reporting): kept on the
    // step, so a run that does not see it can say why instead of blaming the page.
    background: networkBackground,
  });
  actionCount++;
  uiState.actionCount = actionCount;
  noteStepForNetwork(action);
  noteUndoable(action, SyncService.queueAction(action));
  noteKept(action);
  reportCount();
  showAssertionFeedback(null, action);
  if (networkBackground) showInfoToast('This check is on background traffic. It may not happen on another computer or in the cloud, where the check would then fail.', { duration: 8000 });

  for (const id of config.coveredIds || [event.id]) NetworkCapture.markTracked(id);
  uiState.networkEvents = NetworkCapture.getEvents();
  uiState.networkUntrackedCount = NetworkCapture.untrackedCount();
  updateUI();
}

// Escape closes the panel (it only had its own Close, and stayed through other checks: review, 2026-12-15).
function onNetworkEscape(e) {
  if (e.key !== 'Escape' || !uiState.isNetworkPanelOpen) return;
  const t = e.target;
  if (t && t.closest && t.closest('input, textarea, select') && t.closest('#qa-capture-overlay')) return;   // Escape in one of its fields is the field's
  try { recorder?.ownsKey?.took?.(); } catch { /* no recorder */ }
  e.stopPropagation();
  toggleNetworkPanel(false);
}
function toggleNetworkPanel(open) {
  uiState.isNetworkPanelOpen = !!open;
  document.removeEventListener('keydown', onNetworkEscape, true);
  if (open) document.addEventListener('keydown', onNetworkEscape, true);
  if (open) {
    // Refresh from source of truth when opening
    uiState.networkEvents = NetworkCapture.getEvents();
    uiState.networkUntrackedCount = NetworkCapture.untrackedCount();
  }
  updateUI();
}

async function clearNetworkLog(mode = 'all') {
  const trackedIds = mode === 'tracked' ? [...NetworkCapture._trackedIds] : [];
  try {
    const { events } = await chrome.runtime.sendMessage({ type: 'CLEAR_NETWORK_EVENTS', mode, trackedIds });
    NetworkCapture.clear();
    if (events?.length) NetworkCapture.loadFromBuffer(events);
  } catch {
    NetworkCapture.clear();
  }
  uiState.networkEvents = NetworkCapture.getEvents();
  uiState.networkUntrackedCount = NetworkCapture.untrackedCount();
  uiState.networkCapReached = false;
  updateUI();
}

// ============================================================
// Navigation
// ============================================================

// PAGE_NAVIGATED: the load has completed. Its step was normally recorded when this
// content script started (restoreIfRecording); recordPageLoad only adds one here when it
// was not (a page brought back from the back/forward cache keeps its old content script).
async function handleNavigation({ navigation = null, lastInteractionAt = null } = {}) {
  await restoreSettled;
  if (recorder) recordPageLoad(navigation, { lastInteractionAt });
  try {
    const { events } = await chrome.runtime.sendMessage({ type: 'GET_NETWORK_EVENTS' });
    debug('handleNavigation: GET_NETWORK_EVENTS returned', events?.length, 'events');
    if (events?.length) {
      NetworkCapture.loadFromBuffer(events);
      uiState.networkEvents = NetworkCapture.getEvents();
      uiState.networkUntrackedCount = NetworkCapture.untrackedCount();
      updateUI();
    }
  } catch (e) { debug('handleNavigation error:', e); }
}

// ============================================================
// Overlay handlers (called by React components)
// ============================================================

const overlayHandlers = {
  // Toolbar handlers
  onPause: () => {
    recorder?.pause();
    uiState.isPaused = true;
    updateUI();
    chrome.runtime.sendMessage({ type: 'PAUSE_RECORDING' }).catch(() => {});
  },
  // "Copy last step" on the toolbar: the newest step, in the clipboard format.
  onCopyLastStep: () => { copyLastStep().catch(() => {}); },
  // "View steps" on the toolbar: the dashboard's session page in a new tab.
  onOpenSession: () => {
    openOnDashboard({ type: 'OPEN_SESSION_IN_DASHBOARD' }, 'The steps so far');
  },
  onResume: () => {
    recorder?.resume();
    uiState.isPaused = false;
    uiState.saveState = null; uiState.saveFailure = null;
    updateUI();
    chrome.runtime.sendMessage({ type: 'RESUME_RECORDING' }).catch(() => {});
  },
  onToolbarMoved: (pos) => {
    uiState.toolbarPosition = pos || null;
    (pos ? StorageService.set('toolbarPosition', pos) : StorageService.remove('toolbarPosition')).catch?.(() => {});
    updateUI();
  },
  onSetInspectorTab: (tab) => {
    uiState.activeInspectorTab = tab;
    updateUI();
  },

  // The panel's "New checks compare" chips. The scores shown follow the choice at once;
  // checks already saved keep what they were saved with (change those on the dashboard).
  onSetCompareGroups: (groups) => {
    const chosen = normalizeGroups(groups);
    if (!chosen) return;   // a check compares at least one group
    uiState.compareGroups = chosen;
    try { chrome.storage.local.set({ designCompareGroups: chosen }).catch(() => {}); } catch { /* extension reloaded */ }
    updateUI();
    compareAllMappedNodes();
  },

  // × on a row of the Checks tab. A design check also unmaps its node in the Figma tab.
  onDeleteSavedCheck: (checkKey) => {
    const entry = uiState.savedChecks.find(c => c.checkKey === checkKey);
    if (!entry) return;
    if (entry.kind === 'visual' && entry.data?.figmaNodeId) unmapNode(entry.data.figmaNodeId);
    else deleteSavedCheck(checkKey);
  },

  onExportReport: () => {
    const results = uiState.comparisonResults || {};
    const matches = uiState.childMatches || [];
    const nodes = uiState.figmaNodes || [];
    if (Object.keys(results).length === 0) return;

    const rows = Object.entries(results).map(([nodeId, comp]) => {
      const node = nodes.find(n => n.id === nodeId) || matches.find(m => m.figmaId === nodeId);
      const name = node?.name || node?.figmaName || nodeId;
      const type = node?.type || node?.figmaType || '';
      const score = comp.matchScore ?? 0;
      const scoreColor = score >= 90 ? T.status.success.solid : score >= 70 ? T.status.warning.solid : T.status.danger.solid;

      let propsHtml = '';
      if (comp.results && comp.results.length > 0) {
        propsHtml = comp.results.map(r =>
          `<tr style="border-bottom:1px solid ${T.neutral[200]};${r.match ? '' : `background:${T.status.danger.bg}`}">
            <td style="padding:4px 8px;font-size:11px;font-weight:600">${escapeHtml(r.property)}</td>
            <td style="padding:4px 8px;font-size:11px;font-family:monospace">${escapeHtml(r.figmaFormatted || r.figma || '-')}</td>
            <td style="padding:4px 8px;font-size:11px;font-family:monospace">${escapeHtml(r.webFormatted || r.web || '-')}</td>
            <td style="padding:4px 8px;font-size:11px;text-align:center;color:${r.match ? T.status.success.solid : T.status.danger.solid};font-weight:700">${r.match ? '✓' : '✗'}</td>
          </tr>`
        ).join('');
      }

      return `
        <div style="border:1px solid ${T.neutral[200]};border-radius:8px;margin-bottom:16px;overflow:hidden;page-break-inside:avoid">
          <div style="background:${T.neutral[50]};padding:10px 16px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid ${T.neutral[200]}">
            <div>
              <div style="font-size:13px;font-weight:700;color:${T.neutral[900]}">${escapeHtml(name)}</div>
              <div style="font-size:10px;color:${T.neutral[500]}">${escapeHtml(type)} · ${escapeHtml(nodeId)}</div>
            </div>
            <div style="font-size:18px;font-weight:800;color:${scoreColor}">${score}%</div>
          </div>
          ${propsHtml ? `<table style="width:100%;border-collapse:collapse">
            <thead><tr style="border-bottom:2px solid ${T.neutral[200]}">
              <th style="padding:6px 8px;font-size:10px;text-align:left;color:${T.neutral[500]}">Property</th>
              <th style="padding:6px 8px;font-size:10px;text-align:left;color:${T.brand[600]}">Figma</th>
              <th style="padding:6px 8px;font-size:10px;text-align:left;color:${T.brand[600]}">Actual</th>
              <th style="padding:6px 8px;font-size:10px;text-align:center;color:${T.neutral[500]}">Match</th>
            </tr></thead>
            <tbody>${propsHtml}</tbody>
          </table>` : '<div style="padding:16px;text-align:center;color:${T.neutral[500]};font-size:12px">No property data</div>'}
        </div>`;
    }).join('');

    // The report is built in the new window with DOM calls, not written into it as one text
    // (document.write): nothing here writes markup into another document as a string of a
    // whole page, which is also what a store reviewer looks for (see scripts/axeForStore.cjs).
    const css = `body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;padding:32px;color:${T.neutral[900]}}
      @media print{body{padding:16px}}`;
    const body = `
      <h1 style="font-size:20px;margin-bottom:4px">Design check report</h1>
      <p style="font-size:12px;color:${T.neutral[500]};margin-bottom:24px">${escapeHtml(window.location.href)} — ${escapeHtml(new Date().toLocaleString())}</p>
      <p style="font-size:13px;margin-bottom:16px"><strong>${Object.keys(results).length}</strong> designs compared</p>
      ${rows}`;

    const win = window.open('', '_blank');
    if (win) {
      win.document.title = 'Design check report';
      const style = win.document.createElement('style');
      style.textContent = css;
      win.document.head.appendChild(style);
      win.document.body.innerHTML = body;
      setTimeout(() => win.print(), 500);
    }
  },

  // Stop and "Retry save" are the same request: the service worker asks this page to
  // save and close the test (RECORDER_STOP → stopRecording) and only ends the recording
  // when that worked. One path for the toolbar and the popup.
  onStop: () => {
    if (uiState.saveState === 'saving') return;
    if (uiState.saveState !== 'failed') uiState.saveFailure = null;
    uiState.saveState = 'saving'; updateUI();
    chrome.runtime.sendMessage({ type: 'STOP_RECORDING' }).then((r) => {
      // The worker could not run the stop at all: the recording is still open.
      if (r && r.error && uiState.saveState === 'saving') { uiState.saveState = 'failed'; uiState.saveFailure = { unsent: SyncService.pendingCount(), auth: false }; updateUI(); }
    }).catch(() => {
      // The extension was reloaded under this page: save from here, the only place left.
      stopRecording();
    });
  },
  onUndo: () => { undoLastStep(); },
  onDismissNotice: () => { uiState.notice = null; updateUI(); },
  // The "+ Add check" menu closed on Escape.
  onOwnEscape: () => { try { recorder?.ownsKey?.took?.(); } catch { /* no recorder */ } },
  // "+ Add check" pressed while a card is open: that check ends first, so the menu never lies on a card.
  onCancelCheck: () => { if (uiState.activeCheck) finishCheck(); },
  onToggleVisualTesting: (enabled) => {
    enabled ? activateVisualTesting() : deactivateVisualTesting();
  },
  onToggleSpacing: (enabled) => {
    enabled ? activateSpacingMeasurer() : deactivateSpacingMeasurer();
  },
  onToggleAssert: (enabled) => {
    setAssertMode(enabled);
  },
  // Toolbar "Add check" menu → one guided check at a time; "Done"/Escape leaves it.
  onAddCheck: (kind) => { startCheck(kind); },
  onFinishCheck: () => { finishCheck(); },
  onSetAssertKind: (kind) => {
    setAssertKind(kind);
  },
  // Typed into the assert bar rather than clicked on the page.
  onAssertText: (text, negate = false) => {
    const type = negate ? 'assert-text-not-visible' : 'assert-text-visible';
    const action = buildTextAssertionAction(null, text, type);
    if (!action) { showInfoToast('Type the text to check for.'); return; }
    recordManualAssertion(action, `"${action.value.slice(0, 60)}${action.value.length > 60 ? '…' : ''}"`);
  },
  onAssertUrl: (substring) => {
    const action = buildUrlAssertionAction(substring);
    if (!action) { showInfoToast('Type the part of the page address to check for.'); return; }
    recordManualAssertion(action, `"${action.value}"`);
  },
  // "Page address or title…": { what, op, value } from the prompt bar.
  onAssertPage: (spec) => {
    const action = buildPageAssertionAction(spec || {});
    if (!action) { showInfoToast(spec?.what === 'text' ? 'Type the pattern a text on the page should match.' : spec?.what === 'title' ? 'Type what the page title should be.' : 'Type the part of the page address to check for.'); return; }
    recordManualAssertion(action, action.actionType === 'assert-page' ? String(stepLabel(clipboardStep(action)) || '').replace(/^Check /, '') : `"${action.value}"`);
  },
  onPageHealthLinks: () => checkPageHealthLinks(),
  onPageHealthAdd: (rules) => addPageHealthCheck(rules),
  onPageHealthClose: () => { finishCheck(); },
  onListSelect: (i) => selectList(i),
  onListHover: (i) => { listHover = i; drawListOutline(); },
  onListPickNext: () => { if (uiState.list) { uiState.list = { ...uiState.list, pickingNext: true }; updateUI(); } },
  onListClearNext: () => { listNext = null; if (uiState.list) { uiState.list = { ...uiState.list, next: null, pickingNext: false }; updateUI(); } },
  onListLabel: (i, text) => setListLabel(i, text),
  onListPickOther: () => { if (uiState.list) { uiState.list = { ...uiState.list, pickingOther: !uiState.list.pickingOther, pickingNext: false }; updateUI(); } },
  onListPickOut: () => { if (uiState.list) { uiState.list = { ...uiState.list, pickingOut: !uiState.list.pickingOut, pickingNext: false, pickingOther: false }; updateUI(); } },
  onListClearOther: () => { listOther = null; if (uiState.list) { uiState.list = { ...uiState.list, other: null, pickingOther: false }; drawListOutline(); updateUI(); } },
  onListAdd: (choice) => addingWith(choice && choice.notNow === true, () => addListCheck(choice)),
  onListClose: () => { closeList(); updateUI(); },
  onListBack: () => backToParts(),
  onRememberSelect: (i) => selectRememberLevel(i),
  onRememberHover: (i) => hoverElementHasLevel(i),
  onRememberShowAll: () => showAllRememberLevels(),
  onRememberAdd: (choice) => addRemember(choice),
  onRememberClose: () => { closeRemember(); updateUI(); },
  onPromptAction: (kind) => { if (kind === 'accessible') openA11y(null); else if (kind === 'looks-same') openLooks(null); },
  onLooksSelect: (i) => { if (uiState.looks && looksEls[i]) { uiState.looks = { ...uiState.looks, scope: 'part', selected: i }; drawLooksOutline(); updateUI(); queueLooksPreview(); } },
  onLooksHover: (i) => { looksHover = i; drawLooksOutline(); },
  onLooksShowAll: () => { const l = uiState.looks; if (l) { uiState.looks = { ...l, showAll: true, shown: shownLevels(l.levels, true) }; updateUI(); } },
  onLooksWholePage: () => { if (uiState.looks) { uiState.looks = { ...uiState.looks, scope: 'page' }; drawLooksOutline(); updateUI(); queueLooksPreview(); } },
  onLooksStrictness: (v) => { if (uiState.looks) { uiState.looks = { ...uiState.looks, strictness: v }; updateUI(); } },
  onLooksPickIgnore: () => { if (uiState.looks) { uiState.looks = { ...uiState.looks, pickingIgnore: !uiState.looks.pickingIgnore }; updateUI(); } },
  onLooksRemoveIgnore: (i) => { if (uiState.looks) { looksIgnoreEls.splice(i, 1); uiState.looks = { ...uiState.looks, ignore: uiState.looks.ignore.filter((_, k) => k !== i) }; drawLooksOutline(); updateUI(); queueLooksPreview(); } },
  onLooksAdd: () => addLooksCheck(),
  onLooksClose: () => { if (pageCardKeep) { finishCheck(); return; } closeLooks(); updateUI(); },
  onA11ySelect: (i) => selectA11yLevel(i),
  onA11yHover: (i) => hoverA11yLevel(i),
  onA11yShowAll: () => showAllA11yLevels(),
  onA11yWholePage: () => a11yWholePage(),
  onA11yStandard: (v) => setA11yStandard(v),
  onA11yFailOn: (v) => setA11yFailOn(v),
  onA11yHoverPlace: (where) => hoverA11yPlace(where),
  onA11yAdd: (spec) => addA11yCheck(spec),
  onA11yClose: () => { if (pageCardKeep) { finishCheck(); return; } closeA11y(); updateUI(); },
  onOpenGuide: () => { openOnDashboard({ type: 'OPEN_DASHBOARD_PATH', path: '/guide' }, 'The list of what you can check'); },
  onThingRemember: (name) => rememberFromCard(name),
  // The whole-page card adds several checks at once: each note says whether ITS line is true now.
  onPageCardAdd: (spec) => addingWith((action) => { const n = (spec && spec.notNow) || {}; return action.actionType === 'assert-page' ? !!n.address : /^assert-text-/.test(action.actionType) ? !!n.says : action.actionType === 'assert-page-health' ? !!n.healthy : false; }, () => addPageCardChecks(spec || {})),
  // The full panel of one page-level check, from the card's "options".
  // `state`: what was ticked and typed on the card; it comes back when the panel is done.
  onPageCardOptions: (kind, state = null) => {
    if (!['page-health', 'looks-same', 'accessible'].includes(kind)) return;
    const added = uiState.pageCard?.added || {};
    startCheck(kind);
    if (kind === 'looks-same') openLooks(null); else if (kind === 'accessible') openA11y(null);
    pageCardKeep = { state: state || null, added: { ...added }, before: { ...added }, kind };
  },
  onThingNumber: () => openThingNumber(),
  onPanelSide: () => { uiState.panelSide = uiState.panelSide === 'left' ? 'right' : 'left'; updateUI(); },
  onElementHasSelect: (i) => selectElementHasLevel(i),
  onElementHasHover: (i) => hoverElementHasLevel(i),
  onElementHasShowAll: () => showAllElementHasLevels(),
  onElementHasAdd: (rules, how) => addingWith(!!(how && how.notNow === true), () => addElementHasCheck(rules)),
  onElementHasClose: () => { closeElementHas(); updateUI(); },
  onToggleNetworkPanel: (open) => {
    toggleNetworkPanel(open);
  },
  onTrackNetworkRequest: (event, config) => {
    addingWith(!!(config && config.notNow === true), () => trackNetworkRequest(event, config));
  },
  onClearNetworkLog: (mode = 'all') => {
    clearNetworkLog(mode);
  },
  onCloseInspector: () => {
    deactivateVisualTesting();
  },

  // The inspector's "no Figma on this project" state: the file and its token are added
  // on the dashboard (never typed into the page under test), then looked up again here.
  onOpenProjectSettings: () => {
    openOnDashboard({ type: 'OPEN_DASHBOARD_PATH', path: '/projects' }, 'The dashboard');
  },
  onRecheckFigma: async () => {
    const connected = await loadProjectFigma(currentProjectId);
    if (connected) {
      const backendUrl = await StorageService.getBackendUrl();
      const apiKey = await StorageService.getBackendApiKey();
      figmaNodeBrowser?.configure(backendUrl, apiKey, figmaConfig.projectId, null, [], (state) => {
        uiState.figmaBrowserState = state;
        updateUI();
      });
    } else {
      showInfoToast('This project still has no Figma file and access token. Add them in the project\'s settings in the dashboard.', { duration: 6000 });
    }
    updateUI();
  },

  // Inspector panel handlers
  onSelectNode: async (nodeId) => {
    uiState.activeNodeId = nodeId;
    figmaNodeBrowser?.addNode(nodeId);

    // If this node doesn't exist in figmaNodes yet, add it
    const isNew = !uiState.figmaNodes.find(n => n.id === nodeId);
    if (isNew) {
      uiState.figmaNodes = [...uiState.figmaNodes, { id: nodeId, name: nodeId, type: 'UNKNOWN', visible: true }];

      // Fetch real node info
      if (figmaConfig) {
        const backendUrl = await StorageService.getBackendUrl();
        const apiKey = await StorageService.getBackendApiKey();
        FigmaService.getNodeData(backendUrl, apiKey, figmaConfig.projectId, nodeId, figmaConfig.override)
          .then(node => {
            uiState.figmaNodes = uiState.figmaNodes.map(n =>
              n.id === nodeId ? { id: node.id, name: node.name, type: node.type, visible: node.visible !== false } : n
            );
            // A check saved before the name arrived was labelled with the raw id; fix it.
            const saved = savedCheckForNode(nodeId);
            if (saved && node.name && saved.data?.figmaNodeName === nodeId) {
              updateSavedCheckData(saved.checkKey, { figmaNodeName: node.name, label: `${node.name} → ${saved.data.elementLabel || saved.data.elementSelector}` });
            }
            updateUI();
          })
          .catch(() => {});
      }

      // Fetch children, load images, and optionally AI-map
      if (figmaConfig) {
        fetchNodeChildren(nodeId);
      }
    }

    // If already mapped, show comparison
    const mapping = uiState.mappedElements[nodeId];
    if (mapping?.element) {
      compareWithFigma(nodeId, mapping.element);
    } else {
      uiState.comparisonResult = null;
      // A node that was just added needs a page element: go straight to picking it.
      if (isNew && inspector) { beginFigmaPick(nodeId); return; }
    }

    updateUI();
  },

  onChildStartPick: (figmaId) => {
    // Enter pick mode targeting this specific child node
    beginFigmaPick(figmaId, figmaId);
  },

  onScrollToElement: (selector) => {
    try {
      const el = document.querySelector(selector);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        // Flash highlight
        // A second press while the first is still shown must not take the highlight for the
        // element's own outline (it then stayed on the page for good).
        const shown = scrollMarks.get(el);
        if (shown) clearTimeout(shown.timer);
        const prev = shown ? shown.prev : { outline: el.style.outline, offset: el.style.outlineOffset };
        el.style.outline = `3px solid ${T.brand[500]}`;
        el.style.outlineOffset = '2px';
        scrollMarks.set(el, { prev, timer: setTimeout(() => { el.style.outline = prev.outline; el.style.outlineOffset = prev.offset; scrollMarks.delete(el); }, 2000) });
      }
    } catch {}
  },

  onStartElementPick: (nodeId) => {
    beginFigmaPick(nodeId);
  },

  // Unmapping a node removes the design check it saved: what the panel shows unmapped
  // must not still run as a step.
  onRemoveMapping: (nodeId) => {
    unmapNode(nodeId);
    updateUI();
  },

  onDeleteNode: (nodeId) => {
    // Remove from figmaNodes list
    uiState.figmaNodes = uiState.figmaNodes.filter(n => n.id !== nodeId);
    // Remove mapping and the saved check behind it
    unmapNode(nodeId);
    // Remove from node browser
    figmaNodeBrowser?.removeNode(nodeId);
    // Clear children if this was the active parent
    if (uiState.activeNodeId === nodeId) {
      uiState.activeNodeId = null;
      uiState.childMatches = null;
      uiState.childStats = null;
      uiState.childImages = {};
    }
    uiState.comparisonResult = null;
    updateUI();
  },

  onDeleteChild: (figmaId) => {
    // Drop the mapping and the saved check first, then the row itself
    unmapNode(figmaId);
    uiState.childMatches = (uiState.childMatches || []).filter(m => m.figmaId !== figmaId);
    const total = (uiState.childMatches || []).length;
    const matched = (uiState.childMatches || []).filter(m => m.matched).length;
    uiState.childStats = { total, matched, unmatched: total - matched };
    uiState.figmaNodes = uiState.figmaNodes.filter(n => n.id !== figmaId);
    // Remove image
    if (uiState.childImages?.[figmaId]) {
      const imgs = { ...uiState.childImages };
      delete imgs[figmaId];
      uiState.childImages = imgs;
    }
    updateUI();
  },
};

// ============================================================
// UI rendering
// ============================================================

// While a card is open the pointer's outline on the page means "a click adds this one":
// drawn dashed in the brand colour, like the chosen ones, not in the green of "true".
// A green box on another product beside an open card read as something the recorder had
// found (second review, 2026-12-07; green, amber and red mean pass, warn and fail only).
const CARD_HOVER_STYLE_ID = 'qa-card-hover-style';
function syncCardHoverStyle() {
  const want = !!(uiState.isAsserting && uiState.cardMode && (uiState.elementHas || uiState.list));
  const have = document.getElementById(CARD_HOVER_STYLE_ID);
  if (want === !!have) return;
  if (!want) { have.remove(); return; }
  const style = document.createElement('style');
  style.id = CARD_HOVER_STYLE_ID;
  style.setAttribute('data-qa-extension', 'true');
  style.textContent = `
    body *:hover:not(:has(*:hover)) { outline: 2px dashed ${T.brand[400]} !important; outline-offset: 1px !important; }
    #qa-capture-overlay, #qa-capture-overlay * { outline: none !important; }
  `;
  document.head.appendChild(style);
}
function updateUI() {
  try { syncCardHoverStyle(); } catch { /* the page has no head yet */ }
  publishFrameState(); // the frames follow pause / resume / check mode
  renderOverlay(overlayHandlers, {
    ...uiState,
    figmaBrowserState: figmaNodeBrowser?.getState() || null,
  });
}

function mountOverlay() {
  if (overlayMounted) return;
  overlayContainer = document.createElement('div');
  overlayContainer.id = 'qa-capture-overlay';
  overlayContainer.style.cssText = 'all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483647; pointer-events: none;';
  document.body.appendChild(overlayContainer);
  overlayMounted = true;
  loadOverlayFont(); // Inter for the overlay only; the system stack until (or unless) it loads

  mountOverlayUI(overlayContainer, overlayHandlers);
  updateUI();
  // Where the user last dragged the toolbar (kept across pages and sessions).
  StorageService.get('toolbarPosition').then((pos) => {
    if (pos && typeof pos.x === 'number' && typeof pos.y === 'number') { uiState.toolbarPosition = pos; updateUI(); }
  }).catch(() => {});
}

function unmountOverlay() {
  unmountOverlayUI();
  overlayContainer?.remove();
  overlayContainer = null;
  overlayMounted = false;
}

const scrollMarks = new WeakMap();

// ============================================================
// Auto-restore on page load / navigation
// ============================================================

// `adopted`: the recording arrives on a page that was already loaded (the person came back
// to an earlier tab of the test): everything is restored, but no page-load step.
async function restoreIfRecording({ adopted = false } = {}) {
  try {
    // Nothing recording (the usual case, on every page of every tab): one read of the
    // extension's storage and no message at all, so an idle extension never wakes its
    // service worker just because a page loaded.
    const { swRecordingState: stored, recordingEnded: ended } = await chrome.storage.local.get(['swRecordingState', 'recordingEnded']);
    // A recording ended on this tab while no page of it could be told (it was loading):
    // this page says it. Asked only when such a note exists, so an idle extension stays idle.
    // Never over a recording: a new one may have started in this tab meanwhile.
    if (ended && !adopted && !stored?.isRecording) {
      chrome.runtime.sendMessage({ type: 'RECORDING_ENDED_HERE' })
        .then((r) => { if (r?.mine && !recorder) showSavedBanner({ sessionId: r.sessionId || null, text: String(r.text || 'The recording ended.'), tone: r.saved === false ? 'warning' : 'success' }); })
        .catch(() => {});
    }
    // `starting`: Record was pressed while this page was still loading. The recording
    // begins when RECORDER_START arrives; what is stored now belongs to the test before it.
    if (!stored?.isRecording || stored.starting) return;
    const bgState = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
    if (!bgState?.isRecording || bgState.starting) return;
    // Only the recorded tab resumes. The SW addresses pause/stop/network to that one tab,
    // so a recorder in any other tab (the dashboard opened from "View steps", a tab the
    // user glanced at) would record steps nobody asked for and never be told to stop.
    if (bgState.isRecordedTab === false) return;

    // Recording is active — restore the toolbar and recorder
    const sessionState = await StorageService.getSessionState();
    if (!sessionState?.sessionId || sessionState.status === 'completed') {
      // The recorder thinks this tab is being recorded, but its test is closed: before, the
      // toolbar was simply not there on the next page. The recording is ended properly and
      // the page says so.
      const r = await chrome.runtime.sendMessage({ type: 'RECORDING_LOST' }).catch(() => null);
      if (r?.ok) showSavedBanner({ sessionId: r.sessionId || null, text: r.text, tone: 'warning' });
      return;
    }
    restoring = true;

    currentProjectId = sessionState.projectId;
    actionCount = sessionState.actionCount || 0;

    // Mount overlay (toolbar)
    NetworkCapture.setIgnoredPrefix(await StorageService.getBackendUrl());
    mountOverlay();

    // Restore Figma config from storage if available
    const projectConfig = await StorageService.getProjectConfig();
    if (projectConfig?.figmaFileKey) {
      figmaConfig = { projectId: currentProjectId, fileKey: projectConfig.figmaFileKey, override: null };
      uiState.figmaConnected = true;
    }

    // The checks list: the last page's copy now, the session's own rows as soon as the
    // backend answers (and once more after the previous page's final batch has landed).
    uiState.savedChecks = await StorageService.getSavedChecks();
    reconcileSavedChecks(sessionState.sessionId);
    setTimeout(() => reconcileSavedChecks(sessionState.sessionId, { final: true }), 5000);

    // Init Figma node browser
    figmaNodeBrowser = new FigmaNodeBrowser();
    if (figmaConfig) {
      const backendUrl = await StorageService.getBackendUrl();
      const apiKey = await StorageService.getBackendApiKey();
      figmaNodeBrowser.configure(backendUrl, apiKey, figmaConfig.projectId, figmaConfig.override, [], (state) => {
        uiState.figmaBrowserState = state;
        updateUI();
      });
    }

    // Prime cached state so flushSync() can fire on beforeunload without async storage reads.
    const backendUrl = await StorageService.getBackendUrl();
    const inserting = sessionState.mode === 'insert';
    SyncService.setCachedState(sessionState.sessionId, backendUrl, await StorageService.getBackendApiKey(), { insert: inserting });
    if (inserting) {
      const ins = await StorageService.get('insertState').catch(() => null);
      uiState.insertInfo = { testName: ins?.testName || sessionState.title || '', afterSequence: Number(ins?.startAfter) || 0 };
    } else uiState.insertInfo = null;
    await loadCopyLog(sessionState.sessionId);
    await loadStepLog(sessionState.sessionId);
    // The stored count is what the server has; the steps still waiting to be sent (the
    // click that made this page load) count too. See resumeCount.
    actionCount = resumeCount({ storedCount: sessionState.actionCount, workerCount: bgState.actionCount, stepLog: stepLog.steps });
    await loadRemembered(sessionState.sessionId);
    await loadKept(sessionState.sessionId);
    wireSyncStatus();
    await restoreSyncProblem(sessionState.sessionId);
    // Before anything is queued: continue the session's arrival counter and take back
    // what the previous page could not confirm as saved.
    await SyncService.resumeSession(sessionState);
    // A "not saving" line carried over from the last page goes when the next save works
    // (SyncService says so only after a failure of its own, so it is told there was one),
    // and at once when nothing is waiting to be saved any more.
    if (uiState.syncError) {
      if (SyncService.pendingCount() === 0) SyncService.onSyncOk?.();
      else SyncService._failCount = Math.max(1, SyncService._failCount || 0);
    }

    // Start event recorder. start() records nothing itself; this page load is one step,
    // decided from how the service worker saw the navigation come about (a reload while
    // recording used to produce two navigate steps here).
    recorder = createRecorder();
    recorder.start();
    // The recording came to this tab from another one: that move is a step (and so is a
    // tab that closed), recorded before this page's own load.
    const navAt = Math.round(Number(bgState.navigation?.timeStamp)) || null;
    const switchedAt = recordTabSteps(bgState.pendingTabSteps, { notAfter: !adopted && navAt ? navAt - 1 : null, notBefore: Number(bgState.lastInteractionAt) || 0 });
    if (adopted) recordedNavId = bgState.navigation?.id ?? null; // this document's load was recorded when it happened
    else recordPageLoad(bgState.navigation || null, { lastInteractionAt: bgState.lastInteractionAt || null, notBefore: switchedAt ? switchedAt + 1 : 0 });
    if (bgState.isPaused) {
      uiState.isPaused = true;
      recorder.pause();
    }

    // Resume auto-flush for SyncService and attach beforeunload safety-net.
    SyncService._startAutoFlush();
    attachBeforeUnloadFlush();
    watchFrames();

    uiState.actionCount = actionCount;
    updateUI();

    // Requests the service worker buffered while no page was listening (the navigation).
    try {
      const { events } = await chrome.runtime.sendMessage({ type: 'GET_NETWORK_EVENTS' });
      if (events?.length) {
        NetworkCapture.loadFromBuffer(events);
        uiState.networkEvents = NetworkCapture.getEvents();
        uiState.networkUntrackedCount = NetworkCapture.untrackedCount();
        updateUI();
      }
    } catch (err) { debug('could not load buffered requests:', err); }
    restoring = false;
  } catch (err) {
    // Content script loaded on a page where extension context isn't available. When it
    // happened in the middle of bringing a recording back, the person is told: a toolbar
    // that is not there (or is there and records nothing) looked like a recording going on.
    if (restoring && !recorder?.isActive) {
      restoring = false;
      try {
        const r = await chrome.runtime.sendMessage({ type: 'RECORDING_LOST' });
        takeDownRecorder();
        if (r?.ok) showSavedBanner({ sessionId: r.sessionId || null, text: r.text, tone: 'warning' });
      } catch { /* the extension itself is gone (it was updated): nothing can be said */ }
    }
    restoring = false;
  }
}
let restoring = false;

// ============================================================
// Inside an iframe
// The content script of a frame has no toolbar, no session and no backend: it records
// what the person does in its own document and hands each step to the service worker,
// which adds where the frame is and gives it to the page's recorder (recordFrameStep).
// It follows the page's recorder: active, paused, picking a check, clicks owned by a tool.
// ============================================================
let frameRecorder = null;
let frameSends = [];
function sendFrameStep(action) {
  const sent = chrome.runtime.sendMessage({ type: 'FRAME_STEP', action }).catch(() => null);
  frameSends.push(sent);
  sent.finally(() => { frameSends = frameSends.filter(p => p !== sent); });
}
const flushFrameRecorder = () => { try { frameRecorder?.flushPending(); } catch { /* nothing pending */ } };
function applyFrameState(frameState) {
  const on = !!(frameState && frameState.recording && frameState.active);
  if (!on) {
    if (frameRecorder) { frameRecorder.stop(); frameRecorder = null; window.removeEventListener('blur', flushFrameRecorder); window.removeEventListener('pagehide', flushFrameRecorder); }
    return;
  }
  if (!frameRecorder) {
    frameRecorder = new EventRecorder((action) => sendFrameStep(action));
    frameRecorder.start();
    // The card is on the page around this frame and cannot read inside it: a click on
    // something here checks its words at once (Undo takes it back), and says so on the page.
    frameRecorder.onElementPicked = (el, kind) => {
      if (kind !== 'thing' || !el) return;
      const text = (el.innerText ?? el.textContent ?? '').trim();
      const field = /^(input|textarea|select)$/i.test(el.tagName);
      const action = (!field && text && buildTextAssertionAction(el, text, 'assert-text-visible')) || buildAssertionAction({ type: 'click', target: el }, 'assert-element-visible');
      if (action) sendFrameStep(action);
    };
    // Leaving the frame (a click on the page around it) or the frame going away: the text
    // typed here is complete.
    window.addEventListener('blur', flushFrameRecorder);
    window.addEventListener('pagehide', flushFrameRecorder);
  }
  frameRecorder.setSuppressed(!!frameState.suppressed);
  if (frameRecorder.assertMode !== !!frameState.assertMode || frameState.assertMode) frameRecorder.setAssertMode(!!frameState.assertMode, frameState.assertKind);
}
function handleFrameMessage(message, sendResponse) {
  switch (message.type) {
    case 'PING':
      sendResponse({ ok: true });
      return false;
    case 'FRAME_RECORDER_STATE':
      applyFrameState(message.frameState);
      sendResponse({ ok: true });
      return false;
    case 'FRAME_FLUSH':
      flushFrameRecorder();
      Promise.all(frameSends).then(() => sendResponse({ ok: true }));
      return true;
    case 'REPLAY_STEP': {
      // "Run in this browser": a step recorded in this frame, sent to it alone
      // (BrowserRunner resolves the frame; `inFrame` marks a message meant for a frame, so
      // one broadcast to the whole tab is never run here as well as on the page).
      if (!message.inFrame) return false;
      const agreed = message.ctx?.allowedHosts;
      if (Array.isArray(agreed) && /^https?:$/.test(window.location.protocol) && !agreed.includes(window.location.host)) {
        sendResponse({ ok: false, offSite: true, host: window.location.host, error: `The test left the sites you agreed to: a frame of the page is now on ${window.location.host}.` });
        return false;
      }
      executeStep(message.action, message.ctx).then(sendResponse).catch(err => sendResponse({ ok: false, error: err.message }));
      return true;
    }
  }
  return false;
}
// A frame that loads during a recording asks once whether it is part of it. Storage is
// read first, so a frame on any other page sends no message at all.
async function startFrameSide() {
  try {
    const stored = await StorageService.get('swRecordingState');
    if (!stored?.isRecording) return;
    applyFrameState(await chrome.runtime.sendMessage({ type: 'GET_FRAME_STATE' }));
  } catch { /* the extension was reloaded under this page */ }
}

// The interceptor queues page-load requests until the relay below is ready. Readiness is
// announced only once a recording in progress has been restored, so the recorder exists
// (and the step count is right) when the queue is flushed.
let relayReady = false;
function announceRelayReady() { relayReady = true; window.postMessage({ type: 'QA_CS_READY' }, '*'); }
// A prerendered page (Chrome loads likely next pages in the background) is not on screen
// yet: recording starts when it is shown, or its load would become a step the user never took.
const whenShown = () => (document.prerendering ? new Promise(resolve => document.addEventListener('prerenderingchange', resolve, { once: true })) : Promise.resolve());
// A tab the test opened announces itself first, so the recording has moved here by the
// time the restore asks whether this is the recorded tab.
const restoreSettled = IS_TOP_FRAME ? whenShown().then(() => announceActive({ onLoad: true })).then(() => restoreIfRecording()).catch(() => {}) : Promise.resolve();
if (IS_TOP_FRAME) {
  // Coming back to an earlier tab of the recording (or to its window).
  document.addEventListener('visibilitychange', () => { announceActive(); });
  window.addEventListener('focus', () => { announceActive(); });
} else {
  startFrameSide();
}
restoreSettled.finally(announceRelayReady);

// Relay MAIN-world interceptor events to the background SW.
// The same event is merged into the live list here, so the panel shows headers and
// bodies immediately instead of only after a reload re-hydrates from the SW buffer.
window.addEventListener('message', (ev) => {
  if (ev.source !== window || !ev.data) return;
  if (ev.data.type === 'QA_INTERCEPTOR_HELLO') { if (relayReady) window.postMessage({ type: 'QA_CS_READY' }, '*'); return; }
  if (ev.data.type === 'QA_PAGE_ERROR') {
    // The page's top frame keeps the page's errors; an iframe hands its own over.
    if (IS_TOP_FRAME) notePageError(ev.data.error);
    else if (ev.data.error && ev.data.error.kind !== 'hearing') chrome.runtime.sendMessage({ type: 'PAGE_ERROR_EVENT', error: ev.data.error }).catch(() => {});
    return;
  }
  if (ev.data.type === 'QA_DOWNLOAD_EVENT') {
    // The service worker joins this with what it sees itself and tells the page that
    // records (or the run in this browser): one place for every sign of a download.
    chrome.runtime.sendMessage({ type: 'DOWNLOAD_EVENT', download: ev.data.download }).catch(() => {});
    return;
  }
  if (ev.data.type === 'QA_DIALOG_EVENT') {
    // An iframe has no recorder; the service worker hands its dialogs to the top frame.
    if (IS_TOP_FRAME) recordDialog(ev.data.dialog);
    else chrome.runtime.sendMessage({ type: 'DIALOG_EVENT', dialog: ev.data.dialog }).catch(() => {});
    return;
  }
  if (ev.data.type !== 'QA_NETWORK_EVENT') return;
  // The step anchor is only known here: the step that was current when the request
  // STARTED (the interceptor stamps the start). The service worker buffers the event with
  // it so a re-hydrated copy after navigation keeps the right window. Iframes have no step
  // history; the top frame re-anchors their events when it merges them.
  const raw = ev.data.event;
  // Field names were handled in the page; here the values the user typed into secret
  // fields are known, and are removed wherever else they turn up (a JSON login body that
  // calls the field "credential", a query string).
  // A request the page sent is a sign that the click before it did something (quietActs.js).
  try { (recorder || frameRecorder)?.noteChange?.(raw.timeStamp ?? raw.capturedAt ?? null); } catch { /* a sign only */ }
  const typed = (recorder || frameRecorder)?.secretValues;
  if (typed && typed.size) {
    for (const f of ['requestBody', 'responseBody', 'url', 'finalUrl']) if (typeof raw[f] === 'string') raw[f] = redactKnownValues(raw[f], typed);
  }
  const anchor = IS_TOP_FRAME ? NetworkCapture.stepFor(raw.timeStamp ?? raw.capturedAt) : null;
  const event = { ...raw, anchorStep: Math.max(1, (anchor && anchor.step) || actionCount || 1), ...(anchor ? { anchorCapturedAt: anchor.ts } : {}), pageUrl: IS_TOP_FRAME ? window.location.href : (window.top?.location?.href || window.location.href), frameUrl: IS_TOP_FRAME ? null : window.location.href };
  chrome.runtime.sendMessage({ type: 'NETWORK_EVENT_RICH', event }).catch(() => {});
  if (!IS_TOP_FRAME || !recorder) return; // iframes only relay; not recording on this page
  const stored = NetworkCapture.upsertRich(event, actionCount, window.location.href);
  if (!stored) return;
  uiState.networkEvents = NetworkCapture.getEvents();
  uiState.networkUntrackedCount = NetworkCapture.untrackedCount();
  updateUI();
});

// Dashboard bridge: the Replayable dashboard asks whether the extension is installed and
// hands it a session to run in this browser. Only same-window messages are honoured, and
// only on the dashboard's exact origin (services/dashboardOrigin.js),
// so an arbitrary site cannot detect the extension or start runs.
// After the extension is reloaded or updated, the content script already running in an
// open tab is orphaned: chrome.runtime.id is gone and every chrome.* call throws. It must
// not answer pings (it cannot run anything) and must answer a run request with a clear
// error instead of silence.
function extensionAlive() { try { return !!chrome.runtime?.id; } catch { return false; } }
const ORPHANED_MESSAGE = 'The Replayable Recorder extension was reloaded or updated. Reload this page and try again.';
async function bridgeAllowed() {
  try {
    const backend = await StorageService.getBackendUrl();
    const info = await StorageService.get('dashboardInfo');
    const base = String(backend).replace(/\/api$|\/$/, '');
    let dashboard = info && info.backend === base ? info.url : null;
    if (isDashboardOrigin(window.location.origin, backend, dashboard)) return true;
    // Not known yet for this backend: ask the server once which origin its dashboard is.
    if (!dashboard) {
      const res = await backendFetch(`${base}/api/auth/config`).catch(() => null);
      const cfg = res ? await res.json().catch(() => ({})) : {};
      if (/^https?:\/\//.test(String(cfg.dashboardUrl || ''))) {
        dashboard = String(cfg.dashboardUrl).replace(/\/$/, '');
        await StorageService.set('dashboardInfo', { backend: base, url: dashboard, at: Date.now() });
        return isDashboardOrigin(window.location.origin, backend, dashboard);
      }
    }
    return false;
  } catch { return false; }
}
if (IS_TOP_FRAME) {
  window.addEventListener('message', async (ev) => {
    if (ev.source !== window || !ev.data || typeof ev.data.type !== 'string' || !ev.data.type.startsWith('QA_')) return;
    // PING (dashboard: version, features, signedIn; product site: presence only) and
    // QA_CONNECT_START (dashboard only): services/pageBridge.js decides what to answer.
    // QA_RECORD_INTO (dashboard only): record steps into an existing test.
    if (ev.data.type === 'QA_EXTENSION_PING' || ev.data.type === 'QA_CONNECT_START' || ev.data.type === 'QA_RECORD_INTO') {
      const reply = await bridgeReply(ev.data, {
        alive: extensionAlive,
        isDashboard: bridgeAllowed,
        isSite: () => isSiteOrigin(window.location.origin),
        version: () => chrome.runtime.getManifest().version,
        signedIn: async () => signedInFor(await chrome.storage.local.get(['backendUrl', 'backendApiKey'])),
        // The service worker runs the hand-off without opening /connect: the dashboard
        // approves the code itself after the person presses "Connect the recorder".
        connect: () => chrome.runtime.sendMessage({ type: 'CONNECT_FROM_DASHBOARD' }).catch((err) => ({ error: /context invalidated/i.test(String(err?.message)) ? ORPHANED_MESSAGE : String(err?.message || err) })),
        // The service worker checks the sender's origin again and the test's workspace.
        recordInto: (request) => chrome.runtime.sendMessage({ type: 'RECORD_INTO', ...request }).catch((err) => ({ ok: false, error: /context invalidated/i.test(String(err?.message)) ? ORPHANED_MESSAGE : String(err?.message || err) })),
        orphanedMessage: ORPHANED_MESSAGE,
      }).catch(() => null);
      if (reply) window.postMessage(reply, '*');
      return;
    }
    if (ev.data.type === 'QA_RUN_IN_BROWSER') {
      const { requestId, sessionId, environmentId } = ev.data;
      // The dashboard's choice of replay speed; anything else leaves the popup's setting in force.
      const speed = ['normal', 'slow', 'step'].includes(ev.data.speed) ? ev.data.speed : null;
      const reply = (payload) => window.postMessage({ type: 'QA_RUN_IN_BROWSER_RESULT', requestId, ...payload }, '*');
      if (!extensionAlive()) { reply({ error: ORPHANED_MESSAGE }); return; }
      if (!(await bridgeAllowed())) { reply({ error: 'The extension does not accept run requests from this page (not the dashboard origin it is signed in to).' }); return; }
      try {
        let r = await chrome.runtime.sendMessage({ type: 'START_BROWSER_RUN', sessionId, environmentId: environmentId || null, speed });
        if (r && r.needsConfirm) {
          // The extension's own question (this script's `confirm`, which the page cannot
          // replace): the run acts in this browser, signed in as the user, on these sites.
          const ok = window.confirm(`Replayable Recorder\n\nRun this test in this browser?\n\nIt will open and act on:\n${r.hosts.map(h => '  • ' + h).join('\n')}\n\nThe test clicks and types as you, signed in as you on those sites, and sends screenshots of each step to Replayable. Continue only if you trust this test.`);
          if (!ok) { reply({ error: 'Run cancelled: you did not allow this test to run in this browser.' }); return; }
          r = await chrome.runtime.sendMessage({ type: 'START_BROWSER_RUN', sessionId, environmentId: environmentId || null, confirmedHosts: r.hosts, speed });
        }
        if (!r || r.error) throw new Error(r?.error || 'The extension did not respond');
        reply({ runId: r.runId, total: r.total });
      } catch (err) {
        reply({ error: /context invalidated/i.test(String(err?.message)) ? ORPHANED_MESSAGE : err.message });
      }
    }
  });
}
