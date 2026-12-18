// "Copy an element": what is picked, and that the page never hears of the click.
import { JSDOM } from 'jsdom';
const dom = new JSDOM('<html><body></body></html>', { url: 'https://shop.test/' });
global.window = dom.window; global.document = dom.window.document; global.XPathResult = dom.window.XPathResult;
global.CSS = { escape: (s) => String(s).replace(/([^a-zA-Z0-9_-])/g, '\\$1') };
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startElementPicker } from './elementPicker.js';

let under = null, picked, cancelled, heard, pick;
const fire = (type, el, extra = {}) => { under = el; const e = new dom.window.MouseEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: 5, clientY: 5, ...extra }); el.dispatchEvent(e); return e; };
const press = (el) => ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].map(t => fire(t, el));
beforeEach(() => {
  pick?.stop(); picked = []; cancelled = 0; heard = [];
  document.body.innerHTML = '<button id="b"><svg><path id="p"/></svg><span id="s">Sign in</span></button><div data-qa-extension="true"><i id="own"></i></div><iframe id="f"></iframe>';
  for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) document.getElementById('b').addEventListener(t, () => heard.push(t));
  pick = startElementPicker({ colour: 'red', onPick: (el) => picked.push(el.id), onCancel: () => cancelled++, at: () => under, byPerson: (e) => !e.byProgram });
});

test('the button is picked from its words or its icon, once, and the page hears nothing of the press', () => {
  const events = press(document.getElementById('s'));
  assert.deepEqual(picked, ['b']); assert.deepEqual(heard, []); assert.ok(events.every(e => e.defaultPrevented));
});
test('after the pick has ended the rest of the press is still not the page’s; later clicks are', () => {
  fire('pointerdown', document.getElementById('p')); fire('pointerup', document.getElementById('p')); pick.stop();
  fire('click', document.getElementById('b')); assert.deepEqual(heard, []);
  press(document.getElementById('b')); assert.deepEqual(heard, ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'], 'a new press, however soon'); assert.deepEqual(picked, ['b']);
});
test('our own notes and a frame inside the page are not picked; the right button picks nothing', () => {
  fire('pointerdown', document.getElementById('own')); fire('pointerup', document.getElementById('own')); fire('pointerup', document.getElementById('f')); fire('pointerup', document.getElementById('b'), { button: 2 });
  assert.deepEqual(picked, []);
});
test('Esc ends it, and the page does not close its menu for it', () => {
  let page = 0; document.body.addEventListener('keydown', () => page++);
  document.body.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(cancelled, 1); assert.equal(page, 0);
  fire('pointerup', document.getElementById('b')); assert.deepEqual(picked, []);
});
test('stopped, nothing of it is left on the page', () => {
  fire('pointermove', document.getElementById('b')); pick.stop();
  assert.equal(document.documentElement.querySelectorAll(':scope > [data-qa-extension]').length, 0);
});

test('Enter on a button, and a press made by program: the first is kept from the page and picks nothing, the second is let through', () => {
  const b = document.getElementById('b');
  fire('click', b); assert.deepEqual([picked, heard], [[], []]);
  under = b; const e = new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }); e.byProgram = true; b.dispatchEvent(e);
  assert.deepEqual([picked, heard], [[], ['click']]);
});
