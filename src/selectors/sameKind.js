// A step on something whose words are data ("Open details for The Lindenhof") is saved twice:
// by name, as ever, and by KIND: "the button whose label starts with “Open details for”, in the
// first card". A run looks for the one that was named; when the page shows others this time it
// takes the one of the same kind, and the step's own rule says whether that one is right.
//
//   K1  A selector of the kind stands on template facts only (records.js), never on words around
//       the list ("Hotels in New York" is as much data as the hotels).
//       What it sits in counts as well: a press lands on the words IN the button whose label
//       starts with “Open details for”, and those words alone are all data.
//   K2  It finds one element in an item, the recorded one among them, and nothing outside lists
//       built like this one. Several of them, on different facts, vote as the names do.
//       A kind that hangs on one thin fact (a class, a tag in a region) is none: the step stays strict.
//   K3  Which one: in the list counted from the last (a chat's newest answer), the same number in
//       it, else the first.
//   K4  A step that removes, pays or cancels is about this one only (`only`): the wrong one is worse
//       than a failed step. It says so by its label, its names in the code or its icon; one that
//       says nothing at all (a bare icon) counts as one. A person can say so of any step, on the platform.
//   K5  A thing that is one of a kind (the title of the panel a card opened) has a kind when its
//       words are data in a list seen in this recording. All around it may say the name as well
//      : then by a class around it and its place in the panel.
import { recordLists } from './records.js';
import { FINAL } from '../replay/kindUse.js';
import { findKindInPage } from '../replay/kindInPage.js';
import { factsOf } from './search.js';
import { normText, writtenClasses, TEST_ATTRS } from './landmarks.js';
import { matchesOf } from './uniquenessResolver.js';
import { xpathLiteral, xpathTag } from './strategies/xpathUtils.js';

const MAX = 5, BUDGET_MS = 100, NAMES = ['aria-label', 'title', 'alt'], SPOKEN = 160;
const letters = (s) => (s.match(/\p{L}/gu) || []).length;

// The words every one of them begins and ends with, whole words only.
export function pattern(values) {
  const all = values.map(v => v.split(' ')), first = all[0], min = Math.min(...all.map(w => w.length));
  let a = 0, b = 0;
  while (a < min && all.every(w => w[a] === first[a])) a++;
  while (b < min - a && all.every(w => w[w.length - 1 - b] === first[first.length - 1 - b])) b++;
  const start = first.slice(0, a).join(' '), end = b ? first.slice(-b).join(' ') : '';
  return letters(start) + letters(end) >= 3 ? { start: start && `${start} `, end: end && ` ${end}` } : null;
}
const patternPred = (v, p) => [p.start && `starts-with(${v}, ${xpathLiteral(p.start)})`, p.end && `contains(${v}, ${xpathLiteral(p.end)})`].filter(Boolean).join(' and ');
const spoken = (el) => { for (const n of NAMES) { const v = el.getAttribute(n); if (v && v.trim()) return [n, v.trim()]; } const t = normText(el); return t && t.length <= SPOKEN ? ['text', t] : null; };
const said = (el, from) => (from === 'text' ? normText(el) : (el.getAttribute(from) || '').replace(/\s+/g, ' ').trim());

// What was data in the lists of this recording: { add(el), has(text) }.
export function dataSeen() {
  const words = new Set();
  return {
    has: (t) => words.has(t),
    add(el) {
      for (const list of recordLists(el, Date.now() + 40)) for (const v of valuesOf(list).all) if (letters(v) >= 3) { if (words.size > 4000) words.clear(); words.add(v); }
    },
  };
}
// The texts and attributes that differ between the items: `all` of them, `mine` of this item.
function valuesOf(list) {
  const all = new Set(), mine = new Set(), maps = [...list.ways.values()], own = list.ways.get(list.item);
  for (const [way, e] of own) {
    const peers = maps.map(w => w.get(way)).filter(Boolean);
    const take = (read) => { const v = peers.map(read); if (new Set(v.filter(Boolean)).size > 1) { v.forEach(x => x && x.length <= 300 && all.add(x)); const m = read(e); if (m && m.length <= 300) mine.add(m); } };
    if (!e.firstElementChild || e.textContent.length <= 200) take(normText);
    for (const { name } of e.attributes) if (/^(?:aria-label|title|alt|href|src|id|for|name|value|data-.+)$/.test(name)) take(x => x.getAttribute(name) || '');
  }
  return { all, mine };
}

const mark = (e) => TEST_ATTRS.map(a => e.getAttribute(a)).find(Boolean) || writtenClasses(e)[0] || '';
const climb = (e, up) => { for (let i = 0; e && i < up; i++) e = e.parentElement; return e; };

