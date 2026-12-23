// How the selectors of a step are chosen: a search over FACTS, not a list of recipes.
//
// The old way tried twelve recipes one after another. When a recipe matched two elements it
// gave up on it and wrote one path for all of them, so an element with a twin (a second send
// button waiting out of sight, a card repeated ten times) was saved with two selectors that
// both hung on its position. Steps with few selectors failed four times as often as steps with
// seven (production, 45 days to 2026-12-23).
//
//   1. Facts. Everything that says something about the element: its test attribute, id, name,
//      label, words, address, classes a person wrote; and about where it is: the named parts
//      around it, the row it sits in, the heading above it. Each has a chance to still be true
//      after the site's next change (`p`). What a build or a render makes up is no fact.
//   2. Conflicts. A fact that fits several elements is joined with another, then with where
//      the element is, until ONE element fits. Never more facts than needed: each is one more
//      thing that can change.
//   3. The set. Not the best few selectors, which all hang on the same test attribute, but the
//      few that together are most likely to leave one, better two, that still work: each next
//      one is chosen for the changes the ones before it would not survive.
//
// Which elements a fact fits is counted here on the page's own elements; the selector that
// comes out is asked of the page once more before it is kept.
import { xpathLiteral, xpathTag } from './strategies/xpathUtils.js';
import { looksGenerated, looksGeneratedClass, looksIndexed, normText as textOf, headingText, writtenClasses, TEST_ATTRS } from './landmarks.js';
import { matchesOf, resolvesTo } from './uniquenessResolver.js';

const MAX_OWN = 9, MAX_PLACES = 10, MAX_DEPTH = 14, MAX_FOUND = 60, WORLDS = 192;
// A person is clicking: past this the search goes with what it has.
const BUDGET_MS = 150;
const TEXT_MAX = 60, TEST_NAME = /^data-(?:[a-z]+-)*(?:test|tests|testid|qa|cy|e2e|automation|autotest|pw)(?:-?id|-[a-z]+)?$/;
// Attributes that say what state a thing is in, not which thing it is.
const STATE = /^data-(?:state|active|selected|open|closed|checked|disabled|index|idx|key|count|loaded|loading|focus|hover|visible|highlighted|orientation|side|align|value|v-|react|ember|ng|radix|headlessui|reach|styled|emotion|sentry|track|analytics|gtm|ga|ad|turbo|hydro|view-component|ph|dd|hj)/;
const written = (v) => !!v && !looksGenerated(v) && !(/^\S+$/.test(v) && looksGeneratedClass(v));
const eq = (attr, v) => `@${attr}=${xpathLiteral(v)}`;
const hasDigits = (s) => /\d/.test(s);
const wordy = (t) => /\p{L}{2,}/u.test(t);

// One look at the page per element asked about: every text is read once.
let texts = null, leaves = null;
function normText(el) { if (!texts) return textOf(el); let t = texts.get(el); if (t === undefined) { t = textOf(el); texts.set(el, t); } return t; }
// The elements whose own words are `text`: `.//*[normalize-space(.)='…']` asked the cheap way.
function reading(text) {
  if (!leaves) {
    leaves = new Map();
    const w = document.createTreeWalker(document.body, 4);
    while (w.nextNode()) { const e = w.currentNode.parentElement; if (!e || /^(SCRIPT|STYLE)$/.test(e.tagName) || !/\S/.test(w.currentNode.data) || w.currentNode.data.length > 400) continue; const t = normText(e); if (t && t.length <= 140) { const l = leaves.get(t); if (!l) leaves.set(t, [e]); else if (l[l.length - 1] !== e) l.push(e); } }
  }
  return leaves.get(text) || [];
}
// XPath's normalize-space leaves a non-breaking space as it is ("Fat\u00a0(g)"); a person reads a space.
const wordsAt = (e, start = false) => {
  const t = normText(e), raw = /\u00a0/.test(e.textContent), all = raw ? "normalize-space(translate(., '\u00a0', ' '))" : 'normalize-space(.)';
  return start ? `starts-with(${all}, ${xpathLiteral(start)})` : `${all}=${xpathLiteral(t)}`;
};
const holds = (e, text) => reading(text).some(x => e.contains(x));

