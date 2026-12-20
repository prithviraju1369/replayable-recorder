import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import PartPicker, { treeSelector } from './PartPicker.js';

let dom, picker, changes, pageClicks;
beforeEach(() => {
  dom = new JSDOM(`<body>
    <main><article class="card" id="c1"><div class="thumb"><img id="pic"></div><a id="name" href="/p">Mug</a><button id="buy"><span id="buy-text">Add to basket</span></button></article>
    <article class="card" id="c2"><button id="buy2">Add to basket</button></article></main>
    <div id="qa-capture-overlay"><button id="own">Next</button></div>
    <div data-qa-extension="true"><button id="own2">x</button></div>
  </body>`, { pretendToBeVisual: true });
  global.window = dom.window; global.document = dom.window.document;
  global.requestAnimationFrame = () => 0; global.cancelAnimationFrame = () => {};
  changes = []; pageClicks = [];
  // The site's own handler: it must hear nothing while parts are picked.
  document.body.addEventListener('click', (e) => pageClicks.push(e.target.id));
  picker = new PartPicker({ onChange: (els) => changes.push(els.map(e => e.id || e.tagName)) });
});
afterEach(() => { picker.stop(); delete global.window; delete global.document; });

const click = (id) => { const el = document.getElementById(id); const e = new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }); el.dispatchEvent(e); return e; };

test('a click takes a part and is not the site\'s click; a second click takes it out', () => {
  picker.start();
  const e = click('buy2');
  assert.deepEqual(picker.elements.map(x => x.id), ['buy2']);
  assert.equal(e.defaultPrevented, true);
  assert.deepEqual(pageClicks, []);
  click('name');
  assert.deepEqual(picker.elements.map(x => x.id), ['buy2', 'name']);
  click('buy2');
  assert.deepEqual(picker.elements.map(x => x.id), ['name']);
  assert.deepEqual(changes.at(-1), ['name']);
});

test('the recorder\'s own buttons are never parts and keep their clicks', () => {
  picker.start();
  let heard = 0;
  document.getElementById('own').addEventListener('click', () => { heard++; });
  click('own'); click('own2');
  assert.equal(picker.elements.length, 0);
  assert.equal(heard, 1);
});

test('"take the part around it": the words of a button, the button, the card, never the page', () => {
  picker.start();
  assert.equal(picker.canWiden(), false);
  click('buy-text');
  assert.equal(picker.widenLast(), true);
  assert.deepEqual(picker.elements.map(x => x.id), ['buy']);
  picker.widenLast();
  assert.deepEqual(picker.elements.map(x => x.id), ['c1']);
  picker.widenLast();                       // <main>
  assert.equal(picker.elements[0].tagName, 'MAIN');
  assert.equal(picker.canWiden(), false);   // around it is the page itself
  assert.equal(picker.widenLast(), false);
});

test('widening onto a part that is taken already only drops the inner one', () => {
  picker.start();
  click('c1'); click('pic');
  picker.widenLast();                       // .thumb
  picker.widenLast();                       // the card, taken already
  assert.deepEqual(picker.elements.map(x => x.id), ['c1']);
});

test('after stop the site hears its clicks again, and the picker left nothing on the page', () => {
  picker.start();
  assert.ok(document.querySelector('[data-qa-extension] , style[data-qa-extension]'));
  picker.stop();
  click('buy2');
  assert.deepEqual(pageClicks, ['buy2']);
  assert.equal(document.querySelectorAll('body > [data-qa-extension="true"]').length, 1);   // the fixture's own
  assert.equal(document.querySelectorAll('head style[data-qa-extension]').length, 0);
});

test('treeSelector names an element by its place, so the same element is found again', () => {
  const el = document.getElementById('buy2');
  assert.equal(document.querySelector(treeSelector(el)), el);
});

test('the number of a taken part sits beside it on the left, inside only when the part touches the window\'s edge', async () => {
  const { tagPlace } = await import('./PartPicker.js');
  assert.equal(tagPlace({ left: 204, top: 200 }), 'right: calc(100% + 2px); top: calc(50% - 9px)');
  assert.equal(tagPlace({ left: 0, top: 0 }), 'left: 0; top: calc(50% - 9px)');
});
