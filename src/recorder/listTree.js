// "List or table…" checks, the recorder's half: from the one item (or the one cell) a
// person clicked, the lists it belongs to, each named in plain words ("12 rows · column
// “Total”", "24 cards · their price"), with the selectors a replay finds the same items by.
// The rules themselves and how they are checked: replay/listCheck.js.
//
// A list is a CONTAINER (found at replay like any element, by its selector chain), ITEMS
// inside it (a selector relative to the container) and optionally one PART of each item
// (a selector relative to the item: one column's cell, a card's price).
import { looksGenerated } from '../selectors/landmarks.js';
import { kindOf, stableClasses, seenName, labelBefore, contextName, valueKindOf } from './elementTree.js';
import { suggestName } from './remember.js';
import { secretFieldName } from './ValueExtractor.js';
import { readElementFacts, rememberFrom } from '../replay/elementFacts.js';
import { readListItems, detectListKind, orderOf } from '../replay/listCheck.js';
import { parseNumber } from '../replay/valueCompare.js';

const MAX_LEVELS = 12;
const cssEscape = (s) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : String(s).replace(/[^\w-]/g, c => `\\${c}`));
// A long text is named by its first words: cut at the end of a word, never inside one ("Click
// “Books to Scrape We love being s…”", third look 2026-12-07). One long word is cut as it is.
const cutAtWord = (t, n) => { const head = t.slice(0, n - 1), at = head.lastIndexOf(' '); return `${(/\s/.test(t[n - 1] || '') || at < Math.max(8, Math.floor(n / 2)) ? head : head.slice(0, at)).replace(/[\s,;:.\-–(]+$/, '')}…`; };
const clip = (s, n = 32) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? cutAtWord(t, n) : t; };
const textOf = (el) => String(el?.innerText ?? el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const tagOf = (el) => String(el?.tagName || '').toLowerCase();

const PLURALS = { Row: 'rows', Card: 'cards', 'List item': 'list items', Cell: 'cells', Link: 'links', Button: 'buttons', Box: 'boxes', Text: 'texts', Heading: 'headings', Option: 'options', Image: 'images', Badge: 'badges', Tab: 'tabs', 'Menu item': 'menu items', Section: 'sections', Field: 'fields', Message: 'messages' };
const plural = (kind) => PLURALS[kind] || `${String(kind || 'item').toLowerCase()}s`;

// A selector for `el` inside `item` that finds the same part in the other items: its test
// id, one of its stable classes, its tag when the item has only one such, and last the
// path of tags down to it. Null when `el` is the item itself.
export function relativeSelector(item, el, items = [item]) {
  if (!item || !el || item === el || !item.contains(el)) return null;
  const candidates = [];
  for (const attr of ['data-testid', 'data-test', 'data-qa', 'data-cy', 'data-col', 'data-field', 'data-column']) {
    const v = el.getAttribute?.(attr);
    if (v && !looksGenerated(v)) candidates.push(`[${attr}="${String(v).replace(/"/g, '\\"')}"]`);
  }
  const tag = tagOf(el);
  for (const c of stableClasses(el)) { candidates.push(`.${cssEscape(c)}`); candidates.push(`${tag}.${cssEscape(c)}`); }
  candidates.push(tag);
  // The path of tags from the item down to it, each by its place among its like siblings.
  const steps = [];
  for (let node = el; node && node !== item; node = node.parentElement) {
    const same = Array.from(node.parentElement?.children || []).filter(s => s.tagName === node.tagName);
    steps.unshift(same.length > 1 ? `${tagOf(node)}:nth-of-type(${same.indexOf(node) + 1})` : tagOf(node));
  }
  candidates.push(`:scope > ${steps.join(' > ')}`);
  const finds = (root, sel) => { try { return Array.from(root.querySelectorAll(sel)); } catch { return null; } };
  for (const sel of candidates) {
    const here = finds(item, sel);
    if (!here || here[0] !== el) continue;                 // the first match must be the clicked part
    // It must be there in most of the other items too, or it names something only this one has.
    const others = items.filter(i => i !== item);
    const present = others.filter(i => (finds(i, sel) || []).length > 0).length;
    if (others.length === 0 || present >= Math.ceil(others.length * 0.6)) return sel;
  }
  return null;
}

// How a selection is called in a step: by what its values read ("values like “$29.99”"),
// or by their kind when the kind says something ("buttons", "rows"). Never by a name from
// the site's code ("inventory item price"): owner's review, 2026-11-28.
const PLAIN_KINDS = new Set(['Box', 'Text']);
// `all`: the things the list takes, when they are at hand. Buttons or links that all say
// the same are named by their words: "the buttons “Add to cart”" ("Check buttons: 6 items
// and all the same" did not say which buttons: second review, 2026-12-07).
function valuesLike(el, all = []) {
  const kind = kindOf(el);
  const text = textOf(el);
  if (!PLAIN_KINDS.has(kind) && kind !== 'Cell' && text && text.length <= 30 && all.length > 1 && all.every(e => e && textOf(e) === text)) return `the ${plural(kind)} “${clip(text, 30)}”`;
  // A column of prices by what it is: "all values like “$7.99”: sorted" read as "all are $7.99".
  if (text.length <= 20 && /\d/.test(text) && (/[$€£¥₹]/.test(text) || /^(rs|usd|eur|gbp|inr)\.?\s*\d/i.test(text))) return 'all prices';
  if (!PLAIN_KINDS.has(kind) && kind !== 'Cell') return plural(kind);
  return text ? `all values like “${clip(text, 20)}”` : 'all the values';
}
// A container by words a person sees: its label, or the one heading it has.
function seenContainerName(container) {
  if (!container || !container.getAttribute) return '';
  const aria = container.getAttribute('aria-label');
  if (aria && aria.trim()) return clip(aria);
  const headings = container.querySelectorAll ? container.querySelectorAll(':scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6, :scope > [role="heading"]') : [];
  return headings.length === 1 ? clip(textOf(headings[0])) : '';
}

// The elements under `parent` that are like `el`: the same tag, and the stable classes
// they all share. → { items, selector }.
function likeSiblings(el) {
  const parent = el.parentElement;
  if (!parent) return { items: [el], selector: null };
  const tag = el.tagName;
  const mine = stableClasses(el);
  let same = Array.from(parent.children).filter(s => s.tagName === tag);
  // With style names, siblings that share at least one of them; without, every sibling of the tag.
  if (mine.length) {
    const sharing = same.filter(s => s === el || mine.some(c => s.classList.contains(c)));
    if (sharing.length >= 2) same = sharing;
  }
  const common = mine.filter(c => same.every(s => s.classList.contains(c))).slice(0, 2);
  return { items: same, selector: `:scope > ${tagOf(el)}${common.map(c => `.${cssEscape(c)}`).join('')}` };
}

// A table's columns: [{ index (1-based), label, selector }]. The label is the header's
// text; a column without one is "column N".
export function tableColumns(table, cellTag = 'td') {
  const headRow = table.querySelector(':scope > thead > tr') || Array.from(table.querySelectorAll(':scope > tbody > tr, :scope > tr')).find(r => r.querySelector(':scope > th') && !r.querySelector(':scope > td'));
  const bodyRows = Array.from(table.querySelectorAll(':scope > tbody > tr, :scope > tr')).filter(r => r !== headRow);
  const widest = bodyRows.reduce((n, r) => Math.max(n, r.children.length), headRow ? headRow.children.length : 0);
  const columns = [];
  for (let i = 1; i <= widest; i++) {
    const head = headRow ? headRow.children[i - 1] : null;
    const label = clip(textOf(head) || head?.getAttribute?.('aria-label') || '') || `column ${i}`;
    // A row header (<th scope="row">) is a cell of its column too.
    const first = bodyRows.map(r => r.children[i - 1]).find(Boolean);
    const tag = first ? tagOf(first) : cellTag;
    columns.push({ index: i, label, selector: `:scope > ${tag === 'th' ? 'th' : 'td'}:nth-child(${i})` });
  }
  return columns;
}
function tableName(table) {
  const caption = table.querySelector(':scope > caption');
  const named = textOf(caption) || table.getAttribute('aria-label') || '';
  if (named) return clip(named);
  // The heading right before it names it.
  for (let prev = table.previousElementSibling, i = 0; prev && i < 2; prev = prev.previousElementSibling, i++) {
    if (/^h[1-6]$/i.test(prev.tagName) || prev.getAttribute('role') === 'heading') return clip(textOf(prev));
  }
  return '';
}

// The lists the clicked element belongs to, the most likely first:
// [{ container, items: { selector }, part: { selector, label } | null, title, target,
//    count, itemEls, columns?, column?, clickedItem }].
// `title` is how the line reads in the panel ("12 rows · column “Total”"); `target` is how
// a step names the list ("column “Total” of table “Orders”").
export function listCandidates(clicked) {
  const out = [];
  if (!clicked || clicked.nodeType !== 1) return out;
  const svg = clicked.closest ? clicked.closest('svg') : null;
  if (svg) clicked = svg;

  // A cell of a table: its column, over the table's rows.
  const cell = clicked.closest ? clicked.closest('td, th') : null;
  const row = cell ? cell.parentElement : null;
  const table = row && row.closest ? row.closest('table') : null;
  if (cell && row && table && tagOf(row) === 'tr') {
    const index = Array.from(row.children).indexOf(cell) + 1;
    const columns = tableColumns(table, tagOf(cell));
    const column = columns.find(c => c.index === index) || { index, label: `column ${index}`, selector: `:scope > ${tagOf(cell)}:nth-child(${index})` };
    const items = { selector: table.querySelector(':scope > tbody') ? ':scope > tbody > tr' : ':scope > tr' };
    const part = { selector: column.selector, label: column.label };
    const itemEls = Array.from(table.querySelectorAll(items.selector)).filter(r => r.querySelector(part.selector));
    const name = tableName(table);
    if (itemEls.length >= 1) {
      out.push({
        container: table, items, part, columns, column, itemEls, clickedItem: row, count: itemEls.length, table: true,
        title: `All ${itemEls.length} in the column “${column.label}”`,
        target: `column “${column.label}”${name ? ` of table “${name}”` : ''}`,
      });
    }
  }

  // Repeated items at each level above the click: cards in a grid, items of a list.
  const start = clicked;
  for (let el = clicked, depth = 0; el && el.nodeType === 1 && depth < MAX_LEVELS; el = el.parentElement, depth++) {
    const tag = tagOf(el);
    if (tag === 'body' || tag === 'html') break;
    if (table && (el === cell || el === row || table.contains(el))) continue;   // inside the table: its column is the list
    const { items: sibs, selector } = likeSiblings(el);
    if (sibs.length < 2 || !selector) continue;
    const container = el.parentElement;
    const partSelector = el === start ? null : relativeSelector(el, start, sibs);
    if (el !== start && !partSelector) continue;     // the clicked part cannot be found in the other items
    // A grouping is worth offering when the clicked value's place holds something in most
    // of its items: two halves of one card are "alike" to the page and not to a person.
    if (partSelector) {
      const filled = sibs.filter(i => { try { const part = i.querySelector(partSelector); return part && textOf(part) !== ''; } catch { return false; } }).length;
      if (filled < Math.max(2, Math.ceil(sibs.length * 0.6))) continue;
    }
    const containerName = seenContainerName(container);
    out.push({
      container, items: { selector }, part: partSelector ? { selector: partSelector, label: null } : null, itemEls: sibs, clickedItem: el, count: sibs.length, table: false,
      title: `All ${sibs.length} like it`,
      target: `${valuesLike(start, sibs.map(i => { try { return partSelector ? i.querySelector(partSelector) : i; } catch { return null; } }).filter(Boolean))}${containerName ? ` in “${containerName}”` : ''}`,
    });
  }
  // The table's column first; otherwise the level with the most items, the nearer on a tie:
  // two prices inside one card are a list too, but the 24 cards are the one usually meant.
  const tableFirst = out.filter(c => c.table);
  const rest = out.filter(c => !c.table).map((c, i) => ({ c, i })).sort((a, b) => (b.c.count - a.c.count) || (a.i - b.i)).map(x => x.c);
  // The first is "all like it"; a smaller grouping reads as that.
  rest.forEach((c, i) => { if (i > 0 || tableFirst.length) c.title = `Only the ${c.count} nearest like it`; });
  return [...tableFirst, ...rest];
}

// ── Several clicks: "all like these", or "only these" ───────────────────────

// The headed column of a table a value sits in: { table, row, index, label }; null without one.
function columnOf(el) {
  const cell = el && el.closest ? el.closest('td') : null;
  const row = cell && cell.parentElement, table = row && row.closest('table');
  const head = table && (table.querySelector(':scope > thead > tr') || table.querySelector(':scope > tbody > tr, :scope > tr'));
  if (!head || head === row || !head.querySelector('th')) return null;
  const index = Array.from(row.children).indexOf(cell) + 1;
  const label = head.children[index - 1] ? clip(textOf(head.children[index - 1])) : '';
  return label ? { table, row, index, label } : null;
}
// What a value is called in a sentence, from what the page says about it: the cell before
// it ("Subtotal"), a field's label, its style name. '' when the page says nothing.
export function valueLabel(el) {
  if (!el || el.nodeType !== 1) return '';
  // "Item total: $105.96" names itself: the words before its number.
  const own = textOf(el).match(/^([^\d:：]{2,30}?)\s*[:：]?\s*[^\w\s]?\s*-?\d/);
  if (own && /[^\W\d_]{2,}/.test(own[1])) return clip(own[1].trim(), 40);
  // "4 results" names itself too: the words after its number.
  const after = textOf(el).match(/^[^\w\s]?\d[\d.,]*\s+([^\d]{2,30})$/);
  if (after && /[^\W\d_]{2,}/.test(after[1])) { const w = after[1].trim(); return clip(w.charAt(0).toUpperCase() + w.slice(1), 40); }
  const field = ['input', 'textarea', 'select'].includes(tagOf(el)) ? seenName(el) : '';
  if (field) return clip(field, 40);
  // A cell of a table with headings: its column, and the row it is in ("Due, Smith").
  const col = columnOf(el);
  if (col) { const first = textOf(col.row.children[0]); return clip(col.index > 1 && first ? `${col.label}, ${first}` : col.label, 40); }
  // The label that stands before it; else where it is ("the value in “Sauce Labs Onesie”":
  // a product's price is not the product); else what the page calls a part around it
  // (aria-label); and only when the page says nothing at all, its test id as words.
  const before = labelBefore(el);
  if (before) return before;
  // Every value is named the same way, by what a person sees: what kind of thing it is
  // and whose it is ("Price of Sauce Labs Backpack", "Name of Sauce Labs Backpack"). A
  // name from the site's code ("Inventory item name") is never one (usability review,
  // 2026-12-06: rows read "the value in “…”" beside "Inventory item name").
  const within = contextName(el);
  const kind = valueKindOf(el);
  const Kind = kind.charAt(0).toUpperCase() + kind.slice(1);
  if (within && within !== clip(textOf(el))) return clip(`${Kind} of ${within}`, 48);
  for (let a = el, i = 0; a && i < 3; a = a.parentElement, i++) {
    const aria = a.getAttribute && a.getAttribute('aria-label');
    const words = aria ? aria.replace(/[,:]?\s*\d[\d.,]*\s*\w*$/, '').trim() : '';
    if (words && words.length <= 30 && /[^\W\d_]{2,}/.test(words)) return clip(words, 40);
  }
  // The thing's own name (a product's title): "Name of Sauce Labs Backpack".
  const text = textOf(el);
  if (kind === 'name' && text) return clip(`Name of ${text}`, 48);
  return text && text.length <= 30 ? clip(text, 40) : '';
}
// What one value reads now, as a run reads it ("Remember a value" reads the same way): a
// field by what it holds, anything else by its text. Never a password.
export function valueText(el) {
  if (!el || !el.isConnected) return '';
  const tag = tagOf(el);
  // A field that looks like it holds a secret (a card number, a code, a password shown as
  // text) is not read here: what the panel shows is also kept with the step.
  if (tag === 'input' && secretFieldName(el)) return '';
  const got = rememberFrom({ from: tag === 'input' || tag === 'textarea' || tag === 'select' ? 'value' : 'text' }, readElementFacts(el, {}));
  return got.ok ? got.value : '';
}
export const valueFrom = (el) => (['input', 'textarea', 'select'].includes(tagOf(el)) ? 'value' : 'text');

// From SEVERAL elements a person clicked, the list they are examples of: everything under
// their nearest common parent that sits where they sit. At each level down from that
// parent the examples agree on a tag, on the style names they share, and (only where they
// all sit at the same place among their like siblings, and no shared style name tells
// them apart) on that place: so two prices in two different rows of cards give every
// price of every card, and not the names beside them. Null when the examples are not the
// same kind of thing.
export function listFromExamples(examples) {
  const given = [...new Set((examples || []).filter(e => e && e.nodeType === 1 && e.isConnected))];
  if (given.length < 2) return null;
  return listOf(given) || listOf(sameSpot(given));
}
// A shop that slides a copy of the product over it while the pointer is there: one click
// takes the name below, the next the copy of another's. The copies that sit where the first
// one sits, by the same words, are what was meant.
function sameSpot(els) {
  const path = (e, root) => { const out = []; for (let n = e; n && n !== root; n = n.parentElement) out.unshift(n.tagName + stableClasses(n).join('.')); return out.join('>'); };
  let root = els[0].parentElement;
  while (root && !els.every(e => root.contains(e))) root = root.parentElement;
  if (!root) return null;
  for (const like of els) {
    const want = path(like, root);
    const all = Array.from(root.querySelectorAll(tagOf(like))).filter(n => path(n, root) === want);
    const out = els.map(e => (path(e, root) === want ? e : all.find(n => textOf(n) === textOf(e))));
    if (out.every(Boolean) && new Set(out).size === els.length) return out;
  }
  return null;
}
function listOf(els) {
  if (!els) return null;
  let container = els[0].parentElement;
  while (container && !els.every(e => container.contains(e))) container = container.parentElement;
  if (!container || tagOf(container) === 'html') return null;
  const chains = els.map(e => { const out = []; for (let n = e; n && n !== container; n = n.parentElement) out.unshift(n); return out; });
  const depth = chains[0].length;
  let selector = null;
  if (depth >= 1 && chains.every(c => c.length === depth)) {
    const steps = [];
    for (let level = 0; level < depth; level++) {
      const nodes = chains.map(c => c[level]);
      const tag = tagOf(nodes[0]);
      if (!nodes.every(n => tagOf(n) === tag)) { steps.length = 0; break; }
      const shared = stableClasses(nodes[0]).filter(c => nodes.every(n => n.classList.contains(c))).slice(0, 2);
      const places = nodes.map(n => { const same = Array.from(n.parentElement.children).filter(s => s.tagName === n.tagName); return same.length > 1 ? same.indexOf(n) + 1 : 0; });
      const samePlace = places[0] > 0 && places.every(p => p === places[0]) && new Set(nodes).size > 1;
      steps.push(`${tag}${shared.map(c => `.${cssEscape(c)}`).join('')}${samePlace && !shared.length ? `:nth-of-type(${places[0]})` : ''}`);
    }
    if (steps.length) selector = `:scope > ${steps.join(' > ')}`;
  }
  if (!selector) {
    // At different depths: what the examples themselves share, wherever they sit.
    const tag = tagOf(els[0]);
    if (!els.every(e => tagOf(e) === tag)) return null;
    const shared = stableClasses(els[0]).filter(c => els.every(e => e.classList.contains(c))).slice(0, 2);
    if (!shared.length) return null;
    selector = `${tag}${shared.map(c => `.${cssEscape(c)}`).join('')}`;
  }
  let itemEls;
  try { itemEls = Array.from(container.querySelectorAll(selector)); } catch { return null; }
  if (!els.every(e => itemEls.includes(e))) return null;
  const containerName = seenContainerName(container);
  const doubt = likenessDoubt(els, itemEls);
  return {
    container, items: { selector }, part: null, itemEls, clickedItem: els[0], count: itemEls.length, table: false, byExample: true, doubt,
    title: doubt ? `Everything in the same block (${itemEls.length} things)` : itemEls.length === els.length ? `All like these, also when there are more (${itemEls.length} now)` : `All ${itemEls.length} like the ${els.length} you clicked`,
    target: `${valuesLike(els[0], itemEls)}${containerName ? ` in “${containerName}”` : ''}`,
  };
}
// Is "all like the ones you clicked" a guess a person would not make? The page calls
// things alike that only share a tag: three totals that sit side by side took in "Payment
// Information:" and six more lines (review on a real shop, 2026-11-28). A reason in words
// when the others are not the same kind of thing as the clicked ones; null when they are.
export function likenessDoubt(clicked, all) {
  const others = all.filter(e => !clicked.includes(e));
  if (!others.length) return null;
  const isNumber = (e) => { const t = textOf(e); return t !== '' && t.length <= 60 && parseNumber(t) != null; };
  const clickedNumbers = clicked.every(isNumber);
  const otherNumbers = others.filter(isNumber).length;
  if (clickedNumbers && otherNumbers < others.length) return 'some of the others hold no number';
  if (others.some(e => textOf(e) === '') && clicked.every(e => textOf(e) !== '')) return 'some of the others are empty';
  // Nothing but their tag in common, and more of them than were clicked.
  const shared = stableClasses(clicked[0]).filter(c => clicked.every(e => e.classList.contains(c)));
  const sameShape = (e) => e.children.length === clicked[0].children.length;
  // One in each of several parts of the same kind (the name in every product's card).
  const parents = all.map(e => e.parentElement);
  if (!shared.length && new Set(parents).size === all.length && stableClasses(parents[0]).some(c => parents.every(p => p && p.classList.contains(c)))) return null;
  if (!shared.length && !others.every(sameShape)) return 'the others are built differently';
  return null;
}
// One item taken OUT of a list ("all like them, but not this one"): the list's selector
// with what tells that item apart from every other one. A style name only it has, or its
// being the first or the last of its parent (a heading row, a "Load more" card, a totals
// row). Null when nothing tells it apart: a run could not leave it out either.
export function withoutItem(candidate, clicked) {
  if (!candidate || candidate.each || !candidate.items || !clicked) return null;
  let items;
  try { items = Array.from(candidate.container.querySelectorAll(candidate.items.selector)); } catch { return null; }
  const item = items.find(i => i === clicked || i.contains(clicked));
  if (!item || items.length < 2) return null;
  const others = items.filter(i => i !== item);
  const own = stableClasses(item).find(c => others.every(o => !o.classList.contains(c)));
  let not = own ? `:not(.${cssEscape(own)})` : null;
  if (!not && items[0] === item && !item.previousElementSibling) not = ':not(:first-child)';
  if (!not && items[items.length - 1] === item && !item.nextElementSibling) not = ':not(:last-child)';
  if (!not) return null;
  const selector = `${candidate.items.selector}${not}`;
  let left;
  try { left = Array.from(candidate.container.querySelectorAll(selector)); } catch { return null; }
  if (left.includes(item) || left.length !== items.length - 1) return null;
  const out = (candidate.leftOut || 0) + 1;
  return { ...candidate, items: { selector }, itemEls: left, count: left.length, leftOut: out, clickedItem: left.includes(candidate.clickedItem) ? candidate.clickedItem : left[0], title: `${String(candidate.title).replace(/ \(\d+ left out\)$/, '')} (${out} left out)` };
}

// The values a person clicked, and only those: each is found by itself at a run.
export function eachCandidate(els, labels = []) {
  const list = (els || []).filter(e => e && e.nodeType === 1);
  const named = list.map((el, i) => (labels[i] != null ? labels[i] : valueLabel(el)));
  const shown = named.filter(Boolean);
  // Values of one column, with no names given by hand: the column says it all.
  const cols = list.map(columnOf);
  const oneColumn = list.length > 1 && labels.every(l => l == null) && cols.every(c => c && c.table === cols[0].table && c.index === cols[0].index) ? cols[0].label : '';
  return {
    each: true, els: list, labels: named, container: list[0] || null, items: null, part: null, itemEls: list, clickedItem: list[0] || null, count: list.length, table: false,
    title: list.length === 1 ? 'Only this one value' : `Only the ${list.length} you clicked`,
    target: oneColumn ? `${list.length} values of the column “${oneColumn}”` : list.length === 1 ? (named[0] || 'one value') : `${list.length} values${shown.length === list.length ? `: ${clip(shown.join(', '), 60)}` : ''}`,
  };
}

// What the chosen list reads now, for the panel: its items' texts, what they read as and
// how they are ordered. `dateOrder`: how this page writes a date like 03/04/2026.
export function listFacts(candidate, dateOrder = 'mdy') {
  if (candidate.each) {
    const texts = candidate.els.map(valueText);
    const by = detectListKind(texts, dateOrder);
    return { texts, count: texts.length, by, order: orderOf(texts, by, dateOrder) };
  }
  const read = readListItems(candidate.container, { items: candidate.items, part: candidate.part });
  const texts = read.items.map(i => i.text);
  const by = detectListKind(texts, dateOrder);
  return { texts, count: texts.length, by, order: orderOf(texts, by, dateOrder) };
}

// For a table: the column a row is best found by. The first other column whose cells all
// differ (an id, a name); failing that the first other column.
export function keyColumn(candidate) {
  if (!candidate || !candidate.table || !candidate.columns) return null;
  const others = candidate.columns.filter(c => c.index !== candidate.column.index);
  const cellsOf = (col) => candidate.itemEls.map(r => { const c = r.querySelector(col.selector); return c ? textOf(c) : null; }).filter(t => t != null);
  const unique = others.find(col => { const t = cellsOf(col); return t.length >= 2 && t.every(x => x !== '') && new Set(t).size === t.length; });
  return unique || others[0] || null;
}
// The text of the clicked row's cell in `column`.
export function rowKeyText(candidate, column) {
  if (!candidate || !column || !candidate.clickedItem) return '';
  const c = candidate.clickedItem.querySelector(column.selector);
  return c ? textOf(c) : '';
}
