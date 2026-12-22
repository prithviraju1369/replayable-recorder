// The small cards of "+ Add check" (ThingCard, ValuesCard, PageCard): what they share. A
// card opens BESIDE what was clicked, takes the room of a few lines and holds at most four
// suggestions; everything else about a check is said later, on the test's page.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { T, alpha, chrome, fontStack, radius, font, darkSurface, chromeBtn } from '../../design/ui.js';

export const CARD_WIDTH = 300;

// Where the card sits: beside what was clicked, and never on a value the person is likely
// to click next (`avoid`: the other values like it, a list's other items). The first of
// these places that covers none of them: to its right, to its left, under it, over it,
// then the window's corners. `anchor` and `avoid`: { left, top, right, bottom } on screen.
// Also kept off, when a place allows it: the recorder's own toolbar (`keepOff`: it lies
// over a card and hid the card's lines once it had been dragged there) and the things of
// the page a person presses (`controls`: a card sat on "Checkout", the next thing to
// press). What was clicked is never covered; of the rest, the place that covers least.
// `item`: the whole row or product the clicked thing sits in ({ left, top, right, bottom }).
// A card that opened under a product's name hid that product's price and its button, the
// very things its last line asks the person to click next (usability review, 2026-12-06).
// With it, places beside and under the WHOLE item are tried too, and a coarse grid of the
// window, so that the place that covers fewest of the likely next clicks is found even on
// a page packed with them. The caller puts the rest of the item (its price, its button)
// in `avoid` with the values like the clicked one.
const hits = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
const GAP = 12, EDGE = 8, TOP0 = 60, GRID = 22;
const windowOf = (viewport) => ({ vw: viewport ? viewport.width : typeof window !== 'undefined' ? window.innerWidth : 1280, vh: viewport ? viewport.height : typeof window !== 'undefined' ? window.innerHeight : 800 });
// What a place costs. On a page packed with things to press (a shop's list with two products
// beside each other) no place is free: the card then takes the one that covers the LEAST of
// what a person may click next, weighed by what it is and by how much of it is covered
// (third review round, 2026-12-07: a card still lay on the neighbouring product's button).
//   1000  on what was clicked
//    200  on the recorder's toolbar
//     10  for each likely next click (`avoid`: the rest of the clicked item, and the things
//         of its kind: the other prices of the list)
//      3  for each button or link of the page in view (`controls`)
// each of the last two in full only when the thing is wholly covered. A small thing (a
// price, a button) that is touched at all is hard to hit: a third for touching it, the rest
// by the share of it under the card. A big thing (a product's picture) of which most stays
// free can still be pressed: only the share that is covered. And a little for being far
// from what was clicked.
export const COST = { clicked: 1000, toolbar: 200, next: 10, control: 3 };
// How far away costs as much as 1: what a place covers decides, how near it is only between places that cover about the same.
const FAR = 300;
// What is left of a thing must be at least this (px²), and more than half of it, to still be easy to press.
const ROOM_LEFT = 5000;
const coveredShare = (box, r) => {
  const w = Math.min(box.right, r.right) - Math.max(box.left, r.left), h = Math.min(box.bottom, r.bottom) - Math.max(box.top, r.top);
  if (w <= 0 || h <= 0) return 0;
  const area = (r.right - r.left) * (r.bottom - r.top);
  if (!(area > 0)) return 1;
  const c = Math.min(1, (w * h) / area);
  return c < 0.5 && (1 - c) * area >= ROOM_LEFT ? c : 1 / 3 + (2 / 3) * c;
};
const weigh = (box, rects, each) => { let sum = 0; for (const r of rects) if (r) sum += each * coveredShare(box, r); return sum; };
export function placeCost(spot, anchor, height = 300, avoid = [], width = CARD_WIDTH, { controls = [], keepOff = [] } = {}) {
  const box = { left: spot.left, top: spot.top, right: spot.left + width, bottom: spot.top + height };
  // Of places that cover the same, the one nearest to what was clicked: a card for the
  // basket in the top right corner opened in the far left corner.
  const far = anchor ? Math.hypot((box.left + box.right) / 2 - (anchor.left + anchor.right) / 2, (box.top + box.bottom) / 2 - (anchor.top + anchor.bottom) / 2) / FAR : 0;
  return (anchor && hits(box, anchor) ? COST.clicked : 0) + keepOff.filter(r => r && hits(box, r)).length * COST.toolbar + weigh(box, avoid, COST.next) + weigh(box, controls, COST.control) + far;
}
export function cardPlace(anchor, height = 300, avoid = [], width = CARD_WIDTH, { controls = [], keepOff = [], viewport = null, item = null } = {}) {
  const { vw, vh } = windowOf(viewport);
  const gap = GAP, edge = EDGE, top0 = TOP0;
  const clampTop = (t) => Math.max(top0, Math.min(Math.max(top0, vh - height - edge), t));
  const clampLeft = (l) => Math.max(edge, Math.min(vw - width - edge, l));
  const corners = [{ left: vw - width - 12, top: top0 + 4 }, { left: 12, top: top0 + 4 }, { left: vw - width - 12, top: clampTop(vh) }, { left: 12, top: clampTop(vh) }];
  const costOf = (spot) => placeCost(spot, anchor, height, avoid, width, { controls, keepOff });
  // With nothing clicked ("The whole page"): the corner that covers least.
  const pick = (spots) => {
    let best = null, bestCost = Infinity;
    for (const spot of spots) {
      const cost = costOf(spot);
      if (cost < bestCost) { best = spot; bestCost = cost; }
    }
    return best;
  };
  if (!anchor) return pick(corners) || corners[0];
  const mid = clampLeft((anchor.left + anchor.right) / 2 - width / 2);
  // Beside a box: to its right, to its left, under it, over it, each at more than one height or side.
  const beside = (box) => [
    box.right + gap + width <= vw - edge ? { left: box.right + gap, top: clampTop(box.top - 8) } : null,
    box.left - gap - width >= edge ? { left: box.left - gap - width, top: clampTop(box.top - 8) } : null,
    box.bottom + gap + height <= vh - edge ? { left: clampLeft(box.left), top: box.bottom + gap } : null,
    box.top - gap - height >= top0 ? { left: clampLeft(box.left), top: box.top - gap - height } : null,
    box.bottom + gap + height <= vh - edge ? { left: clampLeft(box.right - width), top: box.bottom + gap } : null,
    box.top - gap - height >= top0 ? { left: clampLeft(box.right - width), top: box.top - gap - height } : null,
    box.right + gap + width <= vw - edge ? { left: box.right + gap, top: clampTop(box.bottom - height + 8) } : null,
    box.left - gap - width >= edge ? { left: box.left - gap - width, top: clampTop(box.bottom - height + 8) } : null,
  ];
  const whole = item && item.right > item.left && item.bottom > item.top && !(item.right - item.left > vw * 0.9 && item.bottom - item.top > vh * 0.7) ? item : null;
  const grid = [];
  if (whole || avoid.length || controls.length) {
    for (let top = top0 + 4; top <= Math.max(top0 + 4, vh - height - edge); top += GRID) for (let left = edge; left <= vw - width - edge; left += GRID) grid.push({ left, top });
    // The window's own edges too: the last column and row of the grid stop short of them.
    for (let top = top0 + 4; top <= Math.max(top0 + 4, vh - height - edge); top += GRID) grid.push({ left: Math.max(edge, vw - width - edge), top });
    for (let left = edge; left <= vw - width - edge; left += GRID) grid.push({ left, top: Math.max(top0 + 4, vh - height - edge) });
  }
  const spots = [
    ...beside(anchor).slice(0, 4),
    // More places beside it, for when the first ones lie on something: under and over it
    // further along, and beside it higher up or lower down.
    anchor.bottom + gap + height <= vh - edge ? { left: mid, top: anchor.bottom + gap } : null,
    ...beside(anchor).slice(4, 5),
    anchor.top - gap - height >= top0 ? { left: mid, top: anchor.top - gap - height } : null,
    ...beside(anchor).slice(6),
    ...(whole ? beside(whole) : []),
    ...corners,
    { left: clampLeft((vw - width) / 2), top: clampTop(vh) }, { left: clampLeft((vw - width) / 2), top: top0 + 4 },
    ...grid,
  ].filter(Boolean);
  return pick(spots) || corners[0];
}

