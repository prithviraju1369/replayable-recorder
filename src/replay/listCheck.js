// "List or table…" checks (`assert-list`): the items of a list a person pointed at (the
// rows of a table, the cards of a grid, one column's cells) and what should be true about
// them together: their order, what each one says, that none repeats, how many there are,
// what one row says. One meaning in every place that evaluates them: the runner, the
// extension's in-browser replay and the recorder's live preview.
//
// WHOLE-FILE MIRROR: identical, byte for byte, to the extension's src/replay/listCheck.js
// (runner/src/engine/mirrors.test.js compares them). Change both.
//
// The step's locators find the CONTAINER (the <table>, the <ul>, the grid), like any other
// element. The step's `value` is JSON:
//   { target, items, part?, rules: [rule…], pages?, timeoutMs? }
//   items   { selector, code? }   the items, relative to the container (`:scope > li.card`), or,
//                                 in an engine that can, a locator as code wrote it (`code`): then
//                                 all it finds are read, shown or not, as code reads them
//   read    { attribute, resolved? } | { content: true }   what is read in each item instead of
//                                 the text it shows: an attribute (`resolved`: an address as the
//                                 browser reads it, whole), or the text it holds
//   part    { selector, label? }  what is read in each item, relative to the item (a price,
//                                 a column's cell); absent: the item's own text
//   pages   { next: [selector…], max }   "also the next pages": the button that shows more
// Or, in place of items and part, the values a person clicked ONE BY ONE ("only these"):
//   each    [{ label, locators: [selector…], from?: 'text' | 'value' }]   each found by its own
//           selectors, like a step's element; they are the list, in the order they were clicked
//   sample  [text…]   what the values read when they were selected. Never read by a run: it
//           is what the test page shows a validation against while it is being added there.
// The rules may be empty: the values were selected in the recorder and the validations
// are added on the platform. Such a step passes when its values can be read.
// A rule is one of
//   { kind: 'sorted', by: 'text'|'number'|'date'|'code', direction: 'asc'|'desc', dateOrder? }
//   { kind: 'every', op, value?, dateOrder? }     each item compares (valueCompare.js ops)
//         with op 'matches', `like`: how the pattern reads to a person ("$…", made by marking
//         the changing part of a recorded value); sentences then say that, not the pattern
//   { kind: 'none',  op, value?, dateOrder? }     no item does
//   { kind: 'some',  op, value?, dateOrder? }     at least one does
//   { kind: 'unique' }                            no two are the same
//   { kind: 'count', op: equals|gte|lte, value }  how many there are
//   { kind: 'row', where: { selector, label?, op, value }, op, value?, dateOrder? }
//                                                 in the row(s) where another part compares,
//                                                 the part read compares
//   { kind: 'sequence', step }                    each is the one before plus `step` (1, 2, 3…)
//   { kind: 'exact', values: [text…] }            they read exactly these, in this order
//   { kind: 'same' }                              they all read the same
//   { kind: 'sum', op: equals|gte|lte, value }    added up, they come to a number
//   { kind: 'total', which: 'last'|'first'|n }    that one is the sum of the others
//   { kind: 'pair', a: n, op, b: m, by?, dateOrder? }   the n-th against the m-th (1 = first):
//                                                 op equals|notEquals|gt|gte|lt|lte|contains
// Only items a person can see count (a filtered-out row that is merely hidden is not in
// the list). A list with no items fails every rule that says something about its items:
// an empty list would otherwise be "sorted" by a selector that stopped matching.
import { compareValue, opWords, opShould, parseNumber, parseDate, compareDates, clipText, sameNumber, addNumbers, showNumber, collapse, emptiedReason, emptiedBy, emptiedNote, expectedNumber, notANumber, unmarked } from './valueCompare.js';

export const LIST_TIMEOUT_MS = 5000;
export const LIST_MAX_PAGES = 20;          // never more pages than this, whatever the step says
export const LIST_DEFAULT_PAGES = 10;
export const LIST_PAGE_WAIT_MS = 5000;     // how long the next page may take to show
export const LIST_SLOW_PAGE_MS = 15000;    // and how long one that is still on its way
export const LIST_MAX_ITEMS = 5000;        // read at most this many items in all
export const LIST_RULE_KINDS = ['sorted', 'every', 'none', 'some', 'unique', 'count', 'row', 'sequence', 'exact', 'same', 'sum', 'total', 'pair'];
export const LIST_EACH_MAX = 30;           // values clicked one by one, at most
export const LIST_COUNT_OPS = ['equals', 'gte', 'lte'];

