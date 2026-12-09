// The `value` of an action built from a DOM event. `actionType` decides the shape for
// the control kinds that are not text: `check` carries the state after the user's action,
// `upload` the chosen files (names and types only; the recording has no file bytes).
export function extractValue(event, actionType = null) {
  const el = event.target;
  const tag = el.tagName;
  const type = el.type?.toLowerCase();
  if (actionType === 'press' || actionType === 'hover' || actionType === 'dblclick' || actionType === 'rightclick') return null;
  if (tag === 'SELECT') return el.options[el.selectedIndex]?.text || el.value;
  if (tag === 'INPUT') {
    if (type === 'checkbox' || type === 'radio') return String(el.checked);
    if (type === 'file') return actionType === 'upload' ? uploadValue(el) : (el.files?.[0]?.name || '');
    return el.value;
  }
  if (tag === 'TEXTAREA') return el.value;
  if (isContentEditable(el)) return editableText(el);
  return '';
}

export function uploadValue(input) {
  const files = Array.from(input.files || []).map(f => ({ name: f.name, type: f.type || '', size: f.size }));
  return JSON.stringify({ files });
}

// jsdom has no `isContentEditable`; the attribute says the same for an editing host.
export function isContentEditable(el) {
  if (!el) return false;
  if (typeof el.isContentEditable === 'boolean') return el.isContentEditable;
  const host = el.closest?.('[contenteditable]');
  return !!host && host.getAttribute('contenteditable') !== 'false';
}

// The text of a rich-text editor as the user sees it (line breaks kept); `textContent`
// where there is no layout.
export function editableText(el) {
  return String(el.innerText ?? el.textContent ?? '').trim();
}

// The editing host of a contenteditable node: the outermost editable ancestor, which is
// what `input` events are dispatched on and what a replayed fill has to target.
export function editingHost(el) {
  let host = null;
  for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
    const attr = cur.getAttribute('contenteditable');
    if (attr != null && attr !== 'false') host = cur;
    else if (attr === 'false') break;
  }
  return host;
}

const NOT_TEXT_INPUTS = new Set(['checkbox', 'radio', 'file', 'submit', 'button', 'reset', 'image', 'hidden']);

// Whether a `fill` can be replayed on the element: a text-like input, a textarea, or a
// contenteditable region. Buttons, links, checkboxes and the page itself are not.
export function isFillable(el) {
  if (!el || el.nodeType !== 1) return false;
  if (el.tagName === 'TEXTAREA') return true;
  if (el.tagName === 'INPUT') return !NOT_TEXT_INPUTS.has(String(el.type || 'text').toLowerCase());
  return isContentEditable(el);
}

// Fields where the keyboard edits text (caret keys and Backspace are typing, not steps).
// A range or colour input takes a value but has no caret.
const NO_CARET_INPUTS = new Set(['range', 'color']);
export function isTextEntry(el) {
  if (!isFillable(el)) return false;
  return !(el.tagName === 'INPUT' && NO_CARET_INPUTS.has(String(el.type || '').toLowerCase()));
}

export function detectInputType(element) {
  const tag = element.tagName;
  const type = element.type?.toLowerCase();
  const role = element.getAttribute('role');
  if (tag === 'SELECT' || role === 'listbox' || role === 'combobox') return 'select';
  if (tag === 'BUTTON' || role === 'button' || type === 'submit') return 'button';
  if (tag === 'A') return 'link';
  if (tag === 'INPUT') {
    // A time, date and time, month or week field is stored as what it is, as a date field always was:
    // the test page then says what the field takes (09:30, 2026-12, 2026-W49) and offers no made-up day
    // written a way the field cannot take.
    if (['email', 'password', 'number', 'tel', 'date', 'time', 'datetime-local', 'month', 'week', 'url'].includes(type)) return type;
    if (type === 'checkbox') return 'checkbox';
    if (type === 'radio') return 'radio';
    if (type === 'file') return 'file';
    return 'text';
  }
  if (tag === 'TEXTAREA') return 'text';
  return null;
}

// A field whose content is a secret: a password, a payment card number or its security
// code, a one-time code, a PIN, a national id number, an API key or token. Returns the
// variable name its value is recorded under (the step stores {{NAME}}; the value travels
// separately and is kept encrypted by the platform), or null for an ordinary field. The
// backend may rename it when the name is taken.
//
// Two layers. What the page declares (type=password, autocomplete) is certain. What the
// field is called (name, id, aria-label, placeholder, its <label>) is a guess, so it is
// kept conservative: whole words only, text-like inputs only, and never a field whose name
// says it holds something about the secret rather than the secret ("Token name",
// "Password hint", "PIN length").
const SECRET_INPUT_TYPES = new Set(['', 'text', 'password', 'tel', 'number']);
const ABOUT_THE_SECRET = new Set(['name', 'label', 'title', 'description', 'hint', 'type', 'length', 'count', 'expiry', 'expires', 'expiration', 'question', 'search', 'filter', 'policy', 'strength', 'holder', 'postal', 'zip']);
const MAX_LABEL_WORDS = 6;

