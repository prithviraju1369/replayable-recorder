// A click or an Escape that did nothing is not a step.
//
// A click on empty space beside a form was saved as "Click something on the page", a click
// on a page's plain heading as "Click “Books to Scrape We love being s…”", and an Escape
// pressed on a page with nothing open as "Press Escape" (third look, 2026-12-07). The
// person did not mean any of them, and a run then repeats them.
//
// The rule, in what the recorder captures (never guessed at replay):
//   - a click on something a person can act on is ALWAYS a step, at once (`actsOnSomething`:
//     a link, a button, a field, a label, anything with a role a person presses, a tab
//     stop, a click handler written in the page, a pointer that says "press me", a canvas,
//     a custom element);
//   - any other click is held for a short moment (`QUIET_MS`). When the page CHANGED since
//     the press (its content, its address, a request it sent), the click did something (a
//     widget built from plain boxes, a click beside a menu that closes it) and is recorded,
//     stamped when it was made. When nothing changed, it is dropped.
//   - Escape the same: recorded at once when something that Escape closes is open on the
//     page (`somethingToClose`), otherwise only when the page reacted (also: the focus
//     moved, a field's text changed).
// When in doubt the step is recorded: a step too many can be removed, a missing one fails.
export const QUIET_MS = 400;

const PRESSED_TAGS = new Set(['A', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'LABEL', 'SUMMARY', 'OPTION', 'OPTGROUP', 'AREA', 'CANVAS', 'VIDEO', 'AUDIO', 'OBJECT', 'EMBED', 'IFRAME', 'DIALOG', 'MENU']);
const PRESSED_ROLES = new Set(['button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'combobox', 'textbox', 'searchbox', 'slider', 'spinbutton', 'treeitem', 'gridcell', 'row', 'columnheader', 'listbox', 'menu', 'menubar', 'tree', 'grid', 'tablist', 'scrollbar', 'separator']);
const HANDLER_ATTRIBUTES = ['onclick', 'onmousedown', 'onmouseup', 'onpointerdown', 'onpointerup', 'ondblclick', 'ontouchstart', 'ontouchend'];
// A pointer the page leaves as it is over plain content.
const PLAIN_CURSORS = new Set(['', 'auto', 'default', 'text', 'vertical-text', 'none', 'inherit', 'initial']);

const parentOf = (el) => {
  if (el.parentElement) return el.parentElement;
  const root = typeof el.getRootNode === 'function' ? el.getRootNode() : null;
  return root && root.host ? root.host : null;
};

// Is `el`, or something it sits in, a thing a person acts on? Pure (reads the page).
export function actsOnSomething(el, win = (typeof window !== 'undefined' ? window : null)) {
  if (!el || el.nodeType !== 1) return true;   // not known: recorded
  // Inside a component of the page's own (a shadow tree): what it does cannot be seen from here.
  try { const root = el.getRootNode && el.getRootNode(); if (root && root.host) return true; } catch { return true; }
  try {
    const cursor = win && typeof win.getComputedStyle === 'function' ? String(win.getComputedStyle(el).cursor || '').split(',').pop().trim() : '';
    if (!PLAIN_CURSORS.has(cursor)) return true;
  } catch { /* no style: the rest decides */ }
  for (let node = el, depth = 0; node && depth < 60; node = parentOf(node), depth++) {
    const tag = String(node.tagName || '').toUpperCase();
    if (tag === 'HTML' || tag === 'BODY') break;
    if (PRESSED_TAGS.has(tag) || tag.includes('-')) return true;
    const role = String(node.getAttribute('role') || '').trim().toLowerCase().split(/\s+/)[0];
    if (role && PRESSED_ROLES.has(role)) return true;
    const tab = node.getAttribute('tabindex');
    if (tab != null && tab !== '' && Number(tab) >= 0) return true;
    if (node.isContentEditable === true || /^(|true|plaintext-only)$/i.test(node.getAttribute('contenteditable') ?? 'x')) return true;
    if (node.getAttribute('draggable') === 'true') return true;
    if (HANDLER_ATTRIBUTES.some(a => node.hasAttribute(a))) return true;
  }
  return false;
}

// Is something open on the page that Escape closes (a dialog, a menu, a list of choices, a
// popover, something expanded)? Then the Escape is the person's and is recorded at once.
const OPEN_THINGS = 'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"], [role="menu"], [role="listbox"], [role="tooltip"], [aria-expanded="true"], details[open]';
export function somethingToClose(doc = (typeof document !== 'undefined' ? document : null), isOwn = () => false) {
  if (!doc) return true;
  const shown = (el) => {
    if (isOwn(el)) return false;
    // Where the browser cannot say (no layout), it counts as shown: recorded.
    try { return typeof el.checkVisibility === 'function' ? el.checkVisibility() : true; } catch { return true; }
  };
  try { for (const el of doc.querySelectorAll(OPEN_THINGS)) if (shown(el)) return true; } catch { return true; }
  try { for (const el of doc.querySelectorAll(':popover-open')) if (shown(el)) return true; } catch { /* a browser without popovers */ }
  try { if (doc.fullscreenElement) return true; } catch { /* not known */ }
  return false;
}

// Hears whether the page changed. `isOwn(node)`: the recorder's own things, whose changes
// are not the page's. `noteChange()` is also called from outside (a request the page sent,
// the page being left). `since(t)`: did anything change at or after t?
export class PageChangeWatch {
  constructor({ doc = (typeof document !== 'undefined' ? document : null), isOwn = () => false, now = () => Date.now() } = {}) {
    this.doc = doc; this.isOwn = isOwn; this.now = now;
    this.changedAt = 0; this.focusAt = 0; this.onChange = null;
    this._observer = null; this._off = [];
  }
  start() {
    const doc = this.doc, win = doc && doc.defaultView;
    if (!doc || !win || this._observer) return;
    const MO = win.MutationObserver || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
    if (MO && doc.documentElement) {
      this._observer = new MO((records) => { if (records.some(r => this._isPages(r))) this.noteChange(); });
      this._observer.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
    }
    const on = (target, type, fn, opts = true) => { try { target.addEventListener(type, fn, opts); this._off.push(() => target.removeEventListener(type, fn, opts)); } catch { /* not there */ } };
    const changed = () => this.noteChange();
    for (const type of ['hashchange', 'popstate', 'beforeunload', 'pagehide']) on(win, type, changed);
    for (const type of ['toggle', 'fullscreenchange', 'submit', 'reset', 'change']) on(doc, type, (e) => { if (!this.isOwn(e.target)) this.noteChange(); });
    if (win.navigation && typeof win.navigation.addEventListener === 'function') on(win.navigation, 'navigate', changed, false);
    // The focus moving and a field's text changing: a reaction to a key, not to a click
    // (a click beside a field always takes the focus out of it).
    for (const type of ['focusin', 'focusout', 'input']) on(doc, type, (e) => { if (!this.isOwn(e.target)) { this.focusAt = this.now(); if (this.onChange) this.onChange('focus'); } });
  }
  stop() {
    this._observer?.disconnect(); this._observer = null;
    for (const off of this._off.splice(0)) { try { off(); } catch { /* gone */ } }
  }
  noteChange() { this.changedAt = this.now(); if (this.onChange) this.onChange('page'); }
  since(t, { focus = false } = {}) { return this.changedAt >= t || (focus && this.focusAt >= t); }
  _isPages(record) {
    const t = record.target;
    const el = t && t.nodeType === 1 ? t : t && t.parentElement;
    if (el && this.isOwn(el)) return false;
    if (record.type !== 'childList') return true;
    // Only the recorder's own things were put on or taken off the page (its bar, its outlines).
    const nodes = [...(record.addedNodes || []), ...(record.removedNodes || [])];
    return !nodes.length || nodes.some(n => !(n.nodeType === 1 && this.isOwn(n)));
  }
}
