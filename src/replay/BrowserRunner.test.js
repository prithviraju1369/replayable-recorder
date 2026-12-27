import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBrowserRunner } from './BrowserRunner.js';

// A runner with every Chrome surface mocked. The job is a single short `wait` step so the
// replay loop finishes on its own without a page.
function harness({ newWindow }) {
  const calls = { tabsCreate: 0, windowsCreate: 0 };
  const store = { backendUrl: 'http://backend', backendApiKey: 'k' };
  const storage = {
    get: async (keys) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(k => [k, store[k]])),
    set: async (obj) => Object.assign(store, obj),
    remove: async (k) => { delete store[k]; },
  };
  const tabs = {
    create: async () => { calls.tabsCreate++; return { id: 11, windowId: 1 }; },
    query: async () => [{ id: 22, windowId: 2 }],
    get: async (id) => ({ id, windowId: id === 22 ? 2 : 1, status: 'complete' }),
    sendMessage: async () => ({ ok: true }),
    update: async () => {},
  };
  const windows = { create: async () => { calls.windowsCreate++; return { id: 2, tabs: [{ id: 22, windowId: 2 }] }; } };
  let finished;
  const done = new Promise(r => { finished = r; });
  const runner = createBrowserRunner({
    tabs, windows, storage,
    registerInterceptor: async () => {}, unregisterInterceptor: async () => {}, clearNetworkBuffer: async () => {},
    getNetworkLog: () => [], isRecording: () => false, captureScreenshot: async () => null,
    backendFetch: async ({ url }) => {
      if (url.endsWith('/run')) return { ok: true, status: 201, text: JSON.stringify({ ok: true, run: { id: 'r1', session_id: 's1' }, job: { runId: 'r1', actions: [{ id: 'a1', sequence: 1, action_type: 'wait', value: '1' }] } }) };
      return { ok: true, status: 200, text: '{"ok":true}' };
    },
    onProgress: (p) => { if (p.done) finished(p); },
  });
  return { runner, calls, done };
}

test('start: the run request says which recorder asks, so that the server can say a newer one is needed', async () => {
  const bodies = [];
  const make = (recorderVersion) => {
    let finished;
    const done = new Promise(r => { finished = r; });
    const runner = createBrowserRunner({
      tabs: { create: async () => ({ id: 11, windowId: 1 }), get: async (id) => ({ id, windowId: 1, status: 'complete' }), sendMessage: async () => ({ ok: true }), update: async () => {} },
      windows: {}, storage: { get: async () => ({ backendUrl: 'http://backend', backendApiKey: 'k' }), set: async () => {}, remove: async () => {} },
      registerInterceptor: async () => {}, unregisterInterceptor: async () => {}, clearNetworkBuffer: async () => {},
      getNetworkLog: () => [], isRecording: () => false, captureScreenshot: async () => null, ...(recorderVersion ? { recorderVersion } : {}),
      backendFetch: async ({ url, body }) => {
        if (url.endsWith('/run')) { bodies.push(JSON.parse(body)); return { ok: true, status: 201, text: JSON.stringify({ ok: true, run: { id: 'r1', session_id: 's1' }, job: { runId: 'r1', actions: [{ id: 'a1', sequence: 1, action_type: 'wait', value: '1' }] } }) }; }
        return { ok: true, status: 200, text: '{"ok":true}' };
      },
      onProgress: (p) => { if (p.done) finished(p); },
    });
    return { runner, done };
  };
  const a = make(() => '1.0.30');
  await a.runner.start({ sessionId: 's1' }); await a.done;
  // Without Chrome (or a manifest) it says none, as an older recorder does.
  const b = make(null);
  await b.runner.start({ sessionId: 's1' }); await b.done;
  assert.deepEqual(bodies.map(x => [x.execution, x.recorder]), [['browser', '1.0.30'], ['browser', undefined]]);
});

test('start: the run request says which time zone this browser is in, so that the days the run makes up are its days', async () => {
  const bodies = [];
  const make = (more) => {
    let finished;
    const done = new Promise(r => { finished = r; });
    const runner = createBrowserRunner({
      tabs: { create: async () => ({ id: 11, windowId: 1 }), get: async (id) => ({ id, windowId: 1, status: 'complete' }), sendMessage: async () => ({ ok: true }), update: async () => {} },
      windows: {}, storage: { get: async () => ({ backendUrl: 'http://backend', backendApiKey: 'k' }), set: async () => {}, remove: async () => {} },
      registerInterceptor: async () => {}, unregisterInterceptor: async () => {}, clearNetworkBuffer: async () => {},
      getNetworkLog: () => [], isRecording: () => false, captureScreenshot: async () => null, ...more,
      backendFetch: async ({ url, body }) => {
        if (url.endsWith('/run')) { bodies.push(JSON.parse(body)); return { ok: true, status: 201, text: JSON.stringify({ ok: true, run: { id: 'r1', session_id: 's1' }, job: { runId: 'r1', actions: [{ id: 'a1', sequence: 1, action_type: 'wait', value: '1' }] } }) }; }
        return { ok: true, status: 200, text: '{"ok":true}' };
      },
      onProgress: (p) => { if (p.done) finished(p); },
    });
    return { runner, done };
  };
  const a = make({ browserTimezone: () => 'Asia/Kolkata' });
  await a.runner.start({ sessionId: 's1' }); await a.done;
  // A browser that cannot say: none is sent, and the server counts the days as it did before.
  const b = make({ browserTimezone: () => null });
  await b.runner.start({ sessionId: 's1' }); await b.done;
  // By itself it says the zone the browser reads: the one this test runs in.
  const c = make({});
  await c.runner.start({ sessionId: 's1' }); await c.done;
  assert.deepEqual(bodies.map(x => x.timezone), ['Asia/Kolkata', undefined, Intl.DateTimeFormat().resolvedOptions().timeZone]);
  assert.ok(bodies.every(x => x.execution === 'browser'));
  // The row of data chosen goes along; 'none' is said as such; nothing chosen leaves it to the server.
  assert.ok(bodies.every(x => !('rows' in x) && !('datasets' in x)));
  for (const row of ['row-1', 'none']) { const d = make({}); await d.runner.start({ sessionId: 's1', environmentId: 'e1', row }); await d.done; }
  assert.deepEqual(bodies.slice(3).map(x => [x.environmentId, x.rows, x.datasets]), [['e1', ['row-1'], undefined], ['e1', undefined, []]]);
});

test('start: opens the replay page in a new window when asked, a tab otherwise', async () => {
  const a = harness({ newWindow: true });
  const r1 = await a.runner.start({ sessionId: 's1', newWindow: true });
  assert.equal(r1.tabId, 22);
  assert.deepEqual(a.calls, { tabsCreate: 0, windowsCreate: 1 });
  await a.done;

  const b = harness({ newWindow: false });
  const r2 = await b.runner.start({ sessionId: 's1' });
  assert.equal(r2.tabId, 11);
  assert.deepEqual(b.calls, { tabsCreate: 1, windowsCreate: 0 });
  await b.done;
});

