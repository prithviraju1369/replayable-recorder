import { JSDOM } from 'jsdom';
const dom = new JSDOM('<html><body></body></html>', { url: 'https://shop.example.com/cart' });
global.window = dom.window;
global.document = dom.window.document;

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { decideNavigationKind, buildNavigationStep, INTERACTION_WINDOW_MS } from './navigationStep.js';

const nav = (transitionType, transitionQualifiers = [], timeStamp = 100_000) => ({ id: 1, url: 'https://shop.example.com/orders/8213?ref=cart', transitionType, transitionQualifiers, timeStamp });

describe('decideNavigationKind', () => {
  test('the first step of a session is always navigate', () => {
    assert.equal(decideNavigationKind({ navigation: nav('link'), lastInteractionAt: 99_000, isFirstStep: true }), 'navigate');
  });

  test('loads the user asked for by address are navigate, even right after a click', () => {
    for (const type of ['typed', 'generated', 'auto_bookmark', 'reload', 'keyword', 'start_page']) {
      assert.equal(decideNavigationKind({ navigation: nav(type), lastInteractionAt: 99_900 }), 'navigate', type);
    }
    assert.equal(decideNavigationKind({ navigation: nav('link', ['forward_back']), lastInteractionAt: 99_900 }), 'navigate');
    assert.equal(decideNavigationKind({ navigation: nav('link', ['from_address_bar']), lastInteractionAt: 99_900 }), 'navigate');
  });

  test('a link / form submit within 10 s of an interaction step is wait-for-url', () => {
    assert.equal(decideNavigationKind({ navigation: nav('link'), lastInteractionAt: 99_000 }), 'wait-for-url');
    assert.equal(decideNavigationKind({ navigation: nav('form_submit', ['server_redirect']), lastInteractionAt: 100_000 - INTERACTION_WINDOW_MS }), 'wait-for-url');
  });

  test('no recent interaction, or no navigation details → navigate', () => {
    assert.equal(decideNavigationKind({ navigation: nav('link'), lastInteractionAt: 100_000 - INTERACTION_WINDOW_MS - 1 }), 'navigate');
    assert.equal(decideNavigationKind({ navigation: nav('link'), lastInteractionAt: null }), 'navigate');
    assert.equal(decideNavigationKind({ navigation: null, lastInteractionAt: Date.now() }), 'navigate');
  });
});

describe('buildNavigationStep', () => {
  test('wait-for-url: path pattern with ids wildcarded, full committed URL kept, stamped at the commit', () => {
    const step = buildNavigationStep({ url: 'https://shop.example.com/ignored', navigation: nav('link'), lastInteractionAt: 99_500, now: 101_000 });
    assert.equal(step.actionType, 'wait-for-url');
    assert.equal(step.value, '/orders/*');
    assert.equal(step.url, 'https://shop.example.com/orders/8213?ref=cart');
    assert.deepEqual(step.locatorValues, []);
    assert.equal(step.locatorType, null);
    assert.equal(step.capturedAt, 100_000);
  });

  test('navigate: absolute URL as before', () => {
    const step = buildNavigationStep({ url: 'https://shop.example.com/cart', navigation: nav('typed'), lastInteractionAt: 99_500, now: 101_000 });
    assert.equal(step.actionType, 'navigate');
    assert.equal(step.url, 'https://shop.example.com/orders/8213?ref=cart');
    assert.equal(step.value, null);
  });

  test('a reload says so, so that a replay loads the page again', () => {
    const step = buildNavigationStep({ url: 'https://shop.example.com/cart', navigation: nav('reload'), lastInteractionAt: 99_500, now: 101_000 });
    assert.equal(step.actionType, 'navigate');
    assert.equal(step.value, 'reload');
    // The first step opens the page, whatever Chrome calls the load; back and forward are not a reload.
    assert.equal(buildNavigationStep({ url: 'https://shop.example.com/cart', navigation: nav('reload'), isFirstStep: true, now: 101_000 }).value, null);
    assert.equal(buildNavigationStep({ url: 'https://shop.example.com/cart', navigation: nav('link', ['forward_back']), now: 101_000 }).value, null);
    assert.equal(buildNavigationStep({ url: 'https://shop.example.com/cart', navigation: null, now: 101_000 }).value, null);
  });

  test('without navigation details the page address and the current time are used', () => {
    const step = buildNavigationStep({ url: 'https://shop.example.com/cart', isFirstStep: true, now: 5000 });
    assert.equal(step.actionType, 'navigate');
    assert.equal(step.url, 'https://shop.example.com/cart');
    assert.equal(step.capturedAt, 5000);
  });

  test('never stamped before the step that caused it (prerendered page) nor in the future', () => {
    const early = buildNavigationStep({ url: 'x', navigation: nav('link', [], 90_000), lastInteractionAt: 95_000, now: 96_000 });
    assert.equal(early.actionType, 'wait-for-url');
    assert.equal(early.capturedAt, 95_001);
    const late = buildNavigationStep({ url: 'x', navigation: nav('link', [], 99_000), lastInteractionAt: 98_000, now: 98_500 });
    assert.equal(late.capturedAt, 98_500);
  });
});

