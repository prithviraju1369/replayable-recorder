// Ancestor "landmarks": elements on the way up from the target that carry something
// stable enough to anchor a selector to (a test attribute, a non-generated id, a role or
// label, a semantic region, a heading, or the distinguishing text of a repeated row).
// anchoredXpath.js combines one or two of them with the element's own predicate so a
// selector reads like a person would describe the element: "the Remove button, in the
// Item A row, inside the cart" — and keeps working when siblings are added or reordered.
import { xpathLiteral, xpathTag } from './strategies/xpathUtils.js';

export const TEST_ATTRS = ['data-testid', 'data-qa', 'data-test', 'data-cy', 'data-automation-id'];
const REGION_TAGS = new Set(['main', 'nav', 'header', 'footer', 'aside', 'form', 'dialog', 'table', 'section', 'article', 'fieldset']);
const ROW_TAGS = new Set(['tr', 'li', 'article', 'section', 'div', 'a', 'label', 'option']);
export const MAX_LANDMARK_DEPTH = 10;
const ROW_TEXT_MAX = 40;
const HEADING_TEXT_MAX = 60;

// Generated identifiers change on every build or render: hex hashes, pure numbers,
// framework counters, CSS-module suffixes.
export function looksGenerated(value) {
  const v = String(value || '');
  if (!v) return true;
  // React useId: ":r0:", ":rd:", ":r1a:" and anything built from one (":rd:-password",
  // "radix-:r3:", "headlessui-listbox-button-:r2:"). Letters only, so no digit test catches it.
  if (/(^|[^a-z0-9]):r[0-9a-z]*:/i.test(v)) return true;
  // Angular Material / CDK instance counters, Emotion and styled-components class hashes.
  if (/^(mat|cdk|mdc|mat-mdc)-[a-z-]*\d+$/i.test(v)) return true;
  if (/^css-[a-z0-9]{4,}$/.test(v) || /^sc-[A-Za-z]{5,}$/.test(v)) return true;
  if (/^[a-f0-9]{8,}$/i.test(v)) return true;
  if (/^\d+$/.test(v)) return true;
  if (/^(ember|react|ng-|mui-|radix-|headlessui-|downshift-|:r)[\w:-]*\d/i.test(v)) return true;
  if (/^_|__[A-Za-z0-9]{5,}$/.test(v)) return true;
  if (/[0-9a-f]{6,}$/i.test(v) && /\d/.test(v) && /[a-f]/i.test(v)) return true;
  if (/\d{4,}/.test(v)) return true;
  return false;
}

// A short counter inside an otherwise readable value: input-42, field-3, form-0-email,
// q-field-5. Form libraries number fields by mount order, so these move when a field is
// added; but step-2 or tab-1 can be deliberate. Kept as a predicate, scored down and held
// to one slot in the chain, never the first when something else names the element.
export function looksIndexed(value) {
  const v = String(value || '');
  if (!v || looksGenerated(v)) return false;
  return /(^|[-_])\d{1,3}([-_][a-z]+)?$/i.test(v);
}

export function normText(el) {
  return (el?.textContent || '').replace(/\s+/g, ' ').trim();
}

function tagOf(el) { return el.tagName.toLowerCase(); }

// Own-attribute predicate of an ancestor: [@data-testid='x'], [@id='cart'], [@role='dialog' and @aria-label='…'].
function attributePredicate(el) {
  for (const attr of TEST_ATTRS) {
    const v = el.getAttribute(attr);
    if (v && !looksGenerated(v)) return { predicate: `@${attr}=${xpathLiteral(v)}`, kind: 'test-attr', score: 95 };
  }
  if (el.id && !looksGenerated(el.id)) return { predicate: `@id=${xpathLiteral(el.id)}`, kind: 'id', score: 88 };
  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel && ariaLabel.length < 80) return { predicate: `@aria-label=${xpathLiteral(ariaLabel)}`, kind: 'aria-label', score: 80 };
  const role = el.getAttribute('role');
  const name = el.getAttribute('name');
  if (name && !looksGenerated(name)) return { predicate: `@name=${xpathLiteral(name)}`, kind: 'name', score: 75 };
  if (role && !['presentation', 'none', 'group', 'generic'].includes(role)) return { predicate: `@role=${xpathLiteral(role)}`, kind: 'role', score: 60 };
  return null;
}

