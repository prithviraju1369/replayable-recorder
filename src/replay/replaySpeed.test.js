// Replay speed for "Run in this browser": the pure rules, and the runner honouring them
// (a pause after each step that is in no step's reported time; step by step waits for Next).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REPLAY_SPEEDS, SLOW_STEP_MS, normalizeSpeed, pausesAfter } from './replaySpeed.js';
import { replayPausedText } from './replayMessages.js';
import { createBrowserRunner } from './BrowserRunner.js';

test('speeds: normal is the default, anything unknown is normal', () => {
  assert.deepEqual(REPLAY_SPEEDS, ['normal', 'slow', 'step']);
  assert.equal(SLOW_STEP_MS, 1000);
  for (const v of [undefined, null, '', 'fast', 1000, {}]) assert.equal(normalizeSpeed(v), 'normal');
  assert.equal(normalizeSpeed('slow'), 'slow'); assert.equal(normalizeSpeed('step'), 'step');
});

test('pausesAfter: never at normal speed, never after the last step, never before a network check', () => {
  const actions = [{ action_type: 'click' }, { action_type: 'assert-network-request' }, { action_type: 'assert-network-not-called' }, { action_type: 'fill' }, { action_type: 'assert-text-visible' }];
  assert.deepEqual(actions.map((_a, i) => pausesAfter(actions, i, 'slow')), [false, false, true, true, false]);
  assert.deepEqual(actions.map((_a, i) => pausesAfter(actions, i, 'step')), [false, false, true, true, false]);
  assert.deepEqual(actions.map((_a, i) => pausesAfter(actions, i, 'normal')), [false, false, false, false, false]);
  assert.equal(replayPausedText({ index: 2, total: 5 }), 'Step 2 of 5 is done. Press Next step to continue.');
});

// A runner with every Chrome surface mocked; the job is N short `wait` steps.
function harness(steps = 4, timeouts = {}) {
  const store = { backendUrl: 'http://backend', backendApiKey: 'k' };
  const env = { results: [], statuses: [], messages: [], startBody: null };
  const storage = {
    get: async (keys) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(k => [k, store[k]])),
    set: async (obj) => { Object.assign(store, obj); },
    remove: async (keys) => { for (const k of Array.isArray(keys) ? keys : [keys]) delete store[k]; },
  };
  const tabs = {
    create: async () => ({ id: 11, windowId: 1 }),
    get: async (id) => ({ id, windowId: 1, status: 'complete', url: 'https://app.test/' }),
    update: async () => {},
    sendMessage: async (_tabId, message) => { env.messages.push({ type: message.type, index: message.index, at: Date.now() }); return { ok: true }; },
  };
  let finished;
  env.done = new Promise(r => { finished = r; });
  const actions = Array.from({ length: steps }, (_, i) => ({ id: `a${i + 1}`, sequence: i + 1, action_type: 'wait', value: '1' }));
  env.runner = createBrowserRunner({
    tabs, windows: { create: async () => ({ id: 2, tabs: [{ id: 22, windowId: 2 }] }) }, storage,
    registerInterceptor: async () => {}, unregisterInterceptor: async () => {}, clearNetworkBuffer: async () => {},
    getNetworkLog: () => [], isRecording: () => false, captureScreenshot: async () => null,
    timeouts: { settle: 1, captureGap: 0, slowStep: 150, pausedRepeat: 40, ...timeouts },
    backendFetch: async ({ url, body }) => {
      const parsed = body ? JSON.parse(body) : null;
      if (url.endsWith('/run')) { env.startBody = parsed; return { ok: true, status: 201, text: JSON.stringify({ ok: true, run: { id: 'r1', session_id: 's1' }, job: { runId: 'r1', actions } }) }; }
      if (url.endsWith('/results')) env.results.push({ ...parsed.result, at: Date.now() });
      if (url.endsWith('/status')) env.statuses.push(parsed.status);
      return { ok: true, status: 200, text: '{"ok":true}' };
    },
    onProgress: (p) => { if (p.done) finished(p); },
  });
  return env;
}
const until = async (cond, ms = 3000) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > ms) throw new Error('timed out waiting'); await new Promise(r => setTimeout(r, 5)); } };

