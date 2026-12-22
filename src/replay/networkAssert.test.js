// The in-browser network evaluator must give the same verdicts as the runner's
// assertHandlers: window selection from the step timeline, occurrence handling, rule
// evaluation and the shape of the details the dashboard renders.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { stepWindowFor, globToRegex, evaluateSpec, evaluateNetworkRequestOnce, assertNetworkRequest, assertNetworkNotCalled } from './networkAssert.js';

const ev = (over) => ({ id: 'x', url: 'http://shop.test/api/cart', method: 'POST', status: 200, ts: 1000, duration: 40, requestHeaders: { 'content-type': 'application/json' }, responseHeaders: { 'x-req': 'a1' }, requestBody: '{"sku":"A1","qty":2}', responseBody: '{"ok":true,"total":2,"items":[{"id":1},{"id":2}]}', ...over });
const timeline = [
  { sequence: 1, actionType: 'navigate', startTs: 0, endTs: 500 },
  { sequence: 2, actionType: 'click', startTs: 900, endTs: 950 },
  { sequence: 3, actionType: 'wait', startTs: 950, endTs: 2950 },
  { sequence: 4, actionType: 'navigate', startTs: 2960, endTs: 2970, noop: true },
];

describe('step window', () => {
  test('defaults to the last trigger step before the check, skipping waits and no-op navigates', () => {
    const w = stepWindowFor(5, timeline, {});
    assert.equal(w.anchorSequence, 2); assert.equal(w.startTs, 900); assert.equal(w.endTs, null);
  });
  test('an explicit anchor on a wait walks back to the click before it', () => {
    assert.equal(stepWindowFor(5, timeline, { anchorStep: 3 }).anchorSequence, 2);
    assert.equal(stepWindowFor(5, timeline, { anchorStep: 4 }).anchorSequence, 2);
  });
  test('strict and page-load windows are bounded', () => {
    assert.equal(stepWindowFor(5, timeline, { anchorStep: 2, windowMode: 'strict' }).endTs, 2950);
    const pl = stepWindowFor(5, timeline, { windowMode: 'page-load' });
    assert.equal(pl.anchorSequence, 1); assert.equal(pl.endTs, 2500);
  });
  test('glob patterns anchor absolute URLs and float relative ones', () => {
    assert.ok(globToRegex('http://shop.test/api/*').test('http://shop.test/api/cart'));
    assert.ok(!globToRegex('http://shop.test/api/*').test('http://evil.test/http://shop.test/api/cart'));
    assert.ok(globToRegex('*/api/cart*').test('http://shop.test/api/cart?x=1'));
  });
});

describe('rule evaluation', () => {
  test('structured checks with JSON paths, headers and query parameters', () => {
    const r = evaluateSpec({ checks: [
      { field: 'status', op: 'equals', value: '200' },
      { field: 'responseBody', path: '$.items', op: 'lengthEquals', value: '2' },
      { field: 'requestBody', path: '$.sku', op: 'startsWith', value: 'A' },
      { field: 'responseHeader', name: 'X-Req', op: 'exists' },
      { field: 'duration', op: 'lt', value: '100' },
      { field: 'query', name: 'missing', op: 'notExists' },
    ] }, ev());
    assert.deepEqual(r.map(x => x.passed), [true, true, true, true, true, true]);
    assert.equal(r[1].actual, '[{"id":1},{"id":2}]');
  });
  test('legacy keys (jsonpath, headerName, flat fields) still evaluate', () => {
    const r = evaluateSpec({ checks: [{ field: 'responseBody', jsonpath: '$.total', op: 'equals', value: '2' }, { field: 'responseHeader', headerName: 'x-req', op: 'equals', value: 'a1' }] }, ev());
    assert.deepEqual(r.map(x => x.passed), [true, true]);
    const legacy = evaluateSpec({ expectedStatus: 201, responseBodyContains: 'ok' }, ev());
    assert.deepEqual(legacy.map(x => x.passed), [false, true]);
  });
  test('a non-JSON body fails positive rules but honours negative ones', () => {
    const r = evaluateSpec({ checks: [{ field: 'responseBody', path: '$.a', op: 'exists' }, { field: 'responseBody', path: '$.a', op: 'notExists' }] }, ev({ responseBody: '<html>' }));
    assert.equal(r[0].passed, false); assert.match(r[0].message, /not valid JSON/); assert.equal(r[1].passed, true);
  });
});

