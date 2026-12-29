// In-page step execution for "Run in this browser": self-healing lookup over the
// locator chain, framework-friendly fills, the assertion kinds and the result shape the
// service worker reports. jsdom has no layout, so visibility is faked per element.
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<html><body></body></html>', { url: 'https://shop.test/cart?x=1' });
global.window = dom.window;
global.document = dom.window.document;
global.XPathResult = dom.window.XPathResult;
global.Element = dom.window.Element;
global.Node = dom.window.Node;
global.NodeFilter = dom.window.NodeFilter;
global.HTMLInputElement = dom.window.HTMLInputElement;
global.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
global.MouseEvent = dom.window.MouseEvent;
global.PointerEvent = dom.window.MouseEvent; // jsdom lacks PointerEvent; the sequence still fires
global.InputEvent = dom.window.InputEvent;
global.Event = dom.window.Event;
global.DragEvent = dom.window.MouseEvent;
global.DataTransfer = class { constructor() { this.data = {}; } setData(k, v) { this.data[k] = v; } getData(k) { return this.data[k]; } };
global.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
global.CSS = { escape: (s) => String(s).replace(/([^a-zA-Z0-9_-])/g, '\\$1') };
global.chrome = { runtime: { sendMessage: async () => ({ ok: false, error: 'no sw in tests' }), getManifest: () => ({ version: 'test' }) }, storage: { local: { get: (k, cb) => cb({}), set: (v, cb) => cb && cb() } } };
// Visibility: jsdom returns an empty box for everything; give elements a box unless they
// carry data-hidden.
dom.window.Element.prototype.getBoundingClientRect = function () {
  if (this.hasAttribute('data-hidden')) return { width: 0, height: 0, left: 0, top: 0, right: 0, bottom: 0 };
  const left = Number(this.getAttribute('data-left') || 0), top = Number(this.getAttribute('data-top') || 0);
  return { width: 100, height: 20, left, top, right: left + 100, bottom: top + 20 };
};
dom.window.Element.prototype.scrollIntoView = function () {};
dom.window.HTMLElement.prototype.scrollIntoView = function () {};
document.elementFromPoint = () => null;

import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { executeStep, findElement, findVisibleText, waitStableAbsence, clickBlocker, disabledReason, parseKeyCombo, typeElement, TYPE_KEYS_MAX, ACTING_KEY } from './stepExecutor.js';
import FigmaService from '../services/FigmaService.js';
import StorageService from '../services/StorageService.js';

global.KeyboardEvent = dom.window.KeyboardEvent;
global.CustomEvent = dom.window.CustomEvent;
global.File = dom.window.File;

const act = (over) => ({ id: 'a1', sequence: 3, action_type: 'click', url: 'https://shop.test/cart', input_type: null, value: null, visual_check_data: null, warn_only: false, ...over });

beforeEach(() => { document.body.innerHTML = ''; });

describe('locator chain', () => {
  test('falls through broken selectors to one that matches a visible element', async () => {
    document.body.innerHTML = '<button id="gone" data-hidden>x</button><button class="buy">Buy</button>';
    const { el, selectorUsed, locatorLog } = await findElement(act({ locator_value_1: '#missing', locator_value_2: '#gone', locator_value_3: '//button[contains(@class,"buy")]' }), 300);
    assert.equal(el.textContent, 'Buy'); assert.equal(selectorUsed, '//button[contains(@class,"buy")]');
    // The log says which locator did the work and what happened to the ones before it.
    assert.equal(locatorLog.index, 3); assert.equal(locatorLog.healed, true);
    assert.deepEqual(locatorLog.attempts.map(a => a.outcome), ['not-found', 'hidden', 'used']); // #gone is in the DOM but hidden
  });
  test('reports a timeout with the selector count when nothing matches', async () => {
    await assert.rejects(findElement(act({ locator_value_1: '#nope', locator_value_2: '.nope' }), 250), (err) => err.message === 'Not found on the page after 0.3 s (looked for in 2 ways)' && err.locatorLog.used === null && err.locatorLog.attempts.length === 2);
  });
  test('ignores the extension overlay', async () => {
    document.body.innerHTML = '<div id="qa-capture-overlay"><button class="go">Go</button></div>';
    await assert.rejects(findElement(act({ locator_value_1: '.go' }), 250), /^Error: Not found on the page after 0\.3 s \(looked for in 1 way\)$/);
  });
});

describe('actions', () => {
  test('click fires the pointer sequence and the native click', async () => {
    document.body.innerHTML = '<button id="b">Buy</button>';
    const seen = [];
    for (const t of ['pointerdown', 'mousedown', 'mouseup', 'click']) document.getElementById('b').addEventListener(t, () => seen.push(t));
    const r = await executeStep(act({ locator_value_1: '#b' }));
    assert.equal(r.ok, true); assert.equal(r.selectorUsed, '#b');
    assert.equal(r.locatorLog.index, 1); assert.equal(r.locatorLog.healed, false);
    assert.deepEqual(seen, ['pointerdown', 'mousedown', 'mouseup', 'click']);
  });
  test('clicking a form submits it through its submit button', async () => {
    document.body.innerHTML = '<form id="f"><input name="q"><button type="submit" id="s">Go</button></form>';
    let submitted = 0; document.getElementById('f').addEventListener('submit', (e) => { e.preventDefault(); submitted++; });
    await executeStep(act({ locator_value_1: '#f' }));
    assert.equal(submitted, 1);
  });
  test('fill uses the native setter and fires input and change', async () => {
    document.body.innerHTML = '<input id="q" value="">';
    const events = []; const input = document.getElementById('q');
    input.addEventListener('input', () => events.push('input')); input.addEventListener('change', () => events.push('change'));
    const r = await executeStep(act({ action_type: 'fill', locator_value_1: '#q', value: 'shoes' }));
    assert.equal(r.ok, true); assert.equal(input.value, 'shoes'); assert.deepEqual(events, ['input', 'change']);
  });
  test('select picks by value or by label and reports an unknown option', async () => {
    document.body.innerHTML = '<select id="s"><option value="in">India</option><option value="us">United States</option></select>';
    await executeStep(act({ action_type: 'select', locator_value_1: '#s', value: 'United States' }));
    assert.equal(document.getElementById('s').value, 'us');
    const r = await executeStep(act({ action_type: 'select', locator_value_1: '#s', value: 'fr' }));
    assert.equal(r.ok, false); assert.match(r.error, /Option "fr" not found/);
  });
  test('scroll moves the document or the scrollable element', async () => {
    document.body.innerHTML = '<div id="list" style="overflow:auto"></div>';
    let scrolled = null; window.scrollTo = (o) => { scrolled = o; };
    await executeStep(act({ action_type: 'scroll', value: JSON.stringify({ x: 0, y: 900 }) }));
    assert.equal(scrolled.top, 900);
    await executeStep(act({ action_type: 'scroll', locator_value_1: '#list', value: JSON.stringify({ left: 0, top: 120 }) }));
    assert.equal(document.getElementById('list').scrollTop, 120);
  });
  test('drag dispatches dragstart on the source and drop on the target', async () => {
    document.body.innerHTML = '<div id="src" draggable="true">A</div><div id="dst">B</div>';
    const seen = [];
    document.getElementById('src').addEventListener('dragstart', () => seen.push('dragstart'));
    document.getElementById('dst').addEventListener('drop', () => seen.push('drop'));
    const r = await executeStep(act({ action_type: 'drag', locator_value_1: '#src', value: '#dst' }));
    assert.equal(r.ok, true); assert.deepEqual(seen, ['dragstart', 'drop']);
  });
  test('an unknown action type is a failed step, not a crash', async () => {
    const r = await executeStep(act({ action_type: 'teleport' }));
    assert.equal(r.ok, false); assert.match(r.error, /Unknown action type: teleport/);
  });
});

describe('assertions', () => {
  test('element visible, with the optional text validation', async () => {
    document.body.innerHTML = '<p id="msg">Order confirmed</p>';
    assert.equal((await executeStep(act({ action_type: 'assert-element-visible', locator_value_1: '#msg' }))).ok, true);
    const v = await executeStep(act({ action_type: 'assert-element-visible', locator_value_1: '#msg', input_type: 'validate', value: 'confirmed' }));
    assert.equal(v.ok, true); assert.deepEqual(v.visualComparison, { actualText: 'Order confirmed' });
    const bad = await executeStep(act({ action_type: 'assert-element-visible', locator_value_1: '#msg', input_type: 'validate', value: 'cancelled' }));
    assert.equal(bad.ok, false); assert.match(bad.error, /^It is shown, but it reads “Order confirmed”, which does not contain “cancelled”$/);
  });
  test('element not visible passes for hidden or absent elements', async () => {
    document.body.innerHTML = '<div id="spin" data-hidden></div>';
    assert.equal((await executeStep(act({ action_type: 'assert-element-not-visible', locator_value_1: '#spin' }))).ok, true);
    assert.equal((await executeStep(act({ action_type: 'assert-element-not-visible', locator_value_1: '#never' }))).ok, true);
  });
  test('text visible matches case-insensitively, across inline elements, and ignores hidden text', async () => {
    document.body.innerHTML = '<div><b>Order</b> confirmed</div><p data-hidden>Secret text</p>';
    assert.equal(findVisibleText('order CONFIRMED').tagName, 'DIV');
    assert.equal(findVisibleText('Secret text'), null);
    const r = await executeStep(act({ action_type: 'assert-text-visible', value: 'confirmed' }));
    assert.equal(r.ok, true); assert.equal(r.selectorUsed, 'text=confirmed');
    const absent = await executeStep(act({ action_type: 'assert-text-not-visible', value: 'confirmed' }));
    assert.equal(absent.ok, false); assert.match(absent.error, /^The text “confirmed” is still on the page$/);
    document.body.innerHTML = '<details><summary>Delivery</summary>Within 30 days</details>';
    assert.equal(findVisibleText('Delivery').tagName, 'SUMMARY');
    document.querySelector('details').open = true;
    assert.equal(findVisibleText('Within 30 days').tagName, 'DETAILS');
  });
  test('url contains', async () => {
    assert.equal((await executeStep(act({ action_type: 'assert-url-contains', value: '/cart' }))).ok, true);
    const started = Date.now();
    const r = await executeStep(act({ action_type: 'assert-url-contains', value: '/checkout' }), { assertTimeoutMs: 400 });
    assert.equal(r.ok, false); assert.match(r.error, /does not contain "\/checkout"/);
    assert.ok(Date.now() - started >= 400, 'polled for the assert timeout instead of checking once');
  });
  test('spacing check measures the gap between two elements with the recorded tolerance', async () => {
    document.body.innerHTML = '<div id="a" data-left="0" data-top="0"></div><div id="b" data-left="0" data-top="36"></div>';
    const r = await executeStep(act({ action_type: 'spacing-check', visual_check_data: { element1Selector: '#a', element2Selector: '#b', expectedV: 16, tolerance: 4 } }));
    assert.equal(r.ok, true); assert.equal(r.visualComparison.actualV, 16);
    const far = await executeStep(act({ action_type: 'spacing-check', visual_check_data: { element1Selector: '#a', element2Selector: '#b', expectedV: 8, tolerance: 4 } }));
    assert.equal(far.ok, false); assert.equal(far.visualComparison.details[0].passed, false);
  });
  test('spacing check heals over the recorded chain and reports what it matched', async () => {
    document.body.innerHTML = '<ul><li class="title" data-top="0">Home</li><li class="title" data-top="40">History</li></ul><p id="promo" data-top="100">Sign in</p>';
    const r = await executeStep(act({ action_type: 'spacing-check', visual_check_data: {
      element1Selector: 'li.title', element1Selectors: ['#renamed', '//li[.="History"]'], element1Text: 'History',
      element2Selector: '#promo', element2Text: 'Sign in', expectedV: 40, tolerance: 4 } }));
    assert.equal(r.ok, true); assert.equal(r.visualComparison.actualV, 40);
    assert.deepEqual(r.visualComparison.matched, { element1: { selectorUsed: '//li[.="History"]', text: 'History' }, element2: { selectorUsed: '#promo', text: 'Sign in' } });
    assert.equal(r.visualComparison.locatorLogs.element1.healed, true);
  });
  test('spacing check fails when a selector lands on a different element than the one measured', async () => {
    document.body.innerHTML = '<ul><li class="title" data-top="0">Home</li><li class="title" data-top="40">History</li></ul><p id="promo" data-top="100">Sign in</p>';
    const r = await executeStep(act({ action_type: 'spacing-check', visual_check_data: { element1Selector: 'li.title', element1Text: 'History', element2Selector: '#promo', expectedV: 40, tolerance: 4 } }));
    assert.equal(r.ok, false);
    assert.match(r.error, /^The first part of the spacing check is not what was measured when the check was made: it read “History” then and reads “Home” now/);
  });
});

// ── Accuracy fixes ───────────────────────────────────────────────────────────────────────
const figmaText = (style = {}, extra = {}) => ({ type: 'TEXT', absoluteBoundingBox: { width: 100, height: 20 }, style: { fontFamily: 'Inter', fontSize: 16, fontWeight: 400, lineHeightPx: 24, textAlignHorizontal: 'LEFT', ...style }, fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } }], ...extra });
function stubFigma(node) {
  FigmaService.getNodeData = async () => node;
  StorageService.getBackendUrl = async () => 'http://backend'; StorageService.getBackendApiKey = async () => 'k';
}
const visual = (vcd) => act({ action_type: 'visual-check', visual_check_data: { figmaNodeId: '1:2', ...vcd } });