// ── Accuracy fixes: one scripted run per test ────────────────────────────────────────────
import { ACTING_KEY, navigationSettleFor } from './BrowserRunner.js';
import { DIALOG_STORAGE_PREFIX } from './dialogs.js';

const FAST = { settle: 5, clickNavigation: 40, lightNavigation: 20, captureGap: 0, step: 1500, assert: 400, waitForUrl: 400, dialog: 200, newTab: 200, contentScript: 500, downloadSettle: 40, stillWanted: 25 };
// `page(message, env)` plays the content script: returns the answer or throws like a closed channel.
async function run(actions, { page = async () => ({ ok: true, selectorUsed: null }), tabUrl = 'https://app.test/', setup = () => {}, allowedHosts = undefined, expectStartError = false, apiFetch = undefined } = {}) {
  const store = { backendUrl: 'http://backend', backendApiKey: 'k' };
  const env = { store, results: [], statuses: [], sent: [], injected: [], tabUrl, tabStatus: 'complete', listeners: {}, removed: [], activated: [] };
  const storage = {
    get: async (keys) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(k => [k, store[k]])),
    set: async (obj) => { Object.assign(store, obj); },
    remove: async (keys) => { for (const k of Array.isArray(keys) ? keys : [keys]) delete store[k]; },
  };
  const tabs = {
    create: async () => ({ id: 11, windowId: 1 }),
    get: async (id) => ({ id, windowId: 1, status: env.tabStatus, url: env.tabUrl }),
    update: async (id, props) => { if (props.active) env.activated.push(id); if (props.url) { env.tabUrl = props.url; (env.loads ||= []).push(props.url); setTimeout(() => env.runner.noteNavigationCompleted(id), 2); } },
    reload: async (id) => { (env.loads ||= []).push(`reload ${env.tabUrl}`); setTimeout(() => env.runner.noteNavigationCompleted(id), 2); },
    goBack: async () => { const to = (env.back ||= []).pop(); if (!to) throw new Error('Cannot find a next page in history.'); (env.forward ||= []).push(env.tabUrl); env.tabUrl = to; },
    goForward: async () => { const to = (env.forward ||= []).pop(); if (!to) throw new Error('Cannot find a next page in history.'); (env.back ||= []).push(env.tabUrl); env.tabUrl = to; },
    remove: async (id) => { env.removed.push(id); },
    sendMessage: async (tabId, message) => {
      if (message.type === 'PING') { if (env.noContentScript) throw new Error('Could not establish connection. Receiving end does not exist.'); return { ok: true }; }
      // The run's end as the page hears it, with how many step results the server had by then.
      if (message.type === 'REPLAY_DONE') { if (env.pageDeafOnce) { env.pageDeafOnce = false; throw new Error('Could not establish connection. Receiving end does not exist.'); } (env.told ||= []).push({ stopped: !!message.stopped, failed: !!message.failed, failedStep: message.failedStep ?? null, total: message.total, resultsByThen: env.results.length }); return { ok: true }; }
      if (message.type !== 'REPLAY_STEP') return { ok: true };
      env.sent.push({ tabId, type: message.action.action_type, sequence: message.action.sequence, token: message.ctx.stepToken });
      return page(message, env);
    },
    onCreated: { addListener: (fn) => { env.listeners.created = fn; }, removeListener: () => {} },
    onRemoved: { addListener: (fn) => { env.listeners.removed = fn; }, removeListener: () => {} },
  };
  const scripting = { executeScript: async (o) => {
    // A move in the history, asked of the page: with nowhere to go nothing happens and nothing is said.
    if (typeof o.args?.[0] === 'boolean') { if (env.noScript) throw new Error('Cannot access contents of the page'); (env.byPage ||= []).push(o.args[0] ? 'forward' : 'back'); await (o.args[0] ? tabs.goForward() : tabs.goBack()).catch(() => {}); return; }
    env.injected.push({ tabId: o.target.tabId, world: o.world, answers: o.args[0], slot: o.args[1] }); await env.onInject?.(o, env); } };
  let finished; const done = new Promise(r => { finished = r; });
  setup(env);
  const runner = createBrowserRunner({
    tabs, windows: {}, storage, scripting, timeouts: FAST, ...(apiFetch ? { apiFetch } : {}),
    registerInterceptor: async () => {}, unregisterInterceptor: async () => {}, clearNetworkBuffer: async () => {},
    getNetworkLog: () => [], isRecording: () => false, captureScreenshot: async () => null,
    backendFetch: async ({ url, method, body }) => {
      if (url.endsWith('/run')) return { ok: true, status: 201, text: JSON.stringify({ ok: true, run: { id: 'r1' }, job: { runId: 'r1', projectId: 'p1', actions } }) };
      const no = (status, code) => ({ ok: false, status, text: JSON.stringify({ ok: false, code, error: code }) });
      // Stop pressed here: a server that knows it (`stopHere`), or one that does not (404, the default).
      if (url.endsWith('/stop')) { (env.stops ||= []).push(env.results.length); if (!env.stopHere) return no(404, 'NOT_FOUND'); env.stoppedThere = true; return { ok: true, status: 200, text: '{"ok":true,"stopped":1,"already":false}' }; }
      if (url.endsWith('/runs/r1')) return { ok: true, status: 200, text: JSON.stringify({ ok: true, run: { id: 'r1', stopped_at: env.stoppedThere ? '2026-12-27T10:00:00Z' : null } }) };
      if (env.stoppedThere && /\/(results|status)$/.test(url)) { env.refused = (env.refused || 0) + 1; return no(409, 'RUN_STOPPED'); }
      if (url.endsWith('/results')) env.results.push(JSON.parse(body).result);
      if (url.endsWith('/status') && method === 'PUT') env.statuses.push(JSON.parse(body).status);
      return { ok: true, status: 200, text: '{"ok":true}' };
    },
    onProgress: (p) => { if (p.done) finished(p); },
  });
  env.runner = runner;
  try { await runner.start({ sessionId: 's1', ...(allowedHosts ? { allowedHosts } : {}) }); }
  catch (err) { if (!expectStartError) throw err; env.startError = err.message; return env; }
  env.outcome = await done;
  return env;
}
let seq = 0;
const step = (o) => ({ id: `a${++seq}`, sequence: seq, value: null, url: null, ...o });
const closed = () => { throw new Error('A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received'); };
const summary = (env) => env.results.map(r => `${r.sequence}:${r.status}`);

