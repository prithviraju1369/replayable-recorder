// "Element has…" checks (`assert-element-has`): what an element carries and whether the
// rules a person chose hold for it. One meaning in every place that evaluates them: the
// runner, the extension's in-browser replay and the recorder's live preview.
//
// WHOLE-FILE MIRROR: identical, byte for byte, to the extension's src/replay/elementFacts.js
// (runner/src/engine/mirrors.test.js compares them). Change both.
//
// The step's `value` is JSON: { target, rules: [rule…], timeoutMs? }. `target` is how the
// element reads ("button “Add to cart”"), set when the check was added. A rule is one of
//   { kind: 'class', name, present }                       has / does not have a class
//   { kind: 'attribute', name, op, value?, of? }           op: equals | notEquals | contains | notContains | matches | exists | notExists;
//                                                          `of: 'resolved'`: an address compares as the browser reads
//                                                          it, whole, as well as it is written
//   { kind: 'state', name }                                enabled | disabled | checked | unchecked | visible | hidden | focused | notFocused | inView | notInView |
//                                                        wholeInView (all of it is inside the window: desktop app 1.1.57, recorder 1.0.51) |
//                                                        scrolls | notScrolls (up and down, by a person: desktop app 1.1.59, recorder 1.0.53)
//     (`native: true`, a check that came from code: enabled and disabled as HTML has them, not as aria says;
//      `seen: true` on visible / hidden: as a person sees it, so what is transparent is hidden: `facts.seen`)
//   { kind: 'count', selector, code?, op, value }          op: equals | gte | lte; elements matching `selector`, or,
//                                                          in an engine that can, a locator as code wrote it (`code`)
//   { kind: 'text', op, value?, dateOrder?, of?, matchCase?, exact? }  the text it shows; op: valueCompare.js VALUE_OPS;
//                                                          `of: 'content'`: the text it holds, as the page wrote it
//                                                          (shown or not, before a style turns it into capitals);
//                                                          without it, an element that is not shown says nothing: a
//                                                          recorded check of its text fails and says it is hidden
//                                                          (`facts.textHidden`: desktop app 1.1.64, recorder 1.0.60);
//                                                          `exact: true` (equals, notEquals, contains, notContains):
//                                                          spaces and line breaks count as they are, none dropped at
//                                                          the ends or taken as one (desktop app 1.1.40, recorder 1.0.30)
//   { kind: 'value', op, value?, dateOrder?, of? }         what a field holds now (typed text, or the chosen
//                                                          option's words: `of: 'option'`; the value the page's
//                                                          script sees: `of: 'raw'`); never a password
//   { kind: 'style', name, value }                         a computed style (STYLE_NAMES, or any other); colours compare as colours
//   { kind: 'property', name, op, value?, matchCase? }     what the page's script sees (el.validationMessage, el.dataset.id,
//                                                          el.options.length); op: VALUE_OPS, exists, notExists; never a password
//   { kind: 'size', name, op, value }                      width | height | x | y, in pixels, as it stands on the screen
//   { kind: 'size', name, op, against: 'window', percent } the same, set against the window a run has (its height for height
//                                                          and y, its width for width and x): `percent` of it, 100 when
//                                                          it says none (desktop app 1.1.57, recorder 1.0.51)
// The text, value and style rules compare with valueCompare.js (text, numbers, dates, colours).
import { compareValue, opWords, opShould, clipText, sameStyleValue, showColor, execPattern, emptiedReason, emptiedBy, emptiedNote, expectedNumber, notANumber, unmarked } from './valueCompare.js';

export const ELEMENT_HAS_TIMEOUT_MS = 5000;
export const ATTRIBUTE_OPS = ['equals', 'notEquals', 'contains', 'notContains', 'matches', 'exists', 'notExists'];
export const SIZE_NAMES = ['width', 'height', 'x', 'y'];
// A property by its name, or one step further into what holds others: dataset.id, validity.valid.
export const PROPERTY_NAME = /^(?:[A-Za-z][A-Za-z0-9]{0,60}|(?:dataset|style|validity|files|options|selectedOptions|children|classList)\.[A-Za-z0-9_]{1,60})$/;
export const STATE_NAMES = ['enabled', 'disabled', 'checked', 'unchecked', 'visible', 'hidden', 'focused', 'notFocused', 'inView', 'notInView', 'wholeInView', 'scrolls', 'notScrolls', 'present', 'absent'];
// "Is on the page, shown or hidden" (`present`): it was found, and its facts were read.
// "Is not on the page at all" (`absent`): neither shown nor hidden, no such element. It is the one rule about an
// element that is not there, so it stands alone in its check, and the engines look for the element with
// `absentResult` instead of reading its facts. (Desktop app 1.1.51, recorder 1.0.44: backend stepVersions.js.)
export const absentRule = (r) => !!r && r.kind === 'state' && r.name === 'absent';
export function absentCheck(rules) {
  const list = Array.isArray(rules) ? rules : [];
  if (!list.some(absentRule)) return false;
  if (list.length > 1) throw new Error('A check that something is not on the page at all cannot check anything else about it. Take the other checks out of this step');
  return true;
}
// `there`: any way of finding it finds something; `shown`: something of that can be seen.
export function absentResult(rule, { there, shown }) {
  return { rule, words: ruleWords(rule), passed: !there, actual: !there ? 'it is not there' : shown ? 'it is there, and shown' : 'it is there, but hidden' };
}
export const COUNT_OPS = ['equals', 'notEquals', 'gte', 'lte', 'gt', 'lt'];
// The computed styles a rule may name, and how each reads.
export const STYLE_NAMES = ['color', 'background-color', 'border-top-color', 'font-size', 'font-weight', 'font-style', 'text-decoration-line', 'text-align', 'opacity'];
const STYLE_LABELS = { 'color': 'text colour', 'background-color': 'background colour', 'border-top-color': 'border colour', 'font-size': 'text size', 'font-weight': 'text weight', 'font-style': 'text style', 'text-decoration-line': 'text line', 'text-align': 'text alignment', 'opacity': 'opacity' };
export function styleLabel(name) { return STYLE_LABELS[name] || String(name || '').replace(/-/g, ' '); }

