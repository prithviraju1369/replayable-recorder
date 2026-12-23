import { happenedAt } from './eventTime.js';
import { buildAction, buildAssertionAction, buildTextAssertionAction, buildDragAction, buildDragOffsetAction, buildScrollAction, buildPressAction, buildHoverAction, resolveClickTarget, resetSequence } from './ActionBuilder.js';
import { extractValue, uploadValue, isFillable, isTextEntry, isContentEditable, editingHost, secretFieldName } from './ValueExtractor.js';
import { generateSelectors } from '../selectors/SelectorGenerator.js';
import HoverTracker from './hoverTracker.js';
import { actedName } from './elementTree.js';
import { PageChangeWatch, actsOnSomething, somethingToClose, QUIET_MS } from './quietActs.js';

const NAMED_AT_CAPTURE = new Set(['click', 'dblclick', 'rightclick', 'hover']);

// What a click records while assert mode is on. Keys are the UI's "assert kind";
// values are the runner's action types (see runner/src/engine/testExecutor.js).
export const ASSERT_KINDS = {
  'element-visible': 'assert-element-visible',
  'element-not-visible': 'assert-element-not-visible',
  'text-visible': 'assert-text-visible',
  'text-not-visible': 'assert-text-not-visible',
  // Not recorded by the click itself: the click opens the "Element has…" panel
  // (`onElementPicked`), where the person chooses the element and the rules.
  'element-has': 'assert-element-has',
  // Same: a click chooses the part an accessibility scan covers (its panel saves the step).
  'accessible': 'assert-accessible',
  // Same: a click chooses the value to remember (its panel names it and saves the step).
  'remember': 'remember',
  // Same: a click on one item (or one cell) chooses the list it stands for.
  'list': 'assert-list',
  // Same: a click chooses the part to keep a picture of (its panel saves the step).
  'looks-same': 'assert-looks-same',
  // "Something on the page" (the one way to check since 2026-11-29): a click opens a small
  // card for that thing; a second click on another value makes the two a selection.
  'thing': 'assert-element-has',
};
export const DEFAULT_ASSERT_KIND = 'element-visible';

const EXTENSION_OVERLAY_SELECTOR = '#qa-capture-overlay';
const EXTENSION_BODY_MARKER = '[data-qa-extension="true"]';
// Collapses the same event re-dispatched by the page within a few ms (a label forwarding
// a click to its input, frameworks re-firing change). A second deliberate click on the same
// button a little later ("Add to cart" twice) must stay two steps, so this is short.
const DEBOUNCE_MS = 80;
const SCROLL_SETTLE_MS = 350;
// A scroll is a step only when the user caused it: a wheel or touch move, a scrolling key
// or a press (scrollbar drag) shortly before it started. Pages scroll by themselves all
// the time (carousels, chat logs, scrollIntoView after a route change, anchors), and a
// replayed step for each of those is noise that moves the page under the next action.
const SCROLL_INTENT_MS = 1500;
const SCROLL_INTENT_EVENTS = ['wheel', 'touchmove', 'pointerdown', 'mousedown', 'keydown'];
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End', ' ', 'Spacebar']);
// Below this, a mousedown→mouseup pair is a plain click (already handled by the
// click listener), not a pixel-based drag — avoids double-recording every click.
const DRAG_OFFSET_THRESHOLD_PX = 5;
// While the user picks an element to assert, the page must not react to the pick at all:
// handlers on press and release (menus that open on mousedown, drag starts, focus changes)
// are stopped as well as the click.
const ASSERT_SUPPRESSED_EVENTS = ['pointerdown', 'mousedown', 'pointerup', 'mouseup'];

// Text that arrives in a field within this long of a key going down in it was brought by
// the keyboard (`_cameFromKey`). The two are milliseconds apart; an IME can take longer.
const KEY_TO_TEXT_MS = 1000;

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Fn', 'OS']);
// Shortcuts the browser keeps for itself (new tab, close, reload, address bar): the page
// never acts on them and a replay must not send them.
const HISTORY_SHORTCUTS = new Set(['[', ']', 'ArrowLeft', 'ArrowRight']);
const BROWSER_SHORTCUTS = new Set(['t', 'n', 'w', 'q', 'r', 'l', 'Tab', 'F5']);
// In a text field these edit or move through the text; the fill that follows carries the
// result, and a replayed paste would paste whatever the runner's clipboard holds.
const TEXT_EDIT_SHORTCUTS = new Set(['a', 'c', 'v', 'x', 'z', 'y', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Backspace', 'Delete', 'Home', 'End']);

// The `press` value (Playwright key form) for a keydown, or null when the key is not a
// step: plain typing (the fill has it), Tab, modifier keys alone, caret movement inside a
// text field. `textEntry` says the focused element is one the keyboard types into;
// `takesKeys` that a plain character may be going into something (see shortcutKeyAllowed;
// the recorder passes its verdict). Pure.
// `mac`: the recording is made on a Mac (true) or not (false). A shortcut (Cmd there, Ctrl elsewhere) is kept
// as `ControlOrMeta+k`: the test presses the one of the computer it runs on. The other of the two stays itself.
export function keyToPress({ key, ctrlKey = false, metaKey = false, altKey = false, shiftKey = false } = {}, { textEntry = false, takesKeys = textEntry, mac = null } = {}) {
  if (!key || MODIFIER_KEYS.has(key) || key === 'Unidentified' || key === 'Dead' || key === 'Process') return null;
  const name = key === ' ' ? 'Space' : (key.length === 1 ? key.toLowerCase() : key);
  const withModifiers = (mods) => [...mods, name].join('+');
  if (ctrlKey || metaKey) {
    if (BROWSER_SHORTCUTS.has(name)) return null;
    // The browser's own Back and Forward (Cmd+[ / Cmd+], Cmd+Left / Cmd+Right): the move in
    // the history is the step ("Go back"), not a key pressed on the page as well.
    if (metaKey && !ctrlKey && HISTORY_SHORTCUTS.has(name) && !(textEntry && name.startsWith('Arrow'))) return null;
    if (textEntry && TEXT_EDIT_SHORTCUTS.has(name)) return null;
    if (mac != null && ctrlKey !== metaKey && metaKey === mac) return withModifiers(['ControlOrMeta', altKey && 'Alt', shiftKey && 'Shift'].filter(Boolean));
    return withModifiers([ctrlKey && 'Control', metaKey && 'Meta', altKey && 'Alt', shiftKey && 'Shift'].filter(Boolean));
  }
  if (altKey) return null; // Alt alone composes characters (macOS) or opens browser menus
  switch (key) {
    case 'Enter': return shiftKey ? 'Shift+Enter' : 'Enter';
    case 'Escape': return 'Escape';
    // Up/Down move through suggestion lists and menus, also from inside a field.
    case 'ArrowUp': case 'ArrowDown': return shiftKey ? (textEntry ? null : `Shift+${key}`) : key;
    case 'ArrowLeft': case 'ArrowRight': return textEntry ? null : (shiftKey ? `Shift+${key}` : key);
    case 'Backspace': case 'Delete': return textEntry ? null : key;
    default:
      // A single character pressed while nothing can be typed into is a page shortcut
      // (`/` to search, `j` / `k` to move, `?` for help). Only the characters shortcuts
      // are made of: letters and a little punctuation. Never a digit, so a PIN or a
      // one-time code typed into a widget this code failed to recognise as a field can
      // never become steps. Space is left out too: on a button it is the click that
      // follows, on the page it is the scroll.
      return SHORTCUT_CHARACTER.test(key) && !takesKeys ? key : null;
  }
}

const SHORTCUT_CHARACTER = /^[a-zA-Z/?.,[\]]$/;
const TEXT_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'spinbutton']);
const TEXT_ROLE_SELECTOR = '[role="textbox"], [role="searchbox"], [role="combobox"], [role="spinbutton"]';