// The items of a list, read in the page. Self-contained (no outside names) so the runner
// can hand it to Playwright as is: `locator.evaluate(readListItems, { items, part, wheres })`.
// → { items: [{ text, where: [text…] }], total } — `total` counts hidden items too.
export function readListItems(container, options) {
  const o = options || {};
  const collapse = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const textOf = (el) => {
    if (!el) return null;
    const tag = String(el.tagName || '').toLowerCase();
    // A field in a cell says what it holds (never a password).
    if (tag === 'input' && el.type !== 'password' && !/^(checkbox|radio|file|button|submit|reset|image|hidden)$/.test(el.type)) return collapse(el.value).slice(0, 2000);
    if (tag === 'textarea') return collapse(el.value).slice(0, 2000);
    if (tag === 'select') return Array.from(el.selectedOptions || []).map(x => collapse(x.label || x.textContent)).join(', ');
    let t = '';
    try { t = typeof el.innerText === 'string' ? el.innerText : el.textContent; } catch (e) { t = el.textContent; }
    return collapse(t).slice(0, 2000);
  };
  const shown = (el) => {
    try {
      if (typeof el.checkVisibility === 'function') return el.checkVisibility({ checkVisibilityCSS: true });
      const cs = el.ownerDocument.defaultView.getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden';
    } catch (e) { return true; }
  };
  // An attribute instead of the text, when the check asks for one.
  const read = o.read && (o.read.attribute || o.read.content) ? o.read : null;
  const valueOf = (el) => {
    if (!read) return textOf(el);
    const tag = String((el && el.tagName) || '').toLowerCase();
    if (read.content) return tag === 'input' ? textOf(el) : String((el && el.textContent) || '').replace(/\s+/g, ' ').trim().slice(0, 2000);
    // What a password field holds is never read, however the page or the check writes the names.
    if (!el || (tag === 'input' && String(el.type || '').toLowerCase() === 'password' && String(read.attribute).toLowerCase() === 'value')) return null;
    if (read.resolved && /^(href|src|action)$/.test(String(read.attribute)) && typeof el[read.attribute] === 'string' && el.hasAttribute(read.attribute)) return el[read.attribute].slice(0, 2000);
    const v = el.getAttribute(read.attribute);
    return v == null ? null : String(v).slice(0, 2000);
  };
  const inside = (root, selector) => {
    if (!selector) return root;
    try { return root.querySelector(selector); } catch (e) { return null; }
  };
  let all = [];
  // Handed the items themselves (found by a locator as code wrote it), or where to look for them.
  if (Array.isArray(container)) all = container;
  else try { all = Array.from(container.querySelectorAll((o.items && o.items.selector) || ':scope > *')); } catch (e) { return { items: [], total: 0, invalid: true }; }
  const wheres = o.wheres || [];
  const items = [];
  for (const el of all) {
    if (!o.all && !shown(el)) continue;
    const readIn = inside(el, o.part && o.part.selector);
    // An item without the part (a header row, a divider) is not one of the items.
    if (o.part && o.part.selector && !readIn) continue;
    items.push({ text: valueOf(readIn) || '', where: wheres.map(sel => { const w = inside(el, sel); return w ? textOf(w) : null; }) });
    if (items.length >= 5000) break;
  }
  return { items, total: all.length };
}

export function parseListSpec(value) {
  let spec = value;
  if (typeof value === 'string') {
    try { spec = JSON.parse(value); } catch (e) { throw new Error('The settings of this check cannot be read (its value is not valid JSON)'); }
  }
  if (!spec || typeof spec !== 'object') throw new Error('This check does not say which items to look at');
  if (!Array.isArray(spec.rules)) spec.rules = [];
  // The wait is the step's own, within a minute: a step cannot hold a run for as long as it likes.
  if (spec.timeoutMs != null) { const t = Number(spec.timeoutMs); if (Number.isFinite(t) && t >= 0) spec.timeoutMs = Math.min(t, 60000); else delete spec.timeoutMs; }
  if (spec.rules.some(r => !r || !LIST_RULE_KINDS.includes(r.kind))) throw new Error('This check has a rule this version cannot check');
  if (Array.isArray(spec.each)) {
    // The values a person clicked one by one.
    spec.each = spec.each.filter(v => v && Array.isArray(v.locators) && v.locators.some(l => typeof l === 'string' && l.trim()))
      .map(v => ({ label: String(v.label == null ? '' : v.label).slice(0, 60), locators: v.locators.filter(l => typeof l === 'string' && l.trim()).slice(0, 7), from: v.from === 'value' ? 'value' : 'text' }));
    if (!spec.each.length) throw new Error('This check names no values to look at');
    if (spec.each.length > LIST_EACH_MAX) throw new Error(`A selection holds at most ${LIST_EACH_MAX} values clicked one by one`);
    return spec;
  }
  if (!spec.items || ((typeof spec.items.selector !== 'string' || !spec.items.selector.trim()) && !(spec.items.code && typeof spec.items.code === 'object'))) throw new Error('This check does not say which items to look at');
  return spec;
}
// Whether the step's values are ones a person clicked one by one (each with its own selectors).
export function listIsEach(spec) { return !!(spec && Array.isArray(spec.each) && spec.each.length); }
// How the n-th value of such a selection reads in a sentence: its label, else its place.
export function eachLabel(spec, index) {
  const v = listIsEach(spec) ? spec.each[index] : null;
  return v && v.label ? v.label : `the ${ordinalWord(index + 1)}`;
}

