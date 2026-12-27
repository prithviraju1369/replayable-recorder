import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolvePath, collectPaths, previewCheck, describeCheck, toSpecCheck, isCompleteCheck, operatorsFor, subjectFor, subjectId, groupSelectedRequests, planChecksForGroup, globToRegex, compareCount } from './networkChecks.js';

const event = {
  url: 'https://api.example.com/v1/orders?page=2', method: 'POST', status: 201, duration: 340,
  requestHeaders: { 'content-type': 'application/json' }, responseHeaders: { 'X-Request-Id': 'r-42' },
  requestBody: JSON.stringify({ items: [{ sku: 'A1' }, { sku: 'B2' }] }),
  responseBody: JSON.stringify({ id: 'o-9', total: 59.5, tags: ['new', 'web'], customer: { name: 'Ada' }, note: null, 'odd key': 1 }),
};
const json = JSON.parse(event.responseBody);

test('resolvePath handles dots, brackets, quoted keys, wildcards and deep search', () => {
  // With each value come the keys this walk took to it (`keyPaths`): what reports a value
  // decides by them whether it may be shown (replay/apiCallSpec.js).
  assert.deepEqual(resolvePath(json, '$.customer.name'), { found: true, value: 'Ada', keyPaths: [['customer', 'name']] });
  assert.deepEqual(resolvePath(json, '$.tags[1]'), { found: true, value: 'web', keyPaths: [['tags', '1']] });
  assert.deepEqual(resolvePath(json, "$['odd key']"), { found: true, value: 1, keyPaths: [['odd key']] });
  assert.deepEqual(resolvePath(JSON.parse(event.requestBody), '$.items[*].sku'), { found: true, value: ['A1', 'B2'], keyPaths: [['items', '0', 'sku'], ['items', '1', 'sku']] });
  assert.deepEqual(resolvePath(json, '$..name'), { found: true, value: ['Ada'], keyPaths: [['customer', 'name']] });
  assert.deepEqual(resolvePath(json, '$.missing'), { found: false, keyPaths: [] });
  // Every member of an object, by brackets: the member's own name is in the keys.
  assert.deepEqual(resolvePath({ session: { id: 's1', secret: 'x' } }, '$.session[*]').keyPaths, [['session', 'id'], ['session', 'secret']]);
  assert.deepEqual(resolvePath(json, '$.tags[?(@ == "web")]'), { found: true, value: ['web'], keyPaths: [['tags', '1']] });
  assert.equal(resolvePath(json, '$.tags[(@.length-1)]').unsupported, true);
});

test('collectPaths lists every path for the picker', () => {
  const paths = collectPaths(json);
  assert.ok(paths.includes('$.customer.name'));
  assert.ok(paths.includes('$.tags[0]'));
  assert.ok(paths.includes("$['odd key']"));
  assert.ok(!paths.includes('$'));
});

test('previewCheck mirrors the runner semantics', () => {
  assert.equal(previewCheck({ field: 'status', op: 'oneOf', value: '200, 201' }, event).passed, true);
  assert.equal(previewCheck({ field: 'duration', op: 'lt', value: '1000' }, event).passed, true);
  assert.equal(previewCheck({ field: 'query', name: 'page', op: 'equals', value: '2' }, event).passed, true);
  assert.equal(previewCheck({ field: 'responseHeader', name: 'x-request-id', op: 'isNotEmpty' }, event).passed, true);
  assert.equal(previewCheck({ field: 'responseBody', path: '$.total', op: 'gt', value: '50' }, event).passed, true);
  assert.equal(previewCheck({ field: 'responseBody', path: '$.tags', op: 'lengthEquals', value: '2' }, event).passed, true);
  assert.equal(previewCheck({ field: 'responseBody', path: '$.note', op: 'exists' }, event).passed, false);
  assert.equal(previewCheck({ field: 'responseBody', path: '$.customer', op: 'typeIs', value: 'object' }, event).passed, true);
  const r = previewCheck({ field: 'responseBody', path: '$.total', op: 'equals', value: '1' }, event);
  assert.equal(r.passed, false); assert.equal(r.actual, '59.5');
  assert.equal(previewCheck({ field: 'status', op: 'equals', value: '201' }, null).passed, null);
  assert.match(previewCheck({ field: 'responseBody', path: '$.x', op: 'equals', value: '1' }, { ...event, responseBody: '<html>' }).message, /not valid JSON/);
});

