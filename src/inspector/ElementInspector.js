import { T, alpha, fontStack, monoStack } from '../design/ui.js';
import { readElementStyles } from '../replay/pageStyles.js';
class ElementInspector {
  constructor(onElementSelected, onElementHover) {
    this.onElementSelected = onElementSelected;
    this.onElementHover = onElementHover || (() => {});
    this.isActive = false;
    this.isPickMode = false;
    this.currentElement = null;
    this.highlightBox = null;
    this.overlay = null;
    this.confirmDialog = null;
    this.mappedHighlights = [];
    this.pendingElement = null;
  }

  activate() {
    this.isActive = true;
  }

  deactivate() {
    this.isActive = false;
    this.exitPickMode();
    this._clearMappedHighlights();
  }

  // Enter element picking mode (crosshair, overlay, hover highlights)
  enterPickMode() {
    if (this.isPickMode) return;
    this.isPickMode = true;
    this._createOverlay();
    this._createHighlightBox();
    document.addEventListener('mousemove', this._onMouseMove, true);
    document.addEventListener('click', this._onClick, true);
    document.body.style.cursor = 'crosshair';
  }

  exitPickMode() {
    this.isPickMode = false;
    this._removeOverlay();
    this._removeHighlightBox();
    this._removeConfirmDialog();
    document.removeEventListener('mousemove', this._onMouseMove, true);
    document.removeEventListener('click', this._onClick, true);
    document.body.style.cursor = '';
    this.pendingElement = null;
  }

  // Confirm the pending element selection
  confirmSelection() {
    if (this.pendingElement) {
      this.currentElement = this.pendingElement;
      const styles = this.getElementStyles(this.currentElement);
      this.onElementSelected(this.currentElement, styles);
      this._removeConfirmDialog();
      this.exitPickMode();
    }
  }

  // Reject and re-pick
  pickAnother() {
    this._removeConfirmDialog();
    this.pendingElement = null;
    // Stay in pick mode
  }

  // Show green highlights on mapped elements
  showMappedElements(selectors) {
    this._clearMappedHighlights();
    for (const sel of selectors) {
      try {
        const el = document.querySelector(sel);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        const box = document.createElement('div');
        box.className = 'qa-mapped-highlight';
        Object.assign(box.style, {
          position: 'absolute',
          top: `${rect.top + window.scrollY}px`,
          left: `${rect.left + window.scrollX}px`,
          width: `${rect.width}px`,
          height: `${rect.height}px`,
          border: `2px solid ${T.brand[500]}`,
          backgroundColor: alpha(T.brand[500], 0.08),
          boxShadow: `0 0 8px ${alpha(T.brand[500], 0.4)}`,
          pointerEvents: 'none',
          zIndex: '2147483643',
          borderRadius: '4px',
          transition: 'all 0.2s ease',
        });
        document.body.appendChild(box);
        this.mappedHighlights.push(box);
      } catch {}
    }
  }

  navigateToParent() {
    if (this.currentElement?.parentElement && this.currentElement.parentElement !== document.body) {
      this.currentElement = this.currentElement.parentElement;
      return this.currentElement;
    }
    return null;
  }

  navigateToChild(index = 0) {
    const children = this.currentElement?.children;
    if (children && children.length > index) {
      this.currentElement = children[index];
      return this.currentElement;
    }
    return null;
  }

  navigateToSibling(direction = 1) {
    if (!this.currentElement?.parentElement) return null;
    const siblings = Array.from(this.currentElement.parentElement.children);
    const newIdx = siblings.indexOf(this.currentElement) + direction;
    if (newIdx >= 0 && newIdx < siblings.length) {
      this.currentElement = siblings[newIdx];
      return this.currentElement;
    }
    return null;
  }

  // The same reader a replay uses (replay/pageStyles.js), so the panel compares exactly
  // the values a run will: parsed colours, `normal` line height, per-corner radii, font style.
  getElementStyles(element) {
    const el = element || this.currentElement;
    if (!el) return null;
    return readElementStyles(el);
  }

