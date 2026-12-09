import { T, alpha, fontStack } from '../design/ui.js';

const SIDE_PICKER_ID = 'qa-padding-side-picker';
export const PADDING_SIDES = ['top', 'right', 'bottom', 'left'];

// When one picked element is inside the other there is no gap between them: what can be
// measured is the padding, the distance from each edge of the inner element to the same
// edge of its container. Returns null for two elements that are not nested.
// `rectOf` is injectable for tests (jsdom has no layout).
export function paddingMeasurement(el1, el2, rectOf = (el) => el.getBoundingClientRect()) {
  if (!el1 || !el2 || el1 === el2) return null;
  const inner = el2.contains(el1) ? el1 : el1.contains(el2) ? el2 : null;
  if (!inner) return null;
  const container = inner === el1 ? el2 : el1;
  const i = rectOf(inner), c = rectOf(container);
  const round = (v) => Math.round(v * 10) / 10;
  return {
    innerNode: inner, containerNode: container, innerRect: i, containerRect: c,
    distances: { top: round(i.top - c.top), right: round(c.right - i.right), bottom: round(c.bottom - i.bottom), left: round(i.left - c.left) },
  };
}

const MODE_FRAME_ID = 'qa-spacing-mode-frame';
const MODE_STYLE_ID = 'qa-spacing-mode-style';

class SpacingMeasurer {
  constructor() {
    this.isActive = false;
    this.firstElement = null;
    this.secondElement = null;
    this.guides = [];
    this.labels = [];
    this.savedMeasurements = [];
    this.highlightBoxes = [];
    this.onMeasurement = null;
    this._lastHoverMeasurement = null;
    this._sidePicker = null;
    this._measuredBox = null;
  }

  activate(onMeasurement) {
    this.isActive = true;
    this.onMeasurement = onMeasurement;
    this._lastHoverMeasurement = null;
    this.firstElement = null;
    this.secondElement = null;
    document.addEventListener('click', this._onClick, true);
    document.addEventListener('mousemove', this._onHover, true);
    this._showModeIndicator();
  }

  deactivate() {
    this.isActive = false;
    this.firstElement = null;
    this.secondElement = null;
    this._lastHoverMeasurement = null;
    this._clearVisuals();
    this._closeSidePicker();
    document.removeEventListener('click', this._onClick, true);
    document.removeEventListener('mousemove', this._onHover, true);
    this._hideModeIndicator();
  }

  // The mode is signalled by a thin brand-coloured frame inset on the viewport and a
  // crosshair cursor everywhere but the extension's own UI. No page-wide tint: the
  // measured elements are the only things that get colour, so the page stays readable.
  _showModeIndicator() {
    this._hideModeIndicator();
    const frame = document.createElement('div');
    frame.id = MODE_FRAME_ID;
    frame.setAttribute('data-qa-extension', 'true');
    Object.assign(frame.style, {
      position: 'fixed', inset: '0', pointerEvents: 'none',
      boxShadow: `inset 0 0 0 2px ${T.brand[500]}`,
      zIndex: String(T.zIndex.highlight),
    });
    document.body.appendChild(frame);
    const style = document.createElement('style');
    style.id = MODE_STYLE_ID;
    style.textContent = `
      body, body * { cursor: crosshair !important; }
      #qa-capture-overlay, #qa-capture-overlay * { cursor: default !important; }
    `;
    document.head.appendChild(style);
  }

  _hideModeIndicator() {
    document.getElementById(MODE_FRAME_ID)?.remove();
    document.getElementById(MODE_STYLE_ID)?.remove();
  }

  _onClick = (e) => {
    if (!this.isActive || e.target.closest('#qa-capture-overlay') || e.target.closest(`#${SIDE_PICKER_ID}`)) return;
    // While the sides of a padding check are being chosen the page takes no more picks.
    if (this._sidePicker) { e.preventDefault(); e.stopPropagation(); return; }
    e.preventDefault();
    e.stopPropagation();

    if (!this.firstElement) {
      this.firstElement = e.target;
      this._highlightElement(e.target, T.brand[500]);
    } else if (e.target === this.firstElement) {
      // The gap between an element and itself is nothing to check; wait for a second one.
    } else {
      this.secondElement = e.target;
      this._highlightElement(e.target, T.status.danger.solid);
      const measurement = this._measure(this.firstElement, this.secondElement);
      this._drawGuides(measurement);
      this.savedMeasurements.push(measurement);
      if (this.onMeasurement) this.onMeasurement(measurement);

      // Reset for next pair
      this.firstElement = null;
      this.secondElement = null;
    }
  };

