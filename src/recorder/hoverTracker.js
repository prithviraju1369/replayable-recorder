// Decides when a click needs a `hover` step before it: the click target only became
// available because the pointer was resting on something else (a menu that opens on hover,
// row actions that appear on hover). Without the hover the replay clicks an element that
// is not there.
//
// Two signals, both cheap and conservative. A hover step too many is harmless at replay;
// a missing one fails the run, so doubt is resolved towards recording it.
// 1. Script-driven: a MutationObserver notes nodes that were added, or whose class / style /
//    hidden / aria-hidden / aria-expanded changed. If the click target or one of its
//    ancestors is such a node, and the change happened while the pointer rested on an
//    element H (≥ HOVER_DWELL_MS, no step recorded since), H was the trigger.
// 2. CSS-only: a stylesheet rule `X:hover Y { display | visibility | opacity | … }` whose
//    `Y` matches the target or an ancestor. H is the element matching `X`.
// The decisions are pure functions (decideMutationHover, findCssHover) so they are tested
// without timers or a real pointer.
import { resolveClickTarget } from './ActionBuilder.js';

export const HOVER_DWELL_MS = 120;
// What appears shortly after a click is the click's doing (a dialog that opens once a
// request returns, a list that expands), even though the pointer has meanwhile come to
// rest on something else. Such a reveal is not put down to a hover, UNLESS it is plainly
// the hover's (`hoverPlainlyRevealed`): it appeared the moment the pointer came onto H, or
// right beside H. Without that exception a person who clicks, then within a second opens
// a menu by hovering its heading and clicks in it, got no hover step, and the replay
// clicked a menu item that was not there (the harness's shop flow: a click into a field,
// two typed characters, Enter, the pointer onto "Account" 500 ms after the click).
export const CLICK_REVEAL_MS = 1000;
// A script that builds or shows a menu in its own mouseenter / mouseover handler does it in
// the same turn: the node is there within a few milliseconds of the pointer coming on.
export const HOVER_SYNC_MS = 50;
// "Beside H": inside H or inside one of this many elements around it (the heading's own
// item: `<li><a>Products</a><ul>…</ul></li>`, `<div><div><span>Account</span></div><menu>`).
const BESIDE_LEVELS = 3;
// A wheel, a touch or a scrolling key just before something came under the pointer: the
// person moved the page under it, which is pointing all the same.
const SCROLLED_UNDER_MS = 1500;
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ', 'Spacebar']);
const MAX_HOVERS = 40;
// `mouseover` and the `mousemove` of one pointer movement carry the same time stamp.
const SAME_INPUT_MS = 4;
const MAX_MUTATIONS = 300;
const MAX_CHAIN_DEPTH = 15;
const MAX_HOVER_RULES = 1500;
const MAX_RULES_SCANNED = 60000;
const REVEAL_PROPERTIES = ['display', 'visibility', 'opacity', 'height', 'max-height', 'transform', 'pointer-events', 'clip', 'clip-path'];
const WATCHED_ATTRIBUTES = ['class', 'style', 'hidden', 'aria-hidden', 'aria-expanded'];

// The target and its ancestors, nearest first, without <body> / <html>: a class toggled
// on the page root says nothing about what a hover revealed.
export function ancestorChain(target, maxDepth = MAX_CHAIN_DEPTH) {
  const out = [];
  for (let el = target; el && el.nodeType === 1 && out.length < maxDepth; el = el.parentElement) {
    if (el.tagName === 'BODY' || el.tagName === 'HTML') break;
    out.push(el);
  }
  return out;
}

const contains = (a, b) => !!a && !!b && typeof a.contains === 'function' && a.contains(b);

// A reveal inside the click's window (CLICK_REVEAL_MS) that is the hover's all the same.
// `h` is the hover that was current when `node` appeared at `at`; `clicked` the element of
// the last click (null: not known).
// Never when the pointer is still on what was clicked, or was there before the click: then
// the click opened it (a dropdown under its own button). Otherwise yes when
// - the node appeared as the pointer came onto H (HOVER_SYNC_MS), wherever in the page it
//   was put (a menu rendered at the end of <body>), or
// - the node is beside H (inside H, or inside an element closely around H, or it is that
//   element whose class changed), and that element does not also hold what was clicked:
//   content a click loads into the list the pointer is resting in is the click's.
export function hoverPlainlyRevealed({ h, node, at, lastClickAt = null, clicked = null, syncMs = HOVER_SYNC_MS }) {
  if (!h || !h.el) return false;
  if (lastClickAt != null && h.enteredAt < lastClickAt) return false;
  if (clicked && (h.el === clicked || contains(h.el, clicked) || contains(clicked, h.el))) return false;
  if (at - h.enteredAt <= syncMs) return true;
  for (let near = h.el, i = 0; near && i < BESIDE_LEVELS; near = near.parentElement, i++) {
    if (near.tagName === 'BODY' || near.tagName === 'HTML') break;
    if (near === node || contains(near, node)) return !(clicked && contains(near, clicked));
  }
  return false;
}

