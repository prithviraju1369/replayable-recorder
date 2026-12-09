// "Call an API" (`api-call` step): the test itself sends a request, judges the answer and
// can keep values from it for the steps that follow. Added on the test page (it points at
// nothing on a page). For what a browser test needs an API for: make the order the test is
// about, sign in without the form, look at what the server holds after a click, clean up.
//
// This file is a whole-file mirror: the extension's src/replay/apiCallSpec.js is the same
// text (runner mirrors.test.js). It imports nothing. Sending the request is each engine's
// own (runner apiCall.js, extension BrowserRunner); the rules are the network checks' own
// (networkAssertEvaluator.js `evaluate`), so a rule means the same in both kinds of step.
//
// Spec (JSON in action.value):
//   { method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD',
//     url: 'https://api.shop.test/orders' | '/api/orders' (the site of the page that is open),
//     headers: { name: value }, body: string | object | null (an object is sent as JSON),
//     bodyAs?: 'form' (the body is form fields, sent as a form: a step from code, app 1.1.38),
//     as: 'browser' (with the sign-in the test's browser has: its cookies) | 'plain' (none),
//     checks: [ network-check rules: { field: 'status' | 'responseBody' | 'responseHeader' | 'duration', op, value, path?, name?, warnOnly? } ],
//     remember: [ { name, field: 'responseBody' | 'responseHeader' | 'status', path?, headerName? } ],
//     timeoutMs }
// Without rules the call must answer below 400.
export const API_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'];
export const API_TIMEOUT_MS = 15000;
export const API_MAX_REDIRECTS = 5;
export const API_BODY_MAX = 1024 * 1024;      // of the answer, read at most this much
export const API_PREVIEW = 4000;              // and show at most this much of a body
export const DEFAULT_API_CHECK = { field: 'status', op: 'lt', value: '400' };
// Headers a step cannot set: the engine or the browser sets them.
const NOT_SETTABLE = /^(host|content-length|connection|transfer-encoding|keep-alive|upgrade|te|trailer|proxy-.*)$/i;
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/;

