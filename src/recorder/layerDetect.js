// Whether an element sits in a layer drawn over the page: a dialog, a banner, an overlay.
// Used as a hint on copied steps (`inLayer`, services/stepClipboard.js): a step in such a
// layer is often one that appears only sometimes (a cookie banner on the first visit, a
// newsletter prompt), so the dashboard pre-ticks "Only if shown" when it is pasted.
//
// Decided by STRUCTURE only, never by wording: the role and modal attributes, the native
// <dialog>, a fixed / sticky ancestor covering a large part of the viewport (or spanning
// its width at the top or bottom, as banners do), and the root elements of common consent
// managers, which are recognised by their element ids and classes, not their text.
const CONSENT_ROOTS = [
  '#onetrust-banner-sdk', '#onetrust-consent-sdk', '#CybotCookiebotDialog', '#usercentrics-root', '#didomi-host',
  '#truste-consent-track', '#cmpbox', '#qc-cmp2-container', '.qc-cmp2-container', '.fc-consent-root',
  '[id^="sp_message_container"]', '#cookiescript_injected', '#iubenda-cs-banner', '.cky-consent-container',
  '#cookie-law-info-bar', '#cmplz-cookiebanner-container', '.cmplz-cookiebanner', '#termly-code-snippet-support',
];
const CONSENT_SELECTOR = CONSENT_ROOTS.join(',');
const LARGE_AREA = 0.25;   // of the viewport
const WIDE = 0.9;          // a bar across the viewport
const EDGE_PX = 4;         // "at the top / bottom" allows a small gap
const MAX_DEPTH = 40;

function parentOf(el) {
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode?.();
  return root && root.host ? root.host : null; // out of a shadow root, to its host
}

export function isInLayer(el, win = (typeof window !== 'undefined' ? window : null)) {
  if (!el || !win || el.nodeType !== 1) return false;
  const vw = win.innerWidth || 0, vh = win.innerHeight || 0;
  let node = el;
  for (let depth = 0; node && node.nodeType === 1 && depth < MAX_DEPTH; depth++, node = parentOf(node)) {
    const tag = node.tagName;
    if (tag === 'BODY' || tag === 'HTML') return false;
    const role = (node.getAttribute('role') || '').toLowerCase();
    if (role === 'dialog' || role === 'alertdialog') return true;
    if (node.getAttribute('aria-modal') === 'true') return true;
    if (tag === 'DIALOG' && node.hasAttribute('open')) return true;
    try { if (node.matches(CONSENT_SELECTOR)) return true; } catch { /* a selector the engine does not know */ }
    let pos = '';
    try { pos = win.getComputedStyle(node).position; } catch { pos = ''; }
    if ((pos === 'fixed' || pos === 'sticky') && vw && vh) {
      const r = node.getBoundingClientRect();
      const w = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0));
      const h = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
      if (w * h >= LARGE_AREA * vw * vh) return true;
      // A banner: across the viewport, against its top or bottom edge. A sticky page
      // header also spans the width at the top, but only while it is fixed in place: a
      // sticky element is part of the page's flow, so it counts only when fixed.
      if (pos === 'fixed' && w >= WIDE * vw && h > 0 && (r.top <= EDGE_PX || r.bottom >= vh - EDGE_PX)) {
        // A site header (role banner / <header> / <nav>) is the page, not a layer over it.
        if (tag === 'HEADER' || tag === 'NAV' || role === 'banner' || role === 'navigation') continue;
        return true;
      }
    }
  }
  return false;
}
