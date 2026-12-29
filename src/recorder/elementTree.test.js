import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { elementLevels, shownLevels, kindOf, nameOf, factOptions, countSelectorFor, stableClasses, countedName } from './elementTree.js';

function page() {
  const { window } = new JSDOM(`<!doctype html><body><main>
    <section class="products" aria-label="Products">
      <div class="layout"><div>
        <article class="card css-1x2y3z" data-sku="mug-1">
          <h3>Linen shirt</h3>
          <div class="buy-area">
            <button class="btn btn-primary is-active" data-state="open" aria-expanded="true" aria-controls=":r1:" id="add"><svg id="icon"><path id="shape"></path></svg> Add to cart</button>
          </div>
        </article>
        <article class="card"><h3>Mug</h3></article>
      </div></div>
    </section>
    <input type="checkbox" id="news">
  </main></body>`);
  global.CSS = { escape: (s) => String(s) };
  return window.document;
}

test('each level is named in words', () => {
  const doc = page();
  assert.equal(kindOf(doc.querySelector('article')), 'Card');
  assert.equal(nameOf(doc.querySelector('article')), 'Linen shirt');
  assert.equal(kindOf(doc.getElementById('icon')), 'Icon');
  assert.equal(nameOf(doc.getElementById('add')), 'Add to cart');
  assert.equal(kindOf(doc.getElementById('news')), 'Checkbox');
});

test('the chain runs from the clicked element up to the page, and folds wordless wrappers', () => {
  const doc = page();
  const levels = elementLevels(doc.getElementById('icon'));
  assert.deepEqual(levels.map(l => l.title), ['An icon', 'The button “Add to cart”', '“Add to cart”', 'The whole of “Linen shirt”', 'All 2 items (each with its name and button)', '“Linen shirt”, “Add to cart” and “Mug”', 'The section “Products”', 'The main part “Linen shirt Add to cart Mug”']);
  // Named by what a person sees, never by a name from the page's code ("buy area", "layout").
  assert.ok(!levels.some(l => /buy area|layout/.test(l.title + l.target)));
  assert.equal(levels[0].clicked, true);
  const shown = shownLevels(levels);
  // A wrapper that shows the same words and pictures as the part inside it is not a line of its own.
  assert.deepEqual(shown.indexes.map(i => levels[i].title), ['An icon', 'The button “Add to cart”', 'The whole of “Linen shirt”', 'All 2 items (each with its name and button)', 'The section “Products”', 'The main part “Linen shirt Add to cart Mug”']);
  assert.equal(shown.hidden, 2, 'the wrappers that add nothing a person can see');
  assert.equal(shownLevels(levels, true).indexes.length, levels.length);
  assert.equal(levels[1].target, 'button “Add to cart” in “Linen shirt”', 'one of several alike is said with the thing it sits in');
  assert.equal(elementLevels(doc.getElementById('shape'))[0].title, 'An icon', 'a click on a shape inside an icon picks the icon');
});

test('facts become rules: styles, details, state, count; generated names are left out', () => {
  const doc = page();
  assert.deepEqual(stableClasses(doc.querySelector('article')), ['card']);
  const { options } = factOptions(doc.getElementById('add'), { full: true });
  // The recorder's card does not offer how it looks or what the page's code calls it.
  assert.deepEqual(factOptions(doc.getElementById('add')).options.filter(o => /^(class|attr|style|count|state:(focused|notFocused))/.test(o.id)), []);
  const byId = Object.fromEntries(options.map(o => [o.id, o]));
  assert.deepEqual(Object.keys(byId).filter(k => k.startsWith('class:')), ['class:btn', 'class:btn-primary', 'class:is-active']);
  assert.equal(byId['attr:data-state'].text, 'data-state: open');
  assert.equal(byId['attr:aria-expanded'].text, 'Expanded: yes');
  assert.deepEqual(byId['attr:aria-expanded'].rule, { kind: 'attribute', name: 'aria-expanded', op: 'equals', value: 'true' });
  assert.equal(byId['attr:aria-controls'], undefined, 'ids of other elements are not offered');
  assert.equal(byId['attr:id'].text, 'Id: add');
  assert.equal(byId['state:enabled'].text, 'It can be clicked');
  assert.ok(byId['state:hidden'], 'jsdom has no layout, so the element reads as hidden');
  const card = factOptions(doc.querySelector('article'), { full: true }).options.find(o => o.id === 'count');
  assert.equal(card.text, '2 like this on the page');
  assert.deepEqual(card.rule, { kind: 'count', selector: 'article.card', op: 'equals', value: 2 });
  assert.equal(countSelectorFor(doc.querySelector('.layout > div')), null, 'no stable class, no count');
  const box = factOptions(doc.getElementById('news'), { full: true }).options.map(o => o.id);
  assert.ok(box.includes('state:unchecked'));
});

