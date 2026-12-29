import { happenedAt } from './eventTime.js';
import { generateSelectors, detectLocatorType } from '../selectors/SelectorGenerator.js';
import { selectorsWithoutValue, expectsAnotherValue } from '../selectors/ownValue.js';
import { sameKind, dataSeen } from '../selectors/sameKind.js';
import { extractValue, detectInputType, secretFieldName, assertionValue } from './ValueExtractor.js';
import { textSample } from '../selectors/shadowQuery.js';
import { urlToPathPattern } from '../services/NetworkCapture.js';

let sequenceCounter = 0;

export function resetSequence() { sequenceCounter = 0; }
export function setSequence(n) { sequenceCounter = n; }

// What a pointer click is recorded on. The event target is whatever pixel was hit: the
// <path> of an icon, the <span> holding a button's caption. Those are the least stable
// nodes on the page and say nothing about what was clicked, so a click inside an SVG or on
// a non-interactive inline child is recorded on the actionable ancestor instead (the
// button, link, label…). A bare SVG node with no such ancestor (a bar of a chart) stays
// the target: which node was hit is the information there.
const ACTIONABLE_SELECTOR = 'button, a[href], [role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="option"], [role="switch"], [role="checkbox"], [role="radio"], summary, label, input, select, textarea';
const INLINE_CHILD_TAGS = new Set(['SPAN', 'I', 'B', 'EM', 'STRONG', 'IMG', 'SMALL', 'U', 'S', 'MARK', 'ABBR', 'SUB', 'SUP', 'CODE', 'KBD', 'FONT', 'BDI', 'TIME', 'PICTURE']);
const SVG_NS = 'http://www.w3.org/2000/svg';

export function resolveClickTarget(el) {
  if (!el || typeof el.closest !== 'function') return el;
  const inSvg = el.namespaceURI === SVG_NS;
  if (!inSvg) {
    if (!INLINE_CHILD_TAGS.has(el.tagName)) return el;
    try { if (el.matches(ACTIONABLE_SELECTOR)) return el; } catch { return el; }
  }
  // From an SVG node, start at the outermost <svg>'s parent: nothing inside an icon is
  // the actionable thing.
  let from = el;
  if (inSvg) { let svg = el; while (svg.ownerSVGElement) svg = svg.ownerSVGElement; from = svg.parentElement; }
  const actionable = from && typeof from.closest === 'function' ? from.closest(ACTIONABLE_SELECTOR) : null;
  return actionable || el;
}

const POINTER_TYPES = new Set(['click', 'dblclick', 'rightclick']);

// A step on something whose words are data (a hotel an assistant found) also says of what kind it
// is, for the run whose page shows others (selectors/sameKind.js). `seen`: the data of the lists
// this recording touched, so the panel a card opens is known by it.
const seen = dataSeen();
function withKind(action, el, acts = false) {
  try {
    const kind = action.locatorValues.length ? sameKind(el, action.locatorValues, { seen, acts }) : null;
    if (kind) action.byKind = kind;
    if (el && el.isConnected) seen.add(el);
  } catch { /* the step stands without it */ }
  return action;
}

// `overrides`: actionType, inputType, value, visualCheckData, capturedAt, `typed` (a fill
// whose text the keyboard brought, EventRecorder `_cameFromKey`) and `locatorValues` for an
// element that has left the page since its selectors were taken (a typed-in field the
// page removed before the fill was recorded).
export function buildAction(event, overrides = {}) {
  const actionType = overrides.actionType || inferActionType(event);
  const el = POINTER_TYPES.has(actionType) ? resolveClickTarget(event.target) : event.target;
  const selectors = overrides.locatorValues || generateSelectors(el);
  const locatorType = detectLocatorType(selectors[0]);
  sequenceCounter++;
  const action = {
    sequence: sequenceCounter, actionType,
    url: window.location.href, locatorType, locatorValues: selectors,
    inputType: overrides.inputType || detectInputType(el),
    value: overrides.value !== undefined ? overrides.value : extractValue({ target: el }, actionType), visualCheckData: overrides.visualCheckData || null,
    // A fill is stamped with the moment typing started (passed in by the recorder), so a
    // request the page fires while the user types sorts after the fill, not before it.
    capturedAt: overrides.capturedAt ?? happenedAt(event),
  };
  // Where in the element a pointer step landed (EventRecorder clickPointIn).
  if (POINTER_TYPES.has(actionType) && overrides.clickPoint) action.clickPoint = overrides.clickPoint;
  // A fill entered with the keyboard: the replay presses the keys again. Absent otherwise.
  if (actionType === 'fill' && overrides.typed === true) action.typed = true;
  // A secret field's content is never a step's value. A fill stores {{NAME}} and carries
  // the typed text once, next to the step (`secretValue`), for the platform to keep
  // encrypted; any other step on that field (a click on a filled password box used to
  // record the password as its value) carries nothing.
  const secret = overrides.secretName || secretFieldName(el);
  if (secret) {
    if (actionType === 'fill' && action.value != null && String(action.value) !== '') { action.secretValue = String(action.value); action.value = `{{${secret}}}`; }
    else if (actionType !== 'fill') action.value = null;
  }
  if (!secret && (POINTER_TYPES.has(actionType) || actionType === 'hover')) withKind(action, el, POINTER_TYPES.has(actionType));
  return action;
}