// The parts `row` rules look for their row by, in rule order (readListItems `wheres`).
export function whereSelectorsOf(rules) {
  return (rules || []).filter(r => r && r.kind === 'row' && r.where && r.where.selector).map(r => r.where.selector);
}
// What readListItems needs from the spec.
export function listReadOptions(spec) {
  return { items: { selector: spec.items.selector }, ...(spec.items.code ? { all: true } : {}), part: spec.part && spec.part.selector ? { selector: spec.part.selector } : null, wheres: whereSelectorsOf(spec.rules), ...(spec.read && spec.read.attribute ? { read: { attribute: String(spec.read.attribute), resolved: spec.read.resolved === true } } : spec.read && spec.read.content ? { read: { content: true } } : {}) };
}
// How many pages a step may walk: its own number, within the engine's limit.
export function listPageLimit(spec) {
  if (!spec || !spec.pages || !Array.isArray(spec.pages.next) || !spec.pages.next.filter(Boolean).length) return 1;
  const n = Number(spec.pages.max);
  return Math.max(1, Math.min(LIST_MAX_PAGES, Number.isFinite(n) && n > 0 ? Math.floor(n) : LIST_DEFAULT_PAGES));
}
// ── After "Next" was pressed and no new items came ───────────────────────────
// The last page, or a page that did not load? Until 2026-12-28 both ended the list, so a check
// passed on the first page alone when the second answered 500 or took seven seconds.
//
// What the page says of it. Runs inside the page, so it is self-contained. `since`: when the button
// was pressed (Date.now()). → { answered: the error the page itself was answered with, broken: the
// browser's own error page, calls: [{ status, own }] requests answered with an error since
// (status 0: no answer), done: how many were answered at all, busy: how many signs of loading show }
export function readPageTurn(since) {
  const here = document.location;
  const site = (host) => String(host).split('.').slice(-2).join('.');
  const at = (e) => performance.timeOrigin + e.startTime;
  const nav = performance.getEntriesByType('navigation')[0];
  const fresh = performance.timeOrigin > since;
  const asked = performance.getEntriesByType('resource').filter(e => (e.initiatorType === 'fetch' || e.initiatorType === 'xmlhttprequest') && at(e) >= since - 50);
  const calls = [];
  for (const e of asked) {
    let host = '', same = false;
    try { const u = new URL(e.name); host = u.hostname; same = u.origin === here.origin; } catch (err) { continue; }
    // Of another origin that does not say its status, 0 says nothing.
    if (e.responseStatus >= 400 || (e.responseStatus === 0 && same)) calls.push({ status: e.responseStatus, own: site(host) === site(here.hostname) });
  }
  let busy = document.readyState === 'complete' ? 0 : 1;
  const signs = document.querySelectorAll('[aria-busy="true"], [role="progressbar"], [class*="spinner" i], [class*="loading" i], [class*="loader" i], [class*="skeleton" i]');
  for (const el of Array.from(signs).slice(0, 200)) {
    const box = el.getBoundingClientRect(), style = getComputedStyle(el);
    if (box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && style.opacity !== '0') busy++;
  }
  return { answered: fresh && nav && nav.responseStatus >= 400 ? nav.responseStatus : null, broken: here.protocol === 'chrome-error:', calls, done: asked.length, busy };
}
// → { failed: why } (it clearly did not load), { unsure: why } (say so, and judge what was read), or
// null: the same list again, so there was no further page. `turn`: readPageTurn's answer (null: the
// page could not be asked), `waiting`: it was still on its way when the wait ended, `items`: how
// many the list shows now.
export function judgePageTurn({ turn, waiting, items }) {
  if (turn && turn.broken) return { failed: 'the browser could not open it' };
  if (turn && turn.answered) return { failed: `the site answered ${turn.answered}` };
  const calls = (turn && turn.calls) || [];
  const down = calls.find(c => c.own && c.status >= 500);
  if (down) return { failed: `the site answered ${down.status}` };
  if (waiting) return { unsure: `it had not loaded after ${LIST_SLOW_PAGE_MS / 1000} s` };
  // A 404 is how some sites say "there is no such page"; one of another site may be about something else.
  const missed = calls.find(c => c.own);
  if (missed) return { unsure: missed.status ? `a request of the page was answered ${missed.status}` : 'a request of the page got no answer' };
  if (!items) return { unsure: 'the list was empty or gone after the button was pressed' };
  return null;
}
export function pageFailure(target, page, why) {
  const t = String(target || 'The list');
  return `${t.charAt(0).toUpperCase()}${t.slice(1)}: page ${page} did not load (${why}), so the list could not be checked to its end. Run the test again; if it happens again, open that page yourself`;
}
export function pagesWarning(pages, why) {
  return `Only the first ${pages === 1 ? 'page was' : `${pages} pages were`} checked. Page ${pages + 1}: ${why}`;
}