// Words of a field name or label: camelCase and separators split, lower case.
export function nameWords(text) {
  return String(text || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

// The secret kind a list of words names, or null. Pure.
export function secretKindFromWords(words) {
  if (!words || !words.length || words.length > MAX_LABEL_WORDS) return null;
  if (words.some(w => ABOUT_THE_SECRET.has(w))) return null;
  const has = (w) => words.includes(w);
  const pair = (a, b) => words.some((w, i) => w === a && words[i + 1] === b);
  if (has('cvv') || has('cvc') || has('cvv2') || has('cvc2')) return 'CARD_SECURITY_CODE';
  if (has('cardnumber') || has('ccnumber') || has('ccnum') || pair('card', 'number') || pair('card', 'no') || pair('cc', 'number')) return 'CARD_NUMBER';
  if (has('otp') || has('totp') || (pair('one', 'time') && (has('code') || has('password') || has('passcode')))) return 'ONE_TIME_CODE';
  if (has('password') || has('passwd') || has('pwd') || has('passcode') || has('passphrase')) return 'PASSWORD';
  // "PIN code" is a postal code in several countries; a bare "pin" is the secret.
  if (has('pin') && !has('code')) return 'PIN';
  if (has('ssn') || (pair('social', 'security') && has('number'))) return 'SSN';
  if (has('apikey') || pair('api', 'key')) return 'API_KEY';
  if (has('secret')) return 'SECRET';
  if (has('token')) return 'TOKEN';
  return null;
}

function labelTexts(el) {
  const out = [el.getAttribute('aria-label'), el.getAttribute('placeholder')];
  try { for (const label of Array.from(el.labels || [])) out.push(label.textContent); } catch { /* no label support */ }
  return out.filter(Boolean);
}

function passwordVariableName(el) {
  const raw = String(el.getAttribute('name') || el.id || '').replace(/([a-z0-9])([A-Z])/g, '$1_$2');
  const name = raw.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (!name || /^(USER_?|LOGIN_?|ACCOUNT_?)?(PASS(WORD|WD)?|PWD)$/.test(name) || !/PASS|PWD/.test(name) || /^\d/.test(name)) return 'PASSWORD';
  return name.replace(/PASSWD|PWD|PASS(?!WORD|CODE|PHRASE)/, 'PASSWORD').slice(0, 48);
}

export function secretFieldName(el) {
  if (!el || el.tagName !== 'INPUT') return null;
  const type = String(el.getAttribute('type') || el.type || '').toLowerCase();
  const auto = ` ${String(el.getAttribute('autocomplete') || '').toLowerCase()} `;
  if (/ cc-number /.test(auto)) return 'CARD_NUMBER';
  if (/ cc-csc /.test(auto)) return 'CARD_SECURITY_CODE';
  if (/ one-time-code /.test(auto)) return 'ONE_TIME_CODE';
  if (type === 'password' || / (current|new)-password /.test(auto)) return passwordVariableName(el);
  if (!SECRET_INPUT_TYPES.has(type)) return null;
  // What the field is called. Its own name and id first, then what the user reads.
  for (const text of [el.getAttribute('name'), el.id, ...labelTexts(el)]) {
    const kind = secretKindFromWords(nameWords(text));
    if (kind) return kind === 'PASSWORD' ? passwordVariableName(el) : kind;
  }
  return null;
}

// What an "element is visible" check keeps of the element: its text (or a field's
// content), shortened, and nothing at all for a secret field. The replay only uses it
// when the check was switched to "validate" in the dashboard, and then as "contains".
export const ASSERT_VALUE_MAX_LEN = 200;
export function assertionValue(el, secretName = secretFieldName(el)) {
  if (!el || secretName) return null;
  const type = el.tagName === 'INPUT' ? String(el.getAttribute('type') || el.type || '').toLowerCase() : '';
  if (type === 'password' || type === 'hidden' || type === 'file') return null;
  const raw = (typeof el.value === 'string' && el.value.trim()) || String(el.innerText ?? el.textContent ?? '').trim();
  if (!raw) return null;
  return raw.replace(/\s+/g, ' ').slice(0, ASSERT_VALUE_MAX_LEN);
}
