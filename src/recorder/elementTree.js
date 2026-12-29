// "Element has…" checks, the recorder's half: the chain from the element a person clicked up
// through what it sits inside, each level named in plain words ("Button “Add to cart”",
// "Card “Linen shirt”"), and the facts of the level they choose turned into rules they can
// tick. The rules themselves and how they are checked: replay/elementFacts.js.
import { looksGenerated, writtenClasses } from '../selectors/landmarks.js';
import { readElementFacts, attributeLabel, attributeValueLabel, styleLabel } from '../replay/elementFacts.js';
import { parseColor, showColor, clipText, parseNumber } from '../replay/valueCompare.js';
import { patternFromMarks, exampleWithMarks, saidRule } from '../services/stepWords.js';

export const MAX_PARENTS = 5;      // named parents shown before "Show all levels"
const MAX_LEVELS = 15;             // levels walked at most (body is never one)
const NAME_LENGTH = 32;

// A long text is named by its first words: cut at the end of a word, never inside one ("Click
// “Books to Scrape We love being s…”", third look 2026-12-07). One long word is cut as it is.
const cutAtWord = (t, n) => { const head = t.slice(0, n - 1), at = head.lastIndexOf(' '); return `${(/\s/.test(t[n - 1] || '') || at < Math.max(8, Math.floor(n / 2)) ? head : head.slice(0, at)).replace(/[\s,;:.\-–(]+$/, '')}…`; };
const clip = (s, n = NAME_LENGTH) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? cutAtWord(t, n) : t; };
const cssEscape = (s) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : String(s).replace(/[^\w-]/g, c => `\\${c}`));

const ROLE_KINDS = {
  button: 'Button', link: 'Link', tab: 'Tab', menuitem: 'Menu item', option: 'Option', checkbox: 'Checkbox',
  switch: 'Switch', radio: 'Option', dialog: 'Dialog', alertdialog: 'Dialog', navigation: 'Navigation',
  listitem: 'List item', list: 'List', row: 'Row', cell: 'Cell', img: 'Image', heading: 'Heading',
  banner: 'Header', contentinfo: 'Footer', main: 'Main area', form: 'Form', search: 'Search', tooltip: 'Tooltip',
  alert: 'Message', status: 'Message', menu: 'Menu', tablist: 'Tabs', tabpanel: 'Tab content', region: 'Section',
};
const TAG_KINDS = {
  button: 'Button', a: 'Link', img: 'Image', svg: 'Icon', label: 'Label', li: 'List item', ul: 'List', ol: 'List',
  tr: 'Row', td: 'Cell', th: 'Cell', table: 'Table', form: 'Form', nav: 'Navigation', header: 'Header',
  footer: 'Footer', main: 'Main area', section: 'Section', article: 'Card', aside: 'Side panel', dialog: 'Dialog',
  p: 'Text', h1: 'Heading', h2: 'Heading', h3: 'Heading', h4: 'Heading', h5: 'Heading', h6: 'Heading',
  select: 'Dropdown', textarea: 'Field', option: 'Option', video: 'Video', iframe: 'Frame', fieldset: 'Group',
};
// Words in a class name that say what a box is, when nothing else does.
const CLASS_KINDS = [[/card|tile/i, 'Card'], [/modal|dialog|popup/i, 'Dialog'], [/menu|dropdown/i, 'Menu'], [/badge|chip|pill|tag\b/i, 'Badge'], [/banner|alert|toast|notice/i, 'Message'], [/nav/i, 'Navigation'], [/btn|button/i, 'Button'], [/header/i, 'Header'], [/footer/i, 'Footer'], [/row/i, 'Row']];

function ownText(el) {
  let t = '';
  for (const n of el.childNodes || []) if (n.nodeType === 3) t += n.textContent;
  return t.replace(/\s+/g, ' ').trim();
}
function fullText(el) {
  return String(el.innerText ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
}

export function kindOf(el) {
  const tag = String(el.tagName || '').toLowerCase();
  const role = el.getAttribute?.('role');
  if (role && ROLE_KINDS[role]) return ROLE_KINDS[role];
  if (tag === 'input') {
    const type = String(el.type || 'text').toLowerCase();
    if (['submit', 'button', 'reset'].includes(type)) return 'Button';
    if (type === 'checkbox') return 'Checkbox';
    if (type === 'radio') return 'Option';
    return 'Field';
  }
  if (TAG_KINDS[tag]) return TAG_KINDS[tag];
  if (tag === 'i' && !fullText(el)) return 'Icon';
  const cls = String(el.getAttribute?.('class') || '');
  for (const [re, kind] of CLASS_KINDS) if (re.test(cls)) return kind;
  if (tag === 'span' || tag === 'strong' || tag === 'em' || tag === 'small' || tag === 'b') return 'Text';
  return 'Box';
}

// The words a person reads on or about the element.
export function nameOf(el) {
  const kind = kindOf(el);
  const aria = el.getAttribute?.('aria-label');
  if (aria && aria.trim()) return clip(aria);
  const tag = String(el.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea') {
    const p = el.getAttribute('placeholder') || el.getAttribute('name') || (['submit', 'button'].includes(el.type) ? el.value : '');
    if (p) return clip(p);
  }
  if (tag === 'img') { const alt = el.getAttribute('alt'); if (alt) return clip(alt); }
  // A cell that holds an amount, a count or a date is named by the label beside it ("Cell
  // “Total”", not "Cell “$1,296.36”"): the number is what changes from run to run, and a
  // check on it should not read as if it were about one particular number.
  if (tag === 'td' || tag === 'dd') {
    const own = fullText(el), before = el.previousElementSibling;
    const label = before ? fullText(before) : '';
    if (/\d/.test(own) && label && label.length <= 40 && !/\d/.test(label)) return clip(label.replace(/[:：]\s*$/, ''));
  }
  const leafy = ['Button', 'Link', 'Label', 'Heading', 'Text', 'List item', 'Cell', 'Tab', 'Menu item', 'Option', 'Badge', 'Message', 'Checkbox', 'Switch'];
  if (leafy.includes(kind)) {
    const t = fullText(el);
    if (t && t.length <= 60) return clip(t);
    const own = ownText(el);
    if (own) return clip(own);
  }
  // A container is named by its heading ("Card “Linen shirt”"), only when it has exactly
  // one: a wrapper around several cards is not the first card.
  const headings = el.querySelectorAll ? el.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]') : [];
  if (headings.length === 1) { const t = fullText(headings[0]); if (t) return clip(t); }
  const title = el.getAttribute?.('title');
  if (title) return clip(title);
  const testId = el.getAttribute?.('data-testid') || el.getAttribute?.('data-test') || el.getAttribute?.('data-qa') || el.getAttribute?.('data-cy');
  if (testId && !looksGenerated(testId)) return clip(testId.replace(/[-_]+/g, ' '));
  return '';
}

// ── What a person would call it ─────────────────────────────────────────────
// The panels and the steps name an element by what a person SEES of it (its words, its
// label, the card it sits in), never by a name from the site's code: "inventory item
// price" and "pricebar" mean something to whoever wrote the page and to nobody else
// (owner's review, 2026-11-28).
const INTERACTIVE = new Set(['Button', 'Link', 'Tab', 'Menu item', 'Option', 'Checkbox', 'Switch', 'Dropdown']);
const tagName = (el) => String(el?.tagName || '').toLowerCase();
const isField = (el) => { const t = tagName(el); return t === 'textarea' || t === 'select' || (t === 'input' && kindOf(el) === 'Field'); };