test('an undefined variable fails its step without sending it to the page; every step reports exactly one result', async () => {
  seq = 0;
  const env = await run([
    step({ action_type: 'fill', locator_value_1: '#pw', value: '{{PASSWORD}}' }),
    step({ action_type: 'storage-snapshot', value: '{}' }),
    step({ action_type: 'assert-cookie', value: '{"name":"sid"}' }),
    step({ action_type: 'upload', locator_value_1: '#f', value: '{"files":[{"name":"a.pdf"}]}' }),
    step({ action_type: 'teleport' }),
    step({ action_type: 'assert-network-request', value: JSON.stringify({ urlPattern: '/api/{{TENANT}}/*' }) }),
  ], { page: async (m) => m.action.action_type === 'assert-cookie'
    ? { ok: true, skipped: true, selectorUsed: null, note: 'Not checked: cookie "sid" cannot be read from the page; cookie checks like this are not supported when running in this browser', visualComparison: { notChecked: { reason: 'cookie-not-readable', actionType: 'assert-cookie', where: 'browser' } } }
    : { ok: true, selectorUsed: '#f', warned: true, warning: 'A placeholder file was uploaded for "a.pdf"', visualComparison: { kind: 'upload', warnings: ['A placeholder file was uploaded for "a.pdf"'] } } });
  assert.deepEqual(summary(env), ['1:failed', '2:passed', '3:skipped', '4:warned', '5:failed', '6:failed']);
  assert.equal(env.results[0].errorMessage, 'Variable {{PASSWORD}} is not defined for this run');
  assert.deepEqual(env.sent.map(s => s.type), ['assert-cookie', 'upload'], 'the fill was never executed');
  assert.match(env.results[2].errorMessage, /not supported when running in this browser/);
  assert.deepEqual(env.results[2].visualComparison.notChecked.reason, 'cookie-not-readable');
  assert.match(env.results[3].errorMessage, /placeholder file/);
  assert.equal(env.results[4].errorMessage, 'Unknown action type: teleport');
  assert.equal(env.results[5].errorMessage, 'Variable {{TENANT}} is not defined for this run');
  assert.deepEqual(env.statuses, ['running', 'failed']);
});

test('a window that could not be made a phone\'s width: a design part not on the page after it is "not compared", not a failed step', async () => {
  seq = 0;
  const design = (name) => ({ kind: 'design', verdict: 'missing', design: { nodeName: name }, parts: [{ key: 'p1', label: 'the button “Menu”', found: false }] });
  const actions = [
    step({ action_type: 'browser', value: JSON.stringify({ do: 'windowSize', width: 390, height: 844 }) }),
    step({ action_type: 'visual-check', visual_check_data: { figmaFileKey: 'F', figmaNodeId: '1:10', parts: [{ key: 'p1', elementSelector: '#menu' }] } }),
    // A part that has become another element is a finding at any width.
    step({ action_type: 'visual-check', visual_check_data: { figmaFileKey: 'F', figmaNodeId: '1:11', parts: [{ key: 'p1', elementSelector: '#card' }] } }),
  ];
  const env = await run(actions, { page: async (m) => (m.action.sequence === 2
    ? { ok: false, selectorUsed: null, error: 'The button “Menu” was not found on the page, so it could not be compared with the design “Menu button”', visualComparison: design('Menu button') }
    : { ok: false, selectorUsed: null, error: 'The card is a different element now', visualComparison: { ...design('Card'), parts: [{ key: 'p1', label: 'the card', found: false, reason: 'The card is a different element now' }] } }) });
  assert.deepEqual(summary(env), ['1:warned', '2:warned', '3:failed']);
  assert.match(env.results[0].errorMessage, /could not be made 390 × 844 in your own browser/);
  const menu = env.results[1];
  assert.equal(menu.visualComparison.verdict, 'not-compared');
  assert.equal(menu.visualComparison.notCompared.code, 'window-size');
  assert.match(menu.errorMessage, /^The window could not be made 390 × 844 in your own browser\. The button “Menu” was not found on the page: it may only be shown on a narrower page\. So this design was not compared\. Run the test on a computer or in the cloud/);
  assert.equal(env.results[2].errorMessage, 'The card is a different element now');
  // With no window step before it, a missing part fails as it did.
  seq = 0;
  const plain = await run([actions[1]].map(a => ({ ...a, id: 'b1', sequence: 1 })), { page: async () => ({ ok: false, selectorUsed: null, error: 'The button “Menu” was not found on the page', visualComparison: design('Menu button') }) });
  assert.deepEqual(summary(plain), ['1:failed']);
});

test('a page that navigates under an assertion: the step is sent again to the new page instead of failing', async () => {
  seq = 0; let calls = 0;
  const env = await run([step({ action_type: 'assert-text-visible', value: 'Welcome' })], { page: async () => (++calls < 3 ? closed() : { ok: true, selectorUsed: 'text=Welcome' }) });
  assert.deepEqual(summary(env), ['1:passed']); assert.equal(env.sent.length, 3);
  assert.equal(new Set(env.sent.map(s => s.token)).size, 1, 'same step token on every send');
});

test('a click whose navigation closed the channel after it acted has passed, with the locator log it noted', async () => {
  seq = 0;
  const env = await run([step({ action_type: 'click', locator_value_1: '#buy' })], { page: async (m, e) => {
    e.store[ACTING_KEY] = { token: m.ctx.stepToken, selectorUsed: '#buy', locatorLog: { used: '#buy', index: 1 } };
    return closed();
  } });
  assert.deepEqual(summary(env), ['1:passed']); assert.equal(env.sent.length, 1, 'not clicked twice');
  assert.equal(env.results[0].selectorUsed, '#buy'); assert.equal(env.results[0].locatorLog.index, 1);
  assert.equal(env.store[ACTING_KEY], undefined, 'the note is cleaned up');
});

test('a click that had not acted yet is sent again; a stale note from another step does not count; it gives up within the step timeout', async () => {
  seq = 0; let calls = 0;
  const env = await run([step({ action_type: 'click', locator_value_1: '#buy' })], { page: async (m, e) => {
    if (++calls === 1) { e.store[ACTING_KEY] = { token: 'some-other-step', selectorUsed: '#x' }; return closed(); }
    return { ok: true, selectorUsed: '#buy' };
  } });
  assert.deepEqual(summary(env), ['1:passed']); assert.equal(env.sent.length, 2);
  seq = 0;
  const never = await run([step({ action_type: 'assert-element-visible', locator_value_1: '#x' })], { page: async () => closed() });
  assert.deepEqual(summary(never), ['1:failed']); assert.match(never.results[0].errorMessage, /kept navigating/);
  assert.ok(never.sent.length <= 5);
  // any other failure from the page is not retried
  seq = 0;
  const other = await run([step({ action_type: 'click', locator_value_1: '#x' })], { page: async () => { throw new Error('boom'); } });
  assert.equal(other.sent.length, 1); assert.equal(other.results[0].errorMessage, 'boom');
});