// Whether an element could be taking typed text in a way this code cannot see: a custom
// element or a shadow host (its real field is inside, open or closed), an ARIA text
// role on it or around it, an editable region, a native form control, or a frame.
function mayTakeText(el) {
  if (!el || el.nodeType !== 1) return false;
  const tag = String(el.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'IFRAME' || tag === 'FRAME' || tag === 'OBJECT' || tag === 'EMBED') return true;
  if (tag.includes('-')) return true;
  let shadow = el.shadowRoot || null;
  if (!shadow) { try { shadow = (typeof chrome !== 'undefined' && chrome.dom && chrome.dom.openOrClosedShadowRoot) ? chrome.dom.openOrClosedShadowRoot(el) : null; } catch { shadow = null; } }
  if (shadow) return true;
  if (TEXT_ROLES.has(String(el.getAttribute('role') || '').trim().toLowerCase())) return true;
  try { if (el.closest(TEXT_ROLE_SELECTOR)) return true; } catch { return true; }
  if (isContentEditable(el)) return true;
  // Inside a shadow tree: the host answers for it.
  const root = typeof el.getRootNode === 'function' ? el.getRootNode() : null;
  if (root && root.host) return true;
  return false;
}

// Whether a plain character pressed now is a page shortcut worth a step. Deliberately
// narrow: the key went to the page itself (body / html) or to an element that clearly
// takes no text (a button, a link, plain content), and neither that element nor the one
// holding the focus could be a text field in disguise. Anything in doubt is not recorded:
// a missing shortcut step is a gap in a test, a recorded keystroke could be a secret.
export function shortcutKeyAllowed(target, activeElement = (typeof document !== 'undefined' ? document.activeElement : null)) {
  if (!target || target.nodeType !== 1) return false;
  try { if (typeof window !== 'undefined' && window.top !== window) return false; } catch { return false; } // inside a frame
  if (mayTakeText(target)) return false;
  if (activeElement && activeElement !== target && mayTakeText(activeElement)) return false;
  return true;
}

// A press-and-move that selected text is reading, not dragging: there is nothing to
// replay. `before` / `after` are the page's selected text at press and at release;
// `fieldRange` says the pressed text field holds a selection at release. Pure.
export function isTextSelectionDrag({ before = '', after = '', fieldRange = false } = {}) {
  if (fieldRange) return true;
  return !!after && after !== before;
}

// Whether the user can see (and so directly operate) the element. A custom-styled
// checkbox keeps its native input in the page but hidden: display none, zero opacity,
// clipped to a pixel, or parked off the edge of the document.
export function isElementVisible(el) {
  try {
    const view = el.ownerDocument.defaultView;
    if (typeof el.checkVisibility === 'function') {
      if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    } else {
      if (view.getComputedStyle(el).visibility === 'hidden') return false;
      for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
        if (cur.hidden) return false;
        const cs = view.getComputedStyle(cur);
        if (cs.display === 'none' || (cs.opacity !== '' && Number(cs.opacity) === 0)) return false;
      }
    }
    // Size and position only mean something where there is layout (not in jsdom).
    const root = el.ownerDocument.documentElement.getBoundingClientRect();
    if (root.width > 0) {
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) return false;
      if (r.right + (view.scrollX || 0) < 0 || r.bottom + (view.scrollY || 0) < 0) return false;
    }
    return true;
  } catch { return true; }
}

