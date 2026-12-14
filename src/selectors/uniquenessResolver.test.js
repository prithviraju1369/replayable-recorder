import { JSDOM } from 'jsdom';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { countMatches, buildRelativeXPath, findDisambiguatingAncestor, buildScopedSelector, buildPositionalFallback } from './uniquenessResolver.js';

function setupDOM(html) {
  const dom = new JSDOM(html);
  global.window = dom.window;
  global.document = dom.window.document;
  global.XPathResult = dom.window.XPathResult;
}

beforeEach(() => {
  const dom = new JSDOM(`
    <html><body>
      <div class="card"><h2><span>Alpha</span></h2></div>
      <div class="card"><h2><span>Beta</span></h2></div>
    </body></html>
  `);
  global.window = dom.window;
  global.document = dom.window.document;
  global.XPathResult = dom.window.XPathResult;
});

test('countMatches: counts CSS selector matches', () => {
  assert.equal(countMatches('.card'), 2);
});

test('countMatches: counts XPath selector matches', () => {
  assert.equal(countMatches('//h2/span[1]'), 2);
});

test('countMatches: returns 1 for a selector that matches exactly one element', () => {
  assert.equal(countMatches('//span[text()="Alpha"]'), 1);
});

test('countMatches: returns 0 for a malformed CSS selector instead of throwing', () => {
  assert.equal(countMatches(':::not-valid:::'), 0);
});

test('countMatches: returns 0 for a malformed XPath selector instead of throwing', () => {
  assert.equal(countMatches('//['), 0);
});

test('buildRelativeXPath: direct child — single step', () => {
  const dom = new JSDOM('<html><body><div id="ancestor"><span>leaf</span></div></body></html>');
  global.window = dom.window;
  global.document = dom.window.document;
  const ancestor = document.getElementById('ancestor');
  const leaf = ancestor.querySelector('span');
  assert.equal(buildRelativeXPath(leaf, ancestor), 'span[1]');
});

test('buildRelativeXPath: multi-level nesting produces one step per level', () => {
  const dom = new JSDOM('<html><body><div id="ancestor"><div><h2><span>leaf</span></h2></div></div></body></html>');
  global.window = dom.window;
  global.document = dom.window.document;
  const ancestor = document.getElementById('ancestor');
  const leaf = ancestor.querySelector('span');
  assert.equal(buildRelativeXPath(leaf, ancestor), 'div[1]/h2[1]/span[1]');
});

test('buildRelativeXPath: sibling index reflects actual position among same-tag siblings', () => {
  const dom = new JSDOM('<html><body><div id="ancestor"><span>one</span><span>two</span><span id="target">three</span></div></body></html>');
  global.window = dom.window;
  global.document = dom.window.document;
  const ancestor = document.getElementById('ancestor');
  const leaf = document.getElementById('target');
  assert.equal(buildRelativeXPath(leaf, ancestor), 'span[3]');
});

test('findDisambiguatingAncestor: Tier 1 — finds the ancestor via a unique data-testid', () => {
  setupDOM(`
    <html><body>
      <div data-testid="card-1"><h2><span>Same Title</span></h2></div>
      <div data-testid="card-2"><h2><span>Same Title</span></h2></div>
    </body></html>
  `);
  const card2 = document.querySelector('[data-testid="card-2"]');
  const leaf = card2.querySelector('span');
  const found = findDisambiguatingAncestor(leaf);
  assert.ok(found);
  assert.equal(found.ancestor, card2);
  assert.equal(found.scopeXPath, "//div[@data-testid='card-2']");
});

test('findDisambiguatingAncestor: Tier 2 — finds the ancestor via unique aggregate text when the leaf itself has no distinguishing text', () => {
  setupDOM(`
    <html><body>
      <div class="card"><h2><span>Harry Potter and the Order of the Phoenix 5 (Revised Ed.)</span></h2><button>Add to Cart</button></div>
      <div class="card"><h2><span>Harry Potter e a Crianca Amaldicoada</span></h2><button>Add to Cart</button></div>
    </body></html>
  `);
  const cards = document.querySelectorAll('.card');
  const targetButton = cards[0].querySelector('button');
  const found = findDisambiguatingAncestor(targetButton);
  assert.ok(found);
  assert.equal(found.ancestor, cards[0]);
});