test('describeCheck, toSpecCheck and isCompleteCheck', () => {
  assert.equal(describeCheck({ field: 'responseBody', path: '$.total', op: 'gt', value: '50' }), 'A value in the answer $.total is more than "50"');
  assert.equal(describeCheck({ field: 'responseHeader', name: 'content-type', op: 'exists' }), 'A label on the answer (header) "content-type" is there');
  assert.deepEqual(toSpecCheck({ id: 'x', field: 'responseHeader', name: 'etag', op: 'exists', value: 'ignored', path: 'ignored' }), { field: 'responseHeader', op: 'exists', name: 'etag' });
  assert.deepEqual(toSpecCheck({ field: 'responseBody', path: '$.id', op: 'equals', value: 'o-9', name: 'ignored' }), { field: 'responseBody', op: 'equals', value: 'o-9', path: '$.id' });
  assert.equal(isCompleteCheck({ field: 'query', op: 'equals', value: '1' }), false, 'query needs a name');
  assert.equal(isCompleteCheck({ field: 'responseBody', path: '$.id', op: 'exists' }), true);
  assert.equal(isCompleteCheck({ field: 'status', op: 'equals', value: '' }), false);
});

test('operator lists fit the subject kind', () => {
  const statusOps = operatorsFor(subjectFor({ field: 'status' })).map(o => o.op);
  assert.ok(statusOps.includes('gt') && !statusOps.includes('startsWith') && !statusOps.includes('typeIs'));
  const jsonOps = operatorsFor(subjectFor({ field: 'responseBody', path: '$.a' })).map(o => o.op);
  assert.ok(jsonOps.includes('typeIs') && jsonOps.includes('lengthEquals') && jsonOps.includes('gt'));
  const textOps = operatorsFor(subjectFor({ field: 'url' })).map(o => o.op);
  assert.ok(textOps.includes('startsWith') && !textOps.includes('gt'));
});

test('a field rule stays a field rule before its path is typed', () => {
  assert.equal(subjectFor({ field: 'responseBody', withPath: true, path: '' }).needs, 'path');
  assert.equal(subjectFor({ field: 'responseBody', withPath: false, path: '' }).needs, null);
  assert.equal(subjectFor({ field: 'responseBody', path: '$.id' }).needs, 'path', 'stored rules infer from the path');
  assert.equal(subjectFor({ field: 'requestBody' }).needs, null);
  assert.equal(subjectId(subjectFor({ field: 'responseBody', withPath: true })), 'responseBody-path');
  assert.equal(subjectId(subjectFor({ field: 'responseBody', withPath: false })), 'responseText');
  assert.equal(isCompleteCheck({ field: 'responseBody', withPath: true, path: '', op: 'exists' }), false, 'needs the path');
  assert.deepEqual(toSpecCheck({ field: 'responseBody', withPath: true, path: '$.a', op: 'exists' }), { field: 'responseBody', op: 'exists', path: '$.a' });
});

test('groupSelectedRequests makes one check per endpoint anchored at its earliest call', () => {
  const g = groupSelectedRequests([
    { id: 'c', url: 'https://x/api/orders?page=2', method: 'GET', ts: 30 },
    { id: 'a', url: 'https://x/api/orders?page=1', method: 'GET', ts: 10 },
    { id: 'b', url: 'https://x/api/cart', method: 'POST', ts: 20 },
    { id: 'd', url: 'https://x/api/orders', method: 'POST', ts: 40 },
  ]);
  assert.equal(g.length, 3);
  const orders = g.find(x => x.anchor.id === 'a');
  assert.deepEqual(orders.requests.map(r => r.id), ['a', 'c']);
  assert.ok(g.some(x => x.anchor.id === 'b') && g.some(x => x.anchor.id === 'd'), 'method distinguishes endpoints');
});

