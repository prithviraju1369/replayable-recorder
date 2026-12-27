import { execPattern, emptiedBy, emptiedNote, emptiedReason, expectedNumber, notANumber } from './valueCompare.js';

// The rules of a check about a message to the server, judged the same way in the cloud, on a
// computer and in a run in the person's own browser (and by an API step). Until 2026-12-28 the
// recorder had a copy of its own, which had fallen behind: ids of 17 digits were rounded, and a rule
// it could not read passed when it was a "not".
//
// WHOLE-FILE MIRROR: identical, byte for byte, to the extension's src/replay/networkRules.js
// (runner/src/engine/mirrors.test.js compares them). Change both. What differs per engine is only
// how a path with wildcards, filters or slices is read (`readPath`, handed in).
//
// A check is { field, op, value?, name?, path? }:
//   field: status | url | method | duration | query | requestHeader | responseHeader
//          | requestBody | responseBody            (bodies take an optional JSONPath `path`)
//   name:  header or query-parameter name          (`headerName` accepted for older recordings)
//   op:    equals notEquals contains notContains startsWith endsWith regex exists notExists
//          gt gte lt lte isEmpty isNotEmpty typeIs lengthEquals lengthGt lengthLt oneOf
//          sortedAsc sortedDesc unique          (a list: a wildcard path or an array)
//          isThere                              (there, whatever it holds: null too; `exists` is
//                                                there and not null. Steps from code, 1.1.38)
//          jsonpath (legacy: equals at `path`, or exists when check.exists is true)
export const FIELDS = ['status', 'url', 'method', 'duration', 'query', 'requestHeader', 'responseHeader', 'requestBody', 'responseBody'];
export const OPS = ['equals', 'notEquals', 'contains', 'notContains', 'startsWith', 'endsWith', 'regex', 'exists', 'notExists', 'gt', 'gte', 'lt', 'lte', 'isEmpty', 'isNotEmpty', 'typeIs', 'lengthEquals', 'lengthGt', 'lengthLt', 'oneOf', 'sortedAsc', 'sortedDesc', 'unique', 'isThere'];
export const OPS_WITHOUT_VALUE = new Set(['exists', 'notExists', 'isEmpty', 'isNotEmpty', 'sortedAsc', 'sortedDesc', 'unique', 'isThere']);

/**
 * If spec.checks[] is present and non-empty, evaluates each check and returns CheckResult[].
 * Otherwise falls back to evaluating legacy flat fields (expectedStatus, *BodyContains).
 */
export function evaluateRules(spec, event, readPath) {
  if (Array.isArray(spec.checks) && spec.checks.length > 0) {
    return spec.checks.map(check => evaluateCheck(check, event, readPath));
  }
  return evaluateBackCompat(spec, event);
}

export function evaluateBackCompat(spec, event) {
  const results = [];
  const add = (key, field, op, actual, holds) => {
    // A variable that is empty in this run left nothing to compare with.
    if (emptiedBy(spec, key)) results.push({ passed: false, field, op, expected: '', actual, message: emptiedNote(emptiedBy(spec, key)) });
    else if (key === 'expectedStatus' ? spec[key] != null : spec[key]) results.push({ passed: holds(String(spec[key])), field, op, expected: String(spec[key]), actual });
  };
  const status = String(event.status ?? ''), sent = event.requestBody ?? '', got = event.responseBody ?? '';
  add('expectedStatus', 'status', 'equals', status, v => status === v);
  add('requestBodyContains', 'requestBody', 'contains', sent, v => sent.includes(v));
  add('responseBodyContains', 'responseBody', 'contains', got, v => got.includes(v));
  return results;
}