test('dialogs: the answers of the following dialog steps are armed in the page before the step; the dialog step checks what was seen', async () => {
  seq = 0;
  const dlg = (o) => step({ action_type: 'dialog', value: JSON.stringify({ promptText: null, message: 'Delete it?', ...o }) });
  const env = await run([step({ action_type: 'click', locator_value_1: '#del' }), dlg({ type: 'confirm', accepted: true }), step({ action_type: 'click', locator_value_1: '#other' }), dlg({ type: 'confirm', accepted: false }), dlg({ type: 'alert', accepted: true })], {
    page: async (m, e) => {
      const armedNow = e.injected.at(-1);
      if (m.action.sequence === 1) e.store[`${DIALOG_STORAGE_PREFIX}${armedNow.slot}`] = [{ type: 'confirm', message: 'Really?', accepted: true, armed: true, promptText: null }];
      if (m.action.sequence === 3) e.store[`${DIALOG_STORAGE_PREFIX}${armedNow.slot}`] = [{ type: 'alert', message: 'Oops', accepted: true, armed: true, promptText: null }];
      return { ok: true, selectorUsed: m.action.locator_value_1 };
    },
  });
  assert.deepEqual(summary(env), ['1:passed', '2:passed', '3:passed', '4:failed', '5:failed']);
  assert.equal(env.injected[0].world, 'MAIN');
  assert.deepEqual(env.injected[0].answers.map(a => [a.type, a.accepted]), [['confirm', true]], 'armed before step 1 was sent');
  assert.deepEqual(env.injected[1].answers.map(a => [a.type, a.accepted]), [['confirm', false], ['alert', true]]);
  assert.notEqual(env.injected[0].slot, env.injected[1].slot);
  assert.deepEqual(env.results[1].visualComparison, { kind: 'dialog', type: 'confirm', message: 'Really?', accepted: true, recordedMessage: 'Delete it?' });
  assert.equal(env.results[3].errorMessage, 'Expected a confirm dialog after the previous step, but an alert dialog appeared');
  assert.equal(env.results[4].errorMessage, 'Expected an alert dialog after the previous step, but none appeared');
  assert.ok(!Object.keys(env.store).some(k => k.startsWith(DIALOG_STORAGE_PREFIX)), 'slots are cleaned up');
});

test('wait-for-url and assert-url-contains read the tab URL and poll; failures use the contract message', async () => {
  seq = 0;
  const env = await run([
    step({ action_type: 'wait-for-url', value: '/orders/*', url: 'https://app.test/orders/123' }),
    step({ action_type: 'assert-url-contains', value: '/orders/' }),
    step({ action_type: 'wait-for-url', value: '/orders/*' }),
    step({ action_type: 'wait-for-url', value: '/checkout' }),
    step({ action_type: 'assert-url-contains', value: '/never' }),
  ], { tabUrl: 'https://app.test/login', setup: (e) => { setTimeout(() => { e.tabUrl = 'https://app.test/orders/123?x=1'; }, 150); } });
  assert.deepEqual(summary(env), ['1:passed', '2:passed', '3:passed', '4:failed', '5:failed']);
  assert.equal(env.results[0].selectorUsed, 'url:/orders/*');
  assert.ok(env.results[2].executionTimeMs < 150, 'already on the page: passes at once');
  assert.equal(env.results[3].errorMessage, 'Expected the previous step to lead to /checkout, but the page is on https://app.test/orders/123?x=1');
  assert.equal(env.results[4].errorMessage, 'URL "https://app.test/orders/123?x=1" does not contain "/never"');
  assert.equal(env.sent.length, 0, 'none of these needs the page');
});

test('switch-tab and close-tab follow the tabs the test opened, like the runner\'s context.pages()', async () => {
  seq = 0;
  const env = await run([
    step({ action_type: 'click', locator_value_1: '#open' }),
    step({ action_type: 'switch-tab', value: '{"to_tab_index":1}' }),
    step({ action_type: 'assert-text-visible', value: 'Popup' }),
    step({ action_type: 'close-tab', value: '{"tab_index":1}' }),
    step({ action_type: 'assert-text-visible', value: 'Home' }),
    step({ action_type: 'switch-tab', value: '{"to_tab_index":3}' }),
  ], { page: async (m, e) => { if (m.action.sequence === 1) e.listeners.created({ id: 42, openerTabId: 11, windowId: 1 }); return { ok: true, selectorUsed: null }; } });
  assert.deepEqual(summary(env), ['1:passed', '2:passed', '3:passed', '4:passed', '5:passed', '6:failed']);
  assert.deepEqual(env.sent.map(s => s.tabId), [11, 42, 11]);
  assert.deepEqual(env.removed, [42]); assert.deepEqual(env.activated, [42, 11]);
  assert.equal(env.results[5].errorMessage, 'There is no tab number 4 to switch to (open tabs: 1)');
});

test('navigationSettleFor matches the runner', () => {
  const s = (action_type, value) => navigationSettleFor({ action_type, value });
  assert.equal(s('click'), 'full'); assert.equal(s('press', 'Shift+Enter'), 'full'); assert.equal(s('press', 'Escape'), 'light');
  assert.equal(s('dblclick'), 'light'); assert.equal(s('check'), 'light'); assert.equal(s('hover'), null);
});

// ── A run stays on the sites the user agreed to ──────────────────────────────────────────
test('a click that takes the page to another site: nothing more is done or captured there', async () => {
  let shots = 0;
  const env = await run([step({ action_type: 'click', locator_value_1: '#link' }), step({ action_type: 'fill', locator_value_1: '#password', value: 'x' }), step({ action_type: 'assert-text-visible', value: 'Inbox' })], {
    allowedHosts: ['app.test'],
    page: async (message, e) => { if (message.action.action_type === 'click') e.tabUrl = 'https://mail.other.test/inbox'; return { ok: true, selectorUsed: '#link' }; },
  });
  assert.deepEqual(env.results.map(r => r.status), ['passed', 'failed', 'failed']);
  assert.deepEqual(env.sent.map(x => x.type), ['click'], 'the fill and the assertion were never sent to the other site');
  assert.match(env.results[1].errorMessage, /left the sites you agreed to.*mail\.other\.test/);
  assert.ok(env.results.every(r => !r.screenshotUrl), 'no screenshot of the other site');
});
test('a step that navigates outside the agreed sites is refused', async () => {
  const env = await run([step({ action_type: 'navigate', url: 'https://app.test/start' }), step({ action_type: 'navigate', url: 'https://bank.other.test/' })], { allowedHosts: ['app.test'], tabUrl: 'about:blank', expectStartError: true });
  assert.match(env.startError, /bank\.other\.test.*not among the sites you agreed to/);
  assert.deepEqual(env.statuses, ['failed'], 'the run is closed as failed and nothing was opened');
  assert.equal(env.sent.length, 0);
});
test('without a host list (older callers) only the scheme rule applies', async () => {
  const env = await run([step({ action_type: 'click', locator_value_1: '#a' })]);
  assert.deepEqual(env.results.map(r => r.status), ['passed']);
});