test('the saved step: chosen element, rules, and a sentence that matches the rule words', async () => {
  const doc = page();
  const { JSDOM: J } = await import('jsdom');
  global.window = global.window || new J('', { url: 'https://shop.test/p' }).window;
  const { buildElementHasAction } = await import('./ActionBuilder.js');
  const { stepSentence } = await import('../services/stepWords.js');
  const { ruleWords } = await import('../replay/elementFacts.js');
  const rules = [{ kind: 'class', name: 'is-active', present: true }, { kind: 'attribute', name: 'aria-expanded', op: 'equals', value: 'true' }];
  const action = buildElementHasAction(doc.getElementById('add'), { target: 'button “Add to cart”', rules }, { selectorsFor: () => ['#add'] });
  assert.equal(action.actionType, 'assert-element-has');
  assert.deepEqual(action.locatorValues, ['#add']);
  assert.deepEqual(JSON.parse(action.value), { target: 'button “Add to cart”', rules });
  assert.equal(stepSentence(action), 'Check button “Add to cart” has class “is-active” and Expanded is “yes”');
  // stepWords keeps its own short copy of the rule words: it must agree with elementFacts.
  for (const rule of [rules[0], rules[1], { kind: 'class', name: 'x', present: false }, { kind: 'attribute', name: 'data-state', op: 'contains', value: 'op' }, { kind: 'attribute', name: 'href', op: 'exists' }, { kind: 'attribute', name: 'role', op: 'notExists' }, { kind: 'state', name: 'unchecked' }]) {
    assert.equal(stepSentence({ actionType: 'assert-element-has', value: JSON.stringify({ target: 'it', rules: [rule] }) }), `Check it ${ruleWords(rule)}`);
  }
  assert.equal(stepSentence({ actionType: 'assert-element-has', value: JSON.stringify({ target: 'card “Mug”', rules: [{ kind: 'count', selector: 'article.card', op: 'gte', value: 2 }] }) }), 'Check card “Mug”: at least 2 like this on the page');
});

test('an accessibility step reads as a sentence, with standard labels that match a11yCheck', async () => {
  const { stepSentence } = await import('../services/stepWords.js');
  const { STANDARDS } = await import('../replay/a11yCheck.js');
  // The step's name is plain: the standard is a detail, said where details are asked for
  // (usability review, 2026-12-06: "(WCAG 2.1 AA)" in every step name).
  const { accessibilitySentence } = await import('../services/stepWords.js');
  assert.equal(stepSentence({ actionType: 'assert-accessible', value: JSON.stringify({ standard: 'wcag21aa', failOn: 'serious', known: [] }) }), 'Check accessibility of the page');
  assert.equal(stepSentence({ actionType: 'assert-accessible', value: JSON.stringify({ standard: 'wcag22aa', target: 'dialog “Checkout”' }) }), 'Check accessibility of dialog “Checkout”');
  assert.equal(accessibilitySentence({ standard: 'wcag22aa', target: 'dialog “Checkout”' }, { all: true }), 'of dialog “Checkout” (WCAG 2.2 AA)');
  for (const [k, s] of Object.entries(STANDARDS)) assert.ok(accessibilitySentence({ standard: k }, { all: true }).endsWith(`(${s.label})`), k);
});

// ── What an element says, holds and looks like (2026-11-27) ──
function valuesPage() {
  const { window } = new JSDOM(`<!doctype html><html lang="en-GB"><body>
    <h1 id="order">Order #A-1023 confirmed</h1>
    <p id="long">${'word '.repeat(60)}</p>
    <p id="empty"></p>
    <input id="search" value="linen shirt">
    <input id="blank">
    <input id="pass" type="password" value="hunter2">
    <select id="country"><option>United States</option><option selected>India</option></select>
    <p id="err" style="color: rgb(211, 47, 47); background-color: rgba(0, 0, 0, 0); font-size: 14px; font-weight: 700">Card declined</p>
  </body></html>`);
  global.CSS = { escape: (s) => String(s) };
  return window.document;
}
const pick = (doc, id, opts) => factOptions(doc.getElementById(id), { full: true, ...(opts || {}) }).options;

test('text: offered as it is, a long one as "contains" its beginning, none as "shows no text"', () => {
  const doc = valuesPage();
  const order = pick(doc, 'order').find(o => o.id === 'text');
  assert.equal(order.group, 'text');
  assert.equal(order.text, 'It says “Order #A-1023 confirmed”');
  assert.deepEqual(order.rule, { kind: 'text', op: 'equals', value: 'Order #A-1023 confirmed' });
  assert.equal(order.dateOrder, 'dmy', 'a page that is not US English writes the day first');
  const long = pick(doc, 'long').find(o => o.id === 'text');
  assert.equal(long.rule.op, 'contains');
  assert.ok(long.rule.value.length <= 80);
  assert.deepEqual(pick(doc, 'empty').find(o => o.id === 'text').rule, { kind: 'text', op: 'empty' });
});