// A field's label as the page shows it: <label for>, a label around it, aria-label, its placeholder.
export function fieldLabel(el) {
  if (!el || !el.getAttribute) return '';
  const id = el.getAttribute('id');
  const doc = el.ownerDocument;
  const label = (id && doc ? Array.from(doc.querySelectorAll('label')).find(l => l.getAttribute('for') === id) : null) || (el.closest ? el.closest('label') : null);
  const by = el.getAttribute('aria-labelledby');
  const named = by && doc ? by.split(/\s+/).map(i => fullText(doc.getElementById(i) || {})).join(' ').trim() : '';
  return clip((label ? fullText(label) : '') || named || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '', 40).replace(/[:：*]\s*$/, '').trim();
}

// Words a person can see or hear about the element; '' when it has none of its own.
export function seenName(el) {
  if (!el || !el.getAttribute) return '';
  if (isField(el)) return fieldLabel(el);
  const aria = el.getAttribute('aria-label');
  if (aria && aria.trim()) return clip(aria);
  const tag = tagName(el);
  // A tick box is named by its label; its own value ("on") is never shown to anyone.
  if (tag === 'input' && /^(checkbox|radio)$/.test(String(el.type))) return fieldLabel(el);
  if (tag === 'input') { const v = el.getAttribute('value') || el.value || ''; if (v) return clip(v); }
  if (tag === 'img') { const alt = el.getAttribute('alt'); if (alt) return clip(alt); }
  const t = fullText(el);
  if (t && t.length <= 60) return clip(t);
  const title = el.getAttribute('title');
  return title ? clip(title) : '';
}

// The label that stands right before a value ("Subtotal" before "$40.00"): the cell
// before it, or a short text without a number that is marked up as a label or ends in a colon.
export function labelBefore(el) {
  const prev = el.previousElementSibling;
  const t = prev ? fullText(prev) : '';
  // A mark drawn beside it ("✓", "•") names nothing: the thank-you heading was called "✓".
  if (!prev || !t || t.length > 30 || /\d/.test(t) || !/\p{L}/u.test(t)) return '';
  const tag = tagName(el);
  if (tag === 'td' || tag === 'dd' || /^(label|span|dt|th|td|strong|b|small|em)$/.test(tagName(prev)) || /[:：]$/.test(t)) return clip(t.replace(/[:：]\s*$/, ''));
  return '';
}

// How many parts like `el` sit beside it (itself counted): the same tag and a style name
// they share. 1 when it is the only one.
// Is `s` a thing like `a` (another product's card beside this one)? The same tag and a
// style name they share; without style names only when they are built the same (list items,
// rows, or the same children). Never the recorder's own boxes on the page: counting those
// made the whole page "one of several" and named a basket's badge after the page's heading.
const REPEATED_TAGS = new Set(['li', 'tr', 'article', 'option', 'dt', 'dd']);
const ours = (s) => !!(s.closest && s.closest('#qa-capture-overlay, [data-qa-extension], [data-qa-dock]'));
const shape = (e) => Array.from(e.children || []).slice(0, 6).map(c => c.tagName).join(',');
export function alike(a, s) {
  if (!a || !s || s === a || s.tagName !== a.tagName || ours(s)) return false;
  const mine = stableClasses(a);
  if (mine.length) return mine.some(c => s.classList.contains(c));
  if (stableClasses(s).length) return false;
  return REPEATED_TAGS.has(tagName(a)) || (a.children.length > 0 && shape(a) === shape(s));
}
export function likeCount(el) {
  const parent = el && el.parentElement;
  if (!parent) return 1;
  return 1 + Array.from(parent.children).filter(s => alike(el, s)).length;
}
// The words of a part in full, when the page shows them cut off itself ("A Light in the
// ...") and keeps the whole of them beside it: in a `title` on the part, on something in
// it, or on the link around it. A step then names the book by its title, not by the page's
// own shortening (second review, 2026-12-07). Otherwise the words as shown.
export function wholeWords(node) {
  const shown = fullText(node);
  const cut = shown.match(/^(.{3,}?)\s*(?:\.{3}|…)$/);
  if (!cut || !node.getAttribute) return shown;
  const begins = (t) => typeof t === 'string' && t.trim().length > cut[1].length && t.trim().toLowerCase().startsWith(cut[1].toLowerCase());
  const holders = [node, ...(node.querySelectorAll ? Array.from(node.querySelectorAll('[title]')).slice(0, 5) : []), node.closest ? node.closest('a[title], [title]') : null].filter(Boolean);
  for (const h of holders) { const t = h.getAttribute('title'); if (begins(t) && t.trim().length <= 120) return t.replace(/\s+/g, ' ').trim(); }
  return shown;
}
// What a repeated thing is called: its heading, or its first short words.
export function itemName(el) {
  const heading = el.querySelector ? el.querySelector('h1, h2, h3, h4, h5, h6, [role="heading"]') : null;
  if (heading && fullText(heading) && fullText(heading).length <= 60) return clip(wholeWords(heading), 60);
  for (const n of (el.querySelectorAll ? el.querySelectorAll('*') : [])) {
    if (n.children && n.children.length > 0 && Array.from(n.children).some(c => fullText(c))) continue;
    const t = fullText(n);
    if (t && t.length >= 2 && t.length <= 60 && /[^\W\d_]/.test(t) && !INTERACTIVE.has(kindOf(n))) return clip(t);
  }
  return '';
}

// The name of the repeated thing an element sits in ("Sauce Labs Backpack" for the price
// in that product's card): the nearest part above it that has others like it beside it,
// named by its heading or by the first short text that differs from its neighbour's. ''
// when it sits in nothing repeated, or when it IS that name.
// A price is not a name: "Rs. 500" standing above a product's name must not name it.
export const onlyAnAmount = (t) => /\d/.test(t) && String(t).replace(/[^\p{L}]/gu, '').length <= 3;
export function contextName(el) {
  const firstWords = (root, skip) => {
    const heading = root.querySelector ? root.querySelector('h1, h2, h3, h4, h5, h6, [role="heading"]') : null;
    if (heading && fullText(heading) && fullText(heading).length <= 60 && !onlyAnAmount(fullText(heading))) return heading;
    const all = root.querySelectorAll ? root.querySelectorAll('*') : [];
    for (const n of all) {
      if (n === skip || (skip && (n.contains(skip) || skip.contains(n)))) continue;
      if (n.children && n.children.length > 0 && Array.from(n.children).some(c => fullText(c))) continue;   // a leaf of words
      const t = fullText(n);
      if (t && t.length >= 2 && t.length <= 60 && /[^\W\d_]/.test(t) && !INTERACTIVE.has(kindOf(n)) && !onlyAnAmount(t)) return n;
    }
    return null;
  };
  for (let a = el && el.parentElement, depth = 0; a && depth < 8; a = a.parentElement, depth++) {
    const tag = tagName(a);
    if (tag === 'body' || tag === 'html') break;
    const parent = a.parentElement;
    if (!parent) break;
    const like = Array.from(parent.children).filter(s => alike(a, s));
    if (!like.length) continue;
    const named = firstWords(a, el);
    if (!named) continue;
    const words = fullText(named);
    const beside = firstWords(like[0], null);
    if (beside && fullText(beside) === words) continue;   // every one says it: it tells nothing apart
    const whole = wholeWords(named);
    return whole !== words ? clip(whole, 60) : clip(words);
  }
  return '';
}