// The card's place by its real height: measured after each draw, so a card that grew (a
// line was ticked, the parts list opened) moves off what was clicked instead of covering
// it. A person can also drag it by its top: `drag` goes on the card's header.
// Once it has a place it STAYS there while that place is about as good as the best one: a
// card that grew by a line while the person typed in it jumped from the right of the
// screen to the left (usability review, 2026-12-06). It moves only off what was clicked,
// off the toolbar, or to cover clearly less (a whole button or link, a part of a likely
// next click); a card of the whole page (no anchor) never moves by itself.
// How much worse the place it has may be before the card moves by itself.
export const STEADY = 2;
export function steadyPlace(last, best, anchor, height, avoid, width, opts = {}) {
  if (!last) return best;
  const { vw, vh } = windowOf(opts.viewport || null);
  const kept = { left: Math.max(EDGE, Math.min(vw - width - EDGE, last.left)), top: Math.max(TOP0, Math.min(Math.max(TOP0, vh - height - EDGE), last.top)) };
  if (!anchor) return kept;
  return placeCost(kept, anchor, height, avoid, width, opts) <= placeCost(best, anchor, height, avoid, width, opts) + STEADY ? kept : best;
}
// Where the person dragged the open card to. It stays there while a card is open, also
// when the card becomes the several-values card at the second click (another component,
// drawn in the same moment): a card that went back to its own place after being moved out
// of the way had to be moved again. Forgotten once no card has been open for a moment.
let personPlace = null, cardsOpen = 0, lastClosedAt = 0;
const PERSON_KEEPS_MS = 400;
export function placeByPerson(now = Date.now()) {
  if (personPlace && cardsOpen === 0 && now - lastClosedAt > PERSON_KEEPS_MS) personPlace = null;
  return personPlace;
}
// Where the open card settled BY ITSELF. It stays there too (third look, 2026-12-07): after
// "Not this part?" the card jumped to the far right, and ticking a box, which makes it a
// line longer or shorter, moved it up or down by 176 px under the pointer. A card stays
// where it opened: it grows downward, scrolls inside when it would leave the window, and
// moves only when it would otherwise be off the screen (`onScreen`). The same place holds
// for the card that takes its place (the several-values card, a bigger part). Forgotten
// with the person's place, once no card has been open for a moment.
let ownPlace = null;
export function placeOfOpenCard(now = Date.now()) {
  if (ownPlace && cardsOpen === 0 && now - lastClosedAt > PERSON_KEEPS_MS) ownPlace = null;
  return ownPlace;
}
export function noteOwnPlace(place) { ownPlace = place ? { left: place.left, top: place.top } : null; }
// The least of a card that must stay in the window: its head, a line and its buttons.
export const CARD_MIN_SHOWN = 180;
// A kept place, moved only as far as the window asks: never off its edges, and with room
// for the least of a card under its top. `maxHeight`: how far it may grow downward: to the
// window's edge, or to the recorder's toolbar when that lies under it (`keepOff`). A card that
// grew ("Not this part?", a fourth value) went on behind the toolbar, which then lay on its
// Cancel and "Add check" buttons (independent usability review, 2026-12-22).
export function onScreen(place, width = CARD_WIDTH, viewport = null, keepOff = []) {
  const { vw, vh } = windowOf(viewport);
  const left = Math.max(0, Math.min(Math.max(0, vw - width), place.left));
  let floor = vh;
  for (const bar of keepOff) if (bar && bar.left < left + width && bar.right > left && bar.top >= CARD_MIN_SHOWN + EDGE && bar.bottom > place.top) floor = Math.min(floor, bar.top);
  const least = floor < vh ? CARD_MIN_SHOWN + EDGE : CARD_MIN_SHOWN;
  const top = Math.max(0, Math.min(Math.max(0, floor - least), place.top));
  return { left, top, maxHeight: Math.max(CARD_MIN_SHOWN, floor - top - EDGE) };
}
export function notePersonPlace(place) { personPlace = place ? { left: place.left, top: place.top } : null; }
export function noteCardOpen(open, now = Date.now()) {
  if (open) { placeByPerson(now); placeOfOpenCard(now); cardsOpen++; } else { cardsOpen = Math.max(0, cardsOpen - 1); lastClosedAt = now; }
}
// A place the person chose, kept inside the window: the card may have grown since (the
// several-values card is longer), and its "Add check" button must stay in reach.
export function insideWindow(place, width, height, viewport = null) {
  const { vw, vh } = windowOf(viewport);
  return { left: Math.max(0, Math.min(Math.max(0, vw - width), place.left)), top: Math.max(0, Math.min(Math.max(0, vh - height), place.top)) };
}
export function useCardPlace(anchor, estimate = 300, avoid = [], controls = [], item = null) {
  const ref = useRef(null);
  const [height, setHeight] = useState(estimate);
  const [moved, setMovedState] = useState(() => placeByPerson());   // where the person put it, once dragged
  const setMoved = (place) => { notePersonPlace(place); setMovedState(place); };
  useEffect(() => { noteCardOpen(true); return () => noteCardOpen(false); }, []);
  // The first place is found with a guessed height; the place to KEEP is the best one for
  // the height the card really has, so "it stays where it is" starts from there.
  const [measured, setMeasured] = useState(false);
  useLayoutEffect(() => {
    const h = ref.current ? ref.current.getBoundingClientRect().height : 0;
    if (h && Math.abs(h - height) > 3) setHeight(h);
    if (h && !measured) setMeasured(true);
  });
  // Where the recorder's toolbar is now (it can be dragged anywhere, also while a card is open).
  let keepOff = [];
  try {
    const bar = typeof document !== 'undefined' ? document.querySelector('[data-qa-dock="toolbar"]') : null;
    const r = bar && bar.firstElementChild ? bar.firstElementChild.getBoundingClientRect() : null;
    if (r && r.width) keepOff = [{ left: r.left, top: r.top, right: r.right, bottom: r.bottom + 6 }];
  } catch { keepOff = []; }
  const best = cardPlace(anchor, height, avoid, CARD_WIDTH, { controls, keepOff, item });
  // The place it has: the one a card before it had (it took that card's place), else the
  // best one for the height it really has, taken once.
  const settled = useRef(placeOfOpenCard());
  if (!settled.current && measured) { settled.current = { left: best.left, top: best.top }; noteOwnPlace(settled.current); }
  const kept = moved || settled.current;
  const place = kept ? onScreen(kept, CARD_WIDTH, null, keepOff) : best;
  const [dragging, setDragging] = useState(false);
  const onPointerDown = (e) => {
    if (e.button !== 0 || (e.target.closest && e.target.closest('button, input, select'))) return;
    setDragging(true);
    e.preventDefault();
    const box = ref.current.getBoundingClientRect();
    const dx = e.clientX - box.left, dy = e.clientY - box.top;
    const move = (ev) => setMoved({ left: Math.max(0, Math.min(window.innerWidth - box.width, ev.clientX - dx)), top: Math.max(0, Math.min(window.innerHeight - 40, ev.clientY - dy)) });
    const up = (ev) => { document.removeEventListener('pointermove', move, true); document.removeEventListener('pointerup', up, true); ev.stopPropagation(); setDragging(false); };
    document.addEventListener('pointermove', move, true);
    document.addEventListener('pointerup', up, true);
  };
  return [ref, place, { onPointerDown, title: 'Drag to move this card', style: { cursor: dragging ? 'grabbing' : 'grab', touchAction: 'none' } }, { moved: !!moved, dragging }];
}