function selectedText() {
  try { const sel = window.getSelection && window.getSelection(); return sel && !sel.isCollapsed ? String(sel) : ''; } catch { return ''; }
}
// A text field keeps its selection to itself (it is not in the page's selection).
function hasFieldSelection(el) {
  if (!el || (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') || !isTextEntry(el)) return false;
  try { return typeof el.selectionStart === 'number' && el.selectionEnd > el.selectionStart; } catch { return false; }
}

const inputKind = (el) => (el && el.tagName === 'INPUT' ? String(el.type || '').toLowerCase() : '');
const isToggle = (el) => { const t = inputKind(el); return t === 'checkbox' || t === 'radio'; };

class EventRecorder {
  constructor(onAction) {
    this.onAction = onAction;
    this.isActive = false;
    this.assertMode = false;
    this.assertKind = DEFAULT_ASSERT_KIND;
    this.onAssertSkipped = null; // (reason, element) — e.g. text assert on an element with no text
    this.onElementPicked = null; // (element) — "Element has…": a click picks the element, the panel does the rest
    this.ownsKey = null;          // (keydown event) → true when the extension UI consumes that key
    this.suppressed = false;      // another page tool (spacing measurer, element pick) owns clicks
    this._scrollTimers = new Map(); // scroll target → settle timer
    this._lastScroll = new Map();   // scroll target → last recorded position
    this.lastActionKey = null;
    this.lastActionTime = 0;
    this._handlers = {};
    // Text being typed that has not become a step yet: { el, value, startedAt, locatorValues,
    // typed }. `value` follows the `input` events; the fill is recorded (flushed) before the
    // next step, on change / blur, and before the page goes away. See flushPendingFill.
    this._pendingFill = null;
    this._keyIn = null;         // { el, at } of the last key that went down in a field (_cameFromKey)
    this._lastFill = null;      // { el, value } of the fill recorded last, to drop a repeat
    this._pendingEnter = null;  // an Enter keydown waiting to see whether it submits a form
    this._labelForward = null;  // { control, at }: the click a <label> is about to forward
    // A click on a visible checkbox or radio (or on its label), held for one tick: the
    // `change` that follows is the step (`check`, with the state it ended in), and the
    // click is only recorded when no change came (the page refused it, a radio that was
    // already chosen). Recording both was a Click and a Tick for one action.
    this._toggleClick = null;   // { control, target, at, locatorValues, timer }
    this._hover = new HoverTracker({ isExtensionElement: (el) => this._isExtensionElement(el) });
    // A click on nothing a person acts on, or an Escape with nothing open, waiting to see
    // whether the page reacts (recorder/quietActs.js): { record, since, focus, timer }.
    this._held = null;
    this._watch = new PageChangeWatch({ isOwn: (el) => this._isExtensionElement(el) });
    this._watch.onChange = (kind) => { const held = this._held; if (held && (kind === 'page' || held.focus)) this._settleHeld(true); };
  }

  // Starting does not record a step of its own. The page load is recorded by the content
  // script (one `navigate` or `wait-for-url` per load, see recorder/navigationStep.js);
  // emitting a navigate here as well was the duplicate on every load.
  start() {
    if (this.isActive) return;
    this.isActive = true;
    resetSequence();
    this._handlers.click = (e) => this._handleClick(e);
    this._handlers.dblclick = (e) => this._handleClick(e);
    this._handlers.contextmenu = (e) => this._handleClick(e);
    this._handlers.change = (e) => this._handleChange(e);
    this._handlers.input = (e) => this._handleInput(e);
    this._handlers.beforeinput = (e) => this._handleBeforeInput(e);
    this._handlers.focusout = (e) => this._handleFocusOut(e);
    this._handlers.scroll = (e) => this._handleScroll(e);
    this._handlers.keydown = (e) => this._handleKeydown(e);
    this._handlers.submit = (e) => this._handleSubmit(e);
    this._handlers.dragstart = (e) => this._handleDragStart(e);
    this._handlers.drop = (e) => this._handleDrop(e);
    this._handlers.mousedown = (e) => this._handleMouseDown(e);
    this._handlers.mouseup = (e) => this._handleMouseUp(e);
    // Listeners sit on the document, where an event from inside an open shadow root is
    // retargeted to its host. The real target is the first node of the composed path; it
    // is pinned onto the event so every handler (and ActionBuilder) sees the element the
    // user actually touched.
    const retarget = (handler) => (event) => {
      const path = typeof event.composedPath === 'function' ? event.composedPath() : null;
      const deep = path && path[0];
      if (deep && deep !== event.target && typeof Element !== 'undefined' && deep instanceof Element) {
        try { Object.defineProperty(event, 'target', { value: deep, configurable: true }); } catch { /* read-only event */ }
      }
      handler(event);
    };
    for (const [event, handler] of Object.entries(this._handlers)) {
      this._handlers[event] = retarget(handler);
      document.addEventListener(event, this._handlers[event], true);
    }
    // On the window, ahead of anything the page registered on the document.
    this._suppressForAssert = (event) => {
      // Alt held while recording is the shortcut into a check: that press is not the page's either.
      if (!this.isActive || this.suppressed || !(this.assertMode || (event.altKey && typeof this.onAltPick === 'function'))) return;
      const path = typeof event.composedPath === 'function' ? event.composedPath() : null;
      const target = (path && path[0] && path[0].nodeType === 1) ? path[0] : event.target;
      if (!target || target.nodeType !== 1) return;
      const onPage = !this._isExtensionElement(target);
      // The overlay keeps working: a press on it is its own, and so is the release that
      // ends it, wherever the pointer is by then (dragging the toolbar or a panel).
      if (event.type.endsWith('down')) { this._pressOnPage = onPage; if (!onPage) return; }
      else if (!onPage || this._pressOnPage === false) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      // A greyed-out control gets the press and never a click: the release is the pick.
      const off = event.type === 'pointerup' && event.button === 0 && target.closest ? target.closest('button, input, select, textarea, fieldset[disabled] *') : null;
      if (off && off.matches(':disabled')) {
        const alt = !this.assertMode;
        clearTimeout(this._disabledPick);
        this._disabledPick = setTimeout(() => {
          if (!this.isActive || this.suppressed || !off.isConnected) return;
          if (alt) this.onAltPick?.(off);
          else if (this.assertMode) { const action = this._buildAssertion({ type: 'click', target: off }); if (action) this._emit(action, off); }
        }, 60);
      }
    };
    for (const type of ASSERT_SUPPRESSED_EVENTS) window.addEventListener(type, this._suppressForAssert, true);
    this._noteScrollIntent = (event) => {
      if (event.type === 'keydown' && !SCROLL_KEYS.has(event.key)) return;
      // A press only means scrolling when it lands on a scrollbar; an ordinary click after
      // which the app scrolls by itself (back to the top on a new view) is not the user.
      if (event.type === 'pointerdown' || event.type === 'mousedown') {
        const el = event.target, root = document.documentElement;
        const onPageBar = event.clientX >= root.clientWidth || event.clientY >= root.clientHeight;
        const onOwnBar = el && el.nodeType === 1 && el.clientWidth > 0 && (event.offsetX >= el.clientWidth || event.offsetY >= el.clientHeight);
        if (!onPageBar && !onOwnBar) return;
      }
      this._scrollIntentAt = Date.now();
    };
    for (const type of SCROLL_INTENT_EVENTS) window.addEventListener(type, this._noteScrollIntent, { capture: true, passive: true });
    this._hover.start();
    this._watch.start();
  }

  // Every step except scrolls goes out through here, so the hover tracker knows a step was
  // recorded (what appears after it is that step's doing, not a hover's).
  // The time of a step the person makes now: when they did it (recorder/eventTime.js), and after
  // the step before it, which can have been recorded between the press of a button and its click
  // (a field whose `change` came when it lost the focus). `room`: for the hovers it needs first.
  _stepTime(at, room = 0) { return Math.max(at, (this._lastStepAt || 0) + 1 + room); }

  // A click is made with the press: a page can act on the press already, and a run's click
  // presses too. Without a press of its own (a script, the keyboard) it is the key's time, or
  // the event's.
  _clickTime(event, now) {
    const pressed = this._pressed;
    if ((event.type === 'click' || event.type === 'dblclick') && event.detail > 0 && pressed && now - pressed.at < 5000) return pressed.at;
    return this._pendingEnter ? this._pendingEnter.at : happenedAt(event, now);
  }

  _emit(action, element) {
    // A click or key still waiting to see whether it did anything comes first, or not at all.
    this._settleHeld();
    // What was typed into a secret field on this page, so the capture can remove it from
    // request and response bodies whatever field name the page sends it under.
    if (action && action.secretValue) (this.secretValues || (this.secretValues = new Set())).add(action.secretValue);
    // What the person saw on what they clicked or pointed at, and the item it sits in: the
    // step's NAME ("Click “Add to cart” in “Sauce Labs Backpack”"). How the step finds the
    // button (its locators, its value) is untouched; no engine reads this of such a step.
    if (action && element && NAMED_AT_CAPTURE.has(action.actionType) && !action.visualCheckData) {
      let said = null;
      try { said = actedName(resolveClickTarget(element)); } catch { said = null; }
      if (said) action.visualCheckData = said;
    }
    this._hover.noteStep();
    if (action && action.capturedAt) this._lastStepAt = Math.max(this._lastStepAt || 0, action.capturedAt);
    this.onAction(action, element);
  }

  // Scrolling is recorded as one step per burst (SCROLL_SETTLE_MS of quiet), with the final
  // position, so lazy-loaded content and scroll-triggered requests replay the same way.
  _handleScroll(event) {
    if (!this.isActive || this.suppressed || this.assertMode) return;
    const t = event.target;
    const isDoc = t === document || t === document.documentElement || t === document.body;
    if (!isDoc && (!(t instanceof Element) || this._isExtensionElement(t))) return;
    const key = isDoc ? document : t;
    const pending = this._scrollTimers.get(key);
    // Not the user's doing (no wheel, touch, key or press just before it began): not a step.
    if (!pending && !(this._scrollIntentAt && Date.now() - this._scrollIntentAt <= SCROLL_INTENT_MS)) return;
    const startedAt = pending?.startedAt ?? Date.now();
    clearTimeout(pending?.timer);
    const timer = setTimeout(() => {
      this._scrollTimers.delete(key);
      if (!this.isActive) return;
      const position = isDoc ? { x: Math.round(window.scrollX), y: Math.round(window.scrollY) } : { left: Math.round(t.scrollLeft), top: Math.round(t.scrollTop) };
      const last = this._lastScroll.get(key);
      if (last && JSON.stringify(last) === JSON.stringify(position)) return;
      this._lastScroll.set(key, position);
      this.onAction(buildScrollAction(isDoc ? document : t, position, startedAt), isDoc ? document.documentElement : t);
    }, SCROLL_SETTLE_MS);
    this._scrollTimers.set(key, { timer, startedAt });
  }

  stop() {
    this.flushPending(); // text typed just before Stop is still a step
    this.isActive = false;
    for (const pending of this._scrollTimers.values()) clearTimeout(pending.timer);
    this._scrollTimers.clear();
    this.assertMode = false;
    this._dragSourceElement = null;
    this._mouseDownPos = null;
    this._pendingFill = null; this._lastFill = null; this._pendingEnter = null; this._labelForward = null; this._preFill = null; this._pressed = null; this._keyIn = null;
    if (this._toggleClick) { clearTimeout(this._toggleClick.timer); this._toggleClick = null; }
    if (this._held) { clearTimeout(this._held.timer); this._held = null; }
    for (const [event, handler] of Object.entries(this._handlers)) document.removeEventListener(event, handler, true);
    this._handlers = {};
    if (this._suppressForAssert) for (const type of ASSERT_SUPPRESSED_EVENTS) window.removeEventListener(type, this._suppressForAssert, true);
    if (this._noteScrollIntent) for (const type of SCROLL_INTENT_EVENTS) window.removeEventListener(type, this._noteScrollIntent, true);
    this._noteScrollIntent = null; this._scrollIntentAt = 0;
    this._suppressForAssert = null;
    this._hover.stop();
    this._watch.stop();
  }

  pause() { this.flushPending(); this.isActive = false; }
  resume() { this.isActive = true; }

  // Spacing measurement and Figma element picking consume page clicks for their own
  // purpose; those clicks must not also become recorded steps. Independent of pause so
  // the user's pause state survives entering and leaving those tools.
  setSuppressed(on) { this.suppressed = !!on; }

  // A check on something that is there only while the pointer rests on H: "Point at H" comes
  // first, or the run looks for it with nothing open. `before`: the check's time.
  // [] when none; a menu inside a menu needs one for each level, the outermost first.
  hoverShowing(el) {
    const on = [];
    for (let h = this._hover.hoverShowing(el); h && !on.includes(h) && on.length < 4; h = this._hover.hoverShowing(h)) on.unshift(h);
    return on;
  }
  hoverNow() { const h = this._hover.hoverNow(); return h ? [...this.hoverShowing(h), h] : []; }
  recordHovers(on, before = Date.now()) { on.filter(h => h.isConnected).forEach((h, i, all) => this._emit(buildHoverAction(h, before - (all.length - i)), h)); }

  setAssertMode(enabled, kind) {
    if (enabled) this.flushPending(); // what was typed comes before the check
    this.assertMode = !!enabled;
    if (kind) this.setAssertKind(kind);
  }

  setAssertKind(kind) {
    this.assertKind = ASSERT_KINDS[kind] ? kind : DEFAULT_ASSERT_KIND;
  }

  // Whether the element holds a secret, remembered from the first time it looked like one:
  // a "show password" toggle turns the same input into type=text, and its content is
  // still the password.
  _secretOf(el) {
    if (!el || typeof el !== 'object') return null;
    if (!this._secretNames) this._secretNames = new WeakMap();
    const now = secretFieldName(el);
    if (now) this._secretNames.set(el, now);
    return now || this._secretNames.get(el) || null;
  }

  // ---- Pending fill -------------------------------------------------------------------
  // Typed text becomes ONE fill step, stamped at the first keystroke, recorded at the
  // moment something else happens. The value comes from the last `input` event rather
  // than from the element when the fill is recorded: by then an autocomplete may have
  // cleared the field or removed it from the page.

  // The field's selectors are taken before the first character lands and used for the
  // fill whenever it is recorded: by then the page shows what the typing (or the click
  // after it) produced, and a selector anchored on that text would not match at replay,
  // where the step runs before any of it exists.
  _handleBeforeInput(event) {
    if (!this.isActive || this.suppressed || this.assertMode || this._isExtensionElement(event.target)) return;
    let el = event.target;
    if (!isFillable(el)) return;
    if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') el = editingHost(el) || el;
    this._secretOf(el);
    if (this._pendingFill && this._pendingFill.el === el) return;
    if (this._preFill && this._preFill.el === el) return;
    try { this._preFill = { el, locatorValues: generateSelectors(el) }; } catch { this._preFill = null; }
  }

  _handleInput(event) {
    if (!this.isActive || this.suppressed || this.assertMode || this._isExtensionElement(event.target)) return;
    let el = event.target;
    if (!isFillable(el)) return; // checkboxes, radios, file inputs and selects fire `input` too
    if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') el = editingHost(el) || el;
    if (this._pendingEnter && this._pendingEnter.el === el) this._pendingEnter.typed = true; // Enter made a new line
    if (this._pendingFill && this._pendingFill.el !== el) this.flushPendingFill();
    if (!this._pendingFill) {
      let locatorValues = this._preFill && this._preFill.el === el ? this._preFill.locatorValues : null;
      this._preFill = null;
      if (!locatorValues) { try { locatorValues = generateSelectors(el); } catch { locatorValues = []; } }
      this._pendingFill = { el, startedAt: this._cameFromKey(el) ? this._keyIn.at : happenedAt(event), value: '', locatorValues, typed: false };
    }
    this._secretOf(el);
    if (this._cameFromKey(el)) this._pendingFill.typed = true;
    this._pendingFill.value = extractValue({ target: el });
  }

  // ---- How the text was entered --------------------------------------------------------
  // A fill says whether the keyboard brought its text (`typed`), because pages can tell: a
  // form whose script turns its button on at "keyup" stays disabled when the same text is
  // set without a key, which is how every fill used to be replayed (a real shop's sign-in,
  // 2026-11-24). The replay then presses the keys again; a fill that is not typed is set
  // in one go, as before.
  // The test is the page's own view: a key went down in this field just before text
  // arrived in it. That covers typing, an IME, and a paste made with the keyboard (the page
  // saw the keys of the shortcut). Text that arrives with no key (a paste from the menu,
  // a drop, the browser's autofill chosen with the mouse, a date picker, a script) is not
  // typed. One typed character makes the whole fill typed: a field takes one fill step.
  _noteKeyIn(target, at = Date.now()) {
    let el = target;
    if (!el || !isFillable(el)) { this._keyIn = null; return; }
    if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') el = editingHost(el) || el;
    this._keyIn = { el, at };
  }
  _cameFromKey(el) {
    const k = this._keyIn;
    return !!k && k.el === el && Date.now() - k.at <= KEY_TO_TEXT_MS;
  }

  // Records the pending fill, if any. `value` overrides the tracked text (a `change` event
  // reports the committed value). Always clears the pending state, stamp included.
  flushPendingFill({ value } = {}) {
    const pending = this._pendingFill;
    if (!pending) return;
    this._pendingFill = null;
    const el = pending.el;
    const action = buildAction({ type: 'change', target: el }, {
      actionType: 'fill', value: value ?? pending.value ?? '', capturedAt: pending.startedAt,
      ...(pending.locatorValues && pending.locatorValues.length ? { locatorValues: pending.locatorValues } : {}),
      secretName: this._secretOf(el),
      typed: pending.typed === true,
    });
    // What was typed, not the placeholder a secret field's step holds: `change` compares with it.
    this._lastFill = { el, value: action.secretValue ?? action.value };
    this._emit(action, el);
  }

  // Everything held back: an Enter still waiting for its verdict, then the typed text.
  // Called before steps the content script records itself, on pause/stop and on unload.
  flushPending() {
    this._settleHeld();
    this._resolveToggleClick();
    this._resolvePendingEnter();
    this.flushPendingFill();
  }

  _handleFocusOut(event) {
    if (this._pendingFill && event.target === this._pendingFill.el) this.flushPendingFill();
  }

  _recordFill(el, value) {
    const action = buildAction({ type: 'change', target: el }, { actionType: 'fill', value, secretName: this._secretOf(el) });
    this._lastFill = { el, value: action.secretValue ?? action.value };
    this._emit(action, el);
  }

  _handleChange(event) {
    if (!this.isActive || this.suppressed || this.assertMode) return;
    const el = event.target;
    if (this._isExtensionElement(el)) return;

    if (el.tagName === 'SELECT') {
      this.flushPendingFill();
      // (A second choice in such a list is a change of its own, however soon it comes.)
      if (!el.multiple && this._isDuplicate(event)) return;
      // A list that takes several: all that are chosen now, not the first of them.
      this._emit(buildAction(event, el.multiple ? { value: JSON.stringify(Array.from(el.selectedOptions || []).map(o => (o.text || o.value || '').trim())) } : undefined), el);
      return;
    }
    if (isToggle(el)) {
      // A hidden native input belongs to a custom-styled control: the click on its label
      // or wrapper is already a step and replays the change.
      if (!isElementVisible(el)) return;
      // The click that caused this change (on the control or its label) is not a second step.
      const held = this._toggleClick;
      if (held && held.control === el) { this._toggleClick = null; clearTimeout(held.timer); }
      else this._resolveToggleClick();
      this.flushPendingFill();
      if (this._isDuplicate(event)) return;
      this._emit(buildAction(event, { actionType: 'check', value: String(!!el.checked), ...(held && held.control === el ? { capturedAt: held.at } : {}) }), el);
      return;
    }
    if (inputKind(el) === 'file') {
      if (!el.files || el.files.length === 0) return; // the picker was cancelled
      this.flushPendingFill();
      this._emit(buildAction(event, { actionType: 'upload', value: uploadValue(el) }), el);
      return;
    }
    if (!isFillable(el)) return;
    const value = extractValue({ target: el });
    if (this._pendingFill && this._pendingFill.el === el) { this.flushPendingFill({ value }); return; }
    this.flushPendingFill();
    // The text was already recorded (flushed before a click or key press) and `change`
    // only confirms it on blur.
    if (this._lastFill && this._lastFill.el === el && this._lastFill.value === value) return;
    // A value that arrived without typing (date picker, autofill, script + change).
    this._recordFill(el, value);
  }

  // ---- A click or a key that may have done nothing (recorder/quietActs.js) ---------------

  // Holds a step until the page has reacted. `since`: from when a change counts (the press
  // of the click); `focus`: the focus moving or a field's text changing counts too (a key).
  _hold(record, { since = Date.now(), focus = false } = {}) {
    this._settleHeld();
    const held = { record, since, focus, timer: null };
    held.timer = setTimeout(() => { if (this._held === held) this._settleHeld(); }, QUIET_MS);
    this._held = held;
    // The page had already reacted (a widget that acts on the press, before the click).
    if (this._watch.since(since, { focus })) this._settleHeld(true);
  }
  // Records the held step when the page changed since it was made; forgets it otherwise.
  _settleHeld(changed = false) {
    const held = this._held;
    if (!held) return;
    this._held = null;
    clearTimeout(held.timer);
    if (!this.isActive) return;
    if (changed || this._watch.since(held.since, { focus: held.focus })) held.record();
    else if (typeof this.onQuietAct === 'function') { try { this.onQuietAct(); } catch { /* a notice only */ } }
  }
  // Told from outside: the page sent a request (started at `startedAt`), or is being left.
  noteChange(startedAt = null) {
    if (startedAt != null && this._held && Number(startedAt) < this._held.since - 50) return;
    this._watch.noteChange();
  }

  // ---- Clicks -------------------------------------------------------------------------

  _handleClick(event) {
    if (event.type === 'click') clearTimeout(this._disabledPick);
    if (!this.isActive || this.suppressed) return;
    if (this._isExtensionElement(event.target)) return;

    // Alt+click while recording: "check this", without opening the menu first. The click is
    // not the page's (with Alt held the browser would download a link) and is not a step.
    if (!this.assertMode && event.altKey && typeof this.onAltPick === 'function') {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.type === 'click') { const el = event.target; setTimeout(() => this.onAltPick?.(el), 0); }
      return;
    }
    if (this.assertMode) {
      // Only clicks capture assertions; the event is swallowed so buttons, links and the
      // page's own context menu do not fire.
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.type === 'click') {
        const action = this._buildAssertion(event);
        if (action) this.onAction(action, event.target);
      }
      return;
    }

    const raw = event.target;
    const type = event.type;
    const now = Date.now();
    if (type === 'click' && this._pressed) {
      const pressed = this._pressed;
      // The pressed element went away during the press; the browser sends the click to a
      // common ancestor or not at all. The step is the element the user pressed.
      if (pressed.lost && !pressed.clicked) { this._recordLostClick(pressed); return; }
      pressed.clicked = true;
    }
    if (type === 'click') {
      // The click a <label> forwards to its control repeats the click on the label.
      const forwarded = this._labelForward;
      this._labelForward = null;
      if (forwarded && forwarded.control === raw && now - forwarded.at < DEBOUNCE_MS) return;
      // A click event on a control the user cannot see was dispatched by the page (a
      // styled wrapper calling input.click()); the user's own click is already a step.
      // A file input's click only opens the system picker; the `upload` step has the files.
      if (inputKind(raw) === 'file') return;
      // An option of a list that is open on the page: choosing it is the `change` step.
      if (raw.tagName === 'OPTION' && raw.closest('select')) return;
      if (isToggle(raw) && !isElementVisible(raw)) return;
    }
    const target = resolveClickTarget(raw);
    // The page pressed a button of its own that is not on show (a chat page keeps a second send
    // button for later and presses it at Enter): what the person did, the Enter or the click
    // before it, is the step. As a step the hidden button could never be clicked in a run.
    if (type === 'click' && (this._pendingEnter || event.isTrusted === false) && !isElementVisible(raw) && !isElementVisible(target)) return;
    // A click that arrives while an Enter keydown is being dispatched is that Enter's
    // doing (the focused button, or the form's default button): the click is the step.
    if (this._pendingEnter) this._pendingEnter.handled = true;

    const synthetic = { type, target };
    if (this._isDuplicate(synthetic)) return;
    let at = this._clickTime(event, now);
    this._resolveToggleClick(); // an earlier held click comes first
    this.flushPendingFill();
    at = this._stepTime(at);
    let hoverStep = null;
    if (type === 'click') {
      const label = typeof target.closest === 'function' ? target.closest('label') : null;
      if (label && label.control && label.control !== raw) this._labelForward = { control: label.control, at: now };
      const hovered = this._hover.hoversBeforeClick(target, now);
      if (hovered.length) { at = this._stepTime(at, hovered.length); hoverStep = () => this.recordHovers(hovered, at); }
      const control = isToggle(raw) ? raw : (label && isToggle(label.control) ? label.control : null);
      if (control && !control.disabled && isElementVisible(control)) {
        if (hoverStep) hoverStep();
        let locatorValues = null;
        try { locatorValues = generateSelectors(target); } catch { /* generated when recorded */ }
        const held = { control, target, at, locatorValues };
        held.timer = setTimeout(() => { if (this._toggleClick === held) this._resolveToggleClick(); }, 0);
        this._toggleClick = held;
        this._hover.noteClick(now, target);
        return;
      }
    }
    const action = buildAction(synthetic, { capturedAt: at, secretName: this._secretOf(target), clickPoint: clickPointIn(target, event) });
    // A click with a key held (add to the selection, open in a new tab) is its own step.
    const keys = type === 'click' ? [event.ctrlKey && 'Control', event.metaKey && 'Meta', event.shiftKey && 'Shift'].filter(Boolean) : [];
    if (keys.length) { action.actionType = 'element'; action.value = JSON.stringify({ do: 'click', keys: keys.map(k => (k === 'Control' || k === 'Meta' ? 'ControlOrMeta' : k)) }); }
    const record = () => { if (hoverStep) hoverStep(); this._emit(action, target); };
    // A click on nothing a person can act on (empty space, plain text) is a step only when
    // the page did something about it: held for a moment to see (recorder/quietActs.js).
    let quiet = false;
    if (type === 'click' && !keys.length) { try { quiet = !actsOnSomething(raw) && !actsOnSomething(target); } catch { quiet = false; } }
    if (quiet) {
      const pressedAt = this._pressed && now - this._pressed.at < 1500 ? this._pressed.at : now;
      this._hold(record, { since: Math.min(pressedAt, now) });
    } else record();
    if (type === 'click') this._hover.noteClick(now, target);
  }

  // Records the held click on a checkbox / radio when no `change` took its place.
  _resolveToggleClick() {
    const held = this._toggleClick;
    if (!held) return;
    this._toggleClick = null;
    clearTimeout(held.timer);
    if (!this.isActive) return;
    this._emit(buildAction({ type: 'click', target: held.target }, { capturedAt: held.at, ...(held.locatorValues && held.locatorValues.length ? { locatorValues: held.locatorValues } : {}) }), held.target);
  }

  // Remap submit events: target the actual submit button so replay can click an
  // interactive element rather than clicking the <form> container (which does nothing).
  // event.submitter is the button that triggered the submit; fall back to querying
  // the form's first [type="submit"] for Enter-key-triggered submissions.
  _handleSubmit(event) {
    if (!this.isActive || this.suppressed || this.assertMode) return;
    if (this._isExtensionElement(event.target)) return;
    const btn = event.submitter || event.target.querySelector('[type="submit"]');
    // No button to click: an Enter that submitted the form is recorded as the key press.
    if (!btn) return;
    // The same for a button that is not on show: it could not be clicked in a run.
    if (!isElementVisible(btn)) return;
    if (this._pendingEnter) this._pendingEnter.handled = true;
    this.flushPendingFill();
    const syntheticEvent = { type: 'click', target: btn };
    if (this._isDuplicate(syntheticEvent)) return;
    this._emit(buildAction(syntheticEvent, { capturedAt: this._stepTime(this._clickTime(event, Date.now())) }), btn);
  }

  // Element-to-element drag: dragstart's target is the source, the matching drop's
  // target is the drop zone. Only native HTML5 drag-and-drop fires these events —
  // libraries that implement dragging via mouse/pointer events instead aren't captured
  // here (see _handleMouseDown/_handleMouseUp for that case).
  _handleDragStart(event) {
    if (!this.isActive || this.suppressed || this.assertMode) return;
    if (this._isExtensionElement(event.target)) return;
    this._dragSourceElement = event.target;
  }

  _handleDrop(event) {
    if (!this.isActive || this.suppressed || this.assertMode) return;
    if (this._isExtensionElement(event.target)) return;
    if (!this._dragSourceElement) return; // drop with no matching dragstart we recorded
    const sourceEl = this._dragSourceElement;
    this._dragSourceElement = null;
    this.flushPendingFill();
    this._emit({ ...buildDragAction(sourceEl, event.target), capturedAt: this._stepTime(happenedAt(event)) }, sourceEl);
  }

  // Pixel-based drag: a mousedown→mouseup pair that moved more than the threshold is
  // treated as a drag (slider, resize handle, canvas); below it, it's a plain click,
  // already handled separately by the click listener.
  _handleMouseDown(event) {
    if (!this.isActive || this.suppressed || this.assertMode) return;
    if (event.button) return; // a right or middle button press is not a drag
    if (this._isExtensionElement(event.target)) return;
    this._mouseDownPos = { x: event.clientX, y: event.clientY, target: event.target, selection: selectedText() };
    // A control that acts on the press and then goes away (an autocomplete option, a menu
    // item) never gets a click event: the browser has nothing left to click. Its selectors
    // are taken now, while it is still on the page, in case that happens.
    const target = resolveClickTarget(event.target);
    let locatorValues = null;
    try { locatorValues = generateSelectors(target); } catch { /* no fallback click then */ }
    this._pressed = { target, locatorValues, at: happenedAt(event), clicked: false };
  }

  _handleMouseUp(event) {
    if (!this.isActive || this.suppressed || this.assertMode) return;
    if (this._isExtensionElement(event.target)) return;
    if (!this._mouseDownPos) return;
    const { x, y, target, selection } = this._mouseDownPos;
    this._mouseDownPos = null;
    const deltaX = event.clientX - x;
    const deltaY = event.clientY - y;
    if (Math.abs(deltaX) < DRAG_OFFSET_THRESHOLD_PX && Math.abs(deltaY) < DRAG_OFFSET_THRESHOLD_PX) {
      const pressed = this._pressed;
      // Still there and visible: the click event follows and records the step as usual.
      if (!pressed || !pressed.locatorValues || !pressed.locatorValues.length) return;
      if (pressed.target.isConnected !== false && isElementVisible(pressed.target)) return;
      pressed.lost = true;
      setTimeout(() => this._recordLostClick(pressed), 0);
      return;
    }
    // Sweeping the pointer over text selects it; that is not a drag of anything.
    if (isTextSelectionDrag({ before: selection, after: selectedText(), fieldRange: hasFieldSelection(target) })) return;
    this.flushPendingFill();
    this._emit({ ...buildDragOffsetAction(target, deltaX, deltaY), capturedAt: this._stepTime(happenedAt(event)) }, target);
  }

  // The click for a press whose target was removed or hidden by its own handler.
  _recordLostClick(pressed) {
    if (!pressed || pressed.clicked || !this.isActive || this.suppressed || this.assertMode) return;
    pressed.clicked = true;
    if (this._pressed === pressed) this._pressed = null;
    this.flushPendingFill();
    this._emit(buildAction({ type: 'click', target: pressed.target }, { capturedAt: this._stepTime(pressed.at), locatorValues: pressed.locatorValues }), pressed.target);
  }

  // ---- Keys ---------------------------------------------------------------------------
  // Typing is never a `press` (the fill carries it) and Tab records nothing. Enter,
  // Escape, arrows, Backspace/Delete outside text and Control/Meta shortcuts are steps.

  _handleKeydown(event) {
    if (!this.isActive || this.suppressed || this.assertMode || this._isExtensionElement(event.target)) return;
    this._noteKeyIn(event.target, happenedAt(event)); // before anything below returns: an IME's keys bring text too
    if (event.isComposing || event.keyCode === 229) return; // an IME is composing text
    // A key the extension's own UI is about to act on (Escape closing its check prompt or
    // a panel) is not something the user did to the page.
    if (typeof this.ownsKey === 'function' && this.ownsKey(event)) return;
    const el = event.target;
    const key = keyToPress(event, { textEntry: isTextEntry(el), takesKeys: !shortcutKeyAllowed(el), mac: /Mac/.test(navigator.platform || '') });
    if (!key) return;
    const at = happenedAt(event);
    this._resolvePendingEnter(); // a held-down Enter: settle the previous one first

    if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) {
      // Enter is only a step of its own when nothing else records what it did. The browser
      // runs the default action (a click on the focused or the form's default button, a
      // form submit, a new line in a textarea) before the timer below fires, so by then
      // the click / submit / input handlers have marked this entry.
      const multiline = el.tagName === 'TEXTAREA' || (el.tagName !== 'INPUT' && isContentEditable(el));
      // In a single-line field the text is complete: record it now, ahead of whatever the
      // Enter triggers. In a multi-line one Enter may just be the next character.
      if (!multiline) this.flushPendingFill();
      let locatorValues = null;
      try { locatorValues = generateSelectors(el); } catch { /* resolved at record time */ }
      const pending = { el: (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA' && editingHost(el)) || el, target: el, key, at, locatorValues, handled: false, typed: false };
      this._pendingEnter = pending;
      setTimeout(() => { if (this._pendingEnter === pending) this._resolvePendingEnter(); }, 0);
      return;
    }

    // Escape with nothing open that it closes is a step only when the page reacts to it
    // (recorder/quietActs.js): people press it "to be sure", and the test then pressed a key.
    if (key === 'Escape') {
      let open = true;
      try { open = somethingToClose(document, (node) => this._isExtensionElement(node)); } catch { open = true; }
      if (!open) {
        const press = buildPressAction(el, key, this._stepTime(at));   // named now: the page before the key
        this._hold(() => { this.flushPendingFill(); this._emit(press, el); }, { since: at, focus: true });
        return;
      }
    }
    this.flushPendingFill();
    this._emit(buildPressAction(el, key, this._stepTime(at)), el);
  }

  _resolvePendingEnter() {
    const pending = this._pendingEnter;
    if (!pending) return;
    this._pendingEnter = null;
    if (pending.handled || pending.typed || !this.isActive) return;
    this.flushPendingFill(); // the message typed before Enter sent it
    // The chain taken at keydown: Enter's own effect (the message it sent, the list it
    // opened) must not become part of the selector.
    this._emit(buildPressAction(pending.target, pending.key, this._stepTime(pending.at), pending.locatorValues && pending.locatorValues.length ? { locatorValues: pending.locatorValues } : {}), pending.target);
  }

  _buildAssertion(event) {
    const assertType = ASSERT_KINDS[this.assertKind] || ASSERT_KINDS[DEFAULT_ASSERT_KIND];
    if (assertType === 'assert-element-has' || assertType === 'assert-accessible' || assertType === 'remember' || assertType === 'assert-list' || assertType === 'assert-looks-same') {
      // After the event, not during it: the browser flips a checkbox BEFORE its click is
      // delivered and flips it back once the click is prevented, so a card read here said
      // "It is not ticked" of a ticked box and the check failed on an unchanged page.
      if (this.onElementPicked) { const el = event.target, kind = this.assertKind; setTimeout(() => this.onElementPicked?.(el, kind), 0); }
      else if (this.onAssertSkipped) this.onAssertSkipped('This check cannot be added inside a frame yet', event.target);
      return null;
    }
    if (assertType === 'assert-text-visible' || assertType === 'assert-text-not-visible') {
      // Text assertions run page-wide via getByText on replay, so only the rendered
      // text matters. Inputs have no rendered text — fall back to their value for
      // buttons (getByText does match submit/button values) but not for fields.
      const el = event.target;
      const isButtonLike = el.tagName === 'BUTTON' || (el.tagName === 'INPUT' && ['submit', 'button', 'reset'].includes(el.type));
      // innerText is layout-aware (excludes hidden text); textContent is the fallback
      // for environments without layout (jsdom).
      const text = (el.innerText ?? el.textContent)?.trim() || (isButtonLike ? el.value?.trim() : '') || '';
      const action = buildTextAssertionAction(el, text, assertType);
      if (!action && this.onAssertSkipped) this.onAssertSkipped('This element has no visible text to check', el);
      return action;
    }
    return buildAssertionAction(event, assertType, { secretName: this._secretOf(event.target) });
  }

  _isExtensionElement(element) {
    if (!element || typeof element.closest !== 'function') return false; // document, window, text nodes
    return element.closest(EXTENSION_OVERLAY_SELECTOR) !== null ||
           element.closest(EXTENSION_BODY_MARKER) !== null;
  }

  _isDuplicate(event) {
    // The class attribute, not `className` (an object on SVG elements).
    const key = `${event.type}-${event.target.tagName}-${event.target.id || event.target.getAttribute?.('class') || ''}`;
    const now = Date.now();
    if (key === this.lastActionKey && now - this.lastActionTime < DEBOUNCE_MS) return true;
    this.lastActionKey = key;
    this.lastActionTime = now;
    return false;
  }
}
export default EventRecorder;


// Where in the element the user clicked, as fractions of its box (0..1), with the box's size
// then. Replay clicks the same spot when the element is a container rather than a control:
// a click recorded on a header's wrapper at its far edge must not be replayed at the
// wrapper's centre, which is another link (a real recording on a hotel site did exactly that
// and opened a dialog the user never opened).
export function clickPointIn(el, event) {
  try {
    if (!el || typeof el.getBoundingClientRect !== 'function' || !event || typeof event.clientX !== 'number') return null;
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return null;
    const fx = (event.clientX - r.left) / r.width, fy = (event.clientY - r.top) / r.height;
    if (!(fx >= 0 && fx <= 1 && fy >= 0 && fy <= 1)) return null;
    return { x: Math.round(fx * 1000) / 1000, y: Math.round(fy * 1000) / 1000, w: Math.round(r.width), h: Math.round(r.height) };
  } catch { return null; }
}
