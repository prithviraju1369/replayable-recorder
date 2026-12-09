// Steps must describe the page as it was BEFORE the action: selectors taken before the
// action's own effect, and a click still recorded when its target disappears on the press.
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<html><body></body></html>', { url: 'https://example.com/app', pretendToBeVisual: true });
global.window = dom.window;
global.document = dom.window.document;
global.XPathResult = dom.window.XPathResult;
global.Element = dom.window.Element;
global.MutationObserver = dom.window.MutationObserver;
global.CSS = { escape: (s) => String(s).replace(/([^a-zA-Z0-9_-])/g, '\\$1') };

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import EventRecorder from './EventRecorder.js';
import { collectLandmarks } from '../selectors/landmarks.js';

let recorder, recorded;
const fire = (el, type, init = {}) => el.dispatchEvent(new dom.window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init }));
const tick = () => new Promise(r => setTimeout(r, 5));

beforeEach(() => {
  document.body.innerHTML = '';
  recorded = [];
  recorder = new EventRecorder((action) => recorded.push(action));
  recorder.start();
});
afterEach(() => recorder.stop());

test('an option that acts on mousedown and removes itself is still recorded as a click, after the fill', async () => {
  document.body.innerHTML = '<input id="q"><ul id="list"><li class="opt">London</li></ul>';
  const input = document.getElementById('q'), li = document.querySelector('li');
  input.dispatchEvent(new dom.window.Event('beforeinput', { bubbles: true }));
  input.value = 'lon';
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  li.addEventListener('mousedown', () => { input.value = ''; li.remove(); });
  fire(li, 'mousedown');
  fire(document.body, 'mouseup'); // the option is gone: the release lands elsewhere, no click event follows
  await tick();
  assert.deepEqual(recorded.map(a => a.actionType), ['fill', 'click']);
  assert.equal(recorded[0].value, 'lon');
  assert.ok(recorded[1].locatorValues.some(s => /London|li/.test(s)), 'the click carries the option\'s selectors, taken while it was on the page');
});

test('a click that does arrive for a vanished press is recorded once, on the pressed element', async () => {
  document.body.innerHTML = '<div id="menu"><button id="item">Open</button></div>';
  const item = document.getElementById('item'), menu = document.getElementById('menu');
  item.addEventListener('mousedown', () => item.remove());
  fire(item, 'mousedown');
  fire(menu, 'mouseup');
  fire(menu, 'click'); // browsers send it to the common ancestor
  await tick();
  assert.equal(recorded.length, 1);
  assert.ok(recorded[0].locatorValues.some(s => s.includes('item')));
});

test('an ordinary click is recorded once', async () => {
  document.body.innerHTML = '<button id="b">Go</button>';
  const b = document.getElementById('b');
  fire(b, 'mousedown'); fire(b, 'mouseup'); fire(b, 'click');
  await tick();
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].actionType, 'click');
});

test('a fill keeps the selectors the field had before typing changed the page', () => {
  document.body.innerHTML = '<section><p>Shipping</p></section><section id="s"><input id="city" placeholder="City"><div id="out"></div></section>';
  const input = document.getElementById('city');
  input.dispatchEvent(new dom.window.Event('beforeinput', { bubbles: true }));
  input.value = 'Paris';
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  document.getElementById('out').textContent = 'Picked: Paris'; // what the typing produced
  recorder.flushPending();
  assert.equal(recorded[0].actionType, 'fill');
  assert.ok(!recorded[0].locatorValues.some(s => s.includes('Picked')), recorded[0].locatorValues.join(' | '));
});

