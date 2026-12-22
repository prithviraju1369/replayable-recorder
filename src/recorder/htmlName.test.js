import { test } from 'node:test';
import assert from 'node:assert/strict';
import { htmlName, htmlNames, notePlace } from './htmlName.js';

const el = (tagName, attrs = {}) => ({ tagName, getAttribute: (n) => attrs[n] ?? null });

test('an element reads as the page’s code writes it, with the one attribute that names it', () => {
  assert.equal(htmlName(el('BUTTON')), '<button>');
  assert.equal(htmlName(el('BUTTON', { id: 'add', class: 'btn' })), '<button id="add">');
  assert.equal(htmlName(el('DIV', { class: ' card \n wide ' })), '<div class="card wide">');
  assert.equal(htmlName(el('svg', { 'data-testid': 'cart' })), '<svg data-testid="cart">');
  assert.equal(htmlName(el('P', { class: 'x'.repeat(60) })), `<p class="${'x'.repeat(39)}…">`);
  assert.equal(htmlName(null), '');
});
test('what is typed, said or linked to is never part of it', () => {
  assert.equal(htmlName(el('INPUT', { value: 'secret', 'aria-label': 'Card 4111', placeholder: 'x' })), '<input>');
  assert.equal(htmlName(el('A', { href: '/reset?token=abc' })), '<a>');
});
test('several elements: the same once, different ones by their tags', () => {
  const price = () => el('SPAN', { class: 'price' });
  assert.equal(htmlNames([price(), price()]), '<span class="price">');
  assert.equal(htmlNames([price(), el('BUTTON', { id: 'a' }), el('SPAN')]), '<span>, <button>');
  assert.equal(htmlNames(['A', 'B', 'I', 'P'].map(t => el(t))), '<a>, <b>, <i> …');
  assert.equal(htmlNames([]), '');
});
test('the note stays on the screen: above, below, or inside a part as tall as the window', () => {
  const size = { width: 100, height: 20 }, view = { width: 500, height: 400 };
  assert.deepEqual(notePlace({ left: 50, top: 100, bottom: 130 }, size, view), { left: 50, top: 74 });
  assert.deepEqual(notePlace({ left: 480, top: 5, bottom: 30 }, size, view), { left: 396, top: 36 });
  assert.deepEqual(notePlace({ left: -20, top: -50, bottom: 900 }, size, view), { left: 4, top: 6 });
});

test('on a big part of the page the note stands beside the pointer, and stays on the screen', () => {
  const big = { left: 0, top: 100, right: 1200, bottom: 880 }, size = { width: 200, height: 22 }, view = { width: 1280, height: 900 };
  assert.deepEqual(notePlace(big, size, view, { x: 600, y: 500 }), { left: 612, top: 520 });
  assert.deepEqual(notePlace(big, size, view, { x: 1270, y: 895 }), { left: 1076, top: 863 });
  assert.deepEqual(notePlace({ left: 40, top: 100, right: 90, bottom: 120 }, size, view, { x: 60, y: 110 }), { left: 40, top: 72 });
});
