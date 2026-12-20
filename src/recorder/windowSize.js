// Whether the window's size changed in the way a test should repeat. A responsive page is
// another page at another WIDTH, so:
//   - the height alone is not a change (a toolbar, the developer tools at the bottom);
//   - zooming is not a change: the page is given fewer CSS pixels, but the number of device
//     pixels across the window (`across` = innerWidth × devicePixelRatio) stays the same.
// A window dragged narrower and the browser's device toolbar switched to a phone both are.
// Sizes: { width, height, across }.
export function sizeOf(win) {
  return { width: win.innerWidth, height: win.innerHeight, across: Math.round(win.innerWidth * (win.devicePixelRatio || 1)) };
}
export function sizeChanged(before, now) {
  if (!before || !now) return false;
  if (Math.abs(now.width - before.width) < 2) return false;
  return Math.abs(now.across - before.across) > Math.max(2, before.across * 0.01);
}
