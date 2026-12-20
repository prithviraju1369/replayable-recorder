// Where the design checks panel is drawn: where the person put it, as far as the window
// allows. The window may be a phone's width (a phone design is checked at the phone's
// size), so the panel is never wider than the window, never hangs over its edge, and ends
// above the recorder's toolbar when the two would lie on each other: the panel's own
// button ("Check the N ticked") is at its bottom, which is where the toolbar rests.
//   position { x, y }   where the person dragged it (or the default)
//   win { w, h }        the window
//   dock { left, top, right, bottom } | null   the toolbar's box
// → { left, top, width, maxHeight }
const M = 8, MIN_HEIGHT = 200;
export function panelPlace(position, win, dock = null) {
  const width = Math.max(240, Math.min(400, win.w - 2 * M));
  let maxHeight = Math.max(MIN_HEIGHT, Math.min(Math.round(win.h * 0.82), win.h - 2 * M));
  const left = Math.min(Math.max(position.x, M), Math.max(M, win.w - width - M));
  let top = Math.min(Math.max(position.y, M), Math.max(M, win.h - maxHeight - M));
  if (dock && dock.left < left + width && dock.right > left) {
    if (dock.top > win.h / 2) {
      // The toolbar is low: the panel ends above it, starting higher when it has to.
      if (dock.top - M - top < MIN_HEIGHT) top = Math.max(M, dock.top - M - MIN_HEIGHT);
      maxHeight = Math.max(MIN_HEIGHT, Math.min(maxHeight, dock.top - M - top));
    } else if (dock.bottom + M > top) {
      // The toolbar is at the top: the panel starts under it.
      top = dock.bottom + M;
      maxHeight = Math.max(MIN_HEIGHT, Math.min(maxHeight, win.h - top - M));
    }
  }
  return { left, top, width, maxHeight };
}