// How the panel names a part: “$29.99”, the button “Add to cart”, the field “Username”,
// the picture “Backpack”, the area that starts “Sauce Labs Backpack carry…”.
export function plainTitle(el) {
  const kind = kindOf(el);
  const stars = starRating(el);
  if (stars && stars.root === el) return `the rating “${stars.words}”`;
  if (isField(el)) { const l = fieldLabel(el), what = tagName(el) === 'select' ? 'drop-down list' : 'field'; return l ? `the ${what} “${l}”` : `a ${what}`; }
  const seen = seenName(el);
  if (INTERACTIVE.has(kind)) {
    // "the cart (1 item)": the page's spoken name with its count, said as a person would
    // ("the button “Cart, 1 items”" was the page's own bad plural: third look, 2026-12-07).
    const spoken = el.getAttribute && el.getAttribute('aria-label');
    const counted = spoken && seen === clip(spoken) ? countedName(spoken) : '';
    if (counted) return `the ${counted}`;
    const k = kind === 'Checkbox' ? 'tick box' : kind.toLowerCase(); return seen ? `the ${k} “${seen}”` : `a ${k} without words`;
  }
  if (kind === 'Image' || kind === 'Icon') return seen ? `the image “${seen}”` : (kind === 'Icon' ? 'an icon' : 'an image');
  // A part the page itself names (a labelled section, a dialog or a card with one heading).
  const noun = kind === 'Box' || kind === 'Text' ? 'area' : (PLACE_NOUNS[kind] || kind.toLowerCase());
  const aria = el.getAttribute && el.getAttribute('aria-label');
  if (aria && aria.trim()) return `the ${noun} “${clip(aria)}”`;
  const text = fullText(el);
  // Several things alike inside it (a shop's products, a table's rows): it is their list,
  // said with how many and how the first ones read. "A section" and "A main area" told a
  // person nothing about where they are (usability review, 2026-12-06).
  // A small number that sits on something the page names (the count on the cart): "the
  // number on the cart (“1”)". "The badge “1”" is a word of the trade and a name that is a value.
  if (text && text.length <= 6 && parseNumber(text) != null && !/[^\W\d_]{2,}/.test(text)) {
    const owner = ownerName(el);
    if (owner && /^[^\W\d_]+(?: [^\W\d_]+)?$/.test(owner)) return `the number on the ${owner.toLowerCase()} (“${text}”)`;
  }
  const held = heldItems(el);
  if (held) return `the list of ${held.count}: ${held.names.map(n => `“${n}”`).join(', ')}${held.count > held.names.length ? ' …' : ''}`;
  if (kind !== 'Box' && kind !== 'Text') {
    const named = text && text.length <= 48 ? text : nameOfContainer(el);
    if (named) return `the ${noun} “${clip(named)}”`;
    if (PLACE_WORDS[kind]) return PLACE_WORDS[kind];
    return text ? `the ${noun} that starts “${clip(text, 30)}”` : `${/^[aeiou]/i.test(noun) ? 'an' : 'a'} ${noun} with no words`;
  }
  if (!text) return 'an area with no words';
  // A part that holds several things is named by them: "“$29.99” and “Remove”",
  // "everything from “Sauce Labs Backpack” to “Remove”". "The area that starts “Sauce Labs
  // Back…”" did not say where it ends (usability review, 2026-12-06).
  const held2 = heldWords(el);
  if (text.length <= 48 && !(held2 && held2.pressable)) return `“${text}”`;
  if (coversThePage(el)) return 'everything on the page';
  if (held2) return held2.words;
  if (text.length <= 48) return `“${text}”`;
  return `the area that starts “${clip(text, 34)}”`;
}
// The separate things a part holds, in reading order: what can be pressed or filled in,
// pictures with a name, and texts. { words, pressable } or null with fewer than two.
function heldWords(el) {
  const pieces = [];
  const walk = (n) => {
    if (pieces.length > 12 || !n || n.nodeType !== 1) return;
    const kind = kindOf(n);
    if (isField(n)) { const l = fieldLabel(n); pieces.push({ words: l ? `the field “${clip(l, 22)}”` : 'a field', pressable: true }); return; }
    // By the words it shows; a link around a picture is that picture, not its spoken
    // name ("View details for …" is on no screen).
    if (INTERACTIVE.has(kind)) {
      const shown = fullText(n);
      const img = !shown && n.querySelector ? n.querySelector('img, svg') : null;
      let w = shown;
      if (!w && img) { const alt = (img.getAttribute && img.getAttribute('alt')) || ''; pieces.push({ words: alt.trim() ? `the picture “${clip(alt.trim(), 22)}”` : 'the picture', pressable: true }); return; }
      if (!w) { try { w = seenName(n); } catch { w = ''; } }
      if (w) pieces.push({ words: `“${clip(w, 24)}”`, pressable: true });
      return;
    }
    if (kind === 'Image' || kind === 'Icon') { let w = ''; try { w = seenName(n); } catch { w = ''; } if (w) pieces.push({ words: `the picture “${clip(w, 22)}”`, pressable: false }); return; }
    const own = Array.from(n.childNodes || []).some(c => c.nodeType === 3 && String(c.textContent || '').trim() !== '');
    const kids = Array.from(n.children || []);
    if (own || !kids.length) { const t = fullText(n); if (t) pieces.push({ words: `“${clip(t, 24)}”`, pressable: false }); return; }
    kids.forEach(walk);
  };
  Array.from(el.children || []).forEach(walk);
  if (pieces.length < 2 || pieces.length > 12) return null;
  const w = pieces.map(p => p.words);
  const words = w.length === 2 ? `${w[0]} and ${w[1]}` : w.length === 3 ? `${w[0]}, ${w[1]} and ${w[2]}` : `everything from ${w[0]} to ${w[w.length - 1]}`;
  return { words, pressable: pieces.some(p => p.pressable) };
}
// A part of a page by where it is, when the page gives it no name of its own.
const PLACE_WORDS = { 'Header': 'the top bar', 'Footer': 'the bottom of the page', 'Navigation': 'the menu', 'Main area': 'the main part of the page', 'Side panel': 'the side panel' };
const PLACE_NOUNS = { 'Main area': 'main part', 'Navigation': 'menu', 'Header': 'top bar', 'Footer': 'bottom bar' };
// The things alike that a part holds directly: { count, names } with the first two as they
// read; null when it holds fewer than two alike, or they have no words.
function heldItems(el) {
  const kids = Array.from(el.children || []).filter(c => !ours(c));
  if (kids.length < 2) return null;
  const like = kids.filter(c => c === kids[0] || alike(kids[0], c));
  if (like.length < 2 || like.length < kids.length - 1) return null;
  const names = like.slice(0, 2).map(c => itemName(c) || clip(fullText(c), 24)).filter(Boolean);
  return names.length ? { count: like.length, names: names.map(n => clip(n, 24)) } : null;
}
// Does it take (nearly) the whole window? Then it is the page, not an area of it.
function coversThePage(el) {
  try {
    const r = el.getBoundingClientRect(), w = el.ownerDocument.defaultView;
    return !!w && r.width >= w.innerWidth * 0.95 && r.height >= w.innerHeight * 0.9;
  } catch { return false; }
}