describe('request assertion', () => {
  const spec = { urlPattern: '*/api/cart*', method: 'POST', anchorStep: 2, checks: [{ field: 'status', op: 'equals', value: '200' }] };
  test('passes on a matching request after the anchor and reports what matched', () => {
    const r = evaluateNetworkRequestOnce(spec, 5, [ev({ ts: 800 }), ev({ ts: 1200 })], timeline);
    assert.equal(r.selectorUsed, 'network:*/api/cart*');
    assert.equal(r.visualComparison.matched.length, 1);
    assert.equal(r.visualComparison.matched[0].checkResults[0].passed, true);
  });
  test('a request before the window does not count, and the failure names the window', () => {
    assert.throws(() => evaluateNetworkRequestOnce(spec, 5, [ev({ ts: 800 })], timeline), (err) => {
      assert.match(err.message, /since step 2 \(click\)/);
      assert.equal(err.details.kind, 'network'); assert.deepEqual(err.details.candidates, []);
      return true;
    });
  });
  test('candidates that fail the rules are listed with each rule result', () => {
    assert.throws(() => evaluateNetworkRequestOnce(spec, 5, [ev({ ts: 1200, status: 500 })], timeline), (err) => {
      assert.match(err.message, /1 matching request\(s\) found, none passed/);
      assert.equal(err.details.candidates[0].checkResults[0].actual, '500');
      return true;
    });
  });
  test('occurrence picks the nth call, "all" needs every call to pass', () => {
    const log = [ev({ ts: 1100, status: 500 }), ev({ ts: 1200, status: 200 })];
    assert.equal(evaluateNetworkRequestOnce({ ...spec, occurrence: 2 }, 5, log, timeline).visualComparison.matched[0].status, 200);
    assert.throws(() => evaluateNetworkRequestOnce({ ...spec, occurrence: 1 }, 5, log, timeline), /none passed/);
    assert.throws(() => evaluateNetworkRequestOnce({ ...spec, occurrence: 3 }, 5, log, timeline), /only 2 call\(s\) matched/);
    assert.throws(() => evaluateNetworkRequestOnce({ ...spec, occurrence: 'all' }, 5, log, timeline), /1\/2 call\(s\) did not pass/);
    assert.equal(evaluateNetworkRequestOnce({ ...spec, occurrence: 'all' }, 5, [log[1]], timeline).visualComparison.count, 1);
  });
  test('a body rule prefers a candidate that has a body', () => {
    const r = evaluateNetworkRequestOnce({ ...spec, checks: [{ field: 'responseBody', path: '$.ok', op: 'equals', value: 'true' }] }, 5, [ev({ ts: 1100, responseBody: null }), ev({ ts: 1200 })], timeline);
    assert.equal(r.visualComparison.matched[0].responseBody.startsWith('{"ok":true'), true);
  });
  test('WebSocket checks respect the frame direction', () => {
    const wsSpec = { urlPattern: 'ws://x/ws', method: 'WS', direction: 'received', anchorStep: 2, checks: [{ field: 'responseBody', op: 'contains', value: 'echo' }] };
    const log = [ev({ ts: 1100, url: 'ws://x/ws', method: 'WS', direction: 'sent', responseBody: 'hello' }), ev({ ts: 1150, url: 'ws://x/ws', method: 'WS', direction: 'received', responseBody: 'echo:hello' })];
    assert.equal(evaluateNetworkRequestOnce(wsSpec, 5, log, timeline).visualComparison.matched[0].responseBody, 'echo:hello');
  });
  test('retries until the request arrives, within the timeout', async () => {
    const log = [];
    const sleep = async () => { log.push(ev({ ts: 1200 })); };
    const r = await assertNetworkRequest({ sequence: 5, value: JSON.stringify(spec) }, { getNetworkLog: () => log, timeline, sleep });
    assert.equal(r.visualComparison.passed, true);
    await assert.rejects(assertNetworkRequest({ sequence: 5, value: JSON.stringify({ ...spec, timeoutMs: 0 }) }, { getNetworkLog: () => [], timeline, sleep: async () => {} }), /no XHR\/fetch requests happened/);
  });
  test('a message to another site in the background that was not seen: the failure says it may not be sent here, once; a message that came and was wrong does not', async () => {
    const background = { kind: 'other-site', host: 'events.backtrace.io', other: true };
    const note = 'This message goes to another site (events.backtrace.io) in the background: it may not be sent on the computer that ran the test.';
    const fails = async (o, log) => { try { await assertNetworkRequest({ sequence: 5, value: JSON.stringify({ ...spec, timeoutMs: 0, ...o }) }, { getNetworkLog: () => log, timeline, sleep: async () => {} }); } catch (err) { return err; } return null; };
    const unseen = await fails({ background }, []);
    assert.equal(unseen.message.split('\n').filter(l => l === note).length, 1);
    assert.equal(unseen.message.split('\n').at(-1), note);
    assert.equal(unseen.message.split('\n').length >= 2, true);   // the engine's own sentence stays first
    // The same check of the tested site says nothing about another site.
    assert.equal((await fails({}, [])).message.includes('another site'), false);
    assert.equal((await fails({ background: { kind: 'tracking', host: 'app.test', other: false } }, [])).message.includes('another site'), false);
    // It was sent and answered with something else: that is a real failure of the check, not of the network.
    const wrong = await fails({ background, expectedStatus: 204 }, [ev({ ts: 1200, status: 500 })]);
    assert.notEqual(wrong, null); assert.equal(wrong.message.includes('another site'), false);
  });
  test('not-called waits the grace period and then fails if the request was seen', async () => {
    let waited = 0;
    const sleep = async (ms) => { waited += ms; };
    const ok = await assertNetworkNotCalled({ sequence: 5, value: JSON.stringify({ urlPattern: '*/api/cart*', anchorStep: 2 }) }, { getNetworkLog: () => [ev({ ts: 100 })], timeline, sleep });
    assert.equal(ok.visualComparison.notCalled, true); assert.equal(waited, 1500);
    await assert.rejects(assertNetworkNotCalled({ sequence: 5, value: JSON.stringify({ urlPattern: '*/api/cart*', anchorStep: 2 }) }, { getNetworkLog: () => [ev({ ts: 1200 })], timeline, sleep }), /was NOT called, but it was called/);
  });
});