// `bodyAs: 'form'` (a step from code): the body is form fields, { name: text or number }, filled
// in field by field by the run and only then written as a form. Each name and value is encoded
// the way the run's secret scrubbing looks for one (bodyRedaction.js redactKnownValues): every
// character but letters, digits and -_.~ as %XX, a space as +. Fields that cannot be read (a
// list, an object, a text that is no such object) are never sent.
const FORM_UNREADABLE = 'This API step\'s form fields cannot be read: they are written as { "name": "value" }, each a text or a number';
const formPart = (v) => encodeURIComponent(String(v)).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`).replace(/%20/g, '+');
function formBody(body) {
  let fields = body;
  if (typeof body === 'string') { try { fields = JSON.parse(body); } catch (e) { throw new Error(FORM_UNREADABLE); } }
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw new Error(FORM_UNREADABLE);
  const pairs = Object.entries(fields);
  if (pairs.some(([, v]) => !['string', 'number', 'boolean'].includes(typeof v))) throw new Error(FORM_UNREADABLE);
  try { return pairs.map(([k, v]) => `${formPart(k)}=${formPart(v)}`).join('&'); } catch (e) { throw new Error(FORM_UNREADABLE); }
}

export function parseApiSpec(value) {
  let spec = value;
  if (typeof value === 'string') {
    try { spec = JSON.parse(value); } catch (e) { throw new Error('The settings of this API step cannot be read (its value is not valid JSON)'); }
  }
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw new Error('This API step does not say what to call');
  const method = String(spec.method || 'GET').toUpperCase();
  if (!API_METHODS.includes(method)) throw new Error(`This API step asks for the method “${String(spec.method).slice(0, 20)}”, which is not one of ${API_METHODS.join(', ')}`);
  const url = String(spec.url == null ? '' : spec.url).trim();
  if (!url) throw new Error('This API step has no address to call');
  const headers = {};
  if (spec.headers && typeof spec.headers === 'object' && !Array.isArray(spec.headers)) {
    for (const [name, v] of Object.entries(spec.headers)) {
      const n = String(name).trim();
      if (!HEADER_NAME.test(n) || NOT_SETTABLE.test(n) || v == null || /[\r\n]/.test(String(v))) continue;
      headers[n] = String(v);
    }
  }
  const form = spec.bodyAs === 'form';
  const body = method === 'GET' || method === 'HEAD' || spec.body == null || spec.body === '' ? null : form ? formBody(spec.body) : (typeof spec.body === 'string' ? spec.body : JSON.stringify(spec.body));
  const timeout = Number(spec.timeoutMs);
  return {
    method, url, headers, body, ...(form ? { bodyAs: 'form' } : {}),
    as: spec.as === 'plain' ? 'plain' : 'browser',
    checks: Array.isArray(spec.checks) ? spec.checks.filter(c => c && typeof c === 'object' && c.field && c.op) : [],
    remember: Array.isArray(spec.remember) ? spec.remember.filter(r => r && /^[A-Z][A-Z0-9_]*$/.test(String(r.name || ''))) : [],
    timeoutMs: Number.isFinite(timeout) && timeout >= 1000 && timeout <= 120000 ? timeout : API_TIMEOUT_MS,
  };
}

// The address to call: as written when it is whole, else on the site of the page that is
// open ("/api/orders"). → an http(s) address, or an Error that says why there is none.
export function resolveApiUrl(url, pageUrl) {
  const raw = String(url || '').trim();
  let out = null;
  try { out = new URL(raw); } catch (e) { out = null; }
  if (!out) {
    let base = null;
    try { base = new URL(String(pageUrl || '')); } catch (e) { base = null; }
    if (!base || !/^https?:$/.test(base.protocol)) throw new Error(`The address “${raw.slice(0, 120)}” has no site, and no page is open to take it from: write it in full (https://…) or put the step after the page has loaded`);
    try { out = new URL(raw, base); } catch (e) { throw new Error(`“${raw.slice(0, 120)}” is not an address`); }
  }
  if (!/^https?:$/.test(out.protocol)) throw new Error(`An API step calls http or https addresses, not ${out.protocol}//`);
  return out.href;
}
// A body that reads as JSON and has no content type of its own is sent as JSON; form fields as a form.
export function apiHeadersFor(spec) {
  const headers = { ...spec.headers };
  const has = (name) => Object.keys(headers).some(k => k.toLowerCase() === name);
  if (spec.body != null && !has('content-type') && spec.bodyAs === 'form') headers['Content-Type'] = 'application/x-www-form-urlencoded';
  else if (spec.body != null && !has('content-type')) {
    const t = spec.body.trim();
    let json = false;
    if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) { try { JSON.parse(t); json = true; } catch (e) { json = false; } }
    headers['Content-Type'] = json ? 'application/json' : 'text/plain;charset=UTF-8';
  }
  return headers;
}
export function apiChecksOf(spec) {
  return spec && Array.isArray(spec.checks) && spec.checks.length ? spec.checks : [DEFAULT_API_CHECK];
}
// Where a redirect goes and how: → { url, method, body } or null when the answer is not one.
export function apiRedirect({ status, location, url, method, body }) {
  if (![301, 302, 303, 307, 308].includes(Number(status)) || !location) return null;
  let next;
  try { next = new URL(String(location), url).href; } catch (e) { return null; }
  if (!/^https?:/.test(next)) return null;
  const keep = Number(status) === 307 || Number(status) === 308 || method === 'GET' || method === 'HEAD';
  return { url: next, method: keep ? method : 'GET', body: keep ? body : null };
}