// ── A rating made of stars ───────────────────────────────────────────────────
// "3 of 5 stars" cannot be read as text: the stars are icons. A page says the number in
// one of a few ways, and only what is read reliably is offered (usability review,
// 2026-12-06: the card for a book's stars said "an icon" and offered nothing):
//   - words for people who cannot see it: aria-label / title "3 out of 5 stars", "Rated 4.5";
//   - a style name that is a number word beside a rating's own: `star-rating Three`.
// Returns { root, value, of, words, rule } or null. `root` is the part the rule is about
// (the rating, not the one star that was clicked); `rule` is ready to save, with `says`,
// the words every list of rules uses for it in place of the name from the site's code.
const NUMBER_WORDS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const RATING_HINT = /(^|[^a-z])(stars?|rating|rated|review-?score)([^a-z]|$)/i;
function ratingFromWords(text) {
  const t = String(text || '');
  let m = t.match(/(\d+(?:[.,]\d+)?)\s*(?:out of|of|\/)\s*(\d+)(?:\s*stars?)?/i);
  if (m && (RATING_HINT.test(t) || /out of/i.test(t))) return { value: Number(m[1].replace(',', '.')), of: Number(m[2]) };
  m = t.match(/(?:rated|rating:?)\s*(\d+(?:[.,]\d+)?)/i) || t.match(/(\d+(?:[.,]\d+)?)\s*stars?\b/i);
  return m ? { value: Number(m[1].replace(',', '.')), of: null } : null;
}
export function starRating(el) {
  if (!el || el.nodeType !== 1) return null;
  for (let root = el, depth = 0; root && root.nodeType === 1 && depth < 4; root = root.parentElement, depth++) {
    const tag = tagName(root);
    if (tag === 'body' || tag === 'html') break;
    const cls = String(root.getAttribute('class') || '');
    const classes = Array.from(root.classList || []);
    const spoken = ['aria-label', 'title'].map(name => ({ name, text: root.getAttribute(name) || '' })).find(a => a.text && ratingFromWords(a.text) && (RATING_HINT.test(a.text) || RATING_HINT.test(cls)));
    const icons = root.querySelectorAll ? root.querySelectorAll('[class*="star" i], svg, i').length : 0;
    if (spoken) {
      const read = ratingFromWords(spoken.text);
      const of = read.of || (icons >= 3 && icons <= 10 ? icons : 5);
      if (!(read.value >= 0 && read.value <= of)) continue;
      const words = `${read.value} of ${of} stars`;
      return { root, value: read.value, of, words, rule: saidRule({ kind: 'attribute', name: spoken.name, op: 'equals', value: spoken.text }, `shows ${words}`) };
    }
    if (RATING_HINT.test(cls)) {
      const word = classes.find(c => Object.prototype.hasOwnProperty.call(NUMBER_WORDS, c.toLowerCase()));
      if (word) {
        const value = NUMBER_WORDS[word.toLowerCase()];
        const of = icons >= value && icons >= 3 && icons <= 10 ? icons : 5;
        if (value > of) continue;
        const words = `${value} of ${of} stars`;
        return { root, value, of, words, rule: saidRule({ kind: 'class', name: word, present: true }, `shows ${words}`) };
      }
      // Stars are there, and nothing on the page says how many are filled in words.
      if (depth > 0 || icons >= 3) return { root, value: null, of: null, words: '', rule: null };
    }
  }
  return null;
}

// What kind of value a person clicked, in a word they would use: a price, a number, a
// name, a text, a button… For "You clicked 2 prices" and for saying that a selection
// mixes kinds ("prices and a name").
export function valueKindOf(el) {
  if (!el || el.nodeType !== 1) return 'value';
  if (starRating(el)?.root === el) return 'rating';
  if (isField(el)) return 'field';
  const kind = kindOf(el);
  if (INTERACTIVE.has(kind)) return kind === 'Checkbox' || kind === 'Switch' ? 'tick box' : kind === 'Dropdown' ? 'field' : kind === 'Link' ? 'link' : 'button';
  if (kind === 'Image' || kind === 'Icon') return 'image';
  const t = fullText(el);
  if (!t) return 'area';
  if (t.length <= 24 && parseNumber(t) != null && !/[^\W\d_]{3,}/.test(t.replace(/\b(usd|eur|gbp|inr|rs)\b/gi, ''))) return /[$€£¥₹]|\b(usd|eur|gbp|inr|rs)\b/i.test(t) ? 'price' : 'number';
  // A number with its label on one line ("Item total: $39.98", "Tax: $3.20", "Qty 2") is an
  // amount; "You clicked 3 names" was said of three of them (second review, 2026-12-07).
  if (isLabelledAmount(t)) return 'amount';
  // A short line with a number in it that is none of those: its kind cannot be told.
  if (t.length <= 60 && /\d/.test(t) && !/[.!?]\s/.test(t)) return 'line';
  return t.length <= 60 && !/[.!?]\s/.test(t) ? 'name' : 'text';
}
// "Item total: $39.98", "Tax: $3.20", "Total 43.18 USD", "Qty: 2": a short label, then one number at the end.
export function isLabelledAmount(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 60) return false;
  const m = t.match(/^([^\d$€£¥₹]{2,40}?)[:：]?\s*((?:[$€£¥₹]|\b(?:usd|eur|gbp|inr|rs)\b\.?)?\s*-?\d[\d.,]*\s*(?:%|[a-z]{0,4}|[$€£¥₹])?)$/i);
  return !!m && /[^\W\d_]{2,}/.test(m[1]) && m[1].trim().split(/\s+/).length <= 5 && parseNumber(m[2]) != null;
}
export function kindPlural(kind, n = 2) {
  if (n === 1) return kind;
  return ({ 'tick box': 'tick boxes', 'value': 'values', 'price': 'prices' })[kind] || `${kind}s`;
}

// The item of a list a part sits in (a product's card, a table's row): the nearest part
// above it that has others like it beside it. null when it sits in nothing repeated.
export function itemAround(el) {
  for (let a = el && el.parentElement, depth = 0; a && depth < 8; a = a.parentElement, depth++) {
    const tag = tagName(a);
    if (tag === 'body' || tag === 'html') break;
    const parent = a.parentElement;
    if (!parent) break;
    if (Array.from(parent.children).some(s => alike(a, s))) return a;
  }
  return null;
}

