import test from 'node:test';
import assert from 'node:assert/strict';

// cardKit imports React hooks and the design tokens; only the pure placement is tested here.
const { cardPlace, placeCost, steadyPlace, valuesCardKey, tickedRules, CARD_WIDTH, COST, placeByPerson, notePersonPlace, noteCardOpen, insideWindow } = await import('./cardKit.js');
const viewport = { width: 1280, height: 900 };
const box = (p, h) => ({ left: p.left, top: p.top, right: p.left + CARD_WIDTH, bottom: p.top + h });
const hits = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

test('a card never covers what was clicked and stays inside the window', () => {
  for (const anchor of [{ left: 280, top: 345, right: 352, bottom: 372 }, { left: 1225, top: 12, right: 1262, bottom: 50 }, { left: 20, top: 860, right: 120, bottom: 890 }, { left: 600, top: 400, right: 700, bottom: 430 }]) {
    const p = cardPlace(anchor, 350, [], CARD_WIDTH, { viewport });
    const b = box(p, 350);
    assert.ok(!hits(b, anchor), JSON.stringify({ anchor, p }));
    assert.ok(b.left >= 0 && b.right <= viewport.width && b.top >= 0 && b.bottom <= viewport.height, JSON.stringify(p));
  }
});

test('it keeps off the recorder\'s own toolbar and off the next button when another place is free', () => {
  // The practice shop's basket page (usability review, 2026-12-06): the card for the
  // product's name sat in the bottom right corner, on "Checkout".
  const name = { left: 90, top: 198, right: 318, bottom: 222 };
  const checkout = { left: 1045, top: 412, right: 1265, bottom: 446 };
  const shopping = { left: 15, top: 412, right: 235, bottom: 446 };
  const remove = { left: 1084, top: 297, right: 1244, bottom: 331 };
  const p = cardPlace(name, 350, [], CARD_WIDTH, { viewport, controls: [checkout, shopping, remove] });
  const b = box(p, 350);
  for (const c of [checkout, shopping, remove]) assert.ok(!hits(b, c), JSON.stringify(p));
  // A toolbar that was dragged to where the card would open: the card goes elsewhere.
  const toolbar = { left: p.left - 20, top: p.top + 40, right: p.left + 400, bottom: p.top + 86 };
  const q = cardPlace(name, 350, [], CARD_WIDTH, { viewport, keepOff: [toolbar] });
  assert.ok(!hits(box(q, 350), toolbar), JSON.stringify(q));
});

test('of places that cover the same, the nearest to what was clicked', () => {
  const basket = { left: 1225, top: 12, right: 1262, bottom: 50 };
  const p = cardPlace(basket, 300, [], CARD_WIDTH, { viewport });
  assert.ok(p.left > 800, `beside the basket, not in the far corner: ${JSON.stringify(p)}`);
});

// The practice shop's product list, two products beside each other (usability review,
// 2026-12-06): the card for a product's name opened under the name, on that product's
// price and button, which its own last line asks the person to click next.
test('a card for something in a product keeps off the rest of that product where the window allows', () => {
  const name = { left: 281, top: 175, right: 508, bottom: 195 };
  const item = { left: 110, top: 154, right: 615, bottom: 394 };
  const rest = [{ left: 281, top: 205, right: 580, bottom: 285 }, { left: 281, top: 331, right: 353, bottom: 373 }, { left: 420, top: 339, right: 580, bottom: 373 }];   // description, price, button
  const p = cardPlace(name, 275, rest, CARD_WIDTH, { viewport, item });
  const b = box(p, 275);
  assert.ok(!hits(b, name), JSON.stringify(p));
  for (const r of rest) assert.ok(!hits(b, r), `on the product's own ${JSON.stringify(r)}: ${JSON.stringify(p)}`);
  // Without knowing the item the first place beside the name was taken: right under it.
  // A row with free room beside it: the card sits beside the WHOLE row, on nothing of it.
  const cell = { left: 300, top: 300, right: 360, bottom: 320 };
  const row = { left: 40, top: 290, right: 800, bottom: 330 };
  const cells = [{ left: 60, top: 300, right: 200, bottom: 320 }, { left: 500, top: 300, right: 560, bottom: 320 }, { left: 700, top: 296, right: 780, bottom: 324 }];
  const q = cardPlace(cell, 300, cells, CARD_WIDTH, { viewport, item: row });
  for (const r of cells) assert.ok(!hits(box(q, 300), r), JSON.stringify(q));
});