// Scroll of the document (no target) or of a scrollable element (with locators). One
// action per burst of scrolling; the recorder debounces and the backend keeps the last of
// consecutive scrolls on the same target.
export function buildScrollAction(target, position, capturedAt = Date.now()) {
  sequenceCounter++;
  const isDocument = !target || target === document || target === document.documentElement || target === document.body || target === window;
  const selectors = isDocument ? [] : generateSelectors(target);
  return {
    sequence: sequenceCounter, actionType: 'scroll', url: window.location.href,
    locatorType: selectors.length ? detectLocatorType(selectors[0]) : null, locatorValues: selectors,
    // Stamped when the scrolling started, so a request it triggers sorts after it.
    inputType: null, value: JSON.stringify(position), visualCheckData: null, capturedAt,
  };
}

// `reload`: the person loaded the page they were on again. The step says so (`value`), and
// every engine then really loads it again; a navigate to the address that is already open
// does nothing otherwise, so a recorded reload used to be lost and a check after it ("the
// cart is still there") looked at a page that was never loaded anew.
export function buildNavigateAction(url, capturedAt = Date.now(), { reload = false } = {}) {
  sequenceCounter++;
  return { sequence: sequenceCounter, actionType: 'navigate', url, locatorType: null, locatorValues: [], inputType: null, value: reload ? 'reload' : null, visualCheckData: null, capturedAt };
}

// A page load the previous step caused (a click on a link, a submitted form, Enter). The
// replay does not go to the recorded address itself: it waits for the flow to arrive on a
// page whose path matches. `url` keeps the full recorded address for the reader.
export function buildWaitForUrlAction(url, capturedAt = Date.now()) {
  sequenceCounter++;
  return { sequence: sequenceCounter, actionType: 'wait-for-url', url, locatorType: null, locatorValues: [], inputType: null, value: urlToPathPattern(url), visualCheckData: null, capturedAt };
}

// A key press. `element` is the focused element (null or the page itself → no locators,
// the replay presses on the page); `key` is in Playwright form (`Enter`, `Control+a`).
// `locatorValues`: selectors taken at the keydown, for a press that is only recorded once
// the page has had its say (see EventRecorder's Enter handling) and may have removed the element.
export function buildPressAction(element, key, capturedAt = Date.now(), { locatorValues = null } = {}) {
  const onPage = !element || element === document.body || element === document.documentElement;
  const selectors = onPage ? [] : (locatorValues || generateSelectors(element));
  sequenceCounter++;
  return {
    sequence: sequenceCounter, actionType: 'press', url: window.location.href,
    locatorType: selectors.length ? detectLocatorType(selectors[0]) : null, locatorValues: selectors,
    inputType: onPage ? null : detectInputType(element), value: key, visualCheckData: null, capturedAt,
  };
}

// The pointer resting on an element that reveals what the next click needs (a menu).
export function buildHoverAction(element, capturedAt = Date.now()) {
  const selectors = generateSelectors(element);
  sequenceCounter++;
  return {
    sequence: sequenceCounter, actionType: 'hover', url: window.location.href,
    locatorType: detectLocatorType(selectors[0]), locatorValues: selectors,
    inputType: null, value: null, visualCheckData: null, capturedAt,
  };
}

// A native alert/confirm/prompt the previous step opened, and how the user answered it.
export const DIALOG_MESSAGE_MAX_LEN = 2000;
export function buildDialogAction({ type, accepted, promptText = null, message = '' } = {}, capturedAt = Date.now()) {
  if (!['alert', 'confirm', 'prompt'].includes(type)) return null;
  sequenceCounter++;
  const spec = { type, accepted: !!accepted, promptText: type === 'prompt' && accepted && promptText != null ? String(promptText) : null, message: String(message ?? '').slice(0, DIALOG_MESSAGE_MAX_LEN) };
  return { sequence: sequenceCounter, actionType: 'dialog', url: window.location.href, locatorType: null, locatorValues: [], inputType: null, value: JSON.stringify(spec), visualCheckData: null, capturedAt };
}

