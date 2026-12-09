import { graphqlOperation } from './NetworkCapture.js';

// The network check vocabulary, mirrored from the runner's networkAssertEvaluator.js
// (that file is the source of truth for replay). This module gives the builder its
// labels and rules and evaluates a check against a captured event so the user sees
// "passes now / would fail now" while writing it.

export const SUBJECTS = [
  { field: 'status', label: 'Result code (200 = worked)', group: 'Response', needs: null, kind: 'number' },
  { field: 'duration', label: 'Time it took (milliseconds)', group: 'Response', needs: null, kind: 'number' },
  { field: 'responseBody', label: 'A value in the answer', group: 'Response', needs: 'path', kind: 'json' },
  { field: 'responseBody', label: 'The whole answer, as text', group: 'Response', needs: null, kind: 'text', id: 'responseText' },
  { field: 'responseHeader', label: 'A label on the answer (header)', group: 'Response', needs: 'name', kind: 'text' },
  { field: 'url', label: 'The address (URL)', group: 'Request', needs: null, kind: 'text' },
  { field: 'method', label: 'Kind of request (GET, POST…)', group: 'Request', needs: null, kind: 'text' },
  { field: 'query', label: 'A value in the address (after the ?)', group: 'Request', needs: 'name', kind: 'text' },
  { field: 'requestBody', label: 'A value the page sent', group: 'Request', needs: 'path', kind: 'json' },
  { field: 'requestBody', label: 'All the page sent, as text', group: 'Request', needs: null, kind: 'text', id: 'requestText' },
  { field: 'requestHeader', label: 'A label the page sent (header)', group: 'Request', needs: 'name', kind: 'text' },
];

// Glob → RegExp for `urlPattern`: `*` matches anything; a pattern that starts with http
// must match the whole URL, anything else matches anywhere. Same as the runner's.
export function globToRegex(pattern) {
  const escaped = String(pattern).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return String(pattern).startsWith('http') ? new RegExp(`^${escaped}$`) : new RegExp(escaped);
}

// How many calls the step is expected to make (spec.expectedCalls = { op, value }).
export const EXPECTED_CALLS_OPS = [
  { op: 'equals', label: 'exactly' },
  { op: 'gte', label: 'at least' },
  { op: 'lte', label: 'at most' },
];
export function compareCount(op, actual, expected) {
  const n = Number(expected);
  if (!Number.isFinite(n)) return true;
  if (op === 'gte') return actual >= n;
  if (op === 'lte') return actual <= n;
  return actual === n;
}

export const OPERATORS = [
  { op: 'equals', label: 'is', value: true },
  { op: 'notEquals', label: 'is not', value: true },
  { op: 'contains', label: 'contains', value: true },
  { op: 'notContains', label: 'does not contain', value: true },
  { op: 'startsWith', label: 'starts with', value: true, kinds: ['text', 'json'] },
  { op: 'endsWith', label: 'ends with', value: true, kinds: ['text', 'json'] },
  { op: 'regex', label: 'matches pattern', value: true, kinds: ['text', 'json'] },
  { op: 'oneOf', label: 'is one of', value: true, hint: 'comma separated' },
  { op: 'gt', label: 'is more than', value: true, kinds: ['number', 'json'] },
  { op: 'gte', label: 'is at least', value: true, kinds: ['number', 'json'] },
  { op: 'lt', label: 'is less than', value: true, kinds: ['number', 'json'] },
  { op: 'lte', label: 'is at most', value: true, kinds: ['number', 'json'] },
  { op: 'exists', label: 'is there', value: false, kinds: ['json', 'text'] },
  { op: 'notExists', label: 'is not there', value: false, kinds: ['json', 'text'] },
  { op: 'isEmpty', label: 'is empty', value: false, kinds: ['json', 'text'] },
  { op: 'isNotEmpty', label: 'is not empty', value: false, kinds: ['json', 'text'] },
  { op: 'typeIs', label: 'is of the kind', value: true, kinds: ['json'], hint: 'string, number, boolean, array, object, null' },
  { op: 'lengthEquals', label: 'has this many', value: true, kinds: ['json', 'text'] },
  { op: 'lengthGt', label: 'has more than', value: true, kinds: ['json', 'text'], hint: 'items / characters' },
  { op: 'lengthLt', label: 'has fewer than', value: true, kinds: ['json', 'text'], hint: 'items / characters' },
  // A list: a path with a wildcard ($.items[*].price), or an array at a path.
  { op: 'sortedAsc', label: 'is sorted low to high (A to Z)', value: false, kinds: ['json'] },
  { op: 'sortedDesc', label: 'is sorted high to low (Z to A)', value: false, kinds: ['json'] },
  { op: 'unique', label: 'has no two the same', value: false, kinds: ['json'] },
];

