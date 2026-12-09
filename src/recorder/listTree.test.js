import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { listCandidates, listFacts, relativeSelector, tableColumns, keyColumn, rowKeyText } from './listTree.js';
import { readListItems } from '../replay/listCheck.js';

function page() {
  const { window } = new JSDOM(`<!doctype html><body>
    <h2>Orders</h2>
    <table id="orders"><thead><tr><th>Order</th><th>Status</th><th>Total</th></tr></thead><tbody>
      <tr><td>A-1021</td><td>Paid</td><td id="t1">$12.00</td></tr>
      <tr><td>A-1022</td><td>Pending</td><td>$9.50</td></tr>
      <tr><td>A-1023</td><td>Paid</td><td>$1,200.00</td></tr>
    </tbody></table>
    <section aria-label="Products"><div class="grid">
      <article class="card css-1x2y3z"><h3>Linen shirt</h3><div class="row"><span class="price" id="p1">$40.00</span> <span class="was">$50.00</span></div><button>Add</button></article>
      <article class="card"><h3>Mug</h3><div class="row"><span class="price">$8.00</span> <span class="was">$9.00</span></div><button>Add</button></article>
      <article class="card featured"><h3>Apron</h3><div class="row"><span class="price">$15.00</span></div><button>Add</button></article>
      <div class="banner">Free delivery</div>
    </div></section>
    <ul id="plain"><li id="i1">Apron</li><li>Blanket</li><li>Cushion</li></ul>
    <p id="alone">Only one of me</p>
  </body>`);
  global.CSS = { escape: (s) => String(s) };
  return window.document;
}
const read = (c) => readListItems(c.container, { items: c.items, part: c.part }).items.map(i => i.text);

test('a cell of a table: its column over the table\'s rows, named by its header and the table\'s heading', () => {
  const d = page();
  const [col, ...rest] = listCandidates(d.getElementById('t1'));
  assert.equal(col.table, true);
  assert.equal(col.title, 'All 3 in the column “Total”');
  assert.equal(col.target, 'column “Total” of table “Orders”');
  assert.equal(col.container, d.getElementById('orders'));
  assert.deepEqual(col.items, { selector: ':scope > tbody > tr' });
  assert.deepEqual(col.part, { selector: ':scope > td:nth-child(3)', label: 'Total' });
  assert.deepEqual(read(col), ['$12.00', '$9.50', '$1,200.00']);
  assert.deepEqual(col.columns.map(c => c.label), ['Order', 'Status', 'Total']);
  assert.equal(rest.some(c => c.table), false);
  assert.deepEqual(listFacts(col), { texts: ['$12.00', '$9.50', '$1,200.00'], count: 3, by: 'number', order: null });
});

test('a row is best found by the first other column whose cells all differ', () => {
  const d = page();
  const [col] = listCandidates(d.getElementById('t1'));
  const key = keyColumn(col);
  assert.equal(key.label, 'Order');
  assert.equal(rowKeyText(col, key), 'A-1021');
  const [status] = listCandidates(d.querySelector('#orders tbody tr:nth-child(2) td:nth-child(2)'));
  assert.equal(keyColumn(status).label, 'Order');
  assert.equal(rowKeyText(status, keyColumn(status)), 'A-1022');
  assert.deepEqual(tableColumns(d.getElementById('orders')).map(c => c.selector), [':scope > td:nth-child(1)', ':scope > td:nth-child(2)', ':scope > td:nth-child(3)']);
});

test('a part of a card: the same part in every card; the level with the most items comes first', () => {
  const d = page();
  const all = listCandidates(d.getElementById('p1'));
  const cards = all[0];
  assert.equal(cards.title, 'All 3 like it');
  assert.equal(cards.target, 'all prices', 'named by what the values read, never by a name from the page\'s code');
  assert.deepEqual(cards.items, { selector: ':scope > article.card' }, 'the class every card shares; the generated one and "featured" are left out');
  assert.deepEqual(cards.part, { selector: '.price', label: null });
  assert.deepEqual(read(cards), ['$40.00', '$8.00', '$15.00']);
  assert.equal(cards.count, 3);
  // The two prices inside the one card are a list too, offered after it.
  assert.ok(all.some(c => c.count === 2 && c.title === 'Only the 2 nearest like it'), all.map(c => c.title).join(' | '));
  assert.deepEqual(listFacts(cards), { texts: ['$40.00', '$8.00', '$15.00'], count: 3, by: 'number', order: null });
});

