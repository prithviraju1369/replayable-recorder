import { searchSelectors } from './search.js';
import { generateTestAttributeSelector } from './strategies/testAttributes.js';
import { generateAnchoredXpath } from './strategies/anchoredXpath.js';
import { generateShadowChain } from './strategies/shadowChain.js';
import { generateLabelSelector } from './strategies/labelSelector.js';
import { generateCombinedXpath } from './strategies/combinedXpath.js';
import { generateSemanticSelector } from './strategies/semanticAttributes.js';
import { generateIdSelector } from './strategies/idSelector.js';
import { generateTextContentSelector } from './strategies/textContent.js';
import { generateRelativeXpath } from './strategies/relativeXpath.js';
import { generateCssClassSelector } from './strategies/cssClass.js';
import { generateFinderSelector } from './strategies/finderSelector.js';
import { generateAbsoluteXpath } from './strategies/absoluteXpath.js';
import { countMatches, resolvesTo, buildScopedSelector, buildPositionalFallback } from './uniquenessResolver.js';
import { rankSelectors, selectorKind } from './scoring.js';
import { looksGenerated, looksIndexed } from './landmarks.js';

// Every strategy runs; the chain is then ordered by robustness (scoring.js), not by the
// order below. Structural selectors (relative / absolute XPath, finder) are kept as the
// last resort only: unique today, they silently pick a different element tomorrow.
const STRATEGIES = [generateTestAttributeSelector, generateShadowChain, generateAnchoredXpath, generateLabelSelector, generateCombinedXpath, generateSemanticSelector, generateIdSelector, generateTextContentSelector, generateCssClassSelector, generateRelativeXpath, generateFinderSelector, generateAbsoluteXpath];
const STRUCTURAL_KINDS = new Set(['positional', 'absolute']);
// How many of the slots may go to selectors that name nothing (structural fallbacks), and
// how many are held back for one so a chain is never only named selectors that all share
// one assumption about the page.
const MAX_STRUCTURAL = 2;
const RESERVED_STRUCTURAL = 1;
// How many selectors may lean on the same attribute value. When that value turns out to be
// generated after all (a framework id the heuristics did not recognise), the rest of the
// chain still stands on something else.
const MAX_PER_VALUE = 2;

// Attribute values the element's OWN step depends on: @attr='v', [attr="v"], #id. Landmark
// values earlier in an XPath or chain are shared containers and do not count.
function valueTokens(selector) {
  const out = new Set();
  let s = String(selector);
  if (s.includes(' >> ')) s = s.split(' >> ').at(-1);
  else if (/^\(?\//.test(s)) s = s.slice(s.lastIndexOf('//'));
  for (const m of s.matchAll(/[@\[][a-zA-Z0-9_-]+=(?:'([^']*)'|"([^"]*)")/g)) out.add((m[1] ?? m[2]).toLowerCase());
  const id = s.match(/^#((?:\\.|[^\s.>+~\[\]:])+)/);
  if (id) out.add(id[1].replace(/\\(.)/g, '$1').toLowerCase());
  return [...out];
}

// Keeps the order; drops a selector once MAX_PER_VALUE earlier ones already depend on one of
// its attribute values. Values that look generated get a single slot.
function diversify(selectors) {
  const used = new Map();
  const out = [];
  for (const s of selectors) {
    const tokens = valueTokens(s);
    const over = tokens.some(t => (used.get(t) || 0) >= (looksGenerated(t) || looksIndexed(t) ? 1 : MAX_PER_VALUE));
    if (over) continue;
    for (const t of tokens) used.set(t, (used.get(t) || 0) + 1);
    out.push(s);
  }
  return out;
}

// The search (search.js) first. What it cannot say (a thing nothing names, on a page where
// nothing else is named either) is filled up with the path a recipe finds; the path from the top
// of the page is always the last. Inside a web component only the recipes know the way.
const FEW = 4;
const isPlace = (s) => /^\(/.test(s);
export function generateSelectors(element, maxCount = 7) {
  const inside = typeof element.getRootNode === 'function' && element.getRootNode() !== element.ownerDocument;
  const found = inside ? [] : searchSelectors(element, maxCount - 1);
  if (!found.length) return recipeSelectors(element, maxCount);
  const out = found.filter(s => !isPlace(s)), places = found.filter(isPlace);
  if (found.length < FEW) for (const s of [generateFinderSelector(element), buildScopedSelector(element)]) {
    if (s && out.length + places.length < FEW + 1 && !out.includes(s) && resolvesTo(s, element)) out.push(s);
  }
  const path = generateAbsoluteXpath(element), last = path && resolvesTo(path, element) ? [path] : [];
  return [...out, ...places].slice(0, maxCount - last.length).concat(last);
}

export function recipeSelectors(element, maxCount = 7) {
  const unique = [];      // resolve to exactly this element
  const scoped = [];      // ancestor-scoped rewrite of an ambiguous candidate
  const positional = [];  // (xpath)[n] rewrite of an ambiguous candidate
  const seen = new Set();
  let scopedSelector; // undefined = not yet attempted; null = attempted, none found

  for (const strategy of STRATEGIES) {
    try {
      const result = strategy(element);
      const candidates = Array.isArray(result) ? result : result ? [result] : [];
      for (const candidate of candidates) {
        if (!candidate || seen.has(candidate)) continue;
        seen.add(candidate);

        const count = countMatches(candidate);
        if (count === 0) continue;
        // Unique AND the one match is this element (a count of one is not identity).
        if (count === 1) { if (resolvesTo(candidate, element)) unique.push(candidate); continue; }

        // Ambiguous: scope it under the nearest ancestor that identifies this subtree,
        // or fall back to the element's index among the candidate's matches.
        if (scopedSelector === undefined) {
          const built = buildScopedSelector(element);
          scopedSelector = (built && countMatches(built) === 1 && resolvesTo(built, element)) ? built : null;
        }
        if (scopedSelector) {
          if (!seen.has(scopedSelector)) { seen.add(scopedSelector); scoped.push(scopedSelector); }
        } else {
          const pos = buildPositionalFallback(candidate, element);
          if (pos && !seen.has(pos)) { seen.add(pos); positional.push(pos); }
        }
      }
    } catch {}
  }

  const ranked = rankSelectors(unique);
  const named = diversify(ranked.filter(s => !STRUCTURAL_KINDS.has(selectorKind(s))));
  const structural = ranked.filter(s => STRUCTURAL_KINDS.has(selectorKind(s)));
  const fallbacks = [...structural, ...rankSelectors(positional)];
  // Named selectors first (as many as fit, one slot held back for a structural fallback
  // when there is one), then scoped rewrites, then at most a couple of structural
  // fallbacks so a page with no stable hooks still has something to go on.
  const out = [];
  const namedLimit = fallbacks.length ? maxCount - RESERVED_STRUCTURAL : maxCount;
  for (const s of [...named, ...rankSelectors(scoped)]) { if (out.length >= namedLimit) break; out.push(s); }
  let structuralUsed = 0;
  for (const s of fallbacks) {
    if (out.length >= maxCount || structuralUsed >= MAX_STRUCTURAL) break;
    out.push(s); structuralUsed++;
  }
  return out;
}

export function detectLocatorType(selector) {
  if (!selector) return 'css';
  if (selector.includes(' >> ')) return 'css'; // Playwright chain (shadow DOM); CSS parts
  if (selector.startsWith('text=')) return 'css';
  if (selector.startsWith('//') || selector.startsWith('(//') || selector.startsWith('/html')) return 'xpath';
  if (selector.startsWith('#')) return 'id';
  if (selector.startsWith('.')) return 'class';
  return 'css';
}