  _onHover = (e) => {
    if (!this.isActive || this._sidePicker || e.target.closest('#qa-capture-overlay') || e.target.closest(`#${SIDE_PICKER_ID}`)) return;
    // Show hover highlight if we have first element selected
    if (this.firstElement && !this.secondElement) {
      this._showHoverGuides(this.firstElement, e.target);
    }
  };

  _measure(el1, el2) {
    const rect1 = el1.getBoundingClientRect();
    const rect2 = el2.getBoundingClientRect();

    const center1 = { x: rect1.left + rect1.width / 2, y: rect1.top + rect1.height / 2 };
    const center2 = { x: rect2.left + rect2.width / 2, y: rect2.top + rect2.height / 2 };

    // Calculate spacing in all directions
    const spacing = {
      left: rect2.left - rect1.right,
      right: rect1.left - rect2.right,
      top: rect2.top - rect1.bottom,
      bottom: rect1.top - rect2.bottom,
    };

    // Determine primary direction (smallest positive gap)
    const positiveGaps = Object.entries(spacing)
      .filter(([, v]) => v >= 0)
      .sort(([, a], [, b]) => a - b);

    const primaryDirection = positiveGaps.length > 0 ? positiveGaps[0][0] : 'left';
    const primarySpacing = positiveGaps.length > 0 ? positiveGaps[0][1] : Math.abs(spacing.left);

    // Check overlap
    const overlapping = !(rect1.right <= rect2.left || rect2.right <= rect1.left ||
      rect1.bottom <= rect2.top || rect2.bottom <= rect1.top);

    const centerDistance = Math.sqrt(
      Math.pow(center2.x - center1.x, 2) + Math.pow(center2.y - center1.y, 2)
    );

    const buildSelector = (el) => {
      if (el.id) return `#${el.id}`;
      const tag = el.tagName.toLowerCase();
      if (el.className && typeof el.className === 'string') {
        const cls = el.className.trim().split(/\s+/).filter(Boolean)[0];
        if (cls) return `${tag}.${cls}`;
      }
      return tag;
    };

    // `text` feeds the check's readable label ("button \"Sign in\" → input#email") and the
    // replay's identity check; `node` lets the action builder run the full selector
    // generator, since `selector` alone (tag + first class) is rarely unique on real pages.
    const textOf = (el) => String(el.innerText ?? el.textContent ?? '').slice(0, 200);
    // Nested elements: a padding measurement (see paddingMeasurement) rides along, with
    // the inner element and the container described like the two ends of a gap.
    const nested = paddingMeasurement(el1, el2);
    const summary = (el, rect) => ({ tag: el.tagName.toLowerCase(), id: el.id, selector: buildSelector(el), rect, text: textOf(el), node: el });
    const padding = nested ? { inner: summary(nested.innerNode, nested.innerRect), container: summary(nested.containerNode, nested.containerRect), distances: nested.distances } : null;
    return {
      ...(padding ? { padding } : {}),
      element1: { tag: el1.tagName.toLowerCase(), id: el1.id, selector: buildSelector(el1), rect: rect1, text: textOf(el1), node: el1 },
      element2: { tag: el2.tagName.toLowerCase(), id: el2.id, selector: buildSelector(el2), rect: rect2, text: textOf(el2), node: el2 },
      spacing,
      primaryDirection,
      primarySpacing: Math.round(primarySpacing * 10) / 10,
      overlapping,
      centerDistance: Math.round(centerDistance * 10) / 10,
      center1,
      center2,
      timestamp: new Date().toISOString(),
    };
  }

