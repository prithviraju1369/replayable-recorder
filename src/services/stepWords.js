// How a recorded step reads in one line: "Click “Add to cart”", "Type “maya@example.com”",
// "Go to shop.example.com/cart". The recorder (popup, toolbar, network panel, clipboard)
// and the dashboard (run network log, pasted steps) name steps with these words, so a
// step reads the same while it is recorded and when its run is read.
//
// WHOLE-FILE MIRROR: this file is identical, byte for byte, to
// replayable/frontend/src/lib/stepWords.js (checked by that repo's
// frontend/src/lib/stepWords.test.ts when both repos sit side by side). Change both.
// Plain JavaScript with no imports, so both builds take it as it is.
//
// A step is a row of GET /api/sessions/:id or of a run's results (snake_case:
// action_type, locator_value_1…7, visual_check_data) or an action as the recorder queues
// it (camelCase: actionType, locatorValues[], visualCheckData).

const STEP_VERBS = {
  'navigate': 'Go to', 'wait-for-url': 'Wait for the page', 'click': 'Click', 'dblclick': 'Double-click',
  'rightclick': 'Right-click', 'hover': 'Hover', 'fill': 'Type', 'select': 'Select', 'check': 'Tick',
  'upload': 'Upload file', 'press': 'Press', 'dialog': 'Answer dialog', 'scroll': 'Scroll',
  'drag': 'Drag', 'drag-offset': 'Drag', 'wait': 'Wait', 'visual-check': 'Design check',
  'spacing-check': 'Spacing check', 'assert-element-visible': 'Check that',
  'assert-element-not-visible': 'Check that', 'assert-text-visible': 'Check text',
  'assert-text-not-visible': 'Check text absent', 'assert-url-contains': 'Check address',
  'assert-network-request': 'Check that', 'assert-network-not-called': 'Check it never happens that',
  'switch-tab': 'Switch tab', 'close-tab': 'Close tab', 'assert-element-has': 'Check', 'assert-accessible': 'Check accessibility',
  'assert-page': 'Check', 'remember': 'Remember', 'assert-list': 'Check', 'assert-compare': 'Check', 'assert-page-health': 'Check', 'assert-looks-same': 'Check',
  'set-offline': 'Go offline', 'download': 'Check', 'api-call': 'Call', 'run-test': 'Run', 'history': 'Go back',
  'browser': 'Browser', 'element': 'Do', 'assert-browser': 'Check', 'assert-any': 'Check',
};
// The kinds that say what should be true (shown with a check glyph in the popup's list).
const CHECK_KINDS = new Set(['visual-check', 'spacing-check', 'assert-element-visible', 'assert-element-not-visible', 'assert-element-has', 'assert-accessible',
  'assert-text-visible', 'assert-text-not-visible', 'assert-browser', 'assert-any', 'assert-url-contains', 'assert-network-request', 'assert-network-not-called', 'assert-page', 'assert-list', 'assert-compare', 'assert-page-health', 'assert-looks-same', 'download']);
// The kinds whose detail is an address or a duration, written without quotes.
const BARE_DETAIL = new Set(['visual-check', 'spacing-check', 'assert-element-visible', 'assert-element-not-visible', 'browser', 'element', 'assert-browser', 'assert-any', 'navigate', 'wait-for-url', 'wait', 'press', 'upload', 'assert-network-request', 'assert-network-not-called', 'assert-element-has', 'assert-accessible', 'assert-page', 'remember', 'assert-list', 'assert-compare', 'assert-page-health', 'assert-looks-same', 'download', 'api-call', 'run-test', 'force-response', 'db-query', 'block-start', 'condition', 'email']);

