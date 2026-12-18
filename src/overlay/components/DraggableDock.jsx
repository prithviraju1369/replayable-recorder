import { useEffect, useRef, useState } from 'react';
import { controlsUnder, pinnedRoot, staysPut } from '../pageControls.js';

// Fixed-position column that holds the toolbar and whatever hangs under it (the check
// prompt bar). It docks at the bottom, in the middle, until the user drags it by the handle the child
// renders; the position is clamped to the viewport, reported through `onMoved` so the
// content script can remember it, and a double-click on the handle snaps it back.
const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));

// Where the docked toolbar may rest, in the order they are tried. The first is its place.
export const SPOTS = ['bottom-middle', 'bottom-left', 'bottom-right', 'top-right', 'top-middle', 'top-left'];
const EDGE = 12;
// The corner of a toolbar of w x h resting at `spot` in a window of W x H.
export function spotBox(spot, w, h, W, H) {
  const left = spot.endsWith('middle') ? Math.round((W - w) / 2) : spot.endsWith('left') ? EDGE : W - w - EDGE;
  return { left, top: spot.startsWith('bottom') ? H - h - EDGE : EDGE };
}

export default function DraggableDock({ position, onMoved, children }) {
  const ref = useRef(null);
  const [pos, setPos] = useState(position || null);
  const drag = useRef(null);

  useEffect(() => { setPos(position || null); }, [position?.x, position?.y]);

  // Keep it on screen when the window shrinks.
  useEffect(() => {
    const onResize = () => {
      if (!pos || !ref.current) return;
      const r = ref.current.getBoundingClientRect();
      const next = { x: clamp(pos.x, 0, Math.max(0, window.innerWidth - r.width)), y: clamp(pos.y, 0, Math.max(0, window.innerHeight - r.height)) };
      if (next.x !== pos.x || next.y !== pos.y) { setPos(next); onMoved?.(next); }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [pos, onMoved]);

  const onHandlePointerDown = (e) => {
    if (e.button !== 0 || !ref.current) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = ref.current.getBoundingClientRect();
    drag.current = { dx: e.clientX - rect.left, dy: e.clientY - rect.top, w: rect.width, h: rect.height, moved: false };
    const move = (ev) => {
      const d = drag.current; if (!d) return;
      d.moved = true;
      setPos({ x: clamp(ev.clientX - d.dx, 0, Math.max(0, window.innerWidth - d.w)), y: clamp(ev.clientY - d.dy, 0, Math.max(0, window.innerHeight - d.h)) });
    };
    const up = (ev) => {
      document.removeEventListener('pointermove', move, true);
      document.removeEventListener('pointerup', up, true);
      ev.stopPropagation();
      const d = drag.current; drag.current = null;
      if (d?.moved && ref.current) { const r = ref.current.getBoundingClientRect(); onMoved?.({ x: r.left, y: r.top }); }
    };
    document.addEventListener('pointermove', move, true);
    document.addEventListener('pointerup', up, true);
  };
  const onHandleDoubleClick = () => { setPos(null); onMoved?.(null); };

  // Docked, it rests at the bottom of the window, in the middle. A site keeps what a
  // person presses most at the top: its menu, its search, the account, the basket; the
  // toolbar docked top right sat exactly on a shop's basket until it had looked and moved
  // (independent review, 2026-12-18; the owner: "we should be in the background").
  //
  // It steps aside by itself only for something a person clicks that STAYS there
  // (pageControls.js staysPut: a cookie bar's buttons, a menu bar at the bottom, a chat
  // bubble; not what scrolls past). First it rises to just above that bar, still in the
  // middle; then the bottom left and right are tried, then the three places at the top;
  // it stays put when none is free. Its own place is taken again as soon as that is free
  // (the cookie bar was answered). At the very end of a page, where its last links cannot
  // be scrolled away, it takes a free corner at the bottom until the person scrolls up.
  // Looked at when a page is shown, when scrolling rests,
  // after a click on the page and when the window changes size; not while the pointer is
  // on it.
  const [aside, setAside] = useState(null);   // null (bottom middle) | { spot, lift }
  const href = typeof location !== 'undefined' ? location.href : '';
  useEffect(() => {
    if (pos) { setAside(null); return undefined; }
    const look = () => {
      const el = ref.current;
      const bar = el && el.firstElementChild;
      if (!el || !bar || el.matches(':hover') || typeof document.elementsFromPoint !== 'function') return;
      const w = bar.getBoundingClientRect().width, h = Math.min(bar.getBoundingClientRect().height || 44, 56);
      if (!w) return;
      const W = window.innerWidth, H = window.innerHeight;
      // What counts as "something a person clicks" is pageControls.js: also a bare <a> or
      // <div> that the page made pressable (the hand pointer), which a shop's basket was.
      // Looked at every 24 px or so: a link of a menu bar is narrower than the gaps of a
      // coarse grid.
      const steps = Math.max(5, Math.round(w / 24));
      const cols = Array.from({ length: steps + 1 }, (_, i) => 0.02 + 0.96 * (i / steps));
      // At the very end of a page its last links and fields cannot be scrolled out from
      // under a toolbar at the bottom: there they count too, for the places at the bottom.
      const se = document.scrollingElement || document.documentElement;
      const range = se.scrollHeight - se.clientHeight;
      const atEnd = range > 4 && range - se.scrollTop < h + 24;
      const under = (spot, lift = 0, end = atEnd) => { const b = spotBox(spot, w, h, W, H); return controlsUnder({ left: b.left, top: b.top - lift, width: w, height: h }, { cols, rows: [0.15, 0.5, 0.85], counts: (e) => staysPut(e) || (end && spot.startsWith('bottom')) }); };
      const set = (next) => { if ((next?.spot || null) !== (aside?.spot || null) || (next?.lift || 0) !== (aside?.lift || 0)) setAside(next); };
      const home = under(SPOTS[0]);
      if (!home.length) { set(null); return; }
      // Just above the bar that is in the way, when that is not far up and is free.
      const tops = home.map(pinnedRoot).filter(Boolean).map(r => r.getBoundingClientRect().top);
      const lift = tops.length ? Math.ceil(H - Math.min(...tops)) : 0;
      // (Above a bar it stays also at the end of the page: one place a page, not a hop.)
      if (lift > 0 && lift < H * 0.4 && !under(SPOTS[0], lift, false).length) { set({ spot: SPOTS[0], lift }); return; }
      // In the way only because the page is at its end: a corner at the bottom, never the
      // top (it comes back to the middle when the person scrolls up again).
      const free = (home.some(staysPut) ? SPOTS.slice(1) : SPOTS.slice(1, 3)).find(spot => !under(spot).length);
      if (free) set({ spot: free, lift: 0 });
    };
    const soon = setTimeout(look, 700), later = setTimeout(look, 2500);   // a page fills in after it is shown
    // Scrolling, a click (a cookie bar is answered, a menu opens) and a new window size
    // change what lies under the toolbar: looked at again once things rest.
    let rest = null;
    const again = () => { clearTimeout(rest); rest = setTimeout(look, 600); };
    window.addEventListener('scroll', again, { capture: true, passive: true });
    window.addEventListener('click', again, { capture: true, passive: true });
    window.addEventListener('resize', again, { passive: true });
    return () => { clearTimeout(soon); clearTimeout(later); clearTimeout(rest); window.removeEventListener('scroll', again, { capture: true }); window.removeEventListener('click', again, { capture: true }); window.removeEventListener('resize', again); };
  }, [pos, href, aside]);

  const spot = aside?.spot || SPOTS[0];
  // Low on the window, what belongs to the toolbar (its menu, its tips, the line that says
  // what to click) opens above it instead of falling off the window.
  const low = pos ? (typeof window !== 'undefined' && pos.y > window.innerHeight / 2) : spot.startsWith('bottom');
  const place = pos
    ? { left: `${pos.x}px`, top: `${pos.y}px`, alignItems: 'flex-start' }
    : {
      ...(spot.startsWith('bottom') ? { bottom: `${EDGE + (aside?.lift || 0)}px`, flexDirection: 'column-reverse' } : { top: `${EDGE}px` }),
      ...(spot.endsWith('middle') ? { left: '50%', transform: 'translateX(-50%)', alignItems: 'center' } : spot.endsWith('left') ? { left: `${EDGE}px`, alignItems: 'flex-start' } : { right: `${EDGE}px`, alignItems: 'flex-end' }),
    };

  return (
    <div ref={ref} data-qa-dock="toolbar" data-spot={pos ? 'moved' : spot} data-lift={aside?.lift || 0} style={{ position: 'fixed', zIndex: 2147483647, pointerEvents: 'auto', display: 'flex', flexDirection: 'column', ...place }}>
      {children({ onHandlePointerDown, onHandleDoubleClick, docked: !pos, low })}
    </div>
  );
}