const clip = (s, n = 80) => { const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const shortUrl = (url) => { try { const u = new URL(url); return clip(u.host + (u.pathname === '/' ? '' : u.pathname), 60); } catch (e) { return clip(url, 60); } };
// "POST api.shop.test/orders"
export function apiWords(spec) {
  const s = spec || {};
  return `${String(s.method || 'GET').toUpperCase()} ${shortUrl(s.url)}`;
}

// One rule's subject and what it should be, for the failure sentence.
function subjectWords(r) {
  if (r.field === 'status') return 'its status';
  if (r.field === 'duration') return 'the time it took (ms)';
  if (r.field === 'responseHeader') return `its header “${clip(r.name, 60)}”`;
  if (r.field === 'responseBody') return r.path ? `${clip(r.path, 60)} in its answer` : 'its answer';
  if (r.field === 'requestHeader') return `the request's header “${clip(r.name, 60)}”`;
  if (r.field === 'requestBody') return r.path ? `${clip(r.path, 60)} in what was sent` : 'what was sent';
  return String(r.field || 'it');
}
const SHOULD = {
  equals: (v) => `should be ${v}`, notEquals: (v) => `should not be ${v}`, contains: (v) => `should contain ${v}`, notContains: (v) => `should not contain ${v}`,
  startsWith: (v) => `should start with ${v}`, endsWith: (v) => `should end with ${v}`, regex: (v) => `should match the pattern ${v}`,
  exists: () => 'should be there', notExists: () => 'should not be there', isThere: () => 'should be there, whatever it holds', isEmpty: () => 'should be empty', isNotEmpty: () => 'should not be empty',
  gt: (v) => `should be more than ${v}`, gte: (v) => `should be at least ${v}`, lt: (v) => `should be less than ${v}`, lte: (v) => `should be at most ${v}`,
  typeIs: (v) => `should be of the kind ${v}`, lengthEquals: (v) => `should have ${v} items`, lengthGt: (v) => `should have more than ${v} items`, lengthLt: (v) => `should have fewer than ${v} items`,
  oneOf: (v) => `should be one of ${v}`, sortedAsc: () => 'should be sorted low to high', sortedDesc: () => 'should be sorted high to low', unique: () => 'should have no two the same',
};
export function apiRuleFailure(r) {
  const expected = r.expected == null ? '' : (typeof r.expected === 'string' ? r.expected : JSON.stringify(r.expected));
  const should = (SHOULD[r.op] || ((v) => `${r.op} ${v}`))(/^(status|duration)$/.test(r.field) || /^(gt|gte|lt|lte|lengthEquals|lengthGt|lengthLt|regex|typeIs)$/.test(r.op) ? clip(expected, 80) : `“${clip(expected, 80)}”`);
  const actual = r.message ? r.message : r.actual === undefined ? 'it is not there' : r.actual === '«redacted»' ? 'what it is, is not shown: it may hold a credential' : `it is ${/^(status|duration)$/.test(r.field) ? clip(r.actual, 80) : `“${clip(typeof r.actual === 'string' ? r.actual : JSON.stringify(r.actual), 80)}”`}`;
  return `${subjectWords(r)} ${should} (${actual})`;
}
// "The call POST api.shop.test/orders answered 500: its status should be less than 400 (it is 500)"
export function apiFailureMessage(spec, call, results) {
  const failed = (results || []).filter(r => !r.passed);
  if (!failed.length) return '';
  return `The call ${apiWords(spec)} answered ${call && call.status != null ? call.status : 'nothing'}: ${failed.map(apiRuleFailure).join('; ')}`;
}
export function apiNoAnswerMessage(spec, reason) {
  return `The call ${apiWords(spec)} got no answer: ${clip(reason || 'the request failed', 200)}`;
}
export function apiWarningMessage(spec, results) {
  const warned = (results || []).filter(r => r.warned);
  if (!warned.length) return '';
  return `The call ${apiWords(spec)}: ${warned.map(apiRuleFailure).join('; ')} (warn only)`;
}

// ── After the call: what both engines do the same way. The helpers that differ by engine
// only in where they live (the rule reader, the redaction of bodies and headers) are
// handed in, so this file imports nothing. ──

// The values a later step uses ({{NAME}}), read from the answer the way a rule reads one.
// A value that is not there fails the step: a later step would otherwise run with nothing.
// A field or a header that IS there and holds the empty text is kept as the empty text, as the
// code a test came from keeps it (until 2026-12-06 the step failed and said the answer had no
// such field, which the step's own rule had just found); an answer with no body at all has
// nothing to keep. A whole number too long for JavaScript is kept with every digit (the
// reader's `exact`, runner networkAssertEvaluator.js).
// `field: 'status'` keeps the status the call answered (201, 409), so that later steps can run
// only when it is so (an "only if" block on a remembered value).
export function rememberFromApi(spec, call, resolveSubject) {
  const remembered = {};
  for (const r of (spec && spec.remember) || []) {
    const header = r.field === 'responseHeader', status = r.field === 'status';
    const subject = resolveSubject(status ? { field: 'status' } : { field: header ? 'responseHeader' : 'responseBody', path: r.path, name: r.headerName }, call);
    const value = subject ? (typeof subject.exact === 'bigint' ? subject.exact : subject.actual) : undefined;
    if (!subject || !subject.found || value == null || (value === '' && !header && !r.path)) {
      throw new Error(`Nothing to remember as ${r.name}: the answer has no ${status ? 'status' : header ? `header “${r.headerName || ''}”` : (r.path || 'body')}${subject && subject.message ? ` (${subject.message})` : ''}`);
    }
    remembered[r.name] = typeof value === 'object' ? JSON.stringify(value) : String(value);
  }
  return remembered;
}
// What a rule read is reported with its credentials taken out, whatever the rule is about.
// Nothing here reads a path. The value a rule read from a body is shown only when the
// rules' OWN reader says which fields it came from, and none of them is a credential:
// `tools.resolvedKeys(result)` gives, for each value, the keys from the top of the answer
// down to it, as the very walk that produced the value took them (the engine's
// `resolveSubject(...).keyPaths`). So there is no second reading of the path that could
// differ from the first. When the reader does not say (an engine without it, a path it
// could not follow, no keys for a value that is there), nothing is shown.
//   - any key on the way is a credential's name ($.access_token, $.users[*].password,
//     $.credentials.*, $..secret): only that it was read;
//   - a value reached by places alone (no name above it) is shown only when it carries
//     its own field names (an object, a list of objects), which the body redaction goes by;
//   - everything shown still passes through the body redaction and is cut.
// The whole body (a rule with no path) is shown as the body itself is: redacted and cut.
// A credential header (Set-Cookie) is shown as read, never its value. The rule itself was
// judged on the real value: only what is SHOWN is masked.
// `tools`: { isSensitiveField, redactBodyText, sensitiveHeader, REDACTED, resolvedKeys? }.
const isPlace = (k) => /^\d+$/.test(String(k));
export function redactApiResults(results, tools) {
  const shown = (actual) => {
    if (actual === undefined || actual === null) return actual;
    const text = typeof actual === 'string' ? actual : JSON.stringify(actual);
    const safe = typeof tools.redactBodyText === 'function' ? tools.redactBodyText(text) : text;
    return String(safe).slice(0, API_PREVIEW);
  };
  // Is this value an object, or a list of nothing but objects? Then its own field names
  // are there for the body redaction to go by.
  const carriesNames = (actual) => {
    let v = actual;
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { return false; } }
    const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
    return isObject(v) || (Array.isArray(v) && v.length > 0 && v.every(isObject));
  };
  return (results || []).map((r) => {
    if (!r || r.actual === undefined) return r;
    const field = String(r.field || '');
    if (/Header$/.test(field)) return tools.sensitiveHeader.test(String(r.name || '')) ? { ...r, actual: tools.REDACTED } : r;
    if (!/Body$/.test(field)) return r;
    if (r.path == null || r.path === '') return { ...r, actual: shown(r.actual) };   // the whole body, as it is shown anyway
    let keyPaths = null;
    if (typeof tools.resolvedKeys === 'function') { try { keyPaths = tools.resolvedKeys(r); } catch (e) { keyPaths = null; } }
    // Not said, or said for no value while there is one: not known, so not shown.
    if (!Array.isArray(keyPaths) || keyPaths.length === 0 || keyPaths.some(p => !Array.isArray(p))) return { ...r, actual: tools.REDACTED };
    const names = keyPaths.flat().map(String).filter(k => !isPlace(k));
    if (names.some(n => tools.isSensitiveField(n))) return { ...r, actual: tools.REDACTED };
    if (keyPaths.some(p => !p.some(k => !isPlace(k))) && !carriesNames(r.actual)) return { ...r, actual: tools.REDACTED };
    return { ...r, actual: shown(r.actual) };
  });
}
// The headers of a hop that leaves the origin the step named: the ones that carry a
// credential (Authorization, Cookie, an API key) stay behind, as a browser does. A
// redirect is the server's choice, and a token meant for one site is not another's.
export function headersAcrossOrigin(headers, fromUrl, toUrl, sensitiveHeader) {
  let same = false;
  try { same = new URL(fromUrl).origin === new URL(toUrl).origin; } catch (e) { same = false; }
  if (same) return headers;
  return Object.fromEntries(Object.entries(headers || {}).filter(([name]) => !sensitiveHeader.test(name)));
}
// Form fields that went out as a form (`bodyAs: 'form'`) read as fields once their credentials
// are out: `password=«redacted»`, `note=a b`. A part that does not decode stays as it was.
const decodedPart = (s) => { try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch (e) { return s; } };
const formShown = (text) => text.split('&').map((pair) => { const at = pair.indexOf('='); return at < 0 ? decodedPart(pair) : `${decodedPart(pair.slice(0, at))}=${decodedPart(pair.slice(at + 1))}`; }).join('&');
// What of a call is shown on the run page: bodies cut and with credentials taken out.
// `tools`: { redactBodyText, sensitiveHeader, REDACTED }.
export function describeApiCall(call, results, tools) {
  const cut = (text, form = false) => (typeof text === 'string' ? (form ? formShown(tools.redactBodyText(text)) : tools.redactBodyText(text)).slice(0, API_PREVIEW) : null);
  const headers = (h) => Object.fromEntries(Object.entries(h || {}).map(([k, v]) => [k, tools.sensitiveHeader.test(k) ? tools.REDACTED : String(v).slice(0, 1000)]));
  return {
    method: call.method, url: call.url, ...(call.finalUrl ? { finalUrl: call.finalUrl } : {}), status: call.status == null ? null : call.status, duration: call.duration == null ? null : call.duration,
    requestBody: cut(call.requestBody, call.bodyAs === 'form'), responseBody: cut(call.responseBody),
    ...(call.responseBodyTruncated ? { responseBodyTruncated: true } : {}),
    requestHeaders: headers(call.requestHeaders), responseHeaders: headers(call.responseHeaders),
    checkResults: results == null ? null : results,
  };
}
// The step's outcome from a call that was answered: → what the step returns, or throws
// the failure with its details. `evaluate(spec, call)` is the engine's rule evaluator.
// Which fields a result's values came from: asked of `resolveSubject`, the reader the
// rules themselves were judged with, on the same call (see redactApiResults).
export function resolvedKeysBy(resolveSubject, call) {
  return (r) => {
    const subject = resolveSubject({ field: r.field, path: r.path, name: r.name }, call);
    return subject && Array.isArray(subject.keyPaths) ? subject.keyPaths : null;
  };
}
export function judgeApiCall(spec, call, { evaluate, resolveSubject, tools }) {
  const results = evaluate({ checks: apiChecksOf(spec) }, call);
  const shown = redactApiResults(results, { ...tools, resolvedKeys: resolvedKeysBy(resolveSubject, call) });
  const candidate = describeApiCall(call, shown, tools);
  const named = `${spec.method} ${spec.url}`;
  if (!results.every(r => r.passed)) {
    throw Object.assign(new Error(apiFailureMessage(spec, call, shown)), { details: { kind: 'network', api: true, urlPattern: named, candidates: [candidate] } });
  }
  const remembered = rememberFromApi(spec, call, resolveSubject);
  const names = Object.keys(remembered);
  const warning = apiWarningMessage(spec, shown);
  return {
    selectorUsed: `api:${named}`.slice(0, 300),
    ...(warning ? { warned: true, warning } : {}),
    ...(names.length ? { remembered } : {}),
    visualComparison: { kind: 'network', api: true, checkResults: shown, passed: true, matched: [candidate], ...(names.length ? { rememberedNames: names } : {}), ...(warning ? { warnings: [warning] } : {}) },
  };
}
export function apiNoAnswerDetails(spec) { return { kind: 'network', api: true, urlPattern: `${spec.method} ${spec.url}`, candidates: [] }; }
