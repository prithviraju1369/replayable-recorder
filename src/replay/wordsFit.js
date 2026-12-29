// Is what a check found the thing it was recorded on? A check's selectors include some that
// name it ("the button reading “Save”") and some that only say where or how it is drawn (a
// class, a place in the page). When none of the first kind finds anything, the second kind
// happily finds a neighbour: "View Details" was checked in place of "View All 40 Properties",
// and "is shown" passed on it. `wordsOf` says which words the thing must have, and how to look
// for it when a part of them may change ("View All … Properties").
//
// Used by checks (assert-element-visible, assert-element-has: `wordsOf`) and, far less strictly,
// by steps that click (`wordsToAct`).
//
// WHOLE-FILE MIRROR: identical, byte for byte, to the extension's src/replay/wordsFit.js
// (runner/src/engine/mirrors.test.js compares them). Change both. The judging itself runs in
// the page: locatorConsensus.js (runner) and selectors/consensus.js (extension).
import { execPattern } from './valueCompare.js';

export function locatorsOf(action) { return [1, 2, 3, 4, 5, 6, 7].map(i => action[`locator_value_${i}`]).filter(Boolean); }
const collapse = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const CHAIN = ' >> ';

// The last step of an XPath: { before, own }. Slashes inside brackets and quotes belong to a
// condition. A trailing "(…)[2]" is a place among matches, so there is no such step.
function lastStep(xpath) {
  let depth = 0, quote = '', at = -1;
  for (let i = 0; i < xpath.length; i++) {
    const ch = xpath[i];
    if (quote) { if (ch === quote) quote = ''; continue; }
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === '[' || ch === '(') depth++;
    else if (ch === ']' || ch === ')') depth--;
    else if (ch === '/' && depth === 0) at = i;
  }
  return { before: xpath.slice(0, at + 1), own: xpath.slice(at + 1) };
}
const isXPath = (s) => /^(?:xpath=)?\(?\.?\//.test(s);
const OWN_WORDS = /\[normalize-space\(\.\)=(?:'([^']*)'|"([^"]*)")\]/;

// The words a selector finds its element by, or null.
export function wordsInSelector(selector) {
  const s = String(selector || '').trim();
  if (isXPath(s)) { const m = lastStep(s).own.match(OWN_WORDS); return m ? collapse(m[1] ?? m[2]) : null; }
  const part = s.split(CHAIN).pop().trim();
  if (!part.startsWith('text=')) return null;
  try { return collapse(JSON.parse(part.slice(5))); } catch (e) { return collapse(part.slice(5).replace(/^["']|["']$/g, '')); }
}

// How much a selector says about WHICH element it finds: 'name' (its words, a test id, a
// label…), 'look' (a class, a tag, a role) or 'place' (a position in the page).
const NEAREST = /\/ancestor::\*\[position\(\)<=\d+\]\[.*\]\[1\]\/\//;
export function selectorSays(selector) {
  // "The button nearest to “Oak desk”" (…/ancestor::*[position()<=4][.//button][1]//button): the
  // [1] is how near, not a place in the page.
  const s = String(selector || '').trim().replace(NEAREST, '//');
  if (/^\(?\/html\b/.test(s) || /\[\d+\]/.test(s.replace(/'[^']*'|"[^"]*"/g, '')) || /:(?:nth|first|last|only)-/.test(s)) return 'place';
  const own = isXPath(s) ? lastStep(s).own : s.split(CHAIN).pop().trim().split(/\s*[>+~]\s*|\s+(?![^[]*\])/).pop();
  if (wordsInSelector(s) != null || /normalize-space\(/.test(own)) return 'name';
  if (/[@[](?:data-[\w-]+|id|name|aria-label|aria-labelledby|placeholder|title|alt|href|for)\s*[~|^$*]?=/.test(own) || /^[\w-]*#/.test(own)) return 'name';
  // The one thing of its kind in a named part of the page: //div[@data-testid='pwd']//input.
  if (isXPath(s) && /^[a-z][\w-]*$/i.test(own) && /[@](?:data-[\w-]+|id|name|aria-label)=/.test(s)) return 'name';
  return 'look';
}

const lettersIn = (parts) => (parts.join('').match(/\p{L}/gu) || []).length;
// The parts of a text that stay, between what changes; '' at an end that may change.
const NUMBER = /\d[\d.,]*/;   // the page's half (keepFitting) splits at the same
const splitAtNumbers = (text) => collapse(text).split(NUMBER);

// The text rules that say themselves what the words must be: these judge the words alone.
const SAYS_NOTHING = new Set(['notEmpty']);

function literal(text) { return text.includes("'") ? (text.includes('"') ? null : `"${text}"`) : `'${text}'`; }

// The same selector, for any text with these parts in it. What it finds is still judged in the
// page, so "starts with" and the order need not be said here. Null when it cannot be written.
function relax(selector, fixed) {
  const s = String(selector || '').trim();
  if (wordsInSelector(s) == null) return null;
  if (isXPath(s)) {
    const wanted = fixed.map(collapse).filter(Boolean).map(literal);
    if (!wanted.length || wanted.includes(null)) return null;
    const { before, own } = lastStep(s);
    const said = own.match(OWN_WORDS)[0], loose = wanted.map(w => `[contains(normalize-space(.), ${w})]`).join('');
    // "The button nearest to …" says the button's words twice: in the search for it as well.
    return (NEAREST.test(s) ? before.split(said).join(loose) : before) + own.replace(said, () => loose);
  }
  const parts = s.split(CHAIN);
  parts[parts.length - 1] = 'reads=';
  return parts.join(CHAIN);
}

// What a check's element must read, from the step as it was recorded:
//   { parts, numbers, always, reads, says: ['name' | 'look' | 'place'…], relaxed: [selector | null…] }
//   parts    the words that stay, lower case, in their order ("view all ", " properties")
//   numbers  only a number may stand between them; false: anything may
//   always   the check itself says how it must read, so nothing else will do
//   reads    the same for a person: “View All … Properties”
// Null when the step knows no words, or its own rule compares them (then that rule's own
// answer, "it reads “Pending”", is the better one).
export function wordsOf(action, locators) {
  if (action && action.first_selector_only === true) return null;   // a person said: this selector, and what it finds
  const list = (locators || []).map(String);
  const recorded = list.map(wordsInSelector).find(w => w) || null;
  let rules = [];
  if (action && action.action_type === 'assert-element-has') {
    try { const spec = typeof action.value === 'string' ? JSON.parse(action.value) : action.value; rules = (spec && spec.rules) || []; } catch (e) { return null; }
  } else if (action && action.input_type === 'validate' && action.value) return null;
  const about = (Array.isArray(rules) ? rules : []).filter(r => r && r.kind === 'text' && !SAYS_NOTHING.has(r.op));
  const says = list.map(selectorSays);
  if (about.length) {
    const rule = about.find(r => r.op === 'matches');
    if (!rule || about.length > 1 || !recorded) return null;
    // Only when the recorded words fit the pattern: a pattern written about something else
    // since then says nothing about how to find it.
    const ran = execPattern(rule.value, recorded);
    if (!ran.ok || !ran.match) return null;
    const like = typeof rule.like === 'string' && rule.like.includes('…') ? rule.like : null;
    const whole = like ? like.split('…') : /\\d/.test(String(rule.value)) ? splitAtNumbers(recorded) : null;
    // A pattern found anywhere in the text says nothing about how it begins and ends.
    if (!whole || lettersIn(whole) < 3) return null;
    const anchored = /^\^/.test(String(rule.value)) && /\$$/.test(String(rule.value));
    const kept = anchored ? whole : ['', ...whole, ''];
    return { parts: kept.map(p => p.replace(/\s+/g, ' ').toLowerCase()), numbers: !like && anchored, always: true, reads: collapse(whole.join('…')), says, relaxed: list.map(s => relax(s, whole)) };
  }
  if (!recorded || recorded.includes('{{')) return null;
  const parts = splitAtNumbers(recorded).map(p => p.toLowerCase());
  if (lettersIn(parts) < 3) return null;   // "$29.99", "3": data, not a name
  return { parts, numbers: true, always: false, reads: recorded, says, relaxed: list.map(() => null) };
}

// What a step that clicks was recorded on, in its own words, or null. It takes a renamed or moved
// button as before; what it no longer takes is another thing that merely stands where the button
// stood: signed in already, "Hello, Ana" was clicked for "Sign in", and then "Sign out".
const CLICKS = new Set(['click', 'dblclick', 'rightclick', 'hover']);
export function wordsToAct(action, locators) {
  if (!action || !CLICKS.has(action.action_type) || action.first_selector_only === true) return null;
  const list = (locators || []).map(String), recorded = list.map(wordsInSelector).find(w => w) || null;
  if (!recorded || recorded.includes('{{')) return null;
  const parts = splitAtNumbers(recorded).map(p => p.toLowerCase());
  if (lettersIn(parts) < 3) return null;
  return { acts: true, parts, numbers: true, always: false, reads: recorded, says: list.map(selectorSays), relaxed: list.map(() => null) };
}

export function wordsMissing(timeoutMs, words, closest) {
  const near = collapse(closest);
  return `Not found on the page after ${Math.round(timeoutMs / 100) / 10} s: nothing there reads “${words.reads}”.${near ? ` The closest reads “${near.length > 80 ? `${near.slice(0, 79)}…` : near}”.` : ''}`;
}

// An empty list whose box only a place in the page found ("the second box in the third part"):
// most likely another layout, and not this list with nothing in it. Said with the failure.
export function onlyItsPlace(locatorLog, count) {
  if (count > 0 || !locatorLog || !(locatorLog.index > 1) || selectorSays(locatorLog.used) !== 'place') return '';
  return '. The list itself was not found, only the place where it was when the test was recorded: the page may have another layout now';
}