// Body subjects come in two flavours (JSON field at a path, or the whole text). A rule
// being built carries `withPath` so the field flavour stays selected before the path is
// typed; a stored rule is a field rule when it has a path.
export function subjectFor(check) {
  const isBody = check.field === 'requestBody' || check.field === 'responseBody';
  const wantsPath = isBody && (check.withPath === true || (check.withPath == null && !!check.path));
  return SUBJECTS.find(s => s.field === check.field && (s.needs === 'path') === wantsPath) || SUBJECTS[0];
}

export function subjectId(subject) {
  return subject.id || (subject.needs === 'path' ? `${subject.field}-path` : subject.field);
}

export function operatorsFor(subject) {
  return OPERATORS.filter(o => !o.kinds || o.kinds.includes(subject.kind));
}

export function opNeedsValue(op) {
  return OPERATORS.find(o => o.op === op)?.value !== false;
}

// --- a small JSONPath subset for the live preview: $.a.b, $['a'], $[0], $[*], $..name ---
export function resolvePath(json, path) {
  if (!path || path === '$') return { found: true, value: json };
  const tokens = [];
  const re = /\.\.([A-Za-z0-9_$-]+)|\.([A-Za-z0-9_$-]+)|\[(\*|\d+)\]|\['([^']+)'\]|\["([^"]+)"\]/g;
  let rest = path.startsWith('$') ? path.slice(1) : path;
  let m, consumed = 0;
  while ((m = re.exec(rest))) {
    if (m.index !== consumed) return { found: false, unsupported: true };
    consumed = re.lastIndex;
    if (m[1] != null) tokens.push({ deep: m[1] });
    else if (m[2] != null) tokens.push({ key: m[2] });
    else if (m[3] != null) tokens.push(m[3] === '*' ? { wild: true } : { key: Number(m[3]) });
    else tokens.push({ key: m[4] ?? m[5] });
  }
  if (consumed !== rest.length) return { found: false, unsupported: true };
  // Each value is carried with the keys this walk took to reach it (`keyPaths`): what
  // reports a value (replay/apiCallSpec.js redactApiResults) decides by them whether it
  // may be shown, so no second reading of the path can differ from this one.
  let current = [{ node: json, keys: [] }]; let multi = false;
  for (const t of tokens) {
    const next = [];
    for (const { node, keys } of current) {
      if (node == null) continue;
      if (t.wild) { multi = true; if (Array.isArray(node)) node.forEach((v, i) => next.push({ node: v, keys: [...keys, String(i)] })); else if (typeof node === 'object') for (const [k, v] of Object.entries(node)) next.push({ node: v, keys: [...keys, k] }); }
      else if (t.deep) { multi = true; collectDeep(node, t.deep, next, keys); }
      else if (typeof node === 'object' && t.key in node) next.push({ node: node[t.key], keys: [...keys, String(t.key)] });
    }
    current = next;
  }
  if (current.length === 0) return { found: false, keyPaths: [] };
  return { found: true, value: multi ? current.map(c => c.node) : current[0].node, keyPaths: current.map(c => c.keys) };
}
function collectDeep(node, key, out, keys) {
  if (node == null || typeof node !== 'object') return;
  if (!Array.isArray(node) && key in node) out.push({ node: node[key], keys: [...keys, key] });
  for (const [k, v] of Array.isArray(node) ? node.map((x, i) => [String(i), x]) : Object.entries(node)) collectDeep(v, key, out, [...keys, k]);
}