test('a card that has a place keeps it while it is about as good: it does not jump when it grows by a line', () => {
  const anchor = { left: 600, top: 400, right: 700, bottom: 420 };
  const first = cardPlace(anchor, 300, [], CARD_WIDTH, { viewport });
  // It grew; another place would now be a little nearer. It stays.
  const best = cardPlace(anchor, 340, [], CARD_WIDTH, { viewport });
  assert.deepEqual(steadyPlace(first, best, anchor, 340, [], CARD_WIDTH, { viewport }), { left: first.left, top: Math.min(first.top, 900 - 340 - 8) });
  // Grown onto what was clicked: it moves.
  const on = { left: anchor.left - 20, top: anchor.top - 200 };
  assert.ok(placeCost(on, anchor, 340) >= 1000);
  assert.deepEqual(steadyPlace(on, best, anchor, 340, [], CARD_WIDTH, { viewport }), best);
  // The whole-page card (nothing clicked) never moves by itself: only back inside the window.
  assert.deepEqual(steadyPlace({ left: 940, top: 64 }, { left: 12, top: 64 }, null, 500, [], CARD_WIDTH, { viewport, controls: [{ left: 1000, top: 500, right: 1100, bottom: 530 }] }), { left: 940, top: 64 });
  assert.deepEqual(steadyPlace({ left: 940, top: 700 }, { left: 12, top: 64 }, null, 500, [], CARD_WIDTH, { viewport }), { left: 940, top: 392 });
  assert.deepEqual(steadyPlace(null, best, anchor, 340, [], CARD_WIDTH, { viewport }), best);
});

test('the several-values card is one card while values are added and the choice of line changes; every ticked rule is saved', () => {
  assert.equal(valuesCardKey({ openId: 3, pickId: 7, selected: 0 }), valuesCardKey({ openId: 3, pickId: 9, selected: 1 }));
  assert.notEqual(valuesCardKey({ openId: 3 }), valuesCardKey({ openId: 4 }));
  // Ticked "sorted", unticked it, then ticked the sum, the count and the shape.
  const ticked = { sorted: false, sum: true, count: true, shape: true };
  assert.deepEqual(tickedRules(['sorted', 'shape', 'count', 'sum'], ticked), ['shape', 'count', 'sum']);
  // A rule that is not offered any more is not saved; "contains" needs its word.
  assert.deepEqual(tickedRules(['shape', 'contains'], { shape: true, contains: true, total: true }, id => id, id => id !== 'contains'), ['shape']);
});

// ── Third review round (2026-12-07) ──
// The practice shop's product list at 1280 × 900: two products beside each other, three
// rows, every one with a name (a link), a price and a button. No place is free for a card.
const shop = (() => {
  const names = [], prices = [], buttons = [];
  for (let row = 0; row < 3; row++) for (let col = 0; col < 2; col++) {
    const x = 110 + col * 555, y = 154 + row * 252;
    names.push({ left: x + 171, top: y + 21, right: x + 171 + 230, bottom: y + 41 });
    prices.push({ left: x + 171, top: y + 186, right: x + 243, bottom: y + 218 });
    buttons.push({ left: x + 310, top: y + 185, right: x + 470, bottom: y + 219 });
  }
  return { names, prices, buttons, item: (i) => ({ left: 110 + (i % 2) * 555, top: 154 + Math.floor(i / 2) * 252, right: 615 + (i % 2) * 555, bottom: 394 + Math.floor(i / 2) * 252 }) };
})();
const share = (b, r) => { const w = Math.min(b.right, r.right) - Math.max(b.left, r.left), h = Math.min(b.bottom, r.bottom) - Math.max(b.top, r.top); return w > 0 && h > 0 ? (w * h) / ((r.right - r.left) * (r.bottom - r.top)) : 0; };