// A long text is named by its first words: cut at the end of a word, never inside one ("Click
// “Books to Scrape We love being s…”", third look 2026-12-07). One long word is cut as it is.
const cutAtWord = (t, n) => { const head = t.slice(0, n - 1), at = head.lastIndexOf(' '); return `${(/\s/.test(t[n - 1] || '') || at < Math.max(8, Math.floor(n / 2)) ? head : head.slice(0, at)).replace(/[\s,;:.\-–(]+$/, '')}…`; };
const clip = (s, n = 40) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? cutAtWord(t, n) : t; };
const pathOf = (url) => { try { const u = new URL(url); return (u.pathname === '/' ? u.host : u.host + u.pathname); } catch { return String(url || ''); } };
// The address a step opens, with what follows "?" and "#": two steps that differ only there read the
// same before. Step names go into reports and bugs that others read, so a value is shown only under a
// name known to be harmless, when it is short and plain; of any other only the name is said ("?ticket=…").
const OPEN_NAMES = new Set(['page', 'p', 'tab', 'view', 'sort', 'sortby', 'sort_by', 'order', 'orderby', 'order_by', 'dir', 'direction', 'lang', 'language', 'locale', 'country', 'currency', 'category', 'filter', 'color', 'colour', 'size', 'limit', 'per_page', 'pagesize', 'mode', 'theme', 'step', 'section']);
function queryShown(search) {
  const parts = search.slice(1).split('&').filter(Boolean).map((part) => {
    const at = part.indexOf('='), name = at < 0 ? '' : part.slice(0, at);
    if (!/^[A-Za-z][\w.-]{0,23}$/.test(name)) return '…';
    const value = part.slice(at + 1);
    return OPEN_NAMES.has(name.toLowerCase()) && /^[\w.,+-]{0,20}$/.test(value) ? part : `${name}=…`;
  });
  const said = parts.join('&');
  return !parts.length ? '' : said.length > 60 ? '?…' : `?${said}`;
}
const hashShown = (hash) => (hash.length < 2 ? '' : /^#[a-z][a-z-]{0,23}$/i.test(hash) || /^#(\/[a-z][a-z-]{0,19}){1,3}\/?$/i.test(hash) ? hash : '#…');
export function addressOf(url) {
  let u; try { u = new URL(url); } catch { return String(url || ''); }
  const more = queryShown(u.search) + hashShown(u.hash);
  return more ? u.host + u.pathname + more : pathOf(url);
}

// The last step of an XPath (the element itself, after the landmarks that lead to it):
// `//main[.//h2[…='Linen shirt']]//button[@data-testid='add']` → `button[@data-testid='add']`.
// Slashes inside predicates and quotes do not count.
export function ownStep(selector) {
  const s = String(selector || '');
  let depth = 0, quote = null;
  for (let i = s.length - 1; i >= 0; i--) {
    const c = s[i];
    if (quote) { if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === ']' || c === ')') depth++;
    else if (c === '[' || c === '(') depth--;
    else if (c === '/' && depth === 0) return s.slice(i + 1);
  }
  return s;
}

// A readable name for the element a selector chain points at: the text or label an XPath
// names, an id, a test attribute. Null when the chain is only structure.
// Words a person reads (text, label) win over an id anywhere in the chain; in an XPath
// only the element's own step counts (a heading the path is anchored on names the
// container, not the button).
// "an email to {{UNIQUE_EMAIL}} with “Your code” in its subject" (`email`): what the step
// waits for. Never the mailbox it reads.
export function emailSentence(spec = {}) {
  const s = spec || {};
  const parts = [s.to ? `to ${clip(s.to, 40)}` : '', s.from ? `from ${clip(s.from, 30)}` : '', s.subject ? `with “${clip(s.subject, 40)}” in its subject` : ''].filter(Boolean);
  return `an email${parts.length ? ` ${parts.join(' ')}` : ''}`;
}

// "the card “Linen shirt” looks the same as last time, 1 part left out" (`assert-looks-same`).
// `part`: how the step's element reads when the step has one; without it the step is about
// the page as the window shows it, or from top to bottom (`whole`, a step from code). A step
// from code may say how much of it may differ (`mayDiffer.share`): "up to 2% may differ".
export function looksSentence(spec = {}, part = '') {
  const s = spec || {};
  const left = Array.isArray(s.ignore) ? s.ignore.length : 0;
  const what = part || s.target ? (s.target ? clip(s.target, 40) : part) : s.whole === true ? 'the page from top to bottom' : 'the page';
  const share = s.mayDiffer && typeof s.mayDiffer === 'object' && typeof s.mayDiffer.share === 'number' ? s.mayDiffer.share * 100 : null;
  const differ = share == null ? '' : share === 0 ? ', nothing may differ' : `, up to ${share >= 0.01 ? `${Number(share.toFixed(2))}%` : 'less than 0.01%'} may differ`;
  return `${what} looks the same as last time${differ}${left ? `, ${left} ${left === 1 ? 'part' : 'parts'} left out` : ''}`;
}

// The name the recorder gave what a step clicks or points at, when it was recorded: the
// words the person saw on it and the item of a list it sits in ({ label, within } kept in
// the step's visual_check_data by the recorder's EventRecorder). "“Add to cart” in “Sauce
// Labs Backpack”". null for a step recorded before that, or one with no words to show:
// such a step is named from how it is found (targetName).
const NAMED_AT_CAPTURE = new Set(['click', 'dblclick', 'rightclick', 'hover']);
export function capturedName(a = {}) {
  if (!NAMED_AT_CAPTURE.has(a.action_type || a.actionType || '')) return null;
  const d = a.visual_check_data || a.visualCheckData || null;
  if (!d || typeof d !== 'object' || typeof d.label !== 'string' || !d.label.trim()) return null;
  const within = typeof d.within === 'string' ? d.within.trim() : '';
  return `“${clip(d.label, 40)}”${within ? ` in “${clip(within, 40)}”` : ''}`;
}

export function targetName(locators = []) {
  const chain = locators.filter(Boolean).map(String);
  for (const full of chain) {
    const s = full.startsWith('/') || full.startsWith('(') ? ownStep(full) : full;
    const m = s.match(/@(?:aria-label|placeholder|title|alt)=(['"])(.+?)\1/)
      || s.match(/normalize-space\(\.?\)\s*=\s*(['"])(.+?)\1/);
    if (m) return clip(m[2], 32);
  }
  // No words: a name from the page's code, of the ELEMENT ITSELF (in an XPath its own step,
  // in a CSS selector its last part; `//div[@data-test='login-container']//input[@data-test='username']`
  // is "username", not the container it sits in), said as words: "add-to-cart" → "add to cart",
  // "postalCode" → "postal code".
  const asWords = (name) => clip(String(name).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[-_.]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase(), 40);
  for (const full of chain) {
    const xpath = full.startsWith('/') || full.startsWith('(');
    const s = xpath ? ownStep(full) : full.split(/\s*[>+~]\s*|\s+(?![^\[]*\])/).filter(Boolean).pop() || full;
    const m = s.match(/\[data-(?:testid|test|qa|cy)=(['"]?)([^'"\]]+)\1\]/)
      || s.match(/@data-(?:testid|test|qa|cy)=(['"])(.+?)\1/)
      || s.match(/@name=(['"])(.+?)\1/)
      || s.match(/@id=(['"])(.+?)\1/);
    if (m && asWords(m[2])) return asWords(m[2]);
    const id = s.match(/^#([A-Za-z][\w-]*)$/);
    if (id) return `#${id[1]}`;
  }
  // A link with no words that tell it apart: where it leads.
  for (const full of chain) {
    const m = (full.startsWith('/') || full.startsWith('(') ? ownStep(full) : full).match(/(?:^|[/>\s])a\[@?href=(['"])(.+?)\1\]/);
    if (m) return clip(`link to ${m[2]}`, 40);
  }
  return null;
}

// ── What the page asked its server, in words a person who is not technical reads ──
//. A request is named by its address without codes ("orders"), what it
// does by its method, its answer by whether it worked; the technical form stays in a tooltip.
const ASKS = { GET: 'Asked for', HEAD: 'Asked for', POST: 'Sent', PUT: 'Saved', PATCH: 'Changed', DELETE: 'Deleted' };
export function requestName(address) {
  let path = String(address || ''), host = '';
  try { const u = new URL(path); host = u.host; path = u.pathname; } catch { path = path.replace(/^\*?:?\/\/[^/]+/, '').split('?')[0]; }
  const parts = path.split('/').map(t => { try { return decodeURIComponent(t); } catch { return t; } })
    .map(t => t.replace(/\*/g, '').replace(/\.(json|php|aspx?)$/i, ''))
    .filter(t => t && !/^(api|rest|graphql|v\d+)$/i.test(t) && !/^\d+$/.test(t) && !/^[0-9a-f-]{16,}$/i.test(t));
  const words = parts.slice(-2).join(' ').replace(/[-_.]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim().toLowerCase();
  if (words) return clip(words, 40);
  return /graphql/i.test(path) ? 'data' : host || 'the page';
}
export function requestSentence(method, address) { return `${ASKS[String(method || 'GET').toUpperCase()] || 'Contacted the server about'} “${requestName(address)}”`; }
export function answerWords(status) {
  const n = Number(status);
  if (!n) return 'No answer';
  if (n < 300) return 'Worked';
  if (n < 400) return 'Sent elsewhere';
  return ({ 401: 'Not signed in', 403: 'Not allowed', 404: 'Not found', 429: 'Too many tries' })[n] || (n < 500 ? 'Refused' : 'Server error');
}
// "$.items[0].price" → "items, 1st, price".
export function pathWords(path) {
  const t = String(path || '').replace(/^\$\.?/, '').replace(/\[['"]?([^\]'"]+)['"]?\]/g, '.$1').split('.').filter(Boolean)
    .map(w => (w === '*' ? 'each one' : /^\d+$/.test(w) ? nth(Number(w) + 1) : w.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ')));
  return t.join(', ');
}
const CALL_OPS = { equals: 'is', notEquals: 'is not', contains: 'contains', notContains: 'does not contain', startsWith: 'starts with', endsWith: 'ends with', regex: 'matches the pattern', oneOf: 'is one of', gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most', exists: 'is there', notExists: 'is not there', isThere: 'is there, also when it holds nothing', isEmpty: 'is empty', isNotEmpty: 'is not empty', typeIs: 'is a', lengthEquals: 'has this many:', lengthGt: 'has more than', lengthLt: 'has fewer than', sortedAsc: 'is sorted low to high (A to Z)', sortedDesc: 'is sorted high to low (Z to A)', unique: 'has no two the same' };
const VALUELESS = new Set(['exists', 'notExists', 'isThere', 'isEmpty', 'isNotEmpty', 'sortedAsc', 'sortedDesc', 'unique']);
// One rule about a request: "it works", "in the answer, “total” is 63".
export function callSubjectWords(c = {}) {
  const at = pathWords(c.path), name = c.name || '…';
  switch (c.field) {
    case 'status': return 'the result code';
    case 'duration': return 'the time the server took';
    case 'responseBody': return at ? `in the answer, “${at}”` : 'the answer';
    case 'requestBody': return at ? `in what the page sent, “${at}”` : 'what the page sent';
    case 'responseHeader': return `the answer’s label “${name}”`;
    case 'requestHeader': return `the label “${name}” the page sent`;
    case 'query': return `in the address, “${name}”`;
    case 'url': return 'the address';
    case 'method': return 'the kind of request';
    default: return String(c.field || 'it');
  }
}
export function callRuleWords(c = {}) {
  const op = c.op || 'equals', v = c.value ?? c.expected;
  if (c.field === 'status' && op === 'equals') { const n = Number(v); return n >= 200 && n < 300 ? `it works (code ${v})` : `the result is “${answerWords(n).toLowerCase()}” (code ${v})`; }
  if (c.field === 'status' && op === 'lt' && Number(v) === 300) return 'it works';
  // The first half of "it works" as the recorder saves it since 2026-12-07 (an answer came,
  // and it was a success: at least 200 and less than 300; callRulesWords says the two as one).
  if (c.field === 'status' && op === 'gte' && Number(v) === 200) return 'an answer came';
  if (c.field === 'duration' && op === 'lt' && Number(v) > 0) return `the server answers within ${Math.round(Number(v) / 100) / 10} s`;
  return `${callSubjectWords(c)} ${CALL_OPS[op] || op}${VALUELESS.has(op) ? '' : ` ${op === 'equals' || /ontains|With|oneOf|notEq|regex/.test(op) ? `“${clip(v, 48)}”` : clip(v, 48)}`}`;
}
// The rules of a check in words, "it works" said once for its two rules.
export function callRulesWords(checks = []) {
  const list = Array.isArray(checks) ? checks : [];
  const works = (c) => c && c.field === 'status' && (c.op || 'equals') === 'lt' && Number(c.value ?? c.expected) === 300;
  const came = (c) => c && c.field === 'status' && c.op === 'gte' && Number(c.value ?? c.expected) === 200;
  const pair = list.some(works) && list.some(came);
  return list.filter(c => !(pair && came(c))).map(callRuleWords);
}
// The rows a run page (and the recorder) shows for the rules of one request, each with its
// verdict. "It works" is saved as two rules (an answer came: at least 200; a success: less
// than 300) and is ONE row here, with one verdict: both held. A run in which nobody answered
// read "An answer came ✗" and "It works ✓" (third review round, 2026-12-07).
//   results  [{ field, op, value | expected, path?, name?, passed, warned?, actual?, message? }]
//            as the engines report them (a rule not judged yet has no `passed`)
//   → [{ words, passed, warned, actual, message, rules }]   `rules`: the results the row stands for
// `words` begins with a small letter, like callRuleWords. A pair's row: `passed` when both
// passed (null when neither was judged), `warned` when what failed only warns, `actual` the
// result code that came (null when nothing answered, and then `message` says so).
export function callRuleRows(results = []) {
  const list = (Array.isArray(results) ? results : []).filter(r => r && typeof r === 'object');
  const num = (c) => Number(c.value ?? c.expected);
  const works = (c) => c.field === 'status' && (c.op || 'equals') === 'lt' && num(c) === 300;
  const came = (c) => c.field === 'status' && c.op === 'gte' && num(c) === 200;
  const pair = list.some(works) && list.some(came);
  const row = (r) => ({ words: callRuleWords(r), passed: typeof r.passed === 'boolean' ? r.passed : null, warned: r.warned === true, actual: r.actual == null ? null : r.actual, message: r.message || null, rules: [r] });
  if (!pair) return list.map(row);
  const both = [list.find(came), list.find(works)];
  const out = [];
  let said = false;
  for (const r of list) {
    if (!(works(r) || came(r)) || !both.includes(r)) { out.push(row(r)); continue; }
    if (said) continue;
    said = true;
    const judged = both.filter(b => typeof b.passed === 'boolean');
    const failed = judged.filter(b => b.passed === false && b.warned !== true);
    const warnedOnes = judged.filter(b => b.warned === true);
    const code = both.map(b => b.actual).find(a => a != null && String(a).trim() !== '');
    const answered = code != null && Number(code) > 0;
    const passed = judged.length < 2 ? (failed.length ? false : null) : failed.length === 0 && warnedOnes.length === 0;
    out.push({
      words: 'it works',
      passed: failed.length ? false : warnedOnes.length ? false : passed,
      warned: failed.length === 0 && warnedOnes.length > 0,
      actual: answered ? code : null,
      message: !answered && (failed.length || warnedOnes.length) ? 'no answer came' : (both.map(b => b.message).find(Boolean) || null),
      rules: both,
    });
  }
  return out;
}
// "the page sent “orders” to the server": what a request check waits for. A message to
// ANOTHER site than the tested one (visitor counting, an error reporter) is said as that:
// "the page sends “collect” to another site (google-analytics.com)". It read as the tested
// site's own server, and a run where it never happened read as the page's fault
// (usability review, 2026-12-06). `pageUrl`: the page the step was recorded on.
function siteOfHost(host) {
  const h = String(host || '').toLowerCase().replace(/:\d+$/, '');
  if (!h || /^[\d.]+$/.test(h) || !h.includes('.')) return h;
  const parts = h.split('.');
  const two = parts.slice(-2).join('.');
  return /^(co|com|org|net|ac|gov)\.[a-z]{2}$/.test(two) && parts.length >= 3 ? parts.slice(-3).join('.') : two;
}
// The other site a check is about ("google-analytics.com"), or ''. The recorder marks such
// a check (`background: { kind, host, other }`); a pattern that names a site
// ("*://stats.example.net/collect*") says it too when the page's own address is known.
export function otherSiteOf(spec = {}, pageUrl = '') {
  const s = spec || {};
  const plain = (h) => String(h || '').toLowerCase().replace(/^www\./, '');
  const bg = s.background;
  if (bg && bg.host && (bg.other === true || bg.kind === 'other-site')) return plain(bg.host);
  const m = /^(?:\*|https?|wss?):\/\/([^/*?#\s]+)/i.exec(String(s.urlPattern || s.url || '').trim());
  if (!m || !pageUrl) return '';
  let page = '';
  try { page = new URL(String(pageUrl)).hostname; } catch { return ''; }
  const named = m[1].replace(/^\*\./, '');
  return page && siteOfHost(named) !== siteOfHost(page) ? plain(named) : '';
}
// How many times it should happen, after callWords: " exactly 1 time", " at least 2 times"; '' when the check does not ask.
export function timesWords(spec) {
  const e = (spec || {}).expectedCalls, n = e && String(e.value ?? '').trim() !== '' ? Number(e.value) : NaN;
  return Number.isFinite(n) ? ` ${({ gte: 'at least', lte: 'at most' })[e.op] || 'exactly'} ${n} time${n === 1 ? '' : 's'}` : '';
}
export function callWords(spec = {}, pageUrl = '') {
  const named = requestName(spec.urlPattern || spec.url);
  const other = otherSiteOf(spec, pageUrl);
  const method = String(spec.method || '').toUpperCase();
  if (other) {
    const site = `another site (${other})`;
    if (named === 'the page' || named === other || named === `www.${other}`) return `the page contacts ${site}`;
    const what = `“${named}”`;
    if (method === 'WS') return `a live message about ${what} with ${site}`;
    return ({ GET: `the page asks ${site} for ${what}`, POST: `the page sends ${what} to ${site}`, PUT: `the page saves ${what} on ${site}`, PATCH: `the page changes ${what} on ${site}`, DELETE: `the page deletes ${what} on ${site}` })[method] || `the page contacts ${site} about ${what}`;
  }
  if (named === 'the page') return 'the page contacts the server';
  const what = `“${named}”`;
  if (method === 'WS') return `a live message about ${what}`;
  return ({ GET: `the page asks the server for ${what}`, POST: `the page sends ${what} to the server`, PUT: `the page saves ${what} on the server`, PATCH: `the page changes ${what} on the server`, DELETE: `the page deletes ${what} on the server` })[method] || `the page contacts the server about ${what}`;
}
// How long a "Wait" step waits, as a person says it: "2 seconds", "1 second", "0.5 seconds",
// "1 minute 5 seconds" (the dashboard's waitWords.ts says the same). The step holds milliseconds.
export function waitWords(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!/^\d+(\.\d+)?$/.test(raw)) return raw;
  const s = Math.round(Number(raw) / 100) / 10;
  if (s >= 60) { const m = Math.floor(s / 60), rest = Math.round(s - m * 60); return `${m} ${m === 1 ? 'minute' : 'minutes'}${rest ? ` ${rest} ${rest === 1 ? 'second' : 'seconds'}` : ''}`; }
  return `${s} ${s === 1 ? 'second' : 'seconds'}`;
}

// A step that came from code, before a run has read its element: what the code's own
// locator says of it in words ("Add to cart"), and the locator as code (".btn > span").
export function codeWords(a) { const c = a && a.code; return c && typeof c === 'object' && typeof c.words === 'string' && c.words.trim() ? clip(c.words, 40) : null; }
export function codeShown(a) { const c = a && a.code; return c && typeof c === 'object' && typeof c.shown === 'string' && c.shown.trim() ? clip(c.shown, 48) : null; }

// One step as { verb, detail, check }, as the popup's step list shows it (verb and detail
// styled apart). Typed text comes quoted already; other details are bare.
// `opts.timeZone`: the time zone of the test's environment, where the caller knows it (the test
// page): the moment of a clock step is written in it (momentInZone).
export function describeStep(a = {}, opts = null) {
  const type = a.action_type || a.actionType || '';
  // A block of a test (`block-start` … `block-end`): "Repeat 3 times", "Only if “Accept” is
  // shown", "Repeat while the page says “Load more”". And the `condition` step a run has in
  // a block's place: the same words as a question the page answers.
  if (type === 'block-start' || type === 'condition') {
    let spec = {};
    try { spec = JSON.parse(a.value || '{}') || {}; } catch { spec = {}; }
    if (spec.kind === 'repeat') return { verb: `Repeat ${Number(spec.times) || '…'} ${Number(spec.times) === 1 ? 'time' : 'times'}`, detail: null };
    // "Only if STATUS is “201”", "Look whether TOTAL is more than SHOWN + 1": a remembered value,
    // by its name and as the step is written (never a value a run read).
    if (spec.when === 'value') return { verb: type === 'condition' ? 'Look whether' : 'Only if', detail: valueConditionWords(spec) };
    const own = (Array.isArray(a.locatorValues) ? a.locatorValues : [1, 2, 3, 4, 5, 6, 7].map(i => a[`locator_value_${i}`])).filter(Boolean);
    const named = targetName(own) || codeWords(a);
    const element = named ? (named.startsWith('#') ? named : `“${named}”`) : codeShown(a) || 'something on the page';
    const what = spec.when === 'shown' ? `${element} is shown` : spec.when === 'notShown' ? `${element} is not shown` : spec.when === 'text' ? `the page says “${clip(spec.text || '…', 32)}”` : spec.when === 'notText' ? `the page does not say “${clip(spec.text || '…', 32)}”` : 'something holds';
    if (type === 'condition') return { verb: 'Look whether', detail: what };
    return { verb: spec.kind === 'while' ? 'Repeat while' : 'Only if', detail: `${what}${spec.kind === 'while' ? `, at most ${Number(spec.max) || 10} times` : ''}` };
  }
  if (type === 'block-end') return { verb: 'End of block', detail: null };
  // "Wait for an email to {{UNIQUE_EMAIL}} with “Your code” in its subject" (`email`).
  if (type === 'email') {
    let spec = {};
    try { spec = JSON.parse(a.value || '{}') || {}; } catch { spec = {}; }
    return { verb: 'Wait for', detail: emailSentence(spec) };
  }
  // "Ask the database: select status from orders…" (`db-query`); one that changes data says so.
  if (type === 'db-query') {
    let spec = {};
    try { spec = JSON.parse(a.value || '{}') || {}; } catch { spec = {}; }
    return { verb: spec.write ? 'Change the database:' : 'Ask the database:', detail: clip(String(spec.query || 'a query').replace(/\s+/g, ' '), 44) };
  }
  // "Answer GET /api/orders with 503" (`force-response`): from this step on the page gets
  // the answer the step holds; 'fail' makes the request fail, 'off' ends it.
  if (type === 'force-response') {
    let spec = {};
    try { spec = JSON.parse(a.value || '{}') || {}; } catch { spec = {}; }
    const what = `${spec.method ? `${String(spec.method).toUpperCase()} ` : ''}${clip(spec.urlPattern || 'a request', 44)}`;
    if (spec.answer === 'off') return { verb: 'Stop forcing answers for', detail: what };
    if (spec.answer === 'fail') return { verb: 'Make requests fail:', detail: what };
    return { verb: 'Answer', detail: `${what} with ${spec.status == null || spec.status === '' ? 200 : spec.status}` };
  }
  // What a test sets in the browser, does to an element in a way of its own, and looks at there.
  if (type === 'browser' || type === 'element' || type === 'assert-browser' || type === 'assert-any') {
    let spec = {};
    try { spec = JSON.parse(a.value || '{}') || {}; } catch { spec = {}; }
    const own = (Array.isArray(a.locatorValues) ? a.locatorValues : [1, 2, 3, 4, 5, 6, 7].map(i => a[`locator_value_${i}`])).filter(Boolean);
    const named = codeWords(a) || targetName(own), on = named ? (named.startsWith('#') ? named : `“${named}”`) : codeShown(a) || 'something on the page';
    if (type === 'element') {
      const held = (Array.isArray(spec.keys) ? spec.keys : []).map(k => (k === 'ControlOrMeta' ? 'Ctrl' : k === 'Control' ? 'Ctrl' : k)).join('+');
      const [verb, detail] = ({ click: [held ? `${held}-click` : 'Click', on], focus: ['Put the cursor in', on], blur: ['Leave', on], submit: ['Send the form of', on], scrollTo: ['Scroll to', on], setValue: ['Set', `${on} to “${clip(spec.value, 28)}”`] })[spec.do] || ['Do', on];
      return { verb, detail, check: false };
    }
    if (type === 'browser') return { ...browserStepWords(spec, opts), check: false };
    if (type === 'assert-browser') return { verb: 'Check that', detail: browserCheckSentence(spec), check: true };
    const list = Array.isArray(spec.checks) ? spec.checks : [];
    return { verb: 'Check that one of these is so:', detail: list.map((c) => { const d = describeStep(c); return `${d.verb.replace(/^Check(?: that)? ?/, '').trim()} ${d.detail || ''}`.trim() || 'a check'; }).join(', or ') || 'nothing chosen', check: true };
  }
  // A file chosen or dropped onto the page: when the test runs, a stand-in file of the same name is
  // used (the recording keeps no file's content). "Drop evening.png and 2 more onto “Drop files here” (…)".
  if (type === 'upload') {
    let spec = {};
    try { spec = JSON.parse(a.value || '{}') || {}; } catch { spec = {}; }
    const names = (Array.isArray(spec.files) ? spec.files : []).map(f => f && f.name).filter(n => typeof n === 'string' && n);
    const what = names.length === 0 ? 'a file' : names.length <= 2 ? names.join(', ') : `${names[0]} and ${names.length - 1} more`;
    const used = names.length > 1 ? '(stand-in files of those names are used)' : '(a stand-in file of that name is used)';
    if (spec.dropped !== true) return { verb: 'Upload', detail: `${what} ${used}`, check: false };
    const own = (Array.isArray(a.locatorValues) ? a.locatorValues : [1, 2, 3, 4, 5, 6, 7].map(i => a[`locator_value_${i}`])).filter(Boolean);
    const named = targetName(own) || codeWords(a);
    return { verb: 'Drop', detail: `${what} onto ${named ? (named.startsWith('#') ? named : `“${named}”`) : 'the page'} ${used}`, check: false };
  }
  // "Add step → Scroll" ({ direction, amount }): with `by` (from desktop 1.1.39) by so many pixels from
  // where the page stands; stored without it, to the top, which is what it has always done.
  if (type === 'scroll') {
    let spec = {};
    try { spec = JSON.parse(a.value || '{}') || {}; } catch { spec = {}; }
    if (spec.direction === 'down' || spec.direction === 'up') {
      const amount = Number.isFinite(Number(spec.amount)) && Number(spec.amount) >= 0 ? Number(spec.amount) : 300;
      return { verb: spec.by === true ? `Scroll the page ${spec.direction} ${amount} px` : 'Scroll to the top of the page', detail: null, check: false };
    }
  }
  // A spacing check and a design check read as on the test page: "Check the space between
  // “Remove” and “Add to cart”", "Check that the button “Checkout” matches its Figma design".
  if (type === 'spacing-check') return { verb: 'Check', detail: spacingSentence(a.visual_check_data || a.visualCheckData).replace(/^Check /, ''), check: true };
  if (type === 'visual-check') return { verb: 'Check that', detail: designSentence(a.visual_check_data || a.visualCheckData).replace(/^Check that /, ''), check: true };
  // "Go offline" / "Go back online" (`set-offline`, value 'on' | 'off').
  if (type === 'set-offline') return { verb: String(a.value ?? 'on').trim().toLowerCase() === 'off' ? 'Go back online' : 'Go offline', detail: null };
  // "Go back" / "Go forward" in the browser's history; the open page loaded again.
  if (type === 'history') return { verb: ({ forward: 'Go forward', reload: 'Reload the page' })[String(a.value || '').trim()] || 'Go back', detail: null };
  // A page loaded again: what the person did was press reload.
  const verb = type === 'navigate' && a.value === 'reload' ? 'Reload' : STEP_VERBS[type] || type || 'Step';
  const locators = (Array.isArray(a.locatorValues) ? a.locatorValues : [1, 2, 3, 4, 5, 6, 7].map(i => a[`locator_value_${i}`])).filter(Boolean);
  const vcd = a.visual_check_data || a.visualCheckData || null;
  let detail = null;
  if (type === 'navigate') detail = addressOf(a.value && /^https?:/.test(a.value) ? a.value : a.url);
  // The recorder's own step after a click whose page took long to come: said as automatic,
  // never as something the person did ("Arrive on …" read like a thing to do). One a person added
  // has no recorded address.
  else if (type === 'wait-for-url') detail = `${a.value && !/^https?:/.test(a.value) ? clip(a.value, 48) : pathOf(a.value && /^https?:/.test(a.value) ? a.value : a.url)}${a.url ? ' (automatic)' : ''}`;
  else if (type === 'fill') detail = a.value ? `“${clip(a.value, 28)}”` : null;
  else if (type === 'press') detail = a.value ? keyWords(a.value) : null;
  else if (type === 'assert-url-contains' || type === 'assert-text-visible' || type === 'assert-text-not-visible') detail = a.value ? clip(a.value, 32) : null;
  // "Check that “Add to cart” is shown" / "is not shown": never "visible" or "hidden".
  else if (type === 'assert-element-visible' || type === 'assert-element-not-visible') detail = checkSaid(a);
  else if (type === 'assert-network-request' || type === 'assert-network-not-called') {
    try { const spec = JSON.parse(a.value || '{}') || {}; detail = `${callWords(spec, a.url || '')}${timesWords(spec)}`; } catch { detail = 'the page contacts the server'; }
  } else if (type === 'assert-accessible') {
    let spec = {};
    try { spec = JSON.parse(a.value || '{}') || {}; } catch { spec = {}; }
    detail = accessibilitySentence(spec, { all: false });
  } else if (type === 'assert-element-has') {
    try { const spec = JSON.parse(a.value || '{}'); detail = elementHasDetail(spec); } catch { detail = null; }
  } else if (type === 'run-test') {
    // "Run the steps of “Sign in”": another test's steps run in this step's place.
    let title = '';
    try { title = String((JSON.parse(a.value || '{}') || {}).title || ''); } catch { title = ''; }
    detail = title ? `the steps of “${clip(title, 40)}”` : 'the steps of another test';
  } else if (type === 'api-call') {
    try { detail = apiSentence(JSON.parse(a.value || '{}')); } catch { detail = 'an API'; }
  } else if (type === 'download') {
    try { detail = downloadSentence(JSON.parse(a.value || '{}')); } catch { detail = 'a file is downloaded'; }
  } else if (type === 'assert-page-health') {
    try { detail = healthSentence(JSON.parse(a.value || '{}')); } catch { detail = null; }
  } else if (type === 'assert-looks-same') {
    let spec = {};
    try { spec = JSON.parse(a.value || '{}') || {}; } catch { spec = {}; }
    detail = looksSentence(spec, locators.length ? (targetName(locators) || 'this part') : '');
  } else if (type === 'assert-list') {
    try { detail = listSentence(JSON.parse(a.value || '{}')); } catch { detail = null; }
  } else if (type === 'assert-compare') {
    try { detail = compareSentence(JSON.parse(a.value || '{}')); } catch { detail = 'two values against each other'; }
  } else if (type === 'assert-page') {
    try { detail = pageSentence(JSON.parse(a.value || '{}')); } catch { detail = null; }
  } else if (type === 'remember') {
    try { detail = rememberSentence(JSON.parse(a.value || '{}')); } catch { detail = null; }
  } else if (capturedName(a)) detail = capturedName(a);
  else if (vcd) detail = clip(vcd.label || vcd.elementLabel || vcd.figmaNodeName || '', 32) || null;
  if (!detail && type !== 'wait') detail = targetName(locators) || codeWords(a);
  if (type === 'wait' && a.value) detail = waitWords(a.value);
  return { verb, detail, check: CHECK_KINDS.has(type) };
}

// The step in one line. Names and typed text go in curly quotes, every kind the same way;
// an address, a key, a duration, an id (#checkout) or a request pattern stays bare.
export function stepSentence(a = {}, opts = null) {
  const type = a.action_type || a.actionType || '';
  const { verb, detail } = describeStep(a, opts);
  if (!detail) return verb;
  const bare = BARE_DETAIL.has(type) || detail.startsWith('“') || /^#[A-Za-z][\w-]*$/.test(detail);
  return bare ? `${verb} ${detail}` : `${verb} “${detail}”`;
}

// One "Element has…" rule in words: "has class “is-active”", "Expanded is “yes”". The
// same words as the runner's elementFacts.js ruleWords (kept here too: this file takes no
// imports; a test in the extension compares the two).
// A comparison in words after its subject: "is “Paid”", "is more than 5", "is before
// 2026-11-27". The same words as valueCompare.js opWords in the replay engines.
// A key as people say it. A shortcut is pressed with Cmd on a Mac and with Ctrl anywhere else, wherever
// it was recorded: "Ctrl+K (Cmd+K on a Mac)".
export function keyWords(value) {
  const parts = clip(value, 60).split('+'), either = (m) => m === 'ControlOrMeta' || m === 'Meta';
  if (parts.length < 2 || !parts.slice(0, -1).some(either) || parts.includes('Control')) return clip(value, 32);
  const last = parts.at(-1).length === 1 ? parts.at(-1).toUpperCase() : parts.at(-1);
  const said = (k) => [...parts.slice(0, -1).map(m => (either(m) ? k : m)), last].join('+');
  return `${said('Ctrl')} (${said('Cmd')} on a Mac)`;
}
export function compareWords(op, expected) {
  const bare = clip(expected, 80), q = `“${bare}”`;
  const words = { equals: `is ${q}`, notEquals: `is not ${q}`, contains: `contains ${q}`, notContains: `does not contain ${q}`, matches: `matches the pattern ${bare}`, notMatches: `does not match the pattern ${bare}`, empty: 'is empty', notEmpty: 'is not empty',
    numEquals: `is the number ${bare}`, gt: `is more than ${bare}`, gte: `is at least ${bare}`, lt: `is less than ${bare}`, lte: `is at most ${bare}`,
    dateEquals: `is the date ${bare}`, dateBefore: `is before ${bare}`, dateAfter: `is after ${bare}` };
  return words[op] || `${op} ${q}`;
}
// What an "only if" on a remembered value asks, as it is written: "STATUS is “201”", "TOTAL is
// more than SHOWN + 1", "COUPON is not empty". Names stay names: what a run read is never said.
const VALUE_CONDITION_WORDS = { equals: 'is', notEquals: 'is not', contains: 'contains', numEquals: 'is the number', gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most' };
export function valueConditionWords(spec = {}) {
  const bare = (v) => String(v == null ? '' : v).replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g, '$1');
  // A run's condition carries the name as written (`name`), also where its value was filled in.
  const name = (/^[A-Z][A-Z0-9_]*$/.test(String(spec.name || '')) ? spec.name : bare(spec.left).trim()) || 'a value';
  if (spec.op === 'empty') return `${name} is empty`;
  if (spec.op === 'notEmpty') return `${name} is not empty`;
  const value = String(spec.value == null ? '' : spec.value);
  const named = /\{\{/.test(value);
  const expected = named ? clip(bare(value).replace(/ - /g, ' − '), 60) : ['numEquals', 'gt', 'gte', 'lt', 'lte'].includes(spec.op) ? clip(value, 60) : `“${clip(value, 60)}”`;
  return `${name} ${VALUE_CONDITION_WORDS[spec.op] || 'is'} ${expected}`;
}
// A colour as "#d32f2f" however it was written; other style values as they are.
export function colourWords(value) {
  const s = String(value ?? '').trim().toLowerCase();
  const two = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  let m = s.match(/^#([0-9a-f]{3,8})$/);
  if (m) { let h = m[1]; if (h.length === 3 || h.length === 4) h = h.split('').map(c => c + c).join(''); if (h.length === 6) return `#${h}`; if (h.length === 8) return h.slice(6) === 'ff' ? `#${h.slice(0, 6)}` : `#${h}`; return s; }
  m = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
  if (!m) return s.replace(/\s+/g, ' ');
  const a = m[4] == null ? 1 : m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
  return `#${two(Number(m[1]))}${two(Number(m[2]))}${two(Number(m[3]))}${a < 1 ? two(Math.round(a * 1000) / 1000 * 255) : ''}`;
}
const STYLE_WORDS = { 'color': 'text colour', 'background-color': 'background colour', 'border-top-color': 'border colour', 'font-size': 'text size', 'font-weight': 'text weight', 'font-style': 'text style', 'text-decoration-line': 'text line', 'text-align': 'text alignment', 'opacity': 'opacity' };

const SIZE_WORDS = { width: 'width', height: 'height', x: 'distance from the left', y: 'distance from the top' };
// A moment a step sets the page's clock to, as the dashboard prints every date (lib/utils.ts
// formatDate, with the year always): "24 Dec 2026, 18:00", in the reader's own time zone and
// language (the clock picker's "Where you are: …"; a step's sentence names its zone: momentInZone).
// Digits are milliseconds since 1970, as the engine reads them; what is no moment (a {{NAME}}) is
// said as it is.
export function momentWords(v) {
  const t = String(v ?? '').trim();
  const d = new Date(/^\d+$/.test(t) ? Number(t) : t);
  if (!t || t.includes('{{') || Number.isNaN(d.getTime())) return clip(v, 40);
  return d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}
// The moment in the sentence of a step, with the name of the time zone it is written in: the one
// of the test's environment when the caller knows it (`zone`, an IANA name such as Asia/Kolkata:
// the zone the test page's picker shows), otherwise the reader's own. Without the name, one stored
// moment read 6:00 PM, 7:30 AM and 12:30 PM to three people of one team, beside a picker that said
// 18:00. A zone this browser does not know is not used: the reader's own, named.
export function momentInZone(v, zone) {
  const t = String(v ?? '').trim();
  const d = new Date(/^\d+$/.test(t) ? Number(t) : t);
  if (!t || t.includes('{{') || Number.isNaN(d.getTime())) return clip(v, 40);
  const shape = { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' };
  const own = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };
  let name = typeof zone === 'string' && zone.trim() ? zone.trim() : own(), said;
  try { said = d.toLocaleString(undefined, { ...shape, timeZone: name }); } catch { name = own(); said = d.toLocaleString(undefined, shape); }
  return `${said}, ${/^(Etc\/)?(UTC|GMT)$/.test(name) ? 'UTC' : `${name} time`}`;
}
// What a `browser` step does, and what an `assert-browser` looks at. A cookie's or a stored
// value's content is never said: it may be a sign-in.
export function browserStepWords(s = {}, opts = null) {
  const zone = opts && typeof opts === 'object' ? opts.timeZone : null;
  const at = (n) => `“${clip(n, 40)}”`, store = s.session === true ? 'session storage' : 'local storage';
  switch (s.do) {
    case 'setCookie': return { verb: 'Set the cookie', detail: at(s.name) };
    case 'deleteCookies': return s.name ? { verb: 'Delete the cookie', detail: at(s.name) } : { verb: 'Delete all cookies', detail: null };
    // Before the test's first page (a step from code): stored there, before that page loads.
    case 'setStorage': return { verb: `Store in the ${store}`, detail: s.early === true ? `${at(s.key)}, for the first page the test opens if none is open yet` : at(s.key) };
    case 'clearStorage': return s.key ? { verb: `Remove from the ${store}`, detail: at(s.key) } : { verb: `Empty the ${store}`, detail: null };
    case 'windowSize': return { verb: 'Make the window', detail: `${s.width} × ${s.height}` };
    // Only the date stands still; the page's timers go on.
    case 'clock': if (s.only === 'date') return s.at ? { verb: 'Set the page’s date', detail: `to ${momentInZone(s.at, zone)} (its timers keep running)` } : { verb: 'Hold the page’s date', detail: 'at this moment (its timers keep running)' };
      return { verb: 'Stop the page’s clock', detail: s.at ? `at ${momentInZone(s.at, zone)}` : null };
    case 'clockForward': return { verb: 'Let the page’s clock run', detail: `${Math.round(Number(s.ms) / 100) / 10} s` };
    case 'location': return { verb: 'Say the browser is at', detail: `${s.latitude}, ${s.longitude}` };
    case 'newTab': return { verb: 'Open a new tab', detail: s.url ? pathOf(s.url) : null };
    case 'reopen': return { verb: 'Close the browser and open it again', detail: s.url ? `at ${pathOf(s.url)}` : null };
    default: return { verb: 'Set something in the browser', detail: null };
  }
}
export function browserCheckSentence(s = {}) {
  const n = `“${clip(s.name, 40)}”`;
  // A JavaScript value of the page; [*] is any entry of a list, so “is not” is about each of them.
  const js = /\[\*\]/.test(String(s.name)) ? `${/^not(?!Empty)/.test(s.op) ? 'each' : 'one'} of “${clip(s.name, 60)}”` : `“${clip(s.name, 60)}”`;
  const what = s.what === 'js' ? `${js} in the page’s JavaScript` : s.what === 'cookie' ? `the cookie ${n}` : s.what === 'tabs' ? 'the number of open tabs' : `${n} in the ${s.what === 'sessionStorage' ? 'session' : 'local'} storage`;
  return `${what} ${s.op === 'exists' ? 'is there' : s.op === 'notExists' ? 'is not there' : compareWords(s.op, s.value)}`;
}

// A text rule compared letter for letter, spaces and line breaks as they are: only the four ways a
// text compares as a text (the runner's elementFacts.js exactRule, EXACT_TEXT_OPS).
export const EXACT_TEXT_OPS = ['equals', 'notEquals', 'contains', 'notContains'];
export function exactTextRule(r) { return !!r && r.kind === 'text' && r.exact === true && EXACT_TEXT_OPS.includes(r.op); }
function exactShown(v) {
  const t = String(v ?? '').replace(/\r\n?/g, '\n').replace(/\n/g, '↵').replace(/\t/g, '⇥');
  return `“${t.length > 120 ? `${t.slice(0, 119)}…` : t}”`;
}
// What a rule compares, as one string: kind, name, comparison, value. A rule's own wording
// (`says`) is kept beside the signature of the rule it was written for.
export function ruleSignature(r = {}) {
  return [r.kind, r.name, r.op, r.value, r.present].map(v => (v == null ? '' : String(v))).join('|');
}
// A rule with words of its own: { ...rule, says, saysFor }.
export function saidRule(rule, says) {
  return { ...rule, says, saysFor: ruleSignature(rule) };
}
// aria-current says which of several is the current one: "is marked as the current page", never "Current is “page”".
function currentWords(value) {
  const v = String(value ?? '').trim().toLowerCase();
  return ['page', 'step', 'location', 'date', 'time'].includes(v) ? `marked as the current ${v}` : v === 'true' ? 'marked as the current one' : '';
}
export function elementRuleWords(r = {}) {
  // A rule that says in words what it is about ("shows 3 of 5 stars": the page keeps the
  // number in a style name or a spoken label, which no person reads).
  // The wording stands only for the rule it was written for (`saysFor`): once the rule is
  // changed (on the test's page, through the API), it reads by its own words again.
  if (typeof r.says === 'string' && r.says.trim() && r.saysFor === ruleSignature(r)) return clip(r.says.trim(), 80);
  const label = (n) => { const m = { id: 'Id', href: 'Link', role: 'Role', title: 'Title', alt: 'Alt text', name: 'Name', type: 'Type', placeholder: 'Placeholder', value: 'Value', src: 'Image address', for: 'Label for', tabindex: 'Tab order' }[n]; if (m) return m; if (/^data-/.test(String(n))) return String(n); const b = String(n || '').replace(/^aria-/, '').replace(/[-_]+/g, ' ').trim(); return b ? b.charAt(0).toUpperCase() + b.slice(1) : String(n || ''); };
  const shown = (n, v) => (/^aria-/.test(String(n)) && (v === 'true' || v === 'false') ? (v === 'true' ? 'yes' : 'no') : String(v ?? ''));
  const states = { enabled: 'can be clicked', disabled: 'cannot be clicked', checked: 'is ticked', unchecked: 'is not ticked', visible: 'is shown', hidden: 'is on the page but not shown', focused: 'has keyboard focus', notFocused: 'does not have keyboard focus', inView: 'can be seen without scrolling', notInView: 'cannot be seen without scrolling', wholeInView: 'fits wholly inside the window', scrolls: 'scrolls up and down', notScrolls: 'does not scroll up and down', present: 'is on the page (shown or hidden)', absent: 'is not on the page at all' };
  if (r.kind === 'class') return r.present === false ? `does not have class “${r.name}”` : `has class “${r.name}”`;
  const current = r.kind === 'attribute' && r.name === 'aria-current' && (r.op === 'equals' || r.op === 'notEquals') ? currentWords(r.value) : '';
  if (current) return `is ${r.op === 'notEquals' ? 'not ' : ''}${current}`;
  if (r.kind === 'attribute') return r.op === 'exists' ? `has the attribute “${r.name}”` : r.op === 'notExists' ? `does not have the attribute “${r.name}”` : r.op === 'notEquals' ? `${label(r.name)} is not “${shown(r.name, r.value)}”` : r.op === 'notContains' ? `${label(r.name)} does not contain “${shown(r.name, r.value)}”` : r.op === 'matches' ? `${label(r.name)} matches the pattern ${shown(r.name, r.value)}` : `${label(r.name)} ${r.op === 'contains' ? 'contains' : 'is'} “${shown(r.name, r.value)}”`;
  // Against another element: "height is less than the height of “Cart panel”", "says the same as “Total”".
  if (r.against === 'element' && r.other && (r.kind === 'size' || r.kind === 'text')) {
    const to = `the ${r.kind === 'text' ? 'text' : SIZE_WORDS[r.name] || 'size'} of ${r.other.target || 'another element'}`;
    if (r.kind === 'text') return r.op === 'equals' ? `says the same as ${r.other.target || 'another element'}` : r.op === 'notEquals' ? `does not say the same as ${r.other.target || 'another element'}` : `${({ contains: 'contains', notContains: 'does not contain', numEquals: 'is the same number as', gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most' })[r.op] || r.op} ${to}`;
    return `${SIZE_WORDS[r.name] || r.name} ${({ equals: 'is the same as', notEquals: 'is not the same as', gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most' })[r.op] || r.op} ${to}`;
  }
  if (r.kind === 'state') return states[r.name] || String(r.name || '');
  if (r.kind === 'count') return `${({ gte: 'at least ', lte: 'at most ', gt: 'more than ', lt: 'fewer than ', notEquals: 'not ' })[r.op] || ''}${Number(r.value)} like this on the page`;
  // Letter for letter (`exact`, runner elementFacts.js): the text with its spaces as they are, a line break as ↵.
  if (exactTextRule(r)) return `${r.op === 'equals' ? 'says' : { notEquals: 'is not', contains: 'contains', notContains: 'does not contain' }[r.op]} ${exactShown(r.value)}, spaces and line breaks exactly`;
  // "is the same as price of sauce labs backpack was": set against a value remembered earlier
  // in the test, said by its name, never as “{{NAME}}”.
  const kept = (r.kind === 'text' || r.kind === 'value') && (r.op === 'equals' || r.op === 'contains') && typeof r.value === 'string' ? r.value.match(/^\s*\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}\s*$/) : null;
  if (kept && !savedValueWords(r.value) && !/^(TODAY|TOMORROW|YESTERDAY|NOW)$/i.test(kept[1])) { const called = kept[1].toLowerCase().replace(/_+/g, ' '); return r.op === 'equals' ? `is the same as ${called} was` : `contains ${called} as it was`; }
  if (r.kind === 'text' && r.op === 'equals') return `says “${clip(r.value, 80)}”`;
  if (r.kind === 'text' && r.op === 'matches' && typeof r.like === 'string' && r.like.trim() !== '') return `reads like “${clip(r.like, 80)}”`;
  if (r.kind === 'text' && r.op === 'empty') return 'shows no text';
  if (r.kind === 'text' && r.op === 'notEmpty') return 'shows some text';
  // "is 1 more than cart badge was": a number set against a value remembered earlier.
  const step = r.op === 'numEquals' && typeof r.value === 'string' ? r.value.match(/^\s*\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}\s*([+-])\s*(\d+(?:\.\d+)?)\s*$/) : null;
  if (step && (r.kind === 'text' || r.kind === 'value')) return `is ${step[3]} ${step[2] === '+' ? 'more' : 'less'} than ${step[1].toLowerCase().replace(/_+/g, ' ')} was`;
  // "is less than the remembered LIMIT": a number set against a kept value.
  const than = (r.kind === 'text' || r.kind === 'value') && /^(?:numEquals|gte?|lte?)$/.test(r.op || '') && typeof r.value === 'string' ? r.value.match(/^\s*\{\{\s*([A-Z][A-Z0-9_]*)\s*\}\}\s*$/) : null;
  if (than) return `${r.kind === 'value' ? 'current value ' : ''}${{ numEquals: 'is the same number as', gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most' }[r.op]} ${than[1]}`;
  if (r.kind === 'text') return compareWords(r.op, r.value);   // "is more than 0", "contains “Paid”": the subject is the element itself
  if (r.kind === 'value') return `${r.of === 'option' ? 'chosen option' : 'current value'} ${compareWords(r.op, r.value)}`;
  if (r.kind === 'style') return `${STYLE_WORDS[r.name] || String(r.name || '').replace(/-/g, ' ')} is ${r.op === 'notEquals' ? 'not ' : ''}“${colourWords(r.value)}”`;
  if (r.kind === 'property') return r.op === 'exists' ? `has “${r.name}”` : r.op === 'notExists' ? `has no “${r.name}”` : `“${r.name}” ${compareWords(r.op, r.value)}`;
  // "height is less than the window’s height" (runner elementFacts.js `against`), "height is card height as it was" (a kept value).
  if (r.kind === 'size') {
    const than = { equals: 'is', notEquals: 'is not', gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most' }[r.op || 'equals'] || String(r.op);
    if (r.against === 'window') return `${SIZE_WORDS[r.name] || r.name} ${than} ${r.percent == null || Number(r.percent) === 100 ? '' : `${Number(r.percent)}% of `}the window’s ${r.name === 'width' || r.name === 'x' ? 'width' : 'height'}`;
    const was = typeof r.value === 'string' ? r.value.match(/^\s*\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}\s*$/) : null;
    return `${SIZE_WORDS[r.name] || r.name} ${was ? `${than.replace(/^is( not)?$/, 'is$1 the same as')} the remembered ${was[1]}` : compareWords(r.op, r.value)}`;
  }
  return 'unknown rule';
}

// An `api-call` step in a few words: "POST api.shop.test/orders". The same words as
// apiCallSpec.js apiWords in the replay engines.
export function apiSentence(spec = {}) {
  const s = spec || {};
  const url = String(s.url == null ? '' : s.url);
  let short = clip(url, 60);
  try { const u = new URL(url); short = clip(u.host + (u.pathname === '/' ? '' : u.pathname), 60); } catch { /* an address on the page's own site: as written */ }
  return `${String(s.method || 'GET').toUpperCase()} ${short}`;
}

// One rule of a `download` step in words: "its name is “orders.csv”", "it is not empty".
// The same words as downloadCheck.js downloadRuleWords in the replay engines.
export function downloadRuleWords(r = {}) {
  const bytes = (n) => { const b = Number(n); if (!Number.isFinite(b) || b < 0) return 'unknown size'; if (b < 1024) return `${b} ${b === 1 ? 'byte' : 'bytes'}`; if (b < 1024 * 1024) return `${Math.round(b / 102.4) / 10} KB`; return `${Math.round(b / (1024 * 102.4)) / 10} MB`; };
  if (r.kind === 'name') return `its name ${compareWords(r.op, r.value)}`;
  if (r.kind === 'size') return r.op === 'atLeast' ? `it is at least ${bytes(r.bytes)}` : 'it is not empty';
  if (r.kind === 'text') return `its text ${compareWords(r.op, r.value)}`;
  return 'unknown rule';
}
// The step in one line: "a file is downloaded: it is not empty and 1 more", or with `all`
// every rule. The recorder's own notes and list say every rule (`checkSaid`): "and 2 more"
// hid what the step checks from the person who had just added it (usability review, 2026-12-06).
export function downloadSentence(spec, { all = false } = {}) {
  const rules = Array.isArray(spec && spec.rules) ? spec.rules : [];
  if (!rules.length) return 'a file is downloaded';
  const words = rules.map(downloadRuleWords);
  if (!all) return `a file is downloaded: ${words[0]}${rules.length > 1 ? ` and ${rules.length - 1} more` : ''}`;
  const joined = words.length === 1 ? words[0] : words.length === 2 ? `${words[0]} and ${words[1]}` : `${words.slice(0, -1).join(', ')}, and ${words[words.length - 1]}`;
  return `a file is downloaded: ${joined}`;
}

// One "Page is healthy…" rule in words: "no errors on the page", "loaded within 3 s". The
// same words as pageHealth.js healthRuleWords in the replay engines.
export function healthRuleWords(r = {}) {
  const secs = (ms) => `${Math.round(Number(ms) / 100) / 10} s`;
  if (r.kind === 'errors') { const n = (r.known || []).length; return n ? `no errors on the page (${n} ${n === 1 ? 'known one' : 'known ones'} set aside)` : 'no errors on the page'; }
  if (r.kind === 'images') return 'every image loaded';
  if (r.kind === 'links') return 'no broken links';
  if (r.kind === 'loadTime') return `loaded within ${secs(r.maxMs)}`;
  if (r.kind === 'shownTime') return `main content shown within ${secs(r.maxMs)}`;
  return 'unknown rule';
}
// The check in one line: "the page is healthy: no errors on the page and 2 more", or with
// `all` every rule. The recorder's own notes and list say every rule (`checkSaid`): "and 3
// more" hid what the step checks from the person who had just added it (usability review, 2026-12-06).
export function healthSentence(spec, { all = false } = {}) {
  const rules = Array.isArray(spec && spec.rules) ? spec.rules : [];
  if (!rules.length) return 'the page is healthy';
  const words = rules.map(healthRuleWords);
  // Up to three rules are all said: "no errors on the page and 1 more" did not say what the other one is.
  if (!all && rules.length > 3) return `the page is healthy: ${words[0]}, ${words[1]} and ${rules.length - 2} more rules`;
  const joined = words.length === 1 ? words[0] : words.length === 2 ? `${words[0]} and ${words[1]}` : `${words.slice(0, -1).join(', ')}, and ${words[words.length - 1]}`;
  return `the page is healthy: ${joined}`;
}

// One "List or table…" rule in words: "sorted low to high", "every item contains “shirt”",
// "no two are the same". The same words as listCheck.js listRuleWords in the replay
// engines. `partLabel`: what is read in each item (a column's name), for a row rule.
const ORDER_WORDS = { text: ['A to Z', 'Z to A'], number: ['low to high', 'high to low'], date: ['oldest first', 'newest first'] };
// `each`: the values of a selection clicked one by one ([{ label }]), which a rule names
// by their labels ("Total is the sum of the others").
const nth = (n) => { const v = Math.abs(Math.trunc(Number(n) || 0)), t = v % 100; return `${v}${t >= 11 && t <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[v % 10] || 'th'}`; };
const eachName = (each, place) => { const i = Math.max(0, Math.floor(Number(place) || 1) - 1); const v = Array.isArray(each) ? each[i] : null; return v && v.label ? v.label : `the ${nth(i + 1)}`; };
const PAIR_WORDS = { equals: 'is the same as', notEquals: 'is not the same as', gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most', contains: 'contains' };
const plainNumber = (n) => String(Math.round(Number(n) * 1e6) / 1e6);
export function listRuleWords(r = {}, partLabel = null, each = null) {
  if (r.kind === 'sequence') { const step = Number(r.step) || 1; return `in sequence, each ${plainNumber(Math.abs(step))} ${step < 0 ? 'less' : 'more'} than the one before`; }
  if (r.kind === 'exact') { const v = Array.isArray(r.values) ? r.values : []; return `exactly ${v.slice(0, 6).map(x => `“${clip(x, 24)}”`).join(', ')}${v.length > 6 ? ', …' : ''}, in this order`; }
  if (r.kind === 'same') return 'all the same';
  if (r.kind === 'sum') return `adding up to ${r.op === 'gte' ? 'at least ' : r.op === 'lte' ? 'at most ' : ''}${clip(r.value, 40)}`;
  if (r.kind === 'total') {
    const count = Array.isArray(each) ? each.length : 0;
    const which = count ? eachName(each, r.which === 'first' ? 1 : r.which === 'last' || r.which == null ? count : r.which) : r.which === 'first' ? 'the first one' : r.which === 'last' || r.which == null ? 'the last one' : `the ${nth(r.which)}`;
    return `${which} is the sum of the others`;
  }
  if (r.kind === 'pair') return `${eachName(each, r.a)} ${PAIR_WORDS[r.op] || 'is'} ${eachName(each, r.b)}`;
  if (r.kind === 'sorted') return `sorted ${(ORDER_WORDS[r.by] || ORDER_WORDS.text)[r.direction === 'desc' ? 1 : 0]}`;
  if (r.kind === 'every') return r.op === 'matches' && typeof r.like === 'string' && r.like.trim() !== '' ? `every item reads like “${clip(r.like, 40)}”` : `every item ${compareWords(r.op, r.value)}`;
  if (r.kind === 'none') return `no item ${compareWords(r.op, r.value)}`;
  if (r.kind === 'some') return `at least one item ${compareWords(r.op, r.value)}`;
  if (r.kind === 'unique') return 'no two are the same';
  if (r.kind === 'count') { const n = Number(r.value); return `${r.op === 'gte' ? 'at least ' : r.op === 'lte' ? 'at most ' : ''}${n} ${n === 1 ? 'item' : 'items'}`; }
  if (r.kind === 'row') { const w = r.where || {}; return `in the row where ${w.label || 'it'} ${compareWords(w.op || 'equals', w.value)}, ${partLabel || 'it'} ${compareWords(r.op, r.value)}`; }
  return 'unknown rule';
}
// The check in one line: "column “Total”: sorted low to high and 1 more", or with `all`
// every rule; "on every page" when it walks the list's next pages.
export function listSentence(spec, { all = false } = {}) {
  const rules = Array.isArray(spec && spec.rules) ? spec.rules : [];
  const target = (spec && spec.target) || 'list';
  const label = spec && spec.part && spec.part.label ? spec.part.label : null;
  // `morePages`: the recorder saw that the list goes on over more pages and the check reads
  // this one only: "all prices: 20 items on this page".
  const pages = spec && spec.pages && Array.isArray(spec.pages.next) && spec.pages.next.length ? ', on every page' : spec && spec.morePages === true ? ' on this page' : '';
  // Selected in the recorder, with nothing said about it yet: the validations are added on the test's page.
  if (!rules.length) return `${target}: selected, nothing to check yet`;
  const words = rules.map(r => listRuleWords(r, label, spec && spec.each));
  // Up to three rules are all said: "and 2 more" hid what a check checks.
  if (!all && rules.length > 3) return `${target}: ${words[0]}, ${words[1]} and ${rules.length - 2} more rules${pages}`;
  const joined = words.length === 1 ? words[0] : words.length === 2 ? `${words[0]} and ${words[1]}` : `${words.slice(0, -1).join(', ')}, and ${words[words.length - 1]}`;
  return `${target}: ${joined}${pages}`;
}

// "Total is Subtotal + Tax", "Results is how many cards there are" (`assert-compare`): the
// same words as compareCheck.js compareWords in the replay engines.
const COMPARE_OP_WORDS = {
  number: { equals: 'is', notEquals: 'is not', gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most' },
  date: { equals: 'is the same day as', before: 'is before', after: 'is after' },
  text: { equals: 'says the same as', notEquals: 'does not say the same as', contains: 'contains' },
};
export function compareValueWords(v) {
  if (!v) return 'a value';
  if (v.kind === 'list') return v.agg === 'count' ? `how many ${v.label || 'items'} there are` : `the sum of ${v.label || 'the list'}`;
  if (v.kind === 'value') return v.label || (v.value != null && v.value !== '' ? String(v.value) : 'a value');
  return v.label || 'a value';
}
export function compareSentence(spec = {}) {
  const as = spec.as === 'date' || spec.as === 'text' ? spec.as : 'number';
  const one = as === 'text' && Array.isArray(spec.right) && spec.right.length === 1 ? spec.right[0] : null;
  // A text written in the comparison itself, not a value under a name: "SHOWN is “yes”".
  if (one && one.kind === 'value' && one.label && one.label === one.value) return `${compareValueWords(spec.left)} ${{ equals: 'is', notEquals: 'is not', contains: 'contains' }[spec.op] || 'is'} “${one.label}”`;
  const right = (Array.isArray(spec.right) ? spec.right : []).map((t, i) => `${i === 0 ? (t && t.sign === '-' ? '− ' : '') : (t && t.sign === '-' ? '− ' : '+ ')}${compareValueWords(t)}`).join(' ');
  return `${compareValueWords(spec.left)} ${(COMPARE_OP_WORDS[as] || COMPARE_OP_WORDS.number)[spec.op] || 'is'} ${right || 'another value'}`;
}

// A pattern made by POINTING: an example of the text, and the parts of it a person marked
// as changing ("Order #12345 placed" with 12345 marked gives ^Order\s+#\d+\s+placed$).
//   marks  [{ start, end, kind: 'number' | 'letters' | 'any' }]  positions in the example
//   whole  the pattern is the whole value (a list item); false: found anywhere (a text on a page)
// A number keeps the shape of its example: digits only stay digits only; an amount with
// decimals keeps how many it has ("29.99" → any amount with two decimals, thousands marks
// allowed; "12,50" the same with a comma), so "$…" made from a price does not accept "$7".
const numberShape = (t) => {
  if (/^\d+$/.test(t)) return '\\d+';
  let m = t.match(/^\d[\d,]*\.(\d{1,2})$/);
  if (m) return `[\\d,]+\\.\\d{${m[1].length}}`;
  m = t.match(/^\d[\d.]*,(\d{2})$/);
  if (m && !t.includes('.')) return '[\\d.]+,\\d{2}';
  return '[\\d.,]+';
};
const MARK_PATTERNS = { number: numberShape, letters: () => '[^\\W\\d_]+', any: () => '.+?' };
export function markKindOf(text) {
  const t = String(text ?? '');
  return /^[\d.,]*\d[\d.,]*$/.test(t) ? 'number' : /^[^\W\d_]+$/.test(t) ? 'letters' : 'any';
}
export function patternFromMarks(example, marks, { whole = true } = {}) {
  const text = String(example ?? '');
  const esc = (part) => part.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/\s+/g, '\\s+');
  const list = (Array.isArray(marks) ? marks : []).filter(m => m && Number.isInteger(m.start) && Number.isInteger(m.end) && m.start >= 0 && m.end > m.start && m.end <= text.length).sort((a, b) => a.start - b.start);
  let out = '', at = 0, lastKind = null;
  for (const m of list) {
    if (m.start < at) continue;
    // Two marks of one kind that touch are one changing part: ".+?.+?" says nothing more
    // than ".+?" and is slow to look for.
    if (m.start === at && lastKind === (MARK_PATTERNS[m.kind] ? m.kind : 'any') && at > 0) { at = m.end; continue; }
    out += esc(text.slice(at, m.start)) + (MARK_PATTERNS[m.kind] || MARK_PATTERNS.any)(text.slice(m.start, m.end));
    at = m.end;
    lastKind = MARK_PATTERNS[m.kind] ? m.kind : 'any';
  }
  out += esc(text.slice(at));
  return whole ? `^${out}$` : out;
}
// The example with its changing parts shown as "…": how a marked pattern reads to a person.
export function exampleWithMarks(example, marks) {
  const text = String(example ?? '');
  const list = (Array.isArray(marks) ? marks : []).filter(m => m && m.end > m.start).sort((a, b) => a.start - b.start);
  let out = '', at = 0;
  for (const m of list) { if (m.start < at) continue; out += `${text.slice(at, m.start)}…`; at = m.end; }
  return out + text.slice(at);
}

// A check of a tag in the page's code (`assert-page`, what: 'tag'): "a script tag has an address that
// contains “gtm.js”", "no iframe tag is on the page". The engines' failure says the same
// (valueCompare.js tagWords; a test compares the two).
export function tagSentence(spec = {}) {
  const s = spec || {}, tag = String(s.tag || '').toLowerCase(), which = String(s.which == null ? '' : s.which).replace(/\s+/g, ' ').trim();
  const NOT = { absent: 'present', notExists: 'exists', notEquals: 'equals', notContains: 'contains', notMatches: 'matches' };
  const never = Object.prototype.hasOwnProperty.call(NOT, s.op), op = never ? NOT[s.op] : s.op;
  const single = /^(?:html|head|body|title|base)$/.test(tag) || (tag === 'meta' && !!which) || which.toLowerCase() === 'canonical';
  const noun = `${tag} tag${which ? ` “${clip(which, 60)}”` : ''}`;
  const subject = single ? `the ${noun}` : never ? `no ${noun}` : `${/^(?:[aeio]|h\d)/.test(tag) ? 'an' : 'a'} ${noun}`;
  const not = never && single;
  if (op === 'present') return `${subject} ${not ? 'is not' : 'is'} on the page`;
  const read = String(s.read || '');
  const what = read === ':text' ? (/^(?:script|style)$/.test(tag) ? 'code' : 'text') : read === ':data' ? 'structured data' : /^(?:src|href)$/i.test(read) ? 'an address' : read.toLowerCase() === 'content' ? 'content' : `an attribute “${clip(read, 60)}”`;
  return `${subject} ${not ? 'does not have' : 'has'} ${what}${op === 'exists' ? '' : ` that ${compareWords(op, s.value)}`}`;
}
// "page address contains “/orders”", "page title is “Cart”" (`assert-page`). With `the`: as it
// stands after "Check that": "the page title is …", but "a script tag has …".
export function pageSentence(spec = {}, { the = false } = {}) {
  if (spec && spec.what === 'tag') return tagSentence(spec);
  if (the && !(spec && spec.what === 'text')) return `the ${pageSentence(spec)}`;
  if (spec && spec.what === 'text' && typeof spec.like === 'string' && spec.like.trim() !== '') return `a text on the page reads like “${clip(spec.like, 80)}”`;
  if (spec && spec.what === 'text' && (spec.op === 'present' || spec.op === 'absent')) return `“${clip(spec.value, 80)}” ${spec.op === 'present' ? 'is on the page (shown or hidden)' : 'is not on the page at all'}`;
  if (spec && spec.what === 'text') return `a text on the page ${compareWords(spec.op, spec.value)}`;
  return `${spec && spec.what === 'title' ? 'page title' : spec && spec.part ? `${spec.part} of the page address` : 'page address'} ${compareWords(spec && spec.op, spec && spec.value)}`;
}

// "ORDER_NUMBER from heading “Order confirmed”" (`remember`): the name later steps use,
// and where its value is read.
// A step made in the recorder also carries the name as the person typed it (`label`, "cart
// count"; `name` is the form the engines need, CART_COUNT) and what the value read when it
// was recorded (`sample`): "cart count: “1”".
// What is not a text, a field, an attribute or a side of it, after "PRICE: " (runner elementValues.js).
const SAVED_MANY = { count: 'how many there are like', texts: 'the texts of', lowest: 'the lowest number of', highest: 'the highest number of', total: 'the sum of' };
const SAVED_STATES = { shown: 'is shown', ticked: 'is ticked', enabled: 'can be clicked', inView: 'can be seen without scrolling' };
const SAVED_PROPERTIES = { scrollHeight: 'the height of all the content of', scrollTop: 'how far down it is scrolled:' };
export const NUMBER_PART = '(?:(?<!\\w)-)?\\d+(?:[.,]\\d+)*';   // the first number of a text, as it is written: "$1,049.50" → 1,049.50
function savedWords(s, on) {
  if (s.pattern === NUMBER_PART && (!s.from || s.from === 'text' || s.from === 'value')) return `the first number in ${on}`;
  if (s.from === 'like') return `${SAVED_MANY[s.of] || 'the ones like'} ${s.of === 'count' ? on : s.which === 'locator' ? `all ${on}` : `${on} and the others like it`}${s.order === 'any' ? ', whatever the order' : ''}`;
  if (s.from === 'state') return `whether ${on} ${SAVED_STATES[s.state] || 'is so'}`;
  if (s.from === 'gap') return `the gap ${s.side === 'across' ? 'across' : 'down'} between ${on} and ${(s.other && s.other.target) || 'another element'}`;
  if (s.from === 'time') return `the seconds until ${on} is shown`;
  if (s.from === 'count') return `how many there are of ${on}`;
  if (s.from === 'property') return `${SAVED_PROPERTIES[s.property] || `“${clip(s.property, 40)}” of`} ${on}`;
  if (s.from === 'style') return `the ${STYLE_WORDS[s.style] || String(s.style || 'style').replace(/-/g, ' ')} of ${on}`;
  return null;
}
export function rememberSentence(spec = {}) {
  const s = spec || {};
  const what = s.from === 'value' || s.from === 'raw' ? 'what it holds' : s.from === 'attribute' ? `the ${s.attribute || 'detail'}` : s.from === 'size' ? `the ${SIZE_WORDS[s.size] || 'size'}` : 'the text';
  const label = typeof s.label === 'string' && s.label.trim() ? clip(s.label, 40) : '';
  const on = s.target || 'something on the page', called = label || s.name || 'a value', kept = savedWords(s, on);
  if (kept) return `${called}: ${kept}`;
  if (label && typeof s.sample === 'string' && s.sample.trim() !== '') return `${label}: “${clip(s.sample, 40)}”`;
  // A value of the page's own scripts: "WINDOW_HEIGHT from “window.innerHeight”".
  if (s.from === 'js') return `${label || s.name || 'a value'} from “${clip(s.js, 60)}”`;
  return `${label || s.name || 'a value'} from ${what} of ${s.target || 'something on the page'}`;
}
// How a remembered value is called where a person reads it: the name as it was typed when
// the step has it, else the engine's name in small letters ("CART_COUNT" → "cart count").
export function rememberedLabel(spec = {}) {
  const s = spec || {};
  if (typeof s.label === 'string' && s.label.trim()) return clip(s.label, 40);
  return String(s.name || '').toLowerCase().replace(/_+/g, ' ').trim() || 'a value';
}

// The check in one line: "button “Add to cart” has class “is-active” and 1 more", or with
// `all` every rule: "button “Add to cart” has class “is-active” and Expanded is “yes”".
// A count is about the page, so it follows a colon: "card “Mug”: 3 like this on the page".
// A thing named by the very words the rule expects is said once: "button “Remove” in “Sauce
// Labs Backpack” says “Remove”", "heading “Thank you for your order!” says “Thank you for
// your order!”" said them twice (second review, 2026-12-07). The name then keeps what the
// thing is and where: "the button in “Sauce Labs Backpack” says “Remove”", "the heading
// says “Thank you for your order!”".
export function nameSaidOnce(target, rules = []) {
  const t = String(target || '');
  const says = (Array.isArray(rules) ? rules : []).find(r => r && r.kind === 'text' && r.op === 'equals' && typeof r.value === 'string' && r.value.trim() !== '');
  if (!says) return t;
  const m = t.match(/^(?:(?:the|a|an)\s+)?([^“”]*?)\s*“([^”]*)”(\s+in\s+“[^”]*”)?$/);
  if (!m) return t;
  const named = m[2].trim(), value = says.value.replace(/\s+/g, ' ').trim();
  const same = named === value || (named.endsWith('…') && named.length > 4 && value.startsWith(named.slice(0, -1)));
  if (!same) return t;
  return `the ${m[1].trim() || 'text'}${m[3] || ''}`;
}
export function elementHasSentence(spec, { all = false } = {}) {
  const rules = Array.isArray(spec && spec.rules) ? spec.rules : [];
  // Recorded before 1.0.58, a text could be named by a mark drawn beside it ("“✓”"): that is no name.
  const named = String((spec && spec.target) || 'something on the page').replace(/^“[^\p{L}\p{N}”]+”$/u, 'the text');
  const target = nameSaidOnce(named, rules);
  if (!rules.length) return target;
  // Its own words are all the check is about, and it sits in nothing that names it: "the
  // page shows the heading “Thank you for your order!”".
  if (target !== named && rules.length === 1 && /^the [^“”]+$/.test(target)) return `the page shows ${target} “${clip(String(rules[0].value).replace(/\s+/g, ' ').trim(), 60)}”`;
  // "the height of the panel is less than …": one size alone is said the way a person says it.
  const measure = rules.length === 1 && rules[0].kind === 'size' && rules[0].says == null ? SIZE_WORDS[rules[0].name] : null;
  if (measure) return `the ${measure} of ${target}${elementRuleWords(rules[0]).slice(measure.length)}`;
  const join = (r, i) => `${i > 0 ? '' : r.kind === 'count' ? ': ' : ' '}${elementRuleWords(r)}`;
  if (!all && rules.length > 3) return `${target}${join(rules[0], 0)}, ${elementRuleWords(rules[1])} and ${rules.length - 2} more rules`;
  const words = rules.map((r, i) => (i === 0 ? join(r, 0) : elementRuleWords(r)));
  if (words.length === 1) return `${target}${words[0]}`;
  if (words.length === 2) return `${target}${words[0]} and ${words[1]}`;
  return `${target}${words.slice(0, -1).join(', ')}, and ${words[words.length - 1]}`;
}

// "of the page (WCAG 2.1 AA)", "of dialog “Checkout” (WCAG 2.2 AA)", with best practices asked for
// and parts left out: "of the page (WCAG 2.1 AA and best practices), 2 parts left out"; a scan that
// looks inside frames too: "of the page and its frames (WCAG 2.1 AA)". The labels follow the runner's
// a11yCheck.js STANDARDS.
const STANDARD_LABELS = { wcag2a: 'WCAG 2.0 A', wcag2aa: 'WCAG 2.0 AA', wcag21aa: 'WCAG 2.1 AA', wcag22aa: 'WCAG 2.2 AA' };
// `all: false` is the plain name of a step: what is scanned and nothing else ("of the page",
// "of dialog “Checkout”, 2 parts left out"). The standard and the frames are settings, said
// where a step's details are read (the default, as the dashboard's test page has it), not in
// the list a person reads while recording. Usability review, 2026-12-06.
export function accessibilitySentence(spec = {}, { all = true } = {}) {
  const left = Array.isArray(spec && spec.ignore) ? spec.ignore.filter(x => typeof x === 'string' && x.trim()).length : 0;
  const out = left ? `, ${left} ${left === 1 ? 'part' : 'parts'} left out` : '';
  if (!all) return `of ${(spec && spec.target) || 'the page'}${out}`;
  const rules = `${STANDARD_LABELS[spec && spec.standard] || STANDARD_LABELS.wcag21aa}${spec && spec.bestPractice === true ? ' and best practices' : ''}`;
  return `of ${(spec && spec.target) || 'the page'}${spec && spec.frames === true ? ' and its frames' : ''} (${rules})${out}`;
}

function elementHasDetail(spec) {
  return elementHasSentence(spec);
}

// One part of a spacing check as a person would name it: the words on it, else the name the
// recorder gave it, else a name read from how it is found.
function spacingPart(text, label, selector) {
  const words = clip(text, 40);
  if (words) return `“${words}”`;
  const named = String(label ?? '').replace(/\s+/g, ' ').trim();
  if (named) return named.length > 48 ? `${named.slice(0, 47)}…` : named;
  const found = typeof selector === 'string' && selector.trim() ? targetName([selector]) : '';
  return found ? `“${found.replace(/^#/, '')}”` : null;
}
// A spacing check in one sentence (`data`: the step's visual_check_data): "Check the space
// between “Remove” and “Add to cart”"; a padding check (the space inside a box around
// something): "Check the space around “Thank you” inside “order box”". The test page, the
// run page and the recorder's popup say it with these words.
export function spacingSentence(data) {
  const d = data || {};
  const a = spacingPart(d.element1Text, d.element1Label, d.element1Selector), b = spacingPart(d.element2Text, d.element2Label, d.element2Selector);
  if (d.mode === 'padding') {
    // The box is named by what it is: the name the recorder gave it ("the item that holds
    // it", "the section “Delivery”"), its own words when they are few, else "the box around
    // it". Never everything it holds ("everything from “…” to “Remove”") and never the
    // start of a long text cut off: nobody could picture what was measured.
    const said = String(d.element2Label ?? '').replace(/\s+/g, ' ').trim();
    const words = String(d.element2Text ?? '').replace(/\s+/g, ' ').trim();
    const inner = String(d.element1Text ?? '').replace(/\s+/g, ' ').trim();
    const plainName = said && said.length <= 60 && !/^everything from /i.test(said) && !/…/.test(said) && !/^“/.test(said);
    const box = plainName ? said : words && words.length <= 40 && !(inner && words.startsWith(inner)) ? `“${words}”` : !said && !words ? (b || null) : 'the box around it';
    return a ? `Check the space around ${a} inside ${box || 'its box'}` : `Check the space inside ${box || 'a box'}`;
  }
  return a && b ? `Check the space between ${a} and ${b}` : 'Check the space between two parts of the page';
}
// A design check in one sentence: "Check that the button “Add to cart” matches its Figma
// design". The part of the page as the recorder named it (`elementLabel`, what a person
// sees); a check made elsewhere by its own label or the name of its Figma frame.
export function designSentence(data) {
  const d = data || {};
  // One design compared with several parts of the page reads by the design: "Check that 2
  // parts of the page match the Figma design “Primary button”". A part that is switched off
  // on the test's page is not counted.
  const parts = Array.isArray(d.parts) ? d.parts.filter(p => p && typeof p === 'object' && (p.elementSelector || (Array.isArray(p.elementSelectors) && p.elementSelectors.length))) : [];
  if (parts.length > 1) {
    const on = parts.filter(p => p.off !== true).length;
    const design = clip(String(d.figmaNodeName ?? '').replace(/\s+/g, ' ').trim(), 40);
    const count = on === 1 ? '1 part of the page matches' : `${on || 'no'} parts of the page match`;
    return design ? `Check that ${count} the Figma design “${design}”` : `Check that ${count} ${on === 1 ? 'its' : 'their'} Figma design`;
  }
  const one = parts[0] || d;
  const seen = String(one.elementLabel ?? d.elementLabel ?? '').replace(/\s+/g, ' ').trim();
  // A name the recorder made of what is seen reads as it is ("the button “Checkout”").
  if (seen && /[“”]/.test(seen) && !/[#.\[>]/.test(seen.replace(/“[^”]*”/g, ''))) return `Check that ${clip(seen, 60)} matches its Figma design`;
  const label = clip(d.label || seen || d.figmaNodeName || '', 40);
  return label ? `Check that “${label}” matches its Figma design` : 'Check that a part of the page matches its Figma design';
}

// "1st", "2nd", "3rd", "4th", "11th", "22nd": tells apart steps that read the same.
export function ordinal(n) {
  const v = Math.abs(Math.trunc(Number(n) || 0)), t = v % 100;
  const suffix = t >= 11 && t <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[v % 10] || 'th';
  return `${v}${suffix}`;
}

// ── A step in a person's own words (the recorder's list of latest steps and its notes) ──
// `describeStep` keeps short verbs for a list ("Check text", "Check address"); a person who
// has just added a check reads what it SAYS: "the page does not say “Sold out”", "the page
// address contains /cart.html", "the button “Checkout” is shown". Never a tag or a name from
// the site's code. Usability review, 2026-12-06.
const SECRET_WORDS = [[/PASS(WORD|CODE)?|PWD/, 'password'], [/CVV|CVC|SECURITY/, 'security code'], [/CARD|CC_?NUM/, 'card number'], [/OTP|ONE_?TIME|CODE/, 'code'], [/TOKEN|SECRET|KEY/, 'secret']];
// "{{PASSWORD}}" → "the saved password"; null for anything that is not one saved name alone.
export function savedValueWords(value) {
  const m = String(value == null ? '' : value).match(/^\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}$/);
  if (!m) return null;
  const name = m[1].toUpperCase();
  for (const [re, word] of SECRET_WORDS) if (re.test(name)) return `the saved ${word}`;
  return null;
}
// What a check says, after "Check that" or "Check N added:". '' for a step that is no check.
export function checkSaid(a = {}) {
  const type = a.action_type || a.actionType || '';
  const locators = (Array.isArray(a.locatorValues) ? a.locatorValues : [1, 2, 3, 4, 5, 6, 7].map(i => a[`locator_value_${i}`])).filter(Boolean);
  const vcd = a.visual_check_data || a.visualCheckData || null;
  const named = () => { const n = targetName(locators) || codeWords(a); return n ? (n.startsWith('#') ? 'something on the page' : `“${n}”`) : 'something on the page'; };
  const parse = () => { try { return JSON.parse(a.value || '{}') || {}; } catch { return {}; } };
  const text = (v) => `“${clip(v, 48)}”`;
  // The words on the thing itself, when the step kept them (a "shown" check's value).
  const shownWords = () => { const v = clip(a.value, 40); return v && !/^[{[]/.test(v) ? `“${v}”` : ''; };
  switch (type) {
    case 'assert-text-visible': return `the page says ${text(a.value)}`;
    case 'assert-text-not-visible': return `the page does not say ${text(a.value)}`;
    case 'assert-url-contains': return `the page address contains ${clip(a.value, 48)}`;
    case 'assert-page': return pageSentence(parse());
    case 'assert-element-visible': return `${shownWords() || named()} is shown`;
    case 'assert-element-not-visible': return `${shownWords() || named()} is not shown`;
    case 'assert-element-has': return elementHasSentence(parse());
    case 'assert-list': return listSentence(parse());
    case 'assert-compare': return compareSentence(parse());
    case 'assert-page-health': return healthSentence(parse(), { all: true });
    case 'assert-looks-same': return looksSentence(parse(), locators.length ? (targetName(locators) || 'this part') : '');
    case 'assert-accessible': { const s = parse(); return `${s.target || 'the page'} has no accessibility problems`; }
    case 'assert-network-request': { const s = parse(); const rules = callRulesWords(s.checks); return `${callWords(s, a.url || '')}${timesWords(s)}${rules.length ? ` and ${rules.length <= 2 ? rules.join(' and ') : `${rules[0]}, ${rules[1]} and ${rules.length - 2} more rules`}` : ''}`; }
    case 'assert-network-not-called': return `it never happens that ${callWords(parse(), a.url || '')}`;
    case 'download': return downloadSentence(parse(), { all: true });
    // The same words as the step's name on the test page (designSentence, spacingSentence).
    case 'visual-check': return designSentence(vcd).replace(/^Check that /, '');
    case 'spacing-check': return `${spacingSentence(vcd).replace(/^Check /, '')} stays as it is now`;
    default: return '';
  }
}
// One step as { verb, detail, check } for a list a person reads while recording: the words
// of `describeStep`, with a check said as a sentence and a saved secret said as that.
export function plainStepWords(a = {}, opts = null) {
  const type = a.action_type || a.actionType || '';
  const d = describeStep(a, opts);
  if (type === 'fill') {
    const saved = savedValueWords(a.value);
    if (saved) { const locators = (Array.isArray(a.locatorValues) ? a.locatorValues : [1, 2, 3, 4, 5, 6, 7].map(i => a[`locator_value_${i}`])).filter(Boolean); const into = targetName(locators); return { verb: 'Type', detail: `${saved}${into && !into.startsWith('#') ? ` into “${into}”` : ''}`, check: false }; }
    return d;
  }
  if (type === 'remember') return { verb: 'Remember', detail: d.detail, check: false };
  if (type === 'assert-accessible') return { verb: 'Check that', detail: checkSaid(a), check: true };
  // The same sentence as the test's page: "Check that the page shows the heading …" (the
  // list said "Check the page shows the heading": third look, 2026-12-07).
  if (['assert-element-has', 'assert-page-health', 'assert-looks-same', 'assert-compare', 'download'].includes(type) && checkSaid(a)) return { verb: 'Check that', detail: checkSaid(a), check: true };
  if (type === 'assert-page' && checkSaid(a)) { let what = ''; try { what = (JSON.parse(a.value || '{}') || {}).what; } catch { what = ''; } return { verb: 'Check that', detail: `${what === 'text' || what === 'tag' ? '' : 'the '}${checkSaid(a)}`, check: true }; }
  if (['assert-text-visible', 'assert-text-not-visible', 'assert-url-contains', 'assert-element-visible', 'assert-element-not-visible'].includes(type)) return { verb: 'Check that', detail: checkSaid(a), check: true };
  return d;
}
