// Registers Inter for the in-page overlay, once per page, without touching the host page.
//
// The bytes come from the service worker (GET_OVERLAY_FONT): a content script cannot read a
// file of the extension that is not web-accessible, and listing the font as web-accessible
// would let every site probe for the extension. A FontFace built from bytes makes no
// request, so the page's CSP `font-src` does not apply. The family name is our own
// (OVERLAY_FONT_FAMILY), so the page's text never changes and the overlay never picks up
// a page's own "Inter". Any failure leaves the overlay on the system font stack.
import { OVERLAY_FONT_FAMILY } from '../design/ui.js';

let pending = null;

export function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function loadOverlayFont({ doc = globalThis.document, chromeApi = globalThis.chrome, FontFaceCtor = globalThis.FontFace } = {}) {
  if (pending) return pending;
  pending = (async () => {
    try {
      if (!doc?.fonts || typeof FontFaceCtor !== 'function' || !chromeApi?.runtime?.sendMessage) return false;
      for (const f of doc.fonts) if (f.family === OVERLAY_FONT_FAMILY || f.family === `"${OVERLAY_FONT_FAMILY}"`) return true;
      const r = await chromeApi.runtime.sendMessage({ type: 'GET_OVERLAY_FONT' });
      if (!r?.data) return false;
      const face = new FontFaceCtor(OVERLAY_FONT_FAMILY, base64ToBytes(r.data).buffer, { weight: '100 900', style: 'normal', display: 'swap' });
      await face.load();
      doc.fonts.add(face);
      return true;
    } catch {
      return false;
    }
  })();
  return pending;
}

// Tests only.
export function _resetOverlayFont() { pending = null; }