test('what a field holds: typed text, the chosen option, empty; never a password', () => {
  const doc = valuesPage();
  assert.deepEqual(pick(doc, 'search').find(o => o.id === 'value').rule, { kind: 'value', op: 'equals', value: 'linen shirt' });
  assert.equal(pick(doc, 'search').find(o => o.id === 'value').text, 'It holds “linen shirt”');
  assert.deepEqual(pick(doc, 'blank').find(o => o.id === 'value').rule, { kind: 'value', op: 'empty' });
  const country = pick(doc, 'country').find(o => o.id === 'value');
  assert.equal(country.text, '“India” is chosen in it');
  assert.deepEqual(country.rule, { kind: 'value', op: 'equals', value: 'India', of: 'option' });
  assert.equal(pick(doc, 'pass').some(o => o.group === 'value'), false);
  assert.equal(pick(doc, 'order').some(o => o.group === 'value'), false, 'a heading holds no value');
});

test('looks: colours as hex with a swatch, a see-through background left out; focus for what can take it', () => {
  const doc = valuesPage();
  const err = pick(doc, 'err');
  const colour = err.find(o => o.id === 'style:color');
  assert.equal(colour.text, 'Text colour is #d32f2f');
  assert.equal(colour.swatch, '#d32f2f');
  assert.deepEqual(colour.rule, { kind: 'style', name: 'color', value: '#d32f2f' });
  assert.equal(err.some(o => o.id === 'style:background-color'), false);
  assert.deepEqual(err.find(o => o.id === 'style:font-weight').rule, { kind: 'style', name: 'font-weight', value: '700' });
  assert.equal(err.some(o => o.id.startsWith('state:focused') || o.id === 'state:notFocused'), false, 'a paragraph cannot take focus');
  assert.ok(pick(doc, 'search').some(o => o.id === 'state:notFocused'));
  doc.getElementById('search').focus();
  assert.ok(pick(doc, 'search').some(o => o.id === 'state:focused'));
});

test('a text or a field that shows a remembered value is offered by its name', () => {
  const doc = valuesPage();
  const remembered = { ORDER_NUMBER: 'A-1023', QUERY: 'linen shirt', TINY: '1' };
  const order = pick(doc, 'order', { remembered }).find(o => o.id === 'text:ORDER_NUMBER');
  assert.equal(order.text, 'It contains order number as it was (“A-1023”)');
  assert.deepEqual(order.rule, { kind: 'text', op: 'contains', value: '{{ORDER_NUMBER}}' });
  const search = pick(doc, 'search', { remembered }).find(o => o.id === 'value:QUERY');
  assert.equal(search.text, 'It holds the remembered query');
  assert.deepEqual(search.rule, { kind: 'value', op: 'equals', value: '{{QUERY}}' });
  assert.equal(pick(doc, 'order', { remembered }).some(o => o.id === 'text:TINY'), false, 'a one-character value is everywhere');
});

test('the new rules read the same in the step sentence and in the replay', async () => {
  const { stepSentence } = await import('../services/stepWords.js');
  const { ruleWords } = await import('../replay/elementFacts.js');
  const { pageWords } = await import('../replay/valueCompare.js');
  const rules = [
    { kind: 'text', op: 'equals', value: 'Paid' }, { kind: 'text', op: 'contains', value: 'x' }, { kind: 'text', op: 'notContains', value: 'x' }, { kind: 'text', op: 'matches', value: '^\\d+ items$' },
    { kind: 'text', op: 'empty' }, { kind: 'text', op: 'notEmpty' }, { kind: 'text', op: 'numEquals', value: '{{SUBTOTAL}} + {{TAX}}' }, { kind: 'text', op: 'gt', value: '5' }, { kind: 'text', op: 'gte', value: '5' },
    { kind: 'text', op: 'lt', value: '5' }, { kind: 'text', op: 'lte', value: '5' }, { kind: 'text', op: 'dateEquals', value: '2026-11-27' }, { kind: 'text', op: 'dateBefore', value: '{{TODAY}}' }, { kind: 'text', op: 'dateAfter', value: '2026-11-27' },
    { kind: 'value', op: 'equals', value: 'a@b.co' }, { kind: 'value', op: 'equals', value: 'India', of: 'option' }, { kind: 'value', op: 'empty' },
    { kind: 'style', name: 'color', value: '#d32f2f' }, { kind: 'style', name: 'color', value: 'rgb(211, 47, 47)' }, { kind: 'style', name: 'background-color', value: 'rgba(0, 0, 0, 0.5)' }, { kind: 'style', name: 'font-size', value: '14px' },
    { kind: 'state', name: 'focused' }, { kind: 'state', name: 'notFocused' },
  ];
  for (const rule of rules) assert.equal(stepSentence({ actionType: 'assert-element-has', value: JSON.stringify({ target: 'it', rules: [rule] }) }), `Check it ${ruleWords(rule)}`, JSON.stringify(rule));
  for (const spec of [{ what: 'address', op: 'contains', value: '/orders' }, { what: 'address', op: 'equals', value: 'https://shop.test/cart' }, { what: 'title', op: 'matches', value: '^Cart' }, { what: 'title', op: 'notContains', value: 'Error' }]) {
    assert.equal(stepSentence({ actionType: 'assert-page', value: JSON.stringify(spec) }), `Check ${pageWords(spec)}`);
  }
  assert.equal(stepSentence({ actionType: 'remember', value: JSON.stringify({ name: 'ORDER_NUMBER', from: 'text', target: 'heading “Order #A-1023 confirmed”', pattern: 'Order #(\\S+)' }) }), 'Remember ORDER_NUMBER from the text of heading “Order #A-1023 confirmed”');
  assert.equal(stepSentence({ actionType: 'remember', value: JSON.stringify({ name: 'EMAIL', from: 'value', target: 'field “Email”' }) }), 'Remember EMAIL from what it holds of field “Email”');
});