// Every leaf and container path in a JSON body, for the path picker (capped).
export function collectPaths(json, limit = 400) {
  const out = [];
  const walk = (node, path, depth) => {
    if (out.length >= limit || depth > 8) return;
    if (node && typeof node === 'object') {
      out.push(path);
      if (Array.isArray(node)) node.slice(0, 20).forEach((v, i) => walk(v, `${path}[${i}]`, depth + 1));
      else for (const k of Object.keys(node)) walk(node[k], /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k) ? `${path}.${k}` : `${path}['${k}']`, depth + 1);
    } else out.push(path);
  };
  walk(json, '$', 0);
  return out.slice(1); // drop bare "$"
}

// --- evaluation (same semantics as the runner) ---
function isEmptyValue(v) { return v == null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0) || (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0); }
function typeOfValue(v) { return v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v; }
function lengthOf(v) { return typeof v === 'string' || Array.isArray(v) ? v.length : v && typeof v === 'object' ? Object.keys(v).length : undefined; }
export function asText(v) { return v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); }
function looseEquals(actual, expected) {
  if (typeof actual === 'object' && actual !== null) { try { return JSON.stringify(actual) === JSON.stringify(JSON.parse(expected)); } catch { return asText(actual) === String(expected ?? ''); } }
  if (typeof actual === 'number' && String(expected ?? '').trim() !== '' && !Number.isNaN(Number(expected))) return actual === Number(expected);
  if (typeof actual === 'boolean') return String(actual) === String(expected).trim().toLowerCase();
  return asText(actual) === String(expected ?? '');
}

export function resolveSubject(check, event) {
  const name = String(check.name ?? '');
  switch (check.field) {
    case 'status': return { actual: event.status == null ? undefined : Number(event.status), found: event.status != null };
    case 'url': return { actual: event.url ?? '', found: event.url != null };
    case 'method': return { actual: (event.method ?? '').toUpperCase(), found: event.method != null };
    case 'duration': return { actual: event.duration, found: event.duration != null };
    case 'query': { let v = null; try { v = new URL(event.url, 'http://localhost').searchParams.get(name); } catch {} return { actual: v ?? undefined, found: v != null }; }
    case 'requestHeader': case 'responseHeader': {
      const h = (check.field === 'requestHeader' ? event.requestHeaders : event.responseHeaders) || {};
      const k = Object.keys(h).find(x => x.toLowerCase() === name.toLowerCase());
      return { actual: k == null ? undefined : h[k], found: k != null };
    }
    case 'requestBody': case 'responseBody': {
      const text = (check.field === 'requestBody' ? event.requestBody : event.responseBody) ?? null;
      if (!check.path) return { actual: text ?? '', found: text != null };
      const why = event[`${check.field}Truncated`] ? 'body was cut at the capture limit, so the field cannot be read; use a text rule' : event[`${check.field}Streaming`] ? 'streaming response: the body was not captured' : null;
      if (text == null) return { actual: undefined, found: false, message: why || 'no body was captured' };
      let parsed; try { parsed = JSON.parse(text); } catch { return { actual: undefined, found: false, message: why || 'body is not valid JSON' }; }
      const r = resolvePath(parsed, check.path);
      if (r.unsupported) return { actual: undefined, found: false, message: 'path too complex to preview here; it is still evaluated at run time' };
      return { actual: r.found ? r.value : undefined, found: r.found, keyPaths: r.keyPaths || [] };
    }
    default: return { actual: undefined, found: false, message: `Unknown field ${check.field}` };
  }
}