// ── Back / Forward to a page that loads (third review round, 2026-12-07) ──
import { buildHistorySteps, decideNavigationKind as kindOf3 } from './navigationStep.js';

test('"Go back" / "Go forward" steps for a load the person made with the browser\'s buttons', () => {
  const navigation = { transitionType: 'link', transitionQualifiers: ['forward_back'], timeStamp: 5000 };
  const one = buildHistorySteps({ url: 'https://shop.test/list', move: { value: 'back', times: 1 }, navigation, lastInteractionAt: 3000, now: 6000 });
  assert.equal(one.length, 1);
  assert.deepEqual([one[0].actionType, one[0].value, one[0].url, one[0].capturedAt, one[0].locatorValues.length], ['history', 'back', 'https://shop.test/list', 5000, 0]);
  const two = buildHistorySteps({ url: 'https://shop.test/a', move: { value: 'forward', times: 2 }, navigation, lastInteractionAt: 5200, now: 6000 });
  assert.deepEqual(two.map(s => [s.value, s.capturedAt]), [['forward', 5201], ['forward', 5202]], 'one step per entry, after the step before');
});

test('a load made by the site\'s own back button is the click\'s effect: the flow arrives there', () => {
  const navigation = { transitionType: 'link', transitionQualifiers: ['forward_back'], timeStamp: 5000 };
  assert.equal(kindOf3({ navigation, lastInteractionAt: 4800 }), 'navigate', 'as before when nothing says a step made it');
  assert.equal(kindOf3({ navigation, lastInteractionAt: 4800, stepMadeIt: true }), 'wait-for-url');
  assert.equal(kindOf3({ navigation, lastInteractionAt: null, stepMadeIt: true }), 'navigate', 'no step to be the cause: as before');
  // The page gone back to had been opened by a typed address: the browser still calls the load "typed".
  assert.equal(kindOf3({ navigation: { ...navigation, transitionType: 'typed' }, lastInteractionAt: 4800, stepMadeIt: true }), 'wait-for-url');
  assert.equal(kindOf3({ navigation: { transitionType: 'typed', transitionQualifiers: [], timeStamp: 5000 }, lastInteractionAt: 4800, stepMadeIt: true }), 'navigate', 'not a move in the history: a typed address is one');
  assert.equal(kindOf3({ navigation: { ...navigation, transitionQualifiers: ['forward_back', 'from_address_bar'] }, lastInteractionAt: 4800, stepMadeIt: true }), 'navigate', 'an address the person typed stays one');
});

// Third look, 2026-12-07: one click on a link gave "Click", "Arrive on …", "Wait 2 seconds".
test('a page that a step loaded at once needs no step of its own; a slow one keeps its wait', async () => {
  const { loadNeedsStep, QUICK_LOAD_MS } = await import('./navigationStep.js');
  const nav = { transitionType: 'link', transitionQualifiers: [], timeStamp: 10_000 };
  assert.equal(loadNeedsStep({ kind: 'wait-for-url', navigation: nav, lastInteractionAt: 9_700 }), false);
  assert.equal(loadNeedsStep({ kind: 'wait-for-url', navigation: nav, lastInteractionAt: 10_000 - QUICK_LOAD_MS }), false);
  assert.equal(loadNeedsStep({ kind: 'wait-for-url', navigation: nav, lastInteractionAt: 10_000 - QUICK_LOAD_MS - 1 }), true);
  // An address the person chose is always a step; so is a load of which the time is not known.
  assert.equal(loadNeedsStep({ kind: 'navigate', navigation: nav, lastInteractionAt: 9_700 }), true);
  assert.equal(loadNeedsStep({ kind: 'wait-for-url', navigation: null, lastInteractionAt: 9_700 }), true);
  assert.equal(loadNeedsStep({ kind: 'wait-for-url', navigation: nav, lastInteractionAt: null }), true);
});

test('resumed on another page than it was paused on: the test opens that page; on the same one, or not known, nothing', async () => {
  const { resumedElsewhere } = await import('./navigationStep.js');
  assert.equal(resumedElsewhere('https://shop.example.com/a', 'https://shop.example.com/b'), true);
  assert.equal(resumedElsewhere('https://shop.example.com/a', 'https://shop.example.com/a'), false);
  assert.equal(resumedElsewhere(null, 'https://shop.example.com/a'), false);
  assert.equal(resumedElsewhere(undefined, 'https://shop.example.com/a'), false);
});