// How a step that ACTS on it names it ("Click “Add to cart” in “Sauce Labs Backpack”"): the
// words a person sees on it and the item of a list it sits in, as a check names it. Kept
// with the step when it is recorded (EventRecorder._emit), because the ways the step FINDS
// the button say something else: a shop's button found by its test name read "Click “add to
// cart sauce labs backpack”" (usability review, 2026-12-06). null when it shows no words
// of its own (the step is then named from how it is found, as before) and for a field
// (named by its label already).
// The words on a button or link that carries a little number ("Basket" with a badge "1" beside it read
// "Click “Basket1”"): the number is what is in the basket today, not part of its name. Only a small
// element of its own that holds nothing but a number and is made as a badge or counter; any other
// ("EU" and "42" on a size button) belongs to the name.
const COUNTER = /badge|count|bubble|\bqty\b|quantity|pill/i;
function wordsWithoutBadge(el) {
  const full = fullText(el);
  for (const b of Array.from(el.querySelectorAll?.('span, sup, small, b, strong, em, i, div') || [])) {
    const n = fullText(b);
    if (!/^\(?\d{1,4}\+?\)?$/.test(n) || !COUNTER.test(`${b.getAttribute('class') || ''} ${b.id || ''} ${b.getAttribute('data-testid') || ''}`) || !full.endsWith(n)) continue;
    const rest = full.slice(0, -n.length).trim();
    if (/[^\W\d_]{2,}/.test(rest)) return rest;
  }
  return full;
}
export function actedName(el) {
  if (!el || el.nodeType !== 1 || !el.getAttribute || isField(el)) return null;
  let label = '';
  try { label = seenName(el); } catch { label = ''; }
  // A spoken name that ends in a count ("Cart, 2 items") is the thing without the count:
  // the step is "Click “Cart”" whatever the cart holds when the test runs.
  const spoken = el.getAttribute('aria-label');
  if (label && spoken && spoken.trim() && label === clip(spoken)) label = clip(withoutCount(spoken));
  if (label && label === clip(fullText(el))) label = clip(wordsWithoutBadge(el));
  if (!label) return null;
  let within = '';
  try { within = contextName(el); } catch { within = ''; }
  return { label, ...(within && within !== label ? { within } : {}) };
}

// How a step names it, after "Check that …": "button “Add to cart” in “Linen shirt”",
// "“Subtotal”", "the text in “Sauce Labs Backpack”", "field “Username”".
export function plainTarget(el) {
  const kind = kindOf(el);
  const ctx = contextName(el);
  const within = ctx ? ` in “${ctx}”` : '';
  if (starRating(el)?.root === el) return ctx ? `the rating of “${ctx}”` : 'the rating';
  if (isField(el)) { const l = fieldLabel(el); return l ? `field “${l}”` : `a field${within}`; }
  const seen = seenName(el);
  if (INTERACTIVE.has(kind) || kind === 'Image' || kind === 'Icon') {
    const noun = kind === 'Image' ? 'image' : kind.toLowerCase();
    // The step names the thing without the count it holds today ("button “Cart”").
    const spoken = el.getAttribute && el.getAttribute('aria-label');
    if (seen && spoken && seen === clip(spoken) && withoutCount(spoken) !== spoken.trim()) { const bare = clip(withoutCount(spoken)); return `${noun} “${bare}”${bare === ctx ? '' : within}`; }
    return seen ? `${noun} “${seen}”${seen === ctx ? '' : within}` : `${/^[aeiou]/i.test(noun) ? 'an' : 'a'} ${noun}${within}`;
  }
  const text = fullText(el);
  if (!text) return `an area${within}`;
  if (text.length <= 60) {
    const label = labelBefore(el);
    if (label) return `“${label}”`;
    // A value that is a number (a price, a count) is named by what it is and whose it is,
    // never by the number it shows today: "badge “1” says “1”" read as a name that is a
    // value, and after the expected number was changed, "badge “2” says “3”" (second
    // review, 2026-12-07). "the price of “Sauce Labs Backpack”" as the card's own rows
    // say it; "the badge of “Cart”" from the button it sits on.
    const amount = text.length <= 24 && parseNumber(text) != null && !/[^\W\d_]{3,}/.test(text);
    if (amount) {
      const noun = kind !== 'Box' && kind !== 'Text' ? kind.toLowerCase() : valueKindOf(el) === 'price' ? 'price' : 'number';
      if (ctx) return `the ${noun} ${noun === 'number' ? 'in' : 'of'} “${ctx}”`;
      const owner = ownerName(el);
      // A badge is a word of the trade: a person sees "the number on the cart".
      if (owner && (noun === 'badge' || noun === 'number')) return /^[^\W\d_]+(?: [^\W\d_]+)?$/.test(owner) ? `the number on the ${owner.toLowerCase()}` : `the number on “${owner}”`;
      if (owner) return `the ${noun} of “${owner}”`;
    }
    if (kind !== 'Box' && kind !== 'Text') return `${kind.toLowerCase()} “${clip(text)}”${clip(text) === ctx ? '' : within}`;
    const what = amount ? (valueKindOf(el) === 'price' ? 'price' : 'number') : 'text';
    return ctx ? `the ${what} in “${ctx}”` : `the ${what} “${clip(text, 28)}”`;
  }
  const named = nameOfContainer(el);
  return named ? `${kind === 'Box' || kind === 'Text' ? 'area' : kind.toLowerCase()} “${named}”` : `the area that starts “${clip(text, 28)}”`;
}
// What a small value belongs to, by the page's own words for the thing it sits on: the
// spoken name of the button or link around it, without the count that name ends in ("Cart,
// 2 items" → "Cart"). '' when the page says nothing.
export function withoutCount(name) {
  const t = String(name || '').trim();
  const cut = t.replace(/\s*[,:(–-]\s*(?:\d[\d.,]*(?:\s+[^\W\d_]+){0,2}|empty|none|no\s+[^\W\d_]+)\)?\s*$/i, '').trim();
  return cut && /[^\W\d_]{2,}/.test(cut) ? cut : t;
}
// A spoken name that ends in a count, as a person says it: "Cart, 1 items" → "cart (1 item)",
// "Basket: 3 item" → "basket (3 items)". '' when the name is not of that kind.
export function countedName(name) {
  const m = String(name || '').trim().match(/^([^\d,:(–-]{2,30}?)\s*[,:(–-]\s*(\d+)\s+([^\W\d_]{2,20})\)?$/);
  if (!m) return '';
  const n = Number(m[2]);
  let noun = m[3].toLowerCase();
  if (n === 1 && /[^s]s$/.test(noun)) noun = noun.slice(0, -1);
  else if (n !== 1 && !/s$/.test(noun)) noun += 's';
  return `${m[1].trim().toLowerCase()} (${n} ${noun})`;
}
// A part of the page's frame is no owner: the basket's number was "the number on the main", after the menu's name.
const LANDMARK = /^(nav|main|header|footer|aside|navigation|banner|contentinfo|complementary)$/;
export function ownerName(el) {
  for (let a = el && el.parentElement, i = 0; a && i < 3; a = a.parentElement, i++) {
    const tag = tagName(a);
    if (tag === 'body' || tag === 'html' || LANDMARK.test(tag) || LANDMARK.test(a.getAttribute?.('role') || '')) break;
    const said = (a.getAttribute && (a.getAttribute('aria-label') || a.getAttribute('title'))) || '';
    const words = withoutCount(said);
    if (words && words.length <= 30 && /[^\W\d_]{2,}/.test(words) && !/\d/.test(words)) return clip(words);
    // A link or button without a spoken name: its own words ("Basket" beside the number 1).
    if (/^(a|button)$/.test(tag)) { const own = wordsWithoutBadge(a); return own.length <= 30 && /[^\W\d_]{2,}/.test(own) && !/\d/.test(own) ? clip(own) : ''; }
  }
  return '';
}
// A container by its one heading ("Card “Linen shirt”"); '' with none or several.
function nameOfContainer(el) {
  const headings = el.querySelectorAll ? el.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]') : [];
  return headings.length === 1 ? clip(fullText(headings[0])) : '';
}

// Classes a test can rely on: generated hashes (css-1x2y3z, sc-…) change with every build.
export function stableClasses(el) {
  return writtenClasses(el).filter(c => !/^qa-/.test(c));
}

