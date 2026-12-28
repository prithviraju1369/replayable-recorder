// "Remember a value": the recorder's half. A person clicks a value on the page (an order
// number, a total), gives it a name, and later steps use it: typing the same value is
// recorded as {{NAME}}, a check can compare with it or add remembered numbers up.
// What a `remember` step holds and how it is replayed: replay/elementFacts.js.

// A variable name as the platform accepts it (backend lib/variables.js normalizeKey).
export function normalizeName(raw) {
  let k = String(raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (/^[0-9]/.test(k)) k = `VALUE_${k}`;
  return k.slice(0, 40).replace(/_+$/, '');
}
export function isValidName(name) { return /^[A-Z][A-Z0-9_]*$/.test(String(name || '')) && String(name).length <= 40; }

// Names a run already fills in by itself (backend lib/generatedValues.js): a remembered
// value of the same name would be confusing to read.
const GENERATED = /^(UNIQUE_EMAIL|UNIQUE_TEXT|RANDOM_NUMBER|TIMESTAMP|(TODAY|TOMORROW|YESTERDAY|IN_A_WEEK|IN_A_MONTH)(_MDY|_DMY)?)$/;
// The names what is typed into a password, card or code field is kept under (ValueExtractor.js
// secretFieldName): a value remembered as "password" would take the place of the real one.
const SECRET_FIELD = /^([A-Z0-9_]*_)?PASSWORD$|^(CARD_NUMBER|CARD_SECURITY_CODE|ONE_TIME_CODE|PIN|SSN|API_KEY|SECRET|TOKEN)$/;
export function nameProblem(name, taken = []) {
  if (!String(name || '').trim()) return 'Give it a name.';
  if (!isValidName(name)) return 'Capital letters, digits and _ only, starting with a letter.';
  if (GENERATED.test(name)) return 'That name is one a run fills in by itself.';
  if (taken.includes(name)) return 'Already used in this test: a later step would get the newer value.';
  return null;
}
export function uniqueName(base, taken = []) {
  const root = normalizeName(base) || 'VALUE';
  if (SECRET_FIELD.test(root)) return uniqueName(`${root}_SHOWN`, taken);
  if (!taken.includes(root) && !GENERATED.test(root)) return root;
  for (let i = 2; i < 100; i++) if (!taken.includes(`${root}_${i}`)) return `${root}_${i}`;
  return `${root}_${Date.now() % 10000}`;
}

const words = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const firstWords = (s, n = 3) => words(s).replace(/[^\p{L}\p{N} ]+/gu, ' ').split(' ').filter(Boolean).slice(0, n).join(' ');

// A name from what the page says about the value: the cell before it ("Subtotal"), a
// field's label, the words before a number ("Order #A-1023" → ORDER), its test id.
export function suggestName(el, { part = null, seenOnly = false } = {}) {
  if (!el || el.nodeType !== 1) return 'VALUE';
  const tag = String(el.tagName || '').toLowerCase();
  const tryName = (text) => { const n = normalizeName(firstWords(text)); return n && n.length >= 2 && !/^\d/.test(n) ? n : null; };
  // A field: its label.
  if (tag === 'input' || tag === 'textarea' || tag === 'select') {
    const id = el.getAttribute('id');
    const doc = el.ownerDocument;
    const label = (id && doc ? Array.from(doc.querySelectorAll('label')).find(l => l.getAttribute('for') === id) : null) || el.closest?.('label');
    const named = tryName(label?.textContent) || tryName(el.getAttribute('aria-label')) || tryName(el.getAttribute('placeholder')) || tryName(el.getAttribute('name'));
    if (named) return named;
  }
  // A table cell: the header of its row (the first cell) or of its column.
  if (tag === 'td' || tag === 'dd') {
    const prev = el.previousElementSibling;
    const fromRow = prev && tryName(prev.textContent);
    if (fromRow) return fromRow;
  }
  // The words before the part that is kept ("Order #" before "A-1023").
  if (part) {
    const text = words(el.innerText ?? el.textContent);
    const at = text.indexOf(part);
    const before = at > 0 ? tryName(text.slice(0, at).split(' ').slice(-3).join(' ')) : null;
    if (before) return before;
  }
  // A label right before it ("<span>Total:</span> <b>$12</b>"): short, without a number
  // of its own, and either marked up as a label or ending in a colon.
  const prev = el.previousElementSibling;
  const prevText = prev ? words(prev.textContent) : '';
  if (prev && prevText.length <= 30 && !/\d/.test(prevText) && (/^(label|span|dt|th|strong|b|small|em)$/i.test(prev.tagName) || /:$/.test(prevText))) { const n = tryName(prevText); if (n) return n; }
  // `seenOnly`: for the name a person reads, a name from the site's code is never one
  // ("inventory item price" was offered as the name of a price: second review, 2026-12-07).
  if (seenOnly) return 'VALUE';
  const testId = el.getAttribute?.('data-testid') || el.getAttribute?.('data-test') || el.getAttribute?.('data-qa') || el.getAttribute?.('id');
  return tryName(String(testId || '').replace(/[-_]+/g, ' ')) || 'VALUE';
}

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

// The parts of a text a person may want on their own: each word that holds a digit
// ("A-1023" in "Order #A-1023 confirmed"). Each comes with the pattern that finds it again
// when the value has changed: the words just before it, then the part itself.
// → [{ part, pattern }], at most four; none when the text is one such part already.
export function partChoices(text) {
  const t = words(text);
  const out = [];
  const re = /\S*\d\S*/g;
  let m;
  while ((m = re.exec(t)) && out.length < 4) {
    const part = m[0].replace(/^[#(["'“‘:]+/, '').replace(/[.,;:!?)\]"'”’]+$/, '');
    if (!part || part === t) continue;
    const start = m.index + m[0].indexOf(part);
    // The words just before it, as they are written, but none that holds a digit: such a
    // word changes too ("24 of 310": the 310 is found after "of ", not after "24 of ").
    const before = t.slice(0, start);
    const lead = [];
    const head = before.split(' ');
    const glued = head.pop();   // what touches the part ("#" in "#A-1023", "(" in "(3)")
    for (let i = head.length - 1; i >= 0 && lead.length < 2; i--) { if (/\d/.test(head[i])) break; lead.unshift(head[i]); }
    const leadText = `${lead.join(' ')}${lead.length ? ' ' : ''}${glued}`;
    const after = t.slice(start + part.length);
    // What stops the part: the character right after it, or the end of the text.
    const stop = after === '' ? '' : /^\s/.test(after) ? '' : escapeRegex(after[0]);
    const body = stop ? `([^\\s${stop === '\\]' ? '\\]' : stop}]+)` : '(\\S+)';
    // Nothing to hold on to before it and not the first word: found by its place.
    const place = before.trim() === '' ? 0 : before.trim().split(' ').length - (glued ? 1 : 0);
    const pattern = leadText === '' && place > 0 ? `^(?:\\S+\\s+){${place}}${body}` : `${escapeRegex(leadText)}${body}`;
    if (!out.some(o => o.part === part)) out.push({ part, pattern });
  }
  return out;
}

// A typed value that holds a remembered one is recorded with the name in its place, so the
// test types whatever the value is in each run. The longest remembered value wins; values
// shorter than three characters are never swapped (a "5" is everywhere).
// → { value, names } (names: the ones put in).
export function withRemembered(value, remembered = {}) {
  let out = String(value ?? '');
  const names = [];
  const entries = Object.entries(remembered).filter(([, v]) => typeof v === 'string' && v.trim().length >= 3).sort((a, b) => b[1].length - a[1].length);
  for (const [name, v] of entries) {
    if (!out.includes(v)) continue;
    out = out.split(v).join(`{{${name}}}`);
    names.push(name);
  }
  return { value: out, names };
}

// The other way, for the live "true now" of a rule that names a remembered value.
export function fillRemembered(text, remembered = {}) {
  return String(text ?? '').replace(/\{\{\s*([A-Z][A-Z0-9_]*)\s*\}\}/g, (m, name) => (Object.prototype.hasOwnProperty.call(remembered, name) ? String(remembered[name]) : m));
}

// ── A name a person would give it ─────────────────────────────────────────────────────
// "Remember it for later" asks for a name. The engines need NAME form (CART_COUNT); a
// person reads and types "cart count". The words are kept as typed (`label` on the step)
// and the engine's name is made from them (`normalizeName`).
export function labelFromName(name) {
  return String(name || '').trim().toLowerCase().replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
}
// What to suggest: the words the page gives the value ("Item total"), in lower case; a
// count shown on something named ("Cart, 1 items") is "<thing> count"; otherwise "value".
export function suggestLabel(el, opts = {}) {
  const label = labelOnPage(el, opts);
  return SECRET_FIELD.test(normalizeName(label)) ? `${label} shown` : label;
}
function labelOnPage(el, opts) {
  let aria = '';
  try { const holder = el && el.closest ? el.closest('[aria-label]') : null; aria = holder ? String(holder.getAttribute('aria-label') || '') : ''; } catch { aria = ''; }
  const own = el ? String(el.textContent || '').trim() : '';
  // A bare number on something with a spoken name: "Cart, 1 items" → "cart count".
  if (/^\d+$/.test(own) && aria) {
    const first = aria.split(/[,:(]/)[0].replace(/\d+/g, ' ').trim().toLowerCase();
    if (first && first.length <= 24) return `${first} count`;
  }
  let fromPage = '';
  try { fromPage = labelFromName(suggestName(el, { ...opts, seenOnly: true })); } catch { fromPage = ''; }
  if (fromPage && fromPage !== 'value') return fromPage.slice(0, 40);
  // A number badge with no words near it, inside something whose name in the page's own
  // words can be read (a link to the basket): "<that> count".
  if (/^\d+$/.test(own)) {
    let near = '';
    try { const link = el.closest('a, button, [role="button"], [role="link"]'); near = link ? String(link.getAttribute('title') || link.getAttribute('aria-label') || '').trim() : ''; } catch { near = ''; }
    if (!near) { try { const link = el.closest('a, button'); const cls = link ? String(link.className || '') : ''; if (/cart|basket|bag/i.test(cls)) near = /basket/i.test(cls) ? 'basket' : /bag/i.test(cls) ? 'bag' : 'cart'; } catch { near = ''; } }
    if (near) return `${near.toLowerCase().replace(/\d+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 24)} count`;
    return 'number';
  }
  return 'value';
}
// Why a typed name cannot be used, in words; '' when it can. `taken`: the engine names in use.
export function labelProblem(label, taken = []) {
  const said = String(label || '').trim();
  if (!said) return 'Give it a name, for example “cart count”.';
  const name = normalizeName(said);
  if (!name || !isValidName(name)) return 'Use letters and digits, starting with a letter, for example “cart count”.';
  if (GENERATED.test(name)) return 'That name is one a run fills in by itself. Give it another name.';
  if (SECRET_FIELD.test(name)) return `“${labelFromName(name)}” is what the recorder calls a value typed into such a field. Give this one another name, for example “${labelFromName(name)} shown”.`;
  if ((taken || []).includes(name)) return `You already remembered a value as “${labelFromName(name)}”. Give this one another name.`;
  return '';
}
