// {{NAME}} inside what a step looks for on the page: its selectors, the frames it is in, the parts a
// check names. The same file, letter for letter, in the runner (src/engine), the backend (src/lib),
// the command line (src/mirror) and the recorder (src/replay): backend selectorVariables.test.js and
// the recorder's mirrors.test.js fail when they drift apart.
//
// A value is put in so that the selector still says what it said: "O'Brien" inside '…' would end the
// quotes. Inside quotes the value is written the way that kind of selector writes it; outside quotes
// (//li[{{ROW}}], or a whole selector kept in a variable) it is put in as it is.
//
// Only a name in capitals counts (what a variable can be called): a page that shows "{{first_name}}"
// is looked for with those letters.
const IN_SELECTOR = /\{\{\s*([A-Z][A-Z0-9_]*)\s*\}\}/g;
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const put = (text, variables, write = (v) => v) => text.replace(IN_SELECTOR, (whole, name) => (has(variables, name) ? write(String(variables[name] ?? '')) : whole));

export const LOCATOR_FIELDS = [1, 2, 3, 4, 5, 6, 7].map(i => `locator_value_${i}`);
export const selectorNames = (text) => (typeof text === 'string' && text.includes('{{') ? [...text.matchAll(IN_SELECTOR)].map(m => m[1]) : []);

// XPath has no way to write a quote inside the same quotes: the other kind, or concat().
function xpathText(text, quote) {
  if (!text.includes(quote)) return quote + text + quote;
  const other = quote === "'" ? '"' : "'";
  if (!text.includes(other)) return other + text + other;
  return `concat(${text.split("'").map(piece => `'${piece}'`).join(`, "'", `)})`;
}
const isXPath = (part) => /^\s*(?:xpath=|\(*\/|\.\/)/.test(part);

export function fillSelector(selector, variables = {}) {
  if (!selectorNames(selector).some(n => has(variables, n))) return selector;
  return selector.split(' >> ').map((part) => {
    if (isXPath(part)) {
      return part.replace(/'[^']*'|"[^"]*"|[^'"]+/g, (piece) => {
        const quote = piece[0];
        if ((quote !== "'" && quote !== '"') || piece.length < 2) return put(piece, variables);
        const inside = piece.slice(1, -1), filled = put(inside, variables);
        return filled === inside ? piece : xpathText(filled, quote);
      });
    }
    const json = /^\s*text=/.test(part);
    return part.replace(/'(?:\\[^]|[^'\\])*'|"(?:\\[^]|[^"\\])*"|[^'"]+/g, (piece) => {
      const quote = piece[0];
      if ((quote !== "'" && quote !== '"') || piece.length < 2) return put(piece, variables);
      return quote + put(piece.slice(1, -1), variables, (v) => (json ? JSON.stringify(v).slice(1, -1) : v.replace(/\\/g, '\\\\').split(quote).join(`\\${quote}`).replace(/\r?\n/g, '\\a '))) + quote;
    });
  }).join(' >> ');
}

// Several selectors for one element. When the first holds a variable, those without one were recorded
// for ONE value (the 23rd of December): together they would outvote the first and the step would act
// on the old one. They are left out, so the step finds what the variable says or fails saying so.
export const heldBack = (selectors) => {
  const list = (selectors || []).map(s => (typeof s === 'string' && s.trim() ? s : null));
  const first = list.find(Boolean);
  if (!first || !selectorNames(first).length) return list.map(() => false);
  return list.map(s => !!s && !selectorNames(s).length);
};
export function fillSelectors(selectors, variables) {
  const out = heldBack(selectors);
  return selectors.map((s, i) => (out[i] ? null : typeof s === 'string' ? fillSelector(s, variables) : s));
}

// The settings of a step hold selectors too (what a list's items are, what a scan leaves out).
const ONE = /^(?:selector|css|xpath|element\d?Selector|locator_value_\d)$/i;
const SEVERAL = /^(?:selectors|locators|locatorValues|element\d?Selectors)$/;
// A rule whose expected value, name, path or address was a variable that is empty in this run says so
// (`emptied: { value: 'WORD' }`, markEmptied): the engine then fails it instead of comparing with nothing
// (valueCompare.js emptiedReason). What a person left empty has no such mark.
const RULE_FIELDS = ['value', 'name', 'headerName', 'path', 'which', 'urlPattern', 'requestBodyContains', 'responseBodyContains', 'expectedStatus'];
const ANY_NAME = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/;
export function emptiedName(before, after) {
  const m = typeof before === 'string' && typeof after === 'string' && after.trim() === '' ? ANY_NAME.exec(before) : null;
  return m ? m[1] : null;
}
const isRule = (o, key) => typeof o.op === 'string' || typeof o.kind === 'string' || typeof o.urlPattern === 'string' || key === 'expectedCalls';
// What is sent as it is (a request's body may hold "op" and "value" of its own), and locators, carry no mark.
const NOT_RULES = new Set(['body', 'headers', 'code', 'other']);
function markEmptied(before, after, key = '') {
  if (NOT_RULES.has(key) || !before || !after || typeof before !== 'object') return after;
  if (Array.isArray(before)) return before.length === after.length ? after.map((v, i) => markEmptied(before[i], v)) : after;
  const out = Object.fromEntries(Object.entries(after).map(([k, v]) => [k, markEmptied(before[k], v, k)]));
  const gone = isRule(before, key) ? RULE_FIELDS.filter(k => emptiedName(before[k], after[k])) : [];
  return gone.length ? { ...out, emptied: { ...after.emptied, ...Object.fromEntries(gone.map(k => [k, emptiedName(before[k], after[k])])) } } : out;
}

