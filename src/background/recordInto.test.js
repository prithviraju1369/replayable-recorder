import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recordIntoStartUrl, recordIntoRefusal } from './recordInto.js';

const steps = [
  { sequence: 1, action_type: 'navigate', url: 'https://shop.test/', value: null },
  { sequence: 2, action_type: 'click', url: 'https://shop.test/' },
  { sequence: 3, action_type: 'wait-for-url', url: 'https://shop.test/cart' },
  { sequence: 4, action_type: 'click', url: 'https://shop.test/cart' },
  { sequence: 5, action_type: 'wait', url: null },
];

test('start address: the one asked for, else the page at that step', () => {
  assert.equal(recordIntoStartUrl({ startUrl: 'https://other.test/x', actions: steps, afterSequence: 2 }), 'https://other.test/x');
  assert.equal(recordIntoStartUrl({ startUrl: 'javascript:alert(1)', actions: steps, afterSequence: 4 }), 'https://shop.test/cart');
  assert.equal(recordIntoStartUrl({ actions: steps, afterSequence: 2 }), 'https://shop.test/');
  assert.equal(recordIntoStartUrl({ actions: steps, afterSequence: 5 }), 'https://shop.test/cart');
  assert.equal(recordIntoStartUrl({ actions: steps, afterSequence: 0 }), 'https://shop.test/');
  assert.equal(recordIntoStartUrl({ actions: [{ sequence: 1, action_type: 'navigate', url: 'about:blank', value: 'https://a.test/' }], afterSequence: 1 }), 'https://a.test/');
  assert.equal(recordIntoStartUrl({ actions: [], afterSequence: 0 }), null);
});

test('refused for another workspace, an expired sign-in, a test still being recorded', () => {
  const me = { org: { id: 'o1', name: 'Acme' } };
  assert.match(recordIntoRefusal({ status: 404, session: null, me }), /signed in to the workspace “Acme”, which does not have this test/);
  assert.match(recordIntoRefusal({ status: 200, session: { status: 'completed' }, me, orgId: 'o2' }), /Switch workspace/);
  assert.match(recordIntoRefusal({ status: 401, session: null }), /Sign in again/);
  assert.match(recordIntoRefusal({ status: 200, session: { status: 'recording' }, me }), /still being recorded/);
  assert.match(recordIntoRefusal({ status: 500, session: null }), /answered 500/);
  assert.equal(recordIntoRefusal({ status: 200, session: { status: 'completed' }, me, orgId: 'o1' }), null);
});