  getTreeSelector(element) {
    const el = element || this.currentElement;
    if (!el) return '';
    const parts = [];
    let current = el;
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

  // --- Private methods ---

  _onMouseMove = (e) => {
    if (!this.isPickMode || this.confirmDialog) return;
    const target = e.target;
    if (target.closest('#qa-capture-overlay') || target.closest('.qa-confirm-dialog')) return;
    this._highlight(target);
    this.onElementHover(target);
  };

  _onClick = (e) => {
    if (!this.isPickMode || this.confirmDialog) return;
    const target = e.target;
    if (target.closest('#qa-capture-overlay') || target.closest('.qa-confirm-dialog')) return;
    e.preventDefault();
    e.stopPropagation();
    this.pendingElement = target;
    this._showConfirmDialog(target);
  };

  _createOverlay() {
    this.overlay = document.createElement('div');
    this.overlay.id = 'qa-pick-overlay';
    Object.assign(this.overlay.style, {
      position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh',
      backgroundColor: alpha(T.neutral[950], 0.05),
      zIndex: '2147483640', pointerEvents: 'none',
    });
    document.body.appendChild(this.overlay);
  }

  _removeOverlay() {
    this.overlay?.remove();
    this.overlay = null;
  }

  _createHighlightBox() {
    this.highlightBox = document.createElement('div');
    this.highlightBox.id = 'qa-pick-highlight';
    Object.assign(this.highlightBox.style, {
      position: 'absolute', border: `2px solid ${T.status.danger.solid}`,
      backgroundColor: alpha(T.status.danger.solid, 0.06),
      pointerEvents: 'none', zIndex: '2147483644',
      transition: 'all 0.1s ease', borderRadius: '2px',
      display: 'none',
    });

    // Tag label
    const label = document.createElement('div');
    label.id = 'qa-pick-label';
    Object.assign(label.style, {
      position: 'absolute', top: '-22px', left: '0',
      backgroundColor: T.status.danger.solid, color: T.neutral[0],
      fontSize: '10px', fontFamily: 'monospace',
      padding: '2px 6px', borderRadius: '3px',
      whiteSpace: 'nowrap', pointerEvents: 'none',
    });
    this.highlightBox.appendChild(label);

    document.body.appendChild(this.highlightBox);
  }

  _removeHighlightBox() {
    this.highlightBox?.remove();
    this.highlightBox = null;
  }

  _highlight(element) {
    if (!this.highlightBox || !element) return;
    const rect = element.getBoundingClientRect();
    Object.assign(this.highlightBox.style, {
      top: `${rect.top + window.scrollY}px`,
      left: `${rect.left + window.scrollX}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      display: 'block',
    });
    const label = this.highlightBox.querySelector('#qa-pick-label');
    if (label) {
      const tag = element.tagName.toLowerCase();
      const id = element.id ? `#${element.id}` : '';
      const cls = element.className && typeof element.className === 'string'
        ? `.${element.className.split(' ').filter(Boolean).slice(0, 2).join('.')}`
        : '';
      label.textContent = `${tag}${id}${cls}`;
    }
  }

  _showConfirmDialog(element) {
    this._removeConfirmDialog();
    this._removeHighlightBox();

    // Green pulsing highlight on selected element
    const rect = element.getBoundingClientRect();
    const greenBox = document.createElement('div');
    greenBox.id = 'qa-confirm-highlight';
    Object.assign(greenBox.style, {
      position: 'absolute',
      top: `${rect.top + window.scrollY}px`,
      left: `${rect.left + window.scrollX}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      border: `3px solid ${T.brand[500]}`,
      backgroundColor: alpha(T.brand[500], 0.12),
      boxShadow: `0 0 12px ${alpha(T.brand[500], 0.5)}`,
      pointerEvents: 'none', zIndex: '2147483644',
      borderRadius: '4px',
      animation: 'qa-confirm-pulse 1.5s infinite',
    });
    document.body.appendChild(greenBox);

    // Confirmation dialog
    const dialog = document.createElement('div');
    dialog.className = 'qa-confirm-dialog';
    dialog.dataset.qaExtension = 'true';
    Object.assign(dialog.style, {
      position: 'fixed',
      top: `${Math.min(rect.bottom + 10, window.innerHeight - 180)}px`,
      left: `${Math.max(rect.left, 20)}px`,
      width: '280px',
      backgroundColor: T.neutral[0], borderRadius: T.radius.lg, border: `1px solid ${T.neutral[200]}`,
      boxShadow: T.shadow.lg, zIndex: '2147483647',
      fontFamily: fontStack, fontFeatureSettings: '"cv11", "ss01"', WebkitFontSmoothing: 'antialiased',
      overflow: 'hidden',
      animation: 'qa-dialog-slide 0.2s ease-out',
    });

    // Page text goes into this dialog as text: an id or a caption containing markup (a
    // comment the site itself shows escaped) must not become elements inside the page.
    const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const tag = esc(element.tagName.toLowerCase());
    const id = element.id ? ` id="${esc(element.id)}"` : '';
    const text = esc(element.textContent?.trim().substring(0, 60) || '');

    dialog.innerHTML = `
      <div style="padding: 14px;">
        <div style="font-size: 13px; font-weight: 600; letter-spacing: -0.01em; color: ${T.neutral[950]}; margin-bottom: 8px;">
          Use this element?
        </div>
        <div style="background: ${T.neutral[50]}; border: 1px solid ${T.neutral[200]}; padding: 8px 10px; border-radius: ${T.radius.md}; margin-bottom: 6px;">
          <code style="font-size: 11px; font-family: ${monoStack.replace(/"/g, "'")}; color: ${T.neutral[900]}; word-break: break-all;">
            &lt;${tag}${id}&gt;
          </code>
        </div>
        ${text ? `<div style="font-size: 11px; color: ${T.neutral[500]}; margin-bottom: 10px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">"${text}"</div>` : ''}
        <div style="display: flex; gap: 8px;">
          <button id="qa-pick-another" style="
            flex: 1; height: 30px; border-radius: ${T.radius.md}; font-family: inherit;
            border: 1px solid ${T.neutral[300]}; background: ${T.neutral[0]};
            font-size: 12px; font-weight: 500; cursor: pointer; color: ${T.neutral[800]};
          ">Pick another</button>
          <button id="qa-confirm-pick" style="
            flex: 1; height: 30px; border-radius: ${T.radius.md}; font-family: inherit;
            border: 1px solid ${T.brand[600]}; background: ${T.brand[600]}; color: ${T.neutral[0]};
            font-size: 12px; font-weight: 600; cursor: pointer;
          ">Confirm</button>
        </div>
      </div>
    `;

    document.body.appendChild(dialog);
    this.confirmDialog = dialog;

    dialog.querySelector('#qa-confirm-pick').addEventListener('click', () => this.confirmSelection());
    dialog.querySelector('#qa-pick-another').addEventListener('click', () => this.pickAnother());
  }

  _removeConfirmDialog() {
    this.confirmDialog?.remove();
    this.confirmDialog = null;
    document.getElementById('qa-confirm-highlight')?.remove();
    // Re-create highlight box for continued picking
    if (this.isPickMode && !this.highlightBox) {
      this._createHighlightBox();
    }
  }

  _clearMappedHighlights() {
    this.mappedHighlights.forEach(b => b.remove());
    this.mappedHighlights = [];
  }
}

export default ElementInspector;