describe('design check: a report of what differs from the Figma design', () => {
  const RED = 'color: rgb(255, 0, 0); font-family: Inter; font-size: 16px; font-weight: 400; font-style: normal; text-transform: none; line-height: 24px; text-align: left';
  test('a difference is a warning on a step that passed, with every compared thing in the report', async () => {
    stubFigma(figmaText());
    document.body.innerHTML = `<p id="t" style="${RED.replace('rgb(255, 0, 0)', 'rgb(0, 0, 255)')}">Hi</p>`;
    const r = await executeStep(visual({ elementSelector: '#t', figmaNodeName: 'Price' }), { projectId: 'p1' });
    assert.equal(r.ok, true); assert.equal(r.warned, true);
    assert.equal(r.warning, '1 difference from the design “Price”: text colour is #0000FF on the page and #FF0000 in Figma');
    const vc = r.visualComparison;
    assert.equal(vc.kind, 'design'); assert.equal(vc.verdict, 'different'); assert.equal(vc.differences, 1); assert.equal(vc.partsCompared, 1);
    assert.deepEqual(vc.mismatches, [{ property: 'color', expected: 'rgba(255, 0, 0, 1.00)', actual: 'rgba(0, 0, 255, 1.00)' }]);
    assert.ok(vc.propertiesCompared.includes('fontSize')); assert.equal(vc.passed, false);
    assert.deepEqual(vc.parts[0].rows.find(x => x.property === 'color'), { thing: 'color', property: 'color', expected: 'rgba(255, 0, 0, 1.00)', actual: 'rgba(0, 0, 255, 1.00)', match: false });
    assert.equal('locatorLog' in vc, false, 'the lookup is the step\'s, not part of the comparison');
    assert.equal(r.selectorUsed, '#t'); assert.equal(r.locatorLog.index, 1);
  });
  test('a page that matches passes with no warning; size is not compared unless it is ticked', async () => {
    stubFigma(figmaText({}, { absoluteBoundingBox: { width: 300, height: 20 } }));
    document.body.innerHTML = `<p id="t" style="${RED}">Hi</p>`;
    const r = await executeStep(visual({ elementSelector: '#t' }), { projectId: 'p1' });
    assert.equal(r.ok, true); assert.equal(r.warned, undefined);
    assert.equal(r.visualComparison.verdict, 'same'); assert.equal(r.visualComparison.matchScore, 100);
    assert.deepEqual(r.visualComparison.mismatches, []);
  });
  test('line-height: normal against a design line height is a reported difference, not a NaN match', async () => {
    stubFigma(figmaText());
    document.body.innerHTML = `<p id="t" style="${RED.replace(' line-height: 24px;', '')}">Hi</p>`;
    const r = await executeStep(visual({ elementSelector: '#t' }), { projectId: 'p1' });
    assert.equal(r.warned, true);
    assert.deepEqual(r.visualComparison.mismatches, [{ property: 'lineHeight', expected: '24', actual: 'normal' }]);
    // …unless the design leaves the line height to the font as well.
    stubFigma(figmaText({ lineHeightUnit: 'INTRINSIC_%' }));
    assert.equal((await executeStep(visual({ elementSelector: '#t' }), { projectId: 'p1' })).visualComparison.verdict, 'same');
  });
  test('uses the recorded chain, waits for the element, and refuses a lookalike by its recorded text', async () => {
    stubFigma(figmaText());
    document.body.innerHTML = '<p class="t">Other</p>';
    setTimeout(() => { document.body.innerHTML = `<p class="t" data-testid="price" style="${RED}">Total</p>`; }, 300);
    const ok = await executeStep(visual({ elementSelector: '[data-testid="price"]', elementSelectors: ['[data-testid="price"]', 'p.t'], elementText: 'Total' }), { projectId: 'p1' });
    assert.equal(ok.ok, true); assert.equal(ok.locatorLog.healGrace.accepted, 'primary');
    const wrong = await executeStep(visual({ elementSelector: 'p.t', elementText: 'Subtotal' }), { projectId: 'p1' });
    assert.equal(wrong.ok, false); assert.match(wrong.error, /^The design check found something other than what was recorded: it read “Subtotal” then and reads “Total” now/);
    const missing = await executeStep(visual({ elementSelector: '#nope' }), { projectId: 'p1', visualTimeoutMs: 250 });
    assert.equal(missing.ok, false); assert.equal(missing.visualComparison.verdict, 'missing');
    assert.deepEqual(missing.visualComparison.mismatches, [{ property: 'element', expected: '#nope', actual: 'not found' }]);
  });
  test('several parts of the page against one design: each has its rows, one switched off is left out, one that is gone fails the step', async () => {
    stubFigma(figmaText());
    document.body.innerHTML = `<p id="a" style="${RED}">A</p><p id="b" style="${RED.replace('16px', '14px')}">B</p><p id="c" style="${RED.replace('rgb(255, 0, 0)', 'rgb(0, 0, 0)')}">C</p>`;
    const part = (id, more = {}) => ({ key: id, elementSelector: `#${id}`, elementSelectors: [`#${id}`], elementLabel: `part ${id}`, ...more });
    const r = await executeStep(visual({ figmaFileKey: 'FILE9', figmaNodeName: 'Label', parts: [part('a'), part('b'), part('c', { off: true })], elementSelector: '#a' }), { projectId: 'p1' });
    assert.equal(r.ok, true); assert.equal(r.warned, true);
    const vc = r.visualComparison;
    assert.deepEqual(vc.parts.map(p => [p.key, p.off === true, p.found, p.differences]), [['a', false, true, 0], ['b', false, true, 1], ['c', true, undefined, undefined]]);
    assert.equal(vc.partsOff, 1); assert.equal(vc.differences, 1); assert.equal(vc.design.fileKey, 'FILE9');
    assert.equal(r.warning, '1 difference from the design “Label”: font size is 14 on the page and 16 in Figma (part b)');
    const gone = await executeStep(visual({ parts: [part('a'), part('zz')] }), { projectId: 'p1', visualTimeoutMs: 250 });
    assert.equal(gone.ok, false); assert.equal(gone.visualComparison.verdict, 'missing');
    assert.match(gone.error, /^Part zz was not found on the page/);
  });
  test('Figma could not be read: nothing is compared, the step says why and does not fail the test', async () => {
    const before = FigmaService.getNodeData;
    FigmaService.getNodeData = async () => { throw Object.assign(new Error('Figma refused the token saved on this project.'), { code: 'FIGMA_TOKEN_REFUSED' }); };
    try {
      document.body.innerHTML = `<p id="t" style="${RED}">Hi</p>`;
      const r = await executeStep(visual({ elementSelector: '#t' }), { projectId: 'p1' });
      assert.equal(r.ok, true); assert.equal(r.warned, true); assert.equal(r.warning, 'Figma refused the token saved on this project.');
      assert.equal(r.visualComparison.verdict, 'not-compared'); assert.equal(r.visualComparison.notCompared.code, 'refused');
    } finally { FigmaService.getNodeData = before; }
  });
});

describe('heal grace', () => {
  test('a fallback that matches at once does not win while the primary is still rendering', async () => {
    document.body.innerHTML = '<button class="btn" id="old">Old</button>';
    setTimeout(() => { document.body.insertAdjacentHTML('beforeend', '<button class="btn" data-testid="save">Save</button>'); }, 400);
    const { el, locatorLog } = await findElement(act({ locator_value_1: '[data-testid="save"]', locator_value_2: '#gone', locator_value_3: 'button.btn' }), 5000);
    assert.equal(el.textContent, 'Save'); assert.equal(locatorLog.healed, false); assert.equal(locatorLog.healGrace.accepted, 'primary');
  });
  test('the fallback is used once the grace is over, and the log says a grace wait happened', async () => {
    document.body.innerHTML = '<button class="btn">Old</button>';
    const started = Date.now();
    const { el, locatorLog } = await findElement(act({ locator_value_1: '[data-testid="save"]', locator_value_2: '#gone', locator_value_3: 'button.btn' }), 5000, { healGraceMs: 500 });
    assert.equal(el.textContent, 'Old'); assert.ok(Date.now() - started >= 500);
    assert.equal(locatorLog.healed, true); assert.equal(locatorLog.healGrace.accepted, 'fallback'); assert.ok(locatorLog.healGrace.waitedMs >= 500);
    assert.deepEqual(locatorLog.attempts.map(a => a.outcome), ['not-found', 'not-found', 'used']); // shape unchanged
  });
  test('a strict majority of the valid selectors is accepted at once', async () => {
    document.body.innerHTML = '<button class="btn" id="b">Old</button>';
    const started = Date.now();
    const { locatorLog } = await findElement(act({ locator_value_1: '#gone', locator_value_2: 'button.btn', locator_value_3: '#b', locator_value_4: '[[invalid' }), 5000);
    assert.ok(Date.now() - started < 400); assert.equal(locatorLog.healGrace, undefined);
  });
});