test('a cell that holds an amount is named by the label beside it, a cell of words by its words', () => {
  const { window } = new JSDOM('<!doctype html><body><table><tr><td>Total:</td><td id="total">$1,296.36</td></tr><tr><td id="name">Linen shirt</td><td id="qty">2</td></tr><tr><td>2026</td><td id="yr">31 Dec</td></tr></table><dl><dt>Arrives</dt><dd id="when">30 Nov 2026</dd></dl></body>');
  const d = window.document;
  assert.equal(nameOf(d.getElementById('total')), 'Total');
  assert.equal(elementLevels(d.getElementById('total'))[0].target, '“Total”');
  assert.equal(nameOf(d.getElementById('when')), 'Arrives');
  assert.equal(nameOf(d.getElementById('name')), 'Linen shirt');
  assert.equal(nameOf(d.getElementById('qty')), 'Linen shirt', 'the label is the cell before it');
  assert.equal(nameOf(d.getElementById('yr')), '31 Dec', 'a cell of digits before it is not a label');
});

// ── Suggestions first: the few checks that fit what was clicked (owner's review, 2026-11-28) ──
test('what is offered first fits what was clicked: a price, a button, a field', async () => {
  const { plainTitle, plainTarget } = await import('./elementTree.js');
  const { window } = new JSDOM(`<!doctype html><body>
    <div class="inventory_list">
      <div class="inventory_item"><div class="inventory_item_name">Sauce Labs Backpack</div><div class="pricebar"><div class="inventory_item_price" data-test="inventory-item-price" id="price">$29.99</div><button class="btn btn_primary" id="add">Add to cart</button></div></div>
      <div class="inventory_item"><div class="inventory_item_name">Sauce Labs Bike Light</div><div class="pricebar"><div class="inventory_item_price">$9.99</div><button class="btn btn_primary">Add to cart</button></div></div>
    </div>
    <input id="user" placeholder="Username" data-test="username">
  </body>`);
  global.CSS = { escape: (s) => String(s) };
  const d = window.document;
  const price = factOptions(d.getElementById('price'));
  const shownFact = (top) => /^state:(visible|hidden)$/.test(top[top.length - 1]);   // jsdom lays nothing out
  assert.deepEqual(price.top.slice(0, 3), ['text', 'text:number', 'text:like']);
  assert.ok(price.top.length === 4 && shownFact(price.top));
  const byId = Object.fromEntries(price.options.map(o => [o.id, o]));
  assert.deepEqual([byId.text.text, byId['text:number'].text, byId['text:like'].text], ['It says “$29.99”', 'It is more than 0', 'It reads like “$…”']);
  // The shape keeps the example's decimals: any amount with two decimals, not "$7".
  assert.deepEqual(byId['text:like'].rule, { kind: 'text', op: 'matches', value: '^\\$[\\d,]+\\.\\d{2}$', like: '$…' });
  assert.equal(byId['text:like'].note, '“…” can be any amount with 2 digits after the point');
  assert.equal(byId['text:number'].note, 'whatever the price is');
  assert.deepEqual(byId['text:number'].rule, { kind: 'text', op: 'gt', value: '0' });
  // What a developer reads (style names, hidden labels, colours) is not offered by the recorder at all.
  assert.ok(!price.options.some(o => /^(class|attr|style|count)/.test(o.id)));
  assert.ok(factOptions(d.getElementById('price'), { full: true }).options.some(o => o.id === 'class:inventory_item_price'));
  assert.ok(price.top.length <= 4, 'a card a person reads at a glance');
  const add = factOptions(d.getElementById('add')).top, user = factOptions(d.getElementById('user')).top;
  assert.deepEqual(add.slice(0, 2), ['state:enabled', 'text']);
  assert.deepEqual(user.slice(0, 2), ['value', 'state:enabled']);
  assert.ok(add.length === 3 && shownFact(add) && user.length === 3 && shownFact(user));
  // Named by what a person sees: the price by its words and the product it belongs to, the field by its label.
  assert.deepEqual([plainTitle(d.getElementById('price')), plainTarget(d.getElementById('price'))], ['“$29.99”', 'the price of “Sauce Labs Backpack”']);
  assert.deepEqual([plainTitle(d.getElementById('add')), plainTarget(d.getElementById('add'))], ['the button “Add to cart”', 'button “Add to cart” in “Sauce Labs Backpack”']);
  assert.deepEqual([plainTitle(d.getElementById('user')), plainTarget(d.getElementById('user'))], ['the field “Username”', 'field “Username”']);
});

