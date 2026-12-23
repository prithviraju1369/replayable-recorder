// Anchored (multi-landmark) selectors, label selectors, robustness ranking, identity
// verification and consensus resolution. Fixtures mimic the pages where the old chain
// drifted: repeated rows, buttons whose caption sits in a <span>, inputs named only by
// their label, generated ids.
import { JSDOM } from 'jsdom';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { generateSelectors } from './SelectorGenerator.js';
import { generateAnchoredXpath } from './strategies/anchoredXpath.js';
import { generateLabelSelector } from './strategies/labelSelector.js';
import { generateTextContentSelector } from './strategies/textContent.js';
import { collectLandmarks, looksGenerated, looksIndexed } from './landmarks.js';
import { scoreSelector, selectorKind, rankSelectors } from './scoring.js';
import { resolvesTo, countMatches } from './uniquenessResolver.js';
import { chooseByConsensus } from './consensus.js';

function setupDOM(html) {
  const dom = new JSDOM(html, { url: 'https://example.com/' });
  global.window = dom.window;
  global.document = dom.window.document;
  global.XPathResult = dom.window.XPathResult;
  global.Element = dom.window.Element;
  global.ShadowRoot = dom.window.ShadowRoot;
  global.CSS = { escape: (v) => String(v).replace(/([^\w-])/g, '\\$1') };
  return dom;
}
const resolvesOnlyTo = (selectors, el) => selectors.every(s => resolvesTo(s, el));

const CART = `
<html><body>
  <header><nav><a href="/">Home</a><a href="/cart">Cart</a></nav></header>
  <main>
    <section data-testid="cart">
      <h2>Your cart</h2>
      <table>
        <tbody>
          <tr class="row"><td>Item A</td><td>$10</td><td><button class="btn btn-sm"><span>Remove</span></button></td></tr>
          <tr class="row"><td>Item B</td><td>$20</td><td><button class="btn btn-sm"><span>Remove</span></button></td></tr>
          <tr class="row"><td>Item C</td><td>$30</td><td><button class="btn btn-sm"><span>Remove</span></button></td></tr>
        </tbody>
      </table>
    </section>
    <section data-testid="recommended">
      <h2>You may also like</h2>
      <ul>
        <li><span>Item D</span><button class="btn btn-sm"><span>Add</span></button></li>
        <li><span>Item E</span><button class="btn btn-sm"><span>Add</span></button></li>
      </ul>
    </section>
  </main>
</body></html>`;

describe('anchored multi-landmark selectors', () => {
  test('a repeated row button is named by its row text and region, not by position', () => {
    setupDOM(CART);
    const btn = document.querySelectorAll('tr.row button')[1];
    const out = generateAnchoredXpath(btn);
    assert.ok(out.some(s => s.includes("[@data-testid='cart']") && s.includes("'Item B'") && s.includes("normalize-space(.)='Remove'")), out.join('\n'));
    const chain = generateSelectors(btn);
    assert.ok(resolvesOnlyTo(chain, btn), chain.join('\n'));
    // First choice reads: in the cart, the Item B row, the Remove button.
    assert.match(chain[0], /Item B/);
    assert.match(chain[0], /Remove/);
    assert.ok(!/^\/\/div\/button\[\d\]|^\/html/.test(chain[0]));
  });

  test('the first selector survives rows being reordered or inserted', () => {
    setupDOM(CART);
    const btn = document.querySelectorAll('tr.row button')[1];
    const chain = generateSelectors(btn);
    // The page changes: a new row is inserted above and B moves down.
    const tbody = document.querySelector('tbody');
    const row = document.createElement('tr'); row.className = 'row'; row.innerHTML = '<td>Item Z</td><td>$5</td><td><button class="btn btn-sm"><span>Remove</span></button></td>';
    tbody.insertBefore(row, tbody.firstElementChild);
    assert.equal(resolvesTo(chain[0], btn), true, `${chain[0]} should still find Item B's button`);
  });

  test('landmarks walk outwards: nearest row, then the named section', () => {
    setupDOM(CART);
    const btn = document.querySelectorAll('tr.row button')[0];
    const marks = collectLandmarks(btn);
    const kinds = marks.map(m => m.kind);
    assert.ok(kinds.includes('row-text') && kinds.includes('test-attr'), kinds.join(','));
    assert.ok(marks.findIndex(m => m.kind === 'row-text') < marks.findIndex(m => m.kind === 'test-attr'));
  });

  test('a button whose caption is in a <span> matches by its whole text', () => {
    setupDOM(CART);
    const btn = document.querySelectorAll('li button')[0];
    const text = generateTextContentSelector(btn);
    assert.ok(text.some(s => s === "//button[normalize-space(.)='Add']"));
    const chain = generateSelectors(btn);
    assert.ok(resolvesOnlyTo(chain, btn), chain.join('\n'));
    assert.match(chain[0], /Item D/);
  });

  test('a single-page landmark alone (one row only) still gives an anchored selector', () => {
    setupDOM(`<html><body><form id="checkout"><div><input type="email" name="email"></div><div><input type="password" name="pw"></div></form></body></html>`);
    const input = document.querySelector('input[name=email]');
    const chain = generateSelectors(input);
    // Never more than it takes: the name alone finds it, and the form is said only with what is not enough alone.
    assert.equal(chain[0], '[name="email"]');
    assert.ok(chain.some(s => s.startsWith("//form[@id='checkout']")), chain.join('\n'));
    assert.ok(resolvesOnlyTo(chain, input));
  });
});