test('an item of a plain list is the list; an element with nothing like it has none', () => {
  const d = page();
  const [list] = listCandidates(d.getElementById('i1'));
  assert.equal(list.title, 'All 3 like it');
  assert.equal(list.target, 'list items');
  assert.deepEqual(list.items, { selector: ':scope > li' });
  assert.equal(list.part, null);
  assert.deepEqual(read(list), ['Apron', 'Blanket', 'Cushion']);
  assert.deepEqual(listFacts(list), { texts: ['Apron', 'Blanket', 'Cushion'], count: 3, by: 'text', order: 'asc' });
  assert.deepEqual(listCandidates(d.getElementById('alone')).filter(c => c.count < 2), []);
  assert.deepEqual(listCandidates(null), []);
});

test('the part\'s selector: a test id, a style name, the only tag of its kind, else the path down to it', () => {
  const { window } = new JSDOM('<!doctype html><body><ul><li><b data-testid="sku">S-1</b><i>x</i><span><em>deep</em></span><span><em>deeper</em></span></li><li><b data-testid="sku">S-2</b><i>y</i><span><em>a</em></span><span><em>b</em></span></li></ul></body>');
  global.CSS = { escape: (s) => String(s) };
  const [one, two] = window.document.querySelectorAll('li');
  assert.equal(relativeSelector(one, one.querySelector('b'), [one, two]), '[data-testid="sku"]');
  assert.equal(relativeSelector(one, one.querySelector('i'), [one, two]), 'i');
  assert.equal(relativeSelector(one, one.querySelectorAll('em')[1], [one, two]), ':scope > span:nth-of-type(2) > em');
  assert.equal(relativeSelector(one, one, [one, two]), null);
});

test('the saved step: the container\'s chain, the items, the part, the rules and the button for more', async () => {
  const d = page();
  const { JSDOM: J } = await import('jsdom');
  global.window = global.window || new J('', { url: 'https://shop.test/orders' }).window;
  const { buildListAction } = await import('./ActionBuilder.js');
  const { stepSentence, listRuleWords } = await import('../services/stepWords.js');
  const engine = await import('../replay/listCheck.js');
  const [col] = listCandidates(d.getElementById('t1'));
  const rules = [{ kind: 'sorted', by: 'number', direction: 'asc' }, { kind: 'unique' }];
  const nextEl = d.getElementById('alone');
  const action = buildListAction(col.container, { target: col.target, items: col.items, part: col.part, rules, pages: { nextEl, max: 5 } }, { selectorsFor: (el) => (el === nextEl ? ['#next', '//a[.="Next"]'] : ['#orders']) });
  assert.equal(action.actionType, 'assert-list');
  assert.deepEqual(action.locatorValues, ['#orders']);
  assert.deepEqual(JSON.parse(action.value), { target: 'column “Total” of table “Orders”', items: { selector: ':scope > tbody > tr' }, part: { selector: ':scope > td:nth-child(3)', label: 'Total' }, rules, pages: { next: ['#next', '//a[.="Next"]'], max: 5 } });
  assert.equal(stepSentence(action), 'Check column “Total” of table “Orders”: sorted low to high and no two are the same, on every page');
  const plain = buildListAction(col.container, { target: 'list items', items: { selector: ':scope > li' }, rules: [{ kind: 'count', op: 'gte', value: 3 }] }, { selectorsFor: () => ['#plain'] });
  assert.deepEqual(JSON.parse(plain.value), { target: 'list items', items: { selector: ':scope > li' }, rules: [{ kind: 'count', op: 'gte', value: 3 }] });
  assert.equal(stepSentence(plain), 'Check list items: at least 3 items');
  // stepWords keeps its own short copy of the rule words: it must agree with listCheck.js.
  const spec = { part: { label: 'Status' } };
  for (const rule of [
    { kind: 'sorted', by: 'number', direction: 'asc' }, { kind: 'sorted', by: 'number', direction: 'desc' }, { kind: 'sorted', by: 'text', direction: 'asc' }, { kind: 'sorted', by: 'text', direction: 'desc' },
    { kind: 'sorted', by: 'date', direction: 'asc' }, { kind: 'sorted', by: 'date', direction: 'desc' }, { kind: 'every', op: 'contains', value: 'shirt' }, { kind: 'every', op: 'lt', value: '50' },
    { kind: 'none', op: 'equals', value: 'Out of stock' }, { kind: 'some', op: 'gt', value: '100' }, { kind: 'unique' }, { kind: 'count', op: 'equals', value: 1 }, { kind: 'count', op: 'gte', value: 5 }, { kind: 'count', op: 'lte', value: 2 },
    { kind: 'row', where: { selector: 'td', label: 'Order', op: 'equals', value: '{{ORDER_NUMBER}}' }, op: 'equals', value: 'Paid' },
  ]) assert.equal(listRuleWords(rule, 'Status'), engine.listRuleWords(rule, spec), JSON.stringify(rule));
});