// ── Second review, 2026-11-28: a wrong name is worse than none; "one more than it was" is offered ──
test('a basket\'s badge is not named after the page\'s heading; a count remembered earlier offers "1 more than it was"', async () => {
  const { contextName, likeCount } = await import('./elementTree.js');
  const { valueLabel } = await import('./listTree.js');
  const { window } = new JSDOM(`<!doctype html><body>
    <div id="root"><div class="header"><div class="logo">Swag Labs</div><div class="cart"><a class="cart_link" aria-label="Cart, 2 items"><span class="badge" data-test="shopping-cart-badge" id="badge">2</span></a></div></div></div>
    <div id="qa-capture-overlay"><div>Recording</div></div>
    <div data-qa-extension="true"></div>
  </body>`);
  global.CSS = { escape: (s) => String(s) };
  const d = window.document;
  const badge = d.getElementById('badge');
  // The recorder's own boxes on the page are nobody's neighbours.
  assert.equal(likeCount(d.getElementById('root')), 1);
  assert.equal(contextName(badge), '');
  assert.equal(valueLabel(badge), 'Cart', 'what the page calls the part around it, without its changing number');
  const { options, top } = factOptions(badge, { remembered: { SHOPPING_CART_BADGE: '1' } });
  const step = options.find(o => o.id === 'text:SHOPPING_CART_BADGE:step');
  assert.deepEqual([step.text, step.rule], ['It is 1 more than shopping cart badge was', { kind: 'text', op: 'numEquals', value: '{{SHOPPING_CART_BADGE}} + 1' }]);
  assert.equal(top[0], 'text:SHOPPING_CART_BADGE:step', 'it is why the person came back to this element: offered first');
  // Far apart, or not whole numbers: nothing is guessed.
  assert.ok(!factOptions(badge, { remembered: { TOTAL: '250' } }).options.some(o => /:step$/.test(o.id)));
});