// What an element carries, read in the page. Self-contained (no outside names) so the
// runner can hand it to Playwright as is: `locator.evaluate(readElementFacts, { countSelectors, styleNames })`.
export function readElementFacts(el, options) {
  const countSelectors = (options && options.countSelectors) || [];
  const styleNames = (options && options.styleNames) || [];
  const propertyNames = (options && options.propertyNames) || [];
  const tag = String(el.tagName || '').toLowerCase();
  // A password field's content never leaves the page: not what it holds, and not the
  // `value` a server may have written into its markup either.
  const secretField = tag === 'input' && String(el.type || '').toLowerCase() === 'password';
  const attributes = {};
  for (const a of Array.from(el.attributes || [])) { if (secretField && a.name === 'value') continue; attributes[a.name] = a.value; }
  const classes = Array.from(el.classList || []);
  const formControl = /^(button|input|select|textarea|fieldset|optgroup|option)$/.test(tag);
  const ariaDisabled = el.getAttribute && el.getAttribute('aria-disabled') === 'true';
  const enabled = !(formControl && el.disabled) && !ariaDisabled;
  // Disabled as HTML has it (its own attribute, or a fieldset's around it), whatever aria says.
  let htmlDisabled = !!(formControl && el.disabled);
  try { htmlDisabled = !!(el.matches && el.matches(':disabled')); } catch (e) { /* as above */ }
  let checked = null;
  if (tag === 'input' && (el.type === 'checkbox' || el.type === 'radio')) checked = !!el.checked;
  else if (tag === 'option') checked = !!el.selected;
  else if (el.getAttribute && el.hasAttribute('aria-checked')) checked = el.getAttribute('aria-checked') === 'true';
  else if (el.getAttribute && el.hasAttribute('aria-pressed')) checked = el.getAttribute('aria-pressed') === 'true';
  let visible = false;
  try {
    if (el.isConnected) {
      const style = el.ownerDocument.defaultView.getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const shown = typeof el.checkVisibility === 'function' ? el.checkVisibility({ checkVisibilityCSS: true }) : style.display !== 'none';
      visible = shown && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
    }
  } catch (e) { visible = false; }
  // Whether a person can see it, when asked (`options.seen`): shown, and nothing from it outwards
  // (out of a shadow root to its host) has opacity 0; 0.01 is seen. The walk stops before the body,
  // so a page kept transparent while it loads hides nothing.
  let seen;
  if (options && options.seen) {
    seen = visible;
    try {
      const doc = el.ownerDocument, win = doc.defaultView;
      for (let e = el; seen && e && e !== doc.body && e !== doc.documentElement;) {
        if (win.getComputedStyle(e).opacity === '0') seen = false;
        e = e.parentElement || (e.getRootNode && e.getRootNode().host) || null;
      }
    } catch (e) { /* read as shown */ }
  }
  const counts = {};
  for (const sel of countSelectors) {
    try { counts[sel] = el.ownerDocument.querySelectorAll(sel).length; } catch (e) { counts[sel] = null; }
  }
  // The text it shows (as a person reads it: rendered, spaces collapsed).
  const collapse = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  let text = '';
  try { text = collapse(typeof el.innerText === 'string' ? el.innerText : el.textContent).slice(0, 4000); } catch (e) { text = ''; }
  // Whether it is switched off (display: none, itself or anything around it), when asked (`options.shownText`). Of
  // such an element innerText answers all it holds, as if it could be read; of everything else that cannot be seen
  // (visibility, a closed section) it answers nothing by itself. The box is not measured: text can stand outside of a
  // box that has no height, and an element without a box of its own (display: contents) shows its text.
  let textHidden;
  if (options && options.shownText) {
    textHidden = false;
    try {
      const win = el.ownerDocument.defaultView;
      for (let e = el; e && !textHidden;) {
        if (win.getComputedStyle(e).display === 'none') textHidden = true;
        e = e.assignedSlot || e.parentElement || (e.getRootNode && e.getRootNode().host) || null;
      }
    } catch (e) { /* read as shown */ }
  }
  // The text it holds, as the page wrote it: not what a style makes of it on the screen.
  let content = '';
  try { content = secretField ? '' : collapse(tag === 'input' && /^(submit|button|reset)$/.test(el.type) ? el.value : el.textContent).slice(0, 4000); } catch (e) { content = ''; }
  // The same two letter for letter, spaces and line breaks as they are: only where a rule asks
  // (`exact`, factOptionsOf), so that no other check reads more than it did.
  let exactText = null, exactContent = null;
  if (options && options.exact) {
    try { exactText = secretField ? '' : String(typeof el.innerText === 'string' ? el.innerText : el.textContent == null ? '' : el.textContent).slice(0, 4000); } catch (e) { exactText = null; }
    try { exactContent = secretField ? '' : String(tag === 'input' && /^(submit|button|reset)$/.test(el.type) ? el.value : el.textContent == null ? '' : el.textContent).slice(0, 4000); } catch (e) { exactContent = null; }
  }
  // The value its script sees (a button's and a drop-down's too), never a password's.
  let raw = null;
  try { if (!secretField && 'value' in el && /^(input|select|textarea|button|option)$/.test(tag)) raw = String(el.value == null ? '' : el.value).slice(0, 4000); } catch (e) { raw = null; }
  // Whether a field holds anything at all: told of a password field too, what it holds never.
  let filled = null;
  try { if (tag === 'textarea' || (tag === 'input' && !/^(checkbox|radio|file|button|submit|reset|image)$/.test(el.type))) filled = String(el.value == null ? '' : el.value) !== ''; } catch (e) { filled = null; }
  // Addresses as the browser reads them, whole ("/cart" is "https://shop.test/cart").
  const resolved = {};
  for (const name of ['href', 'src', 'action']) { try { if (typeof el[name] === 'string' && el.hasAttribute(name)) resolved[name] = el[name]; } catch (e) { /* not an address here */ } }
  // What a field holds now. `valueKind`: 'field' (typed text), 'option' (the chosen option's
  // words), 'secret' (a password: never read), or null when the element holds no value.
  let value = null, valueKind = null;
  try {
    if (tag === 'select') {
      value = Array.from(el.selectedOptions || []).map(o => collapse(o.label || o.textContent)).join(', ');
      valueKind = 'option';
    } else if (tag === 'input' && el.type === 'password') {
      valueKind = 'secret';
    } else if (tag === 'textarea' || (tag === 'input' && !/^(checkbox|radio|file|button|submit|reset|image|hidden)$/.test(el.type))) {
      value = String(el.value == null ? '' : el.value).slice(0, 4000);
      valueKind = 'field';
    } else if (el.isContentEditable) {
      value = text;
      valueKind = 'field';
    }
  } catch (e) { value = null; valueKind = null; }
  // Keyboard focus, also inside a shadow root.
  let focused = false;
  try { const root = el.getRootNode ? el.getRootNode() : el.ownerDocument; focused = !!root && root.activeElement === el; } catch (e) { focused = false; }
  const styles = {};
  if (styleNames.length) {
    try {
      const cs = el.ownerDocument.defaultView.getComputedStyle(el);
      for (const name of styleNames) styles[name] = String(cs.getPropertyValue(name) || '').trim();
    } catch (e) { /* not rendered: no styles */ }
  }
  // Where it is on the screen, and whether any of it can be seen without scrolling.
  let size = null, inView = false, windowSize = null, outside = null;
  try {
    const r = el.getBoundingClientRect(), win = el.ownerDocument.defaultView;
    size = { width: r.width, height: r.height, x: r.x, y: r.y };
    // The window as a person sees it. On a phone whose page is too wide, innerWidth and innerHeight grow with
    // the page: what is seen is the visual viewport (a scrollbar's width between the two is no such growth).
    const seenOf = (whole, part) => (part > 0 && whole - part > 30 ? part : whole);
    const sizeOf = (w) => { const vv = w.visualViewport; return { width: seenOf(w.innerWidth, vv ? vv.width * vv.scale : 0), height: seenOf(w.innerHeight, vv ? vv.height * vv.scale : 0) }; };
    // In a frame, the window is still the browser's: every frame around the element is climbed, and how far the
    // element goes over an edge is the most of any of them (a frame cuts off too). A frame of another site does
    // not say where it stands: then nothing is measured (`windowSize` stays null).
    const over = { below: 0, above: 0, right: 0, left: 0 };
    for (let w = win, x = r.x, y = r.y; ;) {
      const own = sizeOf(w);
      over.below = Math.max(over.below, y + r.height - own.height); over.above = Math.max(over.above, -y);
      over.right = Math.max(over.right, x + r.width - own.width); over.left = Math.max(over.left, -x);
      if (w === w.top) { windowSize = own; outside = over; break; }
      let around = null; try { around = w.frameElement; } catch (e) { /* another site's */ }
      if (!around) break;
      const f = around.getBoundingClientRect();
      x += f.x + around.clientLeft; y += f.y + around.clientTop; w = around.ownerDocument.defaultView;
    }
    inView = visible && r.bottom > 0 && r.right > 0 && r.top < win.innerHeight && r.left < win.innerWidth;
  } catch (e) { size = null; }
  // What the page's script sees. Of a password field nothing that could hold what was typed.
  const properties = {};
  for (const name of propertyNames) {
    try {
      const parts = String(name).split('.');
      if (secretField && !/^(type|disabled|readOnly|required|validationMessage|validity|checked|hidden|id|name|className|tagName|placeholder|maxLength|minLength)$/.test(parts[0])) { properties[name] = { secret: true }; continue; }
      let of = el;
      // A framework may keep what was typed in the markup: a password is not read from there either.
      if (/^(innerHTML|outerHTML)$/.test(name)) {
        // A copy in a document where nothing runs; what a <template> holds is markup too.
        const strip = (root) => { for (const f of Array.from(root.querySelectorAll('input'))) if (String(f.getAttribute('type')).trim().toLowerCase() === 'password') f.removeAttribute('value'); for (const t of Array.from(root.querySelectorAll('template'))) if (t.content) strip(t.content); };
        of = document.implementation.createHTMLDocument('').importNode(el, true);
        strip(of); if (of.content) strip(of.content);
      }
      let v = of[parts[0]];
      if (parts.length > 1) v = v == null ? undefined : v[parts[1]];
      properties[name] = v == null ? { value: null } : typeof v === 'object' || typeof v === 'function' ? { value: typeof v.length === 'number' ? `[${v.length}]` : 'there' } : { value: String(v).slice(0, 4000) };
    } catch (e) { properties[name] = { value: null }; }
  }
  // Whether a person can scroll it up and down, when asked (`options.scroll`): there is more in it than fits, and it has a
  // way to get there (a box that only cuts off has none; the page itself has one unless it is locked). When it does not,
  // `near` says whether a box around it, or one inside it, does: often that one was meant.
  let scroll = null;
  if (options && options.scroll) {
    try {
      const y = (e) => e.ownerDocument.defaultView.getComputedStyle(e).overflowY;
      // The window itself scrolls as its page says: by the page's own style, or by its body's when the page has none.
      const whole = (d) => {
        const own = y(d.documentElement), says = own !== 'visible' || !d.body ? own : y(d.body), page = d.scrollingElement || d.documentElement;
        return { more: Math.round(page.scrollHeight - page.clientHeight), can: !/hidden|clip/.test(says) };
      };
      const doc = el.ownerDocument;
      const read = (e) => {
        // (a frame of another site cannot be measured: this throws, and that is said)
        if (/^i?frame$/i.test(e.tagName)) return whole(e.contentDocument);
        if (e === doc.documentElement || (e === doc.body && y(doc.documentElement) === 'visible')) return whole(doc);
        return e.clientHeight === 0 ? { more: 0, can: false } : { more: Math.round(e.scrollHeight - e.clientHeight), can: /auto|scroll|overlay/.test(y(e)) };
      };
      const does = (e) => { try { const s = read(e); return s.can && s.more > 1; } catch (x) { return false; } };
      scroll = read(el);
      if (!(scroll.can && scroll.more > 1)) {
        for (let e = el; e && !scroll.near;) { e = e.parentElement || (e.getRootNode && e.getRootNode().host) || null; if (!e || e === doc.body || e === doc.documentElement) break; if (does(e)) scroll.near = 'around'; }
        const inside = scroll.near ? [] : [...Array.from(el.querySelectorAll('*')), ...(el.shadowRoot ? Array.from(el.shadowRoot.querySelectorAll('*')) : [])];
        for (let i = 0; i < inside.length && i < 3000; i++) if (does(inside[i])) { scroll.near = 'inside'; break; }
      }
    } catch (e) { scroll = null; }
  }
  const facts = { tag, classes, attributes, enabled, htmlDisabled, checked, visible, counts, text, content, value, raw, filled, resolved, valueKind, focused, styles, size, windowSize, outside, inView, properties };
  if (seen !== undefined) facts.seen = seen;
  if (textHidden) facts.textHidden = true;
  if (scroll) facts.scroll = scroll;
  if (options && options.exact) { facts.exactText = exactText; facts.exactContent = exactContent; }
  return facts;
}