test('with no free place, a card for a price covers no other price and nothing of its own product', () => {
  const height = 370;
  for (const i of [0, 1, 2, 3, 4, 5]) {
    const price = shop.prices[i];
    const avoid = [...shop.prices.filter((_, k) => k !== i), shop.names[i], shop.buttons[i]];   // the things of its kind, and the rest of its own product
    const controls = [...shop.names, ...shop.buttons];
    const p = cardPlace(price, height, avoid, CARD_WIDTH, { viewport, controls, item: shop.item(i) });
    const b = box(p, height);
    assert.ok(!hits(b, price), `on the clicked price ${i}`);
    for (const r of avoid) assert.ok(!hits(b, r), `price ${i}: on a likely next click ${JSON.stringify(r)} at ${JSON.stringify(p)}`);
    // What it does lie on is the least there is: no place in the window covers less.
    const cost = placeCost(p, price, height, avoid, CARD_WIDTH, { controls });
    for (let top = 64; top <= 900 - height - 8; top += 10) for (let left = 8; left <= 1280 - CARD_WIDTH - 8; left += 10) {
      const other = placeCost({ left, top }, price, height, avoid, CARD_WIDTH, { controls });
      assert.ok(cost <= other + 1.2, `price ${i}: ${JSON.stringify(p)} costs ${cost.toFixed(2)}, ${JSON.stringify({ left, top })} only ${other.toFixed(2)}`);
    }
  }
});

test('what a place costs: the clicked thing, then things of its kind, then buttons and links, each by how much is covered', () => {
  const anchor = { left: 600, top: 100, right: 660, bottom: 120 };
  const thing = { left: 100, top: 300, right: 200, bottom: 340 };
  const at = (left, top) => ({ left, top });
  const far = (spot) => placeCost(spot, anchor, 200, [], CARD_WIDTH, {});
  const whole = at(50, 250), corner = at(190, 330);
  assert.ok(Math.abs(placeCost(whole, anchor, 200, [thing], CARD_WIDTH, {}) - far(whole) - COST.next) < 1e-9, 'wholly covered: in full');
  const touched = placeCost(corner, anchor, 200, [thing], CARD_WIDTH, {}) - far(corner);
  assert.ok(touched > COST.next / 3 && touched < COST.next / 2, `a corner covered costs a third and a little: ${touched}`);
  assert.ok(Math.abs(placeCost(whole, anchor, 200, [], CARD_WIDTH, { controls: [thing] }) - far(whole) - COST.control) < 1e-9);
  // A big thing (a product's picture) of which a strip is covered can still be pressed: only that share.
  const picture = { left: 100, top: 300, right: 250, bottom: 540 };
  const strip = placeCost(at(230, 280), anchor, 300, [], CARD_WIDTH, { controls: [picture] }) - placeCost(at(230, 280), anchor, 300, [], CARD_WIDTH, {});
  assert.ok(strip > 0 && strip < COST.control * 0.2, `a strip of a picture: ${strip}`);
  // One thing of its kind weighs more than three buttons: the card goes onto the buttons.
  assert.ok(COST.next > 3 * COST.control);
  assert.ok(placeCost(at(580, 60), anchor, 200, [], CARD_WIDTH, {}) >= COST.clicked);
  assert.ok(placeCost(whole, anchor, 200, [], CARD_WIDTH, { keepOff: [thing] }) >= COST.toolbar);
});

