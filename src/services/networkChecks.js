import { graphqlOperation } from './NetworkCapture.js';
import { subjectOf, evaluateRules, applyOp, asText } from '../replay/networkRules.js';
import { resolvePath, readPath } from '../replay/jsonPath.js';

export { compareCount } from '../replay/networkRules.js';
export { applyOp, asText, resolvePath };
export const resolveSubject = (check, event) => subjectOf(check, event, readPath);
export const evaluateSpec = (spec, event) => evaluateRules(spec, event, readPath);

// The builder's labels for the rules of a network check, and what a rule says of a captured event
// ("passes now / would fail now"). The rules are judged by the same file as in every run
// (replay/networkRules.js, the runner's own).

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

// Live preview result for the builder: { passed, actual (text), message? }.
// A rule marked `warnOnly` never fails the step: a miss is reported as a warning. Response
// time rules default to this since they depend on the network, not the product.
export function previewCheck(check, event) {
  if (!event) return { passed: null, actual: '', message: 'no captured request to preview' };
  const [r] = evaluateSpec({ checks: [check] }, event);
  return { passed: r.passed && !r.warned, warned: !!r.warned, actual: r.actual ?? '', message: r.message };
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