test('findDisambiguatingAncestor: Tier 2 — still works when the ancestor\'s HTML is realistically indented (internal whitespace/newlines between sibling tags, not the single-line fixtures above)', () => {
  setupDOM(`
    <html><body>
      <div class="card">
        <h2><span>Harry Potter and the Order of the Phoenix 5 (Revised Ed.)</span></h2>
        <button>Add to Cart</button>
      </div>
      <div class="card">
        <h2><span>Harry Potter e a Crianca Amaldicoada</span></h2>
        <button>Add to Cart</button>
      </div>
    </body></html>
  `);
  const cards = document.querySelectorAll('.card');
  const targetButton = cards[0].querySelector('button');
  const found = findDisambiguatingAncestor(targetButton);
  assert.ok(found, 'Tier 2 must still disambiguate via the card\'s unique title text even when real-world indentation separates the sibling tags');
  assert.equal(found.ancestor, cards[0]);
});

test('findDisambiguatingAncestor: returns null when no disambiguating ancestor exists within 6 levels', () => {
  setupDOM(`
    <html><body>
      <div><span>x</span></div>
      <div><span>x</span></div>
    </body></html>
  `);
  const spans = document.querySelectorAll('span');
  assert.equal(findDisambiguatingAncestor(spans[0]), null);
});

test('findDisambiguatingAncestor: skips a nearer ancestor that fails both tiers and continues walking up', () => {
  setupDOM(`
    <html><body>
      <div data-testid="outer-unique">
        <div class="inner"><span>target</span></div>
      </div>
      <div class="inner"><span>target</span></div>
    </body></html>
  `);
  const outer = document.querySelector('[data-testid="outer-unique"]');
  const leaf = outer.querySelector('span');
  const found = findDisambiguatingAncestor(leaf);
  // .inner has no stable attribute, and its text "target" is NOT unique (both
  // .inner elements contain it) — both tiers must fail there, so the walk
  // continues up to the outer div, which IS unique via data-testid.
  assert.equal(found.ancestor, outer);
});

test('findDisambiguatingAncestor: when both a near and a far ancestor would work, prefers the nearest one', () => {
  setupDOM(`
    <html><body>
      <div data-testid="outer-unique">
        <div data-testid="inner-unique"><span>target</span></div>
      </div>
    </body></html>
  `);
  const inner = document.querySelector('[data-testid="inner-unique"]');
  const leaf = inner.querySelector('span');
  const found = findDisambiguatingAncestor(leaf);
  assert.equal(found.ancestor, inner);
});

test('buildScopedSelector: combines the found ancestor scope with the relative path to the element', () => {
  setupDOM(`
    <html><body>
      <div data-testid="card-1"><h2><span>Same Title</span></h2></div>
      <div data-testid="card-2"><h2><span>Same Title</span></h2></div>
    </body></html>
  `);
  const card2 = document.querySelector('[data-testid="card-2"]');
  const leaf = card2.querySelector('span');
  const scoped = buildScopedSelector(leaf);
  assert.equal(scoped, "//div[@data-testid='card-2']/h2[1]/span[1]");
  assert.equal(countMatches(scoped), 1);
});

test('buildScopedSelector: returns null when no disambiguating ancestor exists', () => {
  setupDOM(`
    <html><body>
      <div><span>x</span></div>
      <div><span>x</span></div>
    </body></html>
  `);
  const spans = document.querySelectorAll('span');
  assert.equal(buildScopedSelector(spans[0]), null);
});

test('buildPositionalFallback: wraps an XPath candidate with the element\'s 1-based index among its own matches', () => {
  setupDOM(`
    <html><body>
      <div><span>x</span></div>
      <div><span>x</span></div>
      <div><span>x</span></div>
    </body></html>
  `);
  const spans = document.querySelectorAll('span');
  const fallback = buildPositionalFallback('//span', spans[1]);
  assert.equal(fallback, '(//span)[2]');
});

test('buildPositionalFallback: returns null for a CSS-style candidate (positional fallback is XPath-only)', () => {
  setupDOM('<html><body><span>x</span></body></html>');
  const span = document.querySelector('span');
  assert.equal(buildPositionalFallback('span', span), null);
});