export function parseElementSpec(value) {
  let spec = value;
  if (typeof value === 'string') {
    try { spec = JSON.parse(value); } catch (e) { throw new Error('The settings of this check cannot be read (its value is not valid JSON)'); }
  }
  if (!spec || !Array.isArray(spec.rules) || spec.rules.length === 0) throw new Error('This check has no rules');
  return spec;
}

// A count rule's locator as code wrote it, under which an engine that can look for it hands
// its number in (`facts.counts`).
export function codeCountKey(rule) { return rule && rule.code ? `code:${JSON.stringify(rule.code)}` : null; }
// The selectors count rules need read in the page along with the element.
export function countSelectorsOf(rules) {
  return [...new Set((rules || []).filter(r => r && r.kind === 'count' && r.selector).map(r => r.selector))];
}
// The computed styles style rules need read in the page along with the element.
export function styleNamesOf(rules) {
  return [...new Set((rules || []).filter(r => r && r.kind === 'style' && r.name).map(r => r.name))];
}
// Both, as the options readElementFacts takes.
export function factOptionsOf(rules) {
  const names = [...new Set((rules || []).filter(r => r && r.kind === 'property' && PROPERTY_NAME.test(String(r.name))).map(r => r.name))];
  return { countSelectors: countSelectorsOf(rules), styleNames: styleNamesOf(rules), ...(names.length ? { propertyNames: names } : {}), ...((rules || []).some(seenRule) ? { seen: true } : {}), ...((rules || []).some(scrollRule) ? { scroll: true } : {}), ...((rules || []).some(exactRule) ? { exact: true } : {}), ...(asksShownText(rules) ? { shownText: true } : {}) };
}
// A check of the text an element shows. Not where the same check says the element is hidden, or may be: then its text
// is meant as it stands in the page. (The runner leaves it out for a step that came from code: code reads hidden text.)
const mayBeHidden = (r) => !!r && r.kind === 'state' && (r.name === 'hidden' || r.name === 'present');
const asksShownText = (rules) => (rules || []).some(r => r && r.kind === 'text' && r.of !== 'content') && !(rules || []).some(mayBeHidden);
export const HIDDEN_TEXT = 'it is hidden, so its text cannot be seen';
// Whether a missed check missed because the element is hidden: then a copy of it that is shown is looked for.
export const missedAsHidden = (results) => (results || []).some(r => r && !r.passed && String(r.actual).startsWith(HIDDEN_TEXT));
// Whether a copy that is shown is as sure to be the element as the hidden one was: most of the step's ways of finding
// it lead there, or as many as led to the hidden one. (What only looks like it is not taken.)
export function sureCopy({ strong, agree, valid }, hiddenLog) {
  const before = ((hiddenLog && hiddenLog.attempts) || []).filter(a => a && (a.outcome === 'used' || a.outcome === 'agree')).length;
  return strong === true && (agree * 2 > valid || (before > 0 && agree >= before));
}
// A text compared letter for letter, spaces and line breaks as they are (`exact: true`): the text a
// person sees (line breaks where the page breaks the line), or, with `of: 'content'`, the text the
// page holds as its script reads it (textContent: what Cypress's have.text compares). Only for the
// four comparisons a text has as a text; a number, a date and a pattern read as they always did.
export const EXACT_TEXT_OPS = ['equals', 'notEquals', 'contains', 'notContains'];
export const exactRule = (r) => !!r && r.kind === 'text' && r.exact === true && EXACT_TEXT_OPS.includes(r.op);
export const EXACT_WORDS = 'spaces and line breaks exactly';
// A text shown with its spaces as they are: a line break as ↵, a tab as ⇥.
const exactLines = (s) => String(s == null ? '' : s).replace(/\r\n?/g, '\n');
function showExact(s) {
  const t = exactLines(s).replace(/\n/g, '↵').replace(/\t/g, '⇥');
  return `“${t.length > 120 ? `${t.slice(0, 119)}…` : t}”`;
}
// "Is visible" / "is hidden" as a person sees it: what is transparent is hidden.
export const seenRule = (r) => !!r && r.kind === 'state' && (r.name === 'visible' || r.name === 'hidden') && r.seen === true;
export const scrollRule = (r) => !!r && r.kind === 'state' && (r.name === 'scrolls' || r.name === 'notScrolls');
export const TRANSPARENT = 'it is on the page but cannot be seen: it is transparent';