// Attributes worth offering, by name. Ids that point at other elements (aria-controls…)
// and framework markers are left out: they change between builds or say nothing.
const OFFERED_ATTRIBUTES = new Set(['id', 'role', 'href', 'name', 'type', 'title', 'alt', 'placeholder', 'for', 'value', 'src', 'tabindex']);
const SKIPPED_ARIA = new Set(['aria-describedby', 'aria-labelledby', 'aria-controls', 'aria-owns', 'aria-activedescendant', 'aria-details', 'aria-flowto', 'aria-errormessage']);
export function offeredAttributes(el) {
  const out = [];
  for (const a of Array.from(el.attributes || [])) {
    const n = a.name;
    if (n === 'class' || n === 'style' || /^data-qa/.test(n) || /^data-v-/.test(n) || /^data-react/.test(n) || SKIPPED_ARIA.has(n)) continue;
    if (!(OFFERED_ATTRIBUTES.has(n) || /^data-/.test(n) || /^aria-/.test(n))) continue;
    if ((n === 'id' || n === 'for') && looksGenerated(a.value)) continue;
    if (n === 'value' && el.tagName && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !['submit', 'button', 'reset', 'checkbox', 'radio'].includes(String(el.type))) continue; // typed text changes
    out.push({ name: n, value: a.value });
  }
  return out;
}

function meaningful(el) {
  return !!nameOf(el) || stableClasses(el).length > 0 || offeredAttributes(el).length > 0;
}

// The clicked element and what it sits inside, nearest first, up to (not including) body.
// [{ el, kind, name, title, meaningful, clicked }]. `title` is how the level reads in the
// list; the step's sentence uses `target` (lower-case kind).
export function elementLevels(clicked) {
  // A click on an icon lands on a shape inside it (<path>, <rect>): the icon is the part.
  const svg = clicked && clicked.closest ? clicked.closest('svg') : null;
  if (svg) clicked = svg;
  const levels = [];
  for (let el = clicked, depth = 0; el && el.nodeType === 1 && depth < MAX_LEVELS; el = el.parentElement, depth++) {
    const tag = String(el.tagName || '').toLowerCase();
    if (tag === 'body' || tag === 'html') break;
    const kind = kindOf(el);
    const name = nameOf(el);
    // Named by what a person sees (plainTitle / plainTarget). A level is worth a line of
    // its own when it shows more than the one below it: a wrapper around the same words
    // and the same pictures is the same thing to a person.
    const text = fullText(el);
    const media = el.querySelectorAll ? el.querySelectorAll('img, svg, video, canvas, input, select, textarea').length : 0;
    const below = levels[levels.length - 1];
    // One of several alike (a product's card) and the whole of them (the list) are said
    // as that: every part of a card starts with the same words, which told nothing apart.
    const likeMe = likeCount(el);
    const likeBelow = below ? likeCount(below.el) : 0;
    const itemWords = likeMe > 1 ? itemName(el) : '';
    let title = capitalizeFirst(plainTitle(el));
    if (depth > 0 && likeMe > 1 && itemWords) title = `The whole of “${itemWords}”`;
    // Said with what each one IS: after a click on a price, "All 6 of them together" read as
    // six prices and chose six whole products (third look, 2026-12-07).
    else if (depth > 0 && likeBelow > 1) { const holds = itemHolds(below.el); title = holds ? `All ${likeBelow} items (each with ${holds})` : `All ${likeBelow} of them together`; }
    // A nameless wrapper around the same words and pictures is folded away; a part the page
    // names (a labelled section, a dialog) is a line even when it shows nothing more.
    const anonymous = (kind === 'Box' || kind === 'Text') && !(el.getAttribute && el.getAttribute('aria-label'));
    const more = !below || (title !== below.title && !(anonymous && text === below.text && media === below.media));
    levels.push({ el, kind, name, text, media, title, target: plainTarget(el), meaningful: depth === 0 || more, clicked: depth === 0 });
  }
  return levels;
}

// The box a spacing check measures inside (`box`, around `inner`), named by what it IS: "the
// item that holds it" for one of several alike (a product, a row), a part the page itself
// names ("the section “Delivery”"), else "the box around it". Never by everything it
// holds ("everything from “Sauce Labs Onesie” to “Remove”") and never by the start of its
// text cut off (third look, 2026-12-07).
export function boxAround(inner, box) {
  if (!box || box.nodeType !== 1) return 'the box around it';
  try { if (likeCount(box) > 1 || (inner && itemAround(inner) === box)) return 'the item that holds it'; } catch { /* the plain name */ }
  let title = '';
  try { title = plainTitle(box); } catch { title = ''; }
  const inside = inner ? fullText(inner) : '';
  const m = title.match(/^the ([a-z][a-z -]{1,24}) “([^”]{1,40})”$/);
  if (m && !/…$/.test(m[2]) && !(inside && m[2].startsWith(inside.slice(0, 12)))) return title;
  return 'the box around it';
}