// "Looks the same as last time": the part of the page a run keeps a picture of (no element
// = the page as the window shows it), the parts left out of the picture, and how strict
// the comparison is (the runner's looksSame.js).
export function buildLooksSameAction(element, { target = null, ignore = [], strictness = 'normal' } = {}, { selectorsFor = generateSelectors } = {}) {
  const selectors = element ? selectorsFor(element) : [];
  sequenceCounter++;
  return {
    sequence: sequenceCounter,
    actionType: 'assert-looks-same',
    url: window.location.href,
    locatorType: selectors.length ? detectLocatorType(selectors[0]) : null,
    locatorValues: selectors,
    inputType: null,
    value: JSON.stringify({ ...(element && target ? { target } : {}), ignore: [...new Set((ignore || []).filter(Boolean))], strictness: ['exact', 'normal', 'loose'].includes(strictness) ? strictness : 'normal' }),
    visualCheckData: null,
    capturedAt: Date.now(),
  };
}

// A file the previous step made the browser download (services/downloadDetect.js notices
// it; replay/downloadCheck.js has the rules). Recorded by itself, like a dialog: the step
// checks that a file comes, that it is not empty and, when its name looks like one that
// stays, its name. More is said on the test page.
export function buildDownloadAction({ fileName = '', rules = [] } = {}, capturedAt = Date.now()) {
  sequenceCounter++;
  const spec = { fileName: String(fileName || '').slice(0, 200), rules: (rules || []).map(r => ({ ...r })) };
  return { sequence: sequenceCounter, actionType: 'download', url: window.location.href, locatorType: null, locatorValues: [], inputType: null, value: JSON.stringify(spec), visualCheckData: null, capturedAt };
}

// A short human name for a page element, for the check lists in the panel and the
// dashboard: tag, #id when it has one, the first words of its text. Pure.
export function describeElement({ tag, id, text } = {}) {
  let out = (tag || 'element').toLowerCase();
  if (id) out += `#${id}`;
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t) out += ` "${t.length > 30 ? `${t.slice(0, 29)}…` : t}"`;
  return out;
}

// What a DOM element contributes to describeElement.
export function elementSummary(el) {
  if (!el) return {};
  const text = el.innerText ?? el.textContent ?? '';
  return { tag: el.tagName?.toLowerCase(), id: el.id || '', text: String(text).slice(0, 200) };
}

// The one-line name of a design or spacing check. Uses the label stored at capture time
// and falls back to the raw ids/selectors for checks added from the dashboard.
export function checkLabel(actionType, data = {}) {
  const d = data || {};
  if (d.label) return d.label;
  if (actionType === 'visual-check') return Array.isArray(d.parts) && d.parts.length > 1 ? designCheckLabel(d.figmaNodeName || d.figmaNodeId || 'Figma design', d.parts) : `${d.figmaNodeName || d.figmaNodeId || 'Figma node'} → ${d.elementLabel || d.elementSelector || 'element'}`;
  if (actionType === 'spacing-check' && d.mode === 'padding') return `${d.element1Label || d.element1Tag || 'element'} inside ${d.element2Label || d.element2Tag || 'element'}`;
  if (actionType === 'spacing-check') return `${d.element1Label || d.element1Tag || 'element'} → ${d.element2Label || d.element2Tag || 'element'}`;
  return actionType;
}

// `checkKey` ties the row in the panel to the backend action: the backend answers the
// save with ids per arrivalIndex, and after a navigation the panel rebuilds its list
// from the session by this key. `figmaNodeName` / `elementLabel` / `label` are only for
// reading the check back; the runner compares by figmaNodeId + elementSelector.
// `elementSelectors` is the click-style chain for the picked element (like a spacing
// check's `element1Selectors`) and `elementText` a sample of its text, so the replay can
// find the element when the positional `elementSelector` has drifted and notice when it
// landed on a different one.
export function visualCheckTarget(node, selectorsFor = generateSelectors) {
  if (!node) return {};
  let chain = [];
  try { chain = selectorsFor(node) || []; } catch { chain = []; }
  return { elementSelectors: chain, elementText: textSample(node.innerText ?? node.textContent) };
}

// The person changed the size of the window while recording (dragged it, or switched the
// browser's device toolbar to a phone): kept as the step a run repeats at that point, so
// what follows is tested at the size the person saw. The same `browser` step the test's
// page adds as "Change the size of the window"; delete it there to keep one size.
export function buildWindowSizeAction({ width, height }, capturedAt = Date.now()) {
  sequenceCounter++;
  return {
    sequence: sequenceCounter, actionType: 'browser', url: window.location.href,
    locatorType: null, locatorValues: [], inputType: null,
    value: JSON.stringify({ do: 'windowSize', width: Math.round(width), height: Math.round(height) }), visualCheckData: null, capturedAt,
  };
}