// Reads the subject of a check from the captured event.
// Returns { actual, found, message? }: `found` is false when the subject is absent
// (missing header / query parameter / JSON path), which `exists`/`notExists` test for.
// `unreadable`: the path itself cannot be read (here), so nothing is known: no rule passes on it, a "not" neither.
// `readPath(json, path)` → { found, value, keyPaths } or { message }: a path with more than plain keys.
export function subjectOf(check, event, readPath) {
  const field = check.field;
  const name = (check.name ?? check.headerName ?? '').toString();
  switch (field) {
    case 'status': return { actual: event.status == null ? undefined : Number(event.status), found: event.status != null };
    case 'url': return { actual: event.url ?? '', found: event.url != null };
    case 'method': return { actual: (event.method ?? '').toUpperCase(), found: event.method != null };
    case 'duration': {
      const d = event.duration ?? (event.endTs != null && event.ts != null ? event.endTs - event.ts : undefined);
      return { actual: d, found: d != null };
    }
    case 'query': {
      let v = null;
      try { v = new URL(event.url, 'http://localhost').searchParams.get(name); } catch { /* unparsable url */ }
      return { actual: v == null ? undefined : v, found: v != null };
    }
    case 'requestHeader':
    case 'responseHeader': {
      const headers = (field === 'requestHeader' ? event.requestHeaders : event.responseHeaders) ?? {};
      const key = Object.keys(headers).find(k => k.toLowerCase() === name.toLowerCase());
      return { actual: key == null ? undefined : headers[key], found: key != null };
    }
    case 'requestBody':
    case 'responseBody': {
      const text = (field === 'requestBody' ? event.requestBody : event.responseBody) ?? null;
      if (!check.path) return { actual: text ?? '', found: text != null };
      const why = event[`${field}Truncated`] ? 'body was cut at the capture limit, so the field cannot be read; use a text rule'
        : event[`${field}Streaming`] ? 'streaming response: the body was not captured' : null;
      if (text == null) return { actual: undefined, found: false, message: why || 'no body was captured' };
      let parsed;
      try { parsed = JSON.parse(text); } catch { return { actual: undefined, found: false, message: why || 'body is not valid JSON' }; }
      // Plain paths ($.a.b, $['key'], $[0]) are walked directly, so a quoted key with ':' or ',' is one key and not a union. Anything
      // richer (wildcards, filters, slices, deep scan) goes to the engine's `readPath`.
      // `keyPaths`: for each value read, the keys from the top of the body down to it, as
      // THIS walk took them. What reports a value (apiCallSpec.js redactApiResults) decides
      // by them whether it may be shown; no second reading of the path can differ from this one.
      // `exact`: the same value with its whole numbers of 16 digits or more kept digit by digit
      // (parseLongNumbers below); only there when it holds one.
      const long = LONG_WHOLE.test(text) ? parseLongNumbers(text) : null;
      const exactly = (value) => (holdsLong(value) ? { exact: value } : {});
      const simple = resolveSimplePath(parsed, check.path);
      if (simple) return { actual: simple.found ? simple.value : undefined, found: simple.found, keyPaths: simple.found ? [simple.keys.map(String)] : [], ...(long && simple.found ? exactly(walk(long, simple.keys)) : {}) };
      const read = readPath(parsed, check.path);
      if (read.message) return { actual: undefined, found: false, unreadable: true, message: read.message };
      const { found, value, keyPaths } = read;
      return { actual: found ? value : undefined, found, keyPaths: found ? keyPaths : [], ...(long && found && keyPaths ? exactly(isListPath(check.path) ? keyPaths.map(p => walk(long, p)) : walk(long, keyPaths[0])) : {}) };
    }
    default:
      return { actual: undefined, found: false, message: `Unknown field: ${field}` };
  }
}