describe('actionability', () => {
  const cover = (el) => { document.elementsFromPoint = () => (el ? [el] : []); };
  test('a covered element is not clicked: the step fails naming what covers it', async () => {
    document.body.innerHTML = '<button id="b">Buy</button><div class="modal-backdrop" id="bd"></div>';
    let clicks = 0; document.getElementById('b').addEventListener('click', () => clicks++);
    cover(document.getElementById('bd'));
    assert.equal(clickBlocker(document.getElementById('b')), document.getElementById('bd'));
    setTimeout(() => cover(null), 400); // the backdrop goes away: the click waits for that
    const r = await executeStep(act({ locator_value_1: '#b' }));
    assert.equal(r.ok, true); assert.equal(clicks, 1);
    cover(null);
  });
  test('reports the blocker when it never goes away', async (t) => {
    document.body.innerHTML = '<button id="b">Buy</button><div class="modal-backdrop" id="bd"></div>';
    let clicks = 0; document.getElementById('b').addEventListener('click', () => clicks++);
    cover(document.getElementById('bd'));
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
    const p = executeStep(act({ locator_value_1: '#b' }));
    for (let i = 0; i < 200; i++) { t.mock.timers.tick(100); await new Promise(r => setImmediate(r)); }
    const r = await p;
    t.mock.timers.reset(); cover(null);
    assert.equal(r.ok, false); assert.equal(clicks, 0);
    assert.match(r.error, /^Cannot click the element: it is covered by <div id="bd" class="modal-backdrop"> \(waited 10000ms\)$/);
    assert.equal(r.locatorLog.index, 1);
  });
  test('a click on a label of the element, or inside it, is not "covered"', () => {
    document.body.innerHTML = '<label for="c" id="l"><span id="s">Agree</span></label><input type="checkbox" id="c"><button id="b"><i id="i"></i></button>';
    cover(document.getElementById('s')); assert.equal(clickBlocker(document.getElementById('c')), null);
    cover(document.getElementById('i')); assert.equal(clickBlocker(document.getElementById('b')), null);
    cover(null);
  });
  test('disabled: native, aria-disabled and a disabled fieldset; a readonly input is not filled', async (t) => {
    document.body.innerHTML = '<button id="a" disabled>A</button><div aria-disabled="true"><span id="b" role="button">B</span></div><fieldset disabled><legend><input id="ok"></legend><input id="c"></fieldset><input id="ro" readonly value="keep">';
    assert.equal(disabledReason(document.getElementById('a')), 'disabled');
    assert.equal(disabledReason(document.getElementById('b')), 'marked aria-disabled');
    assert.equal(disabledReason(document.getElementById('c')), 'inside a disabled fieldset');
    assert.equal(disabledReason(document.getElementById('ok')), null);
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
    const run = async (a) => { const p = executeStep(a); for (let i = 0; i < 200; i++) { t.mock.timers.tick(100); await new Promise(r => setImmediate(r)); } return p; };
    let clicks = 0; document.getElementById('a').addEventListener('click', () => clicks++);
    const click = await run(act({ locator_value_1: '#a' }));
    const fill = await run(act({ action_type: 'fill', locator_value_1: '#ro', value: 'new' }));
    t.mock.timers.reset();
    assert.equal(click.ok, false); assert.match(click.error, /Cannot click the element: it is disabled/); assert.equal(clicks, 0);
    assert.equal(fill.ok, false); assert.match(fill.error, /Cannot fill the element: it is read-only/); assert.equal(document.getElementById('ro').value, 'keep');
  });
  test('fill refuses something that is not a field', async () => {
    document.body.innerHTML = '<div id="d">x</div>';
    const r = await executeStep(act({ action_type: 'fill', locator_value_1: '#d', value: 'v' }));
    assert.equal(r.ok, false); assert.match(r.error, /^This is no field that can be typed into \(/);
  });
  test('a mutating step notes that it is acting, with its lookup, before it acts; an assert never does', async () => {
    const writes = [];
    global.chrome.storage.local.set = (v) => { writes.push(v); return Promise.resolve(); };
    document.body.innerHTML = '<button id="b">Buy</button>';
    document.getElementById('b').addEventListener('click', () => writes.push('clicked'));
    await executeStep(act({ locator_value_1: '#b' }), { stepToken: 'tok' });
    assert.equal(writes[0][ACTING_KEY].token, 'tok'); assert.equal(writes[0][ACTING_KEY].selectorUsed, '#b'); assert.equal(writes[1], 'clicked');
    writes.length = 0;
    await executeStep(act({ action_type: 'assert-element-visible', locator_value_1: '#b' }), { stepToken: 'tok2' });
    assert.deepEqual(writes, []);
  });
});

describe('spacing: measured when the page stands still, and the failure says where (review 2026-12-07, N8)', () => {
  test('a check that does not hold says what differed and in which window; one that holds says nothing', async () => {
    const { spacingFailureSentence } = await import('./stepExecutor.js');
    document.body.innerHTML = '<div id="a" data-left="0" data-top="0"></div><div id="b" data-left="0" data-top="36"></div>';
    const far = await executeStep(act({ action_type: 'spacing-check', visual_check_data: { element1Selector: '#a', element2Selector: '#b', expectedV: 8, tolerance: 4 } }));
    assert.equal(far.ok, false); assert.equal(far.visualComparison.settled, true);
    assert.match(far.error, /^The space down is 16 px, expected 8 px \(4 px either way is allowed\)\. Measured(?: in a window of \d+ × \d+)?, after the page’s fonts and images had loaded and the page stood still\.$/);
    const near = await executeStep(act({ action_type: 'spacing-check', visual_check_data: { element1Selector: '#a', element2Selector: '#b', expectedV: 16, tolerance: 4 } }));
    assert.equal(near.ok, true); assert.equal(near.visualComparison.errorMessage, undefined);
    // The runner's sentence, word for word (runner engine/spacingChecker.test.js pins the same two).
    const details = [{ direction: 'top', expected: 182, actual: 109.9, tolerance: 4, passed: false }, { direction: 'right', expected: 460, actual: 475, tolerance: 4, passed: false }];
    assert.equal(spacingFailureSentence(details, { measuredAt: { width: 1280, height: 900 }, settled: true }),
      'The space above it is 109.9 px, expected 182 px (4 px either way is allowed); the space to its right is 475 px, expected 460 px (4 px either way is allowed). Measured in a window of 1280 × 900, after the page’s fonts and images had loaded and the page stood still.');
    assert.equal(spacingFailureSentence(details.slice(0, 1), { measuredAt: { width: 1280, height: 900 }, settled: false, waiting: 'images' }),
      'The space above it is 109.9 px, expected 182 px (4 px either way is allowed). Measured in a window of 1280 × 900 while the page was still changing (its images had not loaded after 5 s), so another run may measure something else.');
  });
});

describe('spacing: no gap in a direction is not "within tolerance"', () => {
  test('overlapping boxes do not pass a small expected horizontal gap', async () => {
    document.body.innerHTML = '<div id="a" data-left="0" data-top="0"></div><div id="b" data-left="0" data-top="36"></div>';
    const r = await executeStep(act({ action_type: 'spacing-check', visual_check_data: { element1Selector: '#a', element2Selector: '#b', expectedH: 3, tolerance: 4 } }));
    assert.equal(r.ok, false); assert.equal(r.visualComparison.actualH, null);
    assert.deepEqual(r.visualComparison.details, [{ direction: 'horizontal', expected: 3, actual: null, tolerance: 4, passed: false }]);
  });
});

describe('"not visible" means absent for 500 ms within 3 s', () => {
  test('waitStableAbsence: a thing that goes away passes, one that flickers or stays fails', async () => {
    const t0 = Date.now();
    assert.equal(await waitStableAbsence(() => Date.now() - t0 < 300), true);
    assert.ok(Date.now() - t0 >= 800, 'absent for the whole window');
    let n = 0;
    assert.equal(await waitStableAbsence(() => (n++ % 3) === 0, { timeoutMs: 1200 }), false);
    const t1 = Date.now();
    assert.equal(await waitStableAbsence(() => true, { timeoutMs: 1000 }), false);
    assert.ok(Date.now() - t1 >= 400 && Date.now() - t1 < 1000, 'stops when the window can no longer complete');
  });
  test('an element that disappears a moment later passes; one that stays fails with the log', async () => {
    document.body.innerHTML = '<div id="spin">…</div><div id="banner">Sale</div>';
    setTimeout(() => document.getElementById('spin').remove(), 300);
    const gone = await executeStep(act({ action_type: 'assert-element-not-visible', locator_value_1: '#spin', locator_value_2: '//div[@id="spin"]' }));
    assert.equal(gone.ok, true); assert.deepEqual(gone.locatorLog.attempts.map(a => a.outcome), ['not-found', 'not-found']);
    const stays = await executeStep(act({ action_type: 'assert-element-not-visible', locator_value_1: '#nope', locator_value_2: '#banner' }));
    assert.equal(stays.ok, false); assert.equal(stays.error, 'It is shown on the page, but it should not be');
    assert.deepEqual(stays.locatorLog.attempts.map(a => a.outcome), ['not-found', 'mismatch']);
  });
  test('a chain in which every selector is invalid is an error, not a pass', async () => {
    const r = await executeStep(act({ action_type: 'assert-element-not-visible', locator_value_1: '[[bad', locator_value_2: '//*[' }));
    assert.equal(r.ok, false); assert.match(r.error, /^The test's ways to find this cannot be read, so it could not be checked that it is gone\. Record the step again\.$/);
  });
  test('text: a hidden first match neither satisfies "visible" nor fails "not visible"', async () => {
    document.body.innerHTML = '<p data-hidden>Order confirmed</p><p id="late"></p>';
    assert.equal((await executeStep(act({ action_type: 'assert-text-not-visible', value: 'Order confirmed' }))).ok, true);
    setTimeout(() => { document.getElementById('late').innerHTML = '<b>Order</b>\n   confirmed'; }, 300);
    assert.equal((await executeStep(act({ action_type: 'assert-text-visible', value: 'order  CONFIRMED' }))).ok, true);
  });
});

describe('new step types', () => {
  test('press: Enter in a text field submits its form, on a button clicks it; a cancelled keydown does neither', async () => {
    document.body.innerHTML = '<form id="f"><input id="q"><button type="submit">Go</button></form><button id="b">B</button>';
    let submits = 0, clicks = 0; const keys = [];
    document.getElementById('f').addEventListener('submit', (e) => { e.preventDefault(); submits++; });
    document.getElementById('b').addEventListener('click', () => clicks++);
    document.getElementById('q').addEventListener('keydown', (e) => keys.push(`${e.key}:${e.keyCode}`));
    const r = await executeStep(act({ action_type: 'press', locator_value_1: '#q', value: 'Enter' }));
    assert.equal(r.ok, true); assert.equal(r.selectorUsed, '#q'); assert.equal(submits, 1); assert.deepEqual(keys, ['Enter:13']);
    await executeStep(act({ action_type: 'press', locator_value_1: '#b', value: 'Enter' })); assert.equal(clicks, 1);
    document.getElementById('q').addEventListener('keydown', (e) => e.preventDefault());
    await executeStep(act({ action_type: 'press', locator_value_1: '#q', value: 'Enter' })); assert.equal(submits, 1);
  });
  test('press without locators goes to the focused element or the page, with modifiers', async () => {
    document.body.innerHTML = '<p>x</p>';
    let seen = null; const on = (e) => { seen = { key: e.key, ctrl: e.ctrlKey, meta: e.metaKey }; };
    document.addEventListener('keydown', on);
    assert.equal((await executeStep(act({ action_type: 'press', value: 'Control+a' }))).ok, true);
    document.removeEventListener('keydown', on);
    assert.deepEqual(seen, { key: 'a', ctrl: true, meta: false });
    for (const [combo, mac, ctrl, meta] of [['ControlOrMeta+k', true, false, true], ['ControlOrMeta+k', false, true, false], ['Meta+k', false, true, false], ['Control+k', true, true, false]]) {
      const k = parseKeyCombo(combo, mac); assert.deepEqual([k.key, k.ctrlKey, k.metaKey], ['k', ctrl, meta], `${combo} ${mac}`);
    }
    assert.deepEqual(parseKeyCombo('Meta+k', true), { key: 'k', code: 'KeyK', keyCode: 75, ctrlKey: false, metaKey: true, shiftKey: false, altKey: false });
    assert.equal(parseKeyCombo('ArrowDown').keyCode, 40);
    assert.equal((await executeStep(act({ action_type: 'press', value: '' }))).ok, false);
  });
  test('hover, dblclick and rightclick dispatch what page scripts listen for', async () => {
    document.body.innerHTML = '<div id="d">menu</div>';
    const seen = []; const d = document.getElementById('d');
    for (const t of ['mouseover', 'mouseenter', 'mousemove', 'dblclick', 'contextmenu']) d.addEventListener(t, (e) => seen.push(`${t}${t === 'contextmenu' ? `:${e.button}` : ''}`));
    assert.equal((await executeStep(act({ action_type: 'hover', locator_value_1: '#d' }))).ok, true);
    assert.deepEqual(seen, ['mouseover', 'mouseenter', 'mousemove']); seen.length = 0;
    let clicks = 0; d.addEventListener('click', () => clicks++);
    assert.equal((await executeStep(act({ action_type: 'dblclick', locator_value_1: '#d' }))).ok, true);
    assert.equal(clicks, 2); assert.ok(seen.includes('dblclick')); seen.length = 0;
    assert.equal((await executeStep(act({ action_type: 'rightclick', locator_value_1: '#d' }))).ok, true);
    assert.deepEqual(seen, ['contextmenu:2']); assert.equal(clicks, 2);
  });
  test('check sets the state idempotently; a radio is only turned on', async () => {
    document.body.innerHTML = '<input type="checkbox" id="c"><input type="radio" name="r" id="r1"><input type="radio" name="r" id="r2" checked><span id="x">x</span>';
    const c = document.getElementById('c'); let changes = 0; c.addEventListener('change', () => changes++);
    await executeStep(act({ action_type: 'check', locator_value_1: '#c', value: 'true' }));
    await executeStep(act({ action_type: 'check', locator_value_1: '#c', value: 'true' }));
    assert.equal(c.checked, true); assert.equal(changes, 1);
    await executeStep(act({ action_type: 'check', locator_value_1: '#c', value: 'false' })); assert.equal(c.checked, false);
    await executeStep(act({ action_type: 'check', locator_value_1: '#r1', value: 'true' })); assert.equal(document.getElementById('r1').checked, true);
    const off = await executeStep(act({ action_type: 'check', locator_value_1: '#r1', value: 'false' }));
    assert.equal(off.ok, true); assert.equal(off.noop, true); assert.equal(document.getElementById('r1').checked, true);
    const bad = await executeStep(act({ action_type: 'check', locator_value_1: '#x', value: 'true' }));
    assert.equal(bad.ok, false); assert.match(bad.error, /^This is no box that can be ticked \(/);
  });
  test('upload puts a placeholder file on a hidden file input and reports the step warned', async () => {
    document.body.innerHTML = '<input type="file" id="f" data-hidden>';
    const input = document.getElementById('f'); let assigned = null, changed = 0;
    Object.defineProperty(input, 'files', { configurable: true, get: () => assigned, set: (v) => { assigned = v; } });
    input.addEventListener('change', () => changed++);
    const realDT = global.DataTransfer;
    global.DataTransfer = class { constructor() { this.files = []; this.items = { add: (f) => this.files.push(f) }; } };
    const r = await executeStep(act({ action_type: 'upload', locator_value_1: '#f', value: JSON.stringify({ files: [{ name: 'a.pdf', type: 'application/pdf', size: 1234 }, { name: 'b.png', type: 'image/png', size: 5 }] }) }));
    global.DataTransfer = realDT;
    assert.equal(r.ok, true); assert.equal(r.warned, true); assert.match(r.warning, /placeholder file was uploaded for "a.pdf"/i);
    assert.equal(assigned.length, 1, 'a non-multiple input gets one file'); assert.equal(assigned[0].name, 'a.pdf'); assert.equal(assigned[0].type, 'application/pdf'); assert.ok(assigned[0].size > 50);
    assert.equal(changed, 1); assert.deepEqual(r.visualComparison.warnings, [r.warning]);
    const bad = await executeStep(act({ action_type: 'upload', locator_value_1: '#f', value: 'nope' }));
    assert.equal(bad.ok, false); assert.equal(bad.error, 'The settings of this upload step cannot be read (its value is not valid JSON)');
  });
});

describe('agent-recorded steps', () => {
  test('assert-storage reads the page storage with the runner\'s messages', async () => {
    window.localStorage.setItem('theme', 'dark');
    global.window = dom.window;
    const spec = (o) => act({ action_type: 'assert-storage', value: JSON.stringify(o) });
    assert.equal((await executeStep(spec({ key: 'theme', expectedValue: 'dark' }))).ok, true);
    assert.equal((await executeStep(spec({ key: 'theme', expectedValue: 'light' }))).error, 'The stored value “theme” (localStorage) is “dark”, but it should be “light”');
    assert.equal((await executeStep(spec({ key: 'nope' }))).error, 'The stored value “nope” (localStorage) is not set');
    assert.equal((await executeStep(spec({ key: 'theme', exists: false }))).error, 'The stored value “theme” (localStorage) is set, but it should not be');
    assert.equal((await executeStep(spec({ key: 'nope', scope: 'sessionStorage', exists: false }))).ok, true);
  });
  test('assert-cookie: decided when the page can see the cookie, "not checked" when it cannot', async () => {
    document.cookie = 'plan=pro';
    const spec = (o) => act({ action_type: 'assert-cookie', value: JSON.stringify(o) });
    assert.equal((await executeStep(spec({ name: 'plan', expectedValue: 'pro' }))).skipped, undefined);
    assert.equal((await executeStep(spec({ name: 'plan', expectedValue: 'free' }))).error, 'The cookie “plan” is “pro”, but it should be “free”');
    assert.equal((await executeStep(spec({ name: 'plan', exists: false }))).error, 'The cookie “plan” is set, but it should not be');
    for (const o of [{ name: 'session' }, { name: 'session', exists: false }, { name: 'plan', domain: '.other.test' }]) {
      const r = await executeStep(spec(o));
      assert.equal(r.ok, true); assert.equal(r.skipped, true, 'never passed');
      assert.match(r.note, /^Not checked: .*not supported when running in this browser$/);
      assert.deepEqual(r.visualComparison, { notChecked: { reason: 'cookie-not-readable', actionType: 'assert-cookie', where: 'browser' } });
    }
  });
});

describe('scrolling an element into view only when needed', () => {
  test('an element already on screen is not scrolled; one below the fold is', async () => {
    const { isInViewport, bringIntoView } = await import('./stepExecutor.js');
    const win = { innerWidth: 1280, innerHeight: 700 };
    const box = (top, height = 30, left = 100, width = 40) => ({ scrolled: 0, scrollIntoView() { this.scrolled++; }, getBoundingClientRect: () => ({ top, left, width, height, bottom: top + height, right: left + width }) });
    assert.equal(isInViewport(box(485), win), true, 'a day in an open calendar');
    assert.equal(isInViewport(box(900), win), false, 'below the fold');
    assert.equal(isInViewport(box(-10), win), false, 'cut off at the top');
    assert.equal(isInViewport(box(-500, 2000), win), true, 'taller than the window, its middle on screen');
    const saved = { w: window.innerWidth, h: window.innerHeight };
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true }); Object.defineProperty(window, 'innerHeight', { value: 700, configurable: true });
    const visible = box(485), hidden = box(900);
    assert.equal(bringIntoView(visible), false); assert.equal(visible.scrolled, 0);
    assert.equal(bringIntoView(hidden), true); assert.equal(hidden.scrolled, 1);
    Object.defineProperty(window, 'innerWidth', { value: saved.w, configurable: true }); Object.defineProperty(window, 'innerHeight', { value: saved.h, configurable: true });
  });
});

describe('a container click lands where it was recorded', () => {
  test('recordedPoint uses the recorded spot for a container, the centre for a control', async () => {
    const { recordedPoint, isControl } = await import('./stepExecutor.js');
    const box = (tag, role = null) => { const el = document.createElement(tag); if (role) el.setAttribute('role', role); el.getBoundingClientRect = () => ({ left: 100, top: 50, width: 600, height: 60, right: 700, bottom: 110 }); return el; };
    const wrap = box('div');
    assert.deepEqual(recordedPoint(wrap, { x: 0.95, y: 0.5 }), { x: 670, y: 80 });
    assert.equal(recordedPoint(box('button'), { x: 0.95, y: 0.5 }), null);
    assert.equal(recordedPoint(box('div', 'button'), { x: 0.95, y: 0.5 }), null);
    assert.equal(recordedPoint(wrap, null), null);
    assert.equal(isControl(box('a')), false, 'a link without an address is not a control');
  });
});

describe('only if shown', () => {
  test('an element that does not appear: skipped with the runner\'s sentence, not failed', async () => {
    document.body.innerHTML = '<main>No banner today</main>';
    const started = Date.now();
    const r = await executeStep(act({ locator_value_1: '#accept-cookies', only_if_shown: true }), { onlyIfShownMs: 120 });
    assert.equal(r.ok, true); assert.equal(r.skipped, true); assert.equal(r.note, 'Not shown this time, skipped');
    assert.ok(Date.now() - started < 2000);
    assert.equal(r.locatorLog.used, null);
  });
  test('an element that is there: the step runs as usual', async () => {
    document.body.innerHTML = '<div role="dialog"><button id="accept">Accept</button></div>';
    let clicked = 0; document.getElementById('accept').addEventListener('click', () => clicked++);
    const r = await executeStep(act({ locator_value_1: '#accept', only_if_shown: true }), { onlyIfShownMs: 120 });
    assert.equal(r.ok, true); assert.equal(r.skipped, undefined); assert.equal(clicked, 1);
  });
  test('found, then failing, is a real failure', async () => {
    document.body.innerHTML = '<button id="accept" disabled>Accept</button>';
    const r = await executeStep(act({ action_type: 'fill', locator_value_1: '#accept', value: 'x', only_if_shown: true }), { onlyIfShownMs: 120 });
    assert.equal(r.ok, false);
  });
  test('without the flag a missing element still fails; steps on no element ignore the flag', async () => {
    const { onlyIfShown } = await import('./onlyIfShown.js');
    assert.equal(onlyIfShown(act({ locator_value_1: '#a' })), false);
    assert.equal(onlyIfShown(act({ action_type: 'navigate', only_if_shown: true })), false);
    assert.equal(onlyIfShown(act({ action_type: 'press', only_if_shown: true })), false);
    assert.equal(onlyIfShown(act({ action_type: 'click', locator_value_1: '#a', only_if_shown: true })), true);
  });
});

describe('assert-element-has', () => {
  const has = (rules, extra = {}) => ({ action_type: 'assert-element-has', locator_value_1: '#cta', value: JSON.stringify({ target: 'button “Buy”', rules, timeoutMs: 300, ...extra }) });
  test('passes when the rules hold, including on a hidden element', async () => {
    document.body.innerHTML = '<button id="cta" class="btn is-active" data-state="open" data-hidden>Buy</button>';
    const r = await executeStep(has([{ kind: 'class', name: 'is-active', present: true }, { kind: 'attribute', name: 'data-state', op: 'equals', value: 'open' }, { kind: 'state', name: 'hidden' }]));
    assert.equal(r.ok, true, r.error);
    assert.equal(r.visualComparison.kind, 'element');
  });
  test('waits for a class that arrives a moment later', async () => {
    document.body.innerHTML = '<button id="cta" class="btn">Buy</button>';
    setTimeout(() => document.getElementById('cta').classList.add('is-active'), 120);
    const r = await executeStep(has([{ kind: 'class', name: 'is-active', present: true }], { timeoutMs: 2000 }));
    assert.equal(r.ok, true, r.error);
  });
  test('is it on the page at all: hidden is there, and only what nothing finds is absent', async () => {
    document.body.innerHTML = '<button id="cta" data-hidden>Buy</button><div data-qa-extension="true">Toolbar words</div>';
    const there = (name) => executeStep(has([{ kind: 'state', name }])), text = (op, value) => executeStep({ action_type: 'assert-page', value: JSON.stringify({ what: 'text', op, value }) }, { assertTimeoutMs: 200 });
    assert.equal((await there('present')).ok, true);
    assert.equal((await there('absent')).error, 'Button “Buy”: it should not be on the page at all (it is there, but hidden)');
    assert.equal((await text('present', 'buy')).ok, true);
    assert.equal((await text('absent', 'Buy')).error, '“Buy” should not be on the page at all (it is there, but hidden)');
    assert.equal((await text('absent', 'Toolbar words')).ok, true, 'the recorder is not the page');
    document.body.innerHTML = '';
    const gone = await there('absent');
    assert.equal(gone.ok, true, gone.error);
    assert.equal((await text('absent', 'Buy')).ok, true);
    assert.equal((await text('present', 'Buy')).ok, false);
  });
  test('a tag in the page\'s code: every one is looked at, the recorder\'s own frames are not', async () => {
    document.body.innerHTML = '<script type="text/plain" src="/first.js"></script><script type="text/plain" src="/launch-EN1.js"></script><div data-qa-extension="true"><iframe src="/panel"></iframe></div>';
    const tag = (spec) => executeStep({ action_type: 'assert-page', value: JSON.stringify({ what: 'tag', ...spec }) }, { assertTimeoutMs: 200 });
    assert.equal((await tag({ tag: 'script', read: 'src', op: 'contains', value: 'EN1' })).ok, true);
    assert.match((await tag({ tag: 'script', read: 'src', op: 'notContains', value: 'EN1' })).error, /^No script tag should have an address that contains “EN1” \(one of \d+ has: “\/launch-EN1.js”\)$/);
    assert.equal((await tag({ tag: 'script', read: 'src', op: 'notContains', value: 'gtm.js' })).ok, true);
    assert.equal((await tag({ tag: 'iframe', op: 'absent' })).ok, true);
    assert.equal((await tag({ tag: 'video', op: 'present' })).error, 'A video tag should be on the page (the page has no such tag)');
  });
  test('fails with the same sentence the runner writes', async () => {
    document.body.innerHTML = '<button id="cta" class="btn">Buy</button>';
    const r = await executeStep(has([{ kind: 'class', name: 'is-active', present: true }]));
    assert.equal(r.ok, false);
    assert.equal(r.error, 'Button “Buy”: class “is-active” is missing (it has “btn”)');
    assert.equal(r.details.kind, 'element');
  });
});

// A fill recorded as typed is entered key by key, so a page that reacts to keys sees them
// (a real shop's sign-in button, turned on at "keyup", 2026-11-24). The runner's twin is
// actionHandlers.js typeText, tested in a real browser (runner typedFill.test.js).
describe('a typed fill is entered key by key', () => {
  const watch = (el) => { const seen = []; for (const t of ['keydown', 'keypress', 'input', 'keyup', 'change']) el.addEventListener(t, (e) => seen.push(e.key ? `${t}:${e.key}` : t)); return seen; };

  test('the page that turns its button on at keyup: a typed fill enables it, a fill in one go does not', async () => {
    const form = '<input id="login_email" type="email"><input id="login_pass" type="password"><button id="go" disabled>Sign In</button>';
    const wire = () => { const check = () => { document.getElementById('go').disabled = !(document.getElementById('login_email').value.includes('@') && document.getElementById('login_pass').value !== ''); }; for (const id of ['login_email', 'login_pass']) document.getElementById(id).addEventListener('keyup', check); };
    document.body.innerHTML = form; wire();
    await executeStep(act({ action_type: 'fill', locator_value_1: '#login_email', value: 'a@b.co' }));
    await executeStep(act({ action_type: 'fill', locator_value_1: '#login_pass', value: 'secret' }));
    assert.equal(document.getElementById('go').disabled, true, 'the failure of the real run');
    document.body.innerHTML = form; wire();
    const seen = watch(document.getElementById('login_email'));
    const r = await executeStep(act({ action_type: 'fill', locator_value_1: '#login_email', value: 'a@b.co', typed: true }));
    assert.equal(r.ok, true);
    assert.deepEqual(seen.slice(0, 4), ['keydown:a', 'keypress:a', 'input', 'keyup:a']);
    assert.equal(seen.filter(e => e.startsWith('keyup')).length, 6);
    assert.equal(seen[seen.length - 1], 'change');
    await executeStep(act({ action_type: 'fill', locator_value_1: '#login_pass', value: 'secret', typed: true }));
    assert.equal(document.getElementById('login_email').value, 'a@b.co'); assert.equal(document.getElementById('login_pass').value, 'secret');
    assert.equal(document.getElementById('go').disabled, false);
  });

  test('what the field holds is replaced; a date, and a line break outside a text area, are set in one go', () => {
    document.body.innerHTML = '<input id="has" value="old text"><input id="when" type="date"><textarea id="note"></textarea><input id="one">';
    const has = document.getElementById('has');
    typeElement(has, 'new');
    assert.equal(has.value, 'new', 'not "old textnew"');
    const when = document.getElementById('when'); const dateKeys = watch(when);
    typeElement(when, '2026-11-24');
    assert.equal(when.value, '2026-11-24'); assert.equal(dateKeys.some(e => e.startsWith('key')), false);
    const note = document.getElementById('note');
    typeElement(note, 'one\ntwo');
    assert.equal(note.value, 'one\ntwo');
    const one = document.getElementById('one'); const oneKeys = watch(one);
    typeElement(one, 'a\nb');
    assert.equal(oneKeys.some(e => e === 'keydown:Enter'), false, 'Enter in a one-line field would submit its form');
  });

  test('a capital letter carries Shift, a page that cancels a key gets no character for it, and a length limit holds', () => {
    document.body.innerHTML = '<input id="a"><input id="digits"><input id="short" maxlength="3">';
    const a = document.getElementById('a'); const shifts = [];
    a.addEventListener('keydown', (e) => shifts.push(`${e.key}${e.shiftKey ? '+Shift' : ''}`));
    typeElement(a, 'Ab');
    assert.deepEqual(shifts, ['A+Shift', 'b']);
    const digits = document.getElementById('digits');
    digits.addEventListener('keydown', (e) => { if (!/\d/.test(e.key)) e.preventDefault(); });
    typeElement(digits, '4a2b');
    assert.equal(digits.value, '42', 'the page refused the letters, as it would from the keyboard');
    const short = document.getElementById('short');
    typeElement(short, 'abcdef');
    assert.equal(short.value, 'abc');
  });

  test('of a very long text only the end is typed; the whole text is there', () => {
    document.body.innerHTML = '<textarea id="long"></textarea>';
    const el = document.getElementById('long'); const seen = watch(el);
    const text = 'x'.repeat(TYPE_KEYS_MAX + 25) + 'END';
    typeElement(el, text);
    assert.equal(el.value, text);
    assert.equal(seen.filter(e => e.startsWith('keyup')).length, TYPE_KEYS_MAX);
  });
});

// ── Value checks, a remembered value and the page check (2026-11-27). The runner's twins
// are assertHandlers.js assertElementHas / handleRemember / assertPage, tested in a real
// browser (runner valueChecks.test.js); the rules themselves are shared files.
describe('text, current value and focus rules', () => {
  const has = (sel, rules, extra = {}) => ({ action_type: 'assert-element-has', locator_value_1: sel, value: JSON.stringify({ target: sel, rules, timeoutMs: 200, ...extra }) });
  const page = () => { document.body.innerHTML = '<h1 id="order">Order #A-1023 confirmed</h1><p id="count">Showing 24 results</p><span id="total">$1,296.36</span><input id="search" value="linen shirt"><input id="pass" type="password" value="hunter2"><select id="country"><option>United States</option><option selected>India</option></select>'; };
  test('pass on what the element shows and holds', async () => {
    page();
    for (const step of [
      has('#order', [{ kind: 'text', op: 'equals', value: 'Order #A-1023 confirmed' }, { kind: 'text', op: 'matches', value: '#[A-Z]-\\d{4}' }]),
      has('#count', [{ kind: 'text', op: 'gt', value: '20' }, { kind: 'text', op: 'numEquals', value: '12 + 12' }]),
      has('#total', [{ kind: 'text', op: 'numEquals', value: '$1,200.00 + $96.36' }]),
      has('#search', [{ kind: 'value', op: 'equals', value: 'linen shirt' }, { kind: 'state', name: 'notFocused' }]),
      has('#country', [{ kind: 'value', op: 'equals', value: 'India', of: 'option' }]),
    ]) { const r = await executeStep(step); assert.equal(r.ok, true, r.error); }
    document.getElementById('search').focus();
    assert.equal((await executeStep(has('#search', [{ kind: 'state', name: 'focused' }]))).ok, true);
  });
  test('fail with the sentences the runner writes', async () => {
    page();
    assert.equal((await executeStep(has('#order', [{ kind: 'text', op: 'equals', value: 'Order #A-1024 confirmed' }]))).error, '#order: text should be “Order #A-1024 confirmed” (it reads “Order #A-1023 confirmed”)');
    assert.equal((await executeStep(has('#count', [{ kind: 'text', op: 'gt', value: '24' }]))).error, '#count: text should be more than 24 (it reads “Showing 24 results”)');
    assert.equal((await executeStep(has('#pass', [{ kind: 'value', op: 'equals', value: 'hunter2' }]))).error, '#pass: current value should be “hunter2” (a password field is never read)');
    assert.equal((await executeStep(has('#order', [{ kind: 'value', op: 'notEmpty' }]))).error, '#order: current value should not be empty (it is not a field that holds a value)');
  });
});

// The runner's hiddenText.test.js has the same cases in a real browser.
describe('the text of something hidden', () => {
  const says = (sels, rules, over = {}) => ({ action_type: 'assert-element-has', ...Object.fromEntries(sels.map((l, i) => [`locator_value_${i + 1}`, l])), value: JSON.stringify({ target: '“Status”', rules, timeoutMs: 100 }), ...over });
  const PAID = { kind: 'text', op: 'equals', value: 'Paid' };
  test('fails and says it is hidden; what is meant to be hidden, held or from code passes as before', async () => {
    document.body.innerHTML = '<div style="display:none"><p id="a">Paid</p></div>';
    assert.equal((await executeStep(says(['#a'], [PAID]))).error, '“Status”: text should be “Paid” (it is hidden, so its text cannot be seen)');
    for (const step of [says(['#a'], [{ ...PAID, of: 'content' }]), says(['#a'], [{ kind: 'state', name: 'present' }, PAID]), says(['#a'], [PAID], { code: { locator: { css: '#a' } } }), says(['#a'], [{ kind: 'text', op: 'notContains', value: 'Paid' }])]) { const r = await executeStep(step); assert.equal(r.ok, true, r.error); }
  });
  test('a copy that is shown is judged instead, never what only looks like it', async () => {
    document.body.innerHTML = '<nav style="display:none"><b class="s" data-hidden>Paid</b></nav><main><b class="s">Paid</b></main>';
    const r = await executeStep(says(['.s', '//b[@class="s"]'], [PAID]));
    assert.equal(r.ok, true, r.error); assert.equal(r.visualComparison.results[0].actual, 'it reads “Paid”');
    document.body.innerHTML = '<p id="status" class="line" style="display:none" data-hidden>Paid</p><p class="line">Paid</p>';
    assert.match((await executeStep(says(['#status', '//p[@id="status"]', '.line'], [PAID]))).error, /it is hidden, so its text cannot be seen/);
  });
});

describe('remember', () => {
  const remember = (sel, spec) => ({ action_type: 'remember', locator_value_1: sel, value: JSON.stringify({ target: sel, timeoutMs: 200, ...spec }) });
  test('hands back the value under its name: text, a part of it, what a field holds, a detail', async () => {
    document.body.innerHTML = '<h1 id="order">Order #A-1023 confirmed</h1><input id="search" value="linen shirt"><a id="self" href="/orders/A-1023">Order</a>';
    const a = await executeStep(remember('#order', { name: 'ORDER_NUMBER', from: 'text', pattern: 'Order #(\\S+)' }));
    assert.equal(a.ok, true, a.error);
    assert.deepEqual(a.remembered, { ORDER_NUMBER: 'A-1023' });
    assert.deepEqual(a.visualComparison, { kind: 'remember', name: 'ORDER_NUMBER', value: 'A-1023', target: '#order' });
    assert.deepEqual((await executeStep(remember('#order', { name: 'HEADING', from: 'text' }))).remembered, { HEADING: 'Order #A-1023 confirmed' });
    assert.deepEqual((await executeStep(remember('#search', { name: 'QUERY', from: 'value' }))).remembered, { QUERY: 'linen shirt' });
    assert.deepEqual((await executeStep(remember('#self', { name: 'LINK', from: 'attribute', attribute: 'href' }))).remembered, { LINK: '/orders/A-1023' });
  });
  test('waits for a value that arrives a moment later', async () => {
    document.body.innerHTML = '<p id="ref"></p>';
    setTimeout(() => { document.getElementById('ref').textContent = 'Ref 77-XY'; }, 120);
    const r = await executeStep(remember('#ref', { name: 'REF', from: 'text', pattern: 'Ref (.+)', timeoutMs: 2000 }));
    assert.deepEqual(r.remembered, { REF: '77-XY' });
  });
  test('nothing there is a failure with the runner\'s sentence, never an empty value', async () => {
    document.body.innerHTML = '<p id="empty"></p><h1 id="order">Order confirmed</h1><input id="pass" type="password" value="x">';
    assert.equal((await executeStep(remember('#empty', { name: 'NOTHING', from: 'text' }))).error, 'Nothing to remember as NOTHING: #empty: it shows no text');
    assert.equal((await executeStep(remember('#order', { name: 'CODE', from: 'text', pattern: 'Invoice (\\d+)' }))).error, 'Nothing to remember as CODE: #order: the pattern Invoice (\\d+) was not found in “Order confirmed”');
    assert.equal((await executeStep(remember('#pass', { name: 'SECRET', from: 'value' }))).error, 'Nothing to remember as SECRET: #pass: a password field is never read');
    assert.match((await executeStep({ action_type: 'remember', locator_value_1: '#order', value: JSON.stringify({ name: 'lower' }) })).error, /no valid name/);
  });
});

describe('assert-page', () => {
  const pageIs = (what, op, value) => ({ action_type: 'assert-page', value: JSON.stringify({ what, op, value }) });
  test('the address and the title, each way', async () => {
    document.title = 'Cart · Linen Shop';
    for (const step of [pageIs('address', 'contains', '/cart'), pageIs('address', 'equals', 'https://shop.test/cart?x=1'), pageIs('address', 'matches', '/cart\\?x=\\d$'), pageIs('address', 'notContains', '/checkout'), pageIs('title', 'contains', 'cart'), pageIs('title', 'equals', 'Cart · Linen Shop'), pageIs('title', 'matches', '^Cart')]) {
      const r = await executeStep(step, { assertTimeoutMs: 100 });
      assert.equal(r.ok, true, `${step.value}: ${r.error}`);
      assert.equal(r.visualComparison.kind, 'page');
    }
  });
  test('a miss says what the page has instead', async () => {
    document.title = 'Cart · Linen Shop';
    assert.equal((await executeStep(pageIs('title', 'equals', 'Checkout'), { assertTimeoutMs: 100 })).error, 'The page title should be “Checkout” (it is “Cart · Linen Shop”)');
    assert.equal((await executeStep(pageIs('address', 'contains', '/Cart'), { assertTimeoutMs: 100 })).error, 'The page address should contain “/Cart” (it is “https://shop.test/cart?x=1”)');
    assert.match((await executeStep({ action_type: 'assert-page', value: '{"what":"body"}' }, { assertTimeoutMs: 100 })).error, /does not say what the page address or title should be/);
  });
  test('a pattern for a text on the page: what matched, or that nothing does', async () => {
    document.body.innerHTML = '<h1>Order #A-1023   confirmed</h1><p>Arrives 30 Nov</p>';
    const ok = await executeStep(pageIs('text', 'matches', 'Order #[A-Z]-\\d{4} confirmed'), { assertTimeoutMs: 100 });
    assert.equal(ok.ok, true, ok.error);
    assert.equal(ok.visualComparison.actual, 'Order #A-1023 confirmed', 'the part that matched, with spaces collapsed, never the whole page');
    assert.equal((await executeStep(pageIs('text', 'matches', '/ARRIVES \\d+ nov/i'), { assertTimeoutMs: 100 })).ok, true);
    assert.equal((await executeStep(pageIs('text', 'matches', 'Order #B-\\d+'), { assertTimeoutMs: 100 })).error, 'A text on the page should match the pattern Order #B-\\d+ (nothing the page shows does)');
    assert.equal((await executeStep(pageIs('text', 'matches', '(unclosed'), { assertTimeoutMs: 100 })).error, 'A text on the page should match the pattern (unclosed (the pattern “(unclosed” is not valid)');
    assert.match((await executeStep(pageIs('text', 'contains', 'Order'), { assertTimeoutMs: 100 })).error, /does not say what the page address or title should be/, 'a plain text is the older step');
  });
});

describe('a password field is never read, and a pattern is bounded', () => {
  test('nothing of a password field is remembered, whichever way the step asks', async () => {
    document.body.innerHTML = '<input id="pass" type="password" value="hunter2" data-testid="pw">';
    for (const spec of [{ from: 'value' }, { from: 'attribute', attribute: 'value' }, { from: 'attribute', attribute: 'data-testid' }]) {
      const r = await executeStep({ action_type: 'remember', locator_value_1: '#pass', value: JSON.stringify({ name: 'X', target: 'field', timeoutMs: 100, ...spec }) });
      assert.equal(r.ok, false);
      assert.equal(r.error, 'Nothing to remember as X: field: a password field is never read');
    }
    const rule = await executeStep({ action_type: 'assert-element-has', locator_value_1: '#pass', value: JSON.stringify({ target: 'field', timeoutMs: 100, rules: [{ kind: 'attribute', name: 'value', op: 'equals', value: 'hunter2' }] }) });
    assert.equal(rule.ok, false);
    assert.equal(JSON.stringify(rule).includes('hunter2') && !rule.error.includes('should be “hunter2”'), false, 'the markup\'s value is not read back');
  });
  test('a pattern longer than the limit is refused in words', async () => {
    document.body.innerHTML = '<p id="t">abc</p>';
    const r = await executeStep({ action_type: 'assert-element-has', locator_value_1: '#t', value: JSON.stringify({ target: 'text', timeoutMs: 100, rules: [{ kind: 'text', op: 'matches', value: 'a'.repeat(501) }] }) });
    assert.equal(r.ok, false);
    assert.match(r.error, /is too long/);
  });
});

// ── "List or table…" (2026-11-28). The runner's twin is assertHandlers.js assertList,
// tested in a real browser (runner listChecks.test.js); the rules are a shared file.
describe('values clicked one by one, and values compared', () => {
  const sums = () => { document.body.innerHTML = '<p id="found">3 results</p><ul id="cards"><li><b class="price">$10.00</b></li><li><b class="price">$15.00</b></li><li><b class="price">$20.00</b></li></ul><table><tr><td>Subtotal</td><td id="subtotal">$45.00</td></tr><tr><td>Tax</td><td id="tax">$3.25</td></tr><tr><td>Total</td><td id="total">$48.25</td></tr></table><input id="pw" type="password" value="hunter22">'; };
  const each = [{ label: 'Subtotal', locators: ['#subtotal'] }, { label: 'Tax', locators: ['#tax'] }, { label: 'Total', locators: ['#total'] }];
  const values = (rules, list = each) => ({ action_type: 'assert-list', locator_value_1: list[0].locators[0], value: JSON.stringify({ target: `${list.length} values`, timeoutMs: 200, each: list, rules }) });
  const compare = (spec) => ({ action_type: 'assert-compare', locator_value_1: spec.left.locators?.[0] || null, value: JSON.stringify({ timeoutMs: 200, ...spec }) });
  const el = (label, selector, extra = {}) => ({ kind: 'element', label, locators: [selector], ...extra });
  test('each value is found by itself; the rules are about them together, by their names', async () => {
    sums();
    const ok = await executeStep(values([{ kind: 'total', which: 3 }, { kind: 'pair', a: 3, op: 'gt', b: 1 }, { kind: 'unique' }, { kind: 'count', op: 'equals', value: 3 }]));
    assert.equal(ok.ok, true, ok.error);
    assert.deepEqual([ok.visualComparison.kind, ok.visualComparison.each, ok.visualComparison.count], ['list', true, 3]);
    assert.equal((await executeStep(values([]))).ok, true, 'a selection with nothing to check yet passes when its values can be read');
    assert.equal((await executeStep(values([{ kind: 'total', which: 1 }]))).error, '3 values: Subtotal should be the sum of the others, but it is 45 and the others add up to 51.5');
    assert.equal((await executeStep(values([{ kind: 'same' }], [each[0], { label: 'Shipping', locators: ['#no-such'] }]))).error, '2 values: Shipping was not found on the page');
  });
  test('a relation between values, with the sentences the runner writes', async () => {
    sums();
    const total = { left: el('Total', '#total'), op: 'equals', as: 'number', right: [el('Subtotal', '#subtotal'), el('Tax', '#tax')] };
    const ok = await executeStep(compare(total));
    assert.equal(ok.ok, true, ok.error);
    assert.deepEqual([ok.visualComparison.kind, ok.visualComparison.words, ok.visualComparison.total], ['compare', 'Total is Subtotal + Tax', '48.25']);
    assert.equal((await executeStep(compare({ left: el('Results', '#found'), op: 'equals', right: [{ kind: 'list', label: 'cards', agg: 'count', locators: ['#cards'], items: { selector: ':scope > li' } }] }))).ok, true);
    assert.equal((await executeStep(compare({ left: el('Subtotal', '#subtotal'), op: 'equals', right: [{ kind: 'list', label: 'prices', agg: 'sum', locators: ['#cards'], items: { selector: ':scope > li' }, part: { selector: '.price' } }] }))).ok, true);
    assert.equal((await executeStep(compare({ ...total, right: [el('Subtotal', '#subtotal')] }))).error, 'Total should be Subtotal, but it is 48.25 and Subtotal is 45');
    assert.match((await executeStep(compare({ left: el('Password', '#pw', { from: 'value' }), op: 'equals', as: 'text', right: [el('Total', '#total')] }))).error, /Password could not be read: a password field is never read$/);
  });
});

describe('assert-list', () => {
  const table = () => { document.body.innerHTML = '<table id="orders"><tbody><tr><td>A-1021</td><td>Paid</td><td>$12.00</td></tr><tr><td>A-1022</td><td>Pending</td><td>$9.50</td></tr><tr><td>A-1023</td><td>Paid</td><td>$1,200.00</td></tr></tbody></table>'; };
  const column = (n, label) => ({ items: { selector: ':scope > tbody > tr' }, part: { selector: `:scope > td:nth-child(${n})`, label } });
  const list = (sel, spec, rules, extra = {}) => ({ action_type: 'assert-list', locator_value_1: sel, value: JSON.stringify({ target: spec.target || sel, timeoutMs: 200, ...spec, rules, ...extra }) });
  test('a column: sorted, every item, no duplicates, how many, one row by another column', async () => {
    table();
    const r = await executeStep(list('#orders', { target: 'column “Order”', ...column(1, 'Order') }, [{ kind: 'sorted', by: 'number', direction: 'asc' }, { kind: 'unique' }, { kind: 'count', op: 'equals', value: 3 }, { kind: 'every', op: 'matches', value: '^A-\\d{4}$' }]));
    assert.equal(r.ok, true, r.error);
    assert.deepEqual([r.visualComparison.kind, r.visualComparison.count, r.visualComparison.pages], ['list', 3, 1]);
    const row = await executeStep(list('#orders', { target: 'table “Orders”', ...column(2, 'Status') }, [{ kind: 'row', where: { selector: ':scope > td:nth-child(1)', label: 'Order', op: 'equals', value: 'A-1023' }, op: 'equals', value: 'Paid' }]));
    assert.equal(row.ok, true, row.error);
  });
  test('fails with the sentences the runner writes', async () => {
    table();
    assert.equal((await executeStep(list('#orders', { target: 'column “Total”', ...column(3, 'Total') }, [{ kind: 'sorted', by: 'number', direction: 'asc' }]))).error, 'Column “Total”: should be sorted low to high, but “$12.00” (1st) comes before “$9.50” (2nd)');
    assert.equal((await executeStep(list('#orders', { target: 'column “Status”', ...column(2, 'Status') }, [{ kind: 'unique' }, { kind: 'every', op: 'equals', value: 'Paid' }]))).error, 'Column “Status”: no two should be the same, but “Paid” is there twice (1st and 3rd); every item should be “Paid”, but the 2nd is “Pending”');
    assert.equal((await executeStep(list('#orders', { target: 'rows', items: { selector: ':scope > tbody > tr.gone' } }, [{ kind: 'unique' }]))).error, 'Rows: no two should be the same, but the list is empty');
    assert.equal((await executeStep(list('#orders', { target: 'table “Orders”', ...column(2, 'Status') }, [{ kind: 'row', where: { selector: ':scope > td:nth-child(1)', label: 'Order', op: 'equals', value: 'A-1022' }, op: 'equals', value: 'Paid' }]))).error, 'Table “Orders”: in the row where Order is “A-1022”, Status should be “Paid” (it reads “Pending”)');
  });
  test('waits for a list that is sorted a moment later', async () => {
    table();
    setTimeout(() => { const body = document.querySelector('#orders tbody'); body.appendChild(body.children[0]); }, 120);   // A-1021 ($12.00) moves to the end: 9.50, 1200, 12 … still not sorted
    setTimeout(() => { const body = document.querySelector('#orders tbody'); body.insertBefore(body.children[2], body.children[1]); }, 240);   // 9.50, 12, 1200
    const r = await executeStep(list('#orders', { target: 'column “Total”', ...column(3, 'Total') }, [{ kind: 'sorted', by: 'number', direction: 'asc' }], { timeoutMs: 2000 }));
    assert.equal(r.ok, true, r.error);
  });

  // Pages drawn in place: the button shows the next three, and is disabled on the last.
  const catalog = (all, { stuck = false } = {}) => {
    document.body.innerHTML = '<ul id="products"></ul><button id="next">Next</button>';
    let page = 0;
    const draw = () => {
      document.getElementById('products').innerHTML = all.slice(page * 3, page * 3 + 3).map(p => `<li class="product">${p}</li>`).join('');
      if (!stuck) document.getElementById('next').disabled = (page + 1) * 3 >= all.length;
    };
    document.getElementById('next').addEventListener('click', () => { if ((page + 1) * 3 < all.length) { page++; setTimeout(draw, 30); } });
    draw();
  };
  const products = (rules, extra = {}) => list('#products', { target: 'list “Products”', items: { selector: ':scope > li.product' } }, rules, extra);
  const pages = (max) => ({ pages: { next: ['#next'], ...(max ? { max } : {}) } });
  test('also the next pages: the items of every page together', async () => {
    catalog(['Apron', 'Blanket', 'Cushion', 'Duvet', 'Eiderdown', 'Flannel', 'Gown']);
    const r = await executeStep(products([{ kind: 'count', op: 'equals', value: 7 }, { kind: 'sorted', by: 'text', direction: 'asc' }, { kind: 'unique' }], pages()), { stepToken: 't1' });
    assert.equal(r.ok, true, r.error);
    assert.deepEqual([r.visualComparison.count, r.visualComparison.pages], [7, 3]);
    catalog(['Apron', 'Blanket', 'Cushion', 'Duvet', 'Eiderdown', 'Flannel', 'Gown']);
    const two = await executeStep(products([{ kind: 'count', op: 'equals', value: 6 }], pages(2)), { stepToken: 't2' });
    assert.equal(two.ok, true, two.error);
    catalog(['Apron', 'Cushion', 'Blanket', 'Duvet', 'Apron']);
    const bad = await executeStep(products([{ kind: 'sorted', by: 'text', direction: 'asc' }, { kind: 'unique' }], pages()), { stepToken: 't3' });
    assert.equal(bad.error, 'List “Products”: should be sorted A to Z, but “Cushion” (2nd) comes before “Blanket” (3rd); no two should be the same, but “Apron” is there twice (1st and 5th)');
  });
  test('a Next that stays pressable and shows the same items is the end', async () => {
    catalog(['Apron', 'Blanket'], { stuck: true });
    const r = await executeStep(products([{ kind: 'count', op: 'equals', value: 2 }], pages()), { stepToken: 't4', listSlowMs: 0 });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.visualComparison.pages, 1);
  });
  test('a next page nothing answered yet, with no sign of loading, is told and not taken for the end', async () => {
    catalog(['Apron', 'Blanket'], { stuck: true });
    const real = global.chrome.runtime.sendMessage;
    const answer = (open) => { global.chrome.runtime.sendMessage = async (m) => (m.type === 'OPEN_REQUESTS' ? { open } : { ok: false }); };
    try {
      answer(1);
      const slow = await executeStep(products([{ kind: 'count', op: 'equals', value: 2 }], pages()), { stepToken: 't5', listSlowMs: 0 });
      assert.equal(slow.warned, true, slow.error);
      assert.match(slow.warning, /Only the first page was checked\. Page 2: it had not loaded after 15 s/);
      answer(0);
      const end = await executeStep(products([{ kind: 'count', op: 'equals', value: 2 }], pages()), { stepToken: 't6' });
      assert.equal(end.ok && !end.warned, true, end.error || end.warning);
    } finally { global.chrome.runtime.sendMessage = real; }
  });
  test('a page that LOADS the next items: the step sent again goes on from what the pages before held', async () => {
    // What storage would hold after two loaded pages; this page is the third and last.
    const store = {};
    const real = global.chrome;
    global.chrome = { ...real, storage: { local: { get: async (k) => ({ [k]: store[k] }), set: async (v) => { Object.assign(store, v); }, remove: async (k) => { delete store[k]; } } } };
    try {
      store.swBrowserRunList = { token: 'run:7:1', items: ['Apron', 'Blanket', 'Cushion', 'Duvet', 'Eiderdown', 'Flannel'].map(t => ({ text: t, where: [] })), pages: 2, last: ['Duvet', 'Eiderdown', 'Flannel'].map(t => ({ text: t, where: [] })) };
      document.body.innerHTML = '<ul id="products"><li class="product">Gown</li></ul><span id="next" class="disabled" aria-disabled="true">Next</span>';
      const r = await executeStep(products([{ kind: 'count', op: 'equals', value: 7 }, { kind: 'sorted', by: 'text', direction: 'asc' }], pages()), { stepToken: 'run:7:1' });
      assert.equal(r.ok, true, r.error);
      assert.deepEqual([r.visualComparison.count, r.visualComparison.pages], [7, 3]);
      assert.equal(store.swBrowserRunList, undefined, 'the note is gone once the check is done');
      // A note of ANOTHER step is not this step's: it starts from this page.
      store.swBrowserRunList = { token: 'run:3:9', items: [{ text: 'Zebra', where: [] }], pages: 1, last: [{ text: 'Zebra', where: [] }] };
      const fresh = await executeStep(products([{ kind: 'count', op: 'equals', value: 1 }], pages()), { stepToken: 'run:8:2' });
      assert.equal(fresh.ok, true, fresh.error);
    } finally { global.chrome = real; }
  });
});

