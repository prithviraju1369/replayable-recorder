import { JSDOM } from 'jsdom';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateSelectors } from './SelectorGenerator.js';
import { countMatches } from './uniquenessResolver.js';

// jsdom does not implement the CSS global at all (confirmed: dom.window.CSS is
// undefined), but generateIdSelector/generateCssClassSelector call CSS.escape(),
// which a real browser always provides. Minimal spec-compliant polyfill (CSSOM
// serialize-an-identifier algorithm) so those strategies behave the same in tests
// as they do in the actual extension.
function cssEscape(value) {
  const string = String(value);
  const length = string.length;
  const firstCodeUnit = string.charCodeAt(0);
  let result = '';
  for (let index = 0; index < length; index++) {
    const codeUnit = string.charCodeAt(index);
    if (codeUnit === 0x0000) {
      result += '�';
      continue;
    }
    if (
      (codeUnit >= 0x0001 && codeUnit <= 0x001f) || codeUnit === 0x007f ||
      (index === 0 && codeUnit >= 0x0030 && codeUnit <= 0x0039) ||
      (index === 1 && codeUnit >= 0x0030 && codeUnit <= 0x0039 && firstCodeUnit === 0x002d)
    ) {
      result += '\\' + codeUnit.toString(16) + ' ';
      continue;
    }
    if (index === 0 && length === 1 && codeUnit === 0x002d) {
      result += '\\' + string.charAt(index);
      continue;
    }
    if (
      codeUnit >= 0x0080 || codeUnit === 0x002d || codeUnit === 0x005f ||
      (codeUnit >= 0x0030 && codeUnit <= 0x0039) ||
      (codeUnit >= 0x0041 && codeUnit <= 0x005a) ||
      (codeUnit >= 0x0061 && codeUnit <= 0x007a)
    ) {
      result += string.charAt(index);
      continue;
    }
    result += '\\' + string.charAt(index);
  }
  return result;
}

function setupDOM(html) {
  const dom = new JSDOM(html, { url: 'https://example.com/' });
  global.window = dom.window;
  global.document = dom.window.document;
  global.XPathResult = dom.window.XPathResult;
  global.CSS = { escape: cssEscape };
  return dom;
}

test('generateSelectors: reproduces-and-fixes the motivating bug — a long title (>50 chars) on a repeated card structure now resolves uniquely', () => {
  setupDOM(`
    <html><body>
      <div class="s-result-item"><h2><span>Harry Potter and the Order of the Phoenix 5 (Revised Ed.)</span></h2></div>
      <div class="s-result-item"><h2><span>Harry Potter e a Crianca Amaldicoada: Partes um e dois: roteiro definitivo e final</span></h2></div>
    </body></html>
  `);
  const cards = document.querySelectorAll('.s-result-item');
  const secondCardTitle = cards[1].querySelector('span');

  const selectors = generateSelectors(secondCardTitle);
  assert.ok(selectors.length > 0, 'at least one selector produced');
  for (const selector of selectors) {
    assert.equal(countMatches(selector), 1, `selector "${selector}" must resolve to exactly one element`);
  }
});

test('generateSelectors: a generic leaf element (no distinguishing text of its own) inside realistically-indented HTML still resolves uniquely via its card ancestor\'s title', () => {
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
  const selectors = generateSelectors(targetButton);
  assert.ok(selectors.length > 0, 'at least one selector produced');
  for (const selector of selectors) {
    assert.equal(countMatches(selector), 1, `selector "${selector}" must resolve to exactly one element`);
  }
});

test('generateSelectors: Review Focus — truncated aggregate text that collides across siblings degrades safely (never produces a false-positive "unique" selector)', () => {
  const longCommonPrefix = 'A'.repeat(310);
  setupDOM(`
    <html><body>
      <div class="card">${longCommonPrefix}-FIRST<h2><span>Target</span></h2></div>
      <div class="card">${longCommonPrefix}-SECOND<h2><span>Target</span></h2></div>
    </body></html>
  `);
  const cards = document.querySelectorAll('.card');
  const leaf = cards[0].querySelector('span');
  const selectors = generateSelectors(leaf);
  for (const selector of selectors) {
    assert.equal(countMatches(selector), 1, `selector "${selector}" must actually be unique, never a false positive from truncation`);
  }
});

test('generateSelectors: Review Focus — a flat DOM with no card-level wrapper never scopes by document.body, falls through to positional fallback instead', () => {
  setupDOM(`
    <html><body>
      <span>x</span>
      <span>x</span>
    </body></html>
  `);
  const spans = document.querySelectorAll('span');
  const selectors = generateSelectors(spans[0]);
  for (const selector of selectors) {
    assert.ok(!selector.includes('//body['), 'must never scope by document.body');
  }
});

test('generateSelectors: Review Focus — a strategy producing multiple candidates for an ambiguous element yields only one deduplicated scoped replacement', () => {
  setupDOM(`
    <html><body>
      <div data-testid="card-1"><span id="dup">one</span></div>
      <div data-testid="card-2"><span id="dup">two</span></div>
    </body></html>
  `);
  const card1 = document.querySelector('[data-testid="card-1"]');
  const leaf = card1.querySelector('#dup');
  const selectors = generateSelectors(leaf);
  // The ancestor-scoped rewrite of the ambiguous #dup appears once, even though
  // generateIdSelector produced two ambiguous candidates (CSS #dup and XPath //span[@id=...]).
  // Anchored selectors that also name card-1 are distinct selectors, not duplicates.
  const scopedCount = selectors.filter(s => s === "//div[@data-testid='card-1']/span[1]").length;
  assert.equal(scopedCount, 1, 'only one deduplicated scoped replacement');
  assert.equal(new Set(selectors).size, selectors.length, 'no duplicate selectors in the chain');
});

test('generateSelectors: Review Focus — deep nesting between the disambiguating ancestor and the leaf does not crash and still produces a verified-unique selector', () => {
  const depth = 15;
  const open = '<div>'.repeat(depth);
  const close = '</div>'.repeat(depth);
  setupDOM(`
    <html><body>
      <div data-testid="card-1">${open}<span>same</span>${close}</div>
      <div data-testid="card-2">${open}<span>same</span>${close}</div>
    </body></html>
  `);
  const card2 = document.querySelector('[data-testid="card-2"]');
  const leaf = card2.querySelector('span');
  const selectors = generateSelectors(leaf);
  assert.ok(selectors.length > 0, 'still produces at least one working selector despite deep nesting');
  for (const selector of selectors) {
    assert.equal(countMatches(selector), 1);
  }
});

test('generateSelectors: an already-unique candidate is kept unchanged (no behavior change for the common case)', () => {
  setupDOM('<html><body><button id="submit-btn">Submit</button></body></html>');
  const btn = document.getElementById('submit-btn');
  const selectors = generateSelectors(btn);
  assert.ok(selectors.includes('#submit-btn'));
});