describe('labels and generated ids', () => {
  test('inputs are found through <label for>, a wrapping label and aria-labelledby', () => {
    setupDOM(`<html><body>
      <label for="f-9a8b7c6d">Email address</label><input id="f-9a8b7c6d" type="text">
      <label>Phone <input type="text" class="css-1x2y3z4"></label>
      <span id="lbl-x">Company</span><input aria-labelledby="lbl-x" type="text">
    </body></html>`);
    const email = document.querySelector('#f-9a8b7c6d');
    const phone = document.querySelector('.css-1x2y3z4');
    const company = document.querySelector('[aria-labelledby]');
    assert.deepEqual(generateLabelSelector(email), ["//input[@id=//label[normalize-space(.)='Email address']/@for]"]);
    assert.equal(resolvesTo(generateLabelSelector(email)[0], email), true);
    assert.equal(resolvesTo(generateLabelSelector(phone)[0], phone), true);
    assert.equal(resolvesTo(generateLabelSelector(company)[0], company), true);
    // A generated id is not trusted as the primary locator; the label is, and the
    // generated id ranks below every named selector.
    const chain = generateSelectors(email);
    assert.equal(selectorKind(chain[0]), 'label', chain.join('\n'));
    const gen = chain.findIndex(s => s.includes('f-9a8b7c6d'));
    const named = chain.filter(s => !s.includes('f-9a8b7c6d') && !['positional', 'absolute'].includes(selectorKind(s)));
    assert.ok(gen === -1 || gen >= named.length, chain.join('\n'));
  });

  test('looksGenerated recognises hashes, counters and css-module suffixes', () => {
    for (const v of ['a1b2c3d4e5', '12345', 'react-select-3-input', 'ember123', ':r1a:', 'mui-98', 'Button__root__x9Kd2', 'id-2024-11-09-0001']) assert.equal(looksGenerated(v), true, v);
    for (const v of ['cart', 'checkout-form', 'email', 'submit', 'nav-main']) assert.equal(looksGenerated(v), false, v);
  });
});

