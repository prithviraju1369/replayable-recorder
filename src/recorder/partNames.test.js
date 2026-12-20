import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { tellApart, nameAround } from './partNames.js';

test('like parts are told apart by what they sit in; a name that is alone stays as it is', () => {
  assert.deepEqual(
    tellApart(['the button “Add to basket”', 'the button “Add to basket”', 'the button “Menu”'], ['Canvas backpack', 'Ceramic mug', 'Practice shop']),
    ['the button “Add to basket” in “Canvas backpack”', 'the button “Add to basket” in “Ceramic mug”', 'the button “Menu”'],
  );
  // Prices differ already; nothing is added.
  assert.deepEqual(tellApart(['“$15.99”', '“$9.99”'], ['Ceramic mug', 'Cotton socks']), ['“$15.99”', '“$9.99”']);
  // No name for where it sits, or the same words again: left alone.
  assert.deepEqual(tellApart(['a picture', 'a picture'], ['', undefined]), ['a picture', 'a picture']);
  assert.deepEqual(tellApart(['the card “Mug”', 'the card “Mug”'], ['Mug', 'Mug']), ['the card “Mug”', 'the card “Mug”']);
  assert.deepEqual(tellApart([]), []);
});

test('what a part sits in: the card\'s own name, a heading or the link shops use, never words every card says', () => {
  const { document } = new JSDOM(`<main><div class="grid">
    <article class="card"><div class="quick"><b>Quick look: </b>Bags</div><a class="name" href="/p?id=1">Canvas backpack</a><div class="price">$129.00</div><button id="b1">Add to basket</button></article>
    <article class="card"><div class="quick"><b>Quick look: </b>Kitchen</div><a class="name" href="/p?id=2">Ceramic mug</a><div class="price">$15.99</div><button id="b2">Add to basket</button></article>
  </div>
  <section><h2>Totals</h2><p><span id="alone">Sum</span></p></section>
  <ul><li><a href="/a" id="l1">Shop</a></li><li><a href="/b" id="l2">Shop</a></li></ul></main>`).window;
  assert.equal(nameAround(document.getElementById('b1')), 'Canvas backpack');
  assert.equal(nameAround(document.getElementById('b2')), 'Ceramic mug');
  // Nothing like it beside it: nothing to tell apart.
  assert.equal(nameAround(document.getElementById('alone')), '');
  // The like things say the same words: no name.
  assert.equal(nameAround(document.getElementById('l1')), '');
  assert.deepEqual(tellApart(['the button “Add to basket”', 'the button “Add to basket”'], ['b1', 'b2'].map(id => nameAround(document.getElementById(id)))),
    ['the button “Add to basket” in “Canvas backpack”', 'the button “Add to basket” in “Ceramic mug”']);
});