// ── Usability review, 2026-12-06: stars, pictures, kinds of values, rows that say where they are ──
test('a rating reads as "3 of 5 stars" when the page says so; a picture offers what can be true of it', async () => {
  const { starRating, valueKindOf, plainTitle } = await import('./elementTree.js');
  const { window } = new JSDOM(`<!doctype html><body>
    <article class="product_pod"><h3><a href="/a" id="name">A Light in the Attic</a></h3>
      <p class="star-rating Three" id="stars"><i class="icon-star" id="one"></i><i class="icon-star"></i><i class="icon-star"></i><i class="icon-star"></i><i class="icon-star"></i></p>
      <p class="price_color" id="price">£51.77</p><img id="cover" src="a.jpg" alt="A Light in the Attic"><img id="bare" src="b.jpg"></article>
    <div id="said" role="img" aria-label="Rated 4 out of 5 stars"><span id="in">★★★★☆</span></div>
    <div class="stars" id="mute"><i class="star"></i><i class="star"></i><i class="star"></i><i class="star"></i><i class="star"></i></div>
  </body>`);
  global.CSS = { escape: (s) => String(s) };
  const d = window.document;
  const el = (id) => d.getElementById(id);
  // A style name beside the rating's own ("star-rating Three"): the only place this shop says it.
  const three = starRating(el('one'));
  assert.equal(three.root, el('stars'), 'one star of a rating is the rating');
  assert.deepEqual([three.value, three.of, three.words], [3, 5, '3 of 5 stars']);
  assert.deepEqual(three.rule, { kind: 'class', name: 'Three', present: true, says: 'shows 3 of 5 stars', saysFor: 'class|Three|||true' });
  // Its own words stand only for the rule they were written for: changed on the test's page, it reads by its own words again.
  const { elementRuleWords } = await import('../services/stepWords.js');
  assert.equal(elementRuleWords(three.rule), 'shows 3 of 5 stars');
  assert.equal(elementRuleWords({ ...three.rule, name: 'Four' }), elementRuleWords({ kind: 'class', name: 'Four', present: true }));
  assert.equal(elementRuleWords({ kind: 'class', name: 'Three', present: true, says: 'anything at all' }), elementRuleWords({ kind: 'class', name: 'Three', present: true }), 'words without the rule they were written for are not used');
  const four = starRating(el('in'));
  assert.deepEqual([four.root, four.value, four.of], [el('said'), 4, 5]);
  assert.equal(four.rule.kind, 'attribute');
  assert.equal(starRating(el('price')), null);
  assert.equal(plainTitle(el('stars')), 'the rating “3 of 5 stars”');
  const stars = factOptions(el('stars'), {});
  assert.equal(stars.options.find(o => o.id === 'stars').text, 'It shows 3 of 5 stars');
  assert.equal(stars.top[0], 'stars');
  // Stars that say nothing a run could read: one line, and what to do instead.
  const mute = factOptions(el('mute'), {});
  assert.ok(!mute.options.some(o => o.id === 'stars'));
  assert.match(mute.cannot, /stars/i);
  // A picture: it has loaded, and what its description says. Never how it looks.
  const cover = factOptions(el('cover'), {});
  assert.equal(cover.options.find(o => o.id === 'picture:loaded').rule.kind, 'property');
  assert.equal(cover.options.find(o => o.id === 'picture:alt').text, 'Its description says “A Light in the Attic”');
  assert.ok(!factOptions(el('bare'), {}).options.some(o => o.id === 'picture:alt'));
  // What a clicked value is, in a word a person would use.
  assert.deepEqual(['price', 'name', 'stars', 'cover'].map(id => valueKindOf(el(id))), ['price', 'link', 'rating', 'image']);
});

test('a row of "Not this part?" says where it is, and the same words are not listed twice', () => {
  const { window } = new JSDOM(`<!doctype html><body><header id="top"><div><div><span id="logo">Swag Labs</span></div></div></header>
    <main id="main"><section><div><div><p id="p">One</p><p>Two</p></div></div></section></main><footer id="foot"><p id="copy">© 2026</p></footer></body>`);
  global.CSS = { escape: (s) => String(s) };
  const d = window.document;
  const titles = (id) => { const levels = elementLevels(d.getElementById(id)); return shownLevels(levels, true).indexes.map(i => levels[i].title); };
  for (const id of ['logo', 'p', 'copy']) {
    const rows = titles(id);
    assert.equal(new Set(rows).size, rows.length, `${id}: ${rows.join(' | ')}`);
    assert.ok(!rows.some(t => /^(A|The) (main area|section|group|box)$/i.test(t)), rows.join(' | '));
  }
  assert.ok(titles('logo').some(t => /top bar/i.test(t)), titles('logo').join(' | '));
  assert.ok(titles('copy').some(t => /bottom/i.test(t)), titles('copy').join(' | '));
});

// ── Names at capture (usability review round two, 2026-12-07) ──
function shop() {
  const { window } = new JSDOM(`<!doctype html><body>
    <a class="shopping_cart_link" role="button" aria-label="Cart, 2 items" id="cart"><span class="shopping_cart_badge" id="badge">2</span></a>
    <div class="inventory_list">
      <div class="inventory_item" id="item1"><a href="#" id="name1"><div class="inventory_item_name">Sauce Labs Backpack</div></a><div class="inventory_item_desc" id="desc1">carry.allTheThings() with the sleek, streamlined Sly Pack that melds uncompromising style.</div><div class="pricebar"><div class="inventory_item_price" id="price1">$29.99</div><button class="btn btn_inventory" id="add1" data-test="add-to-cart-sauce-labs-backpack">Add to cart</button></div></div>
      <div class="inventory_item"><a href="#"><div class="inventory_item_name">Sauce Labs Bike Light</div></a><div class="inventory_item_desc">A red light.</div><div class="pricebar"><div class="inventory_item_price">$9.99</div><button class="btn btn_inventory" id="add2">Add to cart</button></div></div>
    </div>
    <div class="summary"><div class="summary_subtotal_label" id="sub">Item total: $39.98</div><div class="summary_tax_label" id="tax">Tax: $3.20</div><div class="summary_total_label" id="total">Total: $43.18</div></div>
    <button id="checkout">Checkout</button><input id="first" placeholder="First Name">
    <ol class="row">
      <li class="product"><article class="product_pod"><p class="star-rating Three" id="stars"><i class="icon-star"></i><i class="icon-star"></i><i class="icon-star"></i><i class="icon-star"></i><i class="icon-star"></i></p><h3><a href="a.html" title="A Light in the Attic">A Light in the ...</a></h3><p class="price_color">£51.77</p></article></li>
      <li class="product"><article class="product_pod"><p class="star-rating One"><i class="icon-star"></i><i class="icon-star"></i><i class="icon-star"></i><i class="icon-star"></i><i class="icon-star"></i></p><h3><a href="b.html" title="Tipping the Velvet">Tipping the Velvet</a></h3><p class="price_color">£53.74</p></article></li>
    </ol>
  </body>`);
  global.CSS = { escape: (s) => String(s) };
  return window.document;
}