// ── "Page is healthy…" (2026-11-28). The runner's twin is assertHandlers.js
// assertPageHealth, tested in a real browser (runner pageHealthChecks.test.js); the rules
// are a shared file. jsdom has no layout, no navigation timing and no fetch: images are
// given their loaded state by hand and links are answered by a stand-in.
describe('assert-page-health', () => {
  const health = (rules) => ({ action_type: 'assert-page-health', value: JSON.stringify({ rules }) });
  const fast = { healthGraceMs: 0, healthLoadWaitMs: 50 };
  test('errors: the ones the content script heard, a known one set aside', async () => {
    document.body.innerHTML = '<h1>Shop</h1>';
    const errors = [{ kind: 'exception', text: 'TypeError: cart is undefined' }, { kind: 'console', text: 'Widget failed to load {"code":7}' }];
    const bad = await executeStep(health([{ kind: 'errors' }]), { ...fast, pageErrors: () => errors });
    assert.equal(bad.ok, false);
    assert.equal(bad.error, 'The page: 2 errors were logged: “TypeError: cart is undefined”, and 1 more');
    assert.equal(bad.details.kind, 'pageHealth');
    const known = await executeStep(health([{ kind: 'errors', known: ['Widget failed to load'] }]), { ...fast, pageErrors: () => errors });
    assert.equal(known.error, 'The page: 1 error was logged: “TypeError: cart is undefined”');
    const fine = await executeStep(health([{ kind: 'errors' }]), { ...fast, pageErrors: () => [] });
    assert.equal(fine.ok, true, fine.error);
    assert.equal(fine.visualComparison.kind, 'pageHealth');
    const deaf = await executeStep(health([{ kind: 'errors' }]), fast);
    assert.match(deaf.error, /were not being listened to/, 'no list of errors is never "no errors"');
  });
  test('images: one the browser gave up on; one still loading is not broken', async () => {
    document.body.innerHTML = '<img id="ok" src="/a.png"><img id="bad" src="/img/hero.png" alt="Hero"><img id="loading" src="/later.png"><img id="empty">';
    const set = (id, props) => { const el = document.getElementById(id); for (const [k, v] of Object.entries(props)) Object.defineProperty(el, k, { value: v, configurable: true }); };
    set('ok', { complete: true, naturalWidth: 10, naturalHeight: 10 });
    set('bad', { complete: true, naturalWidth: 0, naturalHeight: 0 });
    set('loading', { complete: false, naturalWidth: 0, naturalHeight: 0 });
    set('empty', { complete: true, naturalWidth: 0, naturalHeight: 0 });
    const r = await executeStep(health([{ kind: 'images' }]), fast);
    assert.equal(r.error, 'The page: 1 image did not load: /img/hero.png');
    assert.deepEqual(r.details.results[0].findings, [{ src: '/img/hero.png', alt: 'Hero' }]);
  });
  test('links: each asked once with HEAD; the broken ones named, risky ones and other sites left alone', async () => {
    document.body.innerHTML = '<a href="/ok">Fine</a><a href="/missing">Old</a><a href="/ok#top">Again</a><a href="/logout">Sign out</a><a href="/nohead">No head</a><a href="https://elsewhere.example/x">Else</a><a href="#here">Here</a>';
    const asked = [];
    const real = global.fetch;
    global.fetch = async (url, init) => { asked.push(`${init.method} ${new URL(url).pathname}`); const p = new URL(url).pathname; return { status: p === '/missing' ? 404 : p === '/nohead' ? 405 : 200 }; };
    try {
      const r = await executeStep(health([{ kind: 'links' }]), fast);
      assert.equal(r.error, 'The page: 1 link is broken: /missing (404)');
      assert.deepEqual(asked.sort(), ['HEAD /missing', 'HEAD /nohead', 'HEAD /ok']);
      assert.equal(r.details.linksChecked, 2);
      assert.equal(r.details.linksLeftOut, 1);
    } finally { global.fetch = real; }
  });
  test('a time the browser does not give warns, or fails when the rule says so', async () => {
    document.body.innerHTML = '<h1>Shop</h1>';
    const soft = await executeStep(health([{ kind: 'loadTime', maxMs: 3000 }]), fast);
    assert.equal(soft.ok, true, soft.error);
    assert.equal(soft.warned, true);
    assert.equal(soft.warning, 'The page: it should load within 3 s (the page had not finished loading) (warn only)');
    const hard = await executeStep(health([{ kind: 'loadTime', maxMs: 3000, warnOnly: false }]), fast);
    assert.equal(hard.error, 'The page: it should load within 3 s (the page had not finished loading)');
  });
});

