// Pure helpers for the popup's launcher views (no chrome.*, no DOM), so they can be unit
// tested: how a recorded step reads in the live list, how a test's last run reads in the
// recent list, and the name a recording gets when the person did not type one.

// How a step reads lives in services/stepWords.js (mirrored in the dashboard); the popup
// keeps importing it from here.
export { ownStep, targetName, describeStep, plainStepWords } from '../services/stepWords.js';
import { noteOfRow, keptNotes } from '../services/keptSteps.js';

// The steps the saved test will have, numbered as the dashboard will number them, from
// the rows the platform has while the recording is still going on (it tidies them only
// when the recording is stopped: a click that just put the cursor in a field is not a
// step). The popup's "Latest steps" counted every row, so its numbers ran ahead of the
// dashboard's and skipped (usability review, 2026-12-06). → [{ row, n }], oldest first.
export function numberedSteps(actions = []) {
  const when = (a) => { const v = Number(a.capturedAt ?? a.captured_at); return Number.isFinite(v) && v > 0 ? v : (Date.parse(a.created_at || 0) || 0); };
  const arrived = (a) => Number(a.arrivalIndex ?? a.arrival_index) || 0;
  const rows = [...actions].map((a, i) => ({ a, i })).sort((x, y) => (when(x.a) - when(y.a)) || (arrived(x.a) - arrived(y.a)) || (x.i - y.i));
  const notes = rows.map(({ a }) => ({ ...noteOfRow(a), row: a }));
  return keptNotes(notes, { ordered: true }).map((n, k) => ({ row: n.row, n: k + 1 }));
}
// The newest `n` of them, newest first.
export function latestNumbered(actions = [], n = 4) {
  return numberedSteps(actions).slice(-n).reverse();
}

// The newest `n` steps, newest first. The backend lists by sequence, which restarts on
// every page load, so arrival (created_at, then id) is the order the person made them in.
export function latestSteps(actions = [], n = 4) {
  const at = (a) => Date.parse(a.created_at || a.capturedAt || 0) || 0;
  return [...actions].map((a, i) => ({ a, i })).sort((x, y) => (at(y.a) - at(x.a)) || (y.i - x.i)).slice(0, n).map(x => x.a);
}

// "2 min ago", "3 h ago", "yesterday", "Nov 3".
export function ago(iso, now = Date.now()) {
  const t = Date.parse(iso);
  if (!t) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 172800) return 'yesterday';
  return new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

// A row of GET /api/sessions?projectId= as the recent list shows it.
// tone: pass | fail | none (never ran to an end) | draft (still being recorded).
export function testRow(s = {}, now = Date.now()) {
  const steps = Number(s.action_count) || 0;
  const stepText = `${steps} ${steps === 1 ? 'step' : 'steps'}`;
  if (s.status === 'recording') return { tone: 'draft', status: 'Recording', meta: stepText };
  const run = s.last_run;
  if (!run) return { tone: 'none', status: 'Not run yet', meta: stepText };
  const passed = run.status === 'completed';
  return { tone: passed ? 'pass' : 'fail', status: passed ? 'Passed' : 'Failed', meta: `${stepText} · ${ago(run.at, now)}`.replace(/ · $/, '') };
}

// The name a recording gets when the person leaves the field empty: the site and when.
export function defaultTitle(host, date = new Date()) {
  const when = date.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return `${host || 'Recording'} · ${when}`;
}

// The project a first recording creates when the account has none: named after the site
// (host as the hero shows it, without a leading "www."), so Record works on the first
// press with no "name your first project" step. The name can be changed on the dashboard.
export function firstProjectName(host) {
  const h = String(host || '').trim().toLowerCase().replace(/^www\./, '');
  return h ? h.slice(0, 100) : 'My first project';
}

/** The project named after this website, or null: its tests go there without a question. */
export const projectNamed = (projects, host) => (projects || []).find(p => String(p.name).trim().toLowerCase() === firstProjectName(host)) || null;

// The chosen project is named after one website and the tab shows another: a second website silently landed
// in the first one's project. → null when nothing is odd (a project
// with a name of its own takes every site), else the name a project of this website would get.
const siteOf = (host) => firstProjectName(host).replace(/:\d+$/, '').split('.').slice(-2).join('.');
export function otherSite(selected, host) {
  const named = String(selected?.name || '').trim().toLowerCase();
  if (!host || !/^(localhost|[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,})(:\d+)?$/.test(named) || siteOf(named) === siteOf(host)) return null;
  return firstProjectName(host);
}

// Where a test runs is the platform's choice, the same for the popup as for the dashboard
// (GET /api/run-route; the rules are in the platform's backend/src/lib/runRoute.js): the
// person's own computer first, a teammate's, the cloud, and this browser only when none
// of those can take it, or when the person asks for it.
//   route          the answer ({ place: 'computer' | 'cloud' | 'none', reason, computer,
//                  waiting, computers }), or null when it could not be read (no
//                  connection, a server from before it)
//   preferBrowser  the person asked for this browser
// → { where, line, browserOffered }
//   where 'computer' | 'cloud'  the run is started on the platform, which places it
//   where 'browser'             the run is replayed in this browser
//   where 'server'              unknown here: the platform is asked to run it, and this
//                               browser takes it when the platform has nowhere to
//   line                        the sentence under the Run button
//   browserOffered              "Run it in this browser instead" makes sense
export function runPlan(route, { preferBrowser = false } = {}) {
  if (preferBrowser) return { where: 'browser', line: 'Runs in this browser, as you asked.', browserOffered: false };
  if (!route) return { where: 'server', line: '', browserOffered: true };
  const c = route.computer || null;
  const whose = !c ? '' : c.mine ? `your computer (${c.name})` : c.ownerName ? `${c.ownerName}'s computer (${c.name})` : c.name;
  if (route.place === 'computer' && c) {
    return { where: 'computer', browserOffered: true, line: route.waiting ? `Runs on ${whose} when it is free. It is running another test now.` : `Runs on ${whose}, in the background.` };
  }
  if (route.place === 'cloud') {
    if (route.reason === 'computers-busy' && c) return { where: 'cloud', browserOffered: true, line: `Runs on ${whose} or in the cloud, whichever is free first.` };
    if (route.reason === 'no-computer') return { where: 'cloud', browserOffered: true, line: 'It will run in our cloud, because the Replayable app for your computer is not open.' };
    return { where: 'cloud', browserOffered: true, line: 'Runs in the cloud.' };
  }
  // Nothing of the organization's can take it now: this browser is the place that is left.
  const why = route.reason === 'localhost' ? 'It opens a site on this computer, and the desktop app is not open here.'
    : route.reason === 'private-address' ? 'It opens a site on your own network, and no computer of yours is online.'
    : route.reason === 'credits' ? 'No computer of yours is online, and your cloud minutes are used up.'
    : Number(route.computers) === 0 ? 'No computer is connected yet.'
    : 'No computer of yours is online.';
  return { where: 'browser', browserOffered: false, line: `Runs in this browser. ${why} Open the Replayable desktop app to run tests in the background.` };
}

// What the popup says once a run has been handed to the platform.
export function startedText(where, { queued = false } = {}) {
  if (queued) return 'Queued. It runs as soon as a computer of yours is online.';
  if (where === 'computer') return 'Running on a computer of yours. Results open in the dashboard.';
  if (where === 'cloud') return 'Running in the cloud. Results open in the dashboard.';
  return 'Running now. Results open in the dashboard.';
}
