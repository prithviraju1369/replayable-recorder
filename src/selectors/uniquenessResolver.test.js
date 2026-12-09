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