// ── A `condition` step (2026-11-28): the runner's twin is testExecutor.js handleCondition,
// tested in a real browser (runner conditions.test.js); the rules are a shared file.
describe('condition', () => {
  const cond = (spec, extra = {}) => ({ action_type: 'condition', value: JSON.stringify({ key: 'c1', kind: 'if', ...spec }), ...extra });
  const fast = { conditionWaitMs: 60 };
  test('an element that is there or not, a text that is on the page or not: both answers are answers', async () => {
    document.body.innerHTML = '<div id="banner">We use cookies</div><button id="more">Load more</button>';
    const shown = await executeStep(cond({ when: 'shown' }, { locator_value_1: '#banner' }), fast);
    assert.deepEqual([shown.ok, shown.holds, shown.visualComparison.words], [true, true, 'It is shown, so the steps of the block run']);
    const gone = await executeStep(cond({ when: 'shown' }, { locator_value_1: '#no-such-thing' }), fast);
    assert.deepEqual([gone.ok, gone.holds, gone.visualComparison.words], [true, false, 'It is not shown, so the steps of the block are skipped']);
    assert.equal((await executeStep(cond({ when: 'notShown' }, { locator_value_1: '#no-such-thing' }), fast)).holds, true);
    assert.equal((await executeStep(cond({ when: 'text', text: 'Load more' }), fast)).holds, true);
    assert.equal((await executeStep(cond({ when: 'notText', text: 'Load more' }), fast)).holds, false);
    const last = await executeStep(cond({ when: 'text', text: 'Load more', kind: 'while', round: 5, of: 5 }), fast);
    assert.deepEqual([last.holds, last.warned], [true, true]);
    assert.match(last.warning, /still held on round 5, the last one this block allows/);
    assert.match((await executeStep({ action_type: 'condition', value: '{"key":"c1","when":"perhaps"}' }, fast)).error, /does not say what to look for/);
  });
});

