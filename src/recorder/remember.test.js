import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { normalizeName, isValidName, nameProblem, uniqueName, suggestName, partChoices, withRemembered, fillRemembered } from './remember.js';
import { rememberFrom } from '../replay/elementFacts.js';

test('names are variable names as the platform accepts them', () => {
  assert.equal(normalizeName('order number'), 'ORDER_NUMBER');
  assert.equal(normalizeName('  Sub-total ($) '), 'SUB_TOTAL');
  assert.equal(normalizeName('2nd price'), 'VALUE_2ND_PRICE');
  assert.equal(normalizeName(''), '');
  assert.ok(isValidName('ORDER_NUMBER'));
  assert.ok(!isValidName('order'));
  assert.ok(!isValidName('1ST'));
  assert.equal(nameProblem('', []), 'Give it a name.');
  assert.match(nameProblem('order', []), /Capital letters/);
  assert.match(nameProblem('TODAY', []), /fills in by itself/);
  assert.match(nameProblem('TOMORROW_DMY', []), /fills in by itself/);
  assert.match(nameProblem('TOTAL', ['TOTAL']), /Already used/);
  assert.equal(nameProblem('TOTAL', ['SUBTOTAL']), null);
  assert.equal(uniqueName('total', ['TOTAL', 'TOTAL_2']), 'TOTAL_3');
  assert.equal(uniqueName('', []), 'VALUE');
  assert.equal(uniqueName('today', []), 'TODAY_2');
});

function doc() {
  return new JSDOM(`<!doctype html><body>
    <h1 id="order">Order #A-1023 confirmed</h1>
    <table><tr><td>Subtotal</td><td id="subtotal">$1,200.00</td></tr><tr><th>Tax (8%)</th><td id="tax">$96.36</td></tr></table>
    <label for="mail">Email address</label><input id="mail" value="a@b.co">
    <input id="search" placeholder="Search orders">
    <p><span>Total:</span> <b id="total">$1,296.36</b></p>
    <div data-testid="invoice-ref" id="ref">INV-7</div>
    <div id="bare">77</div>
  </body>`).window.document;
}

test('a name is suggested from what the page says about the value', () => {
  const d = doc();
  assert.equal(suggestName(d.getElementById('subtotal')), 'SUBTOTAL');
  assert.equal(suggestName(d.getElementById('tax')), 'TAX_8');
  assert.equal(suggestName(d.getElementById('mail')), 'EMAIL_ADDRESS');
  assert.equal(suggestName(d.getElementById('search')), 'SEARCH_ORDERS');
  assert.equal(suggestName(d.getElementById('total')), 'TOTAL');
  assert.equal(suggestName(d.getElementById('order'), { part: 'A-1023' }), 'ORDER');
  assert.equal(suggestName(d.getElementById('ref')), 'INVOICE_REF');
  assert.equal(suggestName(null), 'VALUE');
});

test('the parts of a text worth keeping alone come with a pattern that finds them again', () => {
  const parts = partChoices('Order #A-1023 confirmed');
  assert.deepEqual(parts, [{ part: 'A-1023', pattern: 'Order #(\\S+)' }]);
  // The pattern is what the replay uses: it must find the same part, and the next order's.
  const again = (text, pattern) => rememberFrom({ name: 'X', from: 'text', pattern }, { text });
  assert.deepEqual(again('Order #A-1023 confirmed', parts[0].pattern), { ok: true, value: 'A-1023' });
  assert.deepEqual(again('Order #B-77 confirmed', parts[0].pattern), { ok: true, value: 'B-77' });

  const two = partChoices('Showing 24 of 310 results.');
  assert.deepEqual(two.map(p => p.part), ['24', '310']);
  assert.deepEqual(again('Showing 12 of 99 results.', two[0].pattern), { ok: true, value: '12' });
  assert.deepEqual(again('Showing 12 of 99 results.', two[1].pattern), { ok: true, value: '99' });

  const bracket = partChoices('Cart (3)');
  assert.deepEqual(bracket.map(p => p.part), ['3']);
  assert.deepEqual(again('Cart (12)', bracket[0].pattern), { ok: true, value: '12' });

  assert.deepEqual(partChoices('$1,200.00'), [], 'a text that is one value already has no parts');
  assert.deepEqual(partChoices('Order confirmed'), []);
  assert.ok(partChoices('a1 b2 c3 d4 e5 f6').length <= 4);
});

test('text that holds a remembered value is recorded with the name in its place', () => {
  const remembered = { ORDER_NUMBER: 'A-1023', COUNTRY: 'India', SHORT: '5', LONG_ORDER: 'A-1023-X' };
  assert.deepEqual(withRemembered('A-1023', remembered), { value: '{{ORDER_NUMBER}}', names: ['ORDER_NUMBER'] });
  assert.deepEqual(withRemembered('order A-1023 to India', remembered), { value: 'order {{ORDER_NUMBER}} to {{COUNTRY}}', names: ['ORDER_NUMBER', 'COUNTRY'] });
  assert.deepEqual(withRemembered('A-1023-X', remembered), { value: '{{LONG_ORDER}}', names: ['LONG_ORDER'] }, 'the longest value wins');
  assert.deepEqual(withRemembered('5 items', remembered), { value: '5 items', names: [] }, 'a value under three characters is never swapped');
  assert.deepEqual(withRemembered('nothing here', remembered), { value: 'nothing here', names: [] });
  assert.equal(fillRemembered('{{ORDER_NUMBER}} + {{UNKNOWN}}', remembered), 'A-1023 + {{UNKNOWN}}');
});

test('the name a person reads is never a name from the site\'s code', async () => {
  const { JSDOM } = await import('jsdom');
  const { suggestLabel, suggestName } = await import('./remember.js');
  const d = new JSDOM('<!doctype html><body><div class="inventory_item_price" data-test="inventory-item-price" id="p">$29.99</div><div><span>Total:</span> <b id="t">$12</b></div></body>').window.document;
  assert.equal(suggestName(d.getElementById('p')), 'INVENTORY_ITEM_PRICE', 'the technical name may come from the code');
  assert.equal(suggestLabel(d.getElementById('p')), 'value', 'the name shown to the person does not: the card then says what it is and whose');
  assert.equal(suggestLabel(d.getElementById('t')), 'total');
});

test('a remembered value does not take the name of a password field', async () => {
  const { labelProblem, nameProblem, uniqueName } = await import('./remember.js');
  assert.match(labelProblem('password'), /what the recorder calls a value typed into such a field.*“password shown”/);
  for (const n of ['NEW_PASSWORD', 'TOKEN', 'PIN']) assert.notEqual(labelProblem(n.toLowerCase()), '', n);
  for (const n of ['password shown', 'pin length', 'order', 'token count']) assert.equal(labelProblem(n), '', n);
  assert.equal(uniqueName('Password'), 'PASSWORD_SHOWN');
  assert.equal(nameProblem('ORDER'), null);
});
