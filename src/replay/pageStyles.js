// MIRRORED FILE: byte-for-byte the same in replayable/runner/src/engine/ and
// replayable-recorder/src/replay/ (mirrors.test.js in both repos compares them
// when the sibling repo is checked out). Change both copies together.
// Reads the computed styles a design check compares. The runner serialises this function
// into the page (elementHandle.evaluate(readElementStyles)), so it must be self-contained;
// the extension's in-browser replay calls it directly. One reader for both, so a design
// check gives the same verdict on either path.
//  - colours come back as { r, g, b, a } in 0..1 whatever form the browser serialises them
//    in: rgb()/rgba() (comma or space syntax), color(srgb …), hex, and anything else
//    (lab, oklch, display-p3, named) through a canvas; a colour that cannot be read is
//    { raw } so the comparison reports it instead of silently skipping it;
//  - `line-height: normal` is the string 'normal', not NaN: it is not a number of pixels;
//  - border width/colour are the top edge's; radii are per corner (a percentage is
//    resolved against the box); `gap` is the one along the flex direction.
export function readElementStyles(el) {
  const cs = getComputedStyle(el);
  const rect = el.getBoundingClientRect();
  const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
  const clamp01 = (n) => Math.min(1, Math.max(0, n));
  const channel = (t) => /%$/.test(t) ? clamp01(parseFloat(t) / 100) : clamp01(parseFloat(t) / 255);
  const alpha = (t) => t == null ? 1 : /%$/.test(t) ? clamp01(parseFloat(t) / 100) : clamp01(parseFloat(t));
  const parseColor = (value) => {
    const str = String(value == null ? '' : value).trim().toLowerCase();
    if (!str) return null;
    if (str === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
    let m = str.match(/^rgba?\(\s*([\d.+-]+%?)[\s,]+([\d.+-]+%?)[\s,]+([\d.+-]+%?)(?:\s*[,/]\s*([\d.+-]+%?))?\s*\)$/);
    if (m) return { r: channel(m[1]), g: channel(m[2]), b: channel(m[3]), a: alpha(m[4]) };
    m = str.match(/^color\(\s*srgb\s+([\d.+-]+%?)\s+([\d.+-]+%?)\s+([\d.+-]+%?)(?:\s*\/\s*([\d.+-]+%?))?\s*\)$/);
    if (m) { const f = (t) => /%$/.test(t) ? clamp01(parseFloat(t) / 100) : clamp01(parseFloat(t)); return { r: f(m[1]), g: f(m[2]), b: f(m[3]), a: alpha(m[4]) }; }
    m = str.match(/^#([0-9a-f]{3,8})$/);
    if (m && [3, 4, 6, 8].includes(m[1].length)) {
      const h = m[1].length <= 4 ? m[1].split('').map(c => c + c).join('') : m[1];
      return { r: parseInt(h.slice(0, 2), 16) / 255, g: parseInt(h.slice(2, 4), 16) / 255, b: parseInt(h.slice(4, 6), 16) / 255, a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1 };
    }
    // Everything else: let the browser paint it and read the pixel back (sRGB).
    try {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        // An unparseable value leaves fillStyle untouched; two different sentinels tell
        // "invalid" from "happens to be the sentinel colour".
        ctx.fillStyle = '#010203'; ctx.fillStyle = str; const first = ctx.fillStyle;
        ctx.fillStyle = '#040506'; ctx.fillStyle = str; const second = ctx.fillStyle;
        if (!(first === '#010203' && second === '#040506')) {
          ctx.clearRect(0, 0, 1, 1); ctx.fillRect(0, 0, 1, 1);
          const d = ctx.getImageData(0, 0, 1, 1).data;
          return { r: d[0] / 255, g: d[1] / 255, b: d[2] / 255, a: d[3] / 255 };
        }
      }
    } catch { /* no canvas (jsdom) */ }
    return { raw: String(value) };
  };
  const radius = (v) => {
    const first = String(v || '').trim().split(/\s+/)[0];
    if (/%$/.test(first)) return Math.round(Math.min(rect.width, rect.height) * parseFloat(first)) / 100;
    return num(first) ?? 0;
  };
  const column = /^column/.test(cs.flexDirection || '');
  const gap = num(column ? cs.rowGap : cs.columnGap) ?? num(cs.gap) ?? 0;
  const lineHeight = /px$/.test(String(cs.lineHeight).trim()) ? parseFloat(cs.lineHeight) : 'normal';
  return {
    // Layout (informational)
    width: rect.width,
    height: rect.height,
    paddingLeft: num(cs.paddingLeft), paddingRight: num(cs.paddingRight),
    paddingTop: num(cs.paddingTop), paddingBottom: num(cs.paddingBottom),
    gap,
    // Typography
    fontSize: num(cs.fontSize),
    fontFamily: String(cs.fontFamily || '').split(',')[0].replace(/['"]/g, '').trim(),
    fontWeight: cs.fontWeight === 'normal' ? 400 : cs.fontWeight === 'bold' ? 700 : parseInt(cs.fontWeight, 10),
    fontStyle: cs.fontStyle,
    lineHeight,
    letterSpacing: num(cs.letterSpacing) ?? 0,
    textAlign: cs.textAlign,
    textDecoration: cs.textDecorationLine || String(cs.textDecoration || '').split(' ')[0] || 'none',
    textTransform: cs.textTransform,
    // Colours
    color: parseColor(cs.color),
    backgroundColor: parseColor(cs.backgroundColor),
    opacity: num(cs.opacity),
    // Border
    borderWidth: num(cs.borderTopWidth) ?? 0,
    borderColor: parseColor(cs.borderTopColor),
    borderRadius: radius(cs.borderTopLeftRadius),
    borderTopLeftRadius: radius(cs.borderTopLeftRadius),
    borderTopRightRadius: radius(cs.borderTopRightRadius),
    borderBottomRightRadius: radius(cs.borderBottomRightRadius),
    borderBottomLeftRadius: radius(cs.borderBottomLeftRadius),
  };
}