// A design check: ONE Figma design and every part of the page that shows it.
//   design: { fileKey, fileName?, nodeId, nodeName? }   the file is the one the pasted link named
//   parts:  [{ node, selector, label? }]                 `selector` is the address from the body
//                                                        (inspector/PartPicker.js treeSelector)
// Each part gets the chain a click gets and a sample of its text (visualCheckTarget). The
// first part is also written at the top (`elementSelector`, `elementSelectors`,
// `elementText`, `elementLabel`), where the apps people already have read ONE element.
// What is compared is not here: it is ticked on the test's page (the platform writes the
// test's choice into the step when a run starts). A Figma token is never part of a step.
export function buildDesignCheckAction(design, parts, { checkKey = null, selectorsFor = generateSelectors } = {}) {
  sequenceCounter++;
  const nodeName = String(design?.nodeName || design?.nodeId || 'Figma design');
  const list = (parts || []).map((p, i) => ({
    key: `p${i + 1}`,
    elementSelector: p.selector || '',
    ...visualCheckTarget(p.node, selectorsFor),
    ...(p.label ? { elementLabel: p.label } : {}),
  }));
  const { key, ...first } = list[0] || {};
  return {
    sequence: sequenceCounter, actionType: 'visual-check', url: window.location.href,
    locatorType: null, locatorValues: [], inputType: 'figma-comparison', value: null,
    visualCheckData: {
      figmaFileKey: design?.fileKey || null,
      ...(design?.fileName ? { figmaFileName: String(design.fileName).slice(0, 200) } : {}),
      figmaNodeId: design?.nodeId, figmaNodeName: nodeName,
      parts: list,
      ...first,
      properties: [],
      ...(checkKey && { checkKey }),
      label: designCheckLabel(nodeName, list),
    },
    capturedAt: Date.now(),
  };
}
// "Primary button → the button “Add to basket”", "Primary button → 2 parts of the page".
export function designCheckLabel(nodeName, parts) {
  const on = (parts || []).filter(p => p && p.off !== true);
  if (on.length > 1) return `${nodeName} → ${on.length} parts of the page`;
  const one = on[0] || (parts || [])[0] || {};
  return `${nodeName} → ${one.elementLabel || one.elementSelector || 'a part of the page'}`;
}

// One end of a spacing check. With the DOM node in hand (a measurement from the page)
// the element gets the same self-healing selector chain a click gets, each selector
// verified unique at capture time; without it (tests, older measurements) the single
// tag/class/id selector is all there is. The first selector of the chain stays in
// `element1Selector` so older runners and the dashboard keep working.
function spacingTarget(element, selectorsFor) {
  let chain = [];
  if (element.node) { try { chain = selectorsFor(element.node) || []; } catch { chain = []; } }
  const single = element.id ? `#${element.id}` : element.selector || element.tag;
  const selectors = chain.length ? chain : [single];
  return { selector: selectors[0], selectors, text: textSample(element.text) };
}

// The gaps a spacing check expects: the distance across (`expectedH`) and down
// (`expectedV`), each null when the two boxes overlap in that direction. Two elements that
// sit side by side or one above the other have at least one; nested or overlapping ones
// have neither, and a check with neither can never pass at replay. Pure.
export function spacingExpectations(spacing = {}) {
  const gap = (a, b) => (a >= 0 ? Math.round(a) : (b >= 0 ? Math.round(b) : null));
  return { expectedH: gap(spacing.left, spacing.right), expectedV: gap(spacing.top, spacing.bottom) };
}
export const SPACING_OVERLAP_MESSAGE = 'These two elements overlap; pick two that sit side by side or one above the other, or an element and the box it sits in';
export function spacingMeasurable(spacing) {
  const { expectedH, expectedV } = spacingExpectations(spacing);
  return expectedH != null || expectedV != null;
}

// Returns null for two elements with no gap between them (see spacingExpectations).
export function buildSpacingCheckAction(measurement, { checkKey = null, selectorsFor = generateSelectors } = {}) {
  const { element1, element2, spacing } = measurement;
  if (!spacingMeasurable(spacing)) return null;
  sequenceCounter++;
  const element1Label = describeElement(element1);
  const element2Label = describeElement(element2);
  const t1 = spacingTarget(element1, selectorsFor);
  const t2 = spacingTarget(element2, selectorsFor);

  const { expectedH, expectedV } = spacingExpectations(spacing);

  return {
    sequence: sequenceCounter,
    actionType: 'spacing-check',
    url: window.location.href,
    locatorType: null,
    locatorValues: [],
    inputType: 'spacing-comparison',
    value: null,
    visualCheckData: {
      element1Selector: t1.selector,
      element2Selector: t2.selector,
      element1Selectors: t1.selectors,
      element2Selectors: t2.selectors,
      element1Text: t1.text,
      element2Text: t2.text,
      element1Tag: element1.tag,
      element2Tag: element2.tag,
      element1Label,
      element2Label,
      label: `${element1Label} → ${element2Label}`,
      ...(checkKey && { checkKey }),
      expectedH,
      expectedV,
      tolerance: 4,
    },
    capturedAt: Date.now(),
  };
}

