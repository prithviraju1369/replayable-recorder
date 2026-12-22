// What is open on the page stays open while a check is added.
import { JSDOM } from 'jsdom';
const dom = new JSDOM('<html><head><style>#tip{opacity:0}</style></head><body></body></html>', { url: 'https://shop.test/', pretendToBeVisual: true });
global.window = dom.window; global.document = dom.window.document;
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { makePageHold } from './pageHold.js';
import { CHECK_MENU, CHECK_KEYS, checkForKeys, checkKeysText } from '../overlay/components/checkMenu.js';

const $ = (id) => document.getElementById(id);
const fire = (type, el, init = {}) => { const C = /focus|blur/.test(type) ? dom.window.FocusEvent : dom.window.MouseEvent; const e = new C(type, { bubbles: !/leave|enter|blur/.test(type), cancelable: true, composed: true, ...init }); el.dispatchEvent(e); return e; };
let hold, under, heard, off;
beforeEach(() => {
  document.body.innerHTML = '<div id="menu"><button id="open">Menu</button><div id="pop" style="color: red">Inside</div></div><p id="else">x</p><div id="own"><button id="add"><i id="icon"></i></button><input id="type"><div id="grip"></div></div>';
  heard = []; under = [];
  const page = (e) => heard.push(`${e.type}:${e.target.id}`);
  const types = ['pointerdown', 'mousedown', 'click', 'focusout', 'mouseleave', 'mouseover', 'pointerleave'];
  for (const t of types) document.addEventListener(t, page, t !== 'click' && t !== 'mouseover');
  off = () => { for (const t of types) { document.removeEventListener(t, page, true); document.removeEventListener(t, page); } };
  hold = makePageHold({ isOwn: (el) => !!el.closest('#own'), pointedAt: () => under });
  hold.attach($('own'));
});
afterEach(() => { hold.detach(); off(); });

test('a press on a button of the recorder: the page hears nothing, the focus stays, the button is pressed', () => {
  let pressed = 0; $('add').addEventListener('click', () => pressed++);
  fire('pointerdown', $('icon')); const down = fire('mousedown', $('icon')); fire('click', $('icon'));
  assert.deepEqual(heard, []); assert.equal(down.defaultPrevented, true); assert.equal(pressed, 1);
});
test('a field of the recorder can be typed in, and the page is not told that its own field lost the focus', () => {
  assert.equal(fire('mousedown', $('type')).defaultPrevented, false);
  fire('focusout', $('open'), { relatedTarget: $('type') }); assert.deepEqual(heard, []);
  fire('focusout', $('open'), { relatedTarget: $('else') }); assert.deepEqual(heard, ['focusout:open']);
});
test('a handle that is dragged still gets its press; the page’s own presses are its own', () => {
  let grabbed = 0; $('grip').addEventListener('pointerdown', () => grabbed++);
  fire('pointerdown', $('grip')); assert.equal(grabbed, 1);
  heard = []; fire('mousedown', $('else')); assert.deepEqual(heard, ['mousedown:else']);
});
test('held: the page does not hear the pointer go; let go: it hears it once, for what was left', () => {
  under = [$('menu'), $('open')];
  hold.freeze();
  fire('mouseleave', $('open')); fire('mouseleave', $('menu')); fire('mouseover', $('else')); fire('mouseleave', $('else')); fire('mouseleave', $('menu'));
  assert.deepEqual(heard, []);
  under = [$('else')];
  hold.release();
  assert.deepEqual(heard, ['mouseleave:open', 'mouseleave:menu']);
  fire('mouseover', $('else')); assert.equal(heard.length, 3, 'afterwards the page hears everything again');
});
test('held: still on it when let go, nothing is said', () => {
  under = [$('menu')]; hold.freeze(); fire('mouseleave', $('menu')); hold.release(); assert.deepEqual(heard, []);
});
test('what only :hover shows is held by its style, named with what was pointed at, and put back', async () => {
  under = [$('menu'), $('open')]; hold.freeze();
  assert.deepEqual(hold.shownByHover($('pop')), []);
  document.head.insertAdjacentHTML('beforeend', '<style id="left">#pop{display:none}</style>');
  fire('mouseleave', $('open')); await new Promise(r => setTimeout(r, 30));
  assert.equal(dom.window.getComputedStyle($('pop')).display, 'block');
  assert.deepEqual(hold.shownByHover($('pop')), [$('open')]); assert.deepEqual(hold.shownByHover($('else')), []); assert.deepEqual(hold.shownByHover(null), [$('open')]);
  hold.release();
  assert.equal($('pop').getAttribute('style'), 'color: red;'); assert.equal($('menu').hasAttribute('style'), false);
  $('left').remove();
});
test('a menu inside a menu: what was pointed at on each level, the outermost first', async () => {
  $('menu').innerHTML = '<div id="one">One<div id="l1"><div id="two">Two<div id="l2"><i id="deep">Deep</i></div></div></div></div>';
  under = [$('menu'), $('one'), $('l1'), $('two'), $('l2'), $('deep')]; hold.freeze();
  document.head.insertAdjacentHTML('beforeend', '<style id="left">#l1,#l2{display:none}</style>');
  fire('mouseleave', $('deep')); await new Promise(r => setTimeout(r, 30));
  assert.deepEqual(hold.shownByHover($('deep')).map(e => e.id), ['one', 'two']);
  hold.release(); $('left').remove();
});
test('keys: one for each entry of the menu, by the letter or, on a Mac, by the place of the key', () => {
  assert.deepEqual(Object.keys(CHECK_KEYS).sort(), CHECK_MENU.map(i => i.kind).sort());
  assert.equal(new Set(Object.values(CHECK_KEYS)).size, CHECK_MENU.length);
  assert.ok(!Object.values(CHECK_KEYS).includes('C'), 'Alt+Shift+C copies an element');
  const keys = { altKey: true, shiftKey: true };
  assert.equal(checkForKeys({ ...keys, key: 'S', code: 'KeyS' }), 'thing');
  assert.equal(checkForKeys({ ...keys, key: 'Í', code: 'KeyS' }), 'thing');
  assert.equal(checkForKeys({ ...keys, key: 'Dead', code: 'KeyN' }), 'network');
  assert.equal(checkForKeys({ ...keys, key: 'P', code: 'KeyR' }), 'page', 'another keyboard layout');
  assert.equal(checkForKeys({ altKey: true, key: 's', code: 'KeyS' }), null);
  assert.equal(checkForKeys({ ...keys, metaKey: true, key: 's', code: 'KeyS' }), null);
  assert.equal(checkForKeys({ ...keys, key: 'x', code: 'KeyX' }), null);
  assert.equal(checkKeysText('thing', true), '⌥⇧S'); assert.equal(checkKeysText('thing', false), 'Alt+Shift+S');
});
