// Reading what a page shows as text, a number, a date or a colour, and comparing it with
// what a check expects. One meaning in every place that evaluates a check: the runner, the
// extension's in-browser replay and the recorder's live preview.
//
// WHOLE-FILE MIRROR: identical, byte for byte, to the extension's src/replay/valueCompare.js
// (runner/src/engine/mirrors.test.js compares them). Change both. No imports.
//
// Text:    equals | notEquals (exact, spaces collapsed) | contains | notContains (both ignore
//          case, unless the rule says `matchCase`) | matches (a pattern: `^\d+ items$`, or
//          `/total/i`) | empty | notEmpty
// Number:  numEquals | gt | gte | lt | lte. The shown text is read as a number ("$1,234.50",
//          "1.234,50 €", "12 %"); the expected side may be a sum: "12.00 + 3.36", "(4 + 1) * 2".
//          Numbers are compared as they are written, whole numbers digit by digit ("Numbers,
//          kept as they are written" below).
// Date:    dateEquals (the same day) | dateBefore | dateAfter. ISO, "27 Nov 2026",
//          "Nov 27, 2026", and 11/27/2026 read by `dateOrder` ('mdy' or 'dmy').

export const TEXT_OPS = ['equals', 'notEquals', 'contains', 'notContains', 'matches', 'empty', 'notEmpty'];
export const NUMBER_OPS = ['numEquals', 'gt', 'gte', 'lt', 'lte'];
export const DATE_OPS = ['dateEquals', 'dateBefore', 'dateAfter'];
export const VALUE_OPS = [...TEXT_OPS, ...NUMBER_OPS, ...DATE_OPS];
export const OPS_WITHOUT_EXPECTED = ['empty', 'notEmpty'];

// ── A variable that came out empty ───────────────────────────────────────────
// Every text contains "", so "contains {{WORD}}" passes on any page when WORD is empty in the run.
// Where a variable is filled in, a rule whose field held one and is blank afterwards is marked
// `emptied: { value: 'WORD' }` (selectorVariables.js fillSettings). A rule left empty by the person has
// no such mark and stays what it was.
export const emptiedBy = (rule, field = 'value') => (rule && rule.emptied && typeof rule.emptied === 'object' && typeof rule.emptied[field] === 'string' ? rule.emptied[field] : null);
export const emptiedNote = (name, what = 'compare with') => `the variable ${name} is empty in this run, so there is nothing to ${what}: give it a value`;
// These still say something of an empty value: "is “”", "is not “”".
const EMPTY_IS_AN_ANSWER = ['equals', 'notEquals', 'empty', 'notEmpty', 'exists', 'notExists'];
// Why a rule cannot be judged because of an empty variable, or null when it can.
export function emptiedReason(rule) {
  const sought = emptiedBy(rule, 'name') || emptiedBy(rule, 'headerName') || emptiedBy(rule, 'path');
  if (sought) return emptiedNote(sought, 'look for');
  return emptiedBy(rule) && !EMPTY_IS_AN_ANSWER.includes((rule && rule.op) || 'equals') ? emptiedNote(emptiedBy(rule)) : null;
}
// The rule as the person wrote it: what a run keeps of it carries no mark.
export function unmarked(rule) {
  if (!rule || !rule.emptied) return rule;
  const { emptied: _gone, ...plain } = rule;
  return plain;
}