// A padding check: how far an element sits from the edges of the element that contains
// it. `measurement.padding` comes from SpacingMeasurer when one picked element is inside
// the other: { inner, container (element summaries with `node`), distances: { top, right,
// bottom, left } }. `sides` are the ones the person ticked; only those are expected at
// replay. Element 1 is the inner element and element 2 the container, so both ends get
// the selector chain and the text sample a gap check's ends get, and both replays locate
// and confirm them the same way. `expectedH` / `expectedV` stay null: an engine from
// before padding checks finds nothing to compare and fails the step, it never passes it.
export const PADDING_SIDES = ['top', 'right', 'bottom', 'left'];
export function paddingExpectations(distances = {}, sides = PADDING_SIDES) {
  const out = {};
  for (const side of PADDING_SIDES) {
    if (sides.includes(side) && Number.isFinite(distances[side])) out[side] = Math.round(distances[side]);
  }
  return out;
}
// Returns null when no side was chosen (nothing to check).
export function buildPaddingCheckAction(measurement, sides = PADDING_SIDES, { checkKey = null, selectorsFor = generateSelectors } = {}) {
  const { inner, container, distances } = measurement?.padding || {};
  if (!inner || !container) return null;
  const expectedPadding = paddingExpectations(distances, sides);
  if (!Object.keys(expectedPadding).length) return null;
  sequenceCounter++;
  const element1Label = describeElement(inner);
  const element2Label = describeElement(container);
  const t1 = spacingTarget(inner, selectorsFor);
  const t2 = spacingTarget(container, selectorsFor);
  return {
    sequence: sequenceCounter,
    actionType: 'spacing-check',
    url: window.location.href,
    locatorType: null,
    locatorValues: [],
    inputType: 'spacing-comparison',
    value: null,
    visualCheckData: {
      mode: 'padding',
      element1Selector: t1.selector,
      element2Selector: t2.selector,
      element1Selectors: t1.selectors,
      element2Selectors: t2.selectors,
      element1Text: t1.text,
      element2Text: t2.text,
      element1Tag: inner.tag,
      element2Tag: container.tag,
      element1Label,
      element2Label,
      label: `${element1Label} inside ${element2Label}`,
      ...(checkKey && { checkKey }),
      expectedH: null,
      expectedV: null,
      expectedPadding,
      tolerance: 4,
    },
    capturedAt: Date.now(),
  };
}

// `background`: { kind: 'tracking' | 'other-site', host, other? } when the message is background
// traffic (services/networkBackground.js): not the tested site's own doing, and often not
// sent from another computer. Kept on the step for the run's words; no engine reads it.
export function buildNetworkAssertionAction({ urlPattern, method, expectedStatus, requestBodyContains, responseBodyContains, anchorStep, pageUrl, capturedAt, checks, occurrence, direction, timeoutMs, expectedCalls, background = null }) {
  sequenceCounter++;
  const spec = {
    urlPattern,
    method: method || null,
    // WebSocket frames: which direction the rules are about ('sent' | 'received')
    ...(direction ? { direction } : {}),
    anchorStep: anchorStep ?? null,
    checks: checks && checks.length > 0 ? checks : undefined,
    // occurrence: null/undefined → omit; runner falls back to first-passing behaviour
    ...(occurrence != null ? { occurrence } : {}),
    // How long the replay waits for the request (runner default 10 s) and how many calls
    // the step is expected to make ({ op: equals|gte|lte, value }).
    ...(Number.isFinite(timeoutMs) && timeoutMs > 0 ? { timeoutMs } : {}),
    ...(expectedCalls && Number.isFinite(Number(expectedCalls.value)) ? { expectedCalls: { op: expectedCalls.op || 'equals', value: Number(expectedCalls.value) } } : {}),
    ...(background && background.kind ? { background: { kind: String(background.kind), host: String(background.host || ''), ...(background.other ? { other: true } : {}) } } : {}),
    // Back-compat flat fields (present only when checks is absent)
    expectedStatus: (!checks || checks.length === 0) ? (expectedStatus ?? null) : undefined,
    requestBodyContains: (!checks || checks.length === 0) ? (requestBodyContains || null) : undefined,
    responseBodyContains: (!checks || checks.length === 0) ? (responseBodyContains || null) : undefined,
  };
  // Remove undefined keys
  Object.keys(spec).forEach(k => spec[k] === undefined && delete spec[k]);
  return {
    sequence: sequenceCounter,
    actionType: 'assert-network-request',
    url: pageUrl || window.location.href,
    locatorType: null,
    locatorValues: [],
    inputType: null,
    value: JSON.stringify(spec),
    visualCheckData: null,
    capturedAt: capturedAt ?? Date.now(),
  };
}

export function buildNetworkNotCalledAction({ urlPattern, method, anchorStep, pageUrl, capturedAt, graceMs }) {
  sequenceCounter++;
  const spec = { urlPattern, method: method || null, anchorStep: anchorStep ?? null, ...(Number.isFinite(graceMs) && graceMs >= 0 ? { graceMs } : {}) };
  return {
    sequence: sequenceCounter,
    actionType: 'assert-network-not-called',
    url: pageUrl || window.location.href,
    locatorType: null,
    locatorValues: [],
    inputType: null,
    value: JSON.stringify(spec),
    visualCheckData: null,
    capturedAt: capturedAt ?? Date.now(),
  };
}