test('planChecksForGroup anchors a check at the call it is about', () => {
  const [group] = groupSelectedRequests([
    { id: 'a', url: 'https://x/api/s?q=1', method: 'POST', ts: 10, anchorStep: 4 },
    { id: 'b', url: 'https://x/api/s?q=2', method: 'POST', ts: 20, anchorStep: 7 },
    { id: 'c', url: 'https://x/api/s?q=3', method: 'POST', ts: 30, anchorStep: 7 },
  ]);
  assert.deepEqual(planChecksForGroup(group, null).map(p => [p.anchor.id, p.occurrence]), [['a', null]]);
  assert.deepEqual(planChecksForGroup(group, 2).map(p => [p.anchor.id, p.occurrence]), [['b', 1]], 'second call: first of the two fired by step 7');
  assert.deepEqual(planChecksForGroup(group, 3).map(p => [p.anchor.id, p.occurrence]), [['c', 2]]);
  assert.deepEqual(planChecksForGroup(group, -1).map(p => [p.anchor.id, p.occurrence]), [['c', 2]]);
  assert.deepEqual(planChecksForGroup(group, 'all').map(p => p.anchor.id), ['a', 'b', 'c']);
  assert.deepEqual(planChecksForGroup(group, 9).map(p => p.anchor.id), ['c'], 'out of range clamps to the last call');
});

test('warn-only rules preview as warnings and survive toSpecCheck', () => {
  const r = previewCheck({ field: 'duration', op: 'lt', value: '100', warnOnly: true }, event);
  assert.equal(r.passed, false);
  assert.equal(r.warned, true);
  assert.deepEqual(toSpecCheck({ field: 'duration', op: 'lt', value: '100', warnOnly: true }), { field: 'duration', op: 'lt', value: '100', warnOnly: true });
  assert.equal('warnOnly' in toSpecCheck({ field: 'duration', op: 'lt', value: '100' }), false);
  assert.match(describeCheck({ field: 'duration', op: 'lt', value: '100', warnOnly: true }), /warn only/);
});

test('globToRegex and compareCount match the runner', () => {
  assert.ok(globToRegex('*/api/orders/*').test('https://x/api/orders/9?x=1'));
  assert.ok(globToRegex('https://x/api/*').test('https://x/api/a'));
  assert.ok(!globToRegex('https://x/api/*').test('https://y/api/a'));
  assert.ok(compareCount('equals', 2, 2) && compareCount('gte', 3, 2) && compareCount('lte', 1, 2));
  assert.ok(!compareCount('equals', 3, 2) && !compareCount('lte', 3, 2));
});

test('a truncated body explains why a field rule cannot be read', () => {
  const r = previewCheck({ field: 'responseBody', path: '$.id', op: 'exists' }, { ...event, responseBody: '{"id":"o-9","big":"xx', responseBodyTruncated: true });
  assert.equal(r.passed, false);
  assert.match(r.message, /capture limit/);
});

test('GraphQL operations are separate endpoints when grouping selected requests', () => {
  const a = { id: 'a', url: 'https://x/graphql', method: 'POST', ts: 1, requestBody: '{"operationName":"GetCart"}' };
  const b = { id: 'b', url: 'https://x/graphql', method: 'POST', ts: 2, requestBody: '{"operationName":"AddItem"}' };
  const c = { id: 'c', url: 'https://x/graphql', method: 'POST', ts: 3, requestBody: '{"operationName":"GetCart"}' };
  const groups = groupSelectedRequests([a, b, c]);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map(g => g.requests.map(r => r.id)), [['a', 'c'], ['b']]);
});