// A heading or caption directly inside the ancestor names the region.
function headingPredicate(el) {
  // Direct children only: a heading deeper down names a nested region, not this one.
  const heading = Array.from(el.children).find(c => /^(H[1-6]|CAPTION|LEGEND|SUMMARY)$/.test(c.tagName));
  if (!heading) return null;
  const text = normText(heading);
  if (!text || text.length > HEADING_TEXT_MAX) return null;
  return { predicate: `.//${tagOf(heading)}[normalize-space(.)=${xpathLiteral(text)}]`, kind: 'heading', score: 65 };
}

// Text that is a result, not a name: status and live regions, outputs, editable content,
// option lists. It is there after an action and may not be there before it.
const VOLATILE_TEXT = '[aria-live], [role="status"], [role="alert"], [role="log"], [role="timer"], [role="progressbar"], output, [contenteditable]:not([contenteditable="false"]), select, datalist, script, style, template';
// Text that names a row: a heading, a label, a link or button caption.
const NAMING_TEXT = 'h1, h2, h3, h4, h5, h6, label, legend, th, caption, summary, dt, button, a, strong, b';
function closestSafe(el, selector) { try { return el.closest(selector); } catch { return null; } }

// The text that tells one repeated row apart from its siblings: a leaf text inside the
// row that no sibling row contains. `target` is the element the selector is for: its own
// text is never the landmark (typing into it, or clicking it, changes it), nor is text in
// a live/status region. Naming text (headings, labels, captions) is preferred over plain
// text, which is often the output of an earlier action ("Size: M", "Saved").
function rowPredicate(el, target = null) {
  if (!ROW_TAGS.has(tagOf(el))) return null;
  const parent = el.parentElement;
  if (!parent) return null;
  const siblings = Array.from(parent.children).filter(c => c !== el && c.tagName === el.tagName);
  if (siblings.length === 0) return null;
  const siblingTexts = siblings.map(normText);
  const usable = (c) => !(target && (c === target || target.contains(c) || c.contains(target))) && !closestSafe(c, VOLATILE_TEXT);
  const leaves = Array.from(el.querySelectorAll('*')).filter(c => c.children.length === 0 && usable(c));
  const candidates = leaves.map(c => ({ text: normText(c), naming: !!closestSafe(c, NAMING_TEXT) })).filter(c => c.text && c.text.length <= ROW_TEXT_MAX);
  const unique = candidates.filter(c => !siblingTexts.some(st => st.includes(c.text)));
  if (unique.length === 0) return null;
  // Prices, counts and dates change between runs; a name does not. Prefer naming text,
  // then text with letters, then the shortest.
  const wordy = (t) => /[A-Za-z]{2,}/.test(t) && !/^[\W\d.,%$€£-]+$/.test(t);
  const best = [...unique].sort((a, b) => (wordy(b.text) - wordy(a.text)) || (b.naming - a.naming) || (a.text.length - b.text.length))[0];
  if (!wordy(best.text)) return null;
  const text = best.text;
  return { predicate: `.//*[normalize-space(.)=${xpathLiteral(text)}] or normalize-space(.)=${xpathLiteral(text)}`, kind: 'row-text', score: best.naming ? 70 : 55, rowText: text };
}

// Landmarks from the nearest ancestor outwards: { element, step, kind, score, depth }.
// `step` is an XPath step such as `section[@data-testid='cart']`.
export function collectLandmarks(element, { maxDepth = MAX_LANDMARK_DEPTH, root = document.body } = {}) {
  const out = [];
  let current = element.parentElement;
  let depth = 0;
  while (current && current !== root && current !== document.documentElement && depth < maxDepth) {
    const name = tagOf(current);
    const tag = xpathTag(current); // the XPath step; `name` is for the tag sets
    const attr = attributePredicate(current);
    if (attr) out.push({ element: current, step: `${tag}[${attr.predicate}]`, kind: attr.kind, score: attr.score, depth });
    else {
      const row = rowPredicate(current, element);
      if (row) out.push({ element: current, step: `${tag}[${row.predicate}]`, kind: row.kind, score: row.score, depth, rowText: row.rowText });
      else {
        const heading = headingPredicate(current);
        if (heading) out.push({ element: current, step: `${tag}[${heading.predicate}]`, kind: heading.kind, score: heading.score, depth });
        else if (REGION_TAGS.has(name) && name !== 'section' && name !== 'article' && name !== 'div') out.push({ element: current, step: tag, kind: 'region', score: 40, depth });
      }
    }
    current = current.parentElement;
    depth++;
  }
  return out;
}