export function applyOp(op, { actual, found }, value) {
  const text = asText(actual);
  switch (op) {
    case 'exists': return { passed: found && actual !== null };
    case 'notExists': return { passed: !found || actual === null };
    case 'isEmpty': return { passed: !found || isEmptyValue(actual) };
    case 'isNotEmpty': return { passed: found && !isEmptyValue(actual) };
    case 'equals': return { passed: found && looseEquals(actual, value) };
    case 'notEquals': return { passed: !found || !looseEquals(actual, value) };
    case 'contains': return Array.isArray(actual) ? { passed: actual.some(x => looseEquals(x, value)) } : { passed: found && text.includes(String(value ?? '')) };
    case 'notContains': return Array.isArray(actual) ? { passed: !actual.some(x => looseEquals(x, value)) } : { passed: !found || !text.includes(String(value ?? '')) };
    case 'startsWith': return { passed: found && text.startsWith(String(value ?? '')) };
    case 'endsWith': return { passed: found && text.endsWith(String(value ?? '')) };
    case 'regex': { try { return { passed: found && new RegExp(String(value ?? '')).test(text) }; } catch (e) { return { passed: false, message: `invalid pattern: ${e.message}` }; } }
    case 'gt': case 'gte': case 'lt': case 'lte': {
      const a = Number(actual), b = Number(value);
      if (!found || Number.isNaN(a) || Number.isNaN(b)) return { passed: false, message: Number.isNaN(b) ? 'expected value is not a number' : 'actual value is not a number' };
      return { passed: op === 'gt' ? a > b : op === 'gte' ? a >= b : op === 'lt' ? a < b : a <= b };
    }
    case 'typeIs': return { passed: found && typeOfValue(actual) === String(value ?? '').trim().toLowerCase() };
    case 'lengthEquals': case 'lengthGt': case 'lengthLt': {
      const len = lengthOf(actual), n = Number(value);
      if (!found || len === undefined || Number.isNaN(n)) return { passed: false, message: len === undefined ? 'value has no length' : 'expected value is not a number' };
      return { passed: op === 'lengthEquals' ? len === n : op === 'lengthGt' ? len > n : len < n };
    }
    case 'oneOf': return { passed: found && String(value ?? '').split(/[\n,]/).map(s => s.trim()).filter(Boolean).some(v => looseEquals(actual, v)) };
    // A list and its order, as the runner's networkAssertEvaluator.js judges it: numbers
    // when every item is one, otherwise text as a person orders it.
    case 'sortedAsc': case 'sortedDesc': {
      if (!found || !Array.isArray(actual)) return { passed: false, message: 'value is not a list' };
      const numbers = actual.every(v => typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))));
      const compare = numbers ? (a, b) => Number(a) - Number(b) : (a, b) => String(a ?? '').localeCompare(String(b ?? ''), undefined, { sensitivity: 'base' });
      const want = op === 'sortedAsc' ? 1 : -1;
      for (let i = 1; i < actual.length; i++) {
        if (compare(actual[i - 1], actual[i]) * want > 0) return { passed: false, message: `item ${i} (${JSON.stringify(actual[i - 1])}) comes before item ${i + 1} (${JSON.stringify(actual[i])})` };
      }
      return { passed: true };
    }
    case 'unique': {
      if (!found || !Array.isArray(actual)) return { passed: false, message: 'value is not a list' };
      const seen = new Map();
      for (let i = 0; i < actual.length; i++) {
        const key = JSON.stringify(actual[i]);
        if (seen.has(key)) return { passed: false, message: `${key} is there twice (items ${seen.get(key) + 1} and ${i + 1})` };
        seen.set(key, i);
      }
      return { passed: true };
    }
    default: return { passed: false, message: `Unknown op ${op}` };
  }
}

// Live preview result for the builder: { passed, actual (text), message? }.
// A rule marked `warnOnly` never fails the step: a miss is reported as a warning. Response
// time rules default to this since they depend on the network, not the product.
export function previewCheck(check, event) {
  if (!event) return { passed: null, actual: '', message: 'no captured request to preview' };
  const subject = resolveSubject(check, event);
  const negative = ['notExists', 'isEmpty', 'notEquals', 'notContains'].includes(check.op);
  if (subject.message && !negative) return { passed: false, actual: '', message: subject.message, warned: !!check.warnOnly };
  const { passed, message } = applyOp(check.op, subject, check.value);
  return { passed, warned: !passed && !!check.warnOnly, actual: subject.found ? asText(subject.actual) : '', message: message || subject.message };
}

// A readable sentence for a check: "Response field $.total is greater than 50".
export function describeCheck(check) {
  const subj = subjectFor(check);
  const op = OPERATORS.find(o => o.op === check.op);
  const where = subj.needs === 'name' ? `${subj.label} "${check.name || '?'}"` : subj.needs === 'path' ? `${subj.label} ${check.path || '?'}` : subj.label;
  return `${where} ${op?.label || check.op}${opNeedsValue(check.op) ? ` ${JSON.stringify(check.value ?? '')}` : ''}${check.warnOnly ? ' (warn only)' : ''}`;
}