export function fillNode(node, variables, text, key = '') {
  if (typeof node === 'string') return ONE.test(key) || key === 'ignore' ? fillSelector(node, variables) : text(node, variables);
  if (Array.isArray(node)) {
    if (SEVERAL.test(key) && node.every(n => typeof n === 'string')) return fillSelectors(node, variables).filter(s => s != null);
    return node.map(n => fillNode(n, variables, text, key === 'ignore' ? key : ''));
  }
  if (node && typeof node === 'object') return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, fillNode(v, variables, text, k)]));
  return node;
}

const parsed = (v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return null; } };
const same = (text) => text;
// "The gap to another element": that one's places. (The rest of a step that remembers is its own: a name it gives is no name it uses.)
const gapSpec = (a) => { const s = (a?.action_type ?? a?.actionType) === 'remember' && String(a.value ?? '').includes('"other"') ? parsed(a.value) : null; return s && s.other && typeof s.other === 'object' ? s : null; };
// The step's own places beside its value and address: selectors, frames, a spacing or design check's
// two elements, the headers of one "Go to". Only what changed is in the answer.
export function fillPlaces(action, variables = {}) {
  const out = {};
  const chain = LOCATOR_FIELDS.map(f => action[f]);
  if (chain.some(s => selectorNames(s).length)) fillSelectors(chain, variables).forEach((s, i) => { if (s !== chain[i]) out[LOCATOR_FIELDS[i]] = s; });
  const frames = parsed(action.frame_chain);
  if (Array.isArray(frames) && JSON.stringify(frames).includes('{{')) out.frame_chain = fillNode(frames, variables, put);
  const check = parsed(action.visual_check_data);
  if (check && typeof check === 'object' && JSON.stringify(check).includes('{{')) out.visual_check_data = fillNode(check, variables, same);
  const gap = gapSpec(action);
  if (gap && JSON.stringify(gap.other).includes('{{')) out.value = JSON.stringify({ ...gap, other: fillNode(gap.other, variables, same) });
  const headers = parsed(action.extra_headers);
  if (headers && typeof headers === 'object' && JSON.stringify(headers).includes('{{')) out.extra_headers = fillNode(headers, variables, put);
  return out;
}
// The names those places use. `kept`: not those of a selector that is held back (it has none anyway).
// The settings of a step, filled in and marked.
export const fillSettings = (node, variables, text) => markEmptied(node, fillNode(node, variables, text));

export function placeNames(action) {
  const out = new Set();
  const add = (text) => { for (const n of selectorNames(text)) out.add(n); };
  for (const f of LOCATOR_FIELDS) add(action?.[f]);
  const deep = (node, key, onlySelectors) => {
    if (typeof node === 'string') { if (!onlySelectors || ONE.test(key) || SEVERAL.test(key)) add(node); } else if (Array.isArray(node)) node.forEach(n => deep(n, key, onlySelectors));
    else if (node && typeof node === 'object') Object.entries(node).forEach(([k, v]) => deep(v, k, onlySelectors));
  };
  deep(parsed(action?.frame_chain), '', false);
  deep(parsed(action?.visual_check_data), '', true);
  deep(gapSpec(action)?.other, '', true);
  deep(parsed(action?.extra_headers), '', false);
  return out;
}

// A variable that is written wrong, so that it would be typed or looked for as those very letters:
// {{USERNAME}), {{USERNAME}, {{{{USERNAME}}}}. → { text, name, doubled } or null.
// ({"a":{{N}}} is right: the last brace belongs to the text around it.)
export function writtenWrong(text) {
  if (typeof text !== 'string' || !text.includes('{{')) return null;
  const twice = /\{\{\s*\{\{\s*([A-Z][A-Z0-9_]*)\s*\}\}(?:\s*\}\})?/.exec(text);
  if (twice) return { text: twice[0], name: twice[1], doubled: true };
  for (const m of text.matchAll(/\{\{\s*([A-Z][A-Z0-9_]*)(?![A-Za-z0-9_])/g)) {
    const after = /^\s*(?:$|\}(?!\})[)\]>]?|[)\]>]+)/.exec(text.slice(m.index + m[0].length));
    if (after) return { text: m[0] + after[0], name: m[1], doubled: false };
  }
  return null;
}