// ── Several clicks ──
function shop() {
  const { window } = new JSDOM(`<!doctype html><body>
    <div class="grid" aria-label="Shirts">
      <div class="shelf"><div class="card"><span>Linen shirt</span><span id="a1">$40.00</span></div><div class="card"><span>Mug</span><span id="a2">$8.00</span></div></div>
      <div class="shelf"><div class="card"><span>Apron</span><span id="b1">$15.00</span></div><div class="card"><span>Scarf</span><span id="b2">$22.00</span></div></div>
    </div>
    <table id="sums"><tr><td>Subtotal</td><td id="subtotal">$85.00</td></tr><tr><td>Tax</td><td id="tax">$6.80</td></tr><tr><td>Total</td><td id="total">$91.80</td></tr></table>
    <ul><li class="tag css-9z8y7x" id="t1">New</li><li class="tag" id="t2">Sale</li><li class="note" id="n1">Ships today</li></ul>
    <label for="qty">Quantity</label><input id="qty" value="2"><input id="pw" type="password" value="hunter22">
    <p id="found">4 results</p>
  </body>`);
  global.CSS = { escape: (s) => String(s) };
  return window.document;
}
const { listFromExamples, eachCandidate, valueLabel, valueText, valueFrom } = await import('./listTree.js');

test('two clicks in different rows of a grid: every value that sits where they sit, across the rows', () => {
  const d = shop();
  // One click finds only the two cards of ITS row (each row of cards has its own wrapper).
  assert.equal(listCandidates(d.getElementById('a1'))[0].count, 2);
  // Two clicks, in two rows: all four prices, and not the names beside them.
  const like = listFromExamples([d.getElementById('a1'), d.getElementById('b2')]);
  assert.deepEqual([like.count, like.title, like.items.selector, like.byExample], [4, 'All 4 like the 2 you clicked', ':scope > div.shelf > div.card > span:nth-of-type(2)', true]);
  assert.deepEqual(read(like), ['$40.00', '$8.00', '$15.00', '$22.00']);
  assert.equal(like.container, d.querySelector('.grid'));
  // Style names the examples share are used; a generated one is not.
  const tags = listFromExamples([d.getElementById('t1'), d.getElementById('t2')]);
  assert.deepEqual([tags.items.selector, read(tags)], [':scope > li.tag', ['New', 'Sale']]);
  // Values that are not the same kind of thing have no "all like them".
  assert.equal(listFromExamples([d.getElementById('a1'), d.getElementById('found')]), null);
  assert.equal(listFromExamples([d.getElementById('a1')]), null);
});