export const collapse = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
export const clipText = (s, n = 120) => { const t = collapse(s); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

// ── Numbers ──────────────────────────────────────────────────────────────────

// The first number in a text, written the way JavaScript reads one ("-1234.5"), or null.
// Thousands and decimal marks are told apart by how they are used: with both "," and "." the
// later one is the decimal mark; a single "," with exactly three digits after it is a
// thousands mark ("1,234"), otherwise a decimal one ("1,5", "12,50"); several of the same
// mark are thousands marks; spaces and apostrophes between digits are thousands marks. A
// minus (or the typographic −) before it counts.
function numberText(text) {
  const s = String(text == null ? '' : text).replace(/[   ]/g, ' ');
  // A text that is, as a whole, a number the way JavaScript writes a very small or a very
  // large one ("1e-7" is 0.0000001, "1.5e+21"): a value a run remembered from an API answer
  // comes like that. Read whole. (Until 2026-12-06 it read as its first digits: "1e-7" was 1.)
  const sci = s.match(/^\s*([-+−]?)(\d+(?:\.\d+)?)[eE]([-+−]?)(\d+)\s*$/);
  if (sci) return `${sci[1] === '-' || sci[1] === '−' ? '-' : ''}${sci[2]}e${sci[3] === '-' || sci[3] === '−' ? '-' : ''}${sci[4]}`;
  // The sign belongs to the number only when nothing but a currency mark sits between
  // them, and when it does not join two words ("Order A-1023" is 1023).
  const m = s.match(/((?<![A-Za-z0-9])[-−]\s?)?(?:[^\d\s\-−]{0,3}\s?)?(\d[\d.,' ]*\d|\d)/);
  if (!m) return null;
  const negative = !!m[1];
  let body = m[2].replace(/[' ]/g, '');
  // A number is not followed by more digits groups separated by spaces that we kept: trim
  // trailing marks ("1,234." at the end of a sentence).
  body = body.replace(/[.,]+$/, '');
  const dots = (body.match(/\./g) || []).length, commas = (body.match(/,/g) || []).length;
  let normal;
  if (dots && commas) {
    const decimal = body.lastIndexOf('.') > body.lastIndexOf(',') ? '.' : ',';
    const thousands = decimal === '.' ? ',' : '.';
    normal = body.split(thousands).join('').replace(decimal, '.');
  } else if (commas === 1) {
    const [head, tail] = body.split(',');
    normal = tail.length === 3 && head.length <= 3 && head !== '0' ? head + tail : `${head}.${tail}`;
  } else if (commas > 1) {
    normal = body.split(',').join('');
  } else if (dots > 1) {
    normal = body.split('.').join('');
  } else {
    normal = body;
  }
  return `${negative ? '-' : ''}${normal}`;
}
// The first number in a text as a JavaScript number, or null: for showing, sorting and
// adding up a list. A comparison reads the number as it is written (exactNumber below).
export function parseNumber(text) {
  const t = numberText(text);
  if (t == null) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

// ── Numbers, kept as they are written ────────────────────────────────────────
// JavaScript's own numbers lose digits: 0.1 + 0.2 comes out as 0.30000000000000004, and past
// 9007199254740992 a whole number is rounded. Until 2026-12-06 two numbers therefore counted
// as the same when they differed by less than a millionth of their size, and so from one
// million upward a difference of 1 was not seen: order 10000235 "was" order 10000234, and a
// total "had grown by 1" when nothing had been added. A comparison now reads a number as it
// is written: its digits as one whole number (a BigInt, however long) and how many of them
// stand after the point. 43.35 is { digits: 4335, places: 2 }. Adding, taking away and
// multiplying such numbers is exact; a division is carried to 30 digits.
//   - Two whole numbers are the same only when every digit is.
//   - Two numbers that are not both whole are the same when they are written the same, or
//     when they differ by no more than binary arithmetic itself leaves behind (NOISE): a
//     site that adds 0.1 and 0.2 its own way shows 0.30000000000000004 for 0.3.
// (No BigInt is written as a literal, and none is raised to a power: this file is also built
// for targets that would not take either.)
const ZERO = BigInt(0), TEN = BigInt(10);
const tenTo = (k) => BigInt(`1${'0'.repeat(k)}`);
const DECIMAL = /^([-+]?)(\d+)(?:\.(\d*))?(?:[eE]([-+]?\d+))?$/;
// A number written longer than this is read as JavaScript reads it (no page shows one).
const EXACT_LENGTH = 400;
// Two different numbers of up to 14 digits are always further apart than this, relative to
// their size; what binary arithmetic leaves behind is nearer.
const NOISE = 5e-15;
function tidy(digits, places) {
  if (places < 0) return { digits: digits * tenTo(-places), places: 0 };
  while (places > 0 && digits % TEN === ZERO) { digits /= TEN; places -= 1; }
  return { digits, places };
}
// From a number as JavaScript reads one ("-1234.50", "1e-7"); null when it is none.
function exactOf(text) {
  const n = Number(text);
  if (!Number.isFinite(n)) return null;
  let m = DECIMAL.exec(text);
  if (!m || text.length > EXACT_LENGTH || Math.abs(Number(m[4] || 0)) > EXACT_LENGTH) m = DECIMAL.exec(String(n));
  const after = m[3] || '', digits = BigInt(m[2] + after);
  return tidy(m[1] === '-' ? -digits : digits, after.length - Number(m[4] || 0));
}
function exactText(x) {
  const minus = x.digits < ZERO, d = String(minus ? -x.digits : x.digits).padStart(x.places + 1, '0');
  return `${minus ? '-' : ''}${x.places ? `${d.slice(0, -x.places)}.${d.slice(-x.places)}` : d}`;
}
// Kept digit by digit while a person could still write it; a long row of multiplications
// or divisions goes on as the number JavaScript holds. Null when that is no number any more.
const TOO_LONG = tenTo(1000);
function settled(x) {
  return (x.digits < ZERO ? -x.digits : x.digits) < TOO_LONG ? x : exactOf(String(numberOf(x)));
}

// The first number in a text, as it is written: { digits, places }, or null. It reads what
// parseNumber reads, and loses nothing: "9007199254740993" keeps its last digit.
export function exactNumber(text) {
  const t = numberText(text);
  return t == null ? null : exactOf(t);
}
// The JavaScript number nearest to it.
export function numberOf(x) { return Number(exactText(x)); }
// a + b, or a − b when `sign` is '-'.
export function addExact(a, b, sign) {
  const places = Math.max(a.places, b.places);
  const x = a.digits * tenTo(places - a.places), y = b.digits * tenTo(places - b.places);
  return tidy(sign === '-' ? x - y : x + y, places);
}
function timesExact(a, b) { return settled(tidy(a.digits * b.digits, a.places + b.places)); }
function dividedExact(a, b) {
  if (b.digits === ZERO) return null;
  const more = 30 + String(b.digits).length;
  return settled(tidy((a.digits * tenTo(more + b.places)) / b.digits, more + a.places));
}
// -1, 0 or 1: how two numbers stand to each other. 0: they are the same number.
export function compareNumbers(a, b) {
  const places = Math.max(a.places, b.places);
  const x = a.digits * tenTo(places - a.places), y = b.digits * tenTo(places - b.places);
  if (x === y) return 0;
  if (places > 0) {
    const m = numberOf(a), n = numberOf(b);
    if (Math.abs(m - n) <= NOISE * Math.max(Math.abs(m), Math.abs(n))) return 0;
  }
  return x < y ? -1 : 1;
}
// As a person reads it back: every digit of a whole number; of a number with a point what
// was written, unless that is longer than a JavaScript number holds (a division's 30
// digits), which is rounded as showNumber rounds.
export function showExact(x) {
  const text = exactText(x);
  return x.places === 0 || String(x.digits < ZERO ? -x.digits : x.digits).length <= 17 ? text : showNumber(numberOf(x));
}

// What a check expects as a number: one number, or a sum written with spaces around the
// signs ("12.00 + 3.36", "$40 - $5", "(4 + 1) * 2", "10 / 4"), worked out exactly. Null
// when it does not read.
export function exactExpression(expr) {
  const src = String(expr == null ? '' : expr).replace(/[   ]/g, ' ').trim();
  if (!src) return null;
  // Tokens: parentheses, and operators that stand between spaces (so "-5" and "1-800" are
  // not split); everything else is an operand read as a number.
  const tokens = [];
  let buf = '';
  const flush = () => { const t = buf.trim(); if (t) tokens.push({ kind: 'value', text: t }); buf = ''; };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '(' || c === ')') { flush(); tokens.push({ kind: c }); continue; }
    if ('+-*/×÷−'.includes(c) && src[i - 1] === ' ' && src[i + 1] === ' ') { flush(); tokens.push({ kind: 'op', op: c === '×' ? '*' : c === '÷' ? '/' : c === '−' ? '-' : c }); continue; }
    buf += c;
  }
  flush();
  if (!tokens.length) return null;
  let pos = 0;
  const peek = () => tokens[pos];
  const primary = () => {
    const t = tokens[pos++];
    if (!t) return null;
    if (t.kind === '(') { const v = sum(); if (peek() && peek().kind === ')') pos++; else return null; return v; }
    // A sign left hanging at either end ("4 +") is a sum that was not finished.
    if (t.kind === 'value') return /^[+*/×÷]|[+\-*/×÷−]$/.test(t.text) ? null : exactNumber(t.text);
    return null;
  };
  const product = () => {
    let left = primary();
    while (left != null && peek() && peek().kind === 'op' && (peek().op === '*' || peek().op === '/')) {
      const op = tokens[pos++].op;
      const right = primary();
      if (right == null) return null;
      left = op === '*' ? timesExact(left, right) : dividedExact(left, right);
    }
    return left;
  };
  function sum() {
    let left = product();
    while (left != null && peek() && peek().kind === 'op' && (peek().op === '+' || peek().op === '-')) {
      const op = tokens[pos++].op;
      const right = product();
      if (right == null) return null;
      left = addExact(left, right, op);
    }
    return left;
  }
  const value = sum();
  if (value == null || pos !== tokens.length || !Number.isFinite(numberOf(value))) return null;
  return value;
}
// The same as a JavaScript number, or null.
export function evalNumberExpression(expr) {
  const x = exactExpression(expr);
  return x == null ? null : numberOf(x);
}

// What a rule about a number ("exactly 3 items") is set against: the number itself, or a sum of
// remembered ones ("2 + 1"). Null when it does not read as a number.
export function expectedNumber(value) {
  const n = Number(value);
  return String(value == null ? '' : value).trim() !== '' && Number.isFinite(n) ? n : evalNumberExpression(value);
}
export const notANumber = (value) => `“${clipText(value, 60)}” does not read as a number`;

// Two JavaScript numbers (what parseNumber gives), by the same rule: whole numbers exactly,
// others also when only what binary arithmetic leaves behind lies between them.
export function sameNumber(a, b) {
  if (a === b) return true;
  if (Number.isInteger(a) && Number.isInteger(b)) return false;
  return Math.abs(a - b) <= NOISE * Math.max(Math.abs(a), Math.abs(b));
}
// a + b of two JavaScript numbers, added as the decimals they are written as: 0.1 + 0.2 is
// 0.3, and a long list of prices adds up to what a person adds them up to.
export function addNumbers(a, b) {
  const x = exactOf(String(a)), y = exactOf(String(b));
  return x && y ? numberOf(addExact(x, y)) : a + b;
}

// A number as a person reads it back: no trailing float noise.
export function showNumber(n) {
  if (!Number.isFinite(n) || Number.isInteger(n)) return String(n);
  return String(Math.round(n * 1e6) / 1e6);
}

// ── Dates ────────────────────────────────────────────────────────────────────

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const monthOf = (word) => MONTHS[String(word || '').toLowerCase().slice(0, word && word.toLowerCase().startsWith('sept') ? 4 : 3)] || null;
const fullYear = (y) => { const n = Number(y); return String(y).length <= 2 ? (n < 70 ? 2000 + n : 1900 + n) : n; };
const validDay = (y, m, d) => { if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 1000 && y <= 9999)) return false; const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d; };

// The first date in a text: { y, m, d, hasTime, h, min, s, day, at } or null. `day` orders
// days (20261127); `at` orders moments on the page's own clock (no timezone is applied: a
// page shows local times, and two times from one page compare as written).
// `order` decides 03/04/2026: 'mdy' (the default) reads 4 March, 'dmy' 3 April. A first
// number above 12 can only be a day, whatever the order.
export function parseDate(text, order = 'mdy') {
  const s = String(text == null ? '' : text).replace(/[\u00a0\u2009\u202f]/g, ' ');
  let y = null, m = null, d = null, rest = s;
  let hit = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/) || s.match(/(\d{4})\/(\d{1,2})\/(\d{1,2})/) || s.match(/(\d{4})\.(\d{1,2})\.(\d{1,2})/);
  if (hit) { y = Number(hit[1]); m = Number(hit[2]); d = Number(hit[3]); }
  if (!hit) {
    // "27 Nov 2026", "27 November, 2026", "27th of November 2026"
    hit = s.match(/(\d{1,2})(?:st|nd|rd|th)?\.?\s+(?:of\s+)?([A-Za-z]{3,9})\.?,?\s+(\d{4})/);
    if (hit && monthOf(hit[2])) { d = Number(hit[1]); m = monthOf(hit[2]); y = Number(hit[3]); } else hit = null;
  }
  if (!hit) {
    // "Nov 27, 2026", "November 27 2026", "Nov. 27th, 2026"
    hit = s.match(/([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/);
    if (hit && monthOf(hit[1])) { m = monthOf(hit[1]); d = Number(hit[2]); y = Number(hit[3]); } else hit = null;
  }
  if (!hit) {
    // 11/27/2026, 27-11-2026, 27.11.26
    hit = s.match(/(?<!\d)(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})(?!\d)/);
    if (hit) {
      const a = Number(hit[1]), b = Number(hit[3]);
      const dayFirst = a > 12 ? true : b > 12 ? false : order === 'dmy';
      d = dayFirst ? a : b; m = dayFirst ? b : a; y = fullYear(hit[4]);
    }
  }
  if (!hit || !validDay(y, m, d)) return null;
  rest = s.slice(hit.index + hit[0].length);
  // A time after the date (or, for "10:30 on 27 Nov 2026", before it).
  const timeIn = (part) => part.match(/(?<![\d:])(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp])\.?[Mm]?\.?(?![A-Za-z])/) || part.match(/(?<![\d:])(\d{1,2}):(\d{2})(?::(\d{2}))?(?![\d:])/);
  const t = timeIn(rest.slice(0, 24)) || timeIn(s.slice(Math.max(0, hit.index - 16), hit.index));
  let h = 0, min = 0, sec = 0, hasTime = false;
  if (t) {
    h = Number(t[1]); min = Number(t[2]); sec = Number(t[3] || 0);
    const half = t[4] ? t[4].toLowerCase() : null;
    if (half === 'p' && h < 12) h += 12;
    if (half === 'a' && h === 12) h = 0;
    hasTime = h <= 23 && min <= 59 && sec <= 59;
    if (!hasTime) { h = 0; min = 0; sec = 0; }
  }
  return { y, m, d, hasTime, h, min, s: sec, day: y * 10000 + m * 100 + d, at: Date.UTC(y, m - 1, d, h, min, sec) };
}

export function showDate(date) {
  if (!date) return '';
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const two = (n) => String(n).padStart(2, '0');
  return `${date.d} ${names[date.m - 1]} ${date.y}${date.hasTime ? ` ${two(date.h)}:${two(date.min)}` : ''}`;
}

// -1, 0 or 1. Two dates that both carry a time compare to the second; otherwise by day.
export function compareDates(a, b) {
  const [x, y] = a.hasTime && b.hasTime ? [a.at, b.at] : [a.day, b.day];
  return x < y ? -1 : x > y ? 1 : 0;
}

// ── Colours ──────────────────────────────────────────────────────────────────

// [r, g, b, a] (0-255, alpha 0-1) of #rgb, #rrggbb, #rrggbbaa, rgb(), rgba(); else null.
export function parseColor(text) {
  const s = String(text == null ? '' : text).trim().toLowerCase();
  let m = s.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = h.split('').map(c => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    const n = (i) => parseInt(h.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), h.length === 8 ? Math.round((n(6) / 255) * 1000) / 1000 : 1];
  }
  m = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
  if (m) {
    let a = 1;
    if (m[4] != null) a = m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
    return [Math.round(Number(m[1])), Math.round(Number(m[2])), Math.round(Number(m[3])), Math.round(a * 1000) / 1000];
  }
  return null;
}

// "#d32f2f", or "#d32f2f80" when it is see-through. Text that is not a colour stays as it is.
export function showColor(text) {
  const c = parseColor(text);
  if (!c) return collapse(text);
  const two = (n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0');
  return `#${two(c[0])}${two(c[1])}${two(c[2])}${c[3] < 1 ? two(Math.round(c[3] * 255)) : ''}`;
}

export function sameStyleValue(actual, expected) {
  const a = parseColor(actual), b = parseColor(expected);
  if (a && b) return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && Math.abs(a[3] - b[3]) <= 0.01;
  return collapse(actual).toLowerCase() === collapse(expected).toLowerCase();
}

// ── Comparing ────────────────────────────────────────────────────────────────

// ── Patterns ─────────────────────────────────────────────────────────────────
// A pattern is written by whoever edits the test, and a pattern can be written so that it
// never finishes ("(a+)+$" on a row of a's). Every pattern in a check is run through
// execPattern: bounded in length, on a bounded text, and through `runPattern`, which the
// runner replaces with one that gives a pattern a time limit (engine/safePattern.js), so a
// pattern cannot hold up the other runs of a shared runner. In a browser (the recorder's
// preview, "Run in this browser") it runs as it is, in the person's own page.
export const PATTERN_MAX_LENGTH = 500;
export const PATTERN_TEXT_MAX = 100000;

// A pattern as a person writes it: `^\d+ items$`, or `/total/i` with flags.
// → { source, flags } or null when it is too long or does not compile. The flags that make
// a pattern remember where it stopped (g, y) are dropped: each use starts at the beginning.
export function patternParts(text) {
  const s = String(text == null ? '' : text);
  if (s.length === 0 || s.length > PATTERN_MAX_LENGTH) return null;
  const m = s.match(/^\/(.+)\/([a-z]*)$/s);
  const source = m ? m[1] : s;
  const flags = m ? [...new Set(m[2].replace(/[^dimsu]/g, ''))].join('') : '';
  try { new RegExp(source, flags); } catch (e) { return null; }
  return { source, flags };
}
export function patternOf(text) {
  const p = patternParts(text);
  return p ? new RegExp(p.source, p.flags) : null;
}

// (source, flags, text) → { match: [whole, group…] | null } or { timedOut: true }.
let runPattern = (source, flags, text) => {
  const m = new RegExp(source, flags).exec(text);
  return { match: m ? Array.from(m, x => (x == null ? null : String(x))) : null };
};
export function setPatternRunner(fn) { if (typeof fn === 'function') runPattern = fn; }

// → { ok: true, match: [whole, group…] | null }, or { ok: false, reason } with a reason
// that follows "the pattern …": "is not valid", "is too long", "took too long to run".
export function execPattern(pattern, text) {
  const p = patternParts(pattern);
  if (!p) return { ok: false, reason: String(pattern == null ? '' : pattern).length > PATTERN_MAX_LENGTH ? 'is too long' : 'is not valid' };
  let out;
  try { out = runPattern(p.source, p.flags, String(text == null ? '' : text).slice(0, PATTERN_TEXT_MAX)); } catch (e) { return { ok: false, reason: 'could not be run' }; }
  if (!out || out.timedOut) return { ok: false, reason: 'took too long to run' };
  return { ok: true, match: out.match || null };
}

// Does `actual` (what the page shows) satisfy `op` against `expected`?
// → { passed, note?, unread? }: `note` says why it could not be compared ("“abc” does not read as a
// number"), for the failure sentence; `unread` when that is so of what the page shows, not of what
// the check expects.
export function compareValue(op, actual, expected, options) {
  const dateOrder = (options && options.dateOrder) || 'mdy';
  const have = collapse(actual), want = collapse(expected);
  if (op === 'empty') return { passed: have === '' };
  if (op === 'notEmpty') return { passed: have !== '' };
  if (op === 'equals') return { passed: have === want };
  if (op === 'notEquals') return { passed: have !== want };
  const cased = !!(options && options.matchCase);
  if (op === 'contains' || op === 'notContains') {
    const found = cased ? have.includes(want) : have.toLowerCase().includes(want.toLowerCase());
    return { passed: op === 'contains' ? found : !found };
  }
  if (op === 'matches') {
    const r = execPattern(expected, have);
    if (!r.ok) return { passed: false, note: `the pattern “${clipText(expected, 60)}” ${r.reason}` };
    return { passed: r.match != null };
  }
  if (NUMBER_OPS.includes(op)) {
    // Both as they are written (exactNumber): whole numbers compare digit by digit.
    const a = exactNumber(have), b = exactExpression(expected);
    if (b == null) return { passed: false, note: `“${clipText(expected, 60)}” does not read as a number` };
    if (a == null) return { passed: false, unread: true, note: `“${clipText(have, 60)}” does not read as a number` };
    const c = compareNumbers(a, b);
    const passed = op === 'numEquals' ? c === 0 : op === 'gt' ? c > 0 : op === 'gte' ? c >= 0 : op === 'lt' ? c < 0 : c <= 0;
    return { passed, actualNumber: numberOf(a), expectedNumber: numberOf(b) };
  }
  if (DATE_OPS.includes(op)) {
    const a = parseDate(have, dateOrder), b = parseDate(expected, dateOrder);
    if (!b) return { passed: false, note: `“${clipText(expected, 60)}” does not read as a date` };
    if (!a) return { passed: false, unread: true, note: `“${clipText(have, 60)}” does not read as a date` };
    const c = op === 'dateEquals' ? (a.day === b.day ? 0 : 1) : compareDates(a, b);
    return { passed: op === 'dateEquals' ? c === 0 : op === 'dateBefore' ? c < 0 : c > 0, actualDate: a, expectedDate: b };
  }
  return { passed: false, note: 'this comparison is not understood' };
}

// The comparison in words, after a subject: "is “Paid”", "contains “shipped”", "is more
// than 5", "is before 27 Nov 2026". `expected` is shown as written (a sum stays a sum).
export function opWords(op, expected) {
  const q = `“${clipText(expected, 80)}”`;
  const bare = clipText(expected, 80);
  switch (op) {
    case 'equals': return `is ${q}`;
    case 'notEquals': return `is not ${q}`;
    case 'contains': return `contains ${q}`;
    case 'notContains': return `does not contain ${q}`;
    case 'matches': return `matches the pattern ${bare}`;
    case 'notMatches': return `does not match the pattern ${bare}`;
    case 'empty': return 'is empty';
    case 'notEmpty': return 'is not empty';
    case 'numEquals': return `is the number ${bare}`;
    case 'gt': return `is more than ${bare}`;
    case 'gte': return `is at least ${bare}`;
    case 'lt': return `is less than ${bare}`;
    case 'lte': return `is at most ${bare}`;
    case 'dateEquals': return `is the date ${bare}`;
    case 'dateBefore': return `is before ${bare}`;
    case 'dateAfter': return `is after ${bare}`;
    default: return `${op} ${q}`;
  }
}
// The same as an expectation: "should be “Paid”", "should be more than 5".
export function opShould(op, expected) {
  const words = opWords(op, expected);
  if (words.startsWith('is not ')) return `should not be ${words.slice(7)}`;
  if (words.startsWith('is ')) return `should be ${words.slice(3)}`;
  if (words.startsWith('does not contain')) return `should not contain ${words.slice('does not contain '.length)}`;
  if (words.startsWith('contains')) return `should contain ${words.slice('contains '.length)}`;
  if (words.startsWith('does not match')) return `should not match ${words.slice('does not match '.length)}`;
  if (words.startsWith('matches')) return `should match ${words.slice('matches '.length)}`;
  return `should: ${words}`;
}

// ── "Page address or title" (`assert-page`) ──────────────────────────────────
// The step's `value` is JSON: { what: 'address' | 'title' | 'text' | 'tag', op, value }, op one of
// equals | contains | notContains | matches. An address compares as written (its letters'
// case counts, one closing slash does not); a title ignores case for contains.
// `part` (address): one part of it: path | host | hostname | port | protocol | origin | search | hash.
export const PAGE_OPS = ['equals', 'contains', 'notContains', 'matches', 'notEquals', 'notMatches', 'empty', 'notEmpty'];
export const PAGE_PARTS = ['path', 'host', 'hostname', 'port', 'protocol', 'origin', 'search', 'hash'];
export function addressPart(url, part) {
  try { const u = new URL(String(url)); return part === 'path' ? u.pathname : String(u[part] == null ? '' : u[part]); } catch (e) { return ''; }
}
export const textThere = (s) => !!s && s.what === 'text' && (s.op === 'present' || s.op === 'absent');
export function parsePageSpec(value) {
  let spec = value;
  if (typeof value === 'string') {
    try { spec = JSON.parse(value); } catch (e) { throw new Error('The settings of this check cannot be read (its value is not valid JSON)'); }
  }
  const why = emptiedBy(spec) || emptiedBy(spec, 'which');   // said instead of "does not say what"
  const notSaid = (words) => new Error(why ? `This check cannot be made: ${emptiedNote(why)}` : words);
  if (aboutTag(spec)) return parseTagSpec(spec, notSaid);
  // The page's TEXT takes a pattern only: a plain text that should be on the page is the
  // older "Text is on the page" step, which looks for visible text.
  // Or whether a plain text is on the page at all, hidden parts included (textInPage): `present`, `absent`.
  if (spec && spec.what === 'text' && (spec.op === 'matches' || spec.op === 'notMatches' || textThere(spec)) && collapse(spec.value) !== '') return spec;
  if (spec && spec.part != null && (spec.what !== 'address' || !PAGE_PARTS.includes(spec.part))) throw new Error('This check names a part of the address that there is not');
  if (spec && (spec.what === 'address' || spec.what === 'title') && (spec.op === 'empty' || spec.op === 'notEmpty')) return spec;
  if (!spec || (spec.what !== 'address' && spec.what !== 'title') || !PAGE_OPS.includes(spec.op) || collapse(spec.value) === '') throw notSaid('This check does not say what the page address or title should be');
  return spec;
}
// → { passed, actual }: `page` is { url, title } as the browser has them now, and for a
// check of the page's text `text`: what the page shows (its body's innerText). There
// `actual` is the part that matched, never the whole page.
// For `present` and `absent` the engine says what it found: `there` (textInPage) and `shown`.
// For a tag: `tags`, what tagsInPage read, the step's `clock` (tagClock) and the run's `secrets`; `over`
// in the answer: looking again changes nothing.
export function judgePage(spec, page) {
  if (aboutTag(spec)) return judgeTags(spec, page && page.tags, page);
  if (textThere(spec)) {
    const there = !!(page && page.there), shown = !!(page && page.shown);
    return { passed: there === (spec.op === 'present'), actual: there ? (shown ? 'shown' : 'hidden') : '', note: there ? (shown ? 'it is there, and shown' : 'it is there, but hidden') : 'it is not there' };
  }
  if (spec.what === 'text') {
    const whole = String((page && page.text) == null ? '' : page.text);
    const r = execPattern(spec.value, collapse(whole.slice(0, PATTERN_TEXT_MAX)));
    if (!r.ok) return { passed: false, actual: '', note: `the pattern “${clipText(spec.value, 60)}” ${r.reason}` };
    if (spec.op === 'notMatches') return r.match ? { passed: false, actual: clipText(r.match[0], 200), note: `it shows “${clipText(r.match[0], 200)}”` } : whole.length > PATTERN_TEXT_MAX ? { passed: false, actual: '', note: 'the page is too long to be sure' } : { passed: true, actual: '' };
    if (r.match) return { passed: true, actual: clipText(r.match[0], 200) };
    return { passed: false, actual: '', note: whole.length > PATTERN_TEXT_MAX ? 'nothing in the first 100,000 characters of the page does' : 'nothing the page shows does' };
  }
  const actual = spec.what === 'address' && spec.part ? addressPart(page && page.url, spec.part) : collapse(spec.what === 'title' ? page && page.title : page && page.url);
  if (spec.op === 'notMatches') { const r = execPattern(spec.value, actual.slice(0, PATTERN_TEXT_MAX)); return r.ok ? { passed: !r.match, actual } : { passed: false, actual, note: `the pattern “${clipText(spec.value, 60)}” ${r.reason}` }; }
  if (spec.what === 'address' && spec.part && (spec.op === 'equals' || spec.op === 'notEquals')) return { passed: (actual === String(spec.value)) === (spec.op === 'equals'), actual };
  if (spec.what === 'address' && !['matches', 'empty', 'notEmpty'].includes(spec.op)) {
    const want = collapse(spec.value);
    const bare = (u) => u.replace(/\/$/, '');
    const passed = spec.op === 'equals' ? bare(actual) === bare(want) : spec.op === 'notEquals' ? bare(actual) !== bare(want) : spec.op === 'contains' ? actual.includes(want) : !actual.includes(want);
    return { passed, actual };
  }
  const c = compareValue(spec.op, actual, spec.value, { matchCase: spec.matchCase === true });
  return { passed: c.passed, actual, ...(c.note ? { note: c.note } : {}) };
}
// Is this text anywhere in the page, shown or hidden? Runs inside the page, so it is self-contained.
// Letters' case and spaces do not count, as in "The page says…". Text split over inline parts
// ("<b>Order</b> confirmed") is one text; the words of two blocks never run together into one. Open
// shadow roots are looked into; scripts, styles and templates are no text of the page. `skip`: a
// selector of what is not the page's own (the recorder's toolbar).
export function textInPage(looked) {
  const small = (s) => String(s == null ? '' : s).toLowerCase();
  const needle = small(looked && looked.text).replace(/\s+/g, ' ').trim();
  if (!needle || !document.body) return false;
  const SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1 };
  const parts = [];                       // a text, or the element whose edge it is
  const walk = (node) => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) { parts.push(n.textContent); continue; }
      if (n.nodeType !== 1 || SKIP[n.tagName] || (looked.skip && n.matches(looked.skip))) continue;
      parts.push(n);
      if (n.tagName === 'INPUT' && /^(submit|button|reset)$/.test(n.type)) parts.push(n.value);
      if (n.shadowRoot) walk(n.shadowRoot);
      walk(n);
      parts.push(n);
    }
  };
  walk(document.body);
  // The usual answer, without asking the browser about every element.
  const bare = (s) => small(s).replace(/\s+/g, '');
  if (!bare(parts.filter(p => typeof p === 'string').join('')).includes(bare(needle))) return false;
  const edges = new Map();
  const edge = (el) => { if (!edges.has(el)) edges.set(el, el.tagName !== 'BR' && /^(inline$|contents$)/.test(getComputedStyle(el).display) ? '' : ' '); return edges.get(el); };
  return small(parts.map(p => (typeof p === 'string' ? p : edge(p))).join('')).replace(/\s+/g, ' ').includes(needle);
}
// ── A tag in the page's code (`assert-page`, what: 'tag') ─────────────────────
// { what: 'tag', tag, which?, read?, op, value }: `tag` any tag's name (script, meta, link, iframe,
// html…); `which` narrows a meta tag to its name or property ("description", "og:title") and a link
// tag to its rel ("canonical"); `read` is what is looked at: an attribute's name, ':text', what the
// tag holds (a script's code), or ':data', the structured data (JSON-LD) of the scripts that hold some. op: present | absent (the tag itself), exists | notExists (what is
// looked at), equals | notEquals | contains | notContains | matches | notMatches.
// EVERY such tag of the page is looked at: a positive op holds when one of them fits, a negative one
// when none does ("no script comes from gtm.js" is not answered by the first script). A page has one
// canonical address and one description: where it has two, all of them must fit.
// An address (src, href) compares letter for letter, as it is written or whole, as the browser reads
// it. Anything else ignores capitals for contains (NOINDEX is noindex), not for equals.
const TAG_NOT = { absent: 'present', notExists: 'exists', notEquals: 'equals', notContains: 'contains', notMatches: 'matches' };
export const TAG_OPS = ['present', 'absent', 'exists', 'notExists', 'equals', 'notEquals', 'contains', 'notContains', 'matches', 'notMatches'];
export const TAG_NAME = /^[a-z][a-z0-9-]{0,60}$/i;
const TAG_READ = /^(?::text|:data|[a-z_@:][a-z0-9_.:@-]{0,80})$/i;
export const TAG_WITH_WHICH = ['meta', 'link'];
export const aboutTag = (s) => !!s && s.what === 'tag';
export const tagNever = (s) => aboutTag(s) && Object.prototype.hasOwnProperty.call(TAG_NOT, s.op);
const tagAlone = (s) => /^(?:canonical|description)$/i.test(collapse(s.which));
const tagItself = (s) => s.op === 'present' || s.op === 'absent';
const TAG_BARE = ['present', 'absent', 'exists', 'notExists'];
const isAddress = (read) => /^(?:src|href)$/i.test(String(read || ''));
function parseTagSpec(spec, notSaid) {
  if (!TAG_NAME.test(String(spec.tag || '')) || !TAG_OPS.includes(spec.op)) throw new Error('This check does not say which tag of the page to look at');
  if (!tagItself(spec) && !TAG_READ.test(String(spec.read || ''))) throw new Error('This check does not say what of the tag to look at');
  if ((!TAG_BARE.includes(spec.op) && collapse(spec.value) === '') || emptiedBy(spec, 'which')) throw notSaid('This check does not say what the tag should have');
  if (collapse(spec.which) !== '' && !TAG_WITH_WHICH.includes(String(spec.tag).toLowerCase())) throw new Error('This check names one of several tags in a way only a meta or a link tag has');
  return spec;
}
// What the tags hold, read in the page. Self-contained (no outside names). `v` is what is looked at as
// the page wrote it (null: the tag does not have it), `r` an address as the browser reads it. A tag of
// an open shadow tree counts; `skip`: a selector of what is not the page's own (the recorder's toolbar).
export function tagsInPage(looked) {
  const MOST = 2000, LONGEST = 500000;
  let room = 4000000;                     // of all of them together: a page may be hostile
  const tag = String(looked.tag).toLowerCase(), read = looked.read || '', which = String(looked.which || '').trim().toLowerCase();
  const PRIVATE = new RegExp(looked.private || '^$', 'i');
  const all = [];
  const gather = (root) => {
    for (const el of root.querySelectorAll(tag)) all.push(el);
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot && !(looked.skip && el.closest(looked.skip))) gather(el.shadowRoot);
  };
  gather(document);
  const own = (el) => {
    if (looked.skip && el.closest(looked.skip)) return false;
    if (read === ':data' && !/^application\/ld\+json\b/i.test(String(el.getAttribute('type') || '').trim())) return false;
    if (!which) return true;
    if (tag === 'link') return String(el.getAttribute('rel') || '').toLowerCase().split(/\s+/).includes(which);
    return ['name', 'property', 'http-equiv', 'itemprop'].some(n => String(el.getAttribute(n) || '').trim().toLowerCase() === which);
  };
  const found = all.filter(own);
  let cut = found.length > MOST;
  const list = found.slice(0, MOST).map((el) => {
    // A password field's content never leaves the page.
    if (el.tagName === 'INPUT' && String(el.type).toLowerCase() === 'password' && read.toLowerCase() === 'value') return { v: null };
    let v = !read ? '' : read === ':text' || read === ':data' ? String(el.textContent == null ? '' : el.textContent) : el.getAttribute(read);
    const most = Math.min(LONGEST, room);
    if (v != null && v.length > most) { v = v.slice(0, most); cut = true; }
    if (v != null) room -= v.length;
    const one = { v };
    // Named like a sign-in (a csrf-token's meta tag, a nonce, a hidden field's value): compared, never said.
    const hidden = tag === 'input' && read.toLowerCase() === 'value' && !/^(?:submit|button|reset)$/i.test(String(el.type));
    if (hidden || PRIVATE.test([read, ...['name', 'property', 'http-equiv', 'itemprop', 'id'].map(n => el.getAttribute(n) || '')].join(' '))) one.p = true;
    if (v != null && /^(?:src|href)$/i.test(read)) {
      // The whole address counts too: a page's base can be as long as it likes.
      let r = v;
      try { r = new URL(v, document.baseURI).href; } catch (e) { /* as written */ }
      if (r !== v) {
        const left = Math.min(LONGEST, room);
        if (r.length > left) { r = r.slice(0, left); cut = true; }
        room -= r.length;
        one.r = r;
      }
    }
    return one;
  });
  return { count: found.length, list, cut };
}
// What a run says of a tag it keeps, and an AI may read it: never the code of a script or the text of a
// tag (what stands beside the part looked for is anybody's), nor what is named like or looks like a sign-in.
const TAG_PRIVATE = 'pass(?:word|wd|code|phrase)|pwd|secret|token|csrf|xsrf|nonce|api[_-]?key|authori[sz]ation|credential|signature|session|(?:^|[^a-z])(?:sid|sig|auth|key|otp|pin)(?:[^a-z]|$)';
/** What tagsInPage is asked for a check. */
export const askTags = (spec, more) => ({ tag: spec.tag, which: spec.which, read: spec.read, private: TAG_PRIVATE, ...more });
const NOT_SHOWN = 'not shown, it may be a sign-in';
function sayTag(spec, t, secrets) {
  if (spec.read === ':text' || spec.read === ':data') return '';
  let text = collapse(t.v), plain = text;
  try { plain = decodeURIComponent(text); } catch (e) { /* as it is */ }
  if (t.p || (/[=:]/.test(plain) && new RegExp(TAG_PRIVATE, 'i').test(plain)) || /[?&#]code=|\beyJ[\w-]{8}|\b(?:Bearer|Basic|Digest)\s+\S/i.test(plain) || (secrets || []).some(s => String(s).length >= 4 && (text.includes(s) || plain.includes(s)))) return NOT_SHOWN;
  return `“${clipText(text, 200)}”`;
}
// A step's patterns together: what was tried is not tried again at the next look, and past this time
// none is. (One pattern has its own limit: safePattern.js.)
export const TAG_PATTERN_MS = 2000;
function triedPattern(pattern, text, clock) {
  if (clock.tried.has(text)) return clock.tried.get(text);
  if (clock.ms > TAG_PATTERN_MS) return { ok: false, reason: 'took too long to run' };
  const from = Date.now(), r = execPattern(pattern, text);
  clock.ms += Date.now() - from;
  const kept = r.ok ? { ok: true, match: !!r.match } : r;
  clock.tried.set(text, kept);
  return kept;
}
export const tagClock = () => ({ ms: 0, tried: new Map() });
function judgeTags(spec, found, { clock = tagClock(), secrets = [] } = {}) {
  const { count = 0, list = [], cut = false } = found || {};
  const never = tagNever(spec), op = never ? TAG_NOT[spec.op] : spec.op, want = collapse(spec.value);
  const address = isAddress(spec.read);
  // Structured data is the same however it is spaced.
  const data = spec.read === ':data', tight = (v) => (data ? String(v).replace(/\s+/g, '') : v);
  const has = (t) => t.v != null && ((spec.read !== ':text' && !data) || collapse(t.v) !== '');
  let broken = '', tooLong = false, said = '', settled = false;
  const alone = !never && op !== 'present' && tagAlone(spec);
  const fits = (t) => {
    if (op === 'present') return true;
    if (!has(t)) return false;
    if (op === 'exists') { said = sayTag(spec, t, secrets); return true; }
    for (const raw of address && t.r != null && t.r !== t.v ? [t.v, t.r] : [t.v]) {
      const text = collapse(raw);
      if (op === 'matches') {
        const r = triedPattern(spec.value, text.slice(0, PATTERN_TEXT_MAX), clock);
        if (!r.ok) { broken = `the pattern “${clipText(spec.value, 60)}” ${r.reason}`; return false; }
        if (r.match) { said = sayTag(spec, t, secrets); return true; }
        if (text.length > PATTERN_TEXT_MAX) tooLong = true;
      } else if (op === 'equals' ? tight(text) === tight(want) : address ? text.includes(want) : tight(text).toLowerCase().includes(tight(want).toLowerCase())) {
        said = sayTag(spec, t, secrets); return true;
      }
    }
    return false;
  };
  let hits = 0;
  const misses = [];
  for (const t of list) {
    if (fits(t)) hits++; else misses.push(t);
    // A pattern that cannot be run, or one that settled it, is not run on the rest.
    settled = op === 'matches' && hits > 0 && !alone;
    if (broken || settled) break;
  }
  const actualOf = (words) => (/^“/.test(words) ? words.slice(1, -1) : '');
  if (broken) return { passed: false, actual: '', note: broken, over: true };
  if (hits && misses.length && alone) {
    const wrong = has(misses[0]) ? sayTag(spec, misses[0], secrets) || 'something else' : '';
    return { passed: false, actual: actualOf(wrong), note: `the page has ${count}, and one of them ${wrong ? `is ${wrong}` : 'has none'}` };
  }
  if (hits) {
    const one = op === 'present' ? (count === 1 ? 'it is there' : `there are ${count}`) : `${count === 1 ? 'it has' : settled ? 'one has' : hits === 1 ? `one of ${count} has` : `${hits} of ${count} have`}${said ? `: ${said}` : ' it'}`;
    return { passed: !never, actual: actualOf(said), note: one };
  }
  if (cut || tooLong) return { passed: false, actual: '', note: 'the page holds too much of it to be sure' };
  if (never) return { passed: true, actual: '' };
  if (!count) return { passed: false, actual: '', note: 'the page has no such tag' };
  const held = list.filter(has).map(t => sayTag(spec, t, secrets));
  if (!held.length) return { passed: false, actual: '', note: count === 1 ? 'it has none' : `there are ${count}, and none has one` };
  if (held.length === 1) return { passed: false, actual: actualOf(held[0]), note: `${count === 1 ? 'it' : 'the only one there'} ${held[0] ? `is ${held[0]}` : 'does not have it'}` };
  return { passed: false, actual: '', note: `none of the ${held.length}${held.length < count ? ' that have one' : ''} fits${held[0] ? `: ${held.slice(0, 3).map(v => (/^“/.test(v) ? `“${clipText(v.slice(1, -1), 80)}”` : `one ${v}`)).join(', ')}${held.length > 3 ? ` and ${held.length - 3} more` : ''}` : ''}` };
}
// "a script tag has an address that contains “gtm.js”", "no iframe tag is on the page"; `should`: as
// an expectation. The step's own sentence (stepWords.js tagSentence) says the same.
export function tagWords(spec, should = false) {
  const s = spec || {}, tag = String(s.tag || '').toLowerCase(), which = collapse(s.which), never = tagNever(s), op = never ? TAG_NOT[s.op] : s.op;
  const single = /^(?:html|head|body|title|base)$/.test(tag) || (tag === 'meta' && !!which) || which.toLowerCase() === 'canonical';
  const noun = `${tag} tag${which ? ` “${clipText(which, 60)}”` : ''}`;
  const subject = single ? `the ${noun}` : never ? `no ${noun}` : `${/^(?:[aeio]|h\d)/.test(tag) ? 'an' : 'a'} ${noun}`;
  const not = never && single;
  if (op === 'present') return `${subject} ${should ? `should ${not ? 'not ' : ''}be` : not ? 'is not' : 'is'} on the page`;
  const read = String(s.read || '');
  const what = read === ':text' ? (/^(?:script|style)$/.test(tag) ? 'code' : 'text') : read === ':data' ? 'structured data' : isAddress(read) ? 'an address' : read.toLowerCase() === 'content' ? 'content' : `an attribute “${clipText(read, 60)}”`;
  return `${subject} ${should ? `should ${not ? 'not ' : ''}have` : not ? 'does not have' : 'has'} ${what}${op === 'exists' ? '' : ` that ${opWords(op, s.value)}`}`;
}
// A pattern made by MARKING the changing part of a text carries `like`: how it reads to a
// person ("Order #… placed"). Sentences then say that, and never the pattern.
const readsLike = (s) => s && s.what === 'text' && typeof s.like === 'string' && s.like.trim() !== '';
export function pageWords(spec) {
  const s = spec || {};
  if (aboutTag(s)) return tagWords(s);
  if (readsLike(s)) return `a text on the page reads like “${clipText(s.like, 80)}”`;
  if (textThere(s)) return `“${clipText(s.value, 80)}” ${s.op === 'present' ? 'is on the page (shown or hidden)' : 'is not on the page at all'}`;
  if (s.what === 'text') return `a text on the page ${opWords(s.op, s.value)}`;
  return `${s.what === 'title' ? 'page title' : s.part ? `${s.part} of the page address` : 'page address'} ${opWords(s.op, s.value)}`;
}
export function pageFailureMessage(spec, judged) {
  if (aboutTag(spec)) { const w = tagWords(spec, true); return `${w.charAt(0).toUpperCase()}${w.slice(1)} (${judged.note || 'the page could not be read'})`; }
  if (readsLike(spec)) return `A text on the page should read like “${clipText(spec.like, 80)}” (${/^the pattern /.test(judged.note || '') ? judged.note : 'nothing the page shows does'})`;
  if (textThere(spec)) return `“${clipText(spec.value, 200)}” should ${spec.op === 'present' ? 'be on the page, shown or hidden' : 'not be on the page at all'} (${judged.note})`;
  if (spec.what === 'text') return `A text on the page ${opShould(spec.op, spec.value)} (${judged.note || 'nothing the page shows does'})`;
  const subject = spec.what === 'title' ? 'The page title' : spec.part ? `The ${spec.part} of the page address` : 'The page address';
  return `${subject} ${opShould(spec.op, spec.value)} (${judged.note || (judged.actual === '' ? 'it is empty' : `it is “${clipText(judged.actual, 200)}”`)})`;
}