test('the page itself refuses a step that arrives on another site; a resend after a navigation is checked again', async () => {
  // the runner's check passes (tab still on app.test), but by the time the step arrives the page has moved
  const moved = await run([step({ action_type: 'fill', locator_value_1: '#q', value: 'secret' }), step({ action_type: 'click', locator_value_1: '#b' })], {
    allowedHosts: ['app.test'],
    page: async (message) => {
      assert.deepEqual(message.ctx.allowedHosts, ['app.test'], 'the page is told which sites are agreed');
      return { ok: false, offSite: true, host: 'evil.other.test', error: 'left' };
    },
  });
  assert.equal(moved.results[0].status, 'failed');
  assert.match(moved.results[0].errorMessage, /left the sites you agreed to.*evil\.other\.test/);
  // a step whose page navigates away under it: the resend is not delivered to the new site
  let calls = 0;
  const resend = await run([step({ action_type: 'assert-element-visible', locator_value_1: '#x' })], {
    allowedHosts: ['app.test'],
    page: async (message, e) => { calls++; e.tabUrl = 'https://other.test/landing'; closed(); },
  });
  assert.equal(calls, 1, 'sent once; not again after the tab left the agreed sites');
  assert.equal(resend.results[0].status, 'failed');
  assert.match(resend.results[0].errorMessage, /left the sites you agreed to/);
});