test('only the values that were clicked: each named from what the page says about it, read as a run reads it', () => {
  const d = shop();
  const els = ['subtotal', 'tax', 'total'].map(id => d.getElementById(id));
  const only = eachCandidate(els);
  assert.deepEqual([only.each, only.count, only.title, only.labels, only.target], [true, 3, 'Only the 3 you clicked', ['Subtotal', 'Tax', 'Total'], '3 values: Subtotal, Tax, Total']);
  assert.deepEqual(listFacts(only).texts, ['$85.00', '$6.80', '$91.80']);
  assert.deepEqual([listFacts(only).by, listFacts(only).order], ['number', null]);
  assert.equal(eachCandidate([els[0]]).title, 'Only this one value');
  assert.equal(eachCandidate(els, ['Before tax', undefined, '']).target, '3 values', 'a value without a name: the count alone');
  // A field is read by what it holds, named by its label; a password is never read.
  const qty = d.getElementById('qty');
  assert.deepEqual([valueLabel(qty), valueFrom(qty), valueText(qty)], ['Quantity', 'value', '2']);
  assert.equal(valueText(d.getElementById('pw')), '');
  // A field that looks like a secret though it shows as text (a card number) is not read either: what is read is kept with the step.
  const card = d.createElement('input'); card.setAttribute('autocomplete', 'cc-number'); card.value = '4242 4242 4242 4242'; d.body.appendChild(card);
  assert.equal(valueText(card), '');
  assert.equal(valueLabel(d.getElementById('found')), 'Results', 'a count names itself by the words after its number; never by an id from the page\'s code');
});

test('one item left out of a list: by what tells it apart, or not at all', async () => {
  const { withoutItem } = await import('./listTree.js');
  const { window } = new JSDOM(`<!doctype html><body>
    <ul id="a"><li class="head">Name</li><li class="row">Apron</li><li class="row">Blanket</li><li class="row">Cushion</li></ul>
    <ul id="b"><li>Apron</li><li>Blanket</li><li class="row sponsored">Promoted</li><li>Cushion</li><li>Load more</li></ul>
    <ul id="c"><li>One</li><li>Two</li><li>Three</li></ul>
  </body>`);
  global.CSS = { escape: (s) => String(s) };
  const d = window.document;
  const list = (id) => { const container = d.getElementById(id); return { container, items: { selector: ':scope > li' }, part: null, itemEls: Array.from(container.children), clickedItem: container.children[1], count: container.children.length, table: false, title: `${container.children.length} list items` }; };
  // A heading row with a style name of its own.
  const a = withoutItem(list('a'), d.querySelector('#a .head'));
  assert.deepEqual([a.items.selector, a.count, a.title, read(a)], [':scope > li:not(.head)', 3, '4 list items (1 left out)', ['Apron', 'Blanket', 'Cushion']]);
  // One in the middle with a style name of its own, then the last one by its place: two left out.
  const b1 = withoutItem(list('b'), d.querySelector('#b .sponsored'));
  const b2 = withoutItem(b1, d.querySelector('#b li:last-child'));
  assert.deepEqual([b2.items.selector, b2.title, read(b2)], [':scope > li:not(.row):not(:last-child)', '5 list items (2 left out)', ['Apron', 'Blanket', 'Cushion']]);
  // Nothing tells the middle one apart: it cannot be left out, and that is said rather than guessed.
  assert.equal(withoutItem(list('c'), d.querySelector('#c li:nth-child(2)')), null);
  assert.equal(withoutItem(list('c'), d.querySelector('#c li:first-child')).items.selector, ':scope > li:not(:first-child)');
  assert.equal(withoutItem({ each: true }, d.body), null);
});

