// Shadow DOM: the recorder sees the real target inside an open shadow root, the generator
// produces ` >> ` chains that resolve to it, uniqueness checks pierce shadow roots like
// Playwright does, and the in-browser replay finds the element again.
import { JSDOM } from 'jsdom';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { generateSelectors, detectLocatorType } from './SelectorGenerator.js';
import { queryDeep, allElementsDeep, shadowPathOf, textPart } from './shadowQuery.js';
import { generateShadowChain, partCandidates } from './strategies/shadowChain.js';
import { resolvesTo, countMatches } from './uniquenessResolver.js';
import { scoreSelector, selectorKind } from './scoring.js';
import EventRecorder from '../recorder/EventRecorder.js';
import { findElement } from '../replay/stepExecutor.js';

function setupDOM(html) {
  const dom = new JSDOM(html, { url: 'https://example.com/' });
  global.window = dom.window;
  global.document = dom.window.document;
  global.XPathResult = dom.window.XPathResult;
  global.Element = dom.window.Element;
  global.Node = dom.window.Node;
  global.ShadowRoot = dom.window.ShadowRoot;
  global.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  global.CSS = { escape: (v) => String(v).replace(/([^\w-])/g, '\\$1') };
  // jsdom has no layout: everything is visible unless hidden.
  dom.window.Element.prototype.getBoundingClientRect = function () { const h = this.hasAttribute('hidden'); return { width: h ? 0 : 10, height: h ? 0 : 10, top: 0, left: 0, right: 10, bottom: 10 }; };
  return dom;
}

// <my-app> ─shadow─> <my-cart> ─shadow─> rows with Remove buttons; a light-DOM twin button too.
function buildCartPage() {
  const dom = setupDOM(`<html><body><main><button class="btn" id="light-remove"><span>Remove</span></button><my-app></my-app></main></body></html>`);
  const app = document.querySelector('my-app');
  const appRoot = app.attachShadow({ mode: 'open' });
  appRoot.innerHTML = '<header><h1>Shop</h1></header><my-cart data-testid="cart"></my-cart>';
  const cart = appRoot.querySelector('my-cart');
  const cartRoot = cart.attachShadow({ mode: 'open' });
  cartRoot.innerHTML = `
    <ul>
      <li class="row"><span class="name">Item A</span><button class="btn"><span>Remove</span></button></li>
      <li class="row"><span class="name">Item B</span><button class="btn" data-qa="remove-b"><span>Remove</span></button></li>
    </ul>`;
  const buttons = cartRoot.querySelectorAll('button');
  return { dom, app, cart, cartRoot, rowA: buttons[0], rowB: buttons[1] };
}

describe('shadow query engine', () => {
  test('CSS pierces open shadow roots, chains enter hosts, XPath stays in the light DOM', () => {
    const { rowA, rowB } = buildCartPage();
    assert.equal(queryDeep('button.btn').length, 3, 'light twin + two shadow buttons');
    assert.equal(countMatches('button.btn'), 3);
    assert.deepEqual(queryDeep('my-app >> my-cart >> [data-qa="remove-b"]'), [rowB]);
    assert.deepEqual(queryDeep(`my-cart >> li.row:nth-of-type(1) >> ${textPart('Remove')}`), [rowA]);
    assert.equal(queryDeep('//button').length, 1, 'XPath does not see inside shadow roots');
    assert.equal(shadowPathOf(rowB).length, 2);
    assert.ok(allElementsDeep(document).includes(rowB));
  });

  test('text= picks the tightest element and tolerates whitespace', () => {
    setupDOM(`<html><body><div id="wrap"> <button>  Save <span>now</span> </button> </div></body></html>`);
    const button = document.querySelector('button');
    assert.deepEqual(queryDeep('text="Save now"'), [button]);
    assert.deepEqual(queryDeep('text="now"'), [button.querySelector('span')]);
  });
});

describe('generator', () => {
  test('an element inside nested shadow roots gets a verified chain as its first locator', () => {
    const { rowB, rowA } = buildCartPage();
    const chainB = generateSelectors(rowB);
    assert.ok(chainB.length > 0);
    assert.ok(chainB.every(s => resolvesTo(s, rowB)), chainB.join('\n'));
    assert.match(chainB[0], / >> /);
    assert.match(chainB[0], /remove-b/);
    assert.equal(detectLocatorType(chainB[0]), 'css');
    // Without a test attribute, the Item A button is still named through its row and caption.
    const chainA = generateSelectors(rowA);
    assert.ok(chainA.length > 0, 'a chain exists for the row without attributes');
    assert.ok(chainA.every(s => resolvesTo(s, rowA)), chainA.join('\n'));
    assert.ok(generateShadowChain(rowA).some(s => s.startsWith('my-app >> ') || s.startsWith('[data-testid="cart"]') || s.includes('my-cart')));
  });

  test('a light-DOM selector with a twin inside a shadow root is not accepted as unique', () => {
    const { dom } = buildCartPage();
    const light = document.querySelector('#light-remove');
    const chain = generateSelectors(light);
    assert.ok(!chain.includes('button.btn'), chain.join('\n'));
    assert.ok(chain.every(s => resolvesTo(s, light)), chain.join('\n'));
    void dom;
  });

  test('host parts prefer a test attribute, then the custom element tag', () => {
    const { cart, app } = buildCartPage();
    assert.deepEqual(partCandidates(cart, app.shadowRoot, 2), ['[data-testid="cart"]', 'my-cart']);
    assert.deepEqual(partCandidates(app, document, 2), ['my-app']);
  });

  test('chains are scored by their inner part plus a bonus per named host', () => {
    assert.equal(selectorKind('my-app >> my-cart >> [data-qa="remove-b"]'), 'test-attr');
    assert.ok(scoreSelector('my-app >> my-cart >> [data-qa="remove-b"]') > scoreSelector('my-cart >> text="Remove"'));
    assert.ok(scoreSelector('my-cart >> text="Remove"') > scoreSelector('button.btn'));
  });
});

describe('recorder and replay', () => {
  test('a click inside a shadow root is recorded against the inner button, not the host', () => {
    const { rowB } = buildCartPage();
    const recorded = [];
    const recorder = new EventRecorder((action) => recorded.push(action));
    recorder.start();
    recorded.length = 0;
    rowB.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, composed: true }));
    recorder.stop();
    assert.equal(recorded.length, 1, 'one click recorded');
    const action = recorded[0];
    assert.equal(action.actionType, 'click');
    assert.ok(action.locatorValues.length > 0);
    assert.ok(action.locatorValues.every(s => resolvesTo(s, rowB)), action.locatorValues.join('\n'));
  });

  test('the in-browser replay resolves a shadow chain by consensus', async () => {
    const { rowB } = buildCartPage();
    const r = await findElement({ locator_value_1: 'my-app >> my-cart >> [data-qa="remove-b"]', locator_value_2: 'my-cart >> li.row:nth-of-type(2) >> text="Remove"', locator_value_3: 'button.btn' }, 300);
    assert.equal(r.el, rowB);
    assert.deepEqual(r.locatorLog.attempts.map(a => a.outcome), ['used', 'agree', 'agree']);
  });
});
