// Credentials in captured request and response BODIES. Headers were already redacted;
// without this the password a test types is kept in clear in the login request's body,
// and the token the server answers with in its response. Field names decide: values of
// keys that name a credential are replaced, everything else is left exactly as it was.
// Mirrored in the runner (runner/src/engine/bodyRedaction.js) so a rule recorded against a
// redacted body sees the same text at replay; the mirror test keeps the two identical.
export const REDACTED_VALUE = '«redacted»';

// A credential word anywhere in the field name: password, new_password,
// password_confirmation, passwordConfirm, passcode, client_secret, access_token,
// csrfToken, api_key, apiKey, authorization, cardNumber, card_number …
const CREDENTIAL_WORD = /(pass(word|wd|code|phrase)|pwd|secret|token|api[_-]?key|apikey|authorization|one[_-]?time[_-]?code|card[_-]?(number|num|no)|cardnumber|security[_-]?code|ssn)/i;
// Short credential names. At the end of a name they count however they are joined on
// (userpass, totp, cardcvv); `pin` only as a word of its own (spin, shipping are not PINs).
// Erring towards hiding: a field called "compass" is redacted too.
const CREDENTIAL_SUFFIX = /(pass|otp|cvv|cvc|csc)$/i;
const CREDENTIAL_SHORT = /(^|[^a-z])pin$/i;
// Names that mention a credential but describe one: tokenUrl, token_type, passwordHint,
// password_policy, secretSanta, token_expires_in …
const DESCRIBES_ONLY = /(hint|url|uri|type|name|label|length|policy|strength|rules?|enabled|required|expires?(_?(in|at))?|expiry|expiration|ttl|count|santa|placeholder|endpoint)$/i;

export function isSensitiveField(key) {
  const k = String(key || '');
  if (DESCRIBES_ONLY.test(k)) return false;
  return CREDENTIAL_WORD.test(k) || CREDENTIAL_SUFFIX.test(k) || CREDENTIAL_SHORT.test(k.replace(/([a-z])([A-Z])/g, '$1_$2'));
}

function redactJson(node, state) {
  if (Array.isArray(node)) return node.map(n => redactJson(n, state));
  if (node && typeof node === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(node)) {
      if (isSensitiveField(k) && v !== null && v !== '' && typeof v !== 'boolean') {
        // The whole value goes, also when it is an object or a list (a token set, a card).
        out[k] = REDACTED_VALUE; state.changed = true;
      } else out[k] = redactJson(v, state);
    }
    return out;
  }
  return node;
}

const pairs = (text, enc) => text.replace(/(^|&)([^=&]+)=([^&]*)/g, (m, sep, key, value) => (value !== '' && isSensitiveField(formKey(key)) ? `${sep}${key}=${enc}` : m));
const formKey = (raw) => { let name = raw; try { name = decodeURIComponent(raw.replace(/\+/g, ' ')); } catch { /* keep raw */ } return name.replace(/\]$/, '').split(/[.[]/).pop(); };

// Text in → text out. JSON is parsed and re-serialised only when something was redacted.
// Form bodies come in two shapes: URL-encoded (`a=1&b=2`, values cannot contain a raw `&`
// or line break) and one `name=value` per line as FormData is serialised here (a value can
// contain `&`, and a line break continues it). JSON that does not parse (a body cut off
// at the size limit) is handled by pattern, including a last value with no closing quote.
export function redactBodyText(text) {
  if (typeof text !== 'string' || text.length === 0) return text;
  const trimmed = text.trimStart();
  if (trimmed[0] === '{' || trimmed[0] === '[') {
    try {
      const state = { changed: false };
      const out = redactJson(JSON.parse(text), state);
      return state.changed ? JSON.stringify(out) : text;
    } catch {
      return text.replace(/("([^"\\]{1,80})"\s*:\s*)("(?:[^"\\]|\\.)*(?:"|$)|-?\d[\d.eE+-]*)/g, (m, head, key, value) => (isSensitiveField(key) && value !== '""' ? `${head}"${REDACTED_VALUE}"` : m));
    }
  }
  if (trimmed[0] === '<' || !/^[^=&\s]{1,200}=/.test(trimmed)) return text;
  const enc = encodeURIComponent(REDACTED_VALUE);
  if (text.includes('\n')) {
    // One field per line; the lines after a secret field that do not start a new field
    // are the rest of its value.
    let hiding = false;
    return text.split('\n').map((line) => {
      const m = line.match(/^([^=\s][^=]{0,200})=(.*)$/s);
      if (!m) return hiding ? null : line;
      hiding = m[2] !== '' && isSensitiveField(formKey(m[1]));
      // A line can itself be a URL-encoded body (one that merely ends in a line break, or
      // several joined): its pairs are checked as well, whatever its first field is.
      return hiding ? `${m[1]}=${enc}` : pairs(line, enc);
    }).filter(l => l !== null).join('\n');
  }
  return pairs(text, enc);
}

// Known secret values (what the user typed into a password field while recording; the
// secret variables of a run) are removed wherever they appear, whatever the field is
// called: in a body, raw or URL-encoded.
export function redactKnownValues(text, values) {
  if (typeof text !== 'string' || !text || !values) return text;
  let out = text;
  for (const v of values) {
    const s = String(v ?? '');
    if (s.length < 4) continue; // too short to replace safely
    // As typed, as JSON escapes it, and as the URL encoders write it (encodeURIComponent
    // leaves !'()* alone, form encoding does not, and may write a space as +).
    const strict = encodeURIComponent(s).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    for (const needle of new Set([s, JSON.stringify(s).slice(1, -1), encodeURIComponent(s), strict, strict.replace(/%20/g, '+')])) if (needle && out.includes(needle)) out = out.split(needle).join(REDACTED_VALUE);
  }
  return out;
}