// ── Review fixes: the Stop button, and an outcome that says what happened ────────────────
test('the outcome names the first failed step; a passing run says so', async () => {
  seq = 0;
  const failing = await run([
    step({ action_type: 'click', locator_value_1: '#a' }),
    step({ action_type: 'click', locator_value_1: '#b' }),
    step({ action_type: 'click', locator_value_1: '#c' }),
  ], { page: async (m) => (m.action.sequence === 1 ? { ok: true, selectorUsed: '#a' } : { ok: false, error: `Element not found: ${m.action.locator_value_1}` }) });
  assert.equal(failing.outcome.failed, true);
  assert.equal(failing.outcome.failedStep, 2);
  assert.match(failing.outcome.error, /Element not found: #b/);
  seq = 0;
  const passing = await run([step({ action_type: 'click', locator_value_1: '#a' })]);
  assert.equal(passing.outcome.failed, false);
  assert.equal(passing.outcome.failedStep, undefined);
});

test('Stop during a step: that step fails with the reason, the rest are reported as not run, the run is failed', async () => {
  seq = 0;
  let release;
  const env = await run([
    step({ action_type: 'click', locator_value_1: '#a' }),
    step({ action_type: 'click', locator_value_1: '#slow' }),
    step({ action_type: 'fill', locator_value_1: '#c', value: 'x' }),
    step({ action_type: 'assert-text-visible', value: 'Done' }),
  ], { page: async (m, e) => {
    if (m.action.sequence !== 2) return { ok: true, selectorUsed: null };
    setTimeout(() => e.runner.stop(), 10);         // the user presses Stop while step 2 hangs
    await new Promise(r => { release = r; });
    return { ok: true, selectorUsed: null };
  } });
  release?.();
  assert.deepEqual(summary(env), ['1:passed', '2:failed', '3:skipped', '4:skipped']);
  assert.match(env.results[1].errorMessage, /You stopped the run/);
  assert.match(env.results[2].errorMessage, /Not run: you stopped the run/);
  assert.deepEqual(env.sent.map(s => s.sequence), [1, 2], 'nothing after the stop reaches the page');
  assert.deepEqual(env.statuses, ['running', 'failed']);
  assert.deepEqual(env.outcome.stopped, true);
  assert.equal(env.outcome.failed, true);
  assert.equal(env.outcome.failedStep, 2);
  assert.equal(env.outcome.error, 'You stopped the run');
  assert.equal(env.runner.isReplaying(), false);
});

// Owner, 2026-12-18: the bar said "Stopping the test…" for as long as it took to report every
// step that was left, one request each. The page hears the end first.
test('Stop: the page is told at once, before the steps that were left are reported, and only once', async () => {
  seq = 0;
  let release;
  const env = await run([
    step({ action_type: 'click', locator_value_1: '#a' }),
    step({ action_type: 'click', locator_value_1: '#slow' }),
    ...Array.from({ length: 30 }, (_, i) => step({ action_type: 'click', locator_value_1: `#later-${i}` })),
  ], { page: async (m, e) => {
    if (m.action.sequence !== 2) return { ok: true, selectorUsed: null };
    setTimeout(() => e.runner.stop(), 10);
    await new Promise(r => { release = r; });
    return { ok: true, selectorUsed: null };
  } });
  release?.();
  assert.equal(env.told.length, 1, 'the page is told the end once, not again when the run is closed');
  assert.deepEqual({ ...env.told[0], resultsByThen: undefined }, { stopped: true, failed: true, failedStep: 2, total: 32, resultsByThen: undefined });
  assert.equal(env.told[0].resultsByThen, 1, 'only the step that passed was reported by then');
  assert.equal(env.results.length, 32, 'every step is still reported');
  assert.deepEqual(env.results.map(r => r.sequence).sort((x, y) => x - y), Array.from({ length: 32 }, (_, i) => i + 1));
  assert.equal(env.results.filter(r => r.status === 'skipped').length, 30);
  assert.deepEqual(env.statuses, ['running', 'failed']);
});

test('Stop while the page cannot hear (it is loading): it is told again a moment later, still once', async () => {
  seq = 0;
  const env = await run([
    step({ action_type: 'wait', value: '4000' }),
    step({ action_type: 'click', locator_value_1: '#a' }),
  ], { setup: (e) => { e.pageDeafOnce = true; setTimeout(() => e.runner.stop(), 30); } });
  assert.equal(env.told.length, 1);
  assert.equal(env.told[0].stopped, true);
  assert.equal(env.results.length, 2);
});

test('a run that ends by itself tells the page once', async () => {
  seq = 0;
  const env = await run([step({ action_type: 'click', locator_value_1: '#a' })]);
  assert.equal(env.told.length, 1);
  assert.deepEqual({ stopped: env.told[0].stopped, failed: env.told[0].failed }, { stopped: false, failed: false });
});

test('Stop during a long wait ends the run without sitting the wait out', async () => {
  seq = 0;
  const started = Date.now();
  const env = await run([
    step({ action_type: 'wait', value: '4000' }),
    step({ action_type: 'click', locator_value_1: '#a' }),
  ], { setup: (e) => { setTimeout(() => e.runner.stop(), 30); } });
  assert.ok(Date.now() - started < 2000, 'did not wait the four seconds');
  assert.deepEqual(summary(env), ['1:failed', '2:skipped']);
  assert.deepEqual(env.sent, []);
  assert.equal(env.outcome.stopped, true);
});

test('Stop here, on a platform that knows it: one request ends the run, nothing more is sent', async () => {
  seq = 0;
  const env = await run([
    ...Array.from({ length: 32 }, () => step({ action_type: 'click', locator_value_1: '#a' })),
  ], { setup: (e) => { e.stopHere = true; }, page: async (m, e) => {
    if (m.action.sequence === 1) return { ok: true, selectorUsed: null };
    setTimeout(() => e.runner.stop(), 10);
    return new Promise(() => {});                  // step 2 hangs
  } });
  assert.deepEqual(summary(env), ['1:passed']);
  assert.deepEqual([env.stops.length, env.refused ?? 0, env.statuses], [1, 0, ['running']]);
  assert.deepEqual([env.outcome.stopped, env.outcome.error], [true, 'You stopped the run']);
  assert.equal(env.told.length, 1);
});

test('stopped on the platform: the run here ends, also in the middle of a long step, and says where it was stopped', async () => {
  seq = 0;
  const started = Date.now();
  const env = await run([step({ action_type: 'wait', value: '4000' }), step({ action_type: 'click', locator_value_1: '#a' })], { setup: (e) => { setTimeout(() => { e.stoppedThere = true; }, 30); } });
  assert.ok(Date.now() - started < 2000, 'did not wait the four seconds');
  assert.deepEqual([env.outcome.stopped, env.outcome.error, env.stops, env.refused ?? 0], [true, 'The run was stopped in Replayable', undefined, 0]);
  assert.deepEqual([env.sent.length, env.told.length, env.runner.isReplaying()], [0, 1, false]);
  // Between two steps, before it was asked: the refused result says it.
  seq = 0;
  const next = await run([step({ action_type: 'click', locator_value_1: '#a' }), step({ action_type: 'click', locator_value_1: '#b' })], { page: async (m, e) => { e.stoppedThere = true; return { ok: true, selectorUsed: null }; } });
  assert.deepEqual([next.sent.length, next.outcome.stopped, next.outcome.error], [1, true, 'The run was stopped in Replayable']);
});

test('stop with no run in progress does nothing', () => {
  const runner = createBrowserRunner({ tabs: {}, windows: {}, storage: { get: async () => ({}), set: async () => {}, remove: async () => {} }, registerInterceptor: async () => {}, unregisterInterceptor: async () => {}, clearNetworkBuffer: async () => {}, getNetworkLog: () => [], isRecording: () => false });
  assert.equal(runner.stop(), false);
});

test('"Go offline" is not done in the person\'s own browser: the step says so and the run goes on', async () => {
  seq = 0;
  const env = await run([
    step({ action_type: 'set-offline', value: 'on' }),
    step({ action_type: 'click', locator_value_1: '#retry' }),
    step({ action_type: 'set-offline', value: 'off' }),
  ], { page: async () => ({ ok: true, selectorUsed: '#retry' }) });
  assert.deepEqual(summary(env), ['1:skipped', '2:passed', '3:skipped']);
  assert.match(env.results[0].errorMessage, /^Not done in this run: a run in your own browser cannot take the browser offline/);
  assert.deepEqual(env.sent.map(s => s.type), ['click'], 'nothing about the network is sent to the page');
});

test('a download step: the next download the worker noticed; its size and content are said to be not checked here', async () => {
  seq = 0;
  const env = await run([
    step({ action_type: 'click', locator_value_1: '#export' }),
    step({ action_type: 'download', value: JSON.stringify({ fileName: 'orders-2026-11.csv', rules: [{ kind: 'name', op: 'matches', value: '^orders-\\d{4}-\\d{2}\\.csv$' }, { kind: 'size', op: 'notEmpty' }, { kind: 'text', op: 'contains', value: 'Total' }], timeoutMs: 1000 }) }),
    step({ action_type: 'click', locator_value_1: '#export' }),
    step({ action_type: 'download', value: JSON.stringify({ rules: [{ kind: 'name', op: 'equals', value: 'orders.csv' }], timeoutMs: 1000 }) }),
    step({ action_type: 'click', locator_value_1: '#nothing' }),
    step({ action_type: 'download', value: JSON.stringify({ rules: [], timeoutMs: 1000 }) }),
  ], {
    page: async (m, e) => {
      // What the service worker does when the click makes the browser download: a link first, then the server's answer with the name the browser uses.
      if (m.action.locator_value_1 === '#export') { e.runner.noteDownload({ fileName: 'export', via: 'link', url: 'https://app.test/export', at: Date.now() }); e.runner.noteDownload({ fileName: 'orders-2026-11.csv', via: 'response', url: 'https://app.test/export', at: Date.now() + 5 }); }
      return { ok: true, selectorUsed: m.action.locator_value_1 };
    },
  });
  assert.deepEqual(summary(env), ['1:passed', '2:warned', '3:passed', '4:failed', '5:passed', '6:failed']);
  assert.equal(env.results[1].visualComparison.fileName, 'orders-2026-11.csv', 'the two signs were one download, with the server\'s name');
  assert.match(env.results[1].errorMessage, /^A download started, but its size and its content could not be checked in a run in your own browser/);
  assert.equal(env.results[3].errorMessage, 'The downloaded file “orders-2026-11.csv”: its name should be “orders.csv” (it is “orders-2026-11.csv”)');
  assert.equal(env.results[5].errorMessage, 'No file was downloaded within 1 s of the previous step');
});


test('an API step: sent from here with the browser\'s sign-in, judged by the network rules, its value used by a later step', async () => {
  seq = 0;
  const sent = [];
  const answer = (status, body, headers = {}, url = null) => ({ status, url, headers: new Headers({ 'content-type': 'application/json', ...headers }), text: async () => JSON.stringify(body) });
  const apiFetch = async (url, init) => {
    sent.push({ url, method: init.method, credentials: init.credentials, body: init.body ?? null, type: init.headers['Content-Type'] ?? null });
    const u = new URL(url);
    if (u.pathname === '/api/orders' && init.method === 'POST') return answer(201, { id: 'A-1001', status: 'new', access_token: 'tok_live_123' }, {}, url);
    if (u.pathname === '/api/orders/A-1001') return answer(200, { id: 'A-1001', status: 'new' }, {}, url);
    if (u.pathname === '/api/boom') return answer(500, { error: 'on fire' }, {}, url);
    if (u.pathname === '/api/away') { assert.equal(init.redirect, 'manual', 'the browser is never left to follow a redirect by itself'); return { type: 'opaqueredirect', status: 0, url, headers: new Headers(), text: async () => '' }; }
    if (u.pathname === '/api/slow') throw Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' });
    return answer(404, {}, {}, url);
  };
  const env = await run([
    step({ action_type: 'api-call', value: JSON.stringify({ method: 'POST', url: '/api/orders', body: '{"sku":"A1"}', checks: [{ field: 'status', op: 'equals', value: '201' }, { field: 'responseBody', path: '$.access_token', op: 'exists' }], remember: [{ name: 'ORDER_ID', path: '$.id' }] }) }),
    step({ action_type: 'api-call', value: JSON.stringify({ method: 'GET', url: 'https://app.test/api/orders/{{ORDER_ID}}', as: 'plain', checks: [{ field: 'responseBody', path: '$.status', op: 'equals', value: 'new' }] }) }),
    step({ action_type: 'api-call', value: JSON.stringify({ method: 'GET', url: '/api/boom' }) }),
    step({ action_type: 'api-call', value: JSON.stringify({ method: 'GET', url: '/api/away' }) }),
    step({ action_type: 'api-call', value: JSON.stringify({ method: 'GET', url: '/api/slow', timeoutMs: 2000 }) }),
  ], { apiFetch, allowedHosts: ['app.test'] });
  assert.deepEqual(summary(env), ['1:passed', '2:passed', '3:failed', '4:failed', '5:failed']);
  assert.deepEqual(sent.slice(0, 2), [
    { url: 'https://app.test/api/orders', method: 'POST', credentials: 'include', body: '{"sku":"A1"}', type: 'application/json' },
    { url: 'https://app.test/api/orders/A-1001', method: 'GET', credentials: 'omit', body: null, type: null },
  ], 'an address on the page\'s own site is that site\'s; the remembered id is in the next call');
  const first = env.results[0].visualComparison;
  assert.deepEqual([first.kind, first.api, first.matched[0].status, first.rememberedNames], ['network', true, 201, ['ORDER_ID']]);
  assert.equal(JSON.stringify(env.results[0]).includes('tok_live_123'), false, 'a token in the answer is not reported');
  assert.equal(env.results[2].errorMessage, 'The call GET /api/boom answered 500: its status should be less than 400 (it is 500)');
  assert.match(env.results[3].errorMessage, /^The call GET \/api\/away was answered with a redirect, which a run in your own browser does not follow/);
  assert.equal(sent.every(s => new URL(s.url).host === 'app.test'), true, 'nothing left the site the person agreed to');
  assert.equal(env.results[4].errorMessage, 'The call GET /api/slow got no answer: no answer within 2 s');
});

test('an API step that names a site the person did not agree to: the run does not start, and nothing is sent', async () => {
  seq = 0;
  const sent = [];
  const env = await run([
    step({ action_type: 'api-call', value: JSON.stringify({ method: 'GET', url: 'https://other.test/api' }) }),
  ], { apiFetch: async (url) => { sent.push(url); return { status: 200, url, headers: new Headers(), text: async () => '{}' }; }, allowedHosts: ['app.test'], expectStartError: true });
  assert.match(env.startError, /would open other\.test, which was not among the sites you agreed to/);
  assert.deepEqual(sent, []);
});


test('a step another test brought into the run says so on its result', async () => {
  seq = 0;
  const from = { id: '22222222-2222-4222-8222-222222222222', title: 'Sign in', at: 2 };
  const env = await run([
    step({ action_type: 'click', locator_value_1: '#a' }),
    step({ action_type: 'click', locator_value_1: '#b', from_test: from }),
    step({ action_type: 'click', locator_value_1: '#c' }),
  ], { page: async (m) => ({ ok: true, selectorUsed: m.action.locator_value_1 }) });
  assert.deepEqual(summary(env), ['1:passed', '2:passed', '3:passed']);
  assert.deepEqual(env.results.map(r => r.fromTest ?? null), [null, from, null]);
});


test('an API step in this browser: what a rule read is shown only for fields the reader names, never a credential', async () => {
  seq = 0;
  const body = { user: 'ana', session: { id: 's1', secret: 'hunter2' }, items: [{ name: 'Linen shirt', api_key: 'k_live' }, { name: 'Wool scarf' }] };
  const apiFetch = async (url) => ({ status: 200, url, headers: new Headers({ 'content-type': 'application/json' }), text: async () => JSON.stringify(body) });
  const env = await run([
    step({ action_type: 'api-call', value: JSON.stringify({ method: 'GET', url: '/api/me', checks: [
      { field: 'responseBody', path: '$.items[*].name', op: 'exists' },
      { field: 'responseBody', path: '$.session[*]', op: 'exists' },
      { field: 'responseBody', path: '$..secret', op: 'exists' },
      { field: 'responseBody', path: '$.items[*]', op: 'exists' },
      { field: 'responseBody', path: '$.user', op: 'equals', value: 'ana' },
    ] }) }),
  ], { apiFetch });
  assert.deepEqual(summary(env), ['1:passed']);
  const shown = env.results[0].visualComparison.checkResults.map(r => r.actual);
  assert.equal(shown[0], '["Linen shirt","Wool scarf"]');
  assert.deepEqual(shown.slice(1, 3), ['«redacted»', '«redacted»']);
  assert.match(shown[3], /Wool scarf/);
  assert.equal(shown[4], 'ana');
  assert.equal(/hunter2|k_live/.test(JSON.stringify(env.results[0])), false);
});


test('"Force a server\'s answer" is not done in the person\'s own browser: the step says so and the run goes on', async () => {
  seq = 0;
  const env = await run([
    step({ action_type: 'force-response', value: JSON.stringify({ urlPattern: '/api/orders*', status: 503, body: '{}' }) }),
    step({ action_type: 'click', locator_value_1: '#load' }),
  ], { page: async () => ({ ok: true, selectorUsed: '#load' }) });
  assert.deepEqual(summary(env), ['1:skipped', '2:passed']);
  assert.match(env.results[0].errorMessage, /^Not done in this run: a run in your own browser does not change what a server answers/);
});


test('a step that is turned off is left out: never sent to the page, reported as left out with no screenshot, and the run passes', async () => {
  seq = 0;
  const env = await run([
    step({ action_type: 'click', locator_value_1: '#a' }),
    step({ action_type: 'assert-text-visible', value: 'This is not on the page', turned_off: true }),
    step({ action_type: 'click', locator_value_1: '#b' }),
  ], { page: async (m) => (m.action.action_type === 'assert-text-visible' ? { ok: false, error: 'The text “This is not on the page” was not on the page (waited 5 s)' } : { ok: true, selectorUsed: m.action.locator_value_1 }) });
  assert.deepEqual(summary(env), ['1:passed', '2:skipped', '3:passed']);
  assert.deepEqual(env.sent.map(s => s.sequence), [1, 3]);
  const off = env.results[1];
  assert.equal(off.errorMessage, 'Step 2 is turned off: left out');
  assert.deepEqual(off.visualComparison, { kind: 'off', skipped: true });
  assert.equal(off.screenshot == null && off.screenshotBase64 == null, true);
  assert.equal(env.statuses.at(-1), 'completed'); assert.equal(env.outcome.failed, false);
  // Switched on again, the same step runs and fails.
  seq = 0;
  const on = await run([step({ action_type: 'assert-text-visible', value: 'This is not on the page', turned_off: false })], { page: async () => ({ ok: false, error: 'The text “This is not on the page” was not on the page (waited 5 s)' }) });
  assert.deepEqual(summary(on), ['1:failed']);
});

test('"Looks the same as last time" is not compared in a browser: the step says so and the run goes on', async () => {
  seq = 0;
  const env = await run([
    step({ action_type: 'assert-looks-same', locator_value_1: '#card', value: JSON.stringify({ target: 'the card', ignore: ['#clock'] }) }),
    step({ action_type: 'click', locator_value_1: '#a' }),
  ], { page: async () => ({ ok: true, selectorUsed: '#a' }) });
  assert.deepEqual(summary(env), ['1:skipped', '2:passed']);
  assert.match(env.results[0].errorMessage, /^Not compared in this run: a run in your own browser takes no screenshot to compare/);
});

test('"Wait for an email" is not done in a browser: the step says so and the run goes on', async () => {
  seq = 0;
  const env = await run([
    step({ action_type: 'email', value: JSON.stringify({ mailbox: 'imaps://qa@shop.test:pw@imap.shop.test', to: 'qa+1@shop.test', remember: [{ name: 'CODE', from: 'body', pattern: '\\d{6}' }] }) }),
    step({ action_type: 'click', locator_value_1: '#a' }),
  ], { page: async () => ({ ok: true, selectorUsed: '#a' }) });
  assert.deepEqual(summary(env), ['1:skipped', '2:passed']);
  assert.match(env.results[0].errorMessage, /^Not done in this run: a browser cannot read a mailbox/);
});

test('"Check the database" is not done in a browser: the step says so and the run goes on', async () => {
  seq = 0;
  const env = await run([
    step({ action_type: 'db-query', value: JSON.stringify({ connection: 'postgres://app:pw@db.app.test/x', query: 'select 1' }) }),
    step({ action_type: 'click', locator_value_1: '#a' }),
  ], { page: async () => ({ ok: true, selectorUsed: '#a' }) });
  assert.deepEqual(summary(env), ['1:skipped', '2:passed']);
  assert.match(env.results[0].errorMessage, /^Not done in this run: a browser cannot reach a database/);
});


test('blocks in this browser: a condition decides whether its steps run; "repeat while" ends at the first round that does not hold; each step says its round', async () => {
  seq = 0;
  const cond = (key, extra = {}) => step({ action_type: 'condition', locator_value_1: '#more', value: JSON.stringify({ key, when: 'shown', kind: 'while', ...extra }) });
  let looks = 0;
  const env = await run([
    cond('c1', { round: 1, of: 3 }), step({ action_type: 'click', locator_value_1: '#more', when_keys: ['c1'], in_block: { at: 1, kind: 'while', n: 1, of: 3 } }),
    { ...cond('c2', { round: 2, of: 3 }), when_keys: ['c1'] }, step({ action_type: 'click', locator_value_1: '#more', when_keys: ['c2'], in_block: { at: 1, kind: 'while', n: 2, of: 3 } }),
    { ...cond('c3', { round: 3, of: 3 }), when_keys: ['c2'] }, step({ action_type: 'click', locator_value_1: '#more', when_keys: ['c3'] }),
    step({ action_type: 'click', locator_value_1: '#done' }),
  ], { page: async (m) => {
    // The button is there for the first look only.
    if (m.action.action_type === 'condition') { looks++; const holds = looks === 1; return { ok: true, holds, selectorUsed: null, visualComparison: { kind: 'condition', holds } }; }
    return { ok: true, selectorUsed: m.action.locator_value_1 };
  } });
  assert.deepEqual(summary(env), ['1:passed', '2:passed', '3:passed', '4:skipped', '5:skipped', '6:skipped', '7:passed']);
  assert.equal(looks, 2, 'round 3 is not looked at: the loop ended when round 2 did not hold');
  assert.equal(env.results[3].errorMessage, 'Not run this time: the condition of its block did not hold');
  assert.deepEqual(env.results[1].inBlock, { at: 1, kind: 'while', n: 1, of: 3 }, 'the round goes with the result: this run has no job the platform could read it from');
  assert.deepEqual(env.sent.map(s => s.type), ['condition', 'click', 'condition', 'click'], 'nothing of a skipped step is sent to the page');
});

test('a recorded reload loads the page again; an ordinary navigate to the open page still does nothing', async () => {
  seq = 0;
  const env = await run([
    step({ action_type: 'navigate', url: 'https://app.test/cart' }),
    step({ action_type: 'navigate', url: 'https://app.test/cart', value: 'reload' }),
    step({ action_type: 'navigate', url: 'https://app.test/cart', value: 'fresh' }),
    step({ action_type: 'navigate', url: 'https://app.test/cart#top', value: 'fresh' }),
    step({ action_type: 'navigate', url: 'https://app.test/orders', value: 'fresh' }),
  ], { tabUrl: 'https://app.test/cart' });
  assert.deepEqual(summary(env), ['1:passed', '2:passed', '3:passed', '4:passed', '5:passed']);
  assert.deepEqual(env.results.map(r => r.noop), [true, false, false, false, false]);
  assert.deepEqual(env.loads, ['reload https://app.test/cart', 'reload https://app.test/cart', 'https://app.test/cart#top', 'https://app.test/orders']);
});

test('back and forward in the history; nothing to go to fails the step', async () => {
  seq = 0;
  const env = await run([step({ action_type: 'history', value: 'back' }), step({ action_type: 'history', value: 'forward' }), step({ action_type: 'history', value: 'forward' })], { tabUrl: 'https://app.test/two', setup: (e) => { e.back = ['https://app.test/one']; } });
  assert.deepEqual(summary(env), ['1:passed', '2:passed', '3:failed']);
  assert.match(env.results[2].errorMessage, /no page to go forward to/);
  assert.deepEqual(env.byPage, ['back', 'forward', 'forward'], 'by the page: Chrome\'s own Back passes by pages nobody clicked on');
});
test('on a page no script may run on, Chrome\'s own Back is used', async () => {
  seq = 0;
  const env = await run([step({ action_type: 'history', value: 'back' })], { tabUrl: 'https://app.test/two', setup: (e) => { e.back = ['https://app.test/one']; e.noScript = true; } });
  assert.deepEqual([summary(env), env.byPage], [['1:passed'], undefined]);
});

test('the open page is loaded again without naming its address', async () => {
  seq = 0;
  const env = await run([step({ action_type: 'history', value: 'reload' })], { tabUrl: 'https://app.test/two' });
  assert.deepEqual(summary(env), ['1:passed']);
  assert.deepEqual(env.loads, ['reload https://app.test/two']);
});

test('a dialog is answered with what the run remembered until then (review of 2026-12-28, E11)', async () => {
  seq = 0;
  const env = await run([
    step({ action_type: 'remember', locator_value_1: '#h', value: JSON.stringify({ name: 'WHO', from: 'text' }) }),
    step({ action_type: 'click', locator_value_1: '#ask' }),
    step({ action_type: 'dialog', value: JSON.stringify({ type: 'prompt', accepted: true, promptText: '{{WHO}}', message: 'Your name?' }) }),
  ], {
    page: async (m, e) => {
      if (m.action.action_type === 'remember') return { ok: true, selectorUsed: '#h', remembered: { WHO: 'Ada' } };
      e.store[`${DIALOG_STORAGE_PREFIX}${e.injected.at(-1).slot}`] = [{ type: 'prompt', message: 'Your name?', accepted: true, armed: true, promptText: 'Ada' }];
      return { ok: true, selectorUsed: '#ask' };
    },
  });
  assert.deepEqual(summary(env), ['1:passed', '2:passed', '3:passed']);
  assert.deepEqual(env.injected.at(-1).answers.map(a => a.promptText), ['Ada']);
});