// Whether two reads of the list show the same items (the next page has not arrived yet).
export function sameItems(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i].text !== b[i].text) return false;
  return true;
}

export function ordinalWord(n) {
  const v = Math.abs(Math.trunc(Number(n) || 0)), t = v % 100;
  const suffix = t >= 11 && t <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[v % 10] || 'th';
  return `${v}${suffix}`;
}
const quote = (s, n = 60) => `“${clipText(s, n)}”`;

// ── How the items are ordered ────────────────────────────────────────────────

// What a list of texts reads as: 'date' when every one holds a date, 'number' when every
// one is mostly a number ("$12.00", "12 items", not "Room 12 with a view of 3 lakes"),
// otherwise 'text'. Used when a check is added; a saved rule says its own `by`.
export function detectListKind(texts, dateOrder) {
  const list = (texts || []).filter(t => String(t || '').trim() !== '');
  if (list.length === 0) return 'text';
  if (list.every(t => parseDate(t, dateOrder))) return 'date';
  const numeric = (t) => {
    if (parseNumber(t) == null) return false;
    const letters = String(t).replace(/[^\p{L}]/gu, '').length, digits = String(t).replace(/\D/g, '').length;
    return digits > 0 && letters <= Math.max(6, digits * 3);
  };
  return list.every(numeric) ? 'number' : 'text';
}

// The key items are ordered by, per `by`: null when an item does not read as one.
function sortKey(text, by, dateOrder) {
  if (by === 'number') return parseNumber(text);
  if (by === 'date') return parseDate(text, dateOrder);
  return String(text == null ? '' : text);
}
function compareKeys(a, b, by) {
  if (by === 'number') return a < b ? -1 : a > b ? 1 : 0;
  if (by === 'date') return compareDates(a, b);
  // Text as a program orders it unasked: by its characters' codes, capitals before small letters.
  if (by === 'code') return a < b ? -1 : a > b ? 1 : 0;
  // Text as a person orders it: capital and small letters together, "é" with "e".
  return a.localeCompare(b, undefined, { sensitivity: 'base' });
}
// How a list is ordered now: 'asc', 'desc', 'both' (all the same, or under two items) or
// null (neither; or an item that does not read as `by`).
export function orderOf(texts, by, dateOrder) {
  const keys = (texts || []).map(t => sortKey(t, by, dateOrder));
  if (keys.some(k => k == null)) return null;
  let asc = true, desc = true;
  for (let i = 1; i < keys.length; i++) {
    const c = compareKeys(keys[i - 1], keys[i], by);
    if (c > 0) asc = false;
    if (c < 0) desc = false;
  }
  return asc && desc ? 'both' : asc ? 'asc' : desc ? 'desc' : null;
}
const ORDER_WORDS = {
  text: { asc: 'A to Z', desc: 'Z to A' },
  number: { asc: 'low to high', desc: 'high to low' },
  date: { asc: 'oldest first', desc: 'newest first' },
  code: { asc: 'A to Z, capitals first', desc: 'Z to A, capitals last' },
};
export function orderWords(by, direction) {
  return (ORDER_WORDS[by] || ORDER_WORDS.text)[direction === 'desc' ? 'desc' : 'asc'];
}

// ── Rules ────────────────────────────────────────────────────────────────────