// hovers: [{ el, enteredAt, leftAt|null, still? }] oldest first, since the last recorded step.
// `still`: the element came under a pointer the person had not moved (the page changed
// under it: a button that appears where the last click was). That is not pointing at it,
// and nothing that appears meanwhile is put down to it (HoverTracker._noteHover).
// mutations: [{ node, at }]. `lastClickAt`: when the user last clicked (null: never);
// `lastClickEl`: what was clicked then. Returns the hovered element H or null.
export function decideMutationHover({ target, chain = ancestorChain(target), hovers = [], mutations = [], now = Date.now(), minDwell = HOVER_DWELL_MS, lastClickAt = null, lastClickEl = null, clickRevealMs = CLICK_REVEAL_MS, accept = null }) {
  if (!target || !hovers.length || !mutations.length) return null;
  const inChain = new Set(chain);
  // Two passes. First only hovers on something APART from what was revealed: the menu's
  // own heading, a row's handle. Once a menu is open the pointer travels over the menu
  // itself and over the bar that holds it, and the page keeps changing under it (the
  // panel finishing its animation, a column lighting up); those later changes would
  // otherwise name the container as the trigger, and hovering the middle of a container
  // at replay opens whichever menu happens to be there (a real recording on a shop's
  // navigation bar did exactly this). Only when nothing apart qualifies is a hover on
  // an element around the revealed one accepted, as before.
  const pick = (apartOnly) => {
    let best = null; // the most recent qualifying reveal wins
    for (const m of mutations) {
      if (!inChain.has(m.node)) continue;
      // The hover that was current when the node appeared.
      const h = hovers.find(x => x.el && x.enteredAt <= m.at && (x.leftAt == null || m.at < x.leftAt));
      if (!h || h.still || h.el === target) continue;
      // Shortly after a click: the click revealed it, unless the hover plainly did.
      if (lastClickAt != null && m.at >= lastClickAt && m.at - lastClickAt <= clickRevealMs
        && !hoverPlainlyRevealed({ h, node: m.node, at: m.at, lastClickAt, clicked: lastClickEl })) continue;
      if ((h.leftAt ?? now) - h.enteredAt < minDwell) continue; // the pointer only passed over it
      if (accept && !accept(h, m)) continue;
      if (h.el.isConnected === false) continue;
      if (apartOnly && (contains(h.el, m.node) || contains(m.node, h.el) || contains(h.el, target))) continue;
      if (!best || m.at >= best.at) best = { el: h.el, at: m.at };
    }
    return best ? best.el : null;
  };
  return pick(true) || pick(false);
}

// Splits a complex selector into compounds and the combinators between them, at the top
// level only (commas, combinators and spaces inside () or [] belong to a compound).
export function splitCompounds(selector) {
  const compounds = []; const combinators = [];
  let depth = 0, cur = '', pending = null;
  const push = () => { if (cur) { if (compounds.length) combinators.push(pending || ' '); compounds.push(cur); cur = ''; pending = null; } };
  for (const ch of String(selector).trim()) {
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    if (depth === 0 && (ch === ' ' || ch === '>' || ch === '+' || ch === '~')) {
      push();
      if (ch !== ' ') pending = ch; else if (!pending) pending = ' ';
      continue;
    }
    cur += ch;
  }
  push();
  return { compounds, combinators };
}