describe('call count, warnings, redirects', () => {
  test('expectedCalls fails on too few (retryable) and too many (final)', () => {
    const log = [ev({ ts: 1000 }), ev({ ts: 1100 })];
    assert.doesNotThrow(() => evaluateNetworkRequestOnce({ urlPattern: '*/api/cart*', expectedCalls: { op: 'equals', value: 2 }, checks: [{ field: 'status', op: 'equals', value: '200' }] }, 5, log, timeline));
    assert.throws(() => evaluateNetworkRequestOnce({ urlPattern: '*/api/cart*', expectedCalls: { op: 'equals', value: 3 } }, 5, log, timeline), (e) => /exactly 3 call\(s\).*saw 2/.test(e.message) && !e.final);
    assert.throws(() => evaluateNetworkRequestOnce({ urlPattern: '*/api/cart*', expectedCalls: { op: 'equals', value: 1 } }, 5, log, timeline), (e) => e.final === true && e.details.callCount === 2);
    assert.doesNotThrow(() => evaluateNetworkRequestOnce({ urlPattern: '*/api/cart*', expectedCalls: { op: 'lte', value: 2 } }, 5, log, timeline));
  });

  test('a warn-only rule that misses passes the step with a warning', () => {
    const r = evaluateNetworkRequestOnce({ urlPattern: '*/api/cart*', checks: [{ field: 'duration', op: 'lt', value: '10', warnOnly: true }, { field: 'status', op: 'equals', value: '200' }] }, 5, [ev()], timeline);
    assert.equal(r.warned, true);
    assert.equal(r.visualComparison.checkResults[0].warned, true);
    assert.match(r.visualComparison.warnings[0], /warn only/);
  });

  test('another message to the same address with other content is no warning', () => {
    const log = [ev({ ts: 1000, requestBody: '{"name":"Welcome"}' }), ev({ ts: 1050, status: 0, requestBody: null }), ev({ ts: 1100, requestBody: '{"name":"Results"}' })];
    const r = evaluateNetworkRequestOnce({ urlPattern: '*/api/cart*', checks: [{ field: 'requestBody', path: '$.name', op: 'equals', value: 'Results' }] }, 5, log, timeline);
    assert.ok(!r.warned); assert.equal(r.visualComparison.matched[0].requestBody, '{"name":"Results"}');
  });

  test('first-passing reports the other matching calls that failed', () => {
    const log = [ev({ ts: 1000, status: 500 }), ev({ ts: 1100, status: 200 })];
    const r = evaluateNetworkRequestOnce({ urlPattern: '*/api/cart*', checks: [{ field: 'status', op: 'equals', value: '200' }] }, 5, log, timeline);
    assert.equal(r.warned, true);
    assert.match(r.visualComparison.warnings[0], /1 of 2 matching call\(s\) did not pass/);
    assert.equal(r.visualComparison.others.length, 1);
  });

  test('a redirected call matches by its original or final URL and is placed by its start', () => {
    const log = [ev({ ts: 1200, url: 'http://shop.test/api/old', finalUrl: 'http://shop.test/api/new', startedAt: 1000 })];
    assert.doesNotThrow(() => evaluateNetworkRequestOnce({ urlPattern: '*/api/new*', checks: [{ field: 'status', op: 'equals', value: '200' }] }, 5, log, timeline));
    assert.doesNotThrow(() => evaluateNetworkRequestOnce({ urlPattern: '*/api/old*', checks: [{ field: 'status', op: 'equals', value: '200' }] }, 5, log, timeline));
    // startedAt 1000 is after step 2 (900); ts alone would also be, so check a start before the window
    const early = [ev({ ts: 1200, startedAt: 800 })];
    assert.throws(() => evaluateNetworkRequestOnce({ urlPattern: '*/api/cart*' }, 5, early, timeline), /no XHR\/fetch requests happened/);
  });
});