// Selectors of the facts given that `fits` accepts, each standing on something the others do not.
function choose(tag, own, places, fits, until) {
  const ways = [];
  const twos = (l) => l.flatMap((a, i) => l.slice(i + 1).map(b => [a, b])), none = [[]], ones = (l) => l.map(f => [f]);
  for (const o of [...none, ...ones(own), ...twos(own)]) for (const w of [...none, ...ones(places), ...twos(places)]) if (o.length + w.length && !(w.length === 2 && w[0].depth === w[1].depth)) ways.push({ o, w, p: [...o, ...w].reduce((a, f) => a * f.p, o.length ? 1 : 0.55) });
  ways.sort((a, b) => (a.o.length + a.w.length) - (b.o.length + b.w.length) || b.p - a.p);
  const found = [], used = new Map();
  for (const { o, w, p } of ways) {
    // "A paragraph in the main part" says next to nothing.
    if (!o.length && w.every(f => /^in <|^in role=/.test(f.key))) continue;
    if (found.length >= 24 || Date.now() > until) break;
    const facts = [...o, ...w];
    if (found.some(x => x.facts.every(f => facts.includes(f)))) continue;
    const s = `//${[...[...w].sort((a, b) => b.depth - a.depth).map(f => f.step), `${tag}${o.map(f => `[${f.pred}]`).join('')}`].join('//')}`;
    if (fits(matchesOf(s))) found.push({ s, facts, p });
  }
  const out = [];
  while (out.length < MAX - 1 && found.length) {
    const worth = (x) => x.p / (1 + x.facts.reduce((n, f) => n + (used.get(f.key) || 0), 0));
    found.sort((a, b) => worth(b) - worth(a));
    const best = found.shift(); out.push(best.s); best.facts.forEach(f => used.set(f.key, (used.get(f.key) || 0) + 1));
  }
  return out;
}

// → null (nothing about it is data: the step stays as it is), or what a run needs to find
// another of its kind: { of, selectors, where, up, names, reads, name, nameAt, item }.
export function sameKind(el, locators = [], { seen = null, acts = false } = {}) {
  try {
    if (!el || !el.isConnected || el.getRootNode() !== el.ownerDocument) return null;
    const until = Date.now() + BUDGET_MS, words = spoken(el);
    const kind = inList(el, until) || alone(el, words, seen, until);
    if (!kind || !kind.selectors.length) return null;
    const { data, does, ...out } = kind;
    if (acts && (new RegExp(`\\b(?:${FINAL})\\b`, 'i').test(does || '') || findKindInPage({ ask: el, final: FINAL }))) out.only = true;
    if (out.only && !out.item && !out.name) { const v = [...data].find(t => t.length <= 100 && /[\p{L}\p{N}]/u.test(t) && climb(el, Math.max(0, out.up - 1)).textContent.includes(t)); if (v) out.item = v; }
    out.of = locators[0] || null;   // the selectors this was made for: with others it says nothing
    // The words of the data that the step's own selectors stand on: those selectors name it.
    out.names = [...data].flatMap(v => { const cut = v.slice(0, 40).replace(/\s\S*$/, ''); return v.length > 40 && cut.length >= 12 ? [v, cut] : [v]; }).filter(v => v.length >= 2 && locators.some(l => l.includes(v))).slice(0, 12);
    return out;
  } catch { return null; }
}

