import { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import SyncService from '../services/SyncService';
import StorageService from '../services/StorageService';
import { DEFAULT_BACKEND, BACKEND_LOCKED, IS_DEV_BUILD, resolveBackend } from '../config';
import { derivedDashboardUrl } from '../services/dashboardOrigin';
import { recordablePage, ownOrigins, UNRECORDABLE_MESSAGE } from '../services/recordablePage';
import { saveFailureText, unsavedTestText, accountProblemText, connectProblemText, SAVED_NEXT } from '../services/saveMessages';
import { REPLAY_SPEEDS, SPEED_LABELS } from '../replay/replaySpeed.js';
import { describeStep, plainStepWords, latestSteps, latestNumbered, testRow, defaultTitle, firstProjectName, otherSite, projectNamed, runPlan, startedText } from './popupModel.js';
import { encodeSteps, stepsForRows, copiedMessage, stepLabel } from '../services/stepClipboard.js';
import '../design/tokens.css';
import './popup.css';

// A launcher, not a form: one primary action per view.
//   config     signed out: what the recorder does in three lines, Sign in (or the hand-off code)
//   project    home: header (workspace + project switcher, account menu), the "Record this
//              site" hero for the current tab, secondary actions, the project's recent tests
//   recording  the live recording: status, the latest steps, Pause / Undo / Stop
//   done       the saved test: Run test first (Replayable picks the place: a computer of
//              the person's, the cloud, and this browser when neither can; the place is
//              said under the button, popupModel.js runPlan), then the other ways on, and
//              "Copy last step" / "Copy steps…" (the clipboard format of stepClipboard.js)
//   unsaved    a test whose tab was closed before its last steps reached Replayable; they
//              wait in storage for a retry
// A production build talks to one server (config.js): the server address field and the
// local-setup hints exist only in a development build (`SELF_HOSTING`).
const SELF_HOSTING = IS_DEV_BUILD && !BACKEND_LOCKED;
const isUnreachable = (err) => err instanceof TypeError || /Failed to fetch|NetworkError|Load failed/.test(String(err?.message));
const unreachableText = (url) => (SELF_HOSTING
  ? `Could not reach ${url}. Is Replayable running there? Check the server address under Advanced.`
  : 'Could not reach Replayable. Check your connection and try again.');
// The last project recorded into, so the launcher opens on it (falls back to the first).
const PROJECT_KEY = 'popupProjectId';
const SITE_PROJECTS_KEY = 'siteProjects';      // { [site]: projectId }: which project a website's tests go to, once said
const RUN_SITES_KEY = 'browserRunSites';   // { who, hosts }: sites a browser run was agreed to (startBrowserRun)
// Enough of the sign-in to tell two accounts apart, without keeping a second copy of it.
const whoOf = (key) => (key ? String(key).slice(-12) : null);
const RECENT_LIMIT = 5;
const LIVE_STEPS = 4;
// The project has a Figma token saved (a project no longer has a file of its own).
const figmaReady = (p) => p?.figma?.configured === true || p?.figma?.tokenSaved === true;

// The credential stored as `backendApiKey` is either a user token obtained through the
// dashboard's /connect hand-off (7-day JWT; the same sign-in page as the web app, so
// password or single sign-on) or an organization API key pasted under "Advanced" —
// the backend accepts both as a bearer token, so the rest of the extension is unchanged.
function Popup() {
  const [step, setStep] = useState('config');
  const [backendUrl, setBackendUrl] = useState(DEFAULT_BACKEND);
  const [mode, setMode] = useState('account'); // account (sign in through the dashboard) | apikey
  const [apiKey, setApiKey] = useState('');
  const [handoff, setHandoff] = useState(null);   // { code, state: waiting|done|failed, error, connectUrl } from the service worker
  const [account, setAccount] = useState(null); // { label, orgName, orgs: [{id,name}], orgId }
  const [projects, setProjects] = useState([]);
  const [selectedProject, setSelectedProject] = useState(null);
  const [sessionTitle, setSessionTitle] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false); // Backend URL + API-key sign-in
  const [savedCount, setSavedCount] = useState(null);      // steps in the recording just stopped
  const [capturedHeaders, setCapturedHeaders] = useState([]); // browser-added header names saved to the project
  const [runState, setRunState] = useState(null);          // null | 'starting' | 'queued' | 'started' | 'browser' | 'error'
  const [runWhere, setRunWhere] = useState(null);          // where the run just started went: 'computer' | 'cloud' | 'server'
  const [route, setRoute] = useState(undefined);           // where the saved test would run now (GET /api/run-route); undefined = not read yet, null = could not be read
  const [preferBrowser, setPreferBrowser] = useState(false); // the person asked for this browser
  const [runChoice, setRunChoice] = useState(null);        // { environmentId, row } for a run in this browser (RunChoices)
  const [asking, setAsking] = useState(null);              // a listed test whose choices are open: { id, options }
  const [replay, setReplay] = useState(null);              // a test replaying in this browser: { index, total }
  const [liveCount, setLiveCount] = useState(null);        // steps saved so far, polled from the SW while recording
  const [paused, setPaused] = useState(false);             // the recording is paused (SW state, shared with the toolbar)
  const [liveSteps, setLiveSteps] = useState(null);        // the newest steps the backend has, while recording
  const [undoing, setUndoing] = useState(false);
  const [openedOnStop, setOpenedOnStop] = useState(false); // the dashboard tab was opened by this stop
  const [showNewProject, setShowNewProject] = useState(false); // inline project form in the switcher
  const [newProjectName, setNewProjectName] = useState('');
  const [creatingProject, setCreatingProject] = useState(false);
  const [copyKeys, setCopyKeys] = useState('');            // the shortcut of "Copy an element", as this browser has it
  useEffect(() => { try { chrome.commands?.getAll().then(all => setCopyKeys(all.find(c => c.name === 'copy-element')?.shortcut || '')).catch(() => {}); } catch { /* none */ } }, []);
  // "Copy an element": the popup gives way to the page, where the person clicks it.
  async function copyElement() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const r = await chrome.runtime.sendMessage({ type: 'COPY_ELEMENT_START', tabId: tab.id });
      if (r?.error) { setError(r.error); return; }
      window.close();
    } catch (err) { setError(err?.message || 'Could not start copying on this page.'); }
  }
  const [siteProjects, setSiteProjects] = useState({});
  const [askWhere, setAskWhere] = useState(false);         // Record was pressed on another website than the project's
  const [tabPage, setTabPage] = useState(null);            // the active tab: { ok, host, reason } (see recordablePage)
  const [favicon, setFavicon] = useState(null);            // the active tab's icon, when it has one
  const [notice, setNotice] = useState('');                // something that happened while the popup was closed (the recorded tab was closed)
  const [notSaving, setNotSaving] = useState(null);        // while recording: steps are not reaching the server ({ full }), as the toolbar on the page says
  const [saveFailed, setSaveFailed] = useState(null);      // Stop could not save: { unsent, auth }; the recording is still open
  const [unsaved, setUnsaved] = useState(null);            // { unsent } of a test waiting in storage
  const [openOnStop, setOpenOnStop] = useState(true);      // open the saved test on the dashboard after Stop
  const [tests, setTests] = useState(null);                // the selected project's tests (recent first), null while loading
  const [testsError, setTestsError] = useState('');
  const [testsNonce, setTestsNonce] = useState(0);         // bumped to load the recent list again (a run ended)
  const [runningTest, setRunningTest] = useState(null);    // id of a recent test being started in this browser
  const [menu, setMenu] = useState(null);                  // 'switcher' | 'account' | null
  const [inserting, setInserting] = useState(false);      // the recording adds steps to an existing test (QA_RECORD_INTO)
  const [copied, setCopied] = useState('');                // "Copied: …" after a Copy
  const [doneSteps, setDoneSteps] = useState(null);        // the saved test's steps (done view), for Copy
  const [picking, setPicking] = useState(false);           // the "Copy steps…" picker is open
  const [picked, setPicked] = useState(() => new Set());   // ids of the steps ticked in the picker
  useEffect(() => { StorageService.getOpenDashboardOnStop().then(setOpenOnStop).catch(() => {}); }, []);
  async function toggleOpenOnStop(on) { setOpenOnStop(on); await StorageService.setOpenDashboardOnStop(on).catch(() => {}); }

  // While the popup is open on a recording, keep the step count and pause state current,
  // and show the newest steps the backend has. Steps reach the backend in batches (every
  // 2 s), so the list is fetched again whenever it is behind the count, at most every 3 s.
  useEffect(() => {
    if (step !== 'recording') return;
    let alive = true; let fetching = false; let lastFetch = 0; let have = -1;
    const tick = async () => {
      let count = null;
      try {
        const s = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
        // What is shown is the number of steps the saved test will have (`stepCount`, kept
        // by the recorder on the page); `actionCount` only says whether the list is behind.
        if (alive && s && typeof s.actionCount === 'number') { setLiveCount(typeof s.stepCount === 'number' ? s.stepCount : s.actionCount); count = s.actionCount; }
        if (alive && s) setPaused(!!s.isPaused);
      } catch {}
      // The page's recorder keeps why steps are not being saved, while that lasts.
      try {
        const [problem, st] = await Promise.all([StorageService.get('syncProblem'), StorageService.getSessionState()]);
        if (alive) setNotSaving(problem && st?.sessionId && problem.sessionId === st.sessionId ? { full: String(problem.full || problem.chip || 'Not saving') } : null);
      } catch {}
      if (fetching || (count != null && count === have) || Date.now() - lastFetch < 3000) return;
      fetching = true; lastFetch = Date.now();
      try {
        const state = await StorageService.getSessionState();
        if (state?.sessionId) {
          const { actions } = await SyncService.fetchSession(state.sessionId);
          have = count != null && actions.length >= count ? count : -1;
          // Numbered as the dashboard numbers them. Steps added into an existing test keep
          // the old way (the rows are the whole test; the count is of the new ones).
          if (alive) setLiveSteps(state.mode === 'insert' ? latestSteps(actions, LIVE_STEPS).map(row => ({ row, n: null })) : latestNumbered(actions, LIVE_STEPS));
        }
      } catch {} finally { fetching = false; }
    };
    tick();
    const t = setInterval(tick, 1500);
    return () => { alive = false; clearInterval(t); };
  }, [step]);

  // The done view: the steps of the test just saved, for "Copy last step" / "Copy steps…".
  useEffect(() => {
    if (step !== 'done') { setDoneSteps(null); setPicking(false); setPicked(new Set()); return; }
    let alive = true;
    (async () => {
      try {
        const state = await StorageService.getSessionState();
        if (!state?.sessionId) return;
        const { actions } = await SyncService.fetchSession(state.sessionId);
        const rows = [...actions].sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
        // Steps added to an existing test: only the ones this recording made.
        if (state.mode === 'insert') {
          const log = await copyLogFor(state.sessionId);
          if (alive) setDoneSteps(stepsForRows(rows, log).filter(x => x.matched).map(x => x.row));
        } else if (alive) setDoneSteps(rows);
      } catch { if (alive) setDoneSteps([]); }
    })();
    return () => { alive = false; };
  }, [step]);

  // The steps the recorded page kept in the clipboard's shape (content/index.js), for the
  // recording in storage only.
  async function copyLogFor(sessionId) {
    try { const log = await StorageService.get('copyableSteps'); return log && log.sessionId === sessionId ? (log.steps || []) : []; }
    catch { return []; }
  }
  // Copy: from the press of a button in this popup, so the clipboard accepts the write.
  async function copyRows(rows) {
    setError(''); setCopied('');
    if (!rows || !rows.length) return;
    try {
      const state = await StorageService.getSessionState();
      const chosen = stepsForRows(rows, await copyLogFor(state?.sessionId));
      const steps = chosen.map(x => x.step);
      const text = encodeSteps(steps, { url: steps[0].url || '', title: chosen.find(x => x.title)?.title || '' });
      await writeClipboard(text);
      setCopied(copiedMessage(steps));
    } catch (err) {
      setError(err?.message ? `Could not copy: ${err.message}` : 'Could not copy the step.');
    }
  }

  // "Run in this browser" opens its page in a new window (remembered; the dashboard's
  // "This browser" option follows the same setting).
  const [runInNewWindow, setRunInNewWindow] = useState(false);
  useEffect(() => { StorageService.getBrowserRunNewWindow().then(setRunInNewWindow).catch(() => {}); }, []);
  async function toggleRunInNewWindow(on) { setRunInNewWindow(on); await StorageService.setBrowserRunNewWindow(on).catch(() => {}); }
  // Replay speed for "Run in this browser": the service worker reads the stored choice.
  const [runSpeed, setRunSpeed] = useState('normal');
  useEffect(() => { StorageService.getBrowserRunSpeed().then(setRunSpeed).catch(() => {}); }, []);
  async function chooseRunSpeed(speed) { setRunSpeed(speed); await StorageService.setBrowserRunSpeed(speed).catch(() => {}); }

  // Until the first loadState settles the popup does not know whether a stored sign-in
  // still works; a skeleton avoids flashing the sign-in card at a signed-in user.
  const [booting, setBooting] = useState(true);
  // Signed in, and the server cannot be asked right now (busy, no connection): the line to show.
  const [serverBusy, setServerBusy] = useState('');
  useEffect(() => {
    if (!serverBusy) return undefined;
    const t = setInterval(() => { loadState().catch(() => {}); }, 4000);
    return () => clearInterval(t);
  }, [serverBusy]);
  useEffect(() => { loadState().catch(() => {}).finally(() => setBooting(false)); }, []);
  // The ✓ the service worker put on the toolbar icon after a sign-in has been seen now.
  useEffect(() => { chrome.runtime.sendMessage({ type: 'POPUP_OPENED' }).catch(() => {}); }, []);

  // Which site a recording would start on: the active tab. Shown in the hero, and Record
  // is off on pages that cannot be recorded (the browser's own, the store, Replayable's).
  useEffect(() => {
    if (step !== 'project' && step !== 'recording') return;
    let alive = true;
    (async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        const backend = await StorageService.getBackendUrl();
        const info = await StorageService.get('dashboardInfo');
        const page = recordablePage(tab?.url, { own: ownOrigins(backend, info?.backend === backend ? info.url : null) });
        if (alive) { setTabPage(page); setFavicon(page?.ok && /^(https?:|data:image\/)/.test(tab?.favIconUrl || '') ? tab.favIconUrl : null); }
      } catch { if (alive) setTabPage(null); }
    })();
    return () => { alive = false; };
  }, [step]);
  // Which project this website's tests go to: the one said before; else, on another website than the chosen
  // project's, Record asks once (a visitor recorded a second website into the first one’s project without
  // seeing it).
  const siteProject = tabPage?.ok ? projects.find(p => p.id === siteProjects[firstProjectName(tabPage.host)])
    || projectNamed(projects, tabPage.host) : null;
  useEffect(() => { if (siteProject) setSelectedProject(siteProject); }, [siteProject?.id, tabPage?.host]);
  const elsewhere = tabPage?.ok && !siteProject ? otherSite(selectedProject, tabPage.host) : null;

  // The saved test (the done view): where it would run now, read again every few seconds
  // (the desktop app comes online, a computer gets busy) so the line under Run stays true.
  useEffect(() => {
    if (step !== 'done') return;
    let alive = true;
    const load = async () => {
      const state = await StorageService.getSessionState().catch(() => null);
      const r = state?.sessionId ? await readRoute(state.sessionId) : null;
      if (alive) setRoute(r);
    };
    load();
    const t = setInterval(load, 5000);
    return () => { alive = false; clearInterval(t); };
  }, [step]);

  // A run in this browser is going: follow its progress (and its end) while the popup is open.
  useEffect(() => {
    if (!replay || step === 'recording') return;
    const t = setInterval(async () => {
      try { const s = await chrome.runtime.sendMessage({ type: 'GET_STATE' }); setReplay(s?.replay || null); if (!s?.replay) setTestsNonce(n => n + 1); } catch {}
    }, 1500);
    return () => clearInterval(t);
  }, [!!replay, step]);

  // The selected project's tests, for the recent list. A reload after a run keeps the rows
  // on screen until the new answer arrives; another project starts from the skeleton.
  const testsFor = useRef(null);
  useEffect(() => {
    if (step !== 'project' || !selectedProject) { setTests(null); testsFor.current = null; return; }
    let alive = true;
    if (testsFor.current !== selectedProject.id) { setTests(null); testsFor.current = selectedProject.id; }
    setTestsError('');
    SyncService.fetchSessions(selectedProject.id)
      .then(list => { if (alive) setTests(list); })
      .catch(err => { if (alive) { setTests([]); setTestsError(err.message || 'Could not load the tests'); } });
    return () => { alive = false; };
  }, [step, selectedProject?.id, testsNonce]);

  async function loadState() {
    const url = await StorageService.getBackendUrl();
    setBackendUrl(url);
    const key = await StorageService.getBackendApiKey();
    // Left by the service worker when it had to end a recording on its own.
    try {
      const left = await StorageService.get('recordingNotice');
      // Said for ten minutes: a note about a tab closed yesterday is not news today.
      if (left?.text) { if (Date.now() - (Number(left.at) || 0) < 10 * 60 * 1000) setNotice(left.text); await StorageService.remove('recordingNotice'); }
    } catch {}
    // A sign-in started from an earlier popup may still be waiting on the browser tab, or
    // may have failed while this popup was closed.
    try {
      const h = await chrome.runtime.sendMessage({ type: 'HANDOFF_STATUS' });
      setHandoff(h || null);
      if (h?.state === 'failed') setError(`Sign-in: ${h.error}`);
    } catch {}

    // Cross-check background service worker — storage alone can be stale after crashes or failed stops
    // `bgAnswered`: only an answer counts. A message that failed (the worker was waking
    // up) used to read as "not recording", and the stored recording was closed for it:
    // the next page then had no recorder and said nothing (usability review, 2026-12-06).
    let bgIsRecording = false; let bgAnswered = false;
    for (let attempt = 0; attempt < 3 && !bgAnswered; attempt++) {
      try {
        const bgState = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
        if (bgState && typeof bgState === 'object' && !bgState.error) {
          bgAnswered = true;
          bgIsRecording = bgState.isRecording === true;
          setReplay(bgState.replay || null);
          setPaused(!!bgState.isPaused);
        }
      } catch {}
      if (!bgAnswered) await new Promise(r => setTimeout(r, 250));
    }

    const state = await StorageService.getSessionState();
    if ((bgIsRecording || !bgAnswered) && (state.status === 'recording' || state.status === 'paused')) {
      if (state.title) setSessionTitle(state.title);
      setInserting(state.mode === 'insert');
      // A Stop that could not save left the recording open with steps still to send.
      setSaveFailed(state.unsentCount > 0 ? { unsent: state.unsentCount, auth: false } : null);
      setStep('recording');
      return;
    }
    if (bgAnswered && !bgIsRecording && (state.status === 'recording' || state.status === 'paused')) {
      // Stale storage state — background has already stopped; reset it
      await StorageService.setSessionState({ ...state, status: 'completed' });
    }
    // A stored credential that still works skips the sign-in screen.
    if (key) {
      try {
        await connectWith(url, key);
        setServerBusy('');
      } catch (err) {
        // Refused (expired or revoked): the sign-in screen. Anything else (a busy server,
        // no connection) is NOT "signed out": the person is told, and it is tried again.
        const status = Number(err && err.status) || null;
        if (status === 401 || status === 403) { setServerBusy(''); return; }
        setServerBusy(accountProblemText({ status, message: err?.message || '', online: typeof navigator === 'undefined' ? true : navigator.onLine !== false }));
      }
    }
  }

  // A non-JSON reply means nothing of ours is listening at that URL (on macOS, port 5000
  // belongs to AirPlay), so say that instead of surfacing a parser error.
  async function readJson(res, url) {
    const text = await res.text();
    try { return JSON.parse(text); }
    catch {
      throw new Error(SELF_HOSTING
        ? `No Replayable server at ${url} (HTTP ${res.status}). Check the server address; local setups often use port 5001.`
        : `Replayable did not answer as expected (HTTP ${res.status}). Try again in a moment.`);
    }
  }

  // An error from here carries `status`, so "refused" can be told from "busy".
  async function me(url, token) {
    // A header holds plain letters only: with others the request never leaves, and it read as "no connection".
    if (!/^[\x21-\x7e]+$/.test(String(token || ''))) throw Object.assign(new Error('That key does not work. Check that you copied all of it.'), { status: 401 });
    const res = await fetch(`${url}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
    let data;
    try { data = await readJson(res, url); } catch (err) { err.status = res.status; throw err; }
    if (!res.ok || !data.ok) { const err = new Error(data.error || `The server answered ${res.status}`); err.status = res.status; throw err; }
    return data;
  }

  // Development build: the server address and the API-key option. Production build: the
  // API-key option only, as the other way to sign in.
  function toggleAdvanced() {
    const next = !showAdvanced;
    setShowAdvanced(next);
    setError('');
    if (!SELF_HOSTING) setMode(next ? 'apikey' : 'account');
  }

  // Sign in through the dashboard: the service worker starts a hand-off and opens the
  // dashboard's /connect page in a tab; the user signs in there exactly as on the web
  // (password or single sign-on) and confirms the code. Chrome closes this popup when the tab
  // takes focus, so the worker does the polling and stores the token; the next popup
  // (or this one, if it survived) signs in through loadState().
  async function handleSignIn() {
    setError('');
    setBusy(true);
    const url = resolveBackend(backendUrl);
    try {
      const r = await chrome.runtime.sendMessage({ type: 'HANDOFF_START', backendUrl: url });
      if (r?.error) throw new Error(r.error);
      setHandoff({ code: r.code, state: 'waiting', error: null, connectUrl: r.connectUrl });
    } catch (err) {
      setError(isUnreachable(err) ? unreachableText(url) : err.message);
      if (SELF_HOSTING) setShowAdvanced(true);
    } finally {
      setBusy(false);
    }
  }

  // While a hand-off is waiting, watch the service worker; when it stores the token, connect.
  useEffect(() => {
    if (handoff?.state !== 'waiting') return;
    const timer = setInterval(async () => {
      try {
        const h = await chrome.runtime.sendMessage({ type: 'HANDOFF_STATUS' });
        if (!h) { setHandoff(null); return; }
        setHandoff(h);
        if (h.state === 'done') {
          const url = await StorageService.getBackendUrl();
          await connectWith(url, await StorageService.getBackendApiKey());
        } else if (h.state === 'failed') {
          setError(`Sign-in: ${h.error}`);
        }
      } catch {}
    }, 1500);
    return () => clearInterval(timer);
  }, [handoff?.state]);

  async function cancelSignIn() {
    try { await chrome.runtime.sendMessage({ type: 'HANDOFF_CANCEL' }); } catch {}
    setHandoff(null);
  }

  // Validate the credential, remember it, load projects, move on. The launcher opens on
  // the project last recorded into (or the first one), so Record is one press away.
  async function connectWith(url, token) {
    const info = await me(url, token);
    await StorageService.setBackendUrl(url);
    await StorageService.setBackendApiKey(token);
    setAccount({
      label: info.user?.email || 'Signed in with a key',
      orgName: info.org?.name || '',
      plan: info.org?.plan || null,
      orgId: info.org?.id || null,
      orgs: (info.orgs || []).map(o => ({ id: o.id, name: o.name })),
      type: info.type,
    });
    const projectList = await SyncService.fetchProjects();
    setProjects(projectList);
    const remembered = await StorageService.get(PROJECT_KEY).catch(() => null);
    setSiteProjects((await StorageService.get(SITE_PROJECTS_KEY).catch(() => null)) || {});
    setSelectedProject(prev => projectList.find(p => p.id === prev?.id) || projectList.find(p => p.id === remembered) || projectList[0] || null);
    const state = await StorageService.getSessionState();
    if (state?.status === 'unsaved') { setUnsaved({ unsent: state.unsentCount || 0 }); setStep('unsaved'); return; }
    // Stop was pressed on the page's toolbar a moment ago: this popup opens on "Test saved",
    // with its name, its steps and what to do next, as it does after its own Stop
    // (usability review, 2026-12-06: after Stop nothing said where the test went).
    const just = await StorageService.get('justSaved').catch(() => null);
    if (just?.sessionId) await StorageService.remove('justSaved').catch(() => {});
    if (just?.sessionId && just.sessionId === state?.sessionId && state.status === 'completed' && Date.now() - (Number(just.at) || 0) < 10 * 60 * 1000) {
      setInserting(!!just.inserted || state.mode === 'insert');
      setSessionTitle(state.title || '');
      setSavedCount(null); setRunState(null); setSaveFailed(null);
      setOpenedOnStop(just.opened || false);
      setStep('done');
      return;
    }
    setStep('project');
  }

  // Advanced: connect with an organization API key (no user, no organization switcher).
  async function handleConnect() {
    setError('');
    const url = resolveBackend(backendUrl);
    setBusy(true);
    try {
      if (!apiKey.trim()) throw new Error('Paste the key first');
      await connectWith(url, apiKey.trim());
    } catch (err) {
      setError(isUnreachable(err) ? unreachableText(url) : !apiKey.trim() ? 'Paste the key first.' : connectProblemText({ status: err.status || null, message: err.message }));
      setShowAdvanced(true);
    } finally {
      setBusy(false);
    }
  }

  // Where the dashboard lives for this backend: same host, the dashboard port in dev.
  function dashboardUrl(backend) {
    return derivedDashboardUrl(backend);
  }

  // The service worker opens dashboard pages: inside the desktop app when it is running on
  // this machine, otherwise in a new tab.
  async function openInDashboard(path) {
    try { await chrome.runtime.sendMessage({ type: 'OPEN_DASHBOARD_PATH', path }); }
    catch { const url = await StorageService.getBackendUrl(); const info = await StorageService.get('dashboardInfo'); chrome.tabs.create({ url: `${info?.backend === url.replace(/\/api$|\/$/, '') ? info.url : dashboardUrl(url)}${path}` }); }
  }
  async function openSessionInDashboard() {
    const state = await StorageService.getSessionState();
    if (state?.sessionId) await openInDashboard(`/sessions/${state.sessionId}`);
  }

  // Where a test would run if it were started now: the platform's own answer, the one the
  // dashboard shows (GET /api/run-route). null when it cannot be read.
  async function readRoute(sessionId) {
    try {
      const url = await StorageService.getBackendUrl();
      const token = await StorageService.getBackendApiKey();
      const res = await fetch(`${url}/api/run-route?sessionId=${encodeURIComponent(sessionId)}`, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) return null;
      const data = await res.json();
      return data?.ok && data.route ? data.route : null;
    } catch { return null; }
  }

  // The environments and rows of data a run in this browser may use, and the ones suggested
  // (GET /api/sessions/:id/browser-options). null when it cannot be read: the test's defaults apply.
  async function readBrowserOptions(sessionId, environmentId = null) {
    try {
      const url = await StorageService.getBackendUrl();
      const token = await StorageService.getBackendApiKey();
      const res = await fetch(`${url}/api/sessions/${encodeURIComponent(sessionId)}/browser-options${environmentId ? `?environmentId=${encodeURIComponent(environmentId)}` : ''}`, { headers: { Authorization: `Bearer ${token}` } });
      const data = res.ok ? await res.json() : null;
      return data?.ok ? data : null;
    } catch { return null; }
  }

  // Hands a test to the platform, which places it (a computer of the person's, a
  // teammate's, the cloud) and opens its results. → { queued } or { nowhere: true } when
  // the platform says nothing of the organization's can take it.
  async function startPlatformRun(sessionId) {
    const url = await StorageService.getBackendUrl();
    const token = await StorageService.getBackendApiKey();
    const res = await fetch(`${url}/api/sessions/${sessionId}/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ execution: 'auto', triggeredBy: 'extension' }),
    });
    const data = await readJson(res, url);
    if (!res.ok || !data.ok) {
      if (data.code === 'NO_WORKER') return { nowhere: true };
      throw new Error(data.error || `Could not start the run (${res.status})`);
    }
    await openInDashboard(`/runs/${data.run.id}/results`);
    return { queued: !!res.headers.get('X-QA-Queued-For') };
  }

  // The sites this person agreed a test may act on in this browser. Kept with the sign-in
  // it was given under: another account in the same browser is asked afresh.
  async function agreedRunSites() {
    try {
      const kept = await StorageService.get(RUN_SITES_KEY);
      const who = whoOf(await StorageService.getBackendApiKey().catch(() => null));
      return kept && kept.who && kept.who === who && Array.isArray(kept.hosts) ? kept.hosts.map(String) : [];
    } catch { return []; }
  }

  // Replay a test inside this Chrome (the site sees the user's own cookies, extensions and
  // headers). Results land in the dashboard like any other run.
  // `choice`: { environmentId, row } of RunChoices, or null for the test's own defaults.
  async function startBrowserRun(sessionId, choice = null) {
    const what = { sessionId, openResults: true, ...(choice ? { environmentId: choice.environmentId, row: choice.row, ...(typeof choice.clean === 'boolean' ? { clean: choice.clean } : {}) } : {}) };
    let r = await chrome.runtime.sendMessage({ type: 'START_BROWSER_RUN', ...what });
    if (r && r.needsConfirm) {
      // Asked once for each site, in this browser, for this sign-in: the same box before
      // every run was read once and clicked away ever after (independent review,
      // 2026-12-18). A test that acts on a site not agreed to yet asks again, naming all
      // of its sites. (A run a dashboard page starts asks every time: content/index.js.)
      const agreed = await agreedRunSites();
      if (r.changed || r.hosts.some(h => !agreed.includes(h))) {
        const ok = window.confirm(`Run this test in this browser?\n\nIt will open and act on:\n${r.hosts.map(h => '  • ' + h).join('\n')}\n\nThe test clicks and types as you, signed in as you on those sites, and sends screenshots of each step to Replayable.${r.forgets ? ` First you are signed out of ${r.forgets} in this browser.` : ''}\n\n${r.changed ? 'Its steps were changed since it last ran here.' : 'You are asked once for each site.'}`);
        if (!ok) return null;
        await StorageService.set(RUN_SITES_KEY, { who: whoOf(await StorageService.getBackendApiKey().catch(() => null)), hosts: [...new Set([...agreed, ...r.hosts])].slice(-200) }).catch(() => {});
      }
      r = await chrome.runtime.sendMessage({ type: 'START_BROWSER_RUN', ...what, confirmedHosts: r.hosts, confirmedVersion: r.version });
      if (r?.needsConfirm) throw new Error('The test was changed a moment ago. Look at its steps and run it again.');
    }
    if (!r || r.error) throw new Error(r?.error || 'Could not start');
    setReplay({ index: 0, total: r.total });
    return r;
  }

  // Runs a test where Replayable says (popupModel.js runPlan): the place is read at the
  // moment of the press, so a computer that came online since counts. This browser takes
  // it only when nothing else can, or when the person asked (`browser`).
  // → { where: 'computer' | 'cloud' | 'server' | 'browser', queued } or null (the person said no).
  async function startRun(sessionId, { browser = false, choice = null } = {}) {
    const plan = runPlan(browser ? null : await readRoute(sessionId), { preferBrowser: browser });
    if (plan.where !== 'browser') {
      const started = await startPlatformRun(sessionId);
      if (!started.nowhere) return { where: plan.where, queued: started.queued };
    }
    return (await startBrowserRun(sessionId, choice)) ? { where: 'browser' } : null;
  }

  // The recording just saved (the done view).
  async function runSaved() {
    setError('');
    setRunState('starting');
    try {
      const state = await StorageService.getSessionState();
      if (!state?.sessionId) throw new Error('There is no test to run yet');
      const r = await startRun(state.sessionId, { browser: preferBrowser, choice: runChoice });
      if (!r) { setRunState(null); return; }
      setRunWhere(r.where);
      setRunState(r.where === 'browser' ? 'browser' : r.queued ? 'queued' : 'started');
    } catch (err) {
      setRunState('error');
      setError(err.message);
    }
  }
  // A test of the recent list. A run in this browser shows its progress in the hero.
  async function runListedTest(test, choice = null) {
    setError(''); setNotice('');
    setRunningTest(test.id);
    try {
      // This browser takes it, and there is something to choose: asked first, as the dashboard does.
      if (!choice && runPlan(await readRoute(test.id)).where === 'browser') {
        const options = await readBrowserOptions(test.id);
        if (options && (options.environments.length || options.rows.length || options.clean?.advised)) { setRunChoice(null); setAsking({ id: test.id, options }); return; }
      }
      setAsking(null);
      const r = await startRun(test.id, { browser: !!choice, choice });
      if (r && r.where !== 'browser') setNotice(`“${test.title || 'Untitled test'}”: ${startedText(r.where, { queued: r.queued })}`);
    } catch (err) {
      setError(err.message);
    } finally { setRunningTest(null); }
  }

  async function handleSwitchOrg(orgId) {
    setError('');
    setMenu(null);
    if (orgId === account?.orgId) return;
    try {
      const url = await StorageService.getBackendUrl();
      const token = await StorageService.getBackendApiKey();
      const res = await fetch(`${url}/api/auth/switch-org`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ orgId }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Could not switch');
      setSelectedProject(null);
      await connectWith(url, data.token);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleSignOut() {
    setMenu(null);
    await StorageService.remove('backendApiKey');
    setAccount(null);
    setProjects([]);
    setSelectedProject(null);
    setStep('config');
  }

  function selectProject(project) {
    setSelectedProject(project || null);
    setMenu(null);
    if (project) { StorageService.set(PROJECT_KEY, project.id).catch(() => {}); rememberForSite(project); }
  }

  // Chosen by the person, or recorded into: this website's tests go there from now on.
  function rememberForSite(project) {
    if (!tabPage?.ok) return;
    setSiteProjects(prev => { const next = { ...prev, [firstProjectName(tabPage.host)]: project.id }; StorageService.set(SITE_PROJECTS_KEY, next).catch(() => {}); return next; });
  }

  // Inline "New project": created on the backend, added to the list and selected, so a
  // first recording never has to start on the dashboard.
  async function handleCreateProject(e) {
    e?.preventDefault?.();
    const name = newProjectName.trim();
    if (!name || creatingProject) return;
    setError(''); setCreatingProject(true);
    try {
      const project = await SyncService.createProject({ name });
      setProjects(prev => [project, ...prev.filter(p => p.id !== project.id)]);
      selectProject(project);
      setNewProjectName(''); setShowNewProject(false);
    } catch (err) {
      setError(err.code === 'CAP_REACHED' ? `${err.message} See Plan and usage on the dashboard.` : (err.message || 'Could not create the project'));
    } finally { setCreatingProject(false); }
  }

  // The service worker answers `{ error }` rather than throwing, so the answer is read:
  // "Recording" is shown only when the recorder really runs in the tab and Replayable has
  // the new test. On a failure the worker has already rolled its own state back. The name
  // is optional: an empty one becomes the site and the time.
  // An account with no project yet: the first Record creates one named after the site
  // (firstProjectName) and records into it, instead of asking for a name first.
  async function handleStartRecording(where = null) {
    if (elsewhere && !where && !busy && !replay) { setError(''); setAskWhere(true); return; }
    const autoProject = !selectedProject && projects.length === 0;
    if ((!selectedProject && !autoProject) || busy || replay || creatingProject) return;
    if (tabPage && !tabPage.ok) { setError(UNRECORDABLE_MESSAGE); return; }
    setError(''); setNotice('');
    setBusy(true);
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) throw new Error(UNRECORDABLE_MESSAGE);
      let project = selectedProject;
      if (autoProject || where === 'new') {
        try {
          project = await SyncService.createProject({ name: firstProjectName(tabPage?.host) });
        } catch (err) {
          throw new Error(err.code === 'CAP_REACHED' ? `${err.message} See Plan and usage on the dashboard.` : (err.message || 'Could not create a project for this test'));
        }
        setProjects(prev => [project, ...prev.filter(p => p.id !== project.id)]);
        selectProject(project);
      }
      const title = sessionTitle.trim() || defaultTitle(tabPage?.host);
      const r = await chrome.runtime.sendMessage({
        type: 'START_RECORDING',
        projectId: project.id,
        title,
        tabId: tab.id,
      });
      if (!r || r.error || r.ok === false) throw new Error(r?.error || 'The recording could not be started. Reload the page and try again.');
      selectProject(project); setAskWhere(false);
      setSessionTitle(title);
      setSaveFailed(null); setLiveSteps(null); setLiveCount(null); setPaused(false);
      setNotice('');   // what an earlier recording left to say is not said beside this one
      setStep('recording');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  // Pause / Undo do what the toolbar's buttons do (the toolbar and the badge follow).
  async function togglePause() {
    const next = !paused;
    setPaused(next);
    try { await chrome.runtime.sendMessage({ type: next ? 'PAUSE_RECORDING' : 'RESUME_RECORDING' }); }
    catch { setPaused(!next); }
  }
  async function undoLast() {
    if (undoing) return;
    setUndoing(true); setError('');
    try {
      const r = await chrome.runtime.sendMessage({ type: 'UNDO_LAST_STEP' });
      if (!r?.ok) throw new Error(r?.error || 'Could not undo');
      setLiveCount(c => (c ? c - 1 : c));
      setLiveSteps(s => (s ? s.slice(1) : s));
    } catch (err) {
      setError(/^(Nothing is being recorded|Nothing to undo) on this page$/.test(err.message) ? 'Undo works for steps on the page you are on. Remove older steps on the test’s page in the dashboard.' : err.message);
    } finally { setUndoing(false); }
  }

  // Stop, and "Retry save" after a Stop that could not save: the same request. When the
  // last steps cannot reach Replayable the recording stays open (`stillRecording`) and
  // this screen says so; "Saved" is shown only for a test that is saved.
  async function handleStop() {
    setBusy(true);
    setError('');
    try {
      const r = await chrome.runtime.sendMessage({ type: 'GET_CAPTURED_HEADERS' });
      setCapturedHeaders([...new Set(Object.values(r?.headersByHost || {}).flatMap(h => Object.keys(h)))]);
    } catch { setCapturedHeaders([]); }
    const stopped = await chrome.runtime.sendMessage({ type: 'STOP_RECORDING' }).catch(() => null);
    setBusy(false);
    if (!stopped || stopped.error) { setError(stopped?.error || 'The extension did not answer. Close this window and try again.'); return; }
    if (stopped.stillRecording) { setSaveFailed({ unsent: stopped.unsent || 0, auth: !!stopped.auth }); return; }
    const state = await StorageService.getSessionState();
    if (stopped.unsent > 0 || stopped.completed === false) {
      // No page left to keep the recording open in (its tab is gone): the steps wait in storage.
      setUnsaved({ unsent: stopped.unsent || 0 });
      setStep('unsaved');
      return;
    }
    setSaveFailed(null);
    setOpenedOnStop((stopped.opened?.beside ? 'beside' : stopped.opened?.where) || false);
    setSavedCount(liveCount ?? null);
    if (state?.title) setSessionTitle(state.title);
    setRunState(null);
    setStep('done');
  }

  // A test whose tab was closed before everything was saved: send what is stored.
  async function retryUnsaved() {
    setBusy(true); setError('');
    const r = await chrome.runtime.sendMessage({ type: 'RETRY_SAVE' }).catch(() => null);
    setBusy(false);
    if (!r || r.error) { setError(r?.error || 'The extension did not answer. Close this window and try again.'); return; }
    if (r.unsent > 0 || r.completed === false) { setUnsaved({ unsent: r.unsent || 0 }); setError('Still not saved. Check your connection and that you are signed in, then try again.'); return; }
    const state = await StorageService.getSessionState();
    setUnsaved(null); setNotice('');
    setOpenedOnStop((r.opened?.beside ? 'beside' : r.opened?.where) || false);
    setSavedCount(null);
    if (state?.title) setSessionTitle(state.title);
    setRunState(null);
    setStep('done');
  }
  async function discardUnsaved() {
    if (!window.confirm('Discard the steps that were not saved? The rest of the test stays in Replayable.')) return;
    const state = await StorageService.getSessionState();
    await StorageService.remove('pendingActions');
    await StorageService.setSessionState({ ...state, status: 'completed', unsentCount: 0 });
    setUnsaved(null); setError(''); setNotice('');
    setStep('project');
  }
  function recordAnother() { setError(''); setSavedCount(null); setRunState(null); setRunWhere(null); setRoute(undefined); setPreferBrowser(false); setSessionTitle(''); loadState(); }

  const banners = (
    <>
      {notice && <div className="banner banner-info" role="status"><Glyph name="info" /><span>{notice}</span><button type="button" className="banner-close" aria-label="Dismiss" onClick={() => setNotice('')}><Glyph name="close" /></button></div>}
      {copied && <div className="banner banner-success" role="status"><Glyph name="check" /><span>{copied}</span><button type="button" className="banner-close" aria-label="Dismiss" onClick={() => setCopied('')}><Glyph name="close" /></button></div>}
      {error && <div className="banner banner-error" role="alert"><Glyph name="alert" /><span>{error}</span><button type="button" className="banner-close" aria-label="Dismiss" onClick={() => setError('')}><Glyph name="close" /></button></div>}
    </>
  );

  // ── Loading ──
  if (booting) {
    return (
      <div className="popup qa-root" aria-busy="true" aria-label="Loading">
        <div className="topbar"><BrandMark /><span className="skeleton sk-switcher" /><span className="skeleton sk-avatar" /></div>
        <div className="hero hero-skeleton"><span className="skeleton sk-site" /><span className="skeleton sk-input" /><span className="skeleton sk-button" /></div>
        <div className="list-card"><span className="skeleton sk-row" /><span className="skeleton sk-row" /></div>
      </div>
    );
  }

  // ── Signed out: first run, the hand-off, the API key ──
  if (step === 'config' && serverBusy) {
    return (
      <div className="popup qa-root popup-signin">
        <div className="topbar topbar-plain"><BrandMark /><span className="wordmark">Replayable <span className="wordmark-sub">Recorder</span></span></div>
        {banners}
        <section className="hero hero-center" aria-labelledby="busy-title">
          <span className="hero-badge" aria-hidden="true"><span className="spinner" /></span>
          <h1 id="busy-title" className="hero-title">One moment</h1>
          <p className="hero-text" role="status" data-qa-server-busy>{serverBusy}</p>
          <button className="btn btn-secondary btn-block" onClick={() => loadState().catch(() => {})}>Try now</button>
        </section>
      </div>
    );
  }
  if (step === 'config') {
    const waiting = mode === 'account' && handoff?.state === 'waiting';
    return (
      <div className="popup qa-root popup-signin">
        <div className="topbar topbar-plain">
          <BrandMark />
          <span className="wordmark">Replayable <span className="wordmark-sub">Recorder</span></span>
        </div>
        {banners}
        {waiting && handoff.via === 'dashboard' ? (
          // Started by "Connect the recorder" on an Replayable page: that page approves it,
          // there is no code to compare here.
          <section className="hero hero-center" aria-labelledby="handoff-title">
            <span className="hero-badge" aria-hidden="true"><span className="spinner" /></span>
            <h1 id="handoff-title" className="hero-title">Connecting to Replayable</h1>
            <p className="hero-text">Finish on the Replayable page that asked to connect the recorder. This updates on its own.</p>
            <button className="btn-text" onClick={cancelSignIn}>Cancel</button>
          </section>
        ) : waiting ? (
          <section className="hero hero-center" aria-labelledby="handoff-title">
            <span className="hero-badge" aria-hidden="true"><span className="spinner" /></span>
            <h1 id="handoff-title" className="hero-title">Confirm in your browser</h1>
            <p className="hero-text">Finish signing in in the tab that just opened, then confirm this code there.</p>
            <div className="code-chip" aria-label={`Sign-in code ${handoff.code}`}>
              {String(handoff.code).split('').map((ch, i) => <span key={i} className={ch === '-' ? 'code-sep' : 'code-char'}>{ch}</span>)}
            </div>
            <button className="btn btn-secondary btn-block" onClick={() => handoff.connectUrl && chrome.tabs.create({ url: handoff.connectUrl })}>Open the sign-in page again <Glyph name="external" /></button>
            <button className="btn-text" onClick={cancelSignIn}>Cancel</button>
          </section>
        ) : (
          <section className="hero hero-intro" aria-labelledby="intro-title">
            <h1 id="intro-title" className="hero-title hero-title-lg">Turn a walk through your site into a test.</h1>
            <ol className="teach">
              <li><span className="teach-icon" aria-hidden="true"><Glyph name="cursor" /></span><span><strong>Click through</strong> your site as a user would.</span></li>
              <li><span className="teach-icon" aria-hidden="true"><Glyph name="check" /></span><span><strong>Add checks</strong> for what should be true.</span></li>
              <li><span className="teach-icon" aria-hidden="true"><Glyph name="play" /></span><span><strong>Replay it</strong> here or in the cloud, any time.</span></li>
            </ol>
            {mode === 'account' ? (
              <>
                <button className="btn btn-primary btn-lg btn-block" onClick={handleSignIn} disabled={busy}>
                  {busy ? <><span className="spinner spinner-on-brand" aria-hidden="true" />Opening…</> : 'Sign in or create a free account'}
                </button>
                <p className="hero-foot hero-foot-center">Opens Replayable in a new tab. Already use Replayable on the web? Use the same account.</p>
              </>
            ) : (
              <div className="step-title">Sign in with a key from your team</div>
            )}
          </section>
        )}

        {!waiting && (
          <div className="advanced">
            <button className="btn-text" onClick={toggleAdvanced} aria-expanded={showAdvanced}>
              {showAdvanced
                ? (SELF_HOSTING ? 'Hide advanced options' : 'Sign in with my account instead')
                : (SELF_HOSTING ? 'Advanced: server address or a key' : 'My team gave me a key to sign in with')}
            </button>
            {showAdvanced && (
              <div className="advanced-section">
                {SELF_HOSTING && (
                  <>
                    <div className="field">
                      <label htmlFor="server-address">Server address <span className="label-hint">(where your team's Replayable runs)</span></label>
                      <input id="server-address" className="input" value={backendUrl} onChange={e => setBackendUrl(e.target.value)} placeholder={DEFAULT_BACKEND} />
                    </div>
                    <label className="popup-check">
                      <input type="checkbox" checked={mode === 'apikey'} onChange={e => { setMode(e.target.checked ? 'apikey' : 'account'); setError(''); }} />
                      Sign in with a key from my team instead of my account
                    </label>
                  </>
                )}
                {mode === 'apikey' && (
                  <div className="field">
                    {!SELF_HOSTING && <label htmlFor="api-key">Your team's key <span className="label-hint">(an admin makes one on the dashboard: Settings, API keys)</span></label>}
                    <input id="api-key" className="input" value={apiKey} onChange={e => setApiKey(e.target.value)} aria-label="Your team’s key"
                      placeholder="qa_org_…" type="password" onKeyDown={e => { if (e.key === 'Enter') handleConnect(); }} />
                    <button className="btn btn-primary btn-block" onClick={handleConnect} disabled={busy}>
                      {busy ? 'Signing in…' : 'Sign in with this key'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // ── Recording: one focused view, controls like the toolbar's ──
  if (step === 'recording') {
    const count = liveCount ?? 0;
    const stateLabel = saveFailed ? 'Not saved yet' : notSaving ? 'Recording, not saving' : paused ? 'Paused' : inserting ? 'Adding steps' : 'Recording';
    return (
      <div className="popup qa-root popup-recording">
        <div className="topbar topbar-plain">
          <BrandMark />
          <span className="wordmark">Replayable <span className="wordmark-sub">Recorder</span></span>
          <button type="button" className="icon-btn topbar-end" onClick={openSessionInDashboard} aria-label="View steps in dashboard (new tab)" title="Opens this test in the dashboard in a new tab; it updates as you record"><Glyph name="external" /></button>
        </div>
        {banners}
        <section className={`rec-hero${saveFailed ? ' is-failed' : paused ? ' is-paused' : ''}`} aria-labelledby="rec-status">
          <div className="rec-status" id="rec-status" role="status" aria-live="polite">
            <span className="rec-dot" aria-hidden="true" />
            <span>{stateLabel}</span>
            <span className="rec-sep" aria-hidden="true">·</span>
            <span className="rec-count">{liveCount == null ? 'saving as you go' : `${count} ${count === 1 ? 'step' : 'steps'}`}</span>
          </div>
          <div className="rec-title" title={sessionTitle || undefined}>{sessionTitle || 'Untitled test'}</div>
          {tabPage?.ok && <div className="rec-site"><Favicon src={favicon} />{tabPage.host}</div>}
          {saveFailed && <p className="banner banner-warning" role="alert"><Glyph name="alert" /><span>{saveFailureText(saveFailed)}</span></p>}
          {!saveFailed && notSaving && <p className="banner banner-warning" role="alert" data-testid="not-saving"><Glyph name="alert" /><span>{notSaving.full}</span></p>}
        </section>

        <section className="list-card" aria-labelledby="live-head">
          <div className="list-head">
            <h2 id="live-head">Latest steps</h2>
            <button type="button" className="link" onClick={openSessionInDashboard} title="Opens this test in the dashboard in a new tab; it updates as you record">View steps in dashboard <span aria-hidden="true">↗</span></button>
          </div>
          {liveSteps && liveSteps.length > 0 ? (
            <ol className="live-steps" aria-live="polite">
              {liveSteps.map((entry, i) => {
                const a = entry.row;
                // In a person's words: "Type the saved password", never {{PASSWORD}}.
                const d = plainStepWords(a);
                const num = entry.n != null ? entry.n : Math.max(1, count - i);
                return (
                  <li key={a.id || i} className={`live-step${i === 0 ? ' is-newest' : ''}`}>
                    <span className="live-num">{num}</span>
                    {d.check && <span className="live-check" aria-label="Check"><Glyph name="check" /></span>}
                    <span className="live-verb">{d.verb}</span>
                    {d.detail && <span className="live-detail" title={d.detail}>{d.detail}</span>}
                    <button type="button" className="icon-btn live-copy" onClick={() => copyRows([a])} aria-label={`Copy step ${num}: ${d.verb}${d.detail ? ` ${d.detail}` : ''}`} title="Copy this step, to paste it into any test on the dashboard"><Glyph name="copy" /></button>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="list-empty">{paused ? 'Paused. Clicks and typing are not recorded until you resume.' : 'Click and type on the page. Each action appears here as a step.'}</p>
          )}
        </section>

        <div className="rec-controls" role="group" aria-label="Recording controls">
          <button type="button" className="btn btn-secondary btn-icon-label" onClick={togglePause} disabled={busy || !!saveFailed} aria-pressed={paused}>
            <Glyph name={paused ? 'play' : 'pause'} />{paused ? 'Resume' : 'Pause'}
          </button>
          <button type="button" className="btn btn-secondary btn-icon-label" onClick={undoLast} disabled={busy || undoing || !!saveFailed || !count} title="Removes the most recent step on this page from the test">
            <Glyph name="undo" />Undo
          </button>
          <button type="button" className="btn btn-danger btn-grow" onClick={handleStop} disabled={busy}>
            {busy ? <><span className="spinner spinner-on-brand" aria-hidden="true" />Saving…</> : saveFailed ? 'Retry save' : <><span className="stop-glyph" aria-hidden="true" />Stop and save</>}
          </button>
        </div>
        <p className="tip"><Glyph name="info" /><span>Use <strong>+ Add check</strong> in the toolbar on the page to say what should be true.</span></p>
        <label className="switch-row popup-switch" title="When the recording stops, the saved test opens on the dashboard in a new tab so you can review and run it.">
          <span className="option-label">Open the test on the dashboard when I stop</span>
          <input type="checkbox" role="switch" checked={openOnStop} onChange={e => toggleOpenOnStop(e.target.checked)} />
          <span className="switch-track" aria-hidden="true"><span className="switch-thumb" /></span>
        </label>
      </div>
    );
  }

  // ── Not fully saved ──
  if (step === 'unsaved') {
    return (
      <div className="popup qa-root">
        <div className="topbar topbar-plain"><BrandMark /><span className="wordmark">Replayable <span className="wordmark-sub">Recorder</span></span></div>
        {banners}
        <section className="result result-warning" aria-labelledby="unsaved-title">
          <span className="result-icon" aria-hidden="true"><Glyph name="alert" /></span>
          <h1 id="unsaved-title" className="result-title">This test is not fully saved</h1>
          <p className="result-text">{unsavedTestText(unsaved || {})}</p>
          <button className="btn btn-primary btn-lg btn-block" onClick={retryUnsaved} disabled={busy}>{busy ? 'Saving…' : 'Retry save'}</button>
          <button className="btn-text" onClick={discardUnsaved} disabled={busy}>Discard the unsaved steps</button>
        </section>
      </div>
    );
  }

  // ── Saved ──
  if (step === 'done') {
    // Where the saved test runs: the platform's answer, or this browser when the person asked.
    const plan = runPlan(route || null, { preferBrowser });
    const opened = openedOnStop === 'desktop' ? 'Opened in the desktop app' : openedOnStop === 'beside' ? 'Open in the tab next to your site' : openedOnStop === 'tab' ? 'Opened on the dashboard' : null;
    // The number the dashboard shows: the saved test's own steps, once they are read.
    const shownSaved = doneSteps && doneSteps.length ? doneSteps.length : savedCount;
    return (
      <div className="popup qa-root popup-done">
        <div className="topbar topbar-plain"><BrandMark /><span className="wordmark">Replayable <span className="wordmark-sub">Recorder</span></span></div>
        {banners}
        <section className="result" aria-labelledby="done-title">
          <div className="result-head" role="status">
            <span className="result-icon result-icon-success" aria-hidden="true"><Glyph name="check" /></span>
            <div className="result-head-text">
              <h1 id="done-title" className="result-title" data-qa-saved>{inserting ? 'Steps added' : 'Test saved'}{shownSaved != null ? <span className="result-count"> · {shownSaved} {shownSaved === 1 ? 'step' : 'steps'}</span> : null}</h1>
              <div className="result-sub" title={sessionTitle || undefined}>“{sessionTitle || 'Your test'}”</div>
              {opened && <div className="result-opened"><Glyph name="external" />{opened}</div>}
            </div>
          </div>
          <p className="result-text" data-qa-saved-next>{inserting ? 'They are in the test on the dashboard.' : SAVED_NEXT}</p>
          {capturedHeaders.length > 0 && (
            <p className="result-text">Your browser sends something extra to this site ({capturedHeaders.join(', ')}). It is saved to the project, so runs send it too.</p>
          )}
          {(runState === 'started' || runState === 'queued') && <p className="result-text" role="status">{startedText(runWhere, { queued: runState === 'queued' })}</p>}
          {runState === 'browser' && <p className="result-text" role="status">Running in a new {runInNewWindow ? 'window' : 'tab'} of this browser. Results open in the dashboard when it finishes.</p>}
          {/* The next thing most people do after a test is saved is record the next one: that is
              the filled button, and running this one sits under it (owner, 2026-12-18). It
              leads to the start screen, where the page to record is chosen. */}
          <button type="button" className="btn btn-primary btn-lg btn-block" onClick={recordAnother} data-qa-record-new><Glyph name="record" />Record a new test</button>
          <button className="btn btn-secondary btn-lg btn-block" onClick={runSaved} disabled={runState === 'starting'} title={plan.line || 'Replayable picks where it runs'} data-qa-run data-where={plan.where}>
            {runState === 'starting' ? <><span className="spinner" aria-hidden="true" />Starting…</> : <><Glyph name="play" />{runState === 'started' || runState === 'queued' || runState === 'browser' ? 'Run test again' : 'Run test'}</>}
          </button>
          {/* Where it will run, said instead of asked (the platform's choice). */}
          <p className="run-where" data-qa-run-where={plan.where}>{route === undefined && !preferBrowser ? 'Checking where this can run…' : plan.line || 'Replayable picks where it runs: a computer of yours when one is free, otherwise the cloud.'}</p>
          {plan.browserOffered && <button type="button" className="link run-where-link" onClick={() => setPreferBrowser(true)} data-qa-prefer-browser>Run it in this browser instead</button>}
          {preferBrowser && <button type="button" className="link run-where-link" onClick={() => setPreferBrowser(false)}>Let Replayable choose where it runs</button>}
          {plan.where === 'browser' && (
          <div className="run-options">
            <RunChoices read={async (env) => readBrowserOptions((await StorageService.getSessionState())?.sessionId, env)} onChoice={setRunChoice} />
            <div className="option-row" title="Slow pauses for a second after each step. Step by step waits for you to press Next step on the bar at the top of the page.">
              <span className="option-label" id="run-speed-label">Speed</span>
              <div className="segmented" role="radiogroup" aria-labelledby="run-speed-label" data-qa-run-speed data-value={runSpeed}>
                {REPLAY_SPEEDS.map(sp => (
                  <button key={sp} type="button" role="radio" aria-checked={runSpeed === sp} title={SPEED_LABELS[sp]}
                    className={`segmented-option${runSpeed === sp ? ' is-active' : ''}`} onClick={() => chooseRunSpeed(sp)}>{SPEED_SHORT[sp] || SPEED_LABELS[sp]}</button>
                ))}
              </div>
            </div>
            <label className="option-row popup-switch" title="Keeps the replay out of your tabs. Same cookies and extensions either way.">
              <span className="option-label">Open in a new window</span>
              <input type="checkbox" role="switch" checked={runInNewWindow} onChange={e => toggleRunInNewWindow(e.target.checked)} />
              <span className="switch-track" aria-hidden="true"><span className="switch-thumb" /></span>
            </label>
          </div>
          )}
        </section>
        <nav className="list-card action-list" aria-label="Copy steps of this test">
          <ActionRow icon="copy" label="Copy last step" sub={doneSteps == null ? 'Loading the steps…' : doneSteps.length ? stepLabel(stepsForRows(doneSteps.slice(-1))[0].step) : 'This test has no steps'}
            onClick={() => copyRows(doneSteps.slice(-1))} disabled={!doneSteps || !doneSteps.length} />
          <ActionRow icon="list" label="Copy steps…" sub="Choose steps to paste into another test" onClick={() => setPicking(p => !p)} disabled={!doneSteps || !doneSteps.length} expanded={picking} />
          {picking && doneSteps && (
            <div className="copy-picker" role="group" aria-label="Steps to copy">
              <div className="copy-picker-head">
                <span>{picked.size ? `${picked.size} selected` : 'Tick the steps to copy'}</span>
                <button type="button" className="link" onClick={() => setPicked(picked.size === Math.min(doneSteps.length, 50) ? new Set() : new Set(doneSteps.slice(0, 50).map(r => r.id)))}>{picked.size === Math.min(doneSteps.length, 50) ? 'Clear' : 'Select all'}</button>
              </div>
              <ol className="copy-picker-list">
                {doneSteps.map((r, i) => {
                  const d = plainStepWords(r);
                  const on = picked.has(r.id);
                  return (
                    <li key={r.id || i}>
                      <label className={`copy-pick${on ? ' is-on' : ''}`}>
                        <input type="checkbox" checked={on} disabled={!on && picked.size >= 50} onChange={e => setPicked(prev => { const next = new Set(prev); if (e.target.checked) next.add(r.id); else next.delete(r.id); return next; })} />
                        <span className="live-num">{r.sequence ?? i + 1}</span>
                        <span className="live-verb">{d.verb}</span>
                        {d.detail && <span className="live-detail" title={d.detail}>{d.detail}</span>}
                      </label>
                    </li>
                  );
                })}
              </ol>
              <button type="button" className="btn btn-primary btn-block" disabled={!picked.size} onClick={() => copyRows(doneSteps.filter(r => picked.has(r.id)))}>
                <Glyph name="copy" />{picked.size > 1 ? `Copy ${picked.size} steps` : 'Copy step'}
              </button>
            </div>
          )}
        </nav>
        <nav className="list-card action-list" aria-label="More for this test">
          <ActionRow icon="external" label="Open the test" sub="Review and edit the steps on the dashboard" onClick={openSessionInDashboard} external />
        </nav>
      </div>
    );
  }

  // ── Home (signed in): the launcher ──
  const noProjects = projects.length === 0;
  const canRecord = (!!selectedProject || noProjects) && !replay && !(tabPage && !tabPage.ok);
  // No project yet: Record makes one named after the site; "Use another name" shows the
  // inline form for a person who wants to name it themselves.
  const namingFirstProject = noProjects && showNewProject && menu !== 'switcher';
  return (
    <div className="popup qa-root popup-home">
      <header className="topbar">
        <BrandMark />
        <Switcher
          open={menu === 'switcher'} onOpenChange={(o) => { setMenu(o ? 'switcher' : null); if (!o) { setShowNewProject(false); setNewProjectName(''); } }}
          account={account} projects={projects} selected={selectedProject}
          onSelect={selectProject} onSwitchOrg={handleSwitchOrg}
          showNew={showNewProject} setShowNew={setShowNewProject}
          newName={newProjectName} setNewName={setNewProjectName} creating={creatingProject} onCreate={handleCreateProject}
        />
        {account && <AccountMenu open={menu === 'account'} onOpenChange={(o) => setMenu(o ? 'account' : null)} account={account} onSignOut={handleSignOut} onOpen={(p) => { setMenu(null); openInDashboard(p); }} />}
      </header>
      {banners}

      <section className={`hero hero-record${!canRecord ? ' is-disabled' : ''}`} aria-labelledby="hero-title">
        <div className="hero-site">
          {tabPage && !tabPage.ok ? (
            <span className="site-icon site-icon-blocked" aria-hidden="true"><Glyph name="ban" /></span>
          ) : <span className="site-icon"><Favicon src={favicon} /></span>}
          <div className="hero-site-text">
            <h1 id="hero-title" className="hero-title">Record this site</h1>
            <div className={`hero-host${tabPage && !tabPage.ok ? ' hero-host-blocked' : ''}`} title={tabPage?.host || undefined}>
              {tabPage?.ok ? tabPage.host : tabPage ? UNRECORDABLE_MESSAGE : 'The site in the current tab'}
            </div>
          </div>
        </div>
        {replay ? (
          <p className="banner banner-muted" role="status"><Glyph name="play" /><span>A test is running in another {runInNewWindow ? 'window' : 'tab'} (step {Math.min((replay.index || 0) + 1, replay.total || 1)} of {replay.total}). Results open in the dashboard; recording is available when it finishes.</span></p>
        ) : namingFirstProject ? (
          <form className="first-project" onSubmit={handleCreateProject}>
            <label htmlFor="new-project-name">Name the project your tests are saved in.</label>
            <div className="input-row">
              <input id="new-project-name" className="input" value={newProjectName} onChange={e => setNewProjectName(e.target.value)} placeholder={tabPage?.ok ? firstProjectName(tabPage.host) : 'e.g. Checkout'} autoFocus disabled={creatingProject} />
              <button type="submit" className="btn btn-primary" disabled={creatingProject || !newProjectName.trim()}>{creatingProject ? 'Creating…' : 'Create'}</button>
            </div>
            <button type="button" className="btn-text" onClick={() => { setShowNewProject(false); setNewProjectName(''); }} disabled={creatingProject}>Cancel</button>
          </form>
        ) : askWhere && elsewhere ? (
          <div className="first-project" role="group" aria-label="Where to save the tests of this website" data-qa-ask-where>
            <label>This is another website. Where do its tests go?</label>
            <button type="button" className="btn btn-primary btn-block" autoFocus disabled={busy} onClick={() => handleStartRecording('new')} data-qa-other-site>
              {busy ? 'Starting…' : `Record into a new project, ${elsewhere}`}
            </button>
            <button type="button" className="btn btn-secondary btn-block" disabled={busy} onClick={() => handleStartRecording('here')}>Record into {selectedProject.name}</button>
            <button type="button" className="btn-text" onClick={() => setAskWhere(false)} disabled={busy}>Cancel</button>
          </div>
        ) : (
          <div className="hero-compose">
            <label htmlFor="test-name" className="sr-only">Test name (optional)</label>
            <input id="test-name" className="input input-hero" value={sessionTitle} onChange={e => setSessionTitle(e.target.value)}
              placeholder="Name this test (optional)" autoFocus={canRecord} disabled={!canRecord}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleStartRecording(); } }} />
            <button className="btn btn-record" onClick={() => handleStartRecording()}
              title={tabPage && !tabPage.ok ? UNRECORDABLE_MESSAGE : 'Everything you click and type on this site becomes a step'}
              disabled={busy || !canRecord}>
              {busy ? <><span className="spinner spinner-on-brand" aria-hidden="true" />Starting…</> : <><span className="rec-glyph" aria-hidden="true" />Record<kbd aria-hidden="true">↵</kbd></>}
            </button>
          </div>
        )}
        {noProjects && !namingFirstProject && !replay && (
          <div className="hero-foot">
            <span>Saves to a new project{tabPage?.ok ? <>, <strong>{firstProjectName(tabPage.host)}</strong></> : null}</span>
            <button type="button" className="link" onClick={() => { setMenu(null); setShowNewProject(true); }} disabled={busy}>Use another name</button>
          </div>
        )}
        {selectedProject && !(askWhere && elsewhere) && (
          <div className="hero-foot">
            <span>{elsewhere ? 'Another website: Record asks where to save it' : <>Saves to <strong>{selectedProject.name}</strong></>}</span>
            {/* Said only when there is a design: "No Figma design linked" read as something
                missing to people who never use Figma (usability review, 2026-12-06). */}
            {figmaReady(selectedProject) && <span className="chip chip-success"><span className="chip-dot" aria-hidden="true" />Figma connected</span>}
          </div>
        )}
      </section>

      <nav className="list-card action-list" aria-label="More actions">
        <ActionRow icon="grid" label="Open dashboard" sub={selectedProject ? `${selectedProject.name}: tests and runs` : 'Projects, tests and runs'} onClick={() => openInDashboard(selectedProject ? `/projects/${selectedProject.id}/sessions` : '/projects')} external />
        <ActionRow icon="copy" label="Copy an element" sub={`To paste it into a step in Replayable${copyKeys ? ` (${copyKeys})` : ''}`} onClick={copyElement} disabled={!!replay || busy || (tabPage && !tabPage.ok)} />
      </nav>

      {selectedProject && (
        <section className="list-card recent" aria-labelledby="recent-head">
          <div className="list-head">
            <h2 id="recent-head">Recent in {selectedProject.name}</h2>
            {tests && tests.length > RECENT_LIMIT && <button type="button" className="link" onClick={() => openInDashboard(`/projects/${selectedProject.id}/sessions`)}>All {tests.length} <span aria-hidden="true">↗</span></button>}
          </div>
          {tests == null ? (
            <div className="recent-skeleton" aria-label="Loading tests"><span className="skeleton sk-row" /><span className="skeleton sk-row" /><span className="skeleton sk-row" /></div>
          ) : testsError ? (
            <p className="list-empty">{testsError}</p>
          ) : tests.length === 0 ? (
            <p className="list-empty">No tests here yet. Your first recording shows up in this list, ready to replay.</p>
          ) : (
            <ul className="test-list">
              {tests.slice(0, RECENT_LIMIT).map(t => {
                const row = testRow(t);
                const title = t.title || 'Untitled test';
                return (
                  <li key={t.id} className={`test-row${asking?.id === t.id ? ' is-asking' : ''}`}>
                    <button type="button" className="test-main" onClick={() => openInDashboard(`/sessions/${t.id}`)} title={`Open “${title}” in the dashboard`}>
                      <span className={`status-dot tone-${row.tone}`} aria-hidden="true" />
                      <span className="test-text">
                        <span className="test-title">{title}</span>
                        <span className="test-meta"><span className={`test-status tone-${row.tone}`}>{row.status}</span> · {row.meta}</span>
                      </span>
                    </button>
                    <button type="button" className="icon-btn test-run" onClick={() => runListedTest(t)} disabled={!!replay || runningTest != null || t.status === 'recording' || !Number(t.action_count)}
                      aria-label={`Run “${title}”`} title="Run test: on a computer of yours or in the cloud, and in this browser when neither can take it">
                      {runningTest === t.id ? <span className="spinner" aria-hidden="true" /> : <Glyph name="play" />}
                    </button>
                    {asking?.id === t.id && (
                      <div className="test-ask" role="group" aria-label={`Run “${title}” in this browser`} data-qa-run-ask>
                        <p className="test-ask-head">Runs in this browser</p>
                        <RunChoices first={asking.options} read={(env) => readBrowserOptions(t.id, env)} onChoice={setRunChoice} />
                        <div className="test-ask-end">
                          <button type="button" className="btn btn-secondary" onClick={() => setAsking(null)}>Cancel</button>
                          <button type="button" className="btn btn-primary" onClick={() => runListedTest(t, runChoice)} disabled={!runChoice || runningTest != null}><Glyph name="play" />Run test</button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* Low priority in the first-run flow: reachable, never the primary action. */}
      <button type="button" className="quiet-row" onClick={() => openInDashboard('/agent')} title="Opens the dashboard's AI agent in a new tab">
        <Glyph name="sparkle" /><span>Create a test with AI</span><span className="sr-only"> (opens in a new tab)</span><span aria-hidden="true">↗</span>
      </button>
    </div>
  );
}

// Which environment and which row of data a run in this browser uses: the dashboard's own two questions.
// Each is shown only when there is something to choose. `read(environmentId | null)` answers the server's
// options; `onChoice` gets { environmentId, row }, or null while they are being read.
function RunChoices({ first = null, read, onChoice }) {
  const [options, setOptions] = useState(first);
  const [reading, setReading] = useState(false);
  // "Start clean": on by itself for a test that signs in, until the person says otherwise.
  const [clean, setClean] = useState(null);
  const cleanSaid = useRef(null);
  const say = (o, row) => onChoice(o ? { environmentId: o.environmentId || 'none', row: row || 'none', ...(o.clean ? { clean: cleanSaid.current ?? !!o.clean.advised } : {}) } : null);
  const alive = useRef(true);
  const asked = useRef(0);
  async function load(environmentId) {
    const turn = ++asked.current;
    setReading(true); say(null);
    const o = await read(environmentId);
    if (!alive.current || turn !== asked.current) return;
    setReading(false);
    if (o) { setOptions(o); say(o, o.row); } else say(options, options?.row);
  }
  useEffect(() => {
    alive.current = true;
    if (first) say(first, first.row); else load(null);
    return () => { alive.current = false; };
  }, []);
  if (!options) return null;
  const sets = [...new Set(options.rows.map(r => r.dataset))];
  return (
    <>
      {options.environments.length > 0 && (
        <label className="option-row">
          <span className="option-label">Environment</span>
          <select className="run-select" value={options.environmentId || 'none'} disabled={reading} onChange={e => { setOptions({ ...options, environmentId: e.target.value === 'none' ? null : e.target.value }); load(e.target.value); }} data-qa-run-environment>
            {options.environments.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
            <option value="none">No environment</option>
          </select>
        </label>
      )}
      {options.rows.length > 0 && (
        <label className="option-row">
          <span className="option-label">Data</span>
          <select className="run-select" value={options.row || 'none'} disabled={reading} onChange={e => { const o = { ...options, row: e.target.value === 'none' ? null : e.target.value }; setOptions(o); say(o, o.row); }} data-qa-run-row>
            {sets.map(name => <optgroup key={name} label={name || 'Dataset'}>{options.rows.filter(r => r.dataset === name).map(r => <option key={r.id} value={r.id}>{r.identifier}{sets.length > 1 ? ` · ${name}` : ''}</option>)}</optgroup>)}
            <option value="none">No data: runs as recorded</option>
          </select>
        </label>
      )}
      {options.clean && (
        <>
          <label className="option-row popup-switch">
            <span className="option-label">Sign me out of {options.clean.host} first</span>
            <input type="checkbox" role="switch" checked={clean ?? !!options.clean.advised} disabled={reading} data-qa-clean
              onChange={e => { cleanSaid.current = e.target.checked; setClean(e.target.checked); say(options, options.row); }} />
            <span className="switch-track" aria-hidden="true"><span className="switch-thumb" /></span>
          </label>
          <p className="run-where">{(clean ?? !!options.clean.advised) ? 'This browser forgets the site before the run: your sign-in there and what is in the cart.' : 'This browser still remembers you from the recording: signed in, things in the cart.'}</p>
        </>
      )}
    </>
  );
}

// Short names for the speed control; the full sentence is its tooltip.
const SPEED_SHORT = { normal: 'Normal', slow: 'Slow', step: 'Step by step' };

// ── Menus: the workspace + project switcher and the account menu ──
// A menu button opens a list under the header. Arrow keys move between items, Home / End
// jump, Escape and Tab close it and give focus back to the button, a click outside closes it.
function useMenu(open, onOpenChange, triggerRef, menuRef) {
  useEffect(() => {
    if (!open) return;
    const items = () => [...(menuRef.current?.querySelectorAll('[role^="menuitem"]:not(:disabled)') || [])];
    const raf = requestAnimationFrame(() => { const it = items(); (it.find(i => i.getAttribute('aria-checked') === 'true') || it[0])?.focus(); });
    const close = (focus = true) => { onOpenChange(false); if (focus) triggerRef.current?.focus(); };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key === 'Tab') { close(false); return; }
      if (e.target instanceof HTMLInputElement) return;
      const it = items(); const i = it.indexOf(document.activeElement);
      const go = (n) => { e.preventDefault(); it[(n + it.length) % it.length]?.focus(); };
      if (e.key === 'ArrowDown') go(i + 1);
      else if (e.key === 'ArrowUp') go(i < 0 ? it.length - 1 : i - 1);
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(it.length - 1);
    };
    const onDown = (e) => { if (!menuRef.current?.contains(e.target) && !triggerRef.current?.contains(e.target)) close(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => { cancelAnimationFrame(raf); document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown); };
  }, [open]);
}

function Switcher({ open, onOpenChange, account, projects, selected, onSelect, onSwitchOrg, showNew, setShowNew, newName, setNewName, creating, onCreate }) {
  const triggerRef = useRef(null); const menuRef = useRef(null);
  useMenu(open, onOpenChange, triggerRef, menuRef);
  const orgs = account?.orgs || [];
  const orgName = account?.orgName || 'Workspace';
  return (
    <div className="switcher">
      <button ref={triggerRef} id="project-select" type="button" className={`switcher-btn${open ? ' is-open' : ''}`} aria-haspopup="menu" aria-expanded={open}
        aria-label={`Workspace ${orgName}, project ${selected?.name || 'none'}. Change`} onClick={() => onOpenChange(!open)}>
        <span className="switcher-org">{orgName}{account?.plan ? <span className="switcher-plan">{account.plan.replace('_', ' + ')}</span> : null}</span>
        <span className="switcher-project">{selected?.name || (projects.length ? 'Choose a project' : 'No projects yet')}<Chevron /></span>
      </button>
      {open && (
        <div ref={menuRef} className="menu menu-switcher" role="menu" aria-label="Workspace and project">
          {orgs.length > 1 && (
            <div className="menu-group" role="group" aria-label="Workspace">
              <div className="menu-label">Workspace</div>
              {orgs.map(o => (
                <button key={o.id} type="button" role="menuitemradio" aria-checked={o.id === account.orgId} className="menu-item" onClick={() => onSwitchOrg(o.id)}>
                  <span className="menu-avatar" aria-hidden="true">{(o.name || '?').charAt(0).toUpperCase()}</span>
                  <span className="menu-item-text">{o.name}</span>
                  {o.id === account.orgId && <Glyph name="check" />}
                </button>
              ))}
            </div>
          )}
          <div className="menu-group" role="group" aria-label="Project">
            <div className="menu-label">Projects{orgs.length <= 1 && account?.orgName ? ` in ${account.orgName}` : ''}</div>
            <div className="menu-scroll">
              {projects.map(p => (
                <button key={p.id} type="button" role="menuitemradio" aria-checked={p.id === selected?.id} className="menu-item" onClick={() => onSelect(p)} title={p.description || undefined}>
                  <span className={`menu-dot${figmaReady(p) ? ' has-figma' : ''}`} aria-hidden="true" />
                  <span className="menu-item-text">
                    <span>{p.name}</span>
                    {p.description && <span className="menu-item-sub">{p.description}</span>}
                  </span>
                  {p.id === selected?.id && <Glyph name="check" />}
                </button>
              ))}
            </div>
          </div>
          <div className="menu-sep" role="separator" />
          {showNew ? (
            <form className="menu-form" onSubmit={onCreate}>
              <label htmlFor="new-project-name">New project</label>
              <div className="input-row">
                <input id="new-project-name" className="input" value={newName} onChange={e => setNewName(e.target.value)} placeholder="e.g. Checkout" autoFocus disabled={creating} />
                <button type="submit" className="btn btn-primary" disabled={creating || !newName.trim()}>{creating ? 'Creating…' : 'Create'}</button>
              </div>
            </form>
          ) : (
            <button type="button" role="menuitem" className="menu-item menu-item-action" onClick={() => setShowNew(true)}>
              <span className="menu-plus" aria-hidden="true"><Glyph name="plus" /></span>
              <span className="menu-item-text">New project</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function AccountMenu({ open, onOpenChange, account, onSignOut, onOpen }) {
  const triggerRef = useRef(null); const menuRef = useRef(null);
  useMenu(open, onOpenChange, triggerRef, menuRef);
  const initial = (account.label || '?').trim().charAt(0).toUpperCase();
  return (
    <div className="account">
      <button ref={triggerRef} type="button" className={`avatar-btn${open ? ' is-open' : ''}`} aria-haspopup="menu" aria-expanded={open}
        aria-label={`Account: ${account.label}`} title={account.label} onClick={() => onOpenChange(!open)}>{initial}</button>
      {open && (
        <div ref={menuRef} className="menu menu-account" role="menu" aria-label="Account">
          <div className="menu-who">
            <span className="avatar" aria-hidden="true">{initial}</span>
            <span className="menu-who-text">
              <span className="menu-who-label" title={account.label}>{account.label}</span>
              {account.orgName && <span className="menu-item-sub">{account.orgName}{account.plan ? ` · ${account.plan.replace('_', ' + ')} plan` : ''}</span>}
            </span>
          </div>
          <div className="menu-sep" role="separator" />
          <button type="button" role="menuitem" className="menu-item" onClick={() => onOpen('/settings')}><Glyph name="gear" /><span className="menu-item-text">Settings</span><Glyph name="external" /></button>
          <button type="button" role="menuitem" className="menu-item" onClick={() => onOpen('/plan')}><Glyph name="grid" /><span className="menu-item-text">Plan and usage</span><Glyph name="external" /></button>
          <div className="menu-sep" role="separator" />
          <button type="button" role="menuitem" className="menu-item" onClick={onSignOut}><Glyph name="signout" /><span className="menu-item-text">Sign out</span></button>
        </div>
      )}
    </div>
  );
}

function ActionRow({ icon, label, sub, onClick, external, disabled, expanded }) {
  return (
    <button type="button" className="action-row" onClick={onClick} disabled={disabled} aria-expanded={expanded}>
      <span className="action-icon" aria-hidden="true"><Glyph name={icon} /></span>
      <span className="action-text">
        <span className="action-label">{label}</span>
        {sub && <span className="action-sub">{sub}</span>}
      </span>
      <span className="action-end" aria-hidden="true"><Glyph name={external ? 'external' : expanded != null ? (expanded ? 'chevronUp' : 'chevronDown') : 'chevronRight'} /></span>
      {external && <span className="sr-only"> (opens in a new tab)</span>}
    </button>
  );
}

// The brand mark from shared/design/brand/mark.svg, inlined so the popup needs no image
// request; its colours are set in popup.css from the tokens.
function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 64 64" aria-label="Replayable" role="img" focusable="false">
      <rect width="64" height="64" rx="16" />
      <path d="M44.3 21.7A16 16 0 1 0 47.5 36.1" fill="none" strokeWidth="5.5" strokeLinecap="round" />
      <path className="solid" d="M49.8 26.6L54 37.4 41.6 34z" strokeWidth="1.5" strokeLinejoin="round" />
      <path className="solid" d="M28.5 25v14l11-7z" strokeWidth="2.5" strokeLinejoin="round" />
    </svg>
  );
}

// The tab's own icon when it has one; a globe otherwise (or when it fails to load).
function Favicon({ src }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [src]);
  if (!src || broken) return <Glyph name="globe" />;
  return <img className="favicon" src={src} alt="" width="16" height="16" onError={() => setBroken(true)} />;
}

function Chevron() {
  return (
    <svg className="chevron" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="m4.5 6.5 3.5 3.5 3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// Small line icons (decorative; the text next to them, or the button's label, says it).
const GLYPHS = {
  info: <><circle cx="8" cy="8" r="6" /><path d="M8 7.2v3.6" /><path d="M8 5.2h.01" /></>,
  alert: <><path d="M8 2.5 14 13H2z" /><path d="M8 6.8v2.8" /><path d="M8 11.4h.01" /></>,
  check: <path d="m3.5 8.5 3 3 6-7" />,
  close: <><path d="m4.5 4.5 7 7" /><path d="m11.5 4.5-7 7" /></>,
  globe: <><circle cx="8" cy="8" r="5.5" /><path d="M2.5 8h11" /><path d="M8 2.5c1.6 1.6 2.3 3.4 2.3 5.5S9.6 11.9 8 13.5C6.4 11.9 5.7 10.1 5.7 8S6.4 4.1 8 2.5z" /></>,
  play: <path d="M5 3.6v8.8a.6.6 0 0 0 .9.5l7-4.4a.6.6 0 0 0 0-1L5.9 3.1a.6.6 0 0 0-.9.5z" fill="currentColor" stroke="none" />,
  pause: <><rect x="4.5" y="3.5" width="2.5" height="9" rx="0.8" fill="currentColor" stroke="none" /><rect x="9" y="3.5" width="2.5" height="9" rx="0.8" fill="currentColor" stroke="none" /></>,
  undo: <><path d="M5.5 4 2.5 7l3 3" /><path d="M2.8 7H10a3.5 3.5 0 0 1 0 7H7" /></>,
  external: <><path d="M9 3h4v4" /><path d="M13 3 7.5 8.5" /><path d="M11.5 9.5v2.7a.8.8 0 0 1-.8.8H3.8a.8.8 0 0 1-.8-.8V5.3a.8.8 0 0 1 .8-.8h2.7" /></>,
  chevronRight: <path d="m6.5 4.5 3.5 3.5-3.5 3.5" />,
  chevronDown: <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />,
  chevronUp: <path d="m4.5 9.5 3.5-3.5 3.5 3.5" />,
  copy: <><rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.4" /><path d="M10.5 5.5V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v5.5a1 1 0 0 0 1 1h1.5" /></>,
  list: <><path d="M6 4.5h7" /><path d="M6 8h7" /><path d="M6 11.5h7" /><path d="M3 4.5h.01" /><path d="M3 8h.01" /><path d="M3 11.5h.01" /></>,
  plus: <><path d="M8 3.5v9" /><path d="M3.5 8h9" /></>,
  ban: <><circle cx="8" cy="8" r="5.5" /><path d="m4.2 4.2 7.6 7.6" /></>,
  sparkle: <><path d="M7 2.5 8.2 6 11.5 7.2 8.2 8.4 7 12 5.8 8.4 2.5 7.2 5.8 6z" /><path d="M12 10.5v3" /><path d="M10.5 12h3" /></>,
  grid: <><rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="9" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="2.5" y="9" width="4.5" height="4.5" rx="1" /><rect x="9" y="9" width="4.5" height="4.5" rx="1" /></>,
  cloud: <path d="M4.5 12.5h7a2.5 2.5 0 0 0 .3-5A3.8 3.8 0 0 0 4.4 6.6 3 3 0 0 0 4.5 12.5z" />,
  record: <><circle cx="8" cy="8" r="5.5" /><circle cx="8" cy="8" r="2.2" fill="currentColor" stroke="none" /></>,
  cursor: <path d="M4 2.8 12.5 8l-3.7.9 2 3.9-1.5.7-2-3.9L4.5 12.3z" />,
  gear: <><circle cx="8" cy="8" r="2" /><path d="M8 2.5v1.6M8 11.9v1.6M2.5 8h1.6M11.9 8h1.6M4.1 4.1l1.1 1.1M10.8 10.8l1.1 1.1M4.1 11.9l1.1-1.1M10.8 5.2l1.1-1.1" /></>,
  signout: <><path d="M9.5 3H12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H9.5" /><path d="M7 5.5 4.5 8 7 10.5" /><path d="M4.5 8h6" /></>,
};
function Glyph({ name }) {
  return (
    <svg className={`glyph glyph-${name}`} viewBox="0 0 16 16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      {GLYPHS[name]}
    </svg>
  );
}

// The popup is an extension page, so navigator.clipboard works from a click; the copy
// command is the fallback for a browser that refuses it.
async function writeClipboard(text) {
  try { await navigator.clipboard.writeText(text); return; } catch { /* fall back */ }
  const box = document.createElement('textarea');
  box.value = text; box.setAttribute('readonly', ''); box.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
  document.body.appendChild(box); box.select();
  const ok = document.execCommand('copy');
  box.remove();
  if (!ok) throw new Error('the browser did not allow it');
}

const root = createRoot(document.getElementById('popup-root'));
root.render(<Popup />);
