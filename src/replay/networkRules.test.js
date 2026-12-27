// The twin of the runner's networkRules.test.js and emptiedRules.test.js: a run in this browser
// gives the same verdicts, in the same words (review of 2026-12-28: E4, E5, E9, E10).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateSpec, evaluateNetworkRequestOnce, assertNetworkNotCalled, rememberFromCall } from './networkAssert.js';
import { resolvePath, PATH_NOT_READ_HERE } from './jsonPath.js';
import { substituteRemembered } from './variables.js';

const event = { url: 'http://shop.test/api/x', method: 'GET', status: 200, ts: 10, error: null, _rich: true, requestHeaders: {}, responseHeaders: {}, requestBody: null, responseBody: '{"id":12345678901234567,"total":5,"zero":null,"a:b":1,"items":[{"p":1,"k":"a"},{"p":9,"k":"b","name":"Kite"},{"p":20,"k":"b"}],"ids":[10000000000000001,10000000000000002]}' };
const call = (o) => ({ ...event, ...o });
const one = (check, e = event) => evaluateSpec({ checks: [{ field: 'responseBody', ...check }] }, e)[0];

test('paths: wildcards, slices, negative places, unions and filters are read as the runner reads them', () => {
  const json = JSON.parse(event.responseBody), at = (path) => resolvePath(json, path).value;
  assert.deepEqual(at('$.items[*].p'), [1, 9, 20]);
  assert.deepEqual(at('$.items[-1:].p'), [20]);
  assert.deepEqual(at('$.items[0:2].p'), [1, 9]);
  assert.deepEqual(at('$.items[::2].p'), [1, 20]);
  assert.deepEqual(at('$.items[0,2].p'), [1, 20]);
  assert.deepEqual(at('$..p'), [1, 9, 20]);
  assert.equal(at("$['a:b']"), 1);
  assert.deepEqual(at('$.items[?(@.p > 5 && @.k == "b")].p'), [9, 20]);
  assert.deepEqual(at("$.items[?(@.k === 'a' || @.p >= 20)].p"), [1, 20]);
  assert.deepEqual(at('$.items[?(@.name)].name'), ['Kite']);
  assert.deepEqual(at('$.items[?(!@.name)].p'), [1, 20]);
  assert.deepEqual(resolvePath(json, '$.items[?(@.p > 10)].p').keyPaths, [['items', '2', 'p']]);
  for (const path of ['$.items[(@.length-1)]', '$.items[?(@.p + 1 > 2)]', '$.items[*]~', '$.items[?(alert(1))]', '$.items[?(@.p >', "$['a','b']", '$.items[::-1]']) assert.equal(resolvePath(json, path).unsupported, true, path);
});
test('a path that cannot be read here fails every rule, a "not" too, and says what to do', () => {
  for (const op of ['notExists', 'isEmpty', 'notEquals', 'notContains', 'exists', 'equals']) {
    const r = one({ path: '$.items[(@.length-1)].p', op, value: '1' });
    assert.equal(r.passed, false, op);
    assert.equal(r.message, PATH_NOT_READ_HERE);
  }
  assert.equal(one({ path: '$.gone', op: 'notExists' }).passed, true);
});
test('the runner\'s rules: long ids digit by digit, nothing is no number, patterns with flags, warn only, older rules', () => {
  assert.equal(one({ path: '$.id', op: 'equals', value: '12345678901234567' }).passed, true);
  assert.equal(one({ path: '$.id', op: 'equals', value: '12345678901234568' }).passed, false);
  assert.equal(one({ path: '$.id', op: 'equals', value: '1' }).actual, '12345678901234567');
  assert.equal(one({ path: '$.ids[*]', op: 'unique' }).passed, true);
  assert.equal(one({ path: '$.zero', op: 'lt', value: '5' }).passed, false);
  assert.equal(one({ path: '$.items', op: 'gt', value: '0' }).passed, false);
  assert.equal(one({ path: '$.total', op: 'gt', value: '' }).passed, false);
  assert.equal(one({ path: '$.items[1].name', op: 'regex', value: '/^kite$/i' }).passed, true);
  assert.equal(one({ path: '$.zero', op: 'isThere' }).passed, true);
  assert.deepEqual([one({ path: '$.total', op: 'equals', value: '6', warnOnly: true })].map(r => [r.passed, r.warned]), [[true, true]]);
  assert.equal(one({ op: 'jsonpath', path: '$.total', value: '5' }).passed, true);
  assert.deepEqual(rememberFromCall({ remember: [{ name: 'ID', path: '$.id' }] }, event).remembered, { ID: '12345678901234567' });
});

const spec = (o) => ({ urlPattern: '*/api/*', ...o });
const check = (o, ...calls) => evaluateNetworkRequestOnce(spec(o), 2, calls, []);
const filled = (o) => JSON.parse(substituteRemembered({ action_type: 'assert-network-request', value: JSON.stringify(spec(o)) }, { WORD: '' }).value);
test('a remembered value that is empty fails the rule, the count and the address', async () => {
  for (const c of [{ op: 'contains', value: '{{WORD}}' }, { op: 'notContains', value: '{{WORD}}' }, { op: 'notExists', path: '{{WORD}}' }]) {
    const [r] = evaluateSpec(filled({ checks: [{ field: 'responseBody', ...c }] }), event);
    assert.equal(r.passed, false);
    assert.match(r.message, /the variable WORD is empty in this run/);
  }
  const run = (o) => evaluateNetworkRequestOnce(filled(o), 2, [event], []);
  assert.throws(() => run({ expectedCalls: { op: 'equals', value: '{{WORD}}' } }), /How many calls there should be is not known: the variable WORD is empty/);
  assert.throws(() => check({ expectedCalls: { op: 'equals', value: 'Free' } }, event), /“Free” does not read as a number/);
  assert.throws(() => run({ urlPattern: '{{WORD}}' }), /This check cannot be made: the variable WORD is empty/);
  await assert.rejects(assertNetworkNotCalled({ sequence: 2, value: JSON.stringify(filled({ urlPattern: '{{WORD}}' })) }, { getNetworkLog: () => [], timeline: [], graceMs: 0 }), /the variable WORD is empty/);
  const shown = substituteRemembered({ action_type: 'assert-element-visible', input_type: 'validate', value: '{{WORD}}' }, { WORD: '' });
  assert.deepEqual(shown.emptied, { value: 'WORD' });
});
test('"every call" counts the one that failed or answered nothing, and tells of one it could not read', () => {
  const ok = [{ field: 'status', op: 'equals', value: '200' }], body = [{ field: 'responseBody', path: '$.total', op: 'equals', value: '5' }];
  const all = (checks, ...calls) => check({ occurrence: 'all', checks }, ...calls);
  assert.equal(all(ok, call(), call()).visualComparison.count, 2);
  assert.throws(() => all(body, call(), call({ status: 0, responseBody: null, error: 'Failed to fetch' })), /1\/2 call\(s\) did not pass[\s\S]*the request failed: Failed to fetch/);
  assert.throws(() => all(body, call(), call({ responseBody: null })), /1\/2/, 'read to its end, and empty');
  for (const unread of [{ responseBodyStreaming: true }, { _rich: false }]) {
    const r = all(body, call(), call({ responseBody: null, ...unread }));
    assert.equal(r.warned, true);
    assert.match(r.visualComparison.warnings.join(), /1 matching call was left out: what it held could not be read here/);
  }
  assert.equal(all(ok, call(), call({ kind: 'beacon', status: 0, responseBody: null, method: 'POST' })).visualComparison.count, 1);
});
