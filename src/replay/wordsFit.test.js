// What a check takes for the thing it was recorded on: the runner's cases, in this browser's
// replay (wordsFit.js; jsdom has no layout, so every element has a box).
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<html><body></body></html>', { url: 'https://shop.test/cart?x=1' });
global.window = dom.window;
global.document = dom.window.document;
global.XPathResult = dom.window.XPathResult;
global.Element = dom.window.Element;
global.Node = dom.window.Node;
global.NodeFilter = dom.window.NodeFilter;
global.HTMLInputElement = dom.window.HTMLInputElement;
global.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
global.MouseEvent = dom.window.MouseEvent;
global.PointerEvent = dom.window.MouseEvent; // jsdom lacks PointerEvent; the sequence still fires
global.InputEvent = dom.window.InputEvent;
global.Event = dom.window.Event;
global.DragEvent = dom.window.MouseEvent;
global.DataTransfer = class { constructor() { this.data = {}; } setData(k, v) { this.data[k] = v; } getData(k) { return this.data[k]; } };
global.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
global.CSS = { escape: (s) => String(s).replace(/([^a-zA-Z0-9_-])/g, '\\$1') };
global.chrome = { runtime: { sendMessage: async () => ({ ok: false, error: 'no sw in tests' }), getManifest: () => ({ version: 'test' }) }, storage: { local: { get: (k, cb) => cb({}), set: (v, cb) => cb && cb() } } };
// Visibility: jsdom returns an empty box for everything; give elements a box unless they
// carry data-hidden.
dom.window.Element.prototype.getBoundingClientRect = function () {
  if (this.hasAttribute('data-hidden')) return { width: 0, height: 0, left: 0, top: 0, right: 0, bottom: 0 };
  const left = Number(this.getAttribute('data-left') || 0), top = Number(this.getAttribute('data-top') || 0);
  return { width: 100, height: 20, left, top, right: left + 100, bottom: top + 20 };
};
dom.window.Element.prototype.scrollIntoView = function () {};
dom.window.HTMLElement.prototype.scrollIntoView = function () {};
document.elementFromPoint = () => null;

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findElement, executeStep } from './stepExecutor.js';
import { wordsOf, locatorsOf } from './wordsFit.js';
import { CASES, CLICKED, SHADOW } from './wordsFit.cases.js';

const stepOf = ({ step, locators }) => ({ id: 'a1', sequence: 1, url: 'https://shop.test/cart', ...step, ...Object.fromEntries(locators.map((l, i) => [`locator_value_${i + 1}`, l])) });
const named = (start) => CASES.find(c => c.name.startsWith(start));
const look = (action) => findElement(action, 300, { healGraceMs: 50, words: wordsOf(action, locatorsOf(action)) });

for (const c of CASES) test(c.name, async () => {
  document.body.innerHTML = c.html;
  if (c.found) { assert.equal((await look(stepOf(c))).el.id, c.found); return; }
  await assert.rejects(look(stepOf(c)), (err) => { assert.match(err.message, /^Not found on the page after .*nothing there reads “/); assert.ok(c.missing === null ? !err.message.includes('The closest') : err.message.includes(`The closest reads “${c.missing}”`), err.message); return true; });
});
for (const c of CLICKED) test(`click: ${c.name}`, async () => {
  document.body.innerHTML = c.html;
  const got = findElement(stepOf(c), 300, { healGraceMs: 50 });
  if (c.found) assert.equal((await got).el.id, c.found);
  else await assert.rejects(got, (err) => { assert.ok(err.message.includes(`nothing there reads “Sign in”. The closest reads “${c.missing}”.`), err.message); return true; });
});
test('inside a web component', async () => {
  document.body.innerHTML = `<${SHADOW.host}></${SHADOW.host}>`;
  document.querySelector(SHADOW.host).attachShadow({ mode: 'open' }).innerHTML = SHADOW.inside;
  assert.equal((await look(stepOf(SHADOW))).el.id, SHADOW.found);
});
test('"only if shown": a check whose words are not there is skipped, not failed', async () => {
  const c = named('shop: "is shown"');
  document.body.innerHTML = c.html;
  assert.equal((await executeStep({ ...stepOf(c), only_if_shown: true }, { onlyIfShownMs: 200 })).notShown, true);
});
