import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frameChainOf, frameUrlMatch, pickFrameByUrl, frameNotFoundMessage } from './frameMatch.js';
import { runHosts } from './runHosts.js';

test('frameChainOf: null for a step on the page, the hops for a step in a frame', () => {
  assert.equal(frameChainOf({ action_type: 'click' }), null);
  assert.equal(frameChainOf({ frame_chain: [] }), null);
  assert.equal(frameChainOf({ frame_chain: 'not json' }), null);
  const hops = [{ selectors: ['#pay', '', 3], url: 'http://a.test/f', name: 'pay' }];
  assert.deepEqual(frameChainOf({ frame_chain: hops }), [{ selectors: ['#pay'], url: 'http://a.test/f', name: 'pay' }]);
  assert.deepEqual(frameChainOf({ frame_chain: JSON.stringify(hops) }), [{ selectors: ['#pay'], url: 'http://a.test/f', name: 'pay' }]);
});

test('the recorded address finds one frame; two candidates are not an answer', () => {
  assert.equal(frameUrlMatch('http://a.test/f?x=1#top', 'http://a.test/f?x=1'), 2);
  assert.equal(frameUrlMatch('http://a.test/f?x=1', 'http://a.test/f?x=2'), 1);
  assert.equal(frameUrlMatch('http://a.test/f', 'http://b.test/f'), 0);
  assert.equal(pickFrameByUrl('http://a.test/f?s=1', ['http://a.test/f?s=2', 'http://a.test/f?s=1']), 1);
  assert.equal(pickFrameByUrl('http://a.test/f', ['http://a.test/f?a', 'http://a.test/f?b']), -1);
  assert.equal(pickFrameByUrl('http://a.test/f', []), -1);
});

test('the failure names the frame', () => {
  assert.match(frameNotFoundMessage({ selectors: ['#pay'], url: null, name: 'pay' }, 0, 1, 15000), /recorded inside a frame, and the frame "pay" was not found on the page within 15000ms/);
});

test('a run in this browser asks about the site of a frame the test acts in', () => {
  const actions = [
    { url: 'https://shop.test/checkout' },
    { url: 'https://shop.test/checkout', frame_chain: [{ selectors: ['#pay'], url: 'https://pay.test/form' }] },
    { url: 'https://shop.test/checkout', frame_chain: JSON.stringify([{ selectors: [], url: 'https://cdn.test/widget' }]) },
  ];
  assert.deepEqual(runHosts(actions), ['cdn.test', 'pay.test', 'shop.test']);
});
