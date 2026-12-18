// Is this something of the PAGE that a person presses? Used to keep the recorder's own
// pieces (the toolbar, its notes) off such things.
//
// A link, a button and a field are plain. Many sites also build what is pressed from a
// bare <a> or <div> with a handler the page's code attached (a shop's basket icon was an
// <a> with no address: the toolbar sat on it, usability review 2026-12-06). Those give
// themselves away by the hand the pointer turns into over them.
const OWN = '#qa-capture-overlay, [data-qa-extension], [data-qa-dock]';
const CONTROL = 'a[href], button, input, select, textarea, summary, label, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="checkbox"], [role="switch"], [onclick], [tabindex]:not([tabindex="-1"])';

export function isOwn(el) { try { return !!(el && el.closest && el.closest(OWN)); } catch { return false; } }

export function isPageControl(el) {
  if (!el || el.nodeType !== 1 || isOwn(el)) return false;
  try { if (el.closest(CONTROL)) return true; } catch { /* an odd element */ }
  try { return getComputedStyle(el).cursor === 'pointer'; } catch { return false; }
}

// Does the box { left, top, width, height } (window coordinates) lie on something of the
// page that is pressed? Looked at on a grid of points; only what is ON TOP at a point
// counts (the first element there that is not the recorder's own).
// `counts(el)`: a further test a control must pass to count (the toolbar: see staysPut).
export function coversPageControl(box, opts = {}) { return controlsUnder(box, opts).length > 0; }

// The things of the page that are pressed and lie under the box, each once.
export function controlsUnder(box, { cols = [0.04, 0.25, 0.5, 0.75, 0.96], rows = [0.25, 0.75], doc = typeof document !== 'undefined' ? document : null, counts = null } = {}) {
  const found = [];
  if (!doc || typeof doc.elementsFromPoint !== 'function' || !box || !(box.width > 0)) return found;
  for (const fx of cols) for (const fy of rows) {
    let under = [];
    try { under = doc.elementsFromPoint(box.left + box.width * fx, box.top + box.height * fy) || []; } catch { under = []; }
    const top = under.find(e => !isOwn(e));
    if (top && !found.includes(top) && isPageControl(top) && (!counts || counts(top))) found.push(top);
  }
  return found;
}

const up = (e) => e.parentElement || (e.getRootNode && e.getRootNode().host) || null;

// The part of the page this thing is pinned to the window with (a header that follows, a
// cookie bar, a chat bubble, a menu bar at the bottom): the nearest piece that is `fixed`
// or `sticky`, or null when it scrolls with the page.
export function pinnedRoot(el) {
  try {
    for (let e = el; e && e.nodeType === 1; e = up(e)) {
      const pos = getComputedStyle(e).position;
      if (pos === 'fixed' || pos === 'sticky') return e;
    }
  } catch { /* an odd element: as if it scrolls */ }
  return null;
}

// Does this thing of the page stay where it is on the window? Pinned things do, and so
// does everything on a page that does not scroll at all (a sign-in page that fits the
// window). What scrolls is not in the toolbar's way for long: the person scrolls a little
// and it is free. Only what stays put makes the toolbar step aside: when everything that
// can be pressed counted, the toolbar hopped to a corner at the end of every long page
// and lay on the search box of a short one (independent review, 2026-12-18).
export function staysPut(el, doc = typeof document !== 'undefined' ? document : null) {
  if (pinnedRoot(el)) return true;
  try {
    for (let e = up(el); e && e.nodeType === 1; e = up(e)) {
      if (e.scrollHeight - e.clientHeight > 4 && /(auto|scroll|overlay)/.test(getComputedStyle(e).overflowY)) return false;
    }
    const se = doc.scrollingElement || doc.documentElement;
    return !(se.scrollHeight - se.clientHeight > 4);
  } catch { return false; }
}