test('row landmark: never the target\'s own text or a live region, naming text first', () => {
  document.body.innerHTML = `
    <section><label>Billing</label><span>Other</span></section>
    <section><div role="status">Saved just now</div><span>Size: M</span><label>Newsletter</label><div id="t" contenteditable="true">Fragile</div><button id="btn">Save</button></section>`;
  const forButton = collectLandmarks(document.getElementById('btn')).find(l => l.kind === 'row-text');
  assert.equal(forButton.rowText, 'Newsletter');
  const forEditable = collectLandmarks(document.getElementById('t')).find(l => l.kind === 'row-text');
  assert.notEqual(forEditable.rowText, 'Fragile');
  assert.ok(!/Saved/.test(forEditable.rowText));
});

test('Escape that closes the extension\'s own prompt is not a step; Escape on the page is', () => {
  document.body.innerHTML = '<div id="page">x</div><div role="dialog">A dialog of the page, open</div>';
  let ownUiOpen = true;
  recorder.ownsKey = (e) => e.key === 'Escape' && ownUiOpen;
  const esc = () => document.body.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  esc();
  assert.equal(recorded.length, 0);
  ownUiOpen = false;
  esc();
  assert.deepEqual(recorded.map(a => `${a.actionType}:${a.value}`), ['press:Escape']);
});

// ---- Secrets typed while recording --------------------------------------------------------
import { secretFieldName } from './ValueExtractor.js';
test('secret fields are recognised and named', () => {
  document.body.innerHTML = `<input id="a" type="password" name="password"><input id="b" type="password" name="confirmPassword"><input id="c" type="text" autocomplete="cc-number">
    <input id="d" autocomplete="one-time-code"><input id="e" type="text" name="email"><input id="f" type="password"><input id="g" type="text" autocomplete="new-password" name="pwd2">`;
  const n = (id) => secretFieldName(document.getElementById(id));
  assert.deepEqual([n('a'), n('b'), n('c'), n('d'), n('e'), n('f'), n('g')], ['PASSWORD', 'CONFIRM_PASSWORD', 'CARD_NUMBER', 'ONE_TIME_CODE', null, 'PASSWORD', 'PASSWORD2']);
});
test('a typed password is never a step value: the fill holds a placeholder and carries the secret once', () => {
  document.body.innerHTML = '<input id="user" name="email"><input id="pw" type="password" name="password"><button id="go">Sign in</button>';
  const user = document.getElementById('user'), pw = document.getElementById('pw'), go = document.getElementById('go');
  const type = (el, v) => { el.dispatchEvent(new dom.window.Event('beforeinput', { bubbles: true })); el.value = v; el.dispatchEvent(new dom.window.Event('input', { bubbles: true })); };
  type(user, 'ada@example.com'); type(pw, 'hunter2');
  fire(pw, 'mousedown'); fire(pw, 'mouseup'); fire(pw, 'click');       // a click on the filled password box
  fire(go, 'mousedown'); fire(go, 'mouseup'); fire(go, 'click');
  const fillPw = recorded.find(a => a.actionType === 'fill' && a.secretValue);
  assert.equal(fillPw.value, '{{PASSWORD}}');
  assert.equal(fillPw.secretValue, 'hunter2');
  assert.equal(recorded.find(a => a.actionType === 'fill' && !a.secretValue).value, 'ada@example.com');
  const all = JSON.stringify(recorded.map(({ secretValue, ...rest }) => rest));
  assert.ok(!all.includes('hunter2'), 'no step value contains the password (not the fill, not the click on the field)');
  assert.equal(recorded.filter(a => a.secretValue).length, 1);
});
test('"show password" turns the field into text; what is typed there is still recorded as a secret', () => {
  document.body.innerHTML = '<input id="pw" type="password" name="password">';
  const pw = document.getElementById('pw');
  pw.dispatchEvent(new dom.window.Event('beforeinput', { bubbles: true })); pw.value = 'hun'; pw.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  pw.setAttribute('type', 'text');
  pw.value = 'hunter2'; pw.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  recorder.flushPending();
  assert.equal(recorded[0].value, '{{PASSWORD}}');
  assert.equal(recorded[0].secretValue, 'hunter2');
});
