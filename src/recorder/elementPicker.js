// "Copy an element": the person points at one element of the page and clicks it, and its
// selectors go to the clipboard, to be pasted into an element on the dashboard (Page
// elements, or a step of a test). Nothing is recorded, and the page never gets the click:
// the button is not pressed, a field is not focused, an open menu stays open (the pointer's
// own movement is left to the page, since a menu that opens on hover needs it).
// One of these runs in every frame of the page; the service worker starts and ends them.
import { resolveClickTarget } from './ActionBuilder.js';

const OWN = '[data-qa-extension="true"], #qa-capture-overlay';
const SWALLOWED = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'touchstart', 'touchend'];
// After the pick the rest of the same press (mouseup, click) still comes: it is not the page's either.
const AFTER_MS = 500;

/** What is under a point, inside open shadow roots too. Also finds a disabled button, which gets no click. */
export function elementAt(x, y, root = document) {
  let el = root.elementFromPoint(x, y);
  while (el && el.shadowRoot) { const inner = el.shadowRoot.elementFromPoint(x, y); if (!inner || inner === el) break; el = inner; }
  return el;
}

/** Starts the pick in this document. Returns { stop }. `onPick(el)`, `onCancel()` are called once at most. */
export function startElementPicker({ doc = document, win = window, colour, onPick, onCancel, at = elementAt, byPerson = (e) => e.isTrusted }) {
  const box = doc.createElement('div');
  box.setAttribute('data-qa-extension', 'true');
  box.style.cssText = `all: initial; position: fixed; display: none; pointer-events: none; z-index: 2147483645; box-sizing: border-box; border: 2px solid ${colour}; border-radius: 4px; box-shadow: 0 0 0 1px #fff;`;
  doc.documentElement.appendChild(box);
  let last = null, done = false, stopped = false;

  const target = (e) => {
    let el = null;
    try { el = at(e.clientX, e.clientY, doc); } catch { el = null; }
    if (!el) el = e.composedPath?.()[0] || e.target;
    if (!el || el.nodeType !== 1 || el === doc.documentElement || (el.closest && el.closest(OWN))) return null;
    // A frame inside this one answers for itself.
    if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') return null;
    return resolveClickTarget(el);
  };
  const draw = () => {
    if (!last || !last.isConnected) { box.style.display = 'none'; return; }
    const r = last.getBoundingClientRect();
    Object.assign(box.style, { display: 'block', left: `${r.left - 2}px`, top: `${r.top - 2}px`, width: `${r.width + 4}px`, height: `${r.height + 4}px` });
  };
  const onMove = (e) => { if (!done) { last = target(e); draw(); } };
  const onLeave = (e) => { if (!e.relatedTarget) { last = null; draw(); } };
  const release = () => { for (const t of SWALLOWED) win.removeEventListener(t, onPress, { capture: true }); };
  const onPress = (e) => {
    // A new press after the end is the page's again (or the next pick's).
    if (stopped && e.type === 'pointerdown') { release(); return; }
    // A press the page or a replay makes by program is not the person's.
    if (e.target?.closest?.(OWN) || !byPerson(e)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    // Taken when the button is let go: by then the browser counts it as the person's own
    // act, which writing to the clipboard needs. (Enter on a button comes as a click alone: it has no place.)
    if (done || e.type !== 'pointerup' || (e.button ?? 0) !== 0) return;
    const el = target(e);
    if (!el) return;
    done = true; last = el; draw();
    onPick(el);
  };
  const onKey = (e) => {
    if (e.key !== 'Escape' || done) return;
    e.preventDefault(); e.stopImmediatePropagation();
    done = true; onCancel();
  };
  win.addEventListener('pointermove', onMove, true);
  win.addEventListener('mouseout', onLeave, true);
  win.addEventListener('scroll', draw, true);
  win.addEventListener('keydown', onKey, true);
  for (const t of SWALLOWED) win.addEventListener(t, onPress, { capture: true, passive: false });

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      const picked = done;
      done = true;
      box.remove();
      win.removeEventListener('pointermove', onMove, true);
      win.removeEventListener('mouseout', onLeave, true);
      win.removeEventListener('scroll', draw, true);
      win.removeEventListener('keydown', onKey, true);
      setTimeout(release, picked ? AFTER_MS : 0);
    },
  };
}