// Plain names for attributes a person reads; the technical name is shown beside it.
const ATTRIBUTE_NAMES = { id: 'Id', href: 'Link', role: 'Role', title: 'Title', alt: 'Alt text', name: 'Name', type: 'Type', placeholder: 'Placeholder', value: 'Value', src: 'Image address', for: 'Label for', tabindex: 'Tab order' };
export function attributeLabel(name) {
  const n = String(name || '');
  if (ATTRIBUTE_NAMES[n]) return ATTRIBUTE_NAMES[n];
  // A site's own name (data-state) is said as it is written: "State" could be data-state or aria-state.
  if (/^data-/.test(n)) return n;
  const bare = n.replace(/^aria-/, '').replace(/[-_]+/g, ' ').trim();
  return bare ? bare.charAt(0).toUpperCase() + bare.slice(1) : n;
}
// "true"/"false" in aria-* read as yes / no.
export function attributeValueLabel(name, value) {
  if (/^aria-/.test(String(name)) && (value === 'true' || value === 'false')) return value === 'true' ? 'yes' : 'no';
  return String(value ?? '');
}

const STATE_WORDS = { enabled: 'can be clicked', disabled: 'cannot be clicked', checked: 'is ticked', unchecked: 'is not ticked', visible: 'is shown', hidden: 'is hidden', focused: 'has keyboard focus', notFocused: 'does not have keyboard focus', inView: 'can be seen without scrolling', notInView: 'cannot be seen without scrolling', wholeInView: 'fits wholly inside the window', scrolls: 'scrolls up and down', notScrolls: 'does not scroll up and down', present: 'is on the page (shown or hidden)', absent: 'is not on the page at all' };
// "Its height is at most 50% of the window’s height": which side of the window a measure is set against, and its share.
export const againstWindow = (r) => !!r && r.kind === 'size' && r.against === 'window';
// "Its height is less than the height of “Cart panel”", "says the same as “Total”": set against another element (elementValues.js).
export const againstElement = (r) => !!r && (r.kind === 'size' || r.kind === 'text') && r.against === 'element' && !!r.other;
const THAT_ONE = '\u0001';
const besideWords = (r, words) => words.replace(new RegExp(`“?${THAT_ONE}”?`), `the ${r.kind === 'text' ? 'text' : SIZE_WORDS[r.name] || 'size'} of ${r.other.target || 'the other element'}`);
const sizeOp = (r, should) => { const w = `${WINDOW_OPS[r.op] || r.op} ${THAT_ONE}`; return should ? w.replace(/^is not/, 'should not be').replace(/^is/, 'should be') : w; };
const WINDOW_OPS = { equals: 'is', notEquals: 'is not', gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most' };
const windowSide = (r) => (r.name === 'width' || r.name === 'x' ? 'width' : 'height');
const windowPercent = (r) => (r.percent == null ? 100 : Number(r.percent));
const windowShare = (r) => `${windowPercent(r) === 100 ? '' : `${windowPercent(r)}% of `}the window’s ${windowSide(r)}`;
const px = (n) => Math.round(n * 100) / 100;
const OTHER_SITE = 'it is in a frame of another site, so it could not be set against the window';
// Why a thing does not scroll, in words.
function whyNoScroll(s) {
  const why = s.more > 1 ? `it does not: ${s.more} pixels of what is in it do not fit, but it has no way to scroll to them` : 'it does not: everything in it fits';
  return `${why}${s.near ? `. The box ${s.near} it scrolls: check that one` : ''}`;
}
// How far a thing goes over the window's edges, in words, or null when all of it is inside (a part of a pixel is none).
function overTheEdge(f) {
  const o = f.outside;
  if (!o) return f.size ? OTHER_SITE : 'it could not be measured';
  const over = [[o.below, 'below'], [o.above, 'above'], [o.right, 'to the right of'], [o.left, 'to the left of']].filter(([by]) => by >= 1);
  return over.length ? `it goes ${over.map(([by, side]) => `${Math.round(by)} pixels ${side}`).join(' and ')} the window` : null;
}
const SIZE_WORDS = { width: 'width', height: 'height', x: 'distance from the left', y: 'distance from the top' };
// What a text or value rule is about: "text", "current value", "chosen option".
export function valueSubject(rule) {
  const r = rule || {};
  if (r.kind === 'text') return 'text';
  return r.of === 'option' ? 'chosen option' : 'current value';
}

// One rule in words: "has class “is-active”", "State is “open”", "3 like this on the page".
// aria-current says which of several is the current one: "is marked as the current page", never "Current is “page”".
function currentWords(value) {
  const v = String(value ?? '').trim().toLowerCase();
  return ['page', 'step', 'location', 'date', 'time'].includes(v) ? `marked as the current ${v}` : v === 'true' ? 'marked as the current one' : '';
}
export function ruleWords(rule) {
  const r = rule || {};
  if (r.kind === 'class') return r.present === false ? `does not have class “${r.name}”` : `has class “${r.name}”`;
  if (r.kind === 'attribute') {
    const label = attributeLabel(r.name);
    const shown = attributeValueLabel(r.name, r.value);
    if (r.op === 'exists') return `has the attribute “${r.name}”`;
    const current = r.name === 'aria-current' && (r.op === 'equals' || r.op === 'notEquals') ? currentWords(r.value) : '';
    if (current) return `is ${r.op === 'notEquals' ? 'not ' : ''}${current}`;
    if (r.op === 'notExists') return `does not have the attribute “${r.name}”`;
    if (r.op === 'notEquals') return `${label} is not “${shown}”`;
    if (r.op === 'notContains') return `${label} does not contain “${shown}”`;
    if (r.op === 'contains') return `${label} contains “${shown}”`;
    if (r.op === 'matches') return `${label} matches the pattern ${shown}`;
    return `${label} is “${shown}”`;
  }
  if (againstElement(r)) return besideWords(r, r.kind === 'text' ? opWords(r.op, THAT_ONE) : `${SIZE_WORDS[r.name] || r.name} ${sizeOp(r)}`);
  if (r.kind === 'state') return STATE_WORDS[r.name] || String(r.name || '');
  if (r.kind === 'count') {
    const n = expectedNumber(r.value) ?? `“${clipText(r.value, 40)}”`;
    if (r.op === 'gt') return `more than ${n} like this on the page`;
    if (r.op === 'lt') return `fewer than ${n} like this on the page`;
    if (r.op === 'notEquals') return `not ${n} like this on the page`;
    if (r.op === 'gte') return `at least ${n} like this on the page`;
    if (r.op === 'lte') return `at most ${n} like this on the page`;
    return `${n} like this on the page`;
  }
  // A text is said the way a person says it: "says “Paid”", "reads like “$…”" (a pattern
  // made by example, `like` holding the example with its changing parts left open).
  if (exactRule(r)) return `${r.op === 'equals' ? 'says' : { notEquals: 'is not', contains: 'contains', notContains: 'does not contain' }[r.op]} ${showExact(r.value)}, ${EXACT_WORDS}`;
  if (r.kind === 'text' && r.op === 'equals') return `says “${String(r.value ?? '')}”`;
  if (r.kind === 'text' && r.op === 'matches' && typeof r.like === 'string' && r.like.trim() !== '') return `reads like “${r.like}”`;
  if (r.kind === 'text' && r.op === 'empty') return 'shows no text';
  if (r.kind === 'text' && r.op === 'notEmpty') return 'shows some text';
  // "is 1 more than cart badge was": a number set against a value remembered earlier.
  const step = r.op === 'numEquals' && typeof r.value === 'string' ? r.value.match(/^\s*\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}\s*([+-])\s*(\d+(?:\.\d+)?)\s*$/) : null;
  if (step && (r.kind === 'text' || r.kind === 'value')) return `is ${step[3]} ${step[2] === '+' ? 'more' : 'less'} than ${step[1].toLowerCase().replace(/_+/g, ' ')} was`;
  if (r.kind === 'text') return opWords(r.op, r.value);   // "is more than 0", "contains “Paid”": the subject is the element itself
  if (r.kind === 'text' || r.kind === 'value') return `${valueSubject(r)} ${opWords(r.op, r.value)}`;
  if (r.kind === 'style') return `${styleLabel(r.name)} is ${r.op === 'notEquals' ? 'not ' : ''}“${showColor(r.value)}”`;
  if (r.kind === 'property') return r.op === 'exists' ? `has “${r.name}”` : r.op === 'notExists' ? `has no “${r.name}”` : `“${r.name}” ${opWords(r.op, r.value)}`;
  if (againstWindow(r)) return `${SIZE_WORDS[r.name] || r.name} ${WINDOW_OPS[r.op] || r.op} ${windowShare(r)}`;
  if (r.kind === 'size') return `${SIZE_WORDS[r.name] || r.name} ${opWords(r.op, r.value)}`;
  return 'unknown rule';
}

