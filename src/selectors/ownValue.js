// The selectors of an element whose VALUE is what the step is about, and is expected to change:
// a number to remember, a price to compare, "the same as the order number was".
//
// Such an element must not be found by the value it holds today. The check "this cell is the same
// as the order number was" was saved with //td[normalize-space(.)='TB-10499'] first: the next run
// makes order TB-10500, and that selector goes and finds the old order's cell, so a test of a shop
// that works failed on every run after the first (found while filming a how-to video, 2026-12-29).
import { generateSelectors } from './SelectorGenerator.js';

const squeeze = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
const letters = (t) => squeeze(t).toLowerCase();
// What a selector quotes: every '…' and "…" in it.
const quoted = (selector) => Array.from(String(selector).matchAll(/'([^']*)'|"([^"]*)"/g), (m) => letters(m[1] ?? m[2])).filter(Boolean);
// A short value ("1", "OK") is only the value when it is all that is quoted: "1" is in far too much.
const ALSO_INSIDE = 4;

/** Does this selector name the element by the value it holds? */
export function saysValue(selector, values) {
  const own = values.map(letters).filter(Boolean);
  return quoted(selector).some((q) => own.some((v) => q === v || (v.length >= ALSO_INSIDE && q.includes(v)) || (q.length >= 12 && v.startsWith(q))));
}

const valuesOf = (el) => {
  const held = el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName || '') ? [el.value, el.getAttribute?.('value')] : [el?.textContent];
  return held.map(squeeze).filter(Boolean);
};

/** Like generateSelectors, without those that name the element by its own value. More are asked for
 *  than are kept, so that others take the place of the ones left out. When nothing else finds it,
 *  the usual ones stand: a step without any selector could not run at all. */
export function selectorsWithoutValue(element, maxCount = 7, { selectorsFor = generateSelectors } = {}) {
  const values = valuesOf(element), all = selectorsFor(element, maxCount + 5), kept = all.filter((s) => !saysValue(s, values));
  if (!kept.length) return selectorsFor(element, maxCount);
  // The path from the top of the page is the last one, and stays the last.
  return kept.length <= maxCount ? kept : [...kept.slice(0, maxCount - 1), kept[kept.length - 1]];
}

/** Do these rules of "Something on the page" expect another value next time? "It says “Paid”" does
 *  not: there the words are what the element is. "More than 0" and "the same as {{ORDER}}" do. */
export function expectsAnotherValue(rules) {
  return (rules || []).some((r) => r && (r.kind === 'text' || r.kind === 'value') && r.op !== 'exists' && r.op !== 'notExists'
    && (/\{\{/.test(String(r.value ?? '')) || !['equals', 'contains'].includes(r.op)));
}
