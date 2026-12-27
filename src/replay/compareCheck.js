// "Compare values…" checks (`assert-compare`): a relation
// between values a person POINTED AT, instead of a name to invent and a formula to type.
// "This total is those two added up." "It says 24 results, and there are 24." "The price
// here is the price I saw there." One meaning in every place that judges it: the runner,
// the extension's in-browser replay and the recorder's live preview.
//
// WHOLE-FILE MIRROR: identical, byte for byte, to the extension's src/replay/compareCheck.js
// (runner/src/engine/mirrors.test.js compares them). Change both.
//
// The step's `value` is JSON:
//   { left: <value>,                 the value that is judged
//     op: 'equals' | 'notEquals' | 'gt' | 'gte' | 'lt' | 'lte' | 'before' | 'after' | 'contains',
//     right: [ <value with sign: '+' | '-'> … ],     numbers: added up; dates and text: one value
//     as: 'number' | 'date' | 'text', dateOrder?, timeoutMs? }
// A value is one of
//   { kind: 'element', label, locators: [selector…], from: 'text' | 'value' }    what one element shows or a field holds
//   { kind: 'list', label, agg: 'sum' | 'count', locators: [the list's container…], items: { selector }, part: { selector } | null }
//                                                                                all such values added up, or how many there are
//   { kind: 'value', label, value: '{{BASKET_BEFORE}}' | '1' }                   a remembered value or a plain number
// `label` is how the value reads in sentences ("Subtotal"); it is asked for when the
// check is added and never used to find anything.
import { emptiedBy, emptiedNote, parseNumber, exactNumber, exactExpression, addExact, compareNumbers, numberOf, showExact, parseDate, compareDates, showDate, collapse, clipText } from './valueCompare.js';