// What recorder 1.0.30 replays that 1.0.29 did not (the platform lets 1.0.30 run these steps in this
// browser: backend lib/codeImport/stepCode.js recorderNeeds). Each as the runner does it.
describe('recorder 1.0.30: steps it replays as the runner does', () => {
  const fast = { conditionWaitMs: 60 };
  const valueIf = (left, op, value, name = 'STATUS') => ({ id: 'c', sequence: 4, action_type: 'condition', value: JSON.stringify({ key: 'b1', kind: 'if', when: 'value', left, op, value, name }) });
  test('"Only if STATUS is 201" compares the remembered value once, without looking at the page', async () => {
    document.body.innerHTML = '<p>Order placed</p>';
    const yes = await executeStep(valueIf('201', 'equals', '201'), fast);
    assert.deepEqual([yes.ok, yes.holds, yes.visualComparison.words], [true, true, 'It is so, so the steps of the block run']);
    const no = await executeStep(valueIf('409', 'numEquals', '201'), fast);
    assert.deepEqual([no.ok, no.holds, no.visualComparison.words], [true, false, 'It is not so, so the steps of the block are skipped']);
    assert.equal((await executeStep(valueIf('3', 'gt', '2 + 0'), fast)).holds, true);
    assert.equal((await executeStep(valueIf('', 'empty', ''), fast)).holds, true);
    // A question that cannot be asked is no "no": the step fails, in words that hold no value.
    const odd = await executeStep(valueIf('Pending', 'gt', '2', 'TOTAL'), fast);
    assert.equal(odd.ok, false); assert.equal(odd.error, 'TOTAL does not read as a number, so the steps of the block are not run');
    assert.ok(!odd.error.includes('Pending'));
  });
  test('"Scroll the page down 300 px" scrolls by the distance from where the page, or the element, stands; a step without the mark as before', async () => {
    document.body.innerHTML = '<div id="list" style="overflow:auto"></div>';
    let to = null, by = null;
    window.scrollTo = (o) => { to = o; }; window.scrollBy = (o) => { by = o; };
    assert.equal((await executeStep(act({ action_type: 'scroll', value: JSON.stringify({ direction: 'down', amount: 300, by: true }) }))).ok, true);
    assert.deepEqual([by, to], [{ top: 300, left: 0, behavior: 'instant' }, null]);
    await executeStep(act({ action_type: 'scroll', value: JSON.stringify({ direction: 'up', amount: 120, by: true }) }));
    assert.equal(by.top, -120);
    const list = document.getElementById('list'); let listBy = null; list.scrollBy = (o) => { listBy = o; };
    await executeStep(act({ action_type: 'scroll', locator_value_1: '#list', value: JSON.stringify({ direction: 'down', amount: 50, by: true }) }));
    assert.equal(listBy.top, 50);
    // Saved before the mark: to the top, as every engine did.
    by = null;
    await executeStep(act({ action_type: 'scroll', value: JSON.stringify({ direction: 'down', amount: 300 }) }));
    assert.deepEqual([by, to.top, to.left], [null, 0, 0]);
  });
  test('a fill typed over what the field holds never empties it on the way; without the mark it does, as before', async () => {
    document.body.innerHTML = '<input id="q" value="old"><input id="r" value="old">';
    const empties = (id) => { const el = document.getElementById(id), seen = []; el.addEventListener('input', (e) => { if (el.value === '') seen.push(e.inputType); }); return seen; };
    const over = empties('q');
    assert.equal((await executeStep(act({ action_type: 'fill', locator_value_1: '#q', value: 'new', typed: true, typed_over: true }))).ok, true);
    assert.deepEqual([document.getElementById('q').value, over], ['new', []]);
    const before = empties('r');
    await executeStep(act({ action_type: 'fill', locator_value_1: '#r', value: 'new', typed: true }));
    assert.deepEqual([document.getElementById('r').value, before], ['new', ['deleteContentBackward']]);
    // An empty text over what it holds: emptied, as the runner does.
    typeElement(document.getElementById('q'), '', { over: true });
    assert.equal(document.getElementById('q').value, '');
  });
  test('files dropped onto the page land on the element named, in one drop; a file field the page did not take them from gets them', async () => {
    document.body.innerHTML = '<div id="zone">Drop files here</div><input id="f" type="file" multiple>';
    const zone = document.getElementById('zone'), got = [];
    for (const type of ['dragenter', 'dragover', 'drop']) zone.addEventListener(type, (e) => { got.push([type, e.dataTransfer.files.map(f => f.name)]); if (type === 'drop') e.preventDefault(); });
    const input = document.getElementById('f'); let assigned = null;
    Object.defineProperty(input, 'files', { configurable: true, get: () => assigned, set: (v) => { assigned = v; } });
    const spec = (sel) => act({ action_type: 'upload', locator_value_1: sel, value: JSON.stringify({ files: [{ name: 'cv.pdf', type: 'application/pdf', size: 10 }, { name: 'b.png', type: 'image/png', size: 5 }], dropped: true }) });
    // jsdom has neither a DataTransfer that holds files nor a DragEvent that carries one.
    const [realDT, realDrag] = [global.DataTransfer, global.DragEvent];
    global.DataTransfer = class { constructor() { this.files = []; this.items = { add: (f) => this.files.push(f) }; } };
    global.DragEvent = class extends dom.window.MouseEvent { constructor(type, init = {}) { super(type, init); this.dataTransfer = init.dataTransfer; } };
    try {
      const r = await executeStep(spec('#zone'));
      assert.equal(r.ok, true, r.error);
      assert.deepEqual(got, [['dragenter', ['cv.pdf', 'b.png']], ['dragover', ['cv.pdf', 'b.png']], ['drop', ['cv.pdf', 'b.png']]], 'every file in the one drop');
      assert.deepEqual([r.visualComparison.dropped, r.visualComparison.files.map(f => f.name), r.warned], [true, ['cv.pdf', 'b.png'], true]);
      assert.equal(assigned, null, 'the page took the drop: no file field is touched');
      const field = await executeStep(spec('#f'));
      assert.equal(field.ok, true, field.error);
      assert.deepEqual(assigned.map(f => f.name), ['cv.pdf', 'b.png']);
    } finally { global.DataTransfer = realDT; global.DragEvent = realDrag; }
  });
  test('a drag takes hold and lets go where the person did; one recorded without the points goes middle to middle, as before', async () => {
    document.body.innerHTML = '<div id="src" draggable="true" data-left="0" data-top="0">A</div><div id="dst" data-left="200" data-top="100">B</div><div id="knob" data-left="10" data-top="300">K</div>';
    const at = {};
    document.getElementById('src').addEventListener('dragstart', (e) => { at.start = [e.clientX, e.clientY]; });
    document.getElementById('dst').addEventListener('drop', (e) => { at.drop = [e.clientX, e.clientY]; });
    await executeStep(act({ action_type: 'drag', locator_value_1: '#src', value: '#dst', click_point: { x: 0.1, y: 0.5, w: 100, h: 20, to: { x: 0.9, y: 0.25 } } }));
    assert.deepEqual([at.start, at.drop], [[10, 10], [290, 105]]);
    await executeStep(act({ action_type: 'drag', locator_value_1: '#src', value: '#dst' }));
    assert.deepEqual([at.start, at.drop], [[50, 10], [250, 110]]);
    const downs = [];
    document.getElementById('knob').addEventListener('mousedown', (e) => downs.push([e.clientX, e.clientY]));
    await executeStep(act({ action_type: 'drag-offset', locator_value_1: '#knob', value: JSON.stringify({ deltaX: 40, deltaY: 0 }), click_point: { x: 0.2, y: 0.5 } }));
    await executeStep(act({ action_type: 'drag-offset', locator_value_1: '#knob', value: JSON.stringify({ deltaX: 40, deltaY: 0 }) }));
    assert.deepEqual(downs, [[30, 310], [60, 310]]);
  });
  // A text compared letter for letter (`exact` on a text rule, recorder 1.0.30), as the runner compares it.
  test('a text rule that says so counts every space and line break; one that does not drops them as before', async () => {
    document.body.innerHTML = '<div id="a"> A </div><div id="made"><span>Order</span>\n  <b>12</b></div>';
    const has = (sel, rule) => executeStep(act({ action_type: 'assert-element-has', locator_value_1: sel, value: JSON.stringify({ target: sel, rules: [{ kind: 'text', ...rule }], timeoutMs: 200 }) }));
    assert.equal((await has('#a', { op: 'equals', value: 'A', of: 'content' })).ok, true);
    assert.equal((await has('#a', { op: 'equals', value: ' A ', of: 'content', exact: true })).ok, true);
    const off = await has('#a', { op: 'equals', value: 'A', of: 'content', exact: true });
    assert.deepEqual([off.ok, off.error], [false, '#a: text should be “A”, spaces and line breaks exactly (it reads “ A ”)']);
    assert.equal((await has('#made', { op: 'contains', value: 'Order\n  12', of: 'content', exact: true })).ok, true);
    const one = await has('#made', { op: 'contains', value: 'Order 12', of: 'content', exact: true });
    assert.deepEqual([one.ok, one.error], [false, '#made: text should contain “Order 12”, spaces and line breaks exactly (it reads “Order↵  12”)']);
    assert.equal((await has('#made', { op: 'contains', value: 'Order 12', of: 'content' })).ok, true);
  });
  // A scan looks inside the frames of the page only where its step says so (`frames`, recorder 1.0.30).
  test('a scan that says so asks for axe in every frame and looks inside them; one that does not says how many frames it passed by', async () => {
    document.body.innerHTML = '<main id="m">Hello<iframe id="chat" title="Chat"></iframe></main><iframe id="pay" title="Pay"></iframe><iframe id="unseen" data-hidden title="Not shown"></iframe><div id="qa-capture-overlay"><iframe title="Recorder"></iframe></div>';
    const asked = [], ran = [];
    const real = global.chrome.runtime.sendMessage;
    global.chrome.runtime.sendMessage = async (m) => { asked.push(m); return { ok: true }; };
    window.axe = { run: async (ctx, opts) => { ran.push(opts); return { violations: [], incomplete: [] }; } };
    const scan = (value, more = {}) => executeStep(act({ action_type: 'assert-accessible', value: JSON.stringify(value), ...more }));
    try {
      const top = await scan({});
      assert.equal(top.ok, true, top.error);
      assert.deepEqual(asked, [], 'axe is here already: nothing is asked of the other frames');
      assert.equal(ran[0].iframes, false);
      assert.equal(top.visualComparison.framesNotScanned, 2, 'the two a person sees; not the one that is not shown, nor the recorder\'s own');
      assert.equal('frames' in top.visualComparison, false);
      assert.equal((await scan({ ignore: ['#chat'] })).visualComparison.framesNotScanned, 1, 'a frame left out is not one it passed by');
      assert.equal((await scan({}, { locator_value_1: '#m' })).visualComparison.framesNotScanned, 1, 'only the frames of the part it scans');
      const inside = await scan({ frames: true });
      assert.equal(inside.ok, true, inside.error);
      assert.deepEqual(asked, [{ type: 'INJECT_AXE', frames: true }]);
      assert.equal(ran[ran.length - 1].iframes, true);
      assert.equal(inside.visualComparison.frames, true);
      assert.equal('framesNotScanned' in inside.visualComparison, false);
    } finally { delete window.axe; global.chrome.runtime.sendMessage = real; }
  });
  test('parts left out of a scan are left out of it; one that leaves out everything, or cannot be read, is said', async () => {
    document.body.innerHTML = '<main id="m">Hello</main><div id="chat">Chat</div>';
    let context = null;
    window.axe = { run: async (ctx) => { context = ctx; return { violations: [], incomplete: [] }; } };
    try {
      const r = await executeStep(act({ action_type: 'assert-accessible', value: JSON.stringify({ standard: 'wcag21aa', failOn: 'serious', ignore: ['#chat'] }) }));
      assert.equal(r.ok, true, r.error);
      assert.deepEqual(context.exclude.slice(-1), [['#chat']]);
      assert.deepEqual(context.exclude.slice(0, 2), [['#qa-capture-overlay'], ['[data-qa-extension="true"]']], 'the extension\'s own parts are still left out');
      const all = await executeStep(act({ action_type: 'assert-accessible', value: JSON.stringify({ ignore: ['body'] }) }));
      assert.deepEqual([all.ok, all.error], [false, 'Nothing is left to scan: “body” leaves out the whole page']);
      const bad = await executeStep(act({ action_type: 'assert-accessible', value: JSON.stringify({ ignore: ['#chat[['] }) }));
      assert.equal(bad.ok, false); assert.match(bad.error, /^“#chat\[\[” in the parts left out of the scan cannot be read by the browser \(it has to be a CSS selector\)$/);
    } finally { delete window.axe; }
  });
  // "body *" and "body > *" are not the body, so the scan once ran with nothing of the page in it and passed.
  test('parts that take everything in the page from the inside leave nothing to scan, and that is said instead of passed', async () => {
    const PAGE = '<!-- a page --><main id="m"><h1>Shop</h1><img src="a.png"><input type="text"></main><footer id="foot"><button id="top"></button></footer><script>var a = 1;</script><div id="qa-capture-overlay">Recorder</div><div data-qa-extension="true">Panel</div>';
    document.body.innerHTML = PAGE;
    let scans = 0;
    window.axe = { run: async () => { scans++; return { violations: [], incomplete: [] }; } };
    const scan = (ignore, more = {}) => executeStep(act({ action_type: 'assert-accessible', value: JSON.stringify({ ignore }), ...more }));
    try {
      for (const [ignore, error] of [
        [['body *'], 'Nothing is left to scan: “body *” leaves out the whole page'],
        [['#nothing', 'body > *'], 'Nothing is left to scan: “body > *” leaves out the whole page'],
        [['main, footer'], 'Nothing is left to scan: “main, footer” leaves out the whole page'],
        [['main', '#foot'], 'Nothing is left to scan: between them, the parts left out take all of the page'],
        [['h1', 'img', 'input', 'footer'], 'Nothing is left to scan: between them, the parts left out take all of the page'],
      ]) {
        const r = await scan(ignore);
        assert.deepEqual([r.ok, r.error], [false, error], JSON.stringify(ignore));
      }
      const part = await scan(['#m *'], { locator_value_1: '#m' });
      assert.deepEqual([part.ok, part.error], [false, 'Nothing is left to scan: “#m *” leaves out the part it scans']);
      const between = await scan(['h1', 'img', 'input'], { locator_value_1: '#m' });
      assert.deepEqual([between.ok, between.error], [false, 'Nothing is left to scan: between them, the parts left out take all of the part it scans']);
      assert.equal(scans, 0, 'nothing was scanned, and nothing passed');
      // Something left, however little: the scan runs as before.
      for (const ignore of [['main'], ['img', 'input', 'footer'], ['h1', 'img', '#top']]) assert.equal((await scan(ignore)).ok, true, JSON.stringify(ignore));
      assert.equal((await scan(['img'], { locator_value_1: '#m' })).ok, true);
      assert.equal(scans, 4);
      // Text that stands in the page itself is something left; a page with nothing in it but the recorder's own parts is scanned as before.
      document.body.innerHTML = 'Welcome <main><h1>Shop</h1></main>';
      assert.equal((await scan(['body > *'])).ok, true);
      document.body.innerHTML = '<div id="qa-capture-overlay">Recorder</div>';
      assert.equal((await scan(['#chat'])).ok, true);
    } finally { delete window.axe; }
  });
});

test('a date or time field that kept nothing of the step\'s text fails the step, with the runner\'s own sentence', async () => {
  const { dateFieldProblem, fillElement } = await import('./stepExecutor.js');
  const { dateFieldWords } = await import('./dateFieldWords.js');
  const field = (type) => { const el = document.createElement('input'); el.type = type; document.body.appendChild(el); return el; };
  // jsdom, like Chrome, keeps nothing of a text a date field cannot read.
  const date = field('date'); fillElement(date, '12/05/2026');
  assert.equal(date.value, '');
  assert.equal(dateFieldProblem(date, '12/05/2026'), dateFieldWords('date', '12/05/2026', ''));
  assert.match(dateFieldProblem(date, '12/05/2026'), /takes a date written 2026-12-05/);
  // Written the field's way, and there is no such date: the other sentence.
  fillElement(date, '2026-02-31');
  assert.match(dateFieldProblem(date, '2026-02-31'), /there is no such date/);
  // Kept: no problem. An empty text empties the field on purpose. Any other field is not judged.
  fillElement(date, '2026-12-05');
  assert.equal(dateFieldProblem(date, '2026-12-05'), null);
  fillElement(date, '');
  assert.equal(dateFieldProblem(date, ''), null);
  const time = field('time'); fillElement(time, '9.30 pm');
  assert.match(dateFieldProblem(time, '9.30 pm'), /takes a time written 09:30/);
  const text = field('text'); fillElement(text, '12/05/2026');
  assert.equal(dateFieldProblem(text, '12/05/2026'), null);
});

test('a fill step into a date field written another way fails here as it does on a computer; written the field\'s way it passes', async () => {
  document.body.innerHTML = '<input id="born" type="date">';
  const bad = await executeStep(act({ action_type: 'fill', locator_value_1: '#born', value: '12/05/2026' }));
  assert.equal(bad.ok, false);
  assert.match(String(bad.error), /This date field takes a date written 2026-12-05/);
  const good = await executeStep(act({ action_type: 'fill', locator_value_1: '#born', value: '2026-12-05' }));
  assert.equal(good.ok, true);
  assert.equal(document.querySelector('#born').value, '2026-12-05');
});

// Review of 2026-12-28: a variable that is empty in the run (E4), and a next page that did not come (E6).
test('"it says …" with a variable that is empty in this run fails; left empty by the person it is only "is it shown"', async () => {
  document.body.innerHTML = '<p id="msg">Order confirmed</p>';
  const say = (extra) => executeStep({ action_type: 'assert-element-visible', locator_value_1: '#msg', input_type: 'validate', value: '', ...extra });
  assert.equal((await say({ emptied: { value: 'WORD' } })).error, 'It is shown, but its text could not be checked: the variable WORD is empty in this run, so there is nothing to compare with: give it a value');
  assert.equal((await say({})).ok, true);
});
describe('also the next pages: the page after a press', () => {
  const step = (rule) => ({ action_type: 'assert-list', locator_value_1: '#l', value: JSON.stringify({ target: 'the prices', items: { selector: ':scope > li' }, rules: [rule], pages: { next: ['#next'] }, timeoutMs: 200 }) });
  const lt25 = { kind: 'every', op: 'lt', value: '25' };
  const store = {};
  // The page's own account of its loading (performance): jsdom has none, so it is told here.
  const on = async (entries, fn) => {
    const chromeWas = global.chrome, was = performance.getEntriesByType;
    global.chrome = { ...chromeWas, storage: { local: { get: async (k) => ({ [k]: store[k] }), set: async (v) => { Object.assign(store, v); }, remove: async (k) => { delete store[k]; } } } };
    performance.getEntriesByType = (type) => entries[type] || [];
    try { return await fn(); } finally { global.chrome = chromeWas; performance.getEntriesByType = was; }
  };
  const kept = (token) => { store.swBrowserRunList = { token, items: [{ text: '10', where: [] }, { text: '20', where: [] }], pages: 1, last: [{ text: '10', where: [] }, { text: '20', where: [] }], pressedAt: 0 }; };
  test('loaded anew and answered 500: the check fails, with the runner\'s sentence', async () => {
    kept('a:1');
    document.body.innerHTML = '<h1>Internal Server Error</h1>';
    const r = await on({ navigation: [{ responseStatus: 500 }] }, () => executeStep(step(lt25), { stepToken: 'a:1' }));
    assert.equal(r.error, 'The prices: page 2 did not load (the site answered 500), so the list could not be checked to its end. Run the test again; if it happens again, open that page yourself');
    assert.equal(store.swBrowserRunList, undefined);
  });
  test('loaded, but without the list: judged on what was read, and said', async () => {
    kept('a:2');
    document.body.innerHTML = '<h1>Nothing more</h1>';
    const r = await on({ navigation: [{ responseStatus: 200 }] }, () => executeStep(step(lt25), { stepToken: 'a:2' }));
    assert.deepEqual([r.ok, r.warned, r.warning], [true, true, 'Only the first page was checked. Page 2: the list was empty or gone after the button was pressed']);
  });
  test('drawn in place, and its request answered 500 or 404', async () => {
    const press = (status, token) => {
      document.body.innerHTML = '<ul id="l"><li>10</li><li>20</li></ul><button id="next">Next</button>';
      return on({ resource: [{ initiatorType: 'fetch', name: `${document.location.origin}/items`, responseStatus: status, startTime: performance.now() + 60000 }] }, () => executeStep(step(lt25), { stepToken: token }));
    };
    assert.match((await press(500, 'a:3')).error, /page 2 did not load \(the site answered 500\)/);
    const told = await press(404, 'a:4');
    assert.deepEqual([told.ok, told.warning], [true, 'Only the first page was checked. Page 2: a request of the page was answered 404']);
  });
});
