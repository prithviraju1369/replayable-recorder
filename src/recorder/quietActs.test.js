// A click or an Escape that did nothing is not a step (third look, 2026-12-07).
import { JSDOM } from 'jsdom';
const dom = new JSDOM('<html><body></body></html>', { url: 'https://example.com/app', pretendToBeVisual: true });
global.window = dom.window;
global.document = dom.window.document;
global.XPathResult = dom.window.XPathResult;
global.CSS = { escape: (s) => String(s).replace(/([^a-zA-Z0-9_-])/g, '\\$1') };

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import EventRecorder, { keyToPress } from './EventRecorder.js';
import { actsOnSomething, somethingToClose, QUIET_MS } from './quietActs.js';

let recorder, recorded;
const add = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); const el = t.content.firstChild; document.body.appendChild(el); return el; };
const click = (el) => el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
const esc = (el = document.body) => el.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
const tick = (ms) => new Promise(r => setTimeout(r, ms));
const types = () => recorded.map(a => a.actionType);
beforeEach(() => { document.body.innerHTML = ''; recorded = []; recorder = new EventRecorder((action) => recorded.push(action)); recorder.start(); });
afterEach(() => recorder.stop());

test('what a person can act on, by what the page says of it', () => {
  const html = '<main><h1 id="h">Books to Scrape</h1><p id="p">We love being scraped</p><a id="a" href="/x"><span id="in-a">next</span></a>'
    + '<div id="r" role="button"><b id="in-r">Open</b></div><div id="t" tabindex="0">row</div><div id="t2" tabindex="-1"><i id="in-t2">x</i></div>'
    + '<div id="oc" onclick="go()">go</div><label id="l">Name</label><canvas id="c"></canvas><my-widget id="w"></my-widget><div id="region" role="region"><span id="in-region">plain</span></div>'
    + '<div id="ptr" style="cursor:pointer"><span id="in-ptr">card</span></div></main>';
  document.body.innerHTML = html;
  const acts = (id) => actsOnSomething(document.getElementById(id), dom.window);
  for (const id of ['a', 'in-a', 'r', 'in-r', 't', 'oc', 'l', 'c', 'w', 'ptr']) assert.equal(acts(id), true, id);
  for (const id of ['h', 'p', 't2', 'in-t2', 'region', 'in-region']) assert.equal(acts(id), false, id);
  assert.equal(actsOnSomething(document.body, dom.window), false);
  assert.equal(actsOnSomething(null), true, 'not known: recorded');
});

test('a click on empty space or plain text that changes nothing is not a step', async () => {
  const heading = add('<h1>Books to Scrape We love being scraped</h1>');
  await tick(5);   // the page was drawn before the click
  click(heading);
  click(document.body);
  assert.deepEqual(types(), [], 'held, not recorded at once');
  await tick(QUIET_MS + 80);
  assert.deepEqual(types(), []);
});

test('a click on a widget built from plain boxes is a step: the page changed', async () => {
  const box = add('<div id="tile"><span>Sauce Labs Backpack</span></div>');
  box.addEventListener('click', () => { box.setAttribute('data-open', 'yes'); });
  click(box.firstChild);
  await tick(30);
  assert.deepEqual(types(), ['click']);
  // A click beside an open menu that closes it: the same.
  const menu = add('<ul id="menu"><li>One</li></ul>');
  const beside = add('<p id="beside">text</p>');
  document.addEventListener('click', (e) => { if (e.target === beside) menu.remove(); });
  click(beside);
  await tick(30);
  assert.deepEqual(types(), ['click', 'click']);
});

test('a held click keeps its place: it is stamped when it was made and comes before the next step', async () => {
  const box = add('<div id="late">late</div>');
  const button = add('<button id="go">Go</button>');
  box.addEventListener('click', () => setTimeout(() => box.setAttribute('data-done', '1'), 60));
  const before = Date.now();
  click(box);
  await tick(150);
  click(button);
  assert.deepEqual(types(), ['click', 'click']);
  assert.ok(recorded[0].capturedAt >= before && recorded[0].capturedAt <= recorded[1].capturedAt);
  assert.ok(recorded[0].locatorValues.includes('#late'));
});

test('a click on a link, a button or a field is recorded at once, whatever follows', () => {
  click(add('<a href="#x" id="lnk">next</a>'));
  click(add('<button id="b">Add</button>'));
  assert.deepEqual(types(), ['click', 'click']);
});

test('the page being left, or a request it sent after the click, says the click did something', async () => {
  const one = add('<div id="one">one</div>');
  click(one);
  recorder.noteChange();           // beforeunload
  recorder.flushPending();
  assert.deepEqual(types(), ['click']);
  const two = add('<div id="two">two</div>');
  await tick(20);
  const at = Date.now();
  click(two);
  recorder.noteChange(at - 5000);  // a request that began long before the click: not its doing
  assert.deepEqual(types(), ['click']);
  recorder.noteChange(Date.now()); // one that began after it
  assert.deepEqual(types(), ['click', 'click']);
});

test('Escape with nothing open that the page does not react to is not a step', async () => {
  add('<p>Nothing is open here</p>');
  await tick(5);
  assert.equal(somethingToClose(document), false);
  esc();
  await tick(QUIET_MS + 80);
  assert.deepEqual(types(), []);
});

test('Escape that closes something on the page stays a step', async () => {
  // Something open by what the page says of it: at once.
  const dialog = add('<div role="dialog">Really?</div>');
  assert.equal(somethingToClose(document), true);
  esc();
  assert.deepEqual(recorded.map(a => `${a.actionType}:${a.value}`), ['press:Escape']);
  dialog.remove();
  await tick(20);
  // A box the page closes on Escape, with no role to say so: the page reacted.
  const pop = add('<div class="popover">More</div>');
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') pop.remove(); });
  esc();
  await tick(30);
  assert.deepEqual(recorded.map(a => `${a.actionType}:${a.value}`), ['press:Escape', 'press:Escape']);
  // The recorder's own things do not count as the page's.
  const own = add('<div data-qa-extension="true" role="dialog">card</div>');
  assert.equal(somethingToClose(document, (el) => !!(el.closest && el.closest('[data-qa-extension]'))), false);
  own.remove();
});

test('the browser\'s own Back and Forward keys are not a "Press" step', () => {
  for (const key of ['[', ']', 'ArrowLeft', 'ArrowRight']) assert.equal(keyToPress({ key, metaKey: true }), null, key);
  assert.equal(keyToPress({ key: 'ArrowLeft', altKey: true }), null);
  assert.equal(keyToPress({ key: 'k', metaKey: true }), 'Meta+k');
  assert.equal(keyToPress({ key: 'ArrowLeft', ctrlKey: true }), 'Control+ArrowLeft');
});