// ── "All like the ones you clicked" is a guess; a doubtful one is not the default (2026-11-28) ──
test('three totals that sit among other lines are not "all like them"; prices in cards are', async () => {
  const { likenessDoubt } = await import('./listTree.js');
  const { window } = new JSDOM(`<!doctype html><body>
    <div id="summary">
      <div class="label">Payment Information:</div><div class="value">SauceCard #31337</div>
      <div class="label">Shipping Information:</div><div class="value">Free Pony Express Delivery!</div>
      <div class="label">Price Total</div>
      <div class="subtotal" id="s">Item total: $23.98</div><div class="tax" id="t">Tax: $1.92</div><div class="total" id="g">Total: $25.90</div>
    </div>
    <div id="grid"><div class="card"><span class="price" id="p1">$7.99</span></div><div class="card"><span class="price" id="p2">$9.99</span></div><div class="card"><span class="price">$15.99</span></div></div>
  </body>`);
  global.CSS = { escape: (s) => String(s) };
  const d = window.document;
  const totals = ['s', 't', 'g'].map(id => d.getElementById(id));
  const like = listFromExamples(totals);
  assert.equal(like.count, 8, 'what the page calls alike: every line of the summary');
  assert.equal(like.doubt, 'some of the others hold no number');
  assert.equal(like.title, 'Everything in the same block (8 things)');
  assert.equal(likenessDoubt(totals, like.itemEls), 'some of the others hold no number');
  // Each names itself by the words before its number.
  assert.deepEqual(eachCandidate(totals).labels, ['Item total', 'Tax', 'Total']);
  const prices = listFromExamples([d.getElementById('p1'), d.getElementById('p2')]);
  assert.deepEqual([prices.count, prices.doubt, prices.title, prices.target], [3, null, 'All 3 like the 2 you clicked', 'all prices']);
});

test('a product name is not named by its price; a cell by its column; a copy over the card is the same spot', async () => {
  const { valueLabel } = await import('./listTree.js');
  const card = (n, p) => `<div class="col"><div class="info"><h2>Rs. ${p}</h2><p>${n}</p></div><div class="over"><div class="in"><h2>Rs. ${p}</h2><p>${n}</p></div></div></div>`;
  const { window } = new JSDOM(`<!doctype html><body><div id="grid">${card('Blue Top', 500)}${card('Winter Top', 600)}${card('Summer Top', 400)}</div>
    <table><thead><tr><th>Last Name</th><th>Email</th><th>Due</th></tr></thead><tbody><tr><td>Smith</td><td>a@b.c</td><td id="a">$50.00</td></tr><tr><td>Bach</td><td>c@d.e</td><td id="b">$51.00</td></tr></tbody></table></body>`);
  global.CSS = { escape: (s) => String(s) };
  const d = window.document;
  const name = d.querySelector('.info p');
  assert.ok(!/Rs\./.test(valueLabel(name)), valueLabel(name));
  const like = listFromExamples([name, d.querySelectorAll('.over p')[1]]);
  assert.equal(like && like.count, 3);
  const cells = [d.getElementById('a'), d.getElementById('b')];
  assert.equal(valueLabel(cells[0]), 'Due, Smith');
  assert.equal(eachCandidate(cells, [undefined, undefined]).target, '2 values of the column “Due”');
});

test('buttons that all say the same are named by their words, not "buttons"', async () => {
  const { listFromExamples: fromExamples, listCandidates: candidates } = await import('./listTree.js');
  const { window } = new JSDOM(`<!doctype html><body><div class="inventory_list">
    <div class="inventory_item"><div class="name">Backpack</div><div class="price">$29.99</div><button class="btn btn_inventory" id="b1">Add to cart</button></div>
    <div class="inventory_item"><div class="name">Bike Light</div><div class="price">$9.99</div><button class="btn btn_inventory" id="b2">Add to cart</button></div>
    <div class="inventory_item"><div class="name">Onesie</div><div class="price">$7.99</div><button class="btn btn_inventory" id="b3">Add to cart</button></div>
  </div></body>`);
  global.CSS = { escape: (s) => String(s) };
  const d = window.document;
  assert.equal(fromExamples([d.getElementById('b1'), d.getElementById('b2')]).target, 'the buttons “Add to cart”');
  assert.equal(candidates(d.getElementById('b1'))[0].target, 'the buttons “Add to cart”');
  // Once one of them says something else they are "buttons" again; prices stay "all prices".
  d.getElementById('b3').textContent = 'Remove';
  assert.equal(fromExamples([d.getElementById('b1'), d.getElementById('b2')]).target, 'buttons');
  assert.equal(candidates(d.querySelector('.price'))[0].target, 'all prices');
});