// The several-values card is ONE card from the second click until it is added or closed,
// whatever is clicked meanwhile (another value, a value again, "All like these" / "Only the
// ones you clicked"): its ticks are kept. Keyed by each of those changes it started afresh,
// and a person who had ticked "They add up to…" and "There are 6 of them" saved a check
// without them (usability review, 2026-12-06).
export const valuesCardKey = (list) => `values-${list && list.openId != null ? list.openId : 0}`;
// The rules a card saves: every one that is ticked and offered now, in the order shown.
export const tickedRules = (offered = [], ticked = {}, ruleOf = (id) => id, usable = () => true) => offered.filter(id => ticked[id] && usable(id)).map(ruleOf);

// Everything a page's own styles could hand down is set here: a shop that makes every
// <label> bold made the cards' lines bold (usability review, 2026-12-06).
const ownText = { fontFamily: fontStack, fontWeight: 400, fontStyle: 'normal', letterSpacing: 'normal', textTransform: 'none', textAlign: 'left', textIndent: 0, wordSpacing: 'normal', fontVariant: 'normal', textDecoration: 'none', textShadow: 'none', whiteSpace: 'normal' };
export const cardStyle = {
  ...darkSurface({ r: radius.xl }),
  ...ownText, lineHeight: 1.4, boxSizing: 'border-box',
  position: 'fixed', width: `${CARD_WIDTH}px`, maxWidth: 'calc(100vw - 16px)', maxHeight: 'calc(100vh - 76px)',
  display: 'flex', flexDirection: 'column', overflow: 'hidden',
  zIndex: 2147483646, pointerEvents: 'auto',
};
// The bar a card is moved by: a grip and the word, across the top of the card.
export const cardMoveBar = { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px', height: '11px', flexShrink: 0, background: 'transparent', cursor: 'grab', color: chrome.muted, fontSize: '11px', fontWeight: font.weight.semibold, letterSpacing: '0.02em', userSelect: 'none' };
export const cardHead = { padding: '2px 8px 6px 12px', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px', flexShrink: 0 };
export const cardBody = { flex: 1, minHeight: 0, overflowY: 'auto', padding: '0 12px 8px', fontSize: font.size.sm };
export const cardFoot = { padding: '7px 10px', borderTop: `1px solid ${chrome.border}`, background: chrome.raised, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '8px', flexShrink: 0 };
export const cardWarn = { padding: '7px 14px', borderTop: `1px solid ${chrome.border}`, color: T.status.warning.dark.fg, fontSize: font.size.xs, lineHeight: 1.4, flexShrink: 0 };
export const subjectStyle = { fontSize: font.size.base, fontWeight: font.weight.semibold, color: chrome.text, wordBreak: 'break-word', lineHeight: 1.35 };
// A row is often a <label>: what a page's styles give every label (bold, a margin, its own width) is taken back.
export const rowStyle = { ...ownText, display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '6px 0', margin: 0, width: 'auto', maxWidth: 'none', borderBottom: `1px solid ${chrome.border}`, fontSize: font.size.sm, lineHeight: 1.4, color: chrome.text };
export const hintStyle = { fontSize: font.size.xs, color: chrome.subtle, lineHeight: 1.45 };
export const linkStyle = { ...ownText, background: 'none', border: 'none', padding: 0, margin: 0, minWidth: 0, height: 'auto', boxShadow: 'none', color: chrome.accentText, fontSize: font.size.xs, lineHeight: 1.4, cursor: 'pointer' };
// A yellow line inside a card: something the recorder decided or noticed, said in words.
export const noteStyle = { ...ownText, padding: '6px 8px', margin: '0 0 6px', borderRadius: radius.sm, background: alpha(T.status.warning.solid, 0.12), border: `1px solid ${alpha(T.status.warning.solid, 0.35)}`, color: T.status.warning.dark.fg, fontSize: font.size.xs, lineHeight: 1.45 };
export const checkboxStyle = { width: '14px', height: '14px', minWidth: 0, margin: '2px 0 0', padding: 0, flex: '0 0 auto', accentColor: T.brand[500], appearance: 'auto', WebkitAppearance: 'checkbox', cursor: 'pointer' };
export const inputStyle = { ...ownText, margin: 0, height: '26px', boxSizing: 'border-box', background: chrome.deep, border: `1px solid ${chrome.borderStrong}`, color: T.neutral[200], padding: '0 7px', borderRadius: radius.sm, fontSize: '12px', outline: 'none', fontFamily: fontStack, minWidth: 0 };
export const selectStyle = { ...ownText, margin: 0, width: 'auto', height: '26px', background: chrome.deep, color: T.neutral[200], border: `1px solid ${chrome.borderStrong}`, borderRadius: radius.sm, fontSize: '12px', padding: '0 4px' };
export const primaryButton = { ...chromeBtn({ solid: true }), height: '28px', padding: '0 14px', fontWeight: font.weight.semibold, boxShadow: `inset 0 1px 0 ${alpha(T.neutral[0], 0.16)}` };
export const secondaryButton = { ...chromeBtn(), height: '28px', padding: '0 12px', color: chrome.text, border: `1px solid ${chrome.borderStrong}`, background: alpha(T.neutral[0], 0.03) };
export const nowStyle = (ok, strong) => ({ fontSize: '11px', flexShrink: 0, marginTop: '2px', color: strong ? (ok ? T.status.success.dark.fg : T.status.danger.dark.fg) : ok ? chrome.muted : T.status.warning.dark.fg, whiteSpace: 'nowrap' });