export function splitSelectorList(selectorText) {
  const out = []; let depth = 0, cur = '';
  for (const ch of String(selectorText || '')) {
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const stripHover = (compound) => compound.replace(/:hover/g, '') || '*';

// One selector of a rule → { subject, trigger, sibling } or null. Only `X:hover … Y` counts
// (the hovered element is not the one being styled): `.btn:hover { opacity: .8 }` is a
// hover effect on the button itself, present on nearly every page, and reveals nothing.
export function parseHoverSelector(selector) {
  if (!selector.includes(':hover') || selector.includes('::') || /:not\([^)]*:hover/.test(selector)) return null;
  const { compounds, combinators } = splitCompounds(selector);
  let idx = -1;
  compounds.forEach((c, i) => { if (c.includes(':hover')) idx = i; });
  if (idx === -1 || idx === compounds.length - 1) return null;
  const join = (upTo) => compounds.slice(0, upTo + 1).map(stripHover).reduce((acc, c, i) => (i === 0 ? c : `${acc}${combinators[i - 1] === ' ' ? ' ' : ` ${combinators[i - 1]} `}${c}`), '');
  return {
    subject: join(compounds.length - 1),          // the whole selector without :hover → matches the revealed element
    trigger: join(idx),                           // up to the hovered compound → matches H
    sibling: combinators.slice(idx).some(c => c === '+' || c === '~'), // H is beside, not above, the subject
  };
}

// Same-origin stylesheets only: reading a cross-origin sheet's rules throws.
export function collectHoverRules(doc) {
  const out = []; let scanned = 0;
  const walk = (rules) => {
    for (const rule of Array.from(rules || [])) {
      if (scanned++ > MAX_RULES_SCANNED || out.length >= MAX_HOVER_RULES) return;
      if (rule.cssRules && !rule.selectorText) { try { walk(rule.cssRules); } catch { /* unreadable group */ } continue; }
      const text = rule.selectorText;
      if (!text || !text.includes(':hover') || !rule.style) continue;
      if (!REVEAL_PROPERTIES.some(p => rule.style.getPropertyValue(p) !== '')) continue;
      for (const sel of splitSelectorList(text)) { const parsed = parseHoverSelector(sel); if (parsed) out.push({ ...parsed, shows: ['display', 'visibility'].some(p => rule.style.getPropertyValue(p) !== '') }); }
    }
  };
  for (const sheet of Array.from(doc.styleSheets || [])) {
    let rules = null;
    try { rules = sheet.cssRules; } catch { continue; }
    try { walk(rules); } catch { /* a sheet that changes under us */ }
  }
  return out;
}

const matches = (el, selector) => { try { return el.matches(selector); } catch { return false; } };

// The element whose :hover reveals `target` (or an ancestor of it) through a CSS rule.
export function findCssHover(target, rules, chain = ancestorChain(target)) {
  for (const el of chain) {
    for (const rule of rules) {
      if (!matches(el, rule.subject)) continue;
      let trigger = null;
      if (rule.sibling) {
        // `a:hover + .tip`, `.row:hover ~ .actions > button`: look beside the subject and
        // beside each of its ancestors.
        for (let cur = el; cur && !trigger; cur = cur.parentElement) {
          for (let sib = cur.previousElementSibling; sib; sib = sib.previousElementSibling) if (matches(sib, rule.trigger)) { trigger = sib; break; }
          if (cur.tagName === 'BODY') break;
        }
      } else {
        for (let cur = el.parentElement; cur; cur = cur.parentElement) if (matches(cur, rule.trigger)) { trigger = cur; break; }
      }
      if (trigger && trigger !== target && trigger.tagName !== 'BODY' && trigger.tagName !== 'HTML') return trigger;
    }
  }
  return null;
}

export default class HoverTracker {
  constructor({ isExtensionElement = () => false, doc = document } = {}) {
    this.doc = doc;
    this.isExtensionElement = isExtensionElement;
    this.hovers = [];
    this.mutations = [];
    this._rules = null;
    this._rulesFor = -1;
    this._observer = null;
    this._lastClickAt = null;
    this._lastClickEl = null;
    this._scrolledAt = 0;
    this._onMouseOver = (e) => this._noteHover(e);
    this._onMouseMove = (e) => this._noteMove(e);
    this._onScrollIntent = (e) => { if (e.type !== 'keydown' || SCROLL_KEYS.has(e.key)) this._scrolledAt = Date.now(); };
  }

  start() {
    this.doc.addEventListener('mouseover', this._onMouseOver, true);
    this.doc.addEventListener('mousemove', this._onMouseMove, { capture: true, passive: true });
    for (const type of ['wheel', 'touchmove', 'keydown']) this.doc.addEventListener(type, this._onScrollIntent, { capture: true, passive: true });
    const MO = this.doc.defaultView?.MutationObserver || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
    if (!MO || !this.doc.documentElement) return;
    this._observer = new MO((records) => this._noteMutations(records));
    this._observer.observe(this.doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: WATCHED_ATTRIBUTES });
  }

  stop() {
    this.doc.removeEventListener('mouseover', this._onMouseOver, true);
    this.doc.removeEventListener('mousemove', this._onMouseMove, true);
    for (const type of ['wheel', 'touchmove', 'keydown']) this.doc.removeEventListener(type, this._onScrollIntent, true);
    this._observer?.disconnect();
    this._observer = null;
    this.hovers = []; this.mutations = []; this._lastClickAt = null; this._lastClickEl = null;
  }

  // A recorded step ends the window: what appears after it is that step's doing (a click
  // that opens a dropdown), not the doing of whatever the pointer still rests on. A hover
  // counts again once the pointer moves onto another element.
  noteStep() {
    this.hovers = [];
    this.mutations = [];
  }

  // A click the user made (recorded or held back) and what it was on: see CLICK_REVEAL_MS.
  noteClick(now = Date.now(), el = null) { this._lastClickAt = now; this._lastClickEl = el && el.nodeType === 1 ? el : null; }

  _noteHover(event, now = Date.now()) {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : null;
    const raw = (path && path[0] && path[0].nodeType === 1) ? path[0] : event.target;
    if (!raw || raw.nodeType !== 1) return;
    // Over the extension's own UI the pointer is on nothing of the page's. Otherwise the
    // same retargeting as a click, so moving across a button's icon and caption is one
    // hover on the button rather than three short ones.
    // The same over the page's own background (<html>, <body>: the empty space beside and
    // below the content): resting there is not hovering anything, and a change anywhere on
    // the page would otherwise be put down to it (a "Hover" step on the page itself was
    // recorded after the pointer left the recorder's bar for the empty space under it).
    const background = raw === this.doc.documentElement || raw === this.doc.body;
    const el = this.isExtensionElement(raw) || background ? null : resolveClickTarget(raw);
    const last = this.hovers.at(-1);
    if (last && last.leftAt == null) { if (last.el === el) return; last.leftAt = now; }
    // Did the person bring the pointer here, or did this come under a pointer at rest?
    // When a pointer moves onto something the browser sends `mouseover` and, with the same
    // input, `mousemove`. When the PAGE changes under a pointer that is lying still (the
    // next view of a single-page site puts "Continue" where "Checkout" was clicked), the
    // browser sends `mouseover` alone. Such a rest is `still` until a `mousemove` says the
    // person moved (_noteMove): a "Point at “Continue”" step was recorded for a button
    // nobody had pointed at, because a field's style changed while the pointer lay on it
    // (usability review, 2026-12-06). Only for the browser's own events (`isTrusted`), and
    // not when the person has just scrolled the page under the pointer.
    const still = event.isTrusted === true && !(this._scrolledAt && now - this._scrolledAt <= SCROLLED_UNDER_MS);
    this.hovers.push({ el, enteredAt: now, leftAt: null, ...(still ? { still: true, stamp: Number(event.timeStamp) || 0 } : {}) });
    if (this.hovers.length > MAX_HOVERS) this.hovers.splice(0, this.hovers.length - MAX_HOVERS);
  }

  // The pointer moved: the rest it is in is the person's. The `mousemove` of the same input
  // as the `mouseover` (same time stamp) leaves the rest as it began; one that comes later
  // means the person started moving over something that had come under the pointer, and
  // the rest counts from now: what appeared before it was not this pointing's doing.
  _noteMove(event, now = Date.now()) {
    const last = this.hovers.at(-1);
    if (!last || !last.still || last.leftAt != null) return;
    if (Math.abs((Number(event.timeStamp) || 0) - last.stamp) > SAME_INPUT_MS) last.enteredAt = now;
    delete last.still; delete last.stamp;
  }

  _noteMutations(records, now = Date.now()) {
    if (!this.hovers.length) return; // nothing hovered yet: no reveal can be put down to a hover
    const note = (node) => {
      if (!node || node.nodeType !== 1 || this.isExtensionElement(node)) return;
      const last = this.mutations.at(-1);
      if (last && last.node === node) return; // an animation rewriting one style every frame
      this.mutations.push({ node, at: now });
    };
    for (const r of records) {
      if (r.type === 'childList') { for (const n of r.addedNodes) note(n); continue; }
      note(r.target);
      // aria-expanded sits on the trigger; what it reveals is the element it controls,
      // or (the common markup) a sibling under the same parent.
      if (r.attributeName === 'aria-expanded' && r.target.getAttribute('aria-expanded') === 'true') {
        const controlled = (r.target.getAttribute('aria-controls') || '').split(/\s+/).map(id => id && this.doc.getElementById(id)).filter(Boolean);
        if (controlled.length) controlled.forEach(note);
        else for (const sib of Array.from(r.target.parentElement?.children || [])) if (sib !== r.target) note(sib);
      }
    }
    if (this.mutations.length > MAX_MUTATIONS) this.mutations.splice(0, this.mutations.length - MAX_MUTATIONS);
  }

  // Scanned on first use and again only when the number of stylesheets changes.
  _hoverRules() {
    const count = this.doc.styleSheets?.length ?? 0;
    if (!this._rules || this._rulesFor !== count) {
      try { this._rules = collectHoverRules(this.doc); } catch { this._rules = []; }
      this._rulesFor = count;
    }
    return this._rules;
  }

  // The element to hover before clicking `target`, or null.
  hoverBeforeClick(target, now = Date.now()) {
    if (!target || target.nodeType !== 1 || this.isExtensionElement(target)) return null;
    // Mutations delivered but not yet handed to the callback (the click came first).
    if (this._observer?.takeRecords) { const pending = this._observer.takeRecords(); if (pending.length) this._noteMutations(pending, now); }
    const chain = ancestorChain(target);
    const h = decideMutationHover({ target, chain, hovers: this.hovers, mutations: this.mutations, now, lastClickAt: this._lastClickAt, lastClickEl: this._lastClickEl }) || findCssHover(target, this._hoverRules(), chain);
    if (!h || h === target || h.isConnected === false || this.isExtensionElement(h)) return null;
    return h;
  }

  // Every hover a click needs, the outermost first: in a menu inside a menu the item that
  // opens the inner one is itself there only while the pointer rests on the outer one. For
  // the outer ones only what plainly shows something counts, not every hover effect.
  hoversBeforeClick(target, now = Date.now()) {
    const on = [];
    for (let h = this.hoverBeforeClick(target, now); h && !on.includes(h) && on.length < 4;) {
      on.unshift(h);
      h = this.hoverShowing(h, now) || findCssHover(h, this._hoverRules().filter(r => r.shows));
      if (h && this.isExtensionElement(h)) h = null;
    }
    return on;
  }

  // What the pointer rests on, when that is what opened something now on the page (a check of
  // the whole page made with a menu open by hovering); null otherwise.
  hoverNow(now = Date.now()) {
    if (this._observer?.takeRecords) { const pending = this._observer.takeRecords(); if (pending.length) this._noteMutations(pending, now); }
    for (const { node } of this.mutations.slice(-20).reverse()) {
      if (node.isConnected === false || !(node.getBoundingClientRect?.().height > 0)) continue;
      const h = this.hoverShowing(node, now);
      if (h) return h;
    }
    return null;
  }

  // The element whose hover shows `target`, before a CHECK on it, or null. Stricter than for a
  // click: a person checks what has just loaded far more often than what a hover opened, and
  // the pointer always rests somewhere. So it must have come with the pointer, or lie over
  // the page (a tooltip that waits a moment). What only `:hover` styles show: pageHold.js.
  hoverShowing(target, now = Date.now()) {
    if (!target || target.nodeType !== 1 || this.isExtensionElement(target)) return null;
    if (this._observer?.takeRecords) { const pending = this._observer.takeRecords(); if (pending.length) this._noteMutations(pending, now); }
    const view = this.doc.defaultView;
    const over = (node) => {
      for (let el = target; el && el.nodeType === 1; el = el.parentElement) {
        try { if (/^(absolute|fixed)$/.test(view.getComputedStyle(el).position)) return true; } catch { return false; }
        if (el === node) return false;
      }
      return false;
    };
    const h = decideMutationHover({ target, hovers: this.hovers, mutations: this.mutations, now, lastClickAt: this._lastClickAt, lastClickEl: this._lastClickEl,
      accept: (hover, m) => m.at - hover.enteredAt <= HOVER_SYNC_MS || over(m.node) });
    return h && h !== target && h.isConnected !== false && !this.isExtensionElement(h) ? h : null;
  }
}