// Element-targeted assertions: the runner resolves the element through the
// self-healing locator chain. 'assert-element-visible' waits for it to appear;
// 'assert-element-not-visible' expects the chain to find nothing within a short window.
export function buildAssertionAction(event, assertType = 'assert-element-visible', { secretName = null } = {}) {
  const el = event.target;
  const selectors = generateSelectors(el);
  const locatorType = detectLocatorType(selectors[0]);
  sequenceCounter++;
  // The element's text (a field's content), shortened, for a check later switched to
  // "validate" in the dashboard. Never a secret field's content: a check on a filled
  // password box used to store the password.
  const capturedValue = assertionValue(el, secretName || secretFieldName(el));
  const action = {
    sequence: sequenceCounter,
    actionType: assertType,
    url: window.location.href,
    locatorType,
    locatorValues: selectors,
    inputType: null,
    value: capturedValue,
    visualCheckData: null,
    capturedAt: Date.now(),
  };
  return assertType === 'assert-element-visible' ? withKind(action, el) : action;
}

// "Element has…": the element the person chose in the parent chain (not necessarily the
// one they clicked) and the rules it must meet. `value` is JSON { target, rules } (see
// replay/elementFacts.js); `target` is how the element reads, for the step's sentence.
export function buildElementHasAction(element, { target, rules }, { selectorsFor = expectsAnotherValue(rules) ? selectorsWithoutValue : generateSelectors } = {}) {
  const selectors = selectorsFor(element);
  sequenceCounter++;
  const action = {
    sequence: sequenceCounter,
    actionType: 'assert-element-has',
    url: window.location.href,
    locatorType: selectors.length ? detectLocatorType(selectors[0]) : null,
    locatorValues: selectors,
    inputType: null,
    value: JSON.stringify({ target: String(target || ''), rules: (rules || []).map(r => JSON.parse(JSON.stringify(r))) }),
    visualCheckData: null,
    capturedAt: Date.now(),
  };
  return withKind(action, element);
}

// "Page is accessible": an axe-core scan of the whole page (no element, no locators) or of
// the part the person chose. `value` is JSON { standard, failOn, target?, known, frames } (see
// replay/a11yCheck.js). A scan added from recorder 1.0.30 on looks inside the frames of the page
// too (`frames: true`): a chat window or a payment form in a frame is part of what a person sees.
export function buildAccessibilityAction(element, { standard, failOn, target = null, known = [] } = {}, { selectorsFor = generateSelectors } = {}) {
  const selectors = element ? selectorsFor(element) : [];
  sequenceCounter++;
  return {
    sequence: sequenceCounter,
    actionType: 'assert-accessible',
    url: window.location.href,
    locatorType: selectors.length ? detectLocatorType(selectors[0]) : null,
    locatorValues: selectors,
    inputType: null,
    value: JSON.stringify({ standard, failOn, ...(element && target ? { target } : {}), known: [...new Set(known)], frames: true }),
    visualCheckData: null,
    capturedAt: Date.now(),
  };
}

// Longest text we send for a text assertion. The runner matches with
// getByText(text, { exact: false }) so a prefix still matches the full element.
export const TEXT_ASSERT_MAX_LEN = 200;

// Text assertions: the runner ignores locators and uses page.getByText(value)
// over the whole page. We still record the clicked element's selectors so the
// dashboard can show where the text was captured from.
export function buildTextAssertionAction(element, text, assertType = 'assert-text-visible') {
  const normalized = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, TEXT_ASSERT_MAX_LEN);
  if (!normalized) return null;
  const selectors = element ? generateSelectors(element) : [];
  const locatorType = selectors.length ? detectLocatorType(selectors[0]) : null;
  sequenceCounter++;
  return {
    sequence: sequenceCounter,
    actionType: assertType,
    url: window.location.href,
    locatorType,
    locatorValues: selectors,
    inputType: null,
    value: normalized,
    visualCheckData: null,
    capturedAt: Date.now(),
  };
}

// URL assertion: the runner checks page.url().includes(value) at this point in the flow.
// "List or table…": the step's locators find the CONTAINER (the table, the list); the spec
// says which items inside it, which part of each, the rules, and (for "also the next
// pages") the button that shows more, found at replay by its own selector chain
// (replay/listCheck.js).
// What the values read when they were selected, for the test page: at most 30, each cut.
const sampleOf = (texts) => (Array.isArray(texts) ? texts.slice(0, 30).map(t => String(t == null ? '' : t).replace(/\s+/g, ' ').trim().slice(0, 120)) : []);