const shown = (el) => { try { const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'none') return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; } catch { return true; } };

// What an attribute says of an element. `key` names the thing that would have to change for
// the fact to stop being true: facts with the same key fall together.
function attributeFacts(el, own) {
  const out = [];
  const add = (key, pred, p, fits, css = null) => out.push({ key, pred, p, fits, css });
  const attr = (name, p) => { const v = el.getAttribute(name); if (v && v.length <= 100 && written(v)) add(`${name}=${v}`, eq(name, v), looksIndexed(v) ? p * 0.7 : p, (e) => e.getAttribute(name) === v, name === 'id' ? `#${CSS.escape(v)}` : `[${name}="${name.startsWith('data-') ? v.replace(/(["\\])/g, '\\$1') : CSS.escape(v)}"]`); };
  for (const a of Array.from(el.attributes || [])) {
    const name = a.name.toLowerCase();
    if (!name.startsWith('data-')) continue;
    if (TEST_ATTRS.includes(name) || TEST_NAME.test(name)) attr(name, 0.95);
    else if (own && !STATE.test(name) && a.value.length <= 40 && /[a-z]{3}/i.test(a.value)) attr(name, 0.6);
  }
  attr('id', 0.85); attr('name', 0.85); attr('aria-label', 0.8);
  if (!own) { const role = el.getAttribute('role'); if (role && !/^(presentation|none|group|generic)$/.test(role)) add(`role=${role}`, eq('role', role), 0.8, (e) => e.getAttribute('role') === role); return out; }
  attr('placeholder', 0.75); attr('title', 0.7); attr('alt', 0.7); attr('for', 0.7); attr('autocomplete', 0.7);
  const href = el.getAttribute('href');
  if (href && href !== '#' && !/^javascript:/i.test(href) && href.length < 120) {
    const path = href.split(/[?#]/)[0];
    if (path === href) add(`href=${href}`, eq('href', href), hasDigits(href) ? 0.5 : 0.65, (e) => e.getAttribute('href') === href);
    else if (path.length > 1) add(`href=${path}`, `starts-with(@href, ${xpathLiteral(path)})`, 0.55, (e) => (e.getAttribute('href') || '').startsWith(path));
  }
  if (el.tagName === 'INPUT' && /^(submit|button|reset)$/i.test(el.type)) attr('value', 0.7);
  for (const name of ['type', 'role']) { const v = el.getAttribute(name); if (v) add(`${name}=${v}`, eq(name, v), 0.6, (e) => e.getAttribute(name) === v); }   // it stays, but others of its kind come
  for (const c of writtenClasses(el).slice(0, 4)) add(`class=${c}`, `contains(concat(' ', normalize-space(@class), ' '), ${xpathLiteral(` ${c} `)})`, 0.5, (e) => e.classList.contains(c), `${el.localName}.${CSS.escape(c)}`);
  return out;
}

function ownFacts(el) {
  const out = attributeFacts(el, true);
  // The words on it. A box of many things is not named by all their words together.
  const text = /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) ? '' : normText(el);
  if (text && text.length <= TEXT_MAX && el.children.length <= 4) out.push({ key: `text=${text}`, pred: wordsAt(el), p: hasDigits(text) ? 0.4 : 0.7, fits: (e) => normText(e) === text });
  else if (text && text.length <= 600 && el.children.length <= 4) { const start = text.slice(0, 40).replace(/\s\S*$/, ''); if (start.length >= 12) out.push({ key: `text=${text}`, pred: wordsAt(el, start), p: hasDigits(start) ? 0.4 : 0.62, fits: (e) => normText(e).startsWith(start) }); }
  // A picture or icon that is all there is on it.
  if (!text) { const pic = el.querySelector('img[alt], [aria-label]'), name = pic && (pic.getAttribute('alt') || pic.getAttribute('aria-label')); if (name && name.length <= 80) { const at = pic.getAttribute('alt') ? 'alt' : 'aria-label'; out.push({ key: `${at}=${name}`, pred: `.//*[${eq(at, name)}]`, p: 0.65, fits: (e) => Array.from(e.querySelectorAll(`[${at}]`)).some(x => x.getAttribute(at) === name) }); } }
  if (/^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(el.tagName) && el.id) {
    const label = Array.from(document.querySelectorAll('label[for]')).find(l => l.getAttribute('for') === el.id), t = label ? normText(label) : '';
    if (t && t.length <= 80) out.push({ key: `label=${t}`, pred: `@id=//label[normalize-space(.)=${xpathLiteral(t)}]/@for`, p: 0.8, fits: (e) => !!e.id && Array.from(document.querySelectorAll('label[for]')).some(l => l.getAttribute('for') === e.id && normText(l) === t) });
  }
  // An item of a list is known by what is in it and in no other (its headline, its link).
  if (el.children.length) for (const f of itemFacts(el, null).slice(0, 2)) out.push(f);
  // The words of a box are the words of the box in it too: the innermost one.
  else if (el.parentElement && el.parentElement.closest(el.tagName)) out.push({ key: 'nothing in it', pred: 'not(*)', p: 0.75, fits: (e) => !e.children.length });
  return out.sort((a, b) => b.p - a.p).slice(0, MAX_OWN);
}

// What tells an item from the others like it beside it (a row, a card, a line of a list): words
// in it, or the address of its link or picture, that none of the others has. Not what the
// element itself says, nor what an earlier step made appear there.
const ITEM = /^(tr|li|article|section|div|a|label|option|dl|fieldset|details|tbody|ul|ol)$/, ROWS = /^(row|listitem|option|treeitem|menuitem|article|gridcell|tab|tabpanel|region)$/;
const VOLATILE = '[aria-live], [role="status"], [role="alert"], [role="log"], [role="timer"], [role="progressbar"], output, select, datalist, script, style, template';
const NAMING = 'h1, h2, h3, h4, h5, h6, label, legend, th, caption, summary, dt, button, a, strong, b, [role="rowheader"], [role="heading"]';
function itemFacts(a, el) {
  const parent = a.parentElement;
  if (!parent || parent.children.length > 400 || !(ITEM.test(a.tagName.toLowerCase()) || ROWS.test(a.getAttribute('role') || ''))) return [];
  const beside = Array.from(parent.children).filter(c => c !== a && c.tagName === a.tagName);
  if (!beside.length) return [];
  const inside = a.getElementsByTagName('*');
  if (inside.length > 300) return [];
  const out = [], seen = new Set(), others = beside.map(normText);
  for (const c of inside) {
    if (el && (c === el || el.contains(c) || c.contains(el))) continue;
    const words = c.children.length ? '' : normText(c);
    if (words && words.length <= 120 && wordy(words) && !seen.has(words) && !c.closest(VOLATILE)) {
      seen.add(words);
      const q = wordsAt(c), naming = !!c.closest(NAMING);
      if (!others.some(o => o.includes(words))) out.push({ key: `text=${words}`, pred: `.//*[${q}] or ${q}`, p: (naming ? 0.68 : 0.52) * (hasDigits(words) ? 0.65 : 1), fits: (e) => holds(e, words), by: `*[${q}]`, all: () => reading(words) });
    }
    for (const at of ['href', 'alt']) {
      const v = c.getAttribute(at);
      if (!v || v === '#' || v.length > 200 || seen.has(at + v) || /[?&]|^javascript:|^data:/i.test(v) || (at === 'alt' && !wordy(v))) continue;
      seen.add(at + v);
      const same = `${at === 'href' ? 'a' : 'img'}[${at}]`, has = (e) => Array.from(e.querySelectorAll(same)).some(x => x.getAttribute(at) === v);
      if (c.matches(same) && !beside.some(has)) out.push({ key: `${at}=${v}`, pred: `.//${at === 'href' ? 'a' : 'img'}[${eq(at, v)}]`, p: hasDigits(v) ? 0.5 : 0.6, fits: has, by: `${at === 'href' ? 'a' : 'img'}[${eq(at, v)}]`, all: () => Array.from(document.querySelectorAll(same)).filter(x => x.getAttribute(at) === v) });
    }
  }
  return out.sort((x, y) => y.p - x.p).slice(0, 3);
}

// Where the element is: facts of what it sits in, nearest first.
const REGION = /^(main|nav|header|footer|aside|form|dialog|table|fieldset)$/;
function placeFacts(el) {
  const out = [];
  let depth = 0;
  for (let a = el.parentElement; a && a !== document.body && a !== document.documentElement && depth < MAX_DEPTH; a = a.parentElement, depth++) {
    const tag = xpathTag(a), near = Math.max(0.7, 1 - depth * 0.02);
    const add = (f) => out.push({ key: `in ${f.key}`, item: f.item, box: a, by: f.by, all: f.all, depth, step: `${tag}[${f.pred}]`, p: f.p * near, fits: (e) => e.tagName === a.tagName && f.fits(e) });
    for (const f of attributeFacts(a, false).slice(0, 2)) add(f);
    for (const f of itemFacts(a, el)) add({ ...f, item: true });
    const heading = headingText(a);
    if (heading) add({ key: `text=${heading.text}`, pred: `.//${heading.tag}[${wordsAt(heading.el)}]`, p: 0.68, fits: (e) => reading(heading.text).some(h => e.contains(h)) });
    if (REGION.test(tag)) out.push({ key: `in <${tag}>`, box: a, depth, step: tag, p: 0.85 * near, fits: (e) => e.tagName === a.tagName });
  }
  // The surest of them, and always the nearest one of each kind that has a name.
  const best = out.map((f, i) => ({ ...f, i })).sort((x, y) => y.p - x.p || x.i - y.i);
  const items = best.filter(f => f.item).sort((x, y) => x.i - y.i).slice(0, 5), named = best.filter(f => !f.item).slice(0, MAX_PLACES - Math.min(5, items.length));
  return [...named, ...items].sort((x, y) => y.p - x.p);
}

// Every way to say this one element with as few facts as it takes.
function findUnique(el) {
  const tag = xpathTag(el);
  const all = Array.from(document.getElementsByTagName(el.tagName)).filter(e => e !== el);
  const own = ownFacts(el), places = placeFacts(el);
  const memo = new Map();
  const others = (f) => { if (!f.others) f.others = new Set(all.filter(e => { try { return f.fits(e); } catch { return true; } })); return f.others; };
  // Elements like it that are inside something this place-fact fits.
  const within = (f) => {
    if (f.others) return f.others;
    const known = new Map();
    const inside = (e) => { const p = e.parentElement; if (!p) return false; if (known.has(p)) return known.get(p); let yes; try { yes = f.fits(p) || inside(p); } catch { yes = true; } known.set(p, yes); return yes; };
    f.others = new Set(all.filter(inside));
    return f.others;
  };
  const left = (sets) => { if (!sets.length) return all; const [a, ...rest] = [...sets].sort((x, y) => x.size - y.size); return [...a].filter(e => rest.every(s => s.has(e))); };
  const isShown = shown(el);
  const visible = (e) => { if (!memo.has(e)) memo.set(e, shown(e)); return memo.get(e); };
  const found = [], done = [];
  const ways = [];
  // Two places at once: an item (a row, a card) inside a named part, or inside another item.
  const inItems = places.flatMap((a, i) => places.slice(i + 1).filter(b => a.item || b.item || i < 3).map(b => [a, b]));
  const none = [[]], ones = (l) => l.map(f => [f]), twos = (l) => l.flatMap((a, i) => l.slice(i + 1).map(b => [a, b]));
  for (const o of [...none, ...ones(own), ...twos(own)]) for (const w of [...none, ...ones(places), ...inItems]) {
    if (o.length + w.length === 0 || o.length + w.length > 4) continue;
    const facts = [...o, ...w];
    if (new Set(facts.map(f => f.key)).size < facts.length) continue;
    // "The button in it", with nothing said of the button itself: true until there are two.
    ways.push({ o, w, facts, p: facts.reduce((a, f) => a * f.p, o.length ? 1 : 0.55) });
  }
  ways.sort((a, b) => a.facts.length - b.facts.length || b.p - a.p);
  const until = Date.now() + BUDGET_MS;
  for (const way of ways) {
    if (found.length >= MAX_FOUND || Date.now() > until || (way.facts.length > 3 && found.length >= 4)) break;
    // One more fact on top of what is enough is one more thing that can change.
    if (done.some(d => d.every(f => way.facts.includes(f)))) continue;
    const twins = left([...way.o.map(others), ...way.w.map(within)]);
    if (twins.length && !(isShown && twins.length <= 20 && !twins.some(visible))) continue;
    // Each fact in brackets of its own, its words last: a check reads them there (replay/wordsFit.js).
    const step = `${tag}${[...way.o].sort((a, b) => /^text=/.test(a.key) - /^text=/.test(b.key)).map(f => `[${f.pred}]`).join('')}`;
    // Two places: the outer one is written first (`depth`: how far out it was found).
    const at = [...way.w].sort((a, b) => b.depth - a.depth);
    if (at.length === 2 && at[0].depth === at[1].depth) continue;
    // One attribute that is made to find it by needs no tag: a link that becomes a button keeps it.
    const only = way.facts.length === 1 && way.o.length === 1 && !twins.length ? way.o[0].css : null;
    if (only && resolvesTo(only, el)) { found.push({ xpath: only, facts: way.facts, p: way.p, twins: 0 }); done.push(way.facts); continue; }
    found.push({ xpath: `//${[...at.map(f => f.step), step].join('//')}`, facts: [...way.facts, ...(way.o.length ? [] : [{ key: `only ${tag}`, p: 0.55 }]), ...(twins.length ? [{ key: 'its twin stays hidden', p: 0.75 }] : [])], p: way.p * (twins.length ? 0.75 : 1), twins: twins.length });
    // "The button in it" is enough only while there is one: with its own words it is said better.
    if (way.o.length) done.push(way.facts);
  }
  return [...found, ...saidOtherwise(el, own, places, found)];
}

// Ways to say it that are more than facts joined: the cell under a heading in a named row, what
// stands right after some words, its place among its like inside a named part.
function saidOtherwise(el, own, places, found) {
  const tag = xpathTag(el), out = [];
  const keep = (xpath, facts, kind, strays = false) => { out.push({ xpath, facts, kind, strays, p: facts.reduce((a, f) => a * f.p, 1), twins: 0 }); };
  const cell = el.closest('td, th'), row = cell && cell.closest('tr');
  const rows = places.filter(f => /^tr\[/.test(f.step)).slice(0, 2);
  if (cell && row && rows.length && cell.cellIndex >= 0) {
    const down = el === cell ? '' : `//${own.length ? `${tag}[${own[0].pred}]` : tag}`, ownFact = el === cell || !own.length ? [] : [own[0]];
    const table = cell.closest('table'), head = table && Array.from(table.querySelectorAll('th')).find(h => h.closest('tr') !== row && h.cellIndex === cell.cellIndex);
    const title = head ? normText(head) : '', kind = cell.tagName.toLowerCase();
    for (const r of rows) {
      if (title && title.length <= 40) keep(`//${r.step}/${kind}[count(ancestor::table[1]//th[${wordsAt(head)}][1]/preceding-sibling::*)+1]${down}`, [r, { key: `column=${title}`, p: 0.75 }, ...ownFact]);
      keep(`//${r.step}/*[${cell.cellIndex + 1}]${down}`, [r, { key: 'column order', p: 0.6 }, ...ownFact]);
    }
  }
  const before = el.previousElementSibling, words = before ? normText(before) : '';
  if (words && words.length <= 50 && wordy(words) && !before.closest(VOLATILE)) {
    const said = `${xpathTag(before)}[${wordsAt(before)}]/following-sibling::*[1][self::${/^\*/.test(tag) ? '*' : tag}]`, f = [{ key: `text=${words}`, p: hasDigits(words) ? 0.4 : 0.65 }, { key: 'stands after it', p: 0.8 }];
    const next = el.nextElementSibling, strays = !!next && next.localName === el.localName;
    keep(`//${said}`, f, 'after', strays);
    for (const w of places.slice(0, 4)) keep(`//${w.step}//${said}`, [w, ...f], 'after', strays);
  }
  // The one nearest to some words (or a link, a picture) that only its own item has: from the
  // words outwards, the first box that has such a thing in it. Boxes in boxes in boxes are what
  // most pages are made of, and "the box that holds the words" is every one of them.
  const few = (l) => [...l].sort((a, b) => (a.others ? a.others.size : 1e9) - (b.others ? b.others.size : 1e9));
  const like = few(own.filter(f => !/^text=/.test(f.key)))[0], said = own.filter(f => /^text=/.test(f.key));
  const same = Array.from(document.getElementsByTagName(el.tagName));
  for (const w of places.filter(f => f.by).slice(0, 4)) for (const o of [like, said[0], null]) {
    if (o === undefined) continue;
    const mine = o ? same.filter(e => e === el || o.others?.has(e)) : same;
    if (mine.length > 3000) continue;
    const words = w.all().slice(0, 12), from = words.find(x => w.box.contains(x));
    if (!from) continue;
    let far = 1;
    for (let a = from.parentElement; a && !a.contains(el); a = a.parentElement) far++;
    const reach = (among, max) => { const got = new Set(); for (const x of words) { let a = x.parentElement, up = 1; while (a && up <= max && !among.some(m => m !== x && a.contains(m) && a !== m)) { a = a.parentElement; up++; } if (a && up <= max) for (const m of among) if (a !== m && a.contains(m)) got.add(m); } return got; };
    // One box further out than it is now, for a box the site adds; but not when that is far enough
    // to end in the next item once this one is gone, or its words are.
    const rest = mine.filter(m => m !== el);
    if (!reach(rest, far + 1).size) far += 1;
    const got = reach(mine, far);
    if (got.size !== 1 || !got.has(el)) continue;
    const strays = reach(rest, far).size > 0;
    const it = o ? `${tag}[${o.pred}]` : tag;
    // The words themselves, not a box around them: with the button gone, its card reads the same.
    const by = w.by.startsWith('*[') && !from.firstElementChild ? `*[not(*)]${w.by.slice(1)}` : w.by;
    keep(`//${by}/ancestor::*[position()<=${far}][.//${it}][1]//${it}`, [w, o || { key: `only ${tag}`, p: 0.6 }, { key: `near ${w.key}`, p: 0.92 }], 'near', strays);
  }
  // Its order among its like: "the second link in Frank's row". It does not ask for the
  // element's own words, so it is there when those are what changed. Inside its own item the
  // order is part of how the item is made; in a whole list it is only where it stands today.
  const ordered = [...places.filter(f => f.item).slice(0, 3), ...places.filter(f => !f.item).slice(0, 4)], one = few(own)[0];
  for (const w of ordered) for (const o of one ? [one, null] : [null]) {
    const step = o ? `${tag}[${o.pred}]` : tag, xpath = `//${w.step}//${step}`;
    const all = same.filter(e => (e === el || !o || o.others?.has(e)) && (e === el || !w.others || w.others.has(e)));
    if (w.others ? all.length < 2 || all.length > 60 : false) continue;
    const n = w.others ? all.indexOf(el) : matchesOf(xpath).indexOf(el);
    if (n < 0) continue;
    // In its own item only: the same words may fit a box around all the items as well.
    const mine = w.item && all.length <= 12 && all.every(e => w.box.contains(e));
    keep(`(${xpath})[${n + 1}]`, [w, ...(o ? [o] : []), { key: `order in ${w.key} of ${o ? o.key : tag}`, p: mine ? 0.72 : n === 0 ? 0.5 : all.length <= 6 ? 0.45 : 0.3 }], mine ? 'order in item' : 'order', w.others ? all.length > n + 1 : matchesOf(xpath).length > n + 1);
  }
  return out;
}

// The set: worlds in which each fact did or did not survive the site's next change, always the
// same ones for the same facts; each pick is the selector that saves the most of them.
const asked = (el, s) => {
  if (!s.twins) return resolvesTo(s.xpath, el);
  const all = matchesOf(s.xpath);
  return all.includes(el) && all.every(e => e === el || !shown(e));
};
// With this many ways that find this one or nothing, none that could find a neighbour is kept.
const SURE = 2;
function pickSet(el, found, max) {
  const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
  const lives = (f, w) => { let h = hash(`${f.key}|${w}`); h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13; return (h >>> 0) / 4294967296 < f.p; };
  const known = new Map();
  const alive = (f) => { if (!known.has(f.key)) known.set(f.key, Array.from({ length: WORLDS }, (_, w) => lives(f, w))); return known.get(f.key); };
  // Two boxes can hold the same words, and the same selector is written for both: one vote, not two.
  const once = [...new Map([...found].sort((a, b) => a.p - b.p).map(s => [s.xpath, s])).values()];
  const rows = once.map(s => ({ ...s, on: Array.from({ length: WORLDS }, (_, w) => s.facts.every(f => alive(f)[w])) }));
  const covered = new Array(WORLDS).fill(0), picked = [];
  const WORTH = [1, 0.45, 0.15];
  // A place in an order points at a neighbour without a word once the order changes: one is enough.
  const AT_MOST = { order: 1, 'order in item': 1, after: 2, near: 4 };
  while (picked.length < max) {
    // What would find a neighbour with this one gone (`strays`): only where next to nothing else
    // finds it, and one of them. "Not found" is a better answer than the next item's button.
    const straysToo = !picked.some(x => x.strays) && picked.length < SURE;
    let best = null, most = 0;
    for (const r of rows) {
      if (picked.includes(r) || (r.strays && !straysToo) || (r.kind && picked.filter(x => x.kind === r.kind).length >= AT_MOST[r.kind])) continue;
      let gain = r.p * 0.05;
      for (let w = 0; w < WORLDS; w++) if (r.on[w]) gain += WORTH[covered[w]] || 0;
      if (best && !best.strays && r.strays) continue;
      if (gain > most || (best && best.strays && !r.strays)) { most = gain; best = r; }
    }
    if (!best) break;
    // Counted on the elements; now the page is asked the question a run will ask it.
    if (!asked(el, best)) { rows.splice(rows.indexOf(best), 1); continue; }
    picked.push(best);
    best.on.forEach((yes, w) => { if (yes) covered[w]++; });
  }
  return picked.sort((a, b) => !!a.strays - !!b.strays || b.p - a.p);
}

export function searchSelectors(el, max = 6) {
  texts = new Map(); leaves = null;
  try { return pickSet(el, findUnique(el), max).map(s => s.xpath); } catch { return []; } finally { texts = leaves = null; }
}

// What sameKind.js builds on: the facts of an element and of where it is.
export function factsOf(el) {
  texts = new Map(); leaves = null;
  try { return { own: ownFacts(el), places: placeFacts(el) }; } finally { texts = leaves = null; }
}
