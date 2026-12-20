// Selector evaluation that sees through open shadow roots, the way Playwright does:
// - a CSS selector matches elements in the document AND inside every open shadow root;
// - `a >> b` chains parts, each evaluated inside the elements the previous part matched
//   (including their shadow roots), which is how an element inside a web component is
//   addressed: `my-cart >> [data-testid='remove']`;
// - `text="Remove"` matches the tightest element whose normalised text is exactly that;
// - XPath (`xpath=…`, or a part starting with `/`) stays light-DOM only, as in Playwright.
// Used by the generator for uniqueness checks and by the in-browser replay; the runner has
// the same engine inside engine/locatorConsensus.js (it must be self-contained there).
export const CHAIN_SEP = ' >> ';

export function isChain(selector) { return String(selector).includes(CHAIN_SEP); }
export function isXPathPart(part) { const t = String(part).trim(); return t.startsWith('xpath=') || t.startsWith('/') || t.startsWith('(/') || t.startsWith('./'); }
export function isTextPart(part) { return /^text=/.test(String(part).trim()); }
export function textPart(text) { return `text=${JSON.stringify(text)}`; }
function parseTextPart(part) {
  const raw = String(part).trim().slice(5);
  try { return JSON.parse(raw); } catch { return raw.replace(/^["']|["']$/g, ''); }
}

import { currentPass } from './selectorPass.js';

export function normText(el) { return (el?.textContent || '').replace(/\s+/g, ' ').trim(); }
// The slice of an element's visible text a check stores to confirm on replay that a
// selector landed on the element that was measured, not a lookalike. Same function on
// both ends so the comparison is exact; the runner carries its own copy.
export const TEXT_SAMPLE_LENGTH = 80;
// The cut can end on a space: taken off, so that a sample of a sample is the same sample.
// (It was not, and a check whose text had a space at the 80th place failed with "found
// something other than what was recorded" on the very element that was recorded.)
export function textSample(text) { return String(text || '').replace(/\s+/g, ' ').trim().slice(0, TEXT_SAMPLE_LENGTH).trimEnd(); }
const INTERACTIVE_TAGS = /^(BUTTON|A|LABEL|SUMMARY|OPTION|LI|TD|TH|SELECT)$/;
const INTERACTIVE_ROLES = /^(button|link|tab|menuitem|option|checkbox|radio|switch|treeitem|row|gridcell|cell)$/;
export function isInteractive(el) { return INTERACTIVE_TAGS.test(el.tagName) || INTERACTIVE_ROLES.test(el.getAttribute('role') || ''); }

// Every element under `root` (Document, ShadowRoot or Element), in document order, with
// each open shadow tree placed right after its host.
export function allElementsDeep(root) {
  // Within one pass over a page (selectorPass.js) the list is made once: every CSS question
  // walks it, and a pass asks thousands. The list is never changed by those who get it.
  const pass = currentPass();
  if (!pass) return walkDeep(root);
  let known = pass.elements.get(root);
  if (!known) { known = walkDeep(root); pass.elements.set(root, known); }
  return known;
}
function walkDeep(root) {
  const out = [];
  const walk = (node) => {
    for (const el of node.children) {
      out.push(el);
      if (el.shadowRoot) walk(el.shadowRoot);
      walk(el);
    }
  };
  if (root && root.shadowRoot) walk(root.shadowRoot);
  if (root) walk(root);
  return out;
}

// Elements matching one part under one context. Throws on a malformed selector.
export function queryPart(part, ctx) {
  const p = String(part).trim();
  if (isXPathPart(p)) {
    const expr = p.startsWith('xpath=') ? p.slice(6) : p;
    // XPath cannot be evaluated inside a shadow root; a host stands in for its tree only
    // for its light-DOM descendants.
    const ctxNode = ctx && ctx.nodeType === 11 && ctx.host ? ctx.host : ctx;
    const r = document.evaluate(expr, ctxNode, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
    const out = [];
    for (let i = 0; i < r.snapshotLength; i++) out.push(r.snapshotItem(i));
    return out;
  }
  if (isTextPart(p)) {
    const wanted = parseTextPart(p).replace(/\s+/g, ' ').trim();
    const hits = allElementsDeep(ctx).filter(el => normText(el) === wanted);
    // The tightest element with exactly this text, lifted to an interactive parent that has
    // the same text: <button><span>Remove</span></button> resolves to the button (the thing
    // one clicks), a bare wrapper <div> around it is not climbed into. Playwright's own text
    // engine returns the text node's element; the two agree on count, which is what the
    // replay's .nth() relies on.
    const tight = hits.filter(el => !hits.some(other => other !== el && el.contains(other)));
    const lifted = tight.map(el => { let cur = el; while (cur.parentElement && hits.includes(cur.parentElement) && isInteractive(cur.parentElement)) cur = cur.parentElement; return cur; });
    return lifted.filter((el, i) => lifted.indexOf(el) === i);
  }
  const css = p.startsWith('css=') ? p.slice(4) : p;
  // Validate once so an invalid selector throws instead of silently matching nothing.
  document.createDocumentFragment().querySelector(css);
  return allElementsDeep(ctx).filter(el => el.matches(css));
}

// All elements a selector (single or chained) resolves to, in document order.
export function queryDeep(selector, root = document) {
  const parts = isChain(selector) ? String(selector).split(CHAIN_SEP) : [String(selector)];
  let contexts = [root];
  for (const part of parts) {
    const next = [];
    for (const ctx of contexts) for (const el of queryPart(part, ctx)) if (!next.includes(el)) next.push(el);
    contexts = next;
    if (contexts.length === 0) break;
  }
  return contexts;
}

// The open shadow roots between the document and `element`, outermost first.
export function shadowPathOf(element) {
  const roots = [];
  let node = element;
  let root = node.getRootNode();
  while (root && root.nodeType === 11 && root.host) { roots.unshift(root); node = root.host; root = node.getRootNode(); }
  return roots;
}
export function isInShadowDom(element) { return shadowPathOf(element).length > 0; }