// Whether one rule holds, and what was there instead: { passed, actual }.
export function evaluateElementRule(rule, facts) {
  const r = rule || {};
  const f = facts || {};
  const classes = f.classes || [];
  const attrs = f.attributes || {};
  const unsaid = emptiedReason(r);   // a variable that is empty in this run
  if (unsaid) return { passed: false, actual: unsaid };
  if (r.kind === 'class') {
    const has = classes.includes(r.name);
    return { passed: r.present === false ? !has : has, actual: classes.length ? `it has “${classes.join(' ')}”` : 'it has no class names' };
  }
  if (r.kind === 'attribute') {
    const present = Object.prototype.hasOwnProperty.call(attrs, r.name);
    const value = present ? String(attrs[r.name]) : null;
    const whole = present && r.of === 'resolved' && f.resolved ? f.resolved[r.name] : null;
    const actual = present ? `it is “${attributeValueLabel(r.name, value)}”` : 'it is not set';
    if (r.op === 'exists') return { passed: present, actual };
    if (r.op === 'notExists') return { passed: !present, actual };
    // What it must not be, it is not when it is not there at all.
    if (!present) return { passed: r.op === 'notEquals' || r.op === 'notContains', actual };
    const ways = whole != null && whole !== value ? [value, String(whole)] : [value];
    if (r.op === 'notEquals') return { passed: !ways.includes(String(r.value ?? '')), actual };
    if (r.op === 'notContains') return { passed: ways.every(v => !v.includes(String(r.value ?? ''))), actual };
    if (r.op === 'contains') return { passed: ways.some(v => v.includes(String(r.value ?? ''))), actual };
    if (r.op === 'matches') { const all = ways.map(v => compareValue('matches', v, r.value)); return { passed: all.some(c => c.passed), actual: all[0].note || actual }; }
    return { passed: ways.includes(String(r.value ?? '')), actual };
  }
  if (r.kind === 'state') {
    // Shown as a person sees it (`seen`): judged by `facts.seen` when it was read.
    const shown = seenRule(r) && typeof f.seen === 'boolean' ? f.seen : f.visible;
    // On the page and shown, but transparent: said in one sentence (also of a step from code).
    if (r.name === 'visible' && shown === false && seenRule(r) && f.visible === true) return { passed: false, actual: TRANSPARENT };
    const now = (name) => {
      if (r.native === true && name === 'enabled') return f.htmlDisabled === false;
      if (r.native === true && name === 'disabled') return f.htmlDisabled === true;
      if (name === 'present') return true;
      if (name === 'enabled') return f.enabled === true;
      if (name === 'disabled') return f.enabled === false;
      if (name === 'checked') return f.checked === true;
      if (name === 'unchecked') return f.checked === false;
      if (name === 'visible') return shown === true;
      if (name === 'hidden') return shown === false;
      if (name === 'focused') return f.focused === true;
      if (name === 'notFocused') return f.focused === false;
      if (name === 'inView') return f.inView === true;
      if (name === 'notInView') return f.inView === false;
      return false;
    };
    if (r.name === 'wholeInView') {
      const over = f.visible === true ? overTheEdge(f) : 'it is hidden';
      return { passed: !over, actual: over || `it ${STATE_WORDS.wholeInView}` };
    }
    if (scrollRule(r)) {
      if (f.visible !== true) return { passed: false, actual: 'it is hidden' };
      if (!f.scroll) return { passed: false, actual: 'it could not be measured' };
      const does = f.scroll.can && f.scroll.more > 1;
      return { passed: does === (r.name === 'scrolls'), actual: does ? `${f.scroll.more} more pixels can be scrolled to` : whyNoScroll(f.scroll) };
    }
    const opposite = { enabled: 'disabled', disabled: 'enabled', checked: 'unchecked', unchecked: 'checked', visible: 'hidden', hidden: 'visible', focused: 'notFocused', notFocused: 'focused', inView: 'notInView', notInView: 'inView' };
    const passed = now(r.name);
    const actualName = passed ? r.name : (opposite[r.name] && now(opposite[r.name]) ? opposite[r.name] : null);
    return { passed, actual: actualName ? `it ${STATE_WORDS[actualName]}` : 'its state is unknown' };
  }
  if (r.kind === 'count') {
    const byCode = codeCountKey(r);
    const count = !f.counts ? null : byCode && f.counts[byCode] != null ? f.counts[byCode] : f.counts[r.selector];
    if (count == null) return { passed: false, actual: 'they could not be counted' };
    const n = expectedNumber(r.value);
    if (n == null) return { passed: false, actual: emptiedBy(r) ? emptiedNote(emptiedBy(r)) : notANumber(r.value) };
    const passed = r.op === 'gte' ? count >= n : r.op === 'lte' ? count <= n : r.op === 'gt' ? count > n : r.op === 'lt' ? count < n : r.op === 'notEquals' ? count !== n : count === n;
    return { passed, actual: `there ${count === 1 ? 'is' : 'are'} ${count}` };
  }
  if (exactRule(r)) {
    const unseen = f.textHidden === true && r.of !== 'content';
    const own = r.of === 'content' ? f.exactContent : unseen ? '' : f.exactText;
    if (typeof own !== 'string') return { passed: false, actual: 'its spaces and line breaks could not be read' };
    const have = exactLines(own), want = exactLines(r.value);
    let passed;
    if (r.op === 'equals' || r.op === 'notEquals') passed = (have === want) === (r.op === 'equals');
    else passed = (r.matchCase === true ? have.includes(want) : have.toLowerCase().includes(want.toLowerCase())) === (r.op === 'contains');
    return { passed, actual: unseen ? HIDDEN_TEXT : have === '' ? 'it shows no text' : `it reads ${showExact(have)}` };
  }
  if (r.kind === 'text') {
    // An element that is hidden shows no text, whatever stands in it.
    const unseen = f.textHidden === true && r.of !== 'content';
    const own = r.of === 'content' ? f.content : unseen ? '' : f.text;
    const text = own == null ? '' : String(own);
    const c = compareValue(r.op, text, r.value, { dateOrder: r.dateOrder, matchCase: r.matchCase === true });
    return { passed: c.passed, actual: unseen ? HIDDEN_TEXT : c.note || (text === '' ? 'it shows no text' : `it reads “${clipText(text)}”`) };
  }
  if (r.kind === 'value') {
    if (f.valueKind === 'secret') {
      // That it is empty (or is not) says nothing of what it holds.
      if ((r.op === 'empty' || r.op === 'notEmpty') && typeof f.filled === 'boolean') return { passed: f.filled === (r.op === 'notEmpty'), actual: f.filled ? 'it is filled in' : 'it is empty' };
      return { passed: false, actual: 'a password field is never read' };
    }
    const held = r.of === 'raw' ? f.raw : f.value;
    if (held == null) return { passed: false, actual: 'it is not a field that holds a value' };
    const c = compareValue(r.op, held, r.value, { dateOrder: r.dateOrder, matchCase: r.matchCase === true });
    return { passed: c.passed, actual: c.note || (String(held) === '' ? 'it is empty' : `it holds “${clipText(held)}”`) };
  }
  if (r.kind === 'style') {
    const have = f.styles ? f.styles[r.name] : null;
    if (have == null || have === '') return { passed: false, actual: 'it could not be read' };
    return { passed: sameStyleValue(have, r.value) === (r.op !== 'notEquals'), actual: `it is “${showColor(have)}”` };
  }
  if (r.kind === 'property') {
    const have = f.properties ? f.properties[r.name] : null;
    if (!have) return { passed: false, actual: 'it could not be read' };
    if (have.secret) return { passed: false, actual: 'a password field is never read' };
    if (r.op === 'exists') return { passed: have.value !== null, actual: have.value === null ? 'it has none' : 'it has it' };
    if (r.op === 'notExists') return { passed: have.value === null, actual: have.value === null ? 'it has none' : `it is “${clipText(have.value)}”` };
    if (have.value === null) return { passed: r.op === 'empty' || r.op === 'notEquals' || r.op === 'notContains', actual: 'it has none' };
    const c = compareValue(r.op, have.value, r.value, { matchCase: r.matchCase === true });
    return { passed: c.passed, actual: c.note || (have.value === '' ? 'it is empty' : `it is “${clipText(have.value)}”`) };
  }
  if (r.kind === 'size') {
    const have = f.size && SIZE_NAMES.includes(r.name) ? f.size[r.name] : null;
    if (have == null) return { passed: false, actual: 'it could not be measured' };
    if (againstWindow(r)) {
      const whole = f.windowSize ? f.windowSize[windowSide(r)] : null, percent = windowPercent(r);
      if (!(whole > 0) || !(percent > 0) || !WINDOW_OPS[r.op]) return { passed: false, actual: f.windowSize ? 'it could not be set against the window' : OTHER_SITE };
      const limit = px(whole * percent / 100), is = px(have);
      return { passed: compareValue(r.op === 'equals' ? 'numEquals' : r.op === 'notEquals' ? 'numEquals' : r.op, String(is), String(limit)).passed !== (r.op === 'notEquals'), actual: `it is ${is} pixels, ${windowShare(r)} is ${limit}` };
    }
    const n = Math.round(have * 100) / 100, c = compareValue(r.op === 'equals' || r.op === 'notEquals' ? 'numEquals' : r.op, String(n), String(r.value));
    return { passed: r.op === 'notEquals' ? !c.note && !c.passed : c.passed, actual: c.note || `it is ${n} pixels` };
  }
  return { passed: false, actual: 'this rule is not understood' };
}

