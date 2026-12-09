import { xpathLiteral, xpathTag } from './strategies/xpathUtils.js';
import { queryDeep, isChain } from './shadowQuery.js';

function isXPath(selector) {
  const s = selector.trim();
  return !isChain(s) && (s.startsWith('/') || s.startsWith('(/') || s.startsWith('./'));
}

// Matches are counted the way the replay resolves them: XPath in the light DOM only, CSS
// and ` >> ` chains through open shadow roots too (shadowQuery.js). A CSS selector that is
// unique in the light DOM but has a twin inside a web component is therefore not unique.
export function countMatches(selector) {
  try {
    if (isXPath(selector)) {
      const result = document.evaluate(selector, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
      return result.snapshotLength;
    }
    return queryDeep(selector).length;
  } catch {
    return 0;
  }
}

// True when `selector` matches exactly one node and that node is `element`.
export function resolvesTo(selector, element) {
  try {
    if (isXPath(selector)) {
      const r = document.evaluate(selector, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
      return r.snapshotLength === 1 && r.snapshotItem(0) === element;
    }
    const all = queryDeep(selector);
    return all.length === 1 && all[0] === element;
  } catch {
    return false;
  }
}

export function buildRelativeXPath(element, ancestor) {
  const parts = [];
  let current = element;
  while (current && current !== ancestor) {
    const tag = xpathTag(current);
    const parent = current.parentElement;
    if (!parent) break;
    const siblings = Array.from(parent.children).filter(c => c.tagName === current.tagName);
    const index = siblings.indexOf(current) + 1;
    parts.unshift(`${tag}[${index}]`);
    current = parent;
  }
  return parts.join('/');
}

const STABLE_ATTRS = ['data-testid', 'data-qa', 'data-test', 'data-cy', 'data-automation-id', 'id'];
const MAX_ANCESTOR_DEPTH = 6;
const TEXT_SNIPPET_MAX = 300;

function tryAttributeScope(ancestor) {
  const tag = xpathTag(ancestor);
  for (const attr of STABLE_ATTRS) {
    const val = attr === 'id' ? ancestor.id : ancestor.getAttribute(attr);
    if (!val) continue;
    const xpath = `//${tag}[@${attr}=${xpathLiteral(val)}]`;
    if (countMatches(xpath) === 1) return xpath;
  }
  return null;
}

function tryTextScope(ancestor) {
  const tag = xpathTag(ancestor);
  // Must match what normalize-space(.) produces on the comparison side (collapses
  // every internal whitespace run, including newlines/indentation, to a single
  // space) — real-world HTML has inter-tag whitespace from source formatting, and
  // .textContent (unlike rendered layout) preserves it verbatim. Without this,
  // the snippet below would contain raw "\n  " where the normalized comparison
  // target has a single " ", so contains() would never match.
  const text = ancestor.textContent?.replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const snippet = text.slice(0, TEXT_SNIPPET_MAX);
  const xpath = `//${tag}[contains(normalize-space(.), ${xpathLiteral(snippet)})]`;
  if (countMatches(xpath) === 1) return xpath;
  return null;
}

export function findDisambiguatingAncestor(element) {
  let current = element.parentElement;
  let depth = 0;
  while (current && current !== document.body && depth < MAX_ANCESTOR_DEPTH) {
    const attrScope = tryAttributeScope(current);
    if (attrScope) return { ancestor: current, scopeXPath: attrScope };
    const textScope = tryTextScope(current);
    if (textScope) return { ancestor: current, scopeXPath: textScope };
    current = current.parentElement;
    depth++;
  }
  return null;
}

export function buildScopedSelector(element) {
  const found = findDisambiguatingAncestor(element);
  if (!found) return null;
  const relativePath = buildRelativeXPath(element, found.ancestor);
  if (!relativePath) return null;
  return `${found.scopeXPath}/${relativePath}`;
}

export function buildPositionalFallback(selector, element) {
  if (!isXPath(selector)) return null;
  try {
    const result = document.evaluate(selector, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
    for (let i = 0; i < result.snapshotLength; i++) {
      if (result.snapshotItem(i) === element) {
        return `(${selector})[${i + 1}]`;
      }
    }
    return null;
  } catch {
    return null;
  }
}
