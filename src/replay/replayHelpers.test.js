// The small shared rules of the in-browser replay: variables, URL patterns, dialogs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { unresolvedVariable, unresolvedVariableMessage } from './variables.js';
import { pathMatchesPattern, waitForUrlMessage } from './urlPattern.js';
import { dialogLookahead, installDialogOverrides, installDialogRelay, noDialogMessage, DIALOG_EVENT, DIALOG_STORAGE_PREFIX } from './dialogs.js';
import { isTriggerStep } from './networkAssert.js';

test('unresolvedVariable: what the backend left as {{NAME}} is undefined; other braces are not placeholders', () => {
  assert.equal(unresolvedVariable({ action_type: 'fill', value: '{{PASSWORD}}' }), 'PASSWORD');
  assert.equal(unresolvedVariable({ action_type: 'navigate', url: 'https://x/{{ TENANT }}/home' }), 'TENANT');
  for (const value of ['plain', '{"a":{"b":1}}', '{{user.name}}', '{{#if x}}', JSON.stringify({ files: [{ name: 'a' }] })]) assert.equal(unresolvedVariable({ action_type: 'fill', value }), null, value);
  const spec = (o) => ({ action_type: 'assert-network-request', value: JSON.stringify(o) });
  assert.equal(unresolvedVariable(spec({ urlPattern: '/api/*', checks: [{ field: 'requestBody', op: 'equals', value: '{"f":{"a":{}}}' }] })), null);
  assert.equal(unresolvedVariable(spec({ urlPattern: '/api/{{TENANT}}/*' })), 'TENANT');
  assert.equal(unresolvedVariable({ action_type: 'dialog', value: '{"type":"alert","message":"Hi {{name}}"}' }), null);
  assert.equal(unresolvedVariableMessage('PASSWORD'), 'Variable {{PASSWORD}} is not defined for this run');
});

test('wait-for-url pattern: pathname only, * is one segment, trailing slash ignored', () => {
  assert.equal(pathMatchesPattern('/orders/*', 'https://shop.test/orders/123/?x=1#h'), true);
  assert.equal(pathMatchesPattern('/orders/*', 'https://shop.test/orders/1/items'), false);
  assert.equal(pathMatchesPattern('/orders/*', 'https://shop.test/orders'), false);
  assert.equal(waitForUrlMessage('/a', 'https://x/b'), 'Expected the previous step to lead to /a, but the page is on https://x/b');
});

test('a wait-for-url or dialog step is not what triggered a request', () => {
  assert.equal(isTriggerStep({ actionType: 'wait-for-url' }), false);
  assert.equal(isTriggerStep({ actionType: 'dialog' }), false);
  assert.equal(isTriggerStep({ actionType: 'press' }), true);
});

test('dialog override: armed answers in order, defaults for the rest, every call relayed to storage under its slot', () => {
  const dom = new JSDOM('<body></body>', { url: 'https://x.test/' });
  const w = dom.window;
  const stored = {};
  installDialogRelay(w.document, { set: (o) => { Object.assign(stored, JSON.parse(JSON.stringify(o))); return Promise.resolve(); } });
  installDialogRelay(w.document, { set: () => { throw new Error('installed twice'); } });
  // the function is injected into the page: run it with the page's globals
  const inPage = (...args) => { const g = { window: global.window, document: global.document, CustomEvent: global.CustomEvent }; global.window = w; global.document = w.document; global.CustomEvent = w.CustomEvent; try { return installDialogOverrides(...args); } finally { Object.assign(global, g); } };
  const call = (fn) => { const g = { window: global.window, document: global.document, CustomEvent: global.CustomEvent }; global.window = w; global.document = w.document; global.CustomEvent = w.CustomEvent; try { return fn(); } finally { Object.assign(global, g); } };
  const steps = [{ action_type: 'click' }, { action_type: 'dialog', value: '{"type":"confirm","accepted":true}' }, { action_type: 'dialog', value: '{"type":"prompt","accepted":true,"promptText":"Ada"}' }];
  inPage(dialogLookahead(steps, 0), 'r1:1', DIALOG_EVENT);
  assert.equal(call(() => w.confirm('Delete?')), true);
  assert.equal(call(() => w.prompt('Name?', 'x')), 'Ada');
  assert.equal(call(() => w.confirm('again?')), false, 'un-armed confirm is dismissed');
  assert.equal(call(() => w.prompt('again?')), null, 'un-armed prompt is dismissed');
  assert.equal(call(() => w.alert('done')), undefined);
  assert.deepEqual(stored[`${DIALOG_STORAGE_PREFIX}r1:1`].map(d => [d.type, d.message, d.accepted, d.armed, d.promptText]), [
    ['confirm', 'Delete?', true, true, null], ['prompt', 'Name?', true, true, 'Ada'], ['confirm', 'again?', false, false, null], ['prompt', 'again?', false, false, null], ['alert', 'done', true, false, null],
  ]);
  // re-arming for the next step: new answers, new slot, the same installed functions
  const confirmFn = w.confirm;
  inPage([{ type: 'confirm', accepted: false }], 'r1:2', DIALOG_EVENT);
  assert.equal(w.confirm, confirmFn);
  assert.equal(call(() => w.confirm('x')), false);
  assert.equal(stored[`${DIALOG_STORAGE_PREFIX}r1:2`].length, 1);
  assert.equal(noDialogMessage('confirm'), 'Expected a confirm dialog after the previous step, but none appeared');
});