// A wildcard/filter/slice/union path yields a list; a plain path yields its single value.
// Quoted keys are ignored when deciding, so $['a:b'] stays a single value.
export const isListPath = (path) => /\[\*\]|\.\.|\[\?|,|:/.test(String(path).replace(/\[(['"]).*?\1\]/g, ''));

// Walks a path made only of `.key`, `['key']`, `["key"]` and `[index]` tokens. Returns
// null when the path uses anything else (then jsonpath-plus decides).
export function resolveSimplePath(json, path) {
  let rest = String(path);
  if (rest.startsWith('$')) rest = rest.slice(1); else return null;
  const re = /\.([A-Za-z0-9_$-]+)|\[(\d+)\]|\['((?:[^'\\]|\\.)*)'\]|\["((?:[^"\\]|\\.)*)"\]/g;
  const keys = [];
  let m, consumed = 0;
  while ((m = re.exec(rest))) {
    if (m.index !== consumed) return null;
    consumed = re.lastIndex;
    if (m[1] != null) keys.push(m[1]);
    else if (m[2] != null) keys.push(Number(m[2]));
    else keys.push((m[3] ?? m[4]).replace(/\\(.)/g, '$1'));
  }
  if (consumed !== rest.length) return null;
  let node = json;
  for (const k of keys) {
    if (node == null || typeof node !== 'object' || !(k in node)) return { found: false, keys };
    node = node[k];
  }
  return { found: true, value: node, keys };
}

function isEmptyValue(v) {
  if (v == null) return true;
  if (typeof v === 'string') return v.trim() === '';
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === 'object') return Object.keys(v).length === 0;
  return false;
}
function typeOfValue(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}
function lengthOf(v) {
  if (typeof v === 'string' || Array.isArray(v)) return v.length;
  if (v && typeof v === 'object') return Object.keys(v).length;
  return undefined;
}
// ── Whole numbers longer than JavaScript holds ───────────────────────────────
// JSON.parse rounds a whole number past 9007199254740992: an id of 17 digits loses its last
// ones, and until 2026-12-06 "is 9007199254740992" passed on 9007199254740993. A body that
// holds a whole number of 16 digits or more is therefore read a second time with those
// numbers kept digit by digit (as BigInt), and what a path read is looked up in that reading
// too: `exact`, beside `actual`. A rule compares and shows `exact` where there is one; all
// else (which kind a value is, how long, whether it is there) goes by `actual`, as before.
const LONG_WHOLE = /\d{16}/;
const LONG_TEXT = /^\s*[-+]?\d{16,}\s*$/;
// The tree JSON.parse gives, with every whole number of 16 digits or more as a BigInt, or null
// when the text holds none. Only for a text JSON.parse has read: it does not judge the text.
export function parseLongNumbers(text) {
  const src = String(text);
  let i = 0, long = false;
  const skip = () => { while (src[i] === ' ' || src[i] === '\n' || src[i] === '\r' || src[i] === '\t') i++; };
  const string = () => {
    let j = i + 1;
    while (j < src.length && src[j] !== '"') j += src[j] === '\\' ? 2 : 1;
    const out = JSON.parse(src.slice(i, j + 1));
    i = j + 1;
    return out;
  };
  const NUMBER = /-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?/y;
  const value = () => {
    skip();
    const c = src[i];
    if (c === '{') {
      const out = Object.create(null);
      i++; skip();
      if (src[i] === '}') { i++; return out; }
      for (;;) { skip(); const key = string(); skip(); i++; out[key] = value(); skip(); if (src[i++] !== ',') return out; }
    }
    if (c === '[') {
      const out = [];
      i++; skip();
      if (src[i] === ']') { i++; return out; }
      for (;;) { out.push(value()); skip(); if (src[i++] !== ',') return out; }
    }
    if (c === '"') return string();
    if (c === 't') { i += 4; return true; }
    if (c === 'f') { i += 5; return false; }
    if (c === 'n') { i += 4; return null; }
    NUMBER.lastIndex = i;
    const m = NUMBER.exec(src);
    if (!m) throw new Error('not a value');
    i = NUMBER.lastIndex;
    if (!/^-?\d{16,}$/.test(m[0])) return Number(m[0]);
    long = true;
    return BigInt(m[0]);
  };
  try { const tree = value(); return long ? tree : null; } catch { return null; }
}
const walk = (tree, keys) => { let node = tree; for (const k of keys) { if (node == null || typeof node !== 'object') return undefined; node = node[k]; } return node; };
const holdsLong = (v) => typeof v === 'bigint' || (Array.isArray(v) ? v.some(holdsLong) : !!v && typeof v === 'object' && Object.values(v).some(holdsLong));
// JSON text of a value, its long whole numbers written out digit by digit.
function jsonOf(v) {
  let long = false;
  const text = JSON.stringify(v, (_k, x) => { if (typeof x !== 'bigint') return x; long = true; return `\u0000${x}`; });
  return long ? text.replace(/"\\u0000(-?\d+)"/g, '$1') : text;
}
// A number as exactly as it is known: a whole number of 16 digits or more as a BigInt (from a
// body its `exact`, from a rule its text), anything else as JavaScript reads it.
function numberAs(v, exact) {
  if (typeof exact === 'bigint') return exact;
  if (typeof v === 'bigint') return v;
  if (typeof v === 'string' && LONG_TEXT.test(v)) return BigInt(v.trim());
  return Number(v);
}
// -1, 0 or 1. Two numbers that are both known to the last digit (a BigInt, or a whole number
// JavaScript holds) compare digit by digit; otherwise as JavaScript's numbers, which is as
// much as is known of them (a rule's number that was rounded before it got here).
const known = (x) => typeof x === 'bigint' || Number.isSafeInteger(x);
function orderOf(a, b) {
  const [x, y] = known(a) && known(b) ? [BigInt(a), BigInt(b)] : [Number(a), Number(b)];
  return x < y ? -1 : x > y ? 1 : 0;
}

export function asText(v) {
  if (v === undefined) return '';
  return typeof v === 'object' ? jsonOf(v) : String(v);
}
function looseEquals(actual, expected, exact) {
  if (typeof actual === 'object' && actual !== null) {
    try {
      const want = JSON.parse(expected);
      const wantExact = typeof expected === 'string' && LONG_WHOLE.test(expected) ? parseLongNumbers(expected) : null;
      if (exact === undefined && !wantExact) return JSON.stringify(actual) === JSON.stringify(want);
      return jsonOf(exact === undefined ? actual : exact) === jsonOf(wantExact || want);
    } catch { return asText(actual) === String(expected ?? ''); }
  }
  if (typeof actual === 'number' && String(expected ?? '').trim() !== '' && !Number.isNaN(Number(expected))) return orderOf(numberAs(actual, exact), numberAs(expected)) === 0;
  if (typeof actual === 'boolean') return String(actual) === String(expected).trim().toLowerCase();
  return asText(actual) === String(expected ?? '');
}
// The number a rule compares with; nothing at all is no number (JavaScript reads "" as 0).
const expectedAs = (value) => (String(value ?? '').trim() === '' ? NaN : Number(value));
function listOf(value) {
  return String(value ?? '').split(/[\n,]/).map(s => s.trim()).filter(Boolean);
}

// Applies an operator to a resolved subject. Returns { passed, message? }.
// `exact`: what was read with its long whole numbers kept digit by digit (resolveSubject), when it holds one.
export function applyOp(op, { actual, found, exact }, value) {
  const text = asText(exact === undefined ? actual : exact);
  const list = Array.isArray(exact) ? exact : actual;   // a list's items, each as exactly as it is known
  switch (op) {
    case 'exists': return { passed: found && actual !== null };
    case 'isThere': return { passed: !!found };
    case 'notExists': return { passed: !found || actual === null };
    case 'isEmpty': return { passed: !found || isEmptyValue(actual) };
    case 'isNotEmpty': return { passed: found && !isEmptyValue(actual) };
    case 'equals': return { passed: found && looseEquals(actual, value, exact) };
    case 'notEquals': return { passed: !found || !looseEquals(actual, value, exact) };
    case 'contains':
      if (Array.isArray(actual)) return { passed: actual.some((x, i) => looseEquals(x, value, list[i])) };
      return { passed: found && text.includes(String(value ?? '')) };
    case 'notContains':
      if (Array.isArray(actual)) return { passed: !actual.some((x, i) => looseEquals(x, value, list[i])) };
      return { passed: !found || !text.includes(String(value ?? '')) };
    case 'startsWith': return { passed: found && text.startsWith(String(value ?? '')) };
    case 'endsWith': return { passed: found && text.endsWith(String(value ?? '')) };
    case 'regex': {
      // Through execPattern (valueCompare.js): bounded, and time-limited in the runner
      // (safePattern.js), so a pattern that never finishes cannot hold up other runs.
      if (!found) return { passed: false };
      const ran = execPattern(String(value ?? ''), text);
      if (!ran.ok) return { passed: false, message: ran.reason === 'is not valid' ? 'invalid pattern' : `the pattern ${ran.reason}` };
      return { passed: ran.match != null };
    }
    case 'gt': case 'gte': case 'lt': case 'lte': {
      // A number, or a text that is one (a header, a query value, "12.50"). Nothing else reads as a
      // number: until 2026-12-06 null and an empty text read as 0, true as 1 and a list of one
      // number as that number, so a field that held nothing passed "is less than 5".
      const numeric = typeof actual === 'number' || (typeof actual === 'string' && actual.trim() !== '' && !Number.isNaN(Number(actual)));
      const b = expectedAs(value);
      if (!found || !numeric || Number.isNaN(b)) return { passed: false, message: Number.isNaN(b) ? 'expected value is not a number' : 'actual value is not a number' };
      const c = orderOf(numberAs(actual, exact), numberAs(value));
      return { passed: op === 'gt' ? c > 0 : op === 'gte' ? c >= 0 : op === 'lt' ? c < 0 : c <= 0 };
    }
    case 'typeIs': return { passed: found && typeOfValue(actual) === String(value ?? '').trim().toLowerCase() };
    case 'lengthEquals': case 'lengthGt': case 'lengthLt': {
      const len = lengthOf(actual), n = expectedAs(value);
      if (!found || len === undefined || Number.isNaN(n)) return { passed: false, message: len === undefined ? 'value has no length' : 'expected value is not a number' };
      return { passed: op === 'lengthEquals' ? len === n : op === 'lengthGt' ? len > n : len < n };
    }
    case 'oneOf': return { passed: found && listOf(value).some(v => looseEquals(actual, v, exact)) };
    // A list (a JSONPath with a wildcard, `$.items[*].price`, or an array at a path) and its
    // order: numbers when every item is one, otherwise text as a person orders it (capital
    // and small letters together; ISO dates order as text). Equal neighbours are in order.
    case 'sortedAsc': case 'sortedDesc': {
      if (!found || !Array.isArray(actual)) return { passed: false, message: 'value is not a list' };
      const numbers = list.every(v => typeof v === 'number' || typeof v === 'bigint' || (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))));
      const compare = numbers ? (a, b) => orderOf(numberAs(a), numberAs(b)) : (a, b) => String(a ?? '').localeCompare(String(b ?? ''), undefined, { sensitivity: 'base' });
      const want = op === 'sortedAsc' ? 1 : -1;
      for (let i = 1; i < list.length; i++) {
        if (compare(list[i - 1], list[i]) * want > 0) return { passed: false, message: `item ${i} (${jsonOf(list[i - 1])}) comes before item ${i + 1} (${jsonOf(list[i])})` };
      }
      return { passed: true };
    }
    case 'unique': {
      if (!found || !Array.isArray(actual)) return { passed: false, message: 'value is not a list' };
      const seen = new Map();
      for (let i = 0; i < list.length; i++) {
        const key = jsonOf(list[i]);
        if (seen.has(key)) return { passed: false, message: `${key} is there twice (items ${seen.get(key) + 1} and ${i + 1})` };
        seen.set(key, i);
      }
      return { passed: true };
    }
    default: return { passed: false, message: `Unknown op: ${op}` };
  }
}

// Older recordings: `jsonpath` as an operator (equals or exists at the path) or as the path, and `headerName`.
function normalizeCheck(raw) {
  const check = { ...raw, name: raw.name ?? raw.headerName, path: raw.path || (typeof raw.jsonpath === 'string' ? raw.jsonpath : undefined) };
  return check.op === 'jsonpath' ? { ...check, op: check.exists ? 'exists' : 'equals' } : check;
}

function evaluateCheck(rawCheck, event, readPath) {
  const check = normalizeCheck(rawCheck);
  const { field, op, value, path, name } = check;
  // A `warnOnly` rule reports a miss as a warning instead of failing the step.
  const soften = (r) => (!r.passed && check.warnOnly ? { ...r, passed: true, warned: true } : r);
  const missed = (message) => soften({ passed: false, field, op: rawCheck.op, path, name, expected: OPS_WITHOUT_VALUE.has(op) ? undefined : value, actual: undefined, message });
  try {
    // A name, a path or a value that was a variable, empty in this run.
    const unsaid = OPS_WITHOUT_VALUE.has(op) ? emptiedReason({ ...check, op: 'exists' }) : emptiedReason(check);
    if (unsaid) return missed(unsaid);
    const subject = subjectOf(check, event, readPath);
    // An unreadable subject (bad JSON, unknown field) fails every positive operator;
    // the negative ones still get evaluated so "notExists" on a non-JSON body is honest.
    // A path that cannot be read says nothing about the answer: those fail too.
    const negative = ['notExists', 'isEmpty', 'notEquals', 'notContains'].includes(op);
    if (subject.message && (!negative || subject.unreadable)) return missed(subject.message);
    const { passed, message } = applyOp(op, subject, value);
    // `actual` is reported as text so results read the same in logs and the dashboard.
    const actual = subject.found ? asText(subject.exact === undefined ? subject.actual : subject.exact) : undefined;
    const note = message || subject.message;
    return soften({ passed, field, op: rawCheck.op, path, name, expected: OPS_WITHOUT_VALUE.has(op) ? undefined : value, actual, ...(note ? { message: note } : {}) });
  } catch (err) {
    return missed(err.message);
  }
}

// spec.expectedCalls = { op: equals|gte|lte, value }: how many calls the step must make.
// → why the count itself cannot be judged, or null. Nothing given is no count asked for.
export function countProblem(expected) {
  if (emptiedBy(expected)) return `How many calls there should be is not known: ${emptiedNote(emptiedBy(expected))}`;
  const v = expected ? expected.value : null;
  return v == null || String(v).trim() === '' || expectedNumber(v) != null ? null : `How many calls there should be is not known: ${notANumber(v)}`;
}
export function compareCount(op, actual, expected) {
  if (expected == null || String(expected).trim() === '') return true;
  const n = expectedNumber(expected);
  if (n == null) return false;
  if (op === 'gte') return actual >= n;
  if (op === 'lte') return actual <= n;
  return actual === n;
}
// The address a check is about was a variable that is empty in this run: "" is in every address.
export function addressProblem(spec) {
  return emptiedBy(spec, 'urlPattern') ? `This check cannot be made: ${emptiedNote(emptiedBy(spec, 'urlPattern'), 'look for')}` : null;
}

// ── "Every call" ─────────────────────────────────────────────────────────────
// Which of the calls the rules are judged on. A call that never got an answer, or an empty one, is
// one of them: until 2026-12-28 it was left out, so "every call answered 200" passed on one that
// never answered. Left out are only those whose missing part says nothing against the site:
//   - a frame of a live connection that went the other way, and a beacon (its answer is nobody's to read);
//   - a GET or HEAD without a body, for a rule about what was sent: it cannot carry one;
//   - an answer that came, and could not be read here (`unread`: the caller warns of those);
//   - one the page itself cancelled (a search box, at the next letter), for a rule about its answer: warned of too.
// → { calls, unread }
const NO_BODY_STATUS = [204, 205, 304];
const cancelled = (c) => /abort|cancel/i.test(String(c.error || ''));
// `readWhole(call)`: the engine read this answer to its end, so no body means an empty one.
export function everyCall(calls, { status, response, request }, readWhole = () => false) {
  const unread = [];
  const kept = calls.filter((c) => {
    if (c.method === 'WS') return !(response && c.responseBody == null) && !(request && c.requestBody == null);
    if ((status || response) && (c.kind === 'beacon' || c.resourceType === 'ping') && !Number(c.status) && c.responseBody == null) return false;
    if (request && c.requestBody == null) {
      if (/^(GET|HEAD)$/i.test(c.method || '')) return false;
      if (c.requestHeaders == null || hasHeader(c.requestHeaders, 'content-type')) { unread.push(c); return false; }
    }
    if (response && c.responseBody == null && cancelled(c)) { unread.push(c); return false; }
    if (response && c.responseBody == null && c.status != null && !c.error && !readWhole(c) && !answeredNothing(c)) { unread.push(c); return false; }
    return true;
  });
  return { calls: kept, unread };
}
const headerOf = (headers, name) => { const k = Object.keys(headers || {}).find(h => h.toLowerCase() === name); return k == null ? null : String(headers[k]); };
const hasHeader = (headers, name) => headerOf(headers, name) != null;
// An answer that is known to hold nothing: a status that has no body, or a length of 0.
const answeredNothing = (c) => NO_BODY_STATUS.includes(Number(c.status)) || headerOf(c.responseHeaders, 'content-length') === '0';
// Why a call of "every call" has nothing to be judged by, or null: no rule about its answer passes then.
export function unanswered(c, { status, response }) {
  if (!(status || response) || c.method === 'WS') return null;
  if (c.status == null && !c.error) return 'it was not answered';
  return null;
}
export const unreadWarning = (n) => `${n} matching ${n === 1 ? 'call was' : 'calls were'} left out: what ${n === 1 ? 'it' : 'they'} held could not be read here`;