export const COMPARE_TIMEOUT_MS = 5000;
export const COMPARE_MAX_VALUES = 12;
export const COMPARE_OPS = {
  number: ['equals', 'notEquals', 'gt', 'gte', 'lt', 'lte'],
  date: ['equals', 'before', 'after'],
  text: ['equals', 'notEquals', 'contains'],
};
const OP_WORDS = {
  number: { equals: 'is', notEquals: 'is not', gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most' },
  date: { equals: 'is the same day as', before: 'is before', after: 'is after' },
  text: { equals: 'says the same as', notEquals: 'does not say the same as', contains: 'contains' },
};
const OP_SHOULD = {
  number: { equals: 'should be', notEquals: 'should not be', gt: 'should be more than', gte: 'should be at least', lt: 'should be less than', lte: 'should be at most' },
  date: { equals: 'should be the same day as', before: 'should be before', after: 'should be after' },
  text: { equals: 'should say the same as', notEquals: 'should not say the same as', contains: 'should contain' },
};

const str = (v) => String(v == null ? '' : v);
function readValue(o, where) {
  if (!o || typeof o !== 'object') throw new Error(`This comparison has no ${where}`);
  const label = str(o.label).replace(/\s+/g, ' ').trim().slice(0, 60);
  const locators = Array.isArray(o.locators) ? o.locators.filter(s => typeof s === 'string' && s.trim()).slice(0, 7) : [];
  if (o.kind === 'element') {
    if (!locators.length) throw new Error('This comparison names a value without saying where it is on the page');
    return { kind: 'element', label, locators, from: o.from === 'value' ? 'value' : 'text' };
  }
  if (o.kind === 'list') {
    const selector = str(o.items && o.items.selector).trim();
    if (!locators.length || !selector) throw new Error('This comparison names a list without saying where it is on the page');
    const part = o.part && str(o.part.selector).trim() ? { selector: str(o.part.selector).trim() } : null;
    return { kind: 'list', label, agg: o.agg === 'count' ? 'count' : 'sum', locators, items: { selector }, part };
  }
  if (o.kind === 'value') return { kind: 'value', label, value: str(o.value).trim().slice(0, 400), ...(emptiedBy(o) ? { emptied: { value: emptiedBy(o) } } : {}) };
  throw new Error('This comparison has a kind of value this version cannot read');
}

export function parseCompareSpec(value) {
  let spec = value;
  if (typeof value === 'string') {
    try { spec = JSON.parse(value); } catch (e) { throw new Error('The settings of this comparison cannot be read (its value is not valid JSON)'); }
  }
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw new Error('This comparison does not say what to compare');
  const as = spec.as === 'date' || spec.as === 'text' ? spec.as : 'number';
  const left = readValue(spec.left, 'value to judge');
  const rightIn = Array.isArray(spec.right) ? spec.right : [];
  if (!rightIn.length) throw new Error('This comparison has nothing to compare its value with');
  if (rightIn.length + 1 > COMPARE_MAX_VALUES) throw new Error(`A comparison takes at most ${COMPARE_MAX_VALUES} values`);
  const right = rightIn.map(t => ({ ...readValue(t, 'value to compare with'), sign: t && t.sign === '-' ? '-' : '+' }));
  if (as !== 'number') {
    if (right.length !== 1 || right[0].sign === '-') throw new Error(`A comparison of ${as === 'date' ? 'dates' : 'texts'} is between two values`);
    if ([left, ...right].some(v => v.kind === 'list')) throw new Error('A sum or a count is a number: this comparison reads its values as ' + (as === 'date' ? 'dates' : 'text'));
  }
  const op = COMPARE_OPS[as].includes(spec.op) ? spec.op : null;
  if (!op) throw new Error('This comparison has a rule this version cannot check');
  const timeout = Number(spec.timeoutMs);
  return { left, op, right, as, dateOrder: spec.dateOrder === 'dmy' ? 'dmy' : 'mdy', timeoutMs: Number.isFinite(timeout) && timeout >= 0 && timeout <= 60000 ? timeout : COMPARE_TIMEOUT_MS };
}

// Every value of the comparison, the judged one first: what an engine reads, in this order.
export function valuesOf(spec) { return [spec.left, ...spec.right]; }

// How one value reads in a sentence.
export function valueWords(v) {
  if (!v) return 'a value';
  if (v.kind === 'list') return v.agg === 'count' ? `how many ${v.label || 'items'} there are` : `the sum of ${v.label || 'the list'}`;
  if (v.kind === 'value') return v.label || (v.value !== '' ? v.value : 'a value');
  return v.label || 'a value';
}
// "Total is Subtotal + Tax", "Results is how many cards there are", "Delivery is after Order date".
// A text written in the comparison itself, not a value under a name: "SHOWN is “yes”".
const written = (spec) => spec.as === 'text' && spec.right.length === 1 && spec.right[0].kind === 'value' && str(spec.right[0].label) !== '' && spec.right[0].label === str(spec.right[0].value);
const WRITTEN = { equals: ['is', 'should be'], notEquals: ['is not', 'should not be'], contains: ['contains', 'should contain'] };
const opOf = (spec, should) => (written(spec) && WRITTEN[spec.op] ? WRITTEN[spec.op][should ? 1 : 0] : (should ? OP_SHOULD : OP_WORDS)[spec.as][spec.op]);
export function rightWords(spec) {
  if (written(spec)) return `“${spec.right[0].label}”`;
  return spec.right.map((t, i) => `${i === 0 ? (t.sign === '-' ? '− ' : '') : (t.sign === '-' ? '− ' : '+ ')}${valueWords(t)}`).join(' ');
}
export function compareWords(spec) {
  return `${valueWords(spec.left)} ${opOf(spec)} ${rightWords(spec)}`;
}

// What an engine read for one value:
//   an element → { text } or { missing: 'why it could not be read' }
//   a list     → { texts: [each item's text] } or { missing }
//   a value    → nothing (it carries its own text)
// → { ok, n | date | text, shown } or { ok: false, reason }. A number also has `x`: the
// number as it is written (valueCompare.js exactNumber), which is what is added up and
// compared; `n` is the JavaScript number nearest to it.
const NOTHING = exactNumber('0');
export function readingOf(v, read, as, dateOrder) {
  const r = read || {};
  if (v.kind !== 'value' && r.missing) return { ok: false, reason: `${valueWords(v)} could not be read: ${r.missing}` };
  if (v.kind === 'list') {
    const texts = Array.isArray(r.texts) ? r.texts : [];
    if (v.agg === 'count') return { ok: true, n: texts.length, x: exactNumber(String(texts.length)), shown: String(texts.length) };
    let sum = NOTHING;
    for (let i = 0; i < texts.length; i++) {
      const x = exactNumber(texts[i]);
      if (x == null) return { ok: false, reason: `${valueWords(v)} could not be added up: item ${i + 1}, “${clipText(texts[i], 40)}”, does not read as a number` };
      sum = addExact(sum, x);
    }
    return { ok: true, n: numberOf(sum), x: sum, shown: showExact(sum), of: texts.length };
  }
  const text = v.kind === 'value' ? str(v.value) : str(r.text);
  if (as === 'number') {
    // A typed value may be a sum ("{{SUBTOTAL}} + 5"); a text of the page is the number it shows.
    const x = v.kind === 'value' ? exactExpression(text) ?? (/\d\s*[+*×÷−]|\s-\s|\d\s*\/\s*\d/.test(text) ? null : exactNumber(text)) : exactNumber(text);
    if (x == null) return { ok: false, reason: `${valueWords(v)} does not read as a number (it reads “${clipText(text, 40)}”)` };
    return { ok: true, n: numberOf(x), x, shown: showExact(x) };
  }
  if (as === 'date') {
    const date = parseDate(text, dateOrder);
    if (!date) return { ok: false, reason: `${valueWords(v)} does not read as a date (it reads “${clipText(text, 40)}”)` };
    return { ok: true, date, shown: showDate(date) };
  }
  const t = collapse(text);
  return { ok: true, text: t, shown: `“${clipText(t, 60)}”` };
}

// `reads`: what was read for each of valuesOf(spec), in that order.
// → { passed, left: { label, shown }, terms: [{ label, sign, shown }], total?: shown, reason? }
export function judgeCompare(spec, reads) {
  const all = valuesOf(spec);
  const got = all.map((v, i) => readingOf(v, (reads || [])[i], spec.as, spec.dateOrder));
  const bad = got.find(g => !g.ok);
  const label = (i) => valueWords(all[i]);
  if (bad) return { passed: false, reason: bad.reason, left: { label: label(0), shown: got[0].ok ? got[0].shown : null }, terms: spec.right.map((t, i) => ({ label: label(i + 1), sign: t.sign, shown: got[i + 1].ok ? got[i + 1].shown : null })) };
  const left = { label: label(0), shown: got[0].shown };
  const terms = spec.right.map((t, i) => ({ label: label(i + 1), sign: t.sign, shown: got[i + 1].shown }));
  if (spec.as === 'number') {
    // Added up and compared as the numbers are written: whole numbers digit by digit, so an
    // id, a count or a time in milliseconds that is one more is more.
    const total = spec.right.reduce((sum, t, i) => addExact(sum, got[i + 1].x, t.sign), NOTHING);
    const c = compareNumbers(got[0].x, total);
    const passed = spec.op === 'equals' ? c === 0 : spec.op === 'notEquals' ? c !== 0
      : spec.op === 'gt' ? c > 0 : spec.op === 'gte' ? c >= 0 : spec.op === 'lt' ? c < 0 : c <= 0;
    return { passed, left, terms, total: showExact(total) };
  }
  if (spec.as === 'date') {
    const c = compareDates(got[0].date, got[1].date);
    return { passed: spec.op === 'equals' ? c === 0 : spec.op === 'before' ? c < 0 : c > 0, left, terms };
  }
  const a = got[0].text, b = got[1].text;
  // Every text contains nothing.
  if (spec.op === 'contains' && b === '' && (all[1].kind !== 'value' || emptiedBy(all[1]))) return { passed: false, reason: all[1].kind === 'value' ? emptiedNote(emptiedBy(all[1])) : `${label(1)} shows no text, so there is nothing to compare with`, left, terms };
  return { passed: spec.op === 'equals' ? a === b : spec.op === 'notEquals' ? a !== b : a.includes(b), left, terms };
}

// "Total should be Subtotal + Tax, which is 43.25, but it is 44 (Subtotal 40, Tax 3.25)"
// " and total is 12", and nothing of a value that is its own name (a number or a text written in the check).
const termIs = (t) => (String(t.label).trim() === String(t.shown).replace(/^“|”$/g, '').trim() ? '' : ` and ${t.label} is ${t.shown}`);
export function compareFailureMessage(spec, judged) {
  if (judged.reason) return `${valueWords(spec.left)} ${opOf(spec, true)} ${rightWords(spec)}, but ${judged.reason}`;
  const several = spec.right.length > 1 || spec.right[0].sign === '-';
  const parts = judged.terms.map(t => `${t.label} ${t.shown}`).join(', ');
  if (spec.as === 'number') {
    return `${valueWords(spec.left)} ${OP_SHOULD.number[spec.op]} ${rightWords(spec)}${several ? `, which is ${judged.total}` : ''}, but it is ${judged.left.shown}${several ? ` (${parts})` : termIs(judged.terms[0])}`;
  }
  return `${valueWords(spec.left)} ${opOf(spec, true)} ${rightWords(spec)}, but it is ${judged.left.shown}${termIs(judged.terms[0])}`;
}

// What a run keeps of a comparison, for its page.
export function compareDetails(spec, judged) {
  return { kind: 'compare', words: compareWords(spec), passed: !!judged.passed, left: judged.left, terms: judged.terms, ...(judged.total != null ? { total: judged.total } : {}), ...(judged.reason ? { reason: judged.reason } : {}) };
}

// What the values read as, to offer the right kind of comparison when the check is added:
// 'number' when every text reads as a number, 'date' when every one reads as a date, else 'text'.
export function detectCompareKind(texts, dateOrder) {
  const list = (texts || []).filter(t => t != null);
  if (!list.length) return 'number';
  if (list.every(t => parseDate(t, dateOrder) && !/^\s*[-+−]?[\d.,\s]+\s*$/.test(str(t)))) return 'date';
  if (list.every(t => parseNumber(t) != null)) return 'number';
  if (list.every(t => parseDate(t, dateOrder))) return 'date';
  return 'text';
}