describe('ranking', () => {
  test('named selectors outrank structural ones regardless of generation order', () => {
    const ranked = rankSelectors(['//div/button[3]', '/html/body/div[2]/button[1]', "//section[@data-testid='cart']//button[normalize-space(.)='Remove']", 'button.btn.btn-sm', "//button[normalize-space(.)='Remove']", '#save']);
    // A stable id and a text selector anchored under a test-attribute region lead; the
    // text alone follows; class, positional and absolute paths trail in that order.
    assert.deepEqual(ranked.slice(0, 3), ['#save', "//section[@data-testid='cart']//button[normalize-space(.)='Remove']", "//button[normalize-space(.)='Remove']"]);
    assert.equal(ranked.at(-1), '/html/body/div[2]/button[1]');
    assert.equal(ranked.at(-2), '//div/button[3]');
    assert.equal(selectorKind("//section[@data-testid='cart']//button[normalize-space(.)='Remove']"), 'text');
    assert.equal(selectorKind("[data-testid='save']"), 'test-attr');
    assert.ok(scoreSelector("[data-testid='save']") > scoreSelector('#save'));
    assert.ok(scoreSelector('#save') > scoreSelector("//button[normalize-space(.)='Save']"));
    assert.ok(scoreSelector("//button[normalize-space(.)='Save']") > scoreSelector('button.btn'));
  });

  test('a label beats an anchored type-only predicate, which beats a generated id', () => {
    const label = "//input[@id=//label[normalize-space(.)='Email address']/@for]";
    const anchored = "//form[@id='checkout']//input[@type='email']";
    const generated = '#f-9a8b7c6d';
    assert.ok(scoreSelector(label) > scoreSelector(anchored), `${scoreSelector(label)} > ${scoreSelector(anchored)}`);
    assert.ok(scoreSelector(anchored) > scoreSelector(generated), `${scoreSelector(anchored)} > ${scoreSelector(generated)}`);
    assert.ok(scoreSelector(generated) > scoreSelector('/html/body[1]/main[1]/form[1]/input[1]'));
    // Two named landmarks plus own text outrank the same text alone.
    assert.ok(scoreSelector("//section[@data-testid='cart']//tr[.//*[normalize-space(.)='Item B']]//button[normalize-space(.)='Remove']") > scoreSelector("//button[normalize-space(.)='Remove']"));
  });

  test('heading landmarks come from direct children only', () => {
    setupDOM(`<html><body><main><section><h2>Your cart</h2><p>x</p></section><form id="f"><input type="email"></form></main></body></html>`);
    const input = document.querySelector('input');
    const marks = collectLandmarks(input);
    assert.ok(!marks.some(m => m.step.includes('Your cart')), marks.map(m => m.step).join('\n'));
  });

  test('generated values and positional indices lower the score', () => {
    assert.ok(scoreSelector("//div[@id='a1b2c3d4e5f6']/button") < scoreSelector("//div[@id='cart']/button"));
    assert.ok(scoreSelector("(//button[normalize-space(.)='Add'])[2]") < scoreSelector("//button[normalize-space(.)='Add']"));
  });

  test('the chain keeps at most two structural fallbacks and puts them last', () => {
    setupDOM(`<html><body><div><div><div><span>x</span><span>y</span><span>z</span></div></div></div></body></html>`);
    const z = document.querySelectorAll('span')[2];
    const chain = generateSelectors(z);
    assert.ok(chain.length >= 1);
    assert.ok(resolvesOnlyTo(chain, z), chain.join('\n'));
    const structural = chain.filter(s => ['positional', 'absolute'].includes(selectorKind(s)));
    assert.ok(structural.length <= 2);
    for (const s of structural) assert.ok(chain.indexOf(s) >= chain.length - structural.length);
  });

  test('a count of one is not identity: a candidate that matches a different single element is dropped', () => {
    setupDOM(`<html><body><button id="save">Save</button><button class="btn"><span>Save</span></button></body></html>`);
    const second = document.querySelectorAll('button')[1];
    assert.equal(countMatches('#save'), 1);
    assert.equal(resolvesTo('#save', second), false);
    const chain = generateSelectors(second);
    assert.ok(!chain.includes('#save'));
    assert.ok(resolvesOnlyTo(chain, second), chain.join('\n'));
  });
});