export function evaluateElementRules(rules, facts) {
  return (rules || []).map(rule => ({ rule: unmarked(rule), words: ruleWords(rule), ...evaluateElementRule(rule, facts) }));
}

// What a missed rule reads like, with what was there instead.
const STATE_SHOULD = { enabled: 'be clickable', disabled: 'not be clickable', checked: 'be ticked', unchecked: 'not be ticked', visible: 'be shown', hidden: 'be hidden', focused: 'have keyboard focus', notFocused: 'not have keyboard focus', inView: 'be seen without scrolling', notInView: 'not be seen without scrolling', wholeInView: 'fit wholly inside the window', scrolls: 'scroll up and down', notScrolls: 'not scroll up and down', present: 'be on the page', absent: 'not be on the page at all' };
// A rule that says in a person's words what it is about, written by the recorder beside the rule it
// was made for (`says`, `saysFor`: stepWords.js saidRule). Of a star rating ("shows 3 of 5 stars":
// the page keeps the rating in a style name or a spoken label) the failure says it in those words,
// and how many stars are shown now when that can be read the way the recorder reads it
// (elementTree.js starRating); never the page's style name.
const STAR_WORDS = /^shows (\d+(?:[.,]\d+)?) of (\d+) stars$/;
const STAR_NUMBERS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
export function starFailure(rule, actual) {
  const r = rule || {};
  if (typeof r.says !== 'string' || r.saysFor !== [r.kind, r.name, r.op, r.value, r.present].map(v => (v == null ? '' : String(v))).join('|')) return null;
  const said = STAR_WORDS.exec(r.says.trim());
  if (!said || (r.kind !== 'class' && r.kind !== 'attribute')) return null;
  const there = /“([\s\S]*)”/.exec(String(actual == null ? '' : actual));
  let now = null;
  if (there && r.kind === 'class') {
    const word = there[1].split(/\s+/).find(c => Object.prototype.hasOwnProperty.call(STAR_NUMBERS, c.toLowerCase()));
    if (word) now = STAR_NUMBERS[word.toLowerCase()];
  } else if (there) {
    const read = /(\d+(?:[.,]\d+)?)\s*(?:out of|of|\/)\s*\d+/i.exec(there[1]) || /(?:rated|rating:?)\s*(\d+(?:[.,]\d+)?)/i.exec(there[1]) || /(\d+(?:[.,]\d+)?)\s*stars?\b/i.exec(there[1]);
    if (read) now = Number(read[1].replace(',', '.'));
  }
  const shows = now != null && now >= 0 && now <= Number(said[2]) && String(now) !== said[1].replace(',', '.');
  return `it should show ${said[1]} of ${said[2]} stars (${shows ? `it shows ${now} of ${said[2]} stars` : 'it does not'})`;
}
export function ruleFailure(rule, actual) {
  const r = rule || {};
  const stars = starFailure(r, actual);
  if (stars) return stars;
  if (r.kind === 'class') return r.present === false ? `class “${r.name}” should not be there` : `class “${r.name}” is missing (${actual})`;
  if (r.kind === 'attribute') {
    const label = attributeLabel(r.name);
    if (r.op === 'exists') return `it should have the attribute “${r.name}”`;
    if (r.op === 'notExists') return `it should not have the attribute “${r.name}” (${actual})`;
    const shown = attributeValueLabel(r.name, r.value);
    const current = r.name === 'aria-current' && (r.op === 'equals' || r.op === 'notEquals') ? currentWords(r.value) : '';
    if (current) return `it should ${r.op === 'notEquals' ? 'not ' : ''}be ${current} (${actual})`;
    if (r.op === 'matches') return `${label} should match ${shown} (${actual})`;
    return `${label} should ${{ contains: 'contain', notContains: 'not contain', notEquals: 'not be' }[r.op] || 'be'} “${shown}” (${actual})`;
  }
  if (againstElement(r)) return `${besideWords(r, r.kind === 'text' ? `text ${opShould(r.op, THAT_ONE)}` : `${SIZE_WORDS[r.name] || r.name} ${sizeOp(r, true)}`)} (${actual})`;
  if (r.kind === 'state') return actual === TRANSPARENT ? TRANSPARENT : `it should ${STATE_SHOULD[r.name] || r.name} (${actual})`;
  if (r.kind === 'count') return `expected ${ruleWords(r)}, but ${actual}`;
  if (exactRule(r)) return `text should ${{ equals: 'be', notEquals: 'not be', contains: 'contain', notContains: 'not contain' }[r.op]} ${showExact(r.value)}, ${EXACT_WORDS} (${actual})`;
  if (r.kind === 'text' || r.kind === 'value') return `${valueSubject(r)} ${opShould(r.op, r.value)} (${actual})`;
  if (r.kind === 'style') return `${styleLabel(r.name)} should ${r.op === 'notEquals' ? 'not ' : ''}be “${showColor(r.value)}” (${actual})`;
  if (r.kind === 'property') return r.op === 'exists' ? `it should have “${r.name}” (${actual})` : r.op === 'notExists' ? `it should have no “${r.name}” (${actual})` : `“${r.name}” ${opShould(r.op, r.value)} (${actual})`;
  if (againstWindow(r)) return `${SIZE_WORDS[r.name] || r.name} should ${(WINDOW_OPS[r.op] || String(r.op)).replace(/^is not/, 'not be').replace(/^is/, 'be')} ${windowShare(r)} (${actual})`;
  if (r.kind === 'size') return `${SIZE_WORDS[r.name] || r.name} ${opShould(r.op, r.value)} (${actual})`;
  return `a rule could not be checked (${actual})`;
}

