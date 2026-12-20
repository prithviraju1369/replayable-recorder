import { T, alpha, fontStack } from '../design/ui.js';

// Picking the parts of the page ONE Figma design shows: every click on the page takes the
// element under the pointer, a click on one that is taken puts it back. Nothing of the
// site reacts while this is on (the click is the pick, not a step), and nothing is asked:
// the outline under the pointer is what a click takes, the numbered outlines are what is
// taken. The page's own elements are never changed; the outlines are the recorder's.
//
//   const picker = new PartPicker({ onChange: (elements) => … });
//   picker.start();  …  picker.elements  …  picker.stop();

// The address of an element from the body down ("div:nth-of-type(2) > button"). Kept on a
// design check beside the self-healing chain, for the apps that read one selector.
export function treeSelector(element) {
  if (!element) return '';
  const parts = [];
  let current = element;
  while (current && current !== document.body) {
    const tag = current.tagName.toLowerCase();
    const parent = current.parentElement;
    if (!parent) break;
    const siblings = Array.from(parent.children).filter(c => c.tagName === current.tagName);
    const index = siblings.length > 1 ? `:nth-of-type(${siblings.indexOf(current) + 1})` : '';
    parts.unshift(`${tag}${index}`);
    current = parent;
  }
  return parts.join(' > ');
}

const OWN = '#qa-capture-overlay, [data-qa-extension]';
const isOwn = (el) => { try { return !el || el.nodeType !== 1 || !!el.closest(OWN); } catch { return true; } };
// What the pointer is on, through open shadow roots.
const targetOf = (e) => { const path = typeof e.composedPath === 'function' ? e.composedPath() : []; const el = path[0] && path[0].nodeType === 1 ? path[0] : e.target; return el && el.nodeType === 1 ? el : null; };
// The site's own handlers get none of these while picking: a menu that opens on
// mousedown, a link that follows its click.
const QUIET = ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'dblclick', 'auxclick', 'contextmenu', 'submit'];

// Where a taken part's number sits: beside it on the left, at half its height, wholly
// outside. Above the part it covered what stands there (the price over each "Add to
// basket" button, a header button's word: both seen in the reviews of 2026-12-21), and on
// the part's own edge it covered the first letter of its text; beside a part there is
// nearly always a margin. Only a part at the window's edge has it inside.
export function tagPlace(r) {
  return `${r.left < 26 ? 'left: 0' : 'right: calc(100% + 2px)'}; top: calc(50% - 9px)`;
}

export default class PartPicker {
  constructor({ onChange = () => {} } = {}) {
    this.onChange = onChange;
    this.elements = [];
    this.active = false;
    this.hovered = null;
    this.layer = null;
    this.frame = 0;
  }

  start(elements = []) {
    if (this.active) return;
    this.active = true;
    this.elements = elements.filter(el => el && el.isConnected);
    this.layer = document.createElement('div');
    this.layer.dataset.qaExtension = 'true';
    this.layer.style.cssText = 'all: initial; position: fixed; left: 0; top: 0; width: 0; height: 0; z-index: 2147483645; pointer-events: none;';
    (document.body || document.documentElement).appendChild(this.layer);
    document.addEventListener('mousemove', this._move, true);
    document.addEventListener('click', this._click, true);
    for (const type of QUIET) document.addEventListener(type, this._quiet, true);
    this._cursor = document.createElement('style');
    this._cursor.dataset.qaExtension = 'true';
    this._cursor.textContent = 'body, body * { cursor: crosshair !important; } #qa-capture-overlay, #qa-capture-overlay * { cursor: default !important; }';
    (document.head || document.documentElement).appendChild(this._cursor);
    const tick = () => { if (!this.active) return; this._draw(); this.frame = requestAnimationFrame(tick); };
    this.frame = requestAnimationFrame(tick);
  }

  stop() {
    if (!this.active) return;
    this.active = false;
    cancelAnimationFrame(this.frame);
    document.removeEventListener('mousemove', this._move, true);
    document.removeEventListener('click', this._click, true);
    for (const type of QUIET) document.removeEventListener(type, this._quiet, true);
    this._cursor?.remove(); this._cursor = null;
    this.layer?.remove(); this.layer = null;
    this.hovered = null;
    this.elements = [];
  }

