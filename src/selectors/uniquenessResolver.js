import { xpathLiteral, xpathTag } from './strategies/xpathUtils.js';
import { queryDeep, isChain } from './shadowQuery.js';
import { looksGenerated } from './landmarks.js';
import { currentPass } from './selectorPass.js';

function isXPath(selector) {
  const s = selector.trim();
  return !isChain(s) && (s.startsWith('/') || s.startsWith('(/') || s.startsWith('./'));
}

// "A div that holds something reading X" (`//div[.//*[normalize-space(.)='X'] or
// normalize-space(.)='X']…`, the row a control sits in) makes the browser read the text of
// everything inside every div of the page: on a large page one such question took 35 ms, and
// listing a page asks hundreds of them (26 s for a hotel site's home page). The same elements,
// asked the other way round: everything that reads X, then the divs around it (or itself).
// Only the question is put differently; the selector that is stored stays as it was written.
const XPATH_STRING = `(?:'[^']*'|"[^"]*"|concat\\((?:'[^']*'|"[^"]*"|, )*\\))`;
const HOLDS_TEXT = new RegExp(`^//([A-Za-z][\\w-]*)\\[\\.//\\*\\[normalize-space\\(\\.\\)=(${XPATH_STRING})\\] or normalize-space\\(\\.\\)=\\2\\]`);
export function sameQuestionCheaper(xpath) {
  const m = HOLDS_TEXT.exec(xpath);
  if (!m) return xpath;
  const rest = xpath.slice(m[0].length);
  // a further condition on the div itself (`[2]`: the second such div of its parent) counts differently from that side
  if (rest && !rest.startsWith('/')) return xpath;
  return `//*[normalize-space(.)=${m[2]}]/ancestor-or-self::${m[1]}${rest}`;
}

// What an XPath finds in the page. Within one pass over a page (selectorPass.js) the answer
// to an expression already asked is kept.
function snapshotOf(xpath) {
  const pass = currentPass();
  const known = pass && pass.xpath.get(xpath);
  if (known) return known;
  const found = document.evaluate(sameQuestionCheaper(xpath), document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
  if (pass) pass.xpath.set(xpath, found);
  return found;
}

// Matches are counted the way the replay resolves them: XPath in the light DOM only, CSS
// and ` >> ` chains through open shadow roots too (shadowQuery.js). A CSS selector that is
// unique in the light DOM but has a twin inside a web component is therefore not unique.
export function countMatches(selector) {
  try {
    if (isXPath(selector)) return snapshotOf(selector).snapshotLength;
    return queryDeep(selector).length;
  } catch {
    return 0;
  }
}

// The elements an XPath finds, in the page's order.
export function matchesOf(xpath) {
  try { const r = snapshotOf(xpath), out = []; for (let i = 0; i < r.snapshotLength; i++) out.push(r.snapshotItem(i)); return out; } catch { return []; }
}

// True when `selector` matches exactly one node and that node is `element`.
export function resolvesTo(selector, element) {
  try {
    if (isXPath(selector)) {
      const r = snapshotOf(selector);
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
    if (!val || looksGenerated(val)) continue;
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