  _drawGuides(measurement) {
    this._clearGuides();
    if (measurement.padding) { this._drawPaddingGuides(measurement.padding); return; }
    const { element1, element2, spacing } = measurement;
    const r1 = element1.rect;
    const r2 = element2.rect;

    const drawLine = (x1, y1, x2, y2, color = T.status.danger.solid) => {
      const line = document.createElement('div');
      const length = Math.sqrt(Math.pow(x2 - x1, 2) + Math.pow(y2 - y1, 2));
      const angle = Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI;

      Object.assign(line.style, {
        position: 'fixed', left: `${x1}px`, top: `${y1}px`,
        width: `${length}px`, height: '2px',
        backgroundColor: color, transformOrigin: '0 0',
        transform: `rotate(${angle}deg)`,
        zIndex: '2147483646', pointerEvents: 'none',
      });
      document.body.appendChild(line);
      this.guides.push(line);
    };

    const drawLabel = (x, y, text) => {
      const label = document.createElement('div');
      Object.assign(label.style, {
        position: 'fixed', left: `${x}px`, top: `${y}px`,
        backgroundColor: T.neutral[800], color: T.neutral[0],
        fontSize: '11px', fontFamily: 'monospace', fontWeight: '600',
        padding: '3px 8px', borderRadius: '4px',
        zIndex: '2147483647', pointerEvents: 'none',
        transform: 'translate(-50%, -50%)',
        whiteSpace: 'nowrap',
      });
      label.textContent = text;
      document.body.appendChild(label);
      this.labels.push(label);
    };

    // Draw horizontal spacing
    if (spacing.left >= 0) {
      const y = Math.max(r1.top, r2.top) + Math.min(r1.height, r2.height) / 2;
      drawLine(r1.right, y, r2.left, y);
      drawLabel((r1.right + r2.left) / 2, y - 14, `${Math.round(spacing.left)}px`);
    } else if (spacing.right >= 0) {
      const y = Math.max(r1.top, r2.top) + Math.min(r1.height, r2.height) / 2;
      drawLine(r2.right, y, r1.left, y);
      drawLabel((r2.right + r1.left) / 2, y - 14, `${Math.round(spacing.right)}px`);
    }

    // Draw vertical spacing
    if (spacing.top >= 0) {
      const x = Math.max(r1.left, r2.left) + Math.min(r1.width, r2.width) / 2;
      drawLine(x, r1.bottom, x, r2.top, T.brand[500]);
      drawLabel(x + 20, (r1.bottom + r2.top) / 2, `${Math.round(spacing.top)}px`);
    } else if (spacing.bottom >= 0) {
      const x = Math.max(r1.left, r2.left) + Math.min(r1.width, r2.width) / 2;
      drawLine(x, r2.bottom, x, r1.top, T.brand[500]);
      drawLabel(x + 20, (r2.bottom + r1.top) / 2, `${Math.round(spacing.bottom)}px`);
    }
  }

  // One line per side from the inner element's edge to the container's, with the distance.
  _drawPaddingGuides(padding, sides = PADDING_SIDES) {
    const i = padding.inner.rect, c = padding.container.rect, d = padding.distances;
    const line = (left, top, width, height) => {
      const el = document.createElement('div');
      el.setAttribute('data-qa-extension', 'true');
      Object.assign(el.style, { position: 'fixed', left: `${left}px`, top: `${top}px`, width: `${Math.max(width, 2)}px`, height: `${Math.max(height, 2)}px`, backgroundColor: T.brand[500], zIndex: '2147483645', pointerEvents: 'none' });
      document.body.appendChild(el);
      this.guides.push(el);
    };
    const label = (x, y, text) => {
      const el = document.createElement('div');
      el.setAttribute('data-qa-extension', 'true');
      Object.assign(el.style, { position: 'fixed', left: `${x}px`, top: `${y}px`, backgroundColor: T.neutral[800], color: T.neutral[0], fontSize: '11px', fontFamily: 'monospace', fontWeight: '600', padding: '2px 6px', borderRadius: '4px', zIndex: '2147483645', pointerEvents: 'none', transform: 'translate(-50%, -50%)', whiteSpace: 'nowrap' });
      el.textContent = text;
      document.body.appendChild(el);
      this.labels.push(el);
    };
    const midX = i.left + i.width / 2, midY = i.top + i.height / 2;
    const px = (v) => `${Math.round(v)}px`;
    if (sides.includes('top')) { line(midX, Math.min(c.top, i.top), 0, Math.abs(d.top)); label(midX, (c.top + i.top) / 2, px(d.top)); }
    if (sides.includes('bottom')) { line(midX, Math.min(i.bottom, c.bottom), 0, Math.abs(d.bottom)); label(midX, (i.bottom + c.bottom) / 2, px(d.bottom)); }
    if (sides.includes('left')) { line(Math.min(c.left, i.left), midY, Math.abs(d.left), 0); label((c.left + i.left) / 2, midY, px(d.left)); }
    if (sides.includes('right')) { line(Math.min(i.right, c.right), midY, Math.abs(d.right), 0); label((i.right + c.right) / 2, midY, px(d.right)); }
  }

