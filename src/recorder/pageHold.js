// Keeps what is open on the page open while a check is added: going to the recorder's own
// buttons used to close it, so what was open could not be checked.
//
// A page closes a menu, a popover or a tooltip when it hears one of three things, and the
// recorder's own buttons caused all three:
//   1. a press outside it: a press on the recorder's screens is kept from the page;
//   2. the focus leaving it: a press on a recorder's button does not take the focus, and a
//      field of the recorder's that takes it does so without the page being told;
//   3. the pointer leaving it: from `freeze()` until `release()` the page does not hear that
//      the pointer moved off or onto anything. What only the page's CSS (`:hover`) keeps
//      shown is held by its style, and put back.
// `release()` tells the page what it missed (the pointer is no longer there), so nothing is
// left open that the person has left.
// Not possible: something the page takes away after a time and builds anew elsewhere.

const PRESSES = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'touchstart', 'touchend'];
const POINTER = ['mouseout', 'mouseleave', 'pointerout', 'pointerleave', 'mouseover', 'mouseenter', 'pointerover', 'pointerenter', 'mousemove'];
const LEAVES = new Set(POINTER.slice(0, 4));
// Kept inside the recorder's root once its own screens have heard them.
const OWN_ONLY = [...PRESSES.slice(0, 2), 'touchstart', 'click', 'dblclick', 'contextmenu', 'focusin', 'focusout', 'mouseover', 'mouseout', 'pointerover', 'pointerout'];
const CONTROL = 'button, a, input, select, textarea';
const TYPED = 'input:not([type=checkbox]):not([type=radio]):not([type=button]), select, textarea, [contenteditable]';
const PINNED = ['display', 'visibility', 'opacity', 'transform', 'clip-path', 'max-height', 'pointer-events'];
const MAX_WATCHED = 400;
const LOOK_AT_MS = [0, 60, 200, 500, 1000];   // a page fades things out: looked at until it is done

// (`:hover` alone means links only on a page without a doctype.)
const HOVERED = ':hover:not(html)';

const gone = (now) => now.display === 'none' || now.visibility !== 'visible' || Number(now.opacity) === 0 || now['max-height'] === '0px';

export function makePageHold({ isOwn, win = window, doc = document, pointedAt = () => Array.from(doc.querySelectorAll(HOVERED)) }) {
  let root = null, frozen = null;
  const own = (n) => { try { return !!(n && n.nodeType === 1 && isOwn(n)); } catch { return false; } };

  const onPress = (e) => {
    const el = e.target;
    if (!root || !el || !root.contains(el) || !el.closest) return;
    // Not a handle that is dragged: those live on the press itself.
    if (!el.closest(CONTROL)) return;
    if (e.type === 'mousedown' && !el.closest(TYPED)) e.preventDefault();
    e.stopImmediatePropagation();
  };
  const onFocusGone = (e) => { if (root && e.relatedTarget && root.contains(e.relatedTarget) && !own(e.target)) e.stopImmediatePropagation(); };
  const stop = (e) => e.stopPropagation();

  const styleNow = (el) => { const cs = win.getComputedStyle(el); return Object.fromEntries(PINNED.map(p => [p, cs.getPropertyValue(p)])); };
  const look = () => {
    const f = frozen;
    if (!f) return;
    for (const [el, was] of f.watched) {
      if (!el.isConnected || !el.style) continue;
      const now = styleNow(el);
      const changed = PINNED.filter(p => now[p] !== was[p]);
      if (!changed.length) continue;
      if (gone(now) || Number(now.opacity) < Number(was.opacity)) f.hid.add(el);
      const kept = f.pinned.get(el) || { attr: el.hasAttribute('style'), props: new Map() };
      f.pinned.set(el, kept);
      for (const p of changed) {
        if (!kept.props.has(p)) kept.props.set(p, [el.style.getPropertyValue(p), el.style.getPropertyPriority(p)]);
        el.style.setProperty(p, was[p], 'important');
      }
    }
  };
  const onPointer = (e) => {
    if (!frozen || own(e.target)) return;
    if (LEAVES.has(e.type) && frozen.under.includes(e.target) && !frozen.missed.some(m => m.type === e.type && m.target === e.target)) frozen.missed.push(e);
    e.stopImmediatePropagation();
    if (!frozen.looking && LEAVES.has(e.type)) { frozen.looking = true; frozen.timers = LOOK_AT_MS.map(ms => setTimeout(look, ms)); }
  };

  return {
    attach(container) {
      if (root) this.detach();
      root = container;
      for (const t of PRESSES) win.addEventListener(t, onPress, { capture: true, passive: false });
      for (const t of ['focusout', 'blur']) win.addEventListener(t, onFocusGone, true);
      for (const t of OWN_ONLY) root.addEventListener(t, stop);
    },
    detach() {
      this.release();
      for (const t of PRESSES) win.removeEventListener(t, onPress, { capture: true });
      for (const t of ['focusout', 'blur']) win.removeEventListener(t, onFocusGone, true);
      if (root) for (const t of OWN_ONLY) root.removeEventListener(t, stop);
      root = null;
    },
    frozen: () => !!frozen,
    freeze() {
      if (frozen) return;
      const under = pointedAt().filter(el => !own(el) && el !== doc.documentElement && el !== doc.body);
      // The widest part around the pointer that is still small: what a hover shows sits in
      // it or beside the thing pointed at.
      const parts = (el) => el.getElementsByTagName('*').length;
      const area = under.find(el => parts(el) <= MAX_WATCHED);
      const around = area && area.parentElement && area.parentElement !== doc.body && parts(area.parentElement) <= MAX_WATCHED ? area.parentElement : area;
      const watched = new Map();
      if (around) for (const el of [around, ...around.getElementsByTagName('*')]) { const s = styleNow(el); if (s.display !== 'none') watched.set(el, s); }
      frozen = { under, watched, pinned: new Map(), hid: new Set(), missed: [], timers: [], looking: false };
      for (const t of POINTER) win.addEventListener(t, onPointer, true);
    },
    release() {
      const f = frozen;
      if (!f) return;
      frozen = null;
      f.timers.forEach(clearTimeout);
      for (const t of POINTER) win.removeEventListener(t, onPointer, true);
      for (const [el, { attr, props }] of f.pinned) {
        for (const [p, [value, priority]] of props) { if (value) el.style.setProperty(p, value, priority); else el.style.removeProperty(p); }
        if (!attr && !el.getAttribute('style')) el.removeAttribute('style');
      }
      const still = new Set(pointedAt());
      for (const e of f.missed) {
        if (!e.target.isConnected || still.has(e.target)) continue;
        try { e.target.dispatchEvent(new e.constructor(e.type, e)); } catch { /* an odd event */ }
      }
    },
    // What the pointer was on when `el` (null: anything) was shown only by the page's `:hover`:
    // one for each level of a menu inside a menu, the outermost first; [] when nothing was.
    shownByHover(el) {
      if (!frozen) return [];
      const inner = [...frozen.under].reverse();
      const parts = [...frozen.hid].filter(h => !el || h.contains(el)).sort((a, b) => (a.contains(b) ? -1 : b.contains(a) ? 1 : 0));
      const on = parts.map(part => inner.find(u => !part.contains(u) && u !== el)).filter(Boolean);
      return on.filter((u, i) => on.indexOf(u) === i);
    },
  };
}