// ── the cheaper way of asking "a div that holds something reading X" ──
import { sameQuestionCheaper, resolvesTo } from './uniquenessResolver.js';
import { withSelectorPass } from './selectorPass.js';

const found = (xpath) => { const r = document.evaluate(xpath, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null); const out = []; for (let i = 0; i < r.snapshotLength; i++) out.push(r.snapshotItem(i)); return out; };

test('sameQuestionCheaper: finds exactly the same elements, in the same order', () => {
  setupDOM(`<html><body>
    <div id="a"><div id="row1"><span>Anna</span><a title="Edit">Edit</a><button>Remove</button></div>
      <div id="row2"><span>Ben</span><a title="Edit">Edit</a><button>Remove</button></div></div>
    <div id="self">Anna</div>
    <section><div id="deep"><p><b>Anna</b></p><div id="inner"><a title="Edit">Edit</a></div></div></section>
    <div id="quote"><i>it's "so"</i><a title="Edit">Edit</a></div>
    <nav><div><span>Ben</span><button>Remove</button></div></nav>
  </body></html>`);
  const asked = [
    `//div[.//*[normalize-space(.)='Anna'] or normalize-space(.)='Anna']//a[@title='Edit']`,
    `//div[.//*[normalize-space(.)='Anna'] or normalize-space(.)='Anna']`,
    `//div[.//*[normalize-space(.)='Ben'] or normalize-space(.)='Ben']//button`,
    `//div[.//*[normalize-space(.)='Ben'] or normalize-space(.)='Ben']//button[normalize-space(.)='Remove']`,
    `//div[.//*[normalize-space(.)='Nobody'] or normalize-space(.)='Nobody']//a`,
    `//div[.//*[normalize-space(.)=concat('it', "'", 's "so"')] or normalize-space(.)=concat('it', "'", 's "so"')]//a`,
    `//section[.//*[normalize-space(.)='Anna'] or normalize-space(.)='Anna']//a`,
  ];
  for (const xpath of asked) {
    const cheaper = sameQuestionCheaper(xpath);
    assert.notEqual(cheaper, xpath, `rewritten: ${xpath}`);
    assert.deepEqual(found(cheaper).map(e => e.id || e.outerHTML), found(xpath).map(e => e.id || e.outerHTML), xpath);
  }
  assert.ok(found(asked[0]).length >= 3);
});

test('sameQuestionCheaper: leaves everything else as it is', () => {
  for (const xpath of [
    `//button[normalize-space(.)='Remove']`,
    `//nav//div[.//*[normalize-space(.)='Ben'] or normalize-space(.)='Ben']//button`,                 // not at the start: the div must be inside the nav
    `//div[.//*[normalize-space(.)='Ben'] or normalize-space(.)='Ben'][2]//button`,                  // the second such div of its parent
    `(//div[.//*[normalize-space(.)='Ben'] or normalize-space(.)='Ben']//button)[1]`,
    `//div[.//*[normalize-space(.)='Ben'] or normalize-space(.)='Anna']//button`,                    // two different texts
    `//div[.//span[normalize-space(.)='Ben'] or normalize-space(.)='Ben']//button`,
  ]) assert.equal(sameQuestionCheaper(xpath), xpath);
});

test('a pass keeps answers only while it lasts', () => {
  setupDOM('<html><body><div><span>Anna</span><button>Remove</button></div></body></html>');
  const xpath = `//div[.//*[normalize-space(.)='Anna'] or normalize-space(.)='Anna']//button`;
  const button = document.querySelector('button');
  withSelectorPass(() => {
    assert.equal(countMatches(xpath), 1); assert.equal(resolvesTo(xpath, button), true);
    assert.equal(countMatches('button'), 1);
    document.body.insertAdjacentHTML('beforeend', '<div><span>Anna</span><button>Remove</button></div>');
    assert.equal(countMatches(xpath), 1, 'the same question in the same pass is not asked again');
    assert.equal(countMatches('button'), 1);
  });
  assert.equal(countMatches(xpath), 2, 'outside a pass the page is always asked');
  assert.equal(countMatches('button'), 2);
  assert.equal(resolvesTo(xpath, button), false);
});