// A sentence starts with a capital: “the number in “Sauce Labs Backpack”” → “The number in …”.
const capitalFirst = (t) => { const s = String(t == null ? '' : t); return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; };
// The failure sentence: `Button “Add to cart”: class “is-active” is missing (it has “btn”)`.
// Only transparent: “Product card” is on the page but cannot be seen: it is transparent.
export function elementFailureMessage(target, results) {
  const failed = (results || []).filter(r => !r.passed);
  if (failed.length === 1 && failed[0].rule && failed[0].rule.kind === 'state' && failed[0].actual === TRANSPARENT) return `${capitalFirst(target) || 'It'} ${TRANSPARENT.replace(/^it /, '')}`;
  return `${capitalFirst(target) || 'This part of the page'}: ${failed.map(r => ruleFailure(r.rule, r.actual)).join('; ')}`;
}

// ── "Remember a value" (`remember`) ──────────────────────────────────────────
// The step's `value` is JSON: { name, from, attribute?, pattern?, target? }. `name` is the
// variable later steps use as {{NAME}}; `from` is 'text' (what the element shows), 'content'
// (the text it holds), 'value' (what a field holds; a drop-down's words), 'raw' (the value
// the page's script sees) or 'attribute' (with `attribute`, and `of: 'resolved'` for an
// address as the browser reads it, whole), or 'size' (with `size`: width | height | x | y, in pixels); 'js' is a value
// of the page's own scripts, no element (browserSteps.js rememberPageValue); `pattern` keeps one part of it:
// its first group, or the whole match ("Order #(\w+-\d+)" keeps "A-1023").
export const REMEMBER_NAME = /^[A-Z][A-Z0-9_]*$/;
export function parseRememberSpec(value) {
  let spec = value;
  if (typeof value === 'string') {
    try { spec = JSON.parse(value); } catch (e) { throw new Error('The settings of this step cannot be read (its value is not valid JSON)'); }
  }
  if (!spec || !REMEMBER_NAME.test(String(spec.name || ''))) throw new Error('This step has no valid name to remember the value under');
  return spec;
}
// What to remember from the element's facts: { ok: true, value } or { ok: false, reason }.
export function rememberFrom(spec, facts) {
  const f = facts || {};
  let raw;
  // Nothing of a password field is ever remembered, whatever the step asks to read from it.
  if (f.valueKind === 'secret') return { ok: false, reason: 'a password field is never read' };
  if (spec.from === 'value') {
    if (f.value == null) return { ok: false, reason: 'it is not a field that holds a value' };
    raw = String(f.value);
  } else if (spec.from === 'raw') {
    if (f.raw == null) return { ok: false, reason: 'it is not a field that holds a value' };
    raw = String(f.raw);
  } else if (spec.from === 'content') {
    raw = f.content == null ? '' : String(f.content);
  } else if (spec.from === 'attribute') {
    const attrs = f.attributes || {};
    if (!Object.prototype.hasOwnProperty.call(attrs, spec.attribute)) return { ok: false, reason: `it has no ${attributeLabel(spec.attribute)}` };
    raw = spec.of === 'resolved' && f.resolved && f.resolved[spec.attribute] != null ? String(f.resolved[spec.attribute]) : String(attrs[spec.attribute]);
  } else if (spec.from === 'style') {
    if (!f.styles || !f.styles[spec.style]) return { ok: false, reason: 'it could not be read' };
    raw = String(f.styles[spec.style]);
  } else if (spec.from === 'size') {
    if (!f.size || !SIZE_NAMES.includes(spec.size)) return { ok: false, reason: 'it could not be measured' };
    raw = String(px(f.size[spec.size]));
  } else if (spec.from === 'property') {
    const have = f.properties ? f.properties[spec.property] : null;
    if (!have || have.secret || have.value == null) return { ok: false, reason: 'it has none' };
    raw = String(have.value);
  } else {
    raw = f.text == null ? '' : String(f.text);
  }
  raw = raw.replace(/\s+/g, ' ').trim();
  if (raw === '') return { ok: false, reason: spec.from === 'value' || spec.from === 'raw' || spec.from === 'attribute' ? 'it is empty' : 'it shows no text' };
  if (spec.pattern) {
    const ran = execPattern(spec.pattern, raw);
    if (!ran.ok) return { ok: false, reason: `the pattern “${clipText(spec.pattern, 60)}” ${ran.reason}` };
    const hit = ran.match;
    if (!hit) return { ok: false, reason: `the pattern ${clipText(spec.pattern, 60)} was not found in “${clipText(raw)}”` };
    const part = (hit[1] != null ? hit[1] : hit[0]).trim();
    if (part === '') return { ok: false, reason: `the pattern ${clipText(spec.pattern, 60)} matched nothing in “${clipText(raw)}”` };
    return { ok: true, value: part };
  }
  return { ok: true, value: raw };
}
// "Remember “A-1023” as ORDER_NUMBER" needs the value; before a run only the name is known.
export function rememberWords(spec) {
  const s = spec || {};
  const what = s.from === 'value' || s.from === 'raw' ? 'what it holds' : s.from === 'attribute' ? `its ${attributeLabel(s.attribute)}` : s.from === 'size' ? `its ${SIZE_WORDS[s.size] || 'size'}` : 'its text';
  return `${what} as ${s.name || '?'}`;
}
export function rememberFailureMessage(spec, reason) {
  return `Nothing to remember as ${spec.name}: ${spec.target || 'this part of the page'}: ${reason}`;
}