// What one item of a list is made of, in a person's words: "its name, text, price and
// button". '' when it holds fewer than two kinds of thing (then it is one value).
export function itemHolds(el) {
  if (!el || !el.querySelectorAll) return '';
  const parts = [];
  const all = Array.from(el.querySelectorAll('*')).filter(n => !ours(n));
  const own = (n) => Array.from(n.childNodes || []).filter(c => c.nodeType === 3).map(c => c.textContent).join(' ').replace(/\s+/g, ' ').trim();
  if (el.querySelector('img, picture, svg[role="img"]')) parts.push('picture');
  if (itemName(el)) parts.push('name');
  const name = itemName(el);
  if (all.some(n => { const t = own(n); return t.length > 60 && t !== name; })) parts.push('text');
  if (all.some(n => { const t = own(n); return t.length <= 16 && /(?:[$€£¥₹]\s?\d|\d[.,]\d{2}\s?(?:[$€£¥₹]|[A-Z]{3})?$)/.test(t); })) parts.push('price');
  if (el.querySelector('button, input[type="submit"], input[type="button"], [role="button"]')) parts.push('button');
  if (parts.length < 2) return '';
  return `its ${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

const capitalizeFirst = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

// Which levels the list shows: the clicked one and up to MAX_PARENTS meaningful parents,
// unless the person asked for every level. Returns indexes into `levels`, nearest first,
// and how many were left out.
export function shownLevels(levels, showAll = false) {
  // Every part: still never two rows that read the same one after the other (three rows
  // "The area that starts “Open Menu…”" could not be told apart; the innermost is kept).
  // Nor two rows anywhere that read the same ("Everything on the page" twice, with "The
  // main part of the page" between them): of rows alike the outermost is kept, and what
  // was clicked always is.
  const twice = new Set();
  const seen = new Set(levels[0] ? [levels[0].title] : []);
  for (let i = levels.length - 1; i >= 1; i--) { const t = levels[i].title; if (seen.has(t)) twice.add(i); else seen.add(t); }
  if (showAll) { const indexes = levels.map((_, i) => i).filter(i => !twice.has(i)); return { indexes, hidden: 0 }; }
  const indexes = [];
  let parents = 0;
  levels.forEach((l, i) => {
    if (l.clicked) indexes.push(i);
    else if (l.meaningful && !twice.has(i) && parents < MAX_PARENTS) { indexes.push(i); parents++; }
  });
  return { indexes, hidden: levels.length - indexes.length - twice.size };
}

// "3 like this on the page": the element's tag with up to two of its stable classes. Null
// without a stable class (every <div> on the page is not "like this").
export function countSelectorFor(el) {
  const classes = stableClasses(el).slice(0, 2);
  if (!classes.length) return null;
  return `${String(el.tagName || '').toLowerCase()}${classes.map(c => `.${cssEscape(c)}`).join('')}`;
}

// What can be ticked for one element, grouped: [{ id, group, text, tech?, rule }]. `rule`
// is ready to save; attribute rules can be switched from "is" to "contains" or "is set".
// The styles offered under "Looks": what a person sees and a redesign changes on purpose.
export const OFFERED_STYLES = ['color', 'background-color', 'font-size', 'font-weight'];
// How a numeric date on this page is read (03/04/2026): month first on a US-English page,
// day first elsewhere. Stored on a date rule so the replay reads it the same way.
export function pageDateOrder(doc = document) {
  const lang = String(doc?.documentElement?.lang || (typeof navigator !== 'undefined' ? navigator.language : '') || '').toLowerCase();
  return lang === '' || lang === 'en' || lang.startsWith('en-us') ? 'mdy' : 'dmy';
}

// `remembered`: the values this recording has remembered so far ({ NAME: value }); a text
// or a field that shows one of them is offered as "is the remembered NAME".
// `full`: also how it looks (colours, sizes), style names, hidden labels from the page's
// code, how many like it and the keyboard focus. The recorder does not offer those (owner,
// 2026-11-28: "why are we having css validations in element has, we have figma
// integrations right? dont complicate"); the rules themselves still replay.
export function factOptions(el, { remembered = {}, full = false } = {}) {
  const countSelector = countSelectorFor(el);
  const picture = tagName(el) === 'img';
  const facts = readElementFacts(el, { countSelectors: countSelector ? [countSelector] : [], styleNames: OFFERED_STYLES, ...(picture ? { propertyNames: ['naturalWidth'] } : {}) });
  const options = [];
  // A rating made of stars, a picture: what can be true of them in a person's words. The
  // rule underneath is one the engines already replay; `says` is how it reads everywhere.
  const stars = starRating(el);
  if (stars && stars.root === el && stars.rule) options.push({ id: 'stars', group: 'status', text: `It shows ${stars.words}`, rule: stars.rule });
  if (picture) {
    options.push({ id: 'picture:loaded', group: 'status', text: 'The image has loaded (it is not broken)', rule: saidRule({ kind: 'property', name: 'naturalWidth', op: 'gt', value: '0' }, 'has loaded (is not a broken image)') });
    const alt = String(el.getAttribute('alt') || '').trim();
    if (alt) options.push({ id: 'picture:alt', group: 'status', text: `Its description says “${clipText(alt, 60)}”`, note: 'read out to people who cannot see it', rule: saidRule({ kind: 'attribute', name: 'alt', op: 'equals', value: el.getAttribute('alt') }, `its description says “${clipText(alt, 60)}”`) });
  }
  // What it says. A long text is offered as "contains" its beginning: the whole of a long
  // paragraph rarely stays the same, and an exact rule on it would break for one comma.
  const text = facts.text || '';
  const dateOrder = pageDateOrder(el.ownerDocument);
  if (text === '') options.push({ id: 'text', group: 'text', text: 'It shows no text', rule: { kind: 'text', op: 'empty' } });
  else {
    const long = text.length > 160;
    options.push({ id: 'text', group: 'text', text: `It ${long ? 'contains' : 'says'} “${clipText(long ? text.slice(0, 80) : text, 70)}”`, rule: { kind: 'text', op: long ? 'contains' : 'equals', value: long ? text.slice(0, 80).trim() : text }, dateOrder });
    // A number: "more than 0" is what people mean by "there is a price", "the count is not zero".
    const number = text.length <= 40 ? parseNumber(text) : null;
    // Said with the step's own words ("is more than 0"), and what it lets through in a
    // shop owner's words: "It is a number, more than 0 (any amount)" was read twice
    // (usability review, 2026-12-06).
    if (number != null && number > 0) { const what = valueKindOf(el) === 'price' ? 'price' : 'number'; options.push({ id: 'text:number', group: 'text', text: 'It is more than 0', note: `whatever the ${what} is`, rule: { kind: 'text', op: 'gt', value: '0' } }); }
    // Its shape with the numbers left open: “$…”, “Order #… placed”. Made by example; no pattern to write.
    if (text.length <= 60 && /\d/.test(text)) {
      const marks = Array.from(text.matchAll(/\d[\d.,]*\d|\d/g)).map(m => ({ start: m.index, end: m.index + m[0].length, kind: 'number' }));
      const like = exampleWithMarks(text, marks);
      const decimals = marks.length === 1 ? (text.slice(marks[0].start, marks[0].end).match(/\.(\d{1,2})$|,(\d{2})$/) || []).slice(1).find(Boolean) : null;
      if (marks.length && like.replace(/…/g, '').trim() !== '') options.push({ id: 'text:like', group: 'text', text: `It reads like “${like}”`, note: marks.length > 1 ? 'each “…” can be any number' : decimals ? `“…” can be any amount with ${decimals.length} ${decimals.length === 1 ? 'digit' : 'digits'} after the point` : '“…” can be any number', rule: { kind: 'text', op: 'matches', value: patternFromMarks(text, marks), like } });
    }
    // A count that was remembered before something was done ("the basket's number"): one
    // more or one less than it was is what people check next, and it took three features
    // to say (second review, 2026-11-28). Offered when both are whole numbers a few apart.
    for (const [name, value] of Object.entries(remembered)) {
      const was = String(value ?? '').length <= 20 ? parseNumber(String(value ?? '')) : null;
      const diff = number != null && was != null ? number - was : null;
      if (diff == null || !Number.isInteger(number) || !Number.isInteger(was) || diff === 0 || Math.abs(diff) > 10) continue;
      const called = name.toLowerCase().replace(/_+/g, ' ');
      options.push({ id: `text:${name}:step`, group: 'text', text: `It is ${Math.abs(diff)} ${diff > 0 ? 'more' : 'less'} than ${called} was`, note: `it was ${was}`, rule: { kind: 'text', op: 'numEquals', value: `{{${name}}} ${diff > 0 ? '+' : '-'} ${Math.abs(diff)}` } });
    }
    // A value remembered earlier in this recording: "It is the same as price of sauce labs
    // backpack was (“$29.99”)". The card promises it when a value is remembered, and the line
    // was built but cut off below the first three (third look, 2026-12-07). Offered for a
    // text that holds the value now, and for one of the same kind that does not (a price
    // against a remembered price: then the card says "not true now").
    const shapeOf = (t) => String(t).replace(/\d[\d.,]*/g, '#').replace(/\s+/g, ' ').trim();
    for (const [name, value] of Object.entries(remembered)) {
      const was = String(value ?? '');
      if (was.length < 2) continue;
      const called = name.toLowerCase().replace(/_+/g, ' ');
      const holds = text.includes(was), same = text === was;
      const alike = !holds && text.length <= 40 && was.length <= 40 && /\d/.test(was) && /\d/.test(text) && shapeOf(text) === shapeOf(was);
      if (!holds && !alike) continue;
      options.push({ id: `text:${name}`, group: 'text', now: holds, text: same || alike ? `It is the same as ${called} was (“${clipText(was, 30)}”)` : `It contains ${called} as it was (“${clipText(was, 30)}”)`, tech: `{{${name}}} · now “${clipText(value, 40)}”`, rule: { kind: 'text', op: same || alike ? 'equals' : 'contains', value: `{{${name}}}` } });
    }
  }
  // What a field holds now (never a password).
  if (facts.valueKind === 'field' || facts.valueKind === 'option') {
    const of = facts.valueKind === 'option' ? { of: 'option' } : {};
    const option = facts.valueKind === 'option';
    if (facts.value === '') options.push({ id: 'value', group: 'value', text: option ? 'Nothing is chosen in it' : 'It is empty', rule: { kind: 'value', op: 'empty', ...of } });
    else {
      options.push({ id: 'value', group: 'value', text: option ? `“${clipText(facts.value, 60)}” is chosen in it` : `It holds “${clipText(facts.value, 70)}”`, rule: { kind: 'value', op: 'equals', value: facts.value, ...of }, dateOrder });
      for (const [name, value] of Object.entries(remembered)) {
        if (value && String(value).length >= 2 && String(facts.value).includes(String(value))) options.push({ id: `value:${name}`, group: 'value', text: `${option ? 'What is chosen' : 'It'} ${facts.value === String(value) ? (option ? 'is' : 'holds') : 'contains'} the remembered ${name.toLowerCase().replace(/_+/g, ' ')}`, tech: `{{${name}}} · now “${clipText(value, 40)}”`, rule: { kind: 'value', op: facts.value === String(value) ? 'equals' : 'contains', value: `{{${name}}}`, ...of } });
      }
    }
  }
  for (const name of (full ? OFFERED_STYLES : [])) {
    const value = facts.styles?.[name];
    if (!value) continue;
    const colour = parseColor(value);
    if (name === 'background-color' && colour && colour[3] === 0) continue;   // see-through: the colour behind it is not this element's
    if ((name === 'color' || name === 'font-size' || name === 'font-weight') && text === '' && facts.valueKind == null) continue;   // nothing to read: its text styles say nothing
    const label = styleLabel(name);
    options.push({ id: `style:${name}`, group: 'looks', text: `${label.charAt(0).toUpperCase()}${label.slice(1)} is ${showColor(value)}`, ...(colour ? { swatch: showColor(value) } : {}), rule: { kind: 'style', name, value: showColor(value) } });
  }
  for (const c of (full ? stableClasses(el) : [])) options.push({ id: `class:${c}`, group: 'looks', text: `Has class “${c}”`, rule: { kind: 'class', name: c, present: true } });
  for (const { name, value } of (full ? offeredAttributes(el) : [])) {
    const shown = clip(attributeValueLabel(name, value), 60);
    options.push({ id: `attr:${name}`, group: 'details', text: value === '' ? `Has ${attributeLabel(name)}` : `${attributeLabel(name)}: ${shown}`, tech: name, rule: value === '' ? { kind: 'attribute', name, op: 'exists' } : { kind: 'attribute', name, op: 'equals', value } });
  }
  const tag = facts.tag;
  const clickable = /^(button|input|select|textarea|a)$/.test(tag) || el.getAttribute?.('role') === 'button' || el.hasAttribute?.('aria-disabled');
  const typed = facts.valueKind === 'field' || facts.valueKind === 'option';
  if (clickable) options.push(facts.enabled
    ? { id: 'state:enabled', group: 'status', text: typed ? 'It can be used (not greyed out)' : 'It can be clicked', rule: { kind: 'state', name: 'enabled' } }
    : { id: 'state:disabled', group: 'status', text: typed ? 'It cannot be used (greyed out)' : 'It cannot be clicked (greyed out)', rule: { kind: 'state', name: 'disabled' } });
  if (facts.checked != null) options.push(facts.checked
    ? { id: 'state:checked', group: 'status', text: 'It is ticked', rule: { kind: 'state', name: 'checked' } }
    : { id: 'state:unchecked', group: 'status', text: 'It is not ticked', rule: { kind: 'state', name: 'unchecked' } });
  options.push(facts.visible
    ? { id: 'state:visible', group: 'status', text: 'It is shown on the page', rule: { kind: 'state', name: 'visible' } }
    : { id: 'state:hidden', group: 'status', text: 'It is hidden', rule: { kind: 'state', name: 'hidden' } });
  // Keyboard focus, for what can take it. Clicking the element to choose it does not move
  // the focus (the click is the recorder's), so this is the page's own state.
  const focusable = clickable || facts.valueKind != null || el.hasAttribute?.('tabindex') || el.isContentEditable;
  if (focusable && full) options.push(facts.focused
    ? { id: 'state:focused', group: 'focus', text: 'The keyboard is on it (it has focus)', rule: { kind: 'state', name: 'focused' } }
    : { id: 'state:notFocused', group: 'focus', text: 'The keyboard is not on it', rule: { kind: 'state', name: 'notFocused' } });
  const count = countSelector ? facts.counts[countSelector] : null;
  if (count && full) options.push({ id: 'count', group: 'count', text: `${count} like this on the page`, rule: { kind: 'count', selector: countSelector, op: 'equals', value: count } });
  // What is offered FIRST, in the order a person looks for it: what a control can do, what
  // a field holds, what a text says; then that it is there. Everything else (how it looks,
  // names from the site's code, how many, the keyboard) is behind "More checks".
  const has = (id) => options.some(o => o.id === id);
  const state = ['state:enabled', 'state:disabled'].filter(has);
  const ticks = ['state:checked', 'state:unchecked'].filter(has);
  // What follows from a value remembered earlier comes first: it is why the person came back to this element.
  const fromRemembered = options.filter(o => /^text:[A-Z]/.test(o.id)).map(o => o.id);
  // Of the remembered values, at most two lines: the ones true now first.
  const trueNow = (id) => options.find(o => o.id === id)?.now !== false;
  const sameAs = fromRemembered.filter(id => !/:step$/.test(id));
  const fromBefore = [...fromRemembered.filter(id => /:step$/.test(id)), ...sameAs.filter(trueNow), ...sameAs.filter(id => !trueNow(id))].slice(0, 2);
  const words = text === '' ? [] : [...fromBefore, 'text', 'text:number', 'text:like', ...fromRemembered.filter(id => !fromBefore.includes(id))].filter(has);
  const holds = ['value', ...options.filter(o => /^value:/.test(o.id)).map(o => o.id)].filter(has);
  const shown = ['state:visible', 'state:hidden'].filter(has);
  const special = ['stars', 'picture:loaded', 'picture:alt'].filter(has);
  const first = special.length ? special : typed ? [...holds, ...state] : facts.checked != null ? [...ticks, ...state] : clickable ? [...state, ...words.slice(0, 1)] : words;
  // At most four: a card a person reads at a glance. "It is shown" always has its place.
  const top = [...new Set([...first.slice(0, 3), ...shown])].slice(0, 4);
  // A picture or stars with nothing to read: the card says so, and what to do instead.
  let cannot = '';
  if (stars && stars.root === el && !stars.rule) cannot = 'How many stars are filled cannot be read from this page (it is only drawn). To check how it looks, use “The whole page”, then “It looks the same as last time”.';
  else if (!special.length && (kindOf(el) === 'Icon' || kindOf(el) === 'Image') && text === '') cannot = 'This is an image with nothing to read. To check how it looks, use “The whole page”, then “It looks the same as last time”.';
  return { options, facts, countSelector, top, cannot };
}