function inList(el, until) {
  for (const list of recordLists(el, until)) {
    if (Date.now() > until) return null;   // a person is clicking: the step stays as it always was
    const { item, ways, way } = list, { mine } = valuesOf(list);
    if (!mine.size) continue;
    const peers = [...ways.values()].map(w => w.get(way)).filter(Boolean), share = (f, among = peers) => among.filter(e => { try { return e && f(e); } catch { return false; } }).length / among.length;
    if (peers.length < 2) continue;
    // How it is made may be missing on a few of them (a card without its badge); words and
    // addresses that only most of them have are data that happens to repeat ("Gasoline").
    const making = (f) => /(?:^|\bin )(?:class|data-[\w-]+|role|type)=|^nothing in it$/.test(f.key), most = (f) => share(f.fits) >= (making(f) ? 0.6 : 1);
    const { own, places } = factsOf(el), fixed = own.filter(f => most(f.fits)), words = spoken(el);
    let reads = null;
    for (const from of [...NAMES, 'text']) {
      const v = peers.map(e => said(e, from)).filter(Boolean);
      if (v.length < 2 || !said(el, from) || (from === 'text' && v.some(t => t.length > SPOKEN))) continue;
      if (new Set(v).size === 1) { if (words && words[0] === from) reads = { from, is: v[0] }; continue; }
      const p = pattern(v);
      if (!p) continue;
      const value = from === 'text' ? 'normalize-space(.)' : `@${from}`;
      fixed.push({ key: `${from} like`, pred: patternPred(value, p), p: 0.8 });
      if (words && words[0] === from) reads = { from, ...p };
    }
    const up = (() => { let n = 0, e = el; while (e !== item) { e = e.parentElement; n++; } return n + 1; })();
    const itemMark = mark(item);
    // A box in the item, or the item itself: the others must have it too. One around the list: not
    // the name of an item in a list further out.
    const outer = recordLists(list.item.parentElement, until).flatMap(l => [...valuesOf(l).mine]);
    const boxes = places.filter(f => {
      if (f.item || !f.box || /^in text=/.test(f.key)) return false;
      if (item.contains(f.box)) { let d = 0; for (let e = el; e !== f.box; e = e.parentElement) d++; return share((e) => { const b = climb(e, d); return b && f.fits(b); }) >= 0.6; }
      // "answer-3", with an answer-2 beside it: a number, not a name.
      const [, at, v] = /^in ([\w-]+)=(.*)$/.exec(f.key) || [];
      if (v && /\d/.test(v) && [...f.box.parentElement.children].some(x => x !== f.box && x.getAttribute(at) && x.getAttribute(at) !== v)) return false;
      return ![...mine, ...outer].some(x => x.length > 2 && f.key.includes(x));
    });
    for (let box = el.parentElement, d = 1; box && item.contains(box); box = box.parentElement, d++) for (const from of NAMES) {
      const v = said(box, from) ? peers.map(e => climb(e, d)).map(b => (b ? said(b, from) : '')) : [];
      const p = v.length > 1 && v.every(Boolean) && new Set(v).size > 1 ? pattern(v) : null;
      if (p) boxes.push({ key: `in ${from} like`, box, depth: d - 1, step: `${xpathTag(box)}[${patternPred(`@${from}`, p)}]`, p: 0.8 * Math.max(0.7, 1 - d * 0.02) });
    }
    const like = (list_) => (box) => box && box.parentElement && box.localName === item.localName && (list_.contains(box.parentElement) || mark(box) === itemMark);
    const fits = (found) => { if (!found.includes(el) || found.length < 2 || found.length > 400) return false; const items = new Set(); for (const e of found) { const box = climb(e, up - 1); if (items.has(box) || !like(item.parentElement)(box)) return false; items.add(box); } return true; };
    const selectors = choose(xpathTag(el), fixed, boxes, fits, until);
    // How an item is made: the last to be asked, and the only one that knows a thing without a name.
    const down = way.replace(/([a-zA-Z][\w-]*?)(\d+)(?=\/|$)/g, (m, t, n) => `${/^h[1-6]$/.test(`${t}${n}`.slice(0, 2)) && /^h$/.test(t) ? `h${n[0]}[${n.slice(1)}]` : `${t}[${n}]`}`);
    for (const f of factsOf(item).own.filter(f => !/^text=|^href=|^alt=/.test(f.key) && [...ways.keys()].filter(e => { try { return f.fits(e); } catch { return false; } }).length >= ways.size * 0.6).slice(0, 2)) { const s = `//${xpathTag(item)}[${f.pred}]${down}`; if (fits(matchesOf(s))) { selectors.push(s); break; } }
    // An item that is a plain box says nothing of itself; a row or a line of a list does.
    if (!selectors.length && /^(?:tr|li|article|dd|section)$/.test(item.localName)) for (const f of boxes.filter(x => !item.contains(x.box) && !/^in <|^in role=/.test(x.key))) { const s = `//${f.step}//${xpathTag(item)}${down}`; if (fits(matchesOf(s))) { selectors.push(s); break; } }
    if (!selectors.length && item.closest('table') && document.querySelectorAll('table').length === 1) { const s = `//table//tr${down}`; if (fits(matchesOf(s))) selectors.push(s); }
    // One class and nothing else is no kind: most paragraphs of a page may have it.
    if (selectors.length < 2 && /^\/\/[\w*-]+\[contains\(concat\([^\]]*\]$/.test(selectors[0])) continue;
    // Where it stands among what each selector finds: one sees this list, another all like it.
    const where = selectors.map((x) => {
      const lists = []; for (const e of matchesOf(x)) { const l = climb(e, up), have = lists.find(y => y.l === l); if (have) have.e.push(e); else lists.push({ l, e: [e] }); }
      const which = lists.findIndex(y => y.e.includes(el));
      return { at: lists[which].e.indexOf(el), fromEnd: lists.length - 1 - which, lists: lists.length };
    });
    // What a press here does: the words all such buttons have, also when the press lands on a word in one.
    const pressed = el.closest('button, a[href], [role="button"], [role="menuitem"], [role="link"]'), from = pressed && item.contains(pressed) && spoken(pressed);
    const lifted = (() => { let n = 0; for (let e = el; pressed && e && e !== pressed; e = e.parentElement) n++; return n; })();
    const all = from ? peers.map(e => climb(e, lifted)).map(b => (b ? said(b, from[0]) : '')).filter(Boolean) : [], same = all.length > 1 && (new Set(all).size === 1 ? { start: all[0], end: '' } : pattern(all));
    return { selectors, where, up, reads, does: same ? `${same.start} ${same.end}` : '', ...nameIn(item, mine, el), data: mine };
  }
  return null;
}
// The item's own name, for a person: its heading or link before any other of its words; and the way to it.
function nameIn(item, mine, el) {
  const good = (e) => { const t = normText(e); return mine.has(t) && letters(t) >= 3 && t.length <= 100; };
  const all = [...item.querySelectorAll('h1,h2,h3,h4,h5,h6,a,strong,b,th,td,span,div,p')].filter(good);
  const e = good(el) ? el : all.find(x => /^H\d$/.test(x.tagName)) || all.find(x => /^(A|STRONG|B|TH)$/.test(x.tagName)) || all[0];
  if (!e) return { name: null };
  const way = []; for (let x = e; x !== item && x; x = x.parentElement) way.unshift([...x.parentElement.children].indexOf(x));
  // What the item is called, apart from the words of the thing itself: a price is another one tomorrow, in the same row.
  // A heading, else what stands first; when that is the thing itself, its own words are the name.
  const own = (x) => x === el || el.contains(x) || x.contains(el), rest = all.filter(x => !own(x)), words = all.filter(x => x === el || !x.contains(el)), first = words.length > 0 && own(words[0]);
  const called = rest.find(x => /^H\d$/.test(x.tagName)) || (first ? null : rest.find(x => /^(A|STRONG|B|TH)$/.test(x.tagName)) || rest[0]);
  return { name: normText(e), nameAt: way, ...(called ? { item: normText(called) } : {}) };
}

function alone(el, words, seen, until) {
  if (!words) return null;
  const mine = new Set([...NAMES.map(n => said(el, n)), normText(el)].filter(v => v && v.length <= 300 && letters(v) >= 3 && isData(v, el, seen, until)));
  if (!mine.size) return null;
  const { own, places } = factsOf(el), text = [...mine];
  const clean = (f) => !text.some(v => f.key.includes(v)) && !/^(?:in )?(?:text|href|alt)=/.test(f.key);
  // The class of a box around it: often all that says "title" where every word is the name.
  for (let box = el.parentElement, d = 0; box && box !== document.body && d < 4; box = box.parentElement, d++) for (const c of writtenClasses(box).slice(0, 2)) places.push({ key: `in class=${c}`, box, depth: d, step: `${xpathTag(box)}[contains(concat(' ', normalize-space(@class), ' '), ${xpathLiteral(` ${c} `)})]`, p: 0.5 * (1 - d * 0.05) });
  const only = (found) => found.length === 1 && found[0] === el;
  const selectors = choose(xpathTag(el), own.filter(clean), places.filter(f => clean(f) && !f.item), only, until);
  // Its place in the panel it is in: another card opens the same panel.
  const panel = el.closest('[role="dialog"], dialog');
  if (panel && panel !== el && selectors.length < MAX) {
    let way = ''; for (let e = el; e !== panel; e = e.parentElement) way = `/${xpathTag(e)}[${[...e.parentElement.children].filter(x => x.localName === e.localName).indexOf(e) + 1}]${way}`;
    const s = `//${xpathTag(panel)}${panel.getAttribute('role') === 'dialog' ? "[@role='dialog']" : ''}${way}`;
    if (only(matchesOf(s))) selectors.push(s);
  }
  return { selectors, where: selectors.map(() => ({ at: 0, fromEnd: 0, lists: 1 })), up: 0, reads: null, name: text[0].slice(0, 100), data: mine };
}
// Data in a list that is on the page now, or was when an earlier step was recorded.
function isData(text, el, seen, until) {
  if (seen && seen.has(text)) return true;
  const w = document.createTreeWalker(document.body, 4); let left = 12;
  while (left && w.nextNode()) {
    const e = w.currentNode.parentElement;
    if (!e || el.contains(e) || e.contains(el) || !w.currentNode.data.includes(text.slice(0, 20)) || normText(e) !== text) continue;
    left--;
    if (Date.now() > until) return false;
    if (recordLists(e, until).some(l => valuesOf(l).mine.has(text))) return true;
  }
  return false;
}
