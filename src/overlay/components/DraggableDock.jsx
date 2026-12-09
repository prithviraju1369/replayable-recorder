import { useEffect, useRef, useState } from 'react';
import { coversPageControl } from '../pageControls.js';

// Fixed-position column that holds the toolbar and whatever hangs under it (the check
// prompt bar). It docks to the top-right until the user drags it by the handle the child
// renders; the position is clamped to the viewport, reported through `onMoved` so the
// content script can remember it, and a double-click on the handle snaps it back.
const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));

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

  // Docked, it steps aside by itself when it would sit on something of the page a person
  // clicks: a shop's basket and an account menu live in the top right corner, exactly
  // where the toolbar docks (a reviewer's click on a basket landed on the toolbar,
  // 2026-11-28). It tries the top right, the top middle and the top left, and stays put
  // when none is free. Looked at when a page is shown, not while the person is using it.
  const [aside, setAside] = useState(null);   // null (top right) | 'middle' | 'left'
  const href = typeof location !== 'undefined' ? location.href : '';
  useEffect(() => {
    if (pos) { setAside(null); return undefined; }
    const look = () => {
      const el = ref.current;
      const bar = el && el.firstElementChild;
      if (!el || !bar || el.matches(':hover') || typeof document.elementsFromPoint !== 'function') return;
      const w = bar.getBoundingClientRect().width, h = Math.min(bar.getBoundingClientRect().height || 44, 56);
      if (!w) return;
      const lefts = { right: window.innerWidth - w - 12, middle: Math.round((window.innerWidth - w) / 2), left: 12 };
      // What counts as "something a person clicks" is pageControls.js: also a bare <a> or
      // <div> that the page made pressable (the hand pointer), which a shop's basket was.
      const covers = (left) => coversPageControl({ left, top: 12, width: w, height: h }, { cols: [0.03, 0.14, 0.25, 0.38, 0.5, 0.62, 0.75, 0.86, 0.97] });
      // Where it is now stays when that is free: it moves only when it is in the way.
      const now = aside || 'right';
      if (!covers(lefts[now])) return;
      const free = ['right', 'middle', 'left'].find(spot => !covers(lefts[spot]));
      if (free) setAside(free === 'right' ? null : free);
    };
    const soon = setTimeout(look, 700), later = setTimeout(look, 2500);   // a page fills in after it is shown
    // A page that is scrolled brings other things under the toolbar: looked at again once the scrolling rests.
    let rest = null;
    const onScroll = () => { clearTimeout(rest); rest = setTimeout(look, 500); };
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => { clearTimeout(soon); clearTimeout(later); clearTimeout(rest); window.removeEventListener('scroll', onScroll, { capture: true }); };
  }, [pos, href, aside]);

  const place = pos
    ? { left: `${pos.x}px`, top: `${pos.y}px`, alignItems: 'flex-start' }
    : aside === 'middle' ? { top: '12px', left: '50%', transform: 'translateX(-50%)', alignItems: 'center' }
      : aside === 'left' ? { top: '12px', left: '12px', alignItems: 'flex-start' }
        : { top: '12px', right: '12px', alignItems: 'flex-end' };

  return (
    <div ref={ref} data-qa-dock="toolbar" style={{ position: 'fixed', zIndex: 2147483647, pointerEvents: 'auto', display: 'flex', flexDirection: 'column', ...place }}>
      {children({ onHandlePointerDown, onHandleDoubleClick, docked: !pos })}
    </div>
  );
}