describe('consensus', () => {
  const el = (name) => ({ name });
  test('the element most selectors agree on wins over a drifted primary', () => {
    const right = el('right'), wrong = el('wrong');
    const r = chooseByConsensus([
      { all: [wrong], visible: [wrong] },          // primary drifted to another element
      { all: [right], visible: [right] },
      { all: [right], visible: [right] },
      { all: [right, wrong], visible: [right, wrong] },
    ]);
    assert.equal(r.element, right);
    assert.equal(r.selectorIndex, 1);
    assert.deepEqual(r.outcomes, ['mismatch', 'used', 'agree', 'agree']);
    assert.equal(r.dissent, 1);
  });
  test('a lone primary match wins when nothing else matches; hidden and missing are reported', () => {
    const a = el('a');
    const r = chooseByConsensus([{ all: [a], visible: [a] }, { all: [], visible: [] }, { all: [el('h')], visible: [] }, null]);
    assert.equal(r.element, a);
    assert.deepEqual(r.outcomes, ['used', 'not-found', 'hidden', 'invalid']);
    assert.equal(r.dissent, 0);
  });
  test('ties go to the earliest selector and nth points at the chosen match', () => {
    const a = el('a'), b = el('b');
    const r = chooseByConsensus([{ all: [b, a], visible: [a] }, { all: [b], visible: [b] }]);
    // weights: selector 0 → a: 2; selector 1 → b: 1 → a wins; nth is a's index in selector 0's full match list
    assert.equal(r.element, a);
    assert.equal(r.nth, 1);
    assert.equal(chooseByConsensus([{ all: [], visible: [] }]), null);
  });
});

describe('framework-generated ids (a hotel site\'s sign-in)', () => {
  const PAGE = `<html><body><div data-testid="account-SignIn">
    <div data-testid="email-text-field"><label for=":rd:-email">Email or Member Number</label><input id=":rd:-email" name="input-text-Email or Member Number" type="text"></div>
    <div data-testid="sign-in-pwrd"><span>Password</span><input id=":rd:-password" name=":rd:-password" type="password"></div>
    <button type="submit">Sign in</button>
  </div></body></html>`;

  test('React useId values are recognised as generated', () => {
    for (const v of [':rd:-password', ':r0:', ':r1a:', 'radix-:r3:', 'headlessui-listbox-button-:r2:']) assert.equal(looksGenerated(v), true, v);
    assert.equal(looksGenerated('input-text-Email or Member Number'), false);
  });

  test('a password field whose id and name are generated still gets durable locators', () => {
    setupDOM(PAGE);
    const pw = document.querySelector('[type=password]');
    const chain = generateSelectors(pw);
    assert.ok(resolvesOnlyTo(chain, pw), chain.join('\n'));
    assert.ok(chain.includes("//div[@data-testid='sign-in-pwrd']//input"), chain.join('\n'));
    assert.ok(chain.some(s => s.includes("@type='password'")), chain.join('\n'));
    // The generated value may back at most one locator, and never the first.
    assert.ok(chain.filter(s => s.includes(':rd:')).length <= 1, chain.join('\n'));
    assert.ok(!chain[0].includes(':rd:'));
    // Simulate the next page load: React hands out a different id.
    pw.id = ':r9:-password'; pw.name = ':r9:-password';
    const alive = chain.filter(s => resolvesTo(s, pw));
    assert.ok(alive.length >= 3, `survivors: ${alive.join(' | ')}`);
    assert.equal(resolvesTo(chain[0], pw), true, chain[0]);
  });

  test('the email field leads with its label, not the generated id', () => {
    setupDOM(PAGE);
    const email = document.querySelector('[type=text]');
    const chain = generateSelectors(email);
    assert.ok(resolvesOnlyTo(chain, email), chain.join('\n'));
    assert.ok(!chain[0].includes(':rd:'), chain[0]);
    assert.ok(chain.filter(s => s.includes(':rd:')).length <= 1, chain.join('\n'));
  });
});