// Values a person clicked ONE BY ONE ("only these"): each keeps its own selectors and the
// name it reads by. The step is an `assert-list` whose items are those values; its rules
// may be empty (the validations are then added on the platform).
export function buildValuesAction(elements, { target, labels = [], froms = [], rules = [], sample = [] }, { selectorsFor = selectorsWithoutValue } = {}) {
  const each = (elements || []).map((el, i) => ({ label: String(labels[i] || '').slice(0, 60), locators: selectorsFor(el), from: froms[i] === 'value' ? 'value' : 'text' })).filter(v => v.locators.length);
  if (!each.length) return null;
  sequenceCounter++;
  return {
    sequence: sequenceCounter,
    actionType: 'assert-list',
    url: window.location.href,
    locatorType: detectLocatorType(each[0].locators[0]),
    locatorValues: each[0].locators,
    inputType: null,
    value: JSON.stringify({ target: String(target || ''), each, sample: sampleOf(sample), rules: (rules || []).map(r => JSON.parse(JSON.stringify(r))) }),
    visualCheckData: null,
    capturedAt: Date.now(),
  };
}

// "Compare values…" (`assert-compare`, replay/compareCheck.js): a relation between values
// that were pointed at. `values` here still hold their ELEMENTS (`el`, and for a list its
// `container`); the step holds each one's selectors.
export function buildCompareAction({ left, op, right, as = 'number', dateOrder = null }, { selectorsFor = selectorsWithoutValue } = {}) {
  const place = (v) => {
    if (v.kind === 'value') return { kind: 'value', label: String(v.label || ''), value: String(v.value ?? '') };
    if (v.kind === 'list') return { kind: 'list', label: String(v.label || ''), agg: v.agg === 'count' ? 'count' : 'sum', locators: selectorsFor(v.container), items: { selector: v.items.selector }, ...(v.part && v.part.selector ? { part: { selector: v.part.selector } } : {}) };
    return { kind: 'element', label: String(v.label || ''), locators: selectorsFor(v.el), from: v.from === 'value' ? 'value' : 'text' };
  };
  const spec = { left: place(left), op, as, right: (right || []).map(t => ({ ...place(t), sign: t.sign === '-' ? '-' : '+' })), ...(as === 'date' && dateOrder ? { dateOrder } : {}) };
  const first = spec.left.locators || (spec.right.find(t => t.locators) || {}).locators || [];
  sequenceCounter++;
  return {
    sequence: sequenceCounter,
    actionType: 'assert-compare',
    url: window.location.href,
    locatorType: first.length ? detectLocatorType(first[0]) : null,
    locatorValues: first,
    inputType: null,
    value: JSON.stringify(spec),
    visualCheckData: null,
    capturedAt: Date.now(),
  };
}

export function buildListAction(container, { target, items, part = null, rules, pages = null, sample = null }, { selectorsFor = generateSelectors } = {}) {
  const selectors = selectorsFor(container);
  sequenceCounter++;
  const spec = { target: String(target || ''), items: { selector: items.selector } };
  if (part && part.selector) spec.part = { selector: part.selector, ...(part.label ? { label: String(part.label) } : {}) };
  if (sample) spec.sample = sampleOf(sample);
  spec.rules = (rules || []).map(r => JSON.parse(JSON.stringify(r)));
  if (pages && pages.nextEl) {
    const next = selectorsFor(pages.nextEl);
    if (next.length) spec.pages = { next, max: Math.max(2, Math.min(20, Number(pages.max) || 10)) };
  }
  return {
    sequence: sequenceCounter,
    actionType: 'assert-list',
    url: window.location.href,
    locatorType: selectors.length ? detectLocatorType(selectors[0]) : null,
    locatorValues: selectors,
    inputType: null,
    value: JSON.stringify(spec),
    visualCheckData: null,
    capturedAt: Date.now(),
  };
}

// "Page is healthy…": a check about the page itself (no locators). The spec holds the rules
// the person ticked (replay/pageHealth.js): errors (with the ones accepted as known),
// images, links, and the two times.
export function buildPageHealthAction({ rules }) {
  const list = (rules || []).map(r => JSON.parse(JSON.stringify(r)));
  if (!list.length) return null;
  sequenceCounter++;
  return {
    sequence: sequenceCounter,
    actionType: 'assert-page-health',
    url: window.location.href,
    locatorType: null,
    locatorValues: [],
    inputType: null,
    value: JSON.stringify({ rules: list }),
    visualCheckData: null,
    capturedAt: Date.now(),
  };
}

