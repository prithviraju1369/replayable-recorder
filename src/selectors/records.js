// What on a page is TEMPLATE (stays when the data changes) and what is DATA: "Open details for
// The Lindenhof" is a template, "Open details for …", around a name that is another one tomorrow.
// A page says so itself wherever it shows several things of one kind: the same place in each item
// is compared. The rules, each with what it is there against:
//
//   L1  A list of records: neighbours built alike whose texts differ in several places, or in one
//       that is a sentence. The fewer of them and the less they say, the more it takes: "Go to first
//       page | Go to next page" are two buttons, a text beside its price is one thing, not two.
//   L2  Never in a menu, a toolbar, tabs, a page's head or foot: Home, Cart and Settings differ too,
//       and are three things, not one thing with three values.
//   L3  A name and its value ("Tax | $5", a switch and its label) are no record: the name stays.
//   V1  Equal in every item that has it: template. The same words at an end: a pattern around data.
//       Otherwise: data.
//   V2  Words that are data in a list are data wherever else they stand (the panel's title).
//   V3  Nothing to compare with: not data. A thing is what it says until the page shows otherwise.
import { normText } from './landmarks.js';

const NAMED = 'nav, header, footer, thead, [role="navigation"], [role="menu"], [role="menubar"], [role="toolbar"], [role="tablist"], [role="radiogroup"], [role="banner"], [role="contentinfo"], select, datalist, fieldset';
const MAX_UP = 12, MAX_ITEM = 400, MAX_ITEMS = 60;
const FIELD = 'input:not([type="hidden"]), select, textarea, [role="switch"], [role="checkbox"], [role="radio"]';

const place = (el) => { let n = 1; for (let s = el.previousElementSibling; s; s = s.previousElementSibling) if (s.localName === el.localName) n++; return `${el.localName}${n}`; };
// Every element of an item by the way to it: "div1/button1/p1".
function ways(item) {
  const out = new Map([['', item]]);
  const walk = (el, at) => { const seen = {}; for (const c of el.children) { const n = seen[c.localName] = (seen[c.localName] || 0) + 1, w = `${at}/${c.localName}${n}`; out.set(w, c); if (out.size > MAX_ITEM) return; walk(c, w); } };
  walk(item, '');
  return out;
}
const wayTo = (el, top) => { const parts = []; for (let e = el; e && e !== top; e = e.parentElement) parts.unshift(place(e)); return parts.length ? `/${parts.join('/')}` : ''; };
const ownText = (el) => [...el.childNodes].some(n => n.nodeType === 3 && /\S/.test(n.data));

// The items `el` is in, if they are records: { item, items, at, way }, the nearest list first.
export function recordLists(el, until = Infinity) {
  const out = [];
  if (!el || el.closest(NAMED)) return out;
  let up = 0;
  for (let item = el; item && item.parentElement && item !== document.body && up < MAX_UP && Date.now() < until; item = item.parentElement, up++) {
    const beside = [...item.parentElement.children].filter(c => c.localName === item.localName);
    if (beside.length < 2 || beside.length > 400) continue;
    const mine = ways(item);
    if (mine.size > MAX_ITEM) break;
    const at = beside.indexOf(item), near = beside.length <= MAX_ITEMS ? beside : beside.slice(Math.max(0, at - 20), at + 20);
    const alike = near.map(c => [c, c === item ? mine : ways(c)]).filter(([c, w]) => { if (c === item) return true; let same = 0; for (const k of mine.keys()) if (w.has(k)) same++; return same / Math.max(mine.size, w.size) >= 0.5 && same >= Math.min(2, mine.size); });
    if (alike.length < 2) continue;
    let varying = 0, sentences = 0;
    for (const [way, e] of mine) {
      if (!ownText(e)) continue;
      const said = alike.map(([, w]) => w.get(way)).filter(Boolean).map(normText).filter(Boolean);
      if (said.length < 2 || said.every(t => t === said[0])) continue;
      varying++;
      const words = said.map(t => t.split(' ').length).sort((a, b) => a - b);
      if (words[words.length >> 1] >= 4) sentences++;
    }
    const control = item.matches('a[href], button, [role="button"], [role="link"]'), picture = !!item.querySelector('img, picture'), many = alike.length > 2;
    const headed = item.localName === 'tr' && !!item.closest('table')?.querySelector('th');
    const enough = varying >= 3 || (varying === 2 && (headed || (many && !item.querySelector(FIELD) && (control ? picture : picture || !!item.querySelector('a[href], button'))))) || (varying === 1 && sentences === 1 && many && !control);
    if (!enough) continue;
    out.push({ item, items: alike.map(([c]) => c), all: beside, at, way: wayTo(el, item), ways: new Map(alike), varying });
  }
  return out;
}