test('a card the person moved stays where they put it while a card is open, also when it becomes the several-values card', () => {
  notePersonPlace(null);
  assert.equal(placeByPerson(1000), null);
  noteCardOpen(true, 1000);                       // a card opens
  notePersonPlace({ left: 16, top: 508 });         // dragged by its bar
  assert.deepEqual(placeByPerson(5000), { left: 16, top: 508 });
  // The second value is clicked: the first card goes and the several-values card comes, in the same moment.
  noteCardOpen(false, 9000);
  assert.deepEqual(placeByPerson(9000), { left: 16, top: 508 }, 'the card that takes its place opens there');
  noteCardOpen(true, 9001);
  assert.deepEqual(placeByPerson(60000), { left: 16, top: 508 });
  // Closed. The next card, later, opens at its own best place.
  noteCardOpen(false, 61000);
  assert.equal(placeByPerson(62000), null);
  noteCardOpen(true, 62000);
  assert.equal(placeByPerson(62001), null);
  noteCardOpen(false, 63000);
  // It grew after it was moved: it stays inside the window, so its button can be reached.
  assert.deepEqual(insideWindow({ left: 16, top: 508 }, CARD_WIDTH, 371, viewport), { left: 16, top: 508 });
  assert.deepEqual(insideWindow({ left: 16, top: 508 }, CARD_WIDTH, 584, viewport), { left: 16, top: 316 });
  assert.deepEqual(insideWindow({ left: 1200, top: -20 }, CARD_WIDTH, 300, viewport), { left: 1280 - CARD_WIDTH, top: 0 });
});

// Third look, 2026-12-07: the card jumped after "Not this part?" and moved when a box was ticked.
test('a card stays where it opened: it only grows downward, and moves only to stay on the screen', async () => {
  const { onScreen, placeOfOpenCard, noteOwnPlace, noteCardOpen, CARD_MIN_SHOWN } = await import('./cardKit.js');
  const viewport = { width: 1280, height: 900 };
  // Whatever its height becomes, the place is the same; what changes is how far it may grow.
  assert.deepEqual(onScreen({ left: 580, top: 64 }, CARD_WIDTH, viewport), { left: 580, top: 64, maxHeight: 900 - 64 - 8 });
  assert.deepEqual(onScreen({ left: 580, top: 500 }, CARD_WIDTH, viewport), { left: 580, top: 500, maxHeight: 392 });
  // Off the screen (the window was made smaller): only as far as it must.
  assert.deepEqual(onScreen({ left: 1200, top: 880 }, CARD_WIDTH, viewport), { left: 1280 - CARD_WIDTH, top: 900 - CARD_MIN_SHOWN, maxHeight: CARD_MIN_SHOWN });
  // The place is the open card's: the card that takes its place starts there; forgotten once none is open.
  noteCardOpen(true, 1000);
  noteOwnPlace({ left: 580, top: 64 });
  noteCardOpen(false, 2000);            // the one-value card goes …
  assert.deepEqual(placeOfOpenCard(2100), { left: 580, top: 64 });
  noteCardOpen(true, 2100);             // … the several-values card comes in the same moment
  assert.deepEqual(placeOfOpenCard(9000), { left: 580, top: 64 });
  noteCardOpen(false, 9000);
  assert.equal(placeOfOpenCard(9000 + 1000), null);
});

test('a card that grows stops above the recorder\'s toolbar, never behind it', async () => {
  const { onScreen } = await import('./cardKit.js');
  const view = { width: 1280, height: 900 }, bar = { left: 437, top: 852, right: 843, bottom: 894 };
  const grown = onScreen({ left: 360, top: 372 }, 300, view, [bar]);
  assert.equal(grown.top, 372);
  assert.ok(grown.top + grown.maxHeight < bar.top);
  // Low on the page: moved up as far as its buttons need, and still clear of the toolbar.
  const low = onScreen({ left: 360, top: 800 }, 300, view, [bar]);
  assert.ok(low.top + low.maxHeight < bar.top && low.maxHeight >= 180);
  // Beside the toolbar, or with the toolbar at the top of the window: to the window's edge, as before.
  assert.deepEqual(onScreen({ left: 900, top: 372 }, 300, view, [bar]), onScreen({ left: 900, top: 372 }, 300, view));
  assert.deepEqual(onScreen({ left: 360, top: 372 }, 300, view, [{ left: 437, top: 10, right: 843, bottom: 52 }]), onScreen({ left: 360, top: 372 }, 300, view));
});
