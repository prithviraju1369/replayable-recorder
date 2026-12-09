// Elements inside open shadow roots are addressed as a chain: a selector for each shadow
// host on the way in, then one for the element inside the innermost root, joined by
// ` >> ` (Playwright's chaining syntax; CSS parts pierce shadow roots there too).
//   my-cart >> [data-testid='remove']
//   my-app >> my-cart >> text="Remove"
// Every part is verified unique within its own context with the same engine the replay
// uses (shadowQuery.js), so the chain resolves to exactly this element.
import { shadowPathOf, queryPart, textPart, normText } from '../shadowQuery.js';
import { looksGenerated, TEST_ATTRS } from '../landmarks.js';

const TEXTUAL = new Set(['BUTTON', 'A', 'LABEL', 'SPAN', 'LI', 'TD', 'TH', 'OPTION', 'SUMMARY', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'P', 'DIV']);
const MAX_PER_LEVEL = 2;
const MAX_INNER = 3;
const MAX_CHAINS = 6;

const cssEscape = (v) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(v) : String(v).replace(/([^\w-])/g, '\\$1'));
const stableClasses = (el) => (typeof el.className === 'string' ? el.className : '').split(/\s+/).filter(c => c && !/^[a-z]{1,3}[A-Z]/.test(c) && !/^_/.test(c) && !/[0-9]{3,}/.test(c) && !/^css-/.test(c));

// Selector parts that pick `el` out of `ctx` (a Document, ShadowRoot or host Element),
// most robust first, each verified to match only `el` within that context.
export function partCandidates(el, ctx, max = MAX_INNER) {
  const tag = el.tagName.toLowerCase();
  const raw = [];
  for (const attr of TEST_ATTRS) { const v = el.getAttribute(attr); if (v && !looksGenerated(v)) raw.push(`[${attr}="${cssEscape(v)}"]`); }
  if (el.id && !looksGenerated(el.id)) raw.push(`#${cssEscape(el.id)}`);
  for (const attr of ['name', 'aria-label', 'placeholder', 'title', 'alt']) { const v = el.getAttribute(attr); if (v && v.length < 80 && !looksGenerated(v)) raw.push(`${tag}[${attr}="${cssEscape(v)}"]`); }
  if (TEXTUAL.has(el.tagName)) { const t = normText(el); if (t && t.length <= 60) raw.push(textPart(t)); }
  const role = el.getAttribute('role'); if (role) raw.push(`${tag}[role="${cssEscape(role)}"]`);
  const type = el.getAttribute('type'); if (type) raw.push(`${tag}[type="${cssEscape(type)}"]`);
  const classes = stableClasses(el); if (classes.length) raw.push(`${tag}.${classes.slice(0, 3).map(cssEscape).join('.')}`);
  if (tag.includes('-')) raw.push(tag); // a custom element is often the only one of its kind
  // Last resort, positional: its index among same-tag siblings. Fragile, but verified
  // unique in this context and outweighed by named parts at replay.
  if (el.parentElement) { const same = Array.from(el.parentElement.children).filter(c => c.tagName === el.tagName); if (same.length > 1) raw.push(`${tag}:nth-of-type(${same.indexOf(el) + 1})`); else raw.push(tag); }
  const out = [];
  for (const cand of raw) {
    if (out.includes(cand)) continue;
    try { const m = queryPart(cand, ctx); if (m.length === 1 && m[0] === el) out.push(cand); } catch { /* invalid */ }
    if (out.length >= max) break;
  }
  return out;
}

// Parts (possibly several, chained) that pick `el` out of `ctx`. When nothing names the
// element on its own within the whole root (a Remove button repeated per row), the nearest
// ancestor that can be named becomes an intermediate context: `li:nth-of-type(2) >> text="Remove"`.
export function innerChains(el, ctx, max = MAX_INNER) {
  const direct = partCandidates(el, ctx, max);
  if (direct.length) return direct;
  for (let a = el.parentElement; a && a !== ctx; a = a.parentElement) {
    const aParts = partCandidates(a, ctx, MAX_PER_LEVEL);
    if (!aParts.length) continue;
    const sub = partCandidates(el, a, max);
    if (!sub.length) continue;
    const out = [];
    for (const i of sub) for (const ap of aParts) { out.push(`${ap} >> ${i}`); if (out.length >= max) return out; }
    return out;
  }
  return [];
}

export function generateShadowChain(element) {
  const roots = shadowPathOf(element);
  if (roots.length === 0) return null;
  let chains = [''];
  let ctx = document;
  for (const root of roots) {
    const hostParts = innerChains(root.host, ctx, MAX_PER_LEVEL);
    if (hostParts.length === 0) return null; // a host nobody can name: no chain
    chains = chains.flatMap(prefix => hostParts.map(h => (prefix ? `${prefix} >> ${h}` : h)));
    ctx = root;
  }
  const inner = innerChains(element, ctx, MAX_INNER);
  if (inner.length === 0) return null;
  const out = [];
  for (const i of inner) for (const c of chains) { out.push(`${c} >> ${i}`); if (out.length >= MAX_CHAINS) return out; }
  return out;
}