  // The person picks which sides of a padding measurement become the check. A small box
  // near the inner element: one tick per side with its distance, Save and Cancel. It is
  // the extension's own UI (data-qa-extension), so neither the recorder nor this tool
  // takes its clicks for the page's. `onPicked(sides)` gets the ticked sides, or null.
  // `names` ({ inner, box }, words a person sees) say WHICH box was measured: the title
  // names both, and the box is outlined on the page with a tag ("The box that was
  // measured"). "Space inside the box around it" over a box that was the whole list of
  // products left the person guessing (second review, 2026-12-07).
  pickSides(measurement, onPicked, names = {}) {
    this._closeSidePicker();
    const padding = measurement.padding;
    if (!padding) { onPicked(null); return; }
    this._markMeasuredBox(padding.container.rect, names.box);
    const box = document.createElement('div');
    box.id = SIDE_PICKER_ID;
    box.setAttribute('data-qa-extension', 'true');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Space inside the box: choose the sides to check');
    const r = padding.inner.rect;
    const top = Math.min(Math.max(8, r.bottom + 10), Math.max(8, window.innerHeight - 220));
    const left = Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - 260));
    Object.assign(box.style, {
      position: 'fixed', top: `${top}px`, left: `${left}px`, width: '240px', zIndex: '2147483646', boxSizing: 'border-box',
      background: T.neutral[900], color: T.neutral[0], border: `1px solid ${T.neutral[700]}`, borderRadius: '10px', padding: '10px 12px',
      font: `12px/1.4 ${fontStack}`, boxShadow: `0 6px 24px ${alpha(T.neutral[950], 0.45)}`, cursor: 'default',
    });
    const title = document.createElement('div');
    title.textContent = names.inner && names.box ? `Space around ${names.inner} inside ${names.box}` : 'Space inside the box around it';
    title.setAttribute('data-testid', 'padding-title');
    Object.assign(title.style, { wordBreak: 'break-word' });
    Object.assign(title.style, { fontWeight: '700', marginBottom: '2px' });
    const hint = document.createElement('div');
    hint.textContent = 'How far it sits from each edge of the box, which is outlined in dashes on the page. Untick a side you do not want checked.';
    Object.assign(hint.style, { color: T.neutral[400], fontSize: '11px', marginBottom: '6px' });
    box.append(title, hint);
    const ticks = {};
    const button = (text, primary) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = text;
      Object.assign(b.style, { flex: primary ? '1' : '0 0 auto', cursor: 'pointer', font: `700 11px/1 ${fontStack}`, padding: '6px 10px', borderRadius: '7px', color: T.neutral[0], background: primary ? T.brand[600] : 'transparent', border: primary ? 'none' : `1px solid ${T.neutral[600]}` });
      return b;
    };
    const save = button('Add check', true); save.setAttribute('data-action', 'save');
    const cancel = button('Cancel', false); cancel.setAttribute('data-action', 'cancel');
    const chosen = () => PADDING_SIDES.filter(s => ticks[s].checked);
    const redraw = () => { this._clearGuides(); this._drawPaddingGuides(padding, chosen()); save.disabled = chosen().length === 0; save.style.opacity = save.disabled ? '0.5' : '1'; };
    for (const side of PADDING_SIDES) {
      const row = document.createElement('label');
      Object.assign(row.style, { display: 'flex', alignItems: 'center', gap: '8px', padding: '2px 0', cursor: 'pointer' });
      const tick = document.createElement('input');
      tick.type = 'checkbox'; tick.checked = true; tick.setAttribute('data-side', side);
      Object.assign(tick.style, { cursor: 'pointer', margin: '0', padding: '0', width: '14px', height: '14px', minWidth: '14px', flex: '0 0 auto', display: 'inline-block', position: 'static', opacity: '1', visibility: 'visible', appearance: 'auto', WebkitAppearance: 'checkbox', accentColor: T.brand[500] });
      tick.addEventListener('change', redraw);
      const name = document.createElement('span');
      name.textContent = side[0].toUpperCase() + side.slice(1);
      Object.assign(name.style, { flex: '1' });
      const value = document.createElement('span');
      value.textContent = `${Math.round(padding.distances[side])} px`;
      Object.assign(value.style, { fontFamily: 'monospace', color: T.neutral[300] });
      row.append(tick, name, value);
      box.appendChild(row);
      ticks[side] = tick;
    }
    const buttons = document.createElement('div');
    Object.assign(buttons.style, { display: 'flex', gap: '6px', marginTop: '8px' });
    buttons.append(save, cancel);
    box.appendChild(buttons);
    const finish = (sides) => { this._closeSidePicker(); onPicked(sides); };
    save.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); finish(chosen()); });
    cancel.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); finish(null); });
    (document.body || document.documentElement).appendChild(box);
    this._sidePicker = box;
  }

  _closeSidePicker() {
    this._sidePicker?.remove();
    this._sidePicker = null;
    this._measuredBox?.remove();
    this._measuredBox = null;
  }

  // The measured box, in dashes in the brand colour, with a tag at its top left corner.
  _markMeasuredBox(rect, name) {
    this._measuredBox?.remove();
    this._measuredBox = null;
    if (!rect) return;
    const mark = document.createElement('div');
    mark.id = 'qa-padding-measured-box';
    mark.setAttribute('data-qa-extension', 'true');
    const top = Math.max(0, rect.top), left = Math.max(0, rect.left);
    const right = Math.min(window.innerWidth, rect.left + rect.width), bottom = Math.min(window.innerHeight, rect.top + rect.height);
    Object.assign(mark.style, {
      position: 'fixed', top: `${top}px`, left: `${left}px`, width: `${Math.max(0, right - left)}px`, height: `${Math.max(0, bottom - top)}px`,
      border: `2px dashed ${T.brand[400]}`, boxSizing: 'border-box', pointerEvents: 'none', zIndex: '2147483645', borderRadius: '3px',
    });
    const tag = document.createElement('div');
    tag.textContent = name ? `The box that was measured: ${String(name).slice(0, 60)}` : 'The box that was measured';
    Object.assign(tag.style, {
      position: 'absolute', top: '0', left: '0', maxWidth: '340px', padding: '2px 7px', background: T.brand[600], color: T.neutral[0],
      font: `600 11px/1.5 ${fontStack}`, borderRadius: '0 0 6px 0', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
    });
    mark.appendChild(tag);
    (document.body || document.documentElement).appendChild(mark);
    this._measuredBox = mark;
  }

  _showHoverGuides(fixedEl, hoverEl) {
    if (fixedEl === hoverEl) return;
    this._clearGuides();
    const measurement = this._measure(fixedEl, hoverEl);
    this._drawGuides(measurement);
    this._lastHoverMeasurement = measurement;
  }

  _highlightElement(element, color) {
    const rect = element.getBoundingClientRect();
    const box = document.createElement('div');
    Object.assign(box.style, {
      position: 'fixed',
      top: `${rect.top}px`, left: `${rect.left}px`,
      width: `${rect.width}px`, height: `${rect.height}px`,
      border: `2px solid ${color}`,
      backgroundColor: alpha(color, 0.04),
      pointerEvents: 'none', zIndex: '2147483644',
      borderRadius: '2px',
    });
    document.body.appendChild(box);
    this.highlightBoxes.push(box);
  }

  _clearGuides() {
    this.guides.forEach(g => g.remove());
    this.guides = [];
    this.labels.forEach(l => l.remove());
    this.labels = [];
  }

  _clearVisuals() {
    this._clearGuides();
    this.highlightBoxes.forEach(b => b.remove());
    this.highlightBoxes = [];
  }

  getSavedMeasurements() {
    return [...this.savedMeasurements];
  }

  clearSavedMeasurements() {
    this.savedMeasurements = [];
  }
}

export default SpacingMeasurer;