// One rule in words: "sorted low to high", "every item contains “shirt”", "no two are
// the same", "at least 5 items", "in the row where Order is “A-1023”, Status is “Paid”".
export function listRuleWords(rule, spec) {
  const r = rule || {};
  const what = spec && spec.part && spec.part.label ? spec.part.label : null;
  if (r.kind === 'sorted') return `sorted ${orderWords(r.by, r.direction)}`;
  if (r.kind === 'every') return readsLike(r) ? `every item reads like ${quote(r.like, 40)}` : `every item ${opWords(r.op, r.value)}`;
  if (r.kind === 'none') return `no item ${opWords(r.op, r.value)}`;
  if (r.kind === 'some') return `at least one item ${opWords(r.op, r.value)}`;
  if (r.kind === 'unique') return 'no two are the same';
  if (r.kind === 'count') {
    const n = expectedNumber(r.value) ?? `“${clipText(r.value, 40)}”`;
    return `${r.op === 'gte' ? 'at least ' : r.op === 'lte' ? 'at most ' : ''}${n} ${n === 1 ? 'item' : 'items'}`;
  }
  if (r.kind === 'row') {
    const w = r.where || {};
    return `in the row where ${w.label || 'it'} ${opWords(w.op || 'equals', w.value)}, ${what || 'it'} ${opWords(r.op, r.value)}`;
  }
  if (r.kind === 'sequence') { const step = stepOf(r); return `in sequence, each ${showNumber(Math.abs(step))} ${step < 0 ? 'less' : 'more'} than the one before`; }
  if (r.kind === 'exact') return `exactly ${(r.values || []).slice(0, 6).map(v => quote(v, 24)).join(', ')}${(r.values || []).length > 6 ? ', …' : ''}, in this order`;
  if (r.kind === 'same') return 'all the same';
  if (r.kind === 'sum') return `adding up to ${r.op === 'gte' ? 'at least ' : r.op === 'lte' ? 'at most ' : ''}${clipText(r.value, 40)}`;
  if (r.kind === 'total') return `${whichWords(r, spec)} is the sum of the others`;
  if (r.kind === 'pair') return `${eachLabel(spec, placeOf(r.a))} ${PAIR_WORDS[r.op] || 'is'} ${eachLabel(spec, placeOf(r.b))}`;
  return 'unknown rule';
}
const readsLike = (r) => r && r.op === 'matches' && typeof r.like === 'string' && r.like.trim() !== '';
const stepOf = (r) => { const n = Number(r && r.step); return Number.isFinite(n) && n !== 0 ? n : 1; };
const placeOf = (n) => Math.max(0, Math.floor(Number(n) || 1) - 1);
const PAIR_WORDS = { equals: 'is the same as', notEquals: 'is not the same as', gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most', contains: 'contains' };
const PAIR_SHOULD = { equals: 'should be the same as', notEquals: 'should not be the same as', gt: 'should be more than', gte: 'should be at least', lt: 'should be less than', lte: 'should be at most', contains: 'should contain' };
// Which value a `total` rule names: "the last one", "the first one", or its label.
function whichIndex(r, count) {
  if (r.which === 'first') return 0;
  if (r.which === 'last' || r.which == null) return count - 1;
  return Math.min(count - 1, placeOf(r.which));
}
function whichWords(r, spec) {
  if (listIsEach(spec)) return eachLabel(spec, whichIndex(r, spec.each.length));
  return r.which === 'first' ? 'the first one' : r.which === 'last' || r.which == null ? 'the last one' : `the ${ordinalWord(placeOf(r.which) + 1)}`;
}

// Whether one rule holds for the items, and what was there instead: { passed, actual }.
// `items`: [{ text, where: [text…] }] from readListItems, every page together.
export function evaluateListRule(rule, items, spec) {
  const r = rule || {};
  const list = items || [];
  const texts = list.map(i => i.text);
  const empty = 'the list is empty';
  const how = { dateOrder: r.dateOrder, matchCase: r.matchCase === true };
  // What the rule itself cannot be judged by (an empty variable) fails it whatever the items are; an
  // empty list stays "none of them does".
  const unsaid = r.kind === 'row' ? emptiedReason(r.where) || emptiedReason(r) : emptiedReason(r);
  if (unsaid && !(r.kind === 'none' && list.length === 0)) return { passed: false, actual: unsaid };
  if (r.kind === 'count') {
    const n = expectedNumber(r.value), have = list.length;
    if (n == null) return { passed: false, actual: emptiedBy(r) ? emptiedNote(emptiedBy(r)) : notANumber(r.value) };
    const passed = r.op === 'gte' ? have >= n : r.op === 'lte' ? have <= n : have === n;
    return { passed, actual: `there ${have === 1 ? 'is' : 'are'} ${have}` };
  }
  if (r.kind === 'none') {
    const results = texts.map(t => compareValue(r.op, t, r.value, how));
    const at = results.findIndex(c => c.passed);
    if (at !== -1) {
      const more = results.filter(c => c.passed).length - 1;
      return { passed: false, actual: `the ${ordinalWord(at + 1)} is ${quote(texts[at])}${more > 0 ? `, and ${more} more` : ''}` };
    }
    if (!list.length) return { passed: true, actual: empty };
    // "None does" is known only of what could be compared: not when the rule's own value or pattern
    // is no such thing, nor when no item at all reads as a number or a date. Some that do not ("Sold
    // out" among prices) are said.
    const unread = results.filter(c => c.unread).length, broken = results.find(c => c.note && !c.unread);
    if (broken || unread === list.length) return { passed: false, actual: (broken || results[0]).note };
    return { passed: true, actual: `none of the ${list.length} does${unread ? ` (${unread} could not be compared: ${results.find(c => c.unread).note})` : ''}` };
  }
  if (list.length === 0) return { passed: false, actual: empty };
  if (r.kind === 'sorted') {
    const by = r.by === 'number' || r.by === 'date' || r.by === 'code' ? r.by : 'text';
    const keys = texts.map(t => sortKey(t, by, r.dateOrder));
    const unread = keys.findIndex(k => k == null);
    if (unread !== -1) return { passed: false, actual: `the ${ordinalWord(unread + 1)}, ${quote(texts[unread])}, does not read as a ${by}` };
    const want = r.direction === 'desc' ? 1 : -1;   // the sign compare(a, b) may have for a before b
    for (let i = 1; i < keys.length; i++) {
      const c = compareKeys(keys[i - 1], keys[i], by);
      if (c !== 0 && c !== want) return { passed: false, actual: `${quote(texts[i - 1], 40)} (${ordinalWord(i)}) comes before ${quote(texts[i], 40)} (${ordinalWord(i + 1)})` };
    }
    return { passed: true, actual: `all ${list.length} are in order` };
  }
  if (r.kind === 'every') {
    const results = texts.map(t => compareValue(r.op, t, r.value, how));
    const at = results.findIndex(c => !c.passed);
    if (at === -1) return { passed: true, actual: `all ${list.length} do` };
    const more = results.filter(c => !c.passed).length - 1;
    // What is wrong with the rule itself is not wrong with so many items.
    if (results[at].note && !results[at].unread) return { passed: false, actual: results[at].note };
    return { passed: false, actual: `${results[at].note || `the ${ordinalWord(at + 1)} is ${quote(texts[at])}`}${more > 0 ? `, and ${more} more` : ''}` };
  }
  if (r.kind === 'some') {
    const results = texts.map(t => compareValue(r.op, t, r.value, how)), broken = results.find(c => c.note && !c.unread);
    const at = results.findIndex(c => c.passed);
    return at === -1 ? { passed: false, actual: broken ? broken.note : `none of the ${list.length} does` } : { passed: true, actual: `the ${ordinalWord(at + 1)} does` };
  }
  if (r.kind === 'unique') {
    const seen = new Map();
    for (let i = 0; i < texts.length; i++) {
      const key = texts[i];
      if (seen.has(key)) return { passed: false, actual: `${quote(key)} is there twice (${ordinalWord(seen.get(key) + 1)} and ${ordinalWord(i + 1)})` };
      seen.set(key, i);
    }
    return { passed: true, actual: `all ${list.length} differ` };
  }
  if (r.kind === 'row') {
    const w = r.where || {};
    const index = whereSelectorsOf(spec && spec.rules).indexOf(w.selector);
    const rows = list.filter(i => { const key = i.where ? i.where[index] : null; return key != null && compareValue(w.op || 'equals', key, w.value).passed; });
    if (rows.length === 0) return { passed: false, actual: `no row where ${w.label || 'it'} ${opWords(w.op || 'equals', w.value)} among ${list.length}` };
    const bad = rows.map(i => ({ i, c: compareValue(r.op, i.text, r.value, { dateOrder: r.dateOrder }) })).find(x => !x.c.passed);
    if (!bad) return { passed: true, actual: rows.length === 1 ? `it reads ${quote(rows[0].text)}` : `all ${rows.length} such rows do` };
    return { passed: false, actual: bad.c.note || (bad.i.text === '' ? 'it is empty' : `it reads ${quote(bad.i.text)}`) };
  }
  // Rules that read the values as numbers: which one does not, said once.
  const numbers = () => {
    const ns = texts.map(t => parseNumber(t));
    const bad = ns.findIndex(n => n == null);
    return bad === -1 ? { ns } : { unread: `${listIsEach(spec) ? eachLabel(spec, bad) : `the ${ordinalWord(bad + 1)}`}, ${quote(texts[bad])}, does not read as a number` };
  };
  if (r.kind === 'sequence') {
    const { ns, unread } = numbers();
    if (unread) return { passed: false, actual: unread };
    const step = stepOf(r);
    for (let i = 1; i < ns.length; i++) {
      if (!sameNumber(ns[i], addNumbers(ns[i - 1], step))) return { passed: false, actual: `after ${quote(texts[i - 1], 30)} (${ordinalWord(i)}) comes ${quote(texts[i], 30)}, not ${showNumber(addNumbers(ns[i - 1], step))}` };
    }
    return { passed: true, actual: `all ${list.length} follow one another` };
  }
  if (r.kind === 'exact') {
    const want = (Array.isArray(r.values) ? r.values : []).map(v => collapse(v));
    const have = texts.map(t => collapse(t));
    const at = want.findIndex((w, i) => have[i] !== w);
    if (at === -1 && have.length === want.length) return { passed: true, actual: `all ${want.length} read as expected` };
    if (at === -1) return { passed: false, actual: `there ${have.length === 1 ? 'is' : 'are'} ${have.length}, and the ${ordinalWord(want.length + 1)} is ${quote(have[want.length])}` };
    return { passed: false, actual: at < have.length ? `the ${ordinalWord(at + 1)} is ${quote(have[at])}, not ${quote(want[at])}` : `there ${have.length === 1 ? 'is' : 'are'} only ${have.length}, so ${quote(want[at])} is missing` };
  }
  if (r.kind === 'same') {
    const first = collapse(texts[0]);
    const at = texts.findIndex(t => collapse(t) !== first);
    return at === -1 ? { passed: true, actual: `all ${list.length} read ${quote(first)}` } : { passed: false, actual: `the ${ordinalWord(at + 1)} is ${quote(texts[at])} and the first is ${quote(first)}` };
  }
  if (r.kind === 'sum') {
    const { ns, unread } = numbers();
    if (unread) return { passed: false, actual: unread };
    const want = expectedNumber(r.value);
    if (want == null) return { passed: false, actual: emptiedBy(r) ? emptiedNote(emptiedBy(r)) : notANumber(r.value) };
    // Added up as the decimals they are written as (valueCompare.js addNumbers): two numbers are
    // the same only when they are, so the sum must not carry what binary arithmetic leaves behind.
    const sum = ns.reduce((a, b) => addNumbers(a, b), 0);
    const passed = r.op === 'gte' ? sum > want || sameNumber(sum, want) : r.op === 'lte' ? sum < want || sameNumber(sum, want) : sameNumber(sum, want);
    return { passed, actual: `they add up to ${showNumber(sum)}` };
  }
  if (r.kind === 'total') {
    const { ns, unread } = numbers();
    if (unread) return { passed: false, actual: unread };
    if (ns.length < 2) return { passed: false, actual: 'there is only one value' };
    const at = whichIndex(r, ns.length);
    const others = ns.reduce((a, b, i) => (i === at ? a : addNumbers(a, b)), 0);
    return { passed: sameNumber(ns[at], others), actual: `it is ${showNumber(ns[at])} and the others add up to ${showNumber(others)}` };
  }
  if (r.kind === 'pair') {
    const a = placeOf(r.a), b = placeOf(r.b);
    if (a >= texts.length || b >= texts.length) return { passed: false, actual: `there ${texts.length === 1 ? 'is' : 'are'} only ${texts.length}` };
    const by = r.by === 'date' || r.by === 'text' ? r.by : r.op === 'contains' ? 'text' : 'number';
    const both = `${eachLabel(spec, a)} is ${quote(texts[a], 30)} and ${eachLabel(spec, b)} is ${quote(texts[b], 30)}`;
    if (by === 'text') {
      const x = collapse(texts[a]), y = collapse(texts[b]);
      return { passed: r.op === 'contains' ? x.includes(y) : r.op === 'notEquals' ? x !== y : x === y, actual: both };
    }
    const x = by === 'date' ? parseDate(texts[a], r.dateOrder) : parseNumber(texts[a]);
    const y = by === 'date' ? parseDate(texts[b], r.dateOrder) : parseNumber(texts[b]);
    if (x == null || y == null) return { passed: false, actual: `${eachLabel(spec, x == null ? a : b)}, ${quote(texts[x == null ? a : b])}, does not read as a ${by}` };
    const c = by === 'date' ? compareDates(x, y) : (sameNumber(x, y) ? 0 : x < y ? -1 : 1);
    const passed = r.op === 'equals' ? c === 0 : r.op === 'notEquals' ? c !== 0 : r.op === 'gt' ? c > 0 : r.op === 'gte' ? c >= 0 : r.op === 'lt' ? c < 0 : c <= 0;
    return { passed, actual: both };
  }
  return { passed: false, actual: 'this rule is not understood' };
}

export function evaluateListRules(spec, items) {
  return (spec.rules || []).map(rule => ({ rule: rule.where ? { ...unmarked(rule), where: unmarked(rule.where) } : unmarked(rule), words: listRuleWords(rule, spec), ...evaluateListRule(rule, items, spec) }));
}

// What a missed rule reads like, with what was there instead.
export function listRuleFailure(rule, actual, spec) {
  const r = rule || {};
  const what = spec && spec.part && spec.part.label ? spec.part.label : null;
  if (r.kind === 'sorted') return `should be sorted ${orderWords(r.by, r.direction)}, but ${actual}`;
  if (r.kind === 'every') return readsLike(r) ? `every item should read like ${quote(r.like, 40)}, but ${actual}` : `every item ${opShould(r.op, r.value)}, but ${actual}`;
  if (r.kind === 'none') return `no item should ${noneWords(r.op, r.value)}, but ${actual}`;
  if (r.kind === 'some') return `at least one item ${opShould(r.op, r.value)}, but ${actual}`;
  if (r.kind === 'unique') return `no two should be the same, but ${actual}`;
  if (r.kind === 'count') return `there should be ${listRuleWords(r)}, but ${actual}`;
  if (r.kind === 'row') {
    const w = r.where || {};
    if (/^no row where /.test(actual)) return `there should be a row where ${w.label || 'it'} ${opWords(w.op || 'equals', w.value)}, but there is ${actual}`;
    return `in the row where ${w.label || 'it'} ${opWords(w.op || 'equals', w.value)}, ${what || 'it'} ${opShould(r.op, r.value)} (${actual})`;
  }
  if (r.kind === 'sequence') { const step = stepOf(r); return `should be in sequence, each ${showNumber(Math.abs(step))} ${step < 0 ? 'less' : 'more'} than the one before, but ${actual}`; }
  if (r.kind === 'exact') return `should read exactly as recorded, in the same order, but ${actual}`;
  if (r.kind === 'same') return `should all be the same, but ${actual}`;
  if (r.kind === 'sum') return `should add up to ${r.op === 'gte' ? 'at least ' : r.op === 'lte' ? 'at most ' : ''}${clipText(r.value, 40)}, but ${actual}`;
  if (r.kind === 'total') return `${whichWords(r, spec)} should be the sum of the others, but ${actual}`;
  if (r.kind === 'pair') return `${eachLabel(spec, placeOf(r.a))} ${PAIR_SHOULD[r.op] || 'should be'} ${eachLabel(spec, placeOf(r.b))}, but ${actual}`;
  return `a rule could not be checked (${actual})`;
}
// "no item should contain “x”", "no item should be more than 5".
function noneWords(op, value) {
  const words = opWords(op, value);
  if (words.startsWith('is ')) return `be ${words.slice(3)}`;
  if (words.startsWith('contains')) return `contain ${words.slice('contains '.length)}`;
  if (words.startsWith('does not contain')) return `lack ${words.slice('does not contain '.length)}`;
  if (words.startsWith('matches')) return `match ${words.slice('matches '.length)}`;
  return words;
}

// The failure sentence: `column “Price”: should be sorted low to high, but “$12.00” (3rd)
// comes before “$9.50” (4th)`.
export function listFailureMessage(target, results, spec) {
  const failed = (results || []).filter(r => !r.passed);
  // A sentence starts with a capital: “prices of the products” → “Prices of the products: …”.
  const name = String(target || 'The list');
  return `${name.charAt(0).toUpperCase() + name.slice(1)}: ${failed.map(r => listRuleFailure(r.rule, r.actual, spec)).join('; ')}`;
}

// What the run page is told: how much was looked at, and the first items as they read.
export function listSummary(items, pages) {
  const list = items || [];
  return { count: list.length, pages: pages || 1, sample: list.slice(0, 8).map(i => clipText(i.text, 60)) };
}