// "Remember a value": what the chosen element shows, holds or carries is kept under `name`
// for the steps after it ({{NAME}}). `from`: 'text' | 'value' | 'attribute' (+ `attribute`);
// `pattern` keeps one part of it (replay/elementFacts.js rememberFrom).
// `label`: the name as the person typed it ("cart count"), for every place a person reads
// it; `name` is the form the engines use (CART_COUNT). `sample`: what the value read when
// it was remembered, for the step's own line ("Remember cart count: “1”").
export function buildRememberAction(element, { name, from = 'text', attribute = null, pattern = null, target = '', label = '', sample = '' }, { selectorsFor = from === 'attribute' ? generateSelectors : selectorsWithoutValue } = {}) {
  const selectors = selectorsFor(element);
  sequenceCounter++;
  const spec = { name: String(name || ''), from, target: String(target || '') };
  if (String(label || '').trim()) spec.label = String(label).trim().slice(0, 60);
  if (String(sample || '').trim()) spec.sample = String(sample).trim().slice(0, 80);
  if (from === 'attribute' && attribute) spec.attribute = String(attribute);
  if (pattern && String(pattern).trim()) spec.pattern = String(pattern).trim();
  const action = {
    sequence: sequenceCounter,
    actionType: 'remember',
    url: window.location.href,
    locatorType: selectors.length ? detectLocatorType(selectors[0]) : null,
    locatorValues: selectors,
    inputType: null,
    value: JSON.stringify(spec),
    visualCheckData: null,
    capturedAt: Date.now(),
  };
  return withKind(action, element);
}

// "Page address or title": { what: 'address' | 'title', op, value }. An address that
// "contains" stays the older `assert-url-contains` step, which every engine already in
// people's hands replays; the other forms are `assert-page`.
// `like`: for a text pattern made by marking the changing part, how it reads ("Order #… placed").
export function buildPageAssertionAction({ what = 'address', op = 'contains', value, like = null }) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  if (what === 'address' && op === 'contains') return buildUrlAssertionAction(text);
  // The page's text takes a pattern only (a plain text is "Text is on the page").
  if (what === 'text' ? op !== 'matches' : (!['address', 'title'].includes(what) || !['equals', 'contains', 'notContains', 'matches'].includes(op))) return null;
  sequenceCounter++;
  return {
    sequence: sequenceCounter,
    actionType: 'assert-page',
    url: window.location.href,
    locatorType: null,
    locatorValues: [],
    inputType: null,
    value: JSON.stringify({ what, op, value: text, ...(what === 'text' && like && String(like).trim() ? { like: String(like).trim().slice(0, 200) } : {}) }),
    visualCheckData: null,
    capturedAt: Date.now(),
  };
}

export function buildUrlAssertionAction(substring) {
  const value = String(substring ?? '').trim();
  if (!value) return null;
  sequenceCounter++;
  return {
    sequence: sequenceCounter,
    actionType: 'assert-url-contains',
    url: window.location.href,
    locatorType: null,
    locatorValues: [],
    inputType: null,
    value,
    visualCheckData: null,
    capturedAt: Date.now(),
  };
}

// Element-to-element drag (native HTML5 dragstart/drop). Source is self-healing, like
// every other action; target is a single best-candidate selector in value — there's no
// spare schema column for a second self-healing chain.
export function buildDragAction(sourceElement, targetElement, pageUrl) {
  const selectors = generateSelectors(sourceElement);
  const locatorType = detectLocatorType(selectors[0]);
  const targetSelectors = generateSelectors(targetElement);
  sequenceCounter++;
  return {
    sequence: sequenceCounter,
    actionType: 'drag',
    url: pageUrl || window.location.href,
    locatorType,
    locatorValues: selectors,
    inputType: null,
    value: targetSelectors[0] || null,
    visualCheckData: null,
    capturedAt: Date.now(),
  };
}

// Pixel-based drag (sliders, resize handles, canvas drags) — recorded as a delta
// relative to the drag's own start point, not absolute page coordinates, so replay can
// apply it from the source element's position at replay time instead of assuming the
// element is still at the same absolute spot on the page.
export function buildDragOffsetAction(sourceElement, deltaX, deltaY, pageUrl) {
  const selectors = generateSelectors(sourceElement);
  const locatorType = detectLocatorType(selectors[0]);
  sequenceCounter++;
  return {
    sequence: sequenceCounter,
    actionType: 'drag-offset',
    url: pageUrl || window.location.href,
    locatorType,
    locatorValues: selectors,
    inputType: null,
    value: JSON.stringify({ deltaX: Math.round(deltaX), deltaY: Math.round(deltaY) }),
    visualCheckData: null,
    capturedAt: Date.now(),
  };
}

export function buildWaitAction(ms = 2000) {
  sequenceCounter++;
  return {
    sequence: sequenceCounter,
    actionType: 'wait',
    url: window.location.href,
    locatorType: null,
    locatorValues: [],
    inputType: null,
    value: String(ms),
    visualCheckData: null,
    capturedAt: Date.now(),
  };
}

function inferActionType(event) {
  switch (event.type) {
    case 'click': return 'click';
    case 'dblclick': return 'dblclick';
    case 'contextmenu': return 'rightclick';
    case 'change': {
      const el = event.target;
      if (el.tagName === 'SELECT') return 'select';
      const type = el.tagName === 'INPUT' ? String(el.type || '').toLowerCase() : '';
      if (type === 'checkbox' || type === 'radio') return 'check';
      if (type === 'file') return 'upload';
      return 'fill';
    }
    default: return 'click';
  }
}