test('a clicked button is named by the words on it and the item it sits in, never by a name from the code', async () => {
  const { actedName, itemAround } = await import('./elementTree.js');
  const d = shop();
  assert.deepEqual(actedName(d.getElementById('add1')), { label: 'Add to cart', within: 'Sauce Labs Backpack' });
  assert.deepEqual(actedName(d.getElementById('add2')), { label: 'Add to cart', within: 'Sauce Labs Bike Light' });
  assert.deepEqual(actedName(d.getElementById('checkout')), { label: 'Checkout' }, 'in nothing repeated: its words alone');
  assert.deepEqual(actedName(d.getElementById('name1')), { label: 'Sauce Labs Backpack' }, 'the item\'s own name is not said twice');
  // A spoken name that ends in a count is the thing without the count.
  assert.deepEqual(actedName(d.getElementById('cart')), { label: 'Cart' });
  assert.equal(actedName(d.getElementById('first')), null, 'a field is named by its label already');
  assert.equal(actedName(d.querySelector('.inventory_list')), null, 'no words of its own: named from how it is found');
  assert.equal(itemAround(d.getElementById('price1')), d.getElementById('item1'));
  assert.equal(itemAround(d.getElementById('checkout')), null);
});

test('a value is named by what it is and whose it is, never by the number it shows today', async () => {
  const { plainTarget, plainTitle, valueKindOf, isLabelledAmount, withoutCount, wholeWords, contextName } = await import('./elementTree.js');
  const d = shop();
  assert.equal(plainTarget(d.getElementById('price1')), 'the price of “Sauce Labs Backpack”');
  assert.equal(plainTarget(d.getElementById('badge')), 'the number on the cart');
  // The cart itself, with the page's own count said as a person says it (third look, 2026-12-07).
  assert.equal(plainTitle(d.getElementById('cart')), 'the cart (2 items)');
  assert.equal(countedName('Cart, 1 items'), 'cart (1 item)');
  assert.equal(countedName('Basket: 3 item'), 'basket (3 items)');
  assert.equal(countedName('Add to cart'), '');
  assert.equal(plainTarget(d.getElementById('cart')), 'button “Cart”');
  assert.equal(withoutCount('Cart, 2 items'), 'Cart');
  assert.equal(withoutCount('Cart, empty'), 'Cart');
  assert.equal(withoutCount('Notifications (3)'), 'Notifications');
  assert.equal(withoutCount('Add to cart'), 'Add to cart');
  assert.equal(withoutCount('12'), '12');
  // Money lines are amounts, not names.
  assert.deepEqual(['sub', 'tax', 'total'].map(id => valueKindOf(d.getElementById(id))), ['amount', 'amount', 'amount']);
  assert.equal(valueKindOf(d.getElementById('price1')), 'price');
  assert.equal(valueKindOf(d.querySelector('.inventory_item_name')), 'name');
  assert.equal(isLabelledAmount('Qty: 2'), true);
  assert.equal(isLabelledAmount('Sauce Labs Backpack'), false);
  assert.equal(isLabelledAmount('Order 1234 was shipped on 3 May'), false);
  // The page's own cut-off title is read in full where the page keeps it.
  assert.equal(wholeWords(d.querySelector('h3 a')), 'A Light in the Attic');
  assert.equal(contextName(d.getElementById('stars')), 'A Light in the Attic');
  assert.equal(plainTarget(d.getElementById('stars')), 'the rating of “A Light in the Attic”');
  assert.equal(wholeWords(d.querySelectorAll('h3 a')[1]), 'Tipping the Velvet');
});