// The runner's copy is the truth at replay (networkAssertEvaluator.js); the live preview
// in the panel must say the same.
test('a list in a body: sorted either way and no two the same, as the runner judges it', async () => {
  const body = JSON.stringify({ items: [{ id: 3, price: 9.5, name: 'apron' }, { id: 7, price: 12, name: 'Blanket' }, { id: 9, price: 12, name: 'cushion' }], tags: ['b', 'a'] });
  const event = { status: 200, responseBody: body };
  const preview = (path, op) => previewCheck({ field: 'responseBody', path, op }, event);
  assert.equal(preview('$.items[*].price', 'sortedAsc').passed, true);
  assert.equal(preview('$.items[*].name', 'sortedAsc').passed, true);
  assert.equal(preview('$.items[*].price', 'sortedDesc').passed, false);
  assert.equal(preview('$.tags', 'sortedDesc').passed, true);
  assert.equal(preview('$.items[*].id', 'unique').passed, true);
  assert.equal(preview('$.items[*].price', 'unique').passed, false);
  assert.equal(preview('$.items[0].name', 'sortedAsc').passed, false);
  assert.ok(operatorsFor(subjectFor({ field: 'responseBody', path: '$.items[*].price' })).some(o => o.op === 'sortedAsc'));
  assert.ok(!operatorsFor(subjectFor({ field: 'status' })).some(o => o.op === 'sortedAsc'), 'a status is not a list');
  assert.equal(isCompleteCheck({ field: 'responseBody', path: '$.items[*].price', op: 'unique' }), true, 'these rules take no expected value');
  // Side by side with the runner, when it is checked out next to this repository.
  const fs = await import('node:fs');
  const runner = new URL('../../../replayable/runner/src/engine/networkAssertEvaluator.js', import.meta.url);
  if (!fs.existsSync(runner)) return;
  const { evaluate, OPS } = await import(runner.href);
  for (const [path, op] of [['$.items[*].price', 'sortedAsc'], ['$.items[*].price', 'sortedDesc'], ['$.tags', 'sortedAsc'], ['$.tags', 'sortedDesc'], ['$.items[*].name', 'sortedAsc'], ['$.items[*].id', 'unique'], ['$.items[*].price', 'unique'], ['$.items[0].name', 'unique']]) {
    const theirs = evaluate({ checks: [{ field: 'responseBody', path, op }] }, event)[0];
    const ours = preview(path, op);
    assert.equal(ours.passed, theirs.passed, `${op} ${path}`);
    assert.equal(ours.message ?? null, theirs.message ?? null, `${op} ${path}`);
  }
  for (const op of ['sortedAsc', 'sortedDesc', 'unique']) assert.ok(OPS.includes(op), op);
});

// ── "It works" (usability review round two, 2026-12-07) ──
test('"It works" is saved as two rules every engine judges: an answer came, and it was a success', async () => {
  const { toSpecChecks, isItWorks, ruleHoldsNow } = await import('./networkChecks.js');
  const works = { field: 'status', op: 'lt', value: '300' };
  assert.equal(isItWorks(works), true);
  assert.equal(isItWorks({ field: 'status', op: 'equals', value: '200' }), false);
  assert.deepEqual(toSpecChecks([works]).map(c => [c.field, c.op, c.value]), [['status', 'gte', '200'], ['status', 'lt', '300']]);
  // Other rules are as they were, in their order.
  const other = { field: 'responseBody', op: 'isNotEmpty', value: '' };
  assert.equal(toSpecChecks([other, works]).length, 3);
  assert.deepEqual(toSpecChecks([{ field: 'status', op: 'equals', value: '201' }]).map(c => c.op), ['equals']);
  // The pair judged as the engines judge it: 200 passes, no answer (0) and 500 do not.
  const judge = (status) => toSpecChecks([works]).every(c => previewCheck(c, { ...event, status }).passed);
  assert.equal(judge(200), true);
  assert.equal(judge(204), true);
  assert.equal(judge(0), false, 'nothing answered: "less than 300" alone passed this');
  assert.equal(judge(500), false);
  // What the note after adding says: a rule about how it ended is not true for a message nobody answered.
  assert.equal(ruleHoldsNow(works, { ...event, status: 0 }), false);
  assert.equal(ruleHoldsNow(works, { ...event, status: 201 }), true);
  assert.equal(ruleHoldsNow(works, null), null);
});