test('slow: a pause after each step but the last; reported step times do not include it', async () => {
  const normal = harness(); let t0 = Date.now();
  await normal.runner.start({ sessionId: 's1' }); await normal.done;
  const normalWall = Date.now() - t0;
  const slow = harness(); t0 = Date.now();
  const started = await slow.runner.start({ sessionId: 's1', speed: 'slow' }); await slow.done;
  const slowWall = Date.now() - t0;
  assert.equal(started.speed, 'slow');
  assert.deepEqual(slow.results.map(r => `${r.sequence}:${r.status}`), ['1:passed', '2:passed', '3:passed', '4:passed']);
  assert.deepEqual(slow.statuses, ['running', 'completed']);
  assert.ok(slowWall >= normalWall + 400, `three pauses of 150 ms: normal ${normalWall} ms, slow ${slowWall} ms`);
  assert.ok(slowWall < normalWall + 450 + 300, `no pause after the last step: normal ${normalWall} ms, slow ${slowWall} ms`);
  const reported = (env) => env.results.reduce((sum, r) => sum + r.executionTimeMs, 0);
  assert.ok(reported(slow) < reported(normal) + 120, `reported time is the steps' own: normal ${reported(normal)} ms, slow ${reported(slow)} ms`);
  for (const r of slow.results) assert.ok(r.executionTimeMs < 150, `step ${r.sequence} reported ${r.executionTimeMs} ms`);
  // the gap between two reports is where the pause went
  assert.ok(slow.results[1].at - slow.results[0].at >= 140);
  assert.equal(slow.startBody.stepDelayMs, undefined, 'the extension paces itself; the server is asked for an ordinary browser run');
});

test('step by step: the run waits for Next after each step, tells the tab (again and again), and finishes after the last', async () => {
  const env = harness(3);
  await env.runner.start({ sessionId: 's1', speed: 'step' });
  await until(() => env.messages.some(m => m.type === 'REPLAY_PAUSED' && m.index === 1));
  await new Promise(r => setTimeout(r, 150));
  assert.equal(env.results.length, 1, 'step 2 has not run: the run is waiting');
  assert.ok(env.messages.filter(m => m.type === 'REPLAY_PAUSED' && m.index === 1).length >= 2, 'the pause is repeated for a page that reloaded');
  assert.equal(env.runner.next(), true);
  await until(() => env.messages.some(m => m.type === 'REPLAY_PAUSED' && m.index === 2));
  assert.equal(env.results.length, 2);
  assert.equal(env.runner.next(), true);
  const outcome = await env.done;
  assert.equal(outcome.failed, false);
  assert.deepEqual(env.results.map(r => `${r.sequence}:${r.status}`), ['1:passed', '2:passed', '3:passed']);
  assert.equal(env.messages.some(m => m.type === 'REPLAY_PAUSED' && m.index === 3), false, 'no wait after the last step');
  assert.equal(env.runner.next(), false, 'nothing to continue once the run is over');
});

test('Stop ends a step-by-step wait and a slow pause at once; the rest is reported as not run', async () => {
  const env = harness(3);
  await env.runner.start({ sessionId: 's1', speed: 'step' });
  await until(() => env.messages.some(m => m.type === 'REPLAY_PAUSED' && m.index === 1));
  assert.equal(env.runner.stop(), true);
  const outcome = await env.done;
  assert.equal(outcome.failed, true); assert.equal(outcome.stopped, true);
  assert.deepEqual(env.results.map(r => `${r.sequence}:${r.status}`), ['1:passed', '2:skipped', '3:skipped']);
  assert.deepEqual(env.statuses, ['running', 'failed']);

  const slow = harness(3, { slowStep: 5000 });
  const t0 = Date.now();
  await slow.runner.start({ sessionId: 's1', speed: 'slow' });
  await until(() => slow.results.length === 1);
  slow.runner.stop();
  await slow.done;
  assert.ok(Date.now() - t0 < 2000, 'did not sit out the 5 s pause');
});