  /** Start the next design with nothing taken. */
  clear() { this.elements = []; this.onChange([]); }

  toggle(el) {
    if (!el || isOwn(el)) return;
    this.elements = this.elements.includes(el) ? this.elements.filter(x => x !== el) : [...this.elements, el];
    this.onChange([...this.elements]);
  }

  /**
   * A click takes what the pointer is on, which is the innermost thing there: the picture
   * of a card, the words of a button. For a design of the whole card the person takes the
   * part around the last one clicked, as often as needed. The outline shows what is taken.
   * False when there is nothing around it (the page itself is never a part).
   */
  canWiden() {
    const last = this.elements[this.elements.length - 1];
    const around = last?.parentElement;
    return !!around && around !== document.body && around !== document.documentElement && !isOwn(around);
  }

  /** Shows (dashed) what "Take the part around it" would take, while its button is pointed at. */
  previewWider(on) { this.widerShown = !!on; }

  widenLast() {
    if (!this.canWiden()) return false;
    const last = this.elements[this.elements.length - 1];
    const around = last.parentElement;
    const rest = this.elements.slice(0, -1);
    // Already a part by itself: the inner one just goes.
    this.elements = rest.includes(around) ? rest : [...rest, around];
    this.onChange([...this.elements]);
    return true;
  }

  _move = (e) => { const el = targetOf(e); this.hovered = el && !isOwn(el) ? el : null; };
  _quiet = (e) => { const el = targetOf(e); if (!el || isOwn(el)) return; e.stopPropagation(); if (e.type !== 'mousedown' && e.type !== 'pointerdown') e.preventDefault(); };
  _click = (e) => {
    const el = targetOf(e);
    if (!el || isOwn(el)) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    this.toggle(el);
  };

  // The outlines follow the page (scrolling, a layout that moves): drawn again each frame.
  _draw() {
    if (!this.layer) return;
    // An element the page removed is no longer a part.
    if (this.elements.some(el => !el.isConnected)) { this.elements = this.elements.filter(el => el.isConnected); this.onChange([...this.elements]); }
    const boxes = this.elements.map((el, i) => ({ el, n: i + 1, taken: true }));
    if (this.hovered && this.hovered.isConnected && !this.elements.includes(this.hovered)) boxes.push({ el: this.hovered, taken: false });
    // Before the press, the person sees what the wider part is (a card, or already the whole grid).
    if (this.widerShown && this.canWiden()) boxes.push({ el: this.elements[this.elements.length - 1].parentElement, taken: false });
    while (this.layer.children.length > boxes.length) this.layer.lastChild.remove();
    while (this.layer.children.length < boxes.length) {
      const box = document.createElement('div');
      const tag = document.createElement('span');
      box.appendChild(tag);
      this.layer.appendChild(box);
    }
    boxes.forEach(({ el, n, taken }, i) => {
      const r = el.getBoundingClientRect();
      const box = this.layer.children[i];
      box.style.cssText = `position: fixed; box-sizing: border-box; pointer-events: none; left: ${r.left - 2}px; top: ${r.top - 2}px; width: ${r.width + 4}px; height: ${r.height + 4}px; border-radius: 4px; `
        + (taken ? `border: 2px solid ${T.brand[500]}; background: ${alpha(T.brand[500], 0.1)};` : `border: 2px dashed ${T.brand[400]}; background: ${alpha(T.brand[400], 0.06)};`);
      const tag = box.firstChild;
      tag.textContent = taken ? String(n) : '';
      tag.style.cssText = taken
        ? `position: absolute; ${tagPlace(r)}; min-width: 18px; height: 18px; padding: 0 5px; box-sizing: border-box; border-radius: 9px; background: ${T.brand[600]}; color: ${T.neutral[0]}; font: 600 11px/18px ${fontStack}; text-align: center;`
        : 'display: none;';
    });
  }
}