test('a part that holds several things is named by them, not by how it starts', async () => {
  const { plainTitle, elementLevels } = await import('./elementTree.js');
  const { window } = new JSDOM(`<!doctype html><body><div class="inventory_list">
    <div class="inventory_item" id="whole"><div class="inventory_item_img"><a href="#" aria-label="View details for Sauce Labs Backpack"><img alt="Sauce Labs Backpack" src="x.jpg"></a></div><div class="inventory_item_description" id="desc"><div class="inventory_item_label"><a href="#" aria-label="View details for Sauce Labs Backpack"><div class="inventory_item_name">Sauce Labs Backpack</div></a><div class="inventory_item_desc">carry.allTheThings() with the sleek, streamlined Sly Pack that melds uncompromising style.</div></div><div class="pricebar" id="bar"><div class="inventory_item_price" id="price">$29.99</div><button id="rm">Remove</button></div></div></div>
    <div class="inventory_item"><div class="inventory_item_description"><div class="inventory_item_label"><a href="#"><div class="inventory_item_name">Sauce Labs Bike Light</div></a><div class="inventory_item_desc">A red light.</div></div><div class="pricebar"><div class="inventory_item_price">$9.99</div><button>Add to cart</button></div></div></div>
  </div><div id="total"><span>Total:</span> <span>$43.18</span></div></body>`);
  global.CSS = { escape: (s) => String(s) };
  const d = window.document;
  assert.equal(plainTitle(d.getElementById('bar')), '“$29.99” and “Remove”');
  assert.equal(plainTitle(d.getElementById('desc')), 'everything from “Sauce Labs Backpack” to “Remove”');
  assert.equal(plainTitle(d.getElementById('total')), '“Total: $43.18”', 'a label and its value are one thing');
  assert.equal(plainTitle(d.getElementById('whole')), 'everything from the picture “Sauce Labs Backpack” to “Remove”', 'a link around a picture is the picture, never its spoken name');
  const titles = elementLevels(d.getElementById('price')).map(l => l.title);
  assert.ok(!titles.some(t => /area that starts/.test(t)), titles.join(' | '));
});

// Third look, 2026-12-07: "Remember it for later" promised a comparison the later card did not show.
test('a value remembered earlier is offered near the top: "It is the same as … was"', () => {
  const dom2 = new JSDOM('<body><div class="row"><span id="price">$29.99</span></div><div class="row"><span id="other">$15.99</span></div><p id="words">Free delivery</p></body>');
  const d = dom2.window.document;
  const remembered = { PRICE_OF_SAUCE_LABS_BACKPACK: '$29.99' };
  const same = factOptions(d.getElementById('price'), { remembered });
  const line = same.options.find(o => o.id === 'text:PRICE_OF_SAUCE_LABS_BACKPACK');
  assert.equal(line.text, 'It is the same as price of sauce labs backpack was (“$29.99”)');
  assert.deepEqual([line.rule.kind, line.rule.op, line.rule.value], ['text', 'equals', '{{PRICE_OF_SAUCE_LABS_BACKPACK}}']);
  assert.equal(same.top[0], 'text:PRICE_OF_SAUCE_LABS_BACKPACK', 'first on the card');
  // Another price: offered too (the card says it is not true now), after nothing else of the kind.
  const other = factOptions(d.getElementById('other'), { remembered });
  assert.ok(other.top.includes('text:PRICE_OF_SAUCE_LABS_BACKPACK'));
  assert.equal(other.options.find(o => o.id === 'text:PRICE_OF_SAUCE_LABS_BACKPACK').now, false);
  // A text of another kind: nothing about the remembered price.
  assert.equal(factOptions(d.getElementById('words'), { remembered }).options.some(o => /^text:[A-Z]/.test(o.id)), false);
});

test('a button with a little number on it is named without the number', async () => {
  const { actedName } = await import('./elementTree.js');
  const { window } = new JSDOM(`<body><a id="a" href="#">Basket<span class="cart-count">1</span></a><button id="b">EU<span>42</span></button>
    <button id="c"><span class="badge">3</span></button><a id="d" href="#">Inbox <sup data-testid="unread-badge">(12)</sup></a></body>`);
  const label = (id) => actedName(window.document.getElementById(id))?.label;
  assert.deepEqual(['a', 'b', 'c', 'd'].map(label), ['Basket', 'EU42', '3', 'Inbox']);
});

test('the number beside a link’s own word is the link’s, never the menu’s around it', async () => {
  const { plainTarget } = await import('./elementTree.js');
  const { window } = new JSDOM(`<body><nav aria-label="Main"><a href="#">Basket<span id="a" class="badge">1</span></a><span><b id="b">7</b></span></nav></body>`);
  assert.equal(plainTarget(window.document.getElementById('a')), 'the number on the basket');
  assert.doesNotMatch(plainTarget(window.document.getElementById('b')), /main/i);
});

test('a mark drawn beside a heading is not its name', async () => {
  const { plainTarget, labelBefore } = await import('./elementTree.js');
  const { window } = new JSDOM('<body><section><span aria-hidden="true">✓</span><h1 id="a">Thank you, Emma</h1><span>Total</span><b id="b">Free</b></section></body>');
  assert.equal(labelBefore(window.document.getElementById('a')), ''); assert.match(plainTarget(window.document.getElementById('a')), /^heading “Thank you, Emma”/);
  assert.equal(plainTarget(window.document.getElementById('b')), '“Total”');
});