describe('framework id heuristics', () => {
  test('known framework-generated ids and class hashes are recognised', () => {
    const generated = [':r0:', ':rd:-email', 'radix-:r3:', 'mat-input-0', 'cdk-overlay-7', 'mat-mdc-form-field-label-2', 'ng-tns-c123-4', 'svelte-1a2b3c', 'css-1x2y3z4', 'Button_root__x9Kd2', 'sc-bdfBwQ', 'ember123', 'downshift-0-input', 'headlessui-listbox-button-:r2:', 'mui-98', 'react-select-3-input'];
    for (const v of generated) assert.equal(looksGenerated(v), true, v);
    const stable = ['email', 'checkout-form', 'sign-in-pwrd', 'account-SignIn', 'nav-main', 'submit', 'input-text-Email or Member Number', 'header-logo', 'btn-primary', 'mui-component-select-age'];
    for (const v of stable) { assert.equal(looksGenerated(v), false, v); assert.equal(looksIndexed(v), false, v); }
  });

  test('counter-style ids are weak: scored down and limited to one slot, never first when something else names the element', () => {
    for (const v of ['input-42', 'field-3', 'form-0-email', 'input_7', 'q-field-5', 'step-2']) assert.equal(looksIndexed(v), true, v);
    assert.ok(scoreSelector("//input[@id='field-3']") < scoreSelector("//input[@name='email']"));
    assert.ok(scoreSelector("//button[normalize-space(.)='Cart (3)']") < scoreSelector("//button[normalize-space(.)='Cart']"));
    setupDOM(`<html><body><form data-testid="signup"><label for="field-3">Email</label><input id="field-3" name="email" type="email"></form></body></html>`);
    const input = document.querySelector('input');
    const chain = generateSelectors(input);
    assert.ok(resolvesOnlyTo(chain, input), chain.join('\n'));
    assert.ok(!chain[0].includes('field-3'), chain[0]);
    assert.ok(chain.filter(s => s.includes('field-3') && !s.includes('label')).length <= 1, chain.join('\n'));
  });
});

// SVG elements live in the SVG namespace: an unprefixed XPath name test does not match
// them in a browser, and `className` is an object, not a string.
import { xpathTag } from './strategies/xpathUtils.js';
import { generateCssClassSelector } from './strategies/cssClass.js';
import { generateAbsoluteXpath } from './strategies/absoluteXpath.js';

describe('SVG elements', () => {
  test('xpathTag writes foreign elements as *[local-name(.)=…] and HTML ones as the tag', () => {
    setupDOM('<body><div id="w"><svg><linearGradient id="lg"/></svg></div></body>');
    assert.equal(xpathTag(document.querySelector('svg')), "*[local-name(.)='svg']");
    assert.equal(xpathTag(document.querySelector('#lg')), "*[local-name(.)='linearGradient']");
    assert.equal(xpathTag(document.querySelector('#w')), 'div');
  });

  test('every XPath in the chain of an SVG node resolves to it and uses no bare SVG name test', () => {
    setupDOM('<body><main><div data-testid="sales"><svg aria-label="Sales chart"><g><rect class="bar q1"/><rect class="bar q2" data-testid="q2-bar"/></g></svg></div></main></body>');
    const rect = document.querySelectorAll('rect')[1];
    const chain = generateSelectors(rect);
    assert.ok(chain.length >= 3, JSON.stringify(chain));
    for (const s of chain) {
      assert.ok(resolvesTo(s, rect), s);
      assert.ok(!/\/(svg|g|rect)(\[|\/|$)/.test(s), `bare SVG name test in ${s}`);
    }
    assert.equal(generateAbsoluteXpath(rect), "/html/body[1]/main[1]/div[1]/*[local-name(.)='svg'][1]/*[local-name(.)='g'][1]/*[local-name(.)='rect'][2]");
    assert.equal(selectorKind(generateAbsoluteXpath(rect)), 'absolute');
    assert.equal(selectorKind("//*[local-name(.)='rect'][@data-testid='q2-bar']"), 'test-attr');
    assert.equal(selectorKind("//div/*[local-name(.)='svg'][1]"), 'positional');
  });

  test('the class strategy reads the class attribute (SVG className is an SVGAnimatedString)', () => {
    setupDOM('<body><svg class="icon cart-icon"><path/></svg><p class="lead">x</p></body>');
    assert.equal(generateCssClassSelector(document.querySelector('svg')), 'svg.icon.cart-icon');
    assert.equal(generateCssClassSelector(document.querySelector('p')), 'p.lead');
    assert.equal(generateCssClassSelector(document.querySelector('path')), null);
  });
});
