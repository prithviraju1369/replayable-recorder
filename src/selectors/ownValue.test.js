import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

function page(html) {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`), w = dom.window;
  Object.assign(globalThis, { window: w, document: w.document, Element: w.Element, HTMLElement: w.HTMLElement, Node: w.Node, XPathResult: w.XPathResult, getComputedStyle: w.getComputedStyle.bind(w), CSS: { escape: (v) => String(v).replace(/([^\w-])/g, '\\$1') } });
  w.Element.prototype.getBoundingClientRect = function () { return { width: 100, height: 20, left: 0, top: 0, right: 100, bottom: 20 }; };
  return w.document;
}
page('');
const { selectorsWithoutValue, saysValue, expectsAnotherValue } = await import('./ownValue.js');
const { chooseByConsensus } = await import('./consensus.js');
const { matchesOf } = await import('./uniquenessResolver.js');
const { queryDeep } = await import('./shadowQuery.js');
const { buildElementHasAction, buildRememberAction, buildValuesAction, buildCompareAction } = await import('../recorder/ActionBuilder.js');
const finds = (chain) => chooseByConsensus(chain.map((s) => { const all = /^\(?\//.test(s) ? matchesOf(s) : queryDeep(s); return { all, visible: all }; }))?.element;
const order = (n) => `<tr><td>${n}</td><td>29 December 2026</td><td><span class="state">paid</span></td><td>$36.97</td></tr>`;
const orders = (...ns) => `<main><h1>My orders</h1><table class="list"><thead><tr><th>Order</th><th>Date</th><th>Status</th><th>Total</th></tr></thead><tbody>${ns.map(order).join('')}</tbody></table></main>`;
const same = [{ kind: 'text', op: 'equals', value: '{{ORDER_NUMBER}}' }];

describe('an element whose value changes is not found by its value', () => {
  for (const before of [['TB-10499'], ['TB-10499', 'TB-10498'], ['TB-10499', 'TB-10498', 'TB-10497']]) {
    test(`"the same as the order number was", ${before.length} in the list: the next run reads the newest order`, () => {
      const doc = page(orders(...before)), step = buildElementHasAction(doc.querySelector('td'), { target: 'cell', rules: same });
      assert.ok(step.locatorValues.length >= 2, step.locatorValues.join('\n'));
      assert.ok(!step.locatorValues.some((s) => s.includes('TB-10499')), step.locatorValues.join('\n'));
      const next = page(orders('TB-10500', ...before));
      assert.equal(finds(step.locatorValues)?.textContent, 'TB-10500', step.locatorValues.join('\n'));
      assert.equal(next.querySelectorAll('td').length, 4 * (before.length + 1));
    });
  }

  test('a remembered number, values clicked one by one and a comparison: none is found by what it reads', () => {
    const doc = page('<main><section><h1>Thank you</h1><p>Your order is <b>TB-10499</b></p><dl><dt>Subtotal</dt><dd>$31.98</dd><dt>Delivery</dt><dd>$4.99</dd><dt>Total</dt><dd>$36.97</dd></dl></section></main>');
    const [a, b, c] = doc.querySelectorAll('dd'), all = [
      buildRememberAction(doc.querySelector('b'), { name: 'ORDER_NUMBER' }).locatorValues,
      ...JSON.parse(buildValuesAction([a, b, c], { target: '3 values' }).value).each.map((v) => v.locators),
      ...(({ left, right }) => [left.locators, right[0].locators])(JSON.parse(buildCompareAction({ left: { kind: 'element', el: c }, op: 'gt', right: [{ kind: 'element', el: a }] }).value)),
    ];
    for (const chain of all) { assert.ok(chain.length >= 2, chain.join('\n')); assert.ok(!chain.some((s) => /10499|31\.98|4\.99|36\.97/.test(s)), chain.join('\n')); }
    doc.querySelector('b').textContent = 'TB-10500'; c.textContent = '$48.10';
    assert.equal(finds(all[0]), doc.querySelector('b')); assert.equal(finds(all[3]), c);
  });

  test('a check of fixed words still finds the element by them', () => {
    const doc = page(orders('TB-10499')), step = buildElementHasAction(doc.querySelector('.state'), { target: 'status', rules: [{ kind: 'text', op: 'equals', value: 'paid' }] });
    assert.ok(step.locatorValues.some((s) => s.includes("'paid'")), step.locatorValues.join('\n'));
  });

  test('which rules expect another value', () => {
    assert.equal(expectsAnotherValue(same), true);
    assert.equal(expectsAnotherValue([{ kind: 'text', op: 'equals', value: 'paid' }]), false);
    assert.equal(expectsAnotherValue([{ kind: 'visible' }]), false);
    assert.equal(expectsAnotherValue([{ kind: 'attribute', name: 'href', op: 'equals', value: '{{LINK}}' }]), false);
  });

  test('a short value is only meant when it is all that is quoted; nothing else to go by: the usual selectors stand', () => {
    assert.equal(saysValue("//span[normalize-space(.)='1']", ['1']), true);
    assert.equal(saysValue('[data-testid="cart-1"]', ['1']), false);
    assert.equal(saysValue('//td[1]', ['1']), false);
    assert.deepEqual(selectorsWithoutValue({ tagName: 'B', textContent: 'TB-1' }, 7, { selectorsFor: () => ["//b[.='TB-1']"] }), ["//b[.='TB-1']"]);
  });
});
