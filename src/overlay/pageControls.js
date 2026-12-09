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
export function coversPageControl(box, { cols = [0.04, 0.25, 0.5, 0.75, 0.96], rows = [0.25, 0.75], doc = typeof document !== 'undefined' ? document : null } = {}) {
  if (!doc || typeof doc.elementsFromPoint !== 'function' || !box || !(box.width > 0)) return false;
  for (const fx of cols) for (const fy of rows) {
    let under = [];
    try { under = doc.elementsFromPoint(box.left + box.width * fx, box.top + box.height * fy) || []; } catch { under = []; }
    const top = under.find(e => !isOwn(e));
    if (top && isPageControl(top)) return true;
  }
  return false;
}
