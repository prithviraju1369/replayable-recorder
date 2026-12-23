// Finds the thing of the same KIND as the one a step was recorded on (`by_kind`, written by the
// recorder's selectors/sameKind.js), when the page shows other data than it did then: "the button
// whose label starts with “Open details for”, in the first card of the newest answer".
//
// Runs inside the page and is serialised into it, so everything it needs is in it.
// WHOLE-FILE MIRROR: identical, byte for byte, in the runner (src/engine/kindInPage.js) and the
// extension (src/replay/kindInPage.js). Change both (runner/src/engine/mirrors.test.js).
//
//   input: { kind, strict, pin, final, must }
//     strict  the step has no rule of its own ("is shown"): what is found must read like the kind
//     final   the words of what cannot be taken back: a thing that says one of them is not taken
//     must    the recorded item's name: only the thing in that item, and only when there is one such
//   { ask: element, final } answers what the recorder asks: 'final', 'silent' (nothing says what it
//   does: a bare icon) or null
//   answers null, or { sig, short, name, index, nth, agree, valid[, el] }
//     short   fewer lists of this kind than when it was recorded: the newest answer is still to come
//     sig     changes when the page shows something else: the caller waits until it stays the same
export function findKindInPage(input) {
  const { kind, strict = false, pin = false, final = '', must = null } = input;
  const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  // What pressing this does, by all it says: its label, its names in the code, the icon in it.
  const does = (el) => {
    const CONTROL = 'button, a[href], input, [role="button"], [role="menuitem"], [role="link"]';
    const control = el.closest(CONTROL) || el, anywhere = new RegExp(`\\b(?:${final})\\b`, 'i'), begins = new RegExp(`^[^\\p{L}]*(?:${final})(?!\\p{L})`, 'iu');
    const apart = (v) => String(v).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[^\p{L}]+/gu, ' ');
    const link = control.matches('a[href]') && !/^\s*(?:#|javascript:|$)/i.test(control.getAttribute('href'));
    const parts = [control, ...[...control.querySelectorAll('*')].filter(e => { const c = e.closest(CONTROL); return !c || c === control || !control.contains(c); }).slice(0, 60)];
    // A plain box that is pressed: its name is often on the box around it.
    if (control === el && !el.matches(CONTROL)) for (let e = el.parentElement, i = 0; e && i < 2 && norm(e.textContent) === norm(el.textContent); e = e.parentElement, i++) parts.push(e);
    const labels = parts.flatMap(e => ['aria-label', 'title', 'alt', 'value'].map(a => norm(e.getAttribute(a)))).concat(norm(control.textContent)).filter(Boolean);
    const names = parts.flatMap(e => ['class', 'id', 'name', 'href', 'xlink:href', 'src', 'data-testid', 'data-test', 'data-qa', 'data-cy', 'data-action', 'data-icon', 'formaction'].map(a => e.getAttribute(a) || ''));
    if (names.some(v => anywhere.test(apart(v))) || (!link && labels.some(v => begins.test(v)))) return 'final';
    return !link && !labels.some(v => /\p{L}/u.test(v)) ? 'silent' : null;
  };
  if (input.ask) return does(input.ask);
  const shown = (el) => {
    if (el.closest('#qa-capture-overlay, [data-qa-extension="true"]')) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const climb = (el, n) => { let e = el; for (let i = 0; e && i < n; i++) e = e.parentElement; return e; };
  const said = (el, from) => norm(from === 'text' ? el.textContent : el.getAttribute(from));
  const reads = (el) => {
    const r = kind.reads;
    if (!r) return true;
    const s = said(el, r.from).toLowerCase(), is = (r.is || '').toLowerCase(), start = (r.start || '').toLowerCase(), end = (r.end || '').toLowerCase();
    return is ? s === is : s.startsWith(start) && s.endsWith(end) && s.length > start.length + end.length;
  };
  const votes = new Map();
  let valid = 0;
  (kind.selectors || []).forEach((selector, i) => {
    let hits = [];
    try {
      const r = document.evaluate(selector, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
      for (let k = 0; k < r.snapshotLength; k++) if (r.snapshotItem(k) instanceof Element) hits.push(r.snapshotItem(k));
    } catch { return; }
    valid++;
    const raw = hits;
    hits = hits.filter(shown);
    if (strict) hits = hits.filter(reads);
    if (must) {
      hits = hits.filter(e => { const box = kind.up ? climb(e, kind.up - 1) : e; return box && [box, ...box.querySelectorAll('*')].some(x => norm(x.textContent) === must); });
      if (hits.length > 1) return;
    } else if (final) hits = hits.filter(e => does(e) !== 'final');
    if (!hits.length) return;
    const lists = [];
    for (const el of hits) {
      const box = kind.up ? climb(el, kind.up) : document;
      const list = lists.find(l => l.box === box);
      if (list) list.all.push(el); else lists.push({ box, all: [el] });
    }
    // One of a kind that is there more than once now: nothing says which.
    if (!kind.up && hits.length > 1) return;
    const w = (kind.where && kind.where[i]) || { at: 0, fromEnd: 0, lists: 1 }, list = lists[Math.max(0, lists.length - 1 - w.fromEnd)], el = list.all[w.at] || list.all[0];
    const v = votes.get(el) || { n: 0, first: i, short: lists.length < w.lists, all: hits, nth: raw.indexOf(el) };
    v.n++; votes.set(el, v);
  });
  let el = null, best = null;
  for (const [e, v] of votes) if (!best || v.n > best.n) { el = e; best = v; }
  if (!el) return null;
  const item = kind.up ? climb(el, kind.up - 1) : el;
  let named = null;
  if (kind.nameAt && item) { named = item; for (const i of kind.nameAt) named = named && named.children[i]; }
  if (!named || !norm(named.textContent)) named = (kind.up && item.querySelector('h1,h2,h3,h4,h5,h6')) || el;
  const name = (norm(named.textContent) || norm(el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('alt'))).slice(0, 100);
  if (pin) document[Symbol.for('qa.replay.pinned')] = el;
  return { sig: `${best.all.length}|${norm((item || el).textContent).slice(0, 400)}`, short: best.short, name, index: best.first, nth: best.nth, agree: best.n, valid, ...(pin ? {} : { el }) };
}