// Strips builder-only keys before the check is stored in the recorded action.
// "It works": an answer came, and it was a success. One line in the card, TWO rules in the
// saved step: the result code is at least 200 and less than 300. The one rule "less than
// 300" passed a run in which nothing answered at all (the code is 0 then): "✓ It works, it
// was “0”" (usability review, 2026-12-06). Both rules are ones every engine has always judged.
export const isItWorks = (c) => !!c && c.field === 'status' && c.op === 'lt' && Number(c.value) === 300;
// Would the rule hold for the message as it was recorded? null when it cannot be told here.
export function ruleHoldsNow(check, event) {
  if (!check || !event) return null;
  // A message nothing answered has no way it ended: a rule about its result fails in a run.
  if (check.field === 'status' && !Number(event.status) && !['notEquals', 'notExists'].includes(check.op)) return false;
  try { const r = previewCheck(check, event); return r && typeof r.passed === 'boolean' ? r.passed : null; } catch { return null; }
}
// The rules of the saved step for the lines of the card.
export function toSpecChecks(checks = []) {
  return checks.flatMap(c => (isItWorks(c) ? [{ field: 'status', op: 'gte', value: '200', ...(c.warnOnly ? { warnOnly: true } : {}) }, toSpecCheck(c)] : [toSpecCheck(c)]));
}
export function toSpecCheck(check) {
  const out = { field: check.field, op: check.op };
  if (opNeedsValue(check.op)) out.value = check.value ?? '';
  if (check.path && check.field.endsWith('Body')) out.path = check.path;
  if (check.name && (check.field.endsWith('Header') || check.field === 'query')) out.name = check.name;
  if (check.warnOnly) out.warnOnly = true;
  return out;
}

export function isCompleteCheck(check) {
  const subj = subjectFor(check);
  if (subj.kind === 'text' && check.withPath === false) { /* plain text rule */ }
  if (subj.needs === 'name' && !check.name) return false;
  if (subj.needs === 'path' && !check.path) return false;
  if (opNeedsValue(check.op) && (check.value === undefined || check.value === '')) return false;
  return true;
}

// Several selected requests become one check per endpoint (same URL without query, same
// method), anchored at the earliest of them. An occurrence choice applies to that group,
// so "2nd call" means the second call of that endpoint from that point, not three checks
// each demanding a second call.
export function groupSelectedRequests(requests) {
  const key = (r) => { let u = r.url; try { const p = new URL(r.url); u = p.origin + p.pathname; } catch {} const op = graphqlOperation(r); return `${(r.method || 'GET').toUpperCase()} ${u}${op ? ` #${op}` : ''}`; };
  const groups = new Map();
  for (const r of requests) {
    const k = key(r);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  return [...groups.values()].map(list => {
    const sorted = [...list].sort((a, b) => (a.ts ?? a.timeStamp ?? 0) - (b.ts ?? b.timeStamp ?? 0));
    return { anchor: sorted[0], requests: sorted };
  });
}

// Turns a group (one endpoint, calls sorted by time) and the user's occurrence choice into
// the checks to record. A check is always anchored at the call it is about, so it is
// ordered after the step that triggered that call and replays once the call exists:
//   null (any)  → one check at the first call;
//   N / -1      → one check at the Nth / last call;
//   'all'       → one check per call.
// `occurrence` in the stored spec counts calls triggered by the same step (the runner's
// window starts at that step), and is omitted when the step triggered only one call.
export function planChecksForGroup(group, occurrence) {
  const sorted = group.requests;
  const siblings = (target) => sorted.filter(r => (r.anchorStep ?? null) === (target.anchorStep ?? null));
  const within = (target) => { const sib = siblings(target); return sib.length > 1 ? sib.indexOf(target) + 1 : null; };
  if (occurrence === 'all') return sorted.map(r => ({ anchor: r, occurrence: within(r) }));
  if (occurrence == null) return [{ anchor: sorted[0], occurrence: null }];
  const idx = occurrence > 0 ? occurrence - 1 : sorted.length + occurrence;
  const target = sorted[Math.max(0, Math.min(idx, sorted.length - 1))];
  return [{ anchor: target, occurrence: within(target) }];
}
