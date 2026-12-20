// Padding checks (an element inside its container) from the picker to the in-browser
// replay, and a design check's choice of what to compare. jsdom has no layout, so boxes
// come from data attributes.
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<html><body></body></html>', { url: 'https://shop.test/cart' });
global.window = dom.window;
global.document = dom.window.document;
global.XPathResult = dom.window.XPathResult;
global.Element = dom.window.Element;
global.Node = dom.window.Node;
global.NodeFilter = dom.window.NodeFilter;
global.HTMLInputElement = dom.window.HTMLInputElement;
global.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
global.MouseEvent = dom.window.MouseEvent;
global.PointerEvent = dom.window.MouseEvent;
global.InputEvent = dom.window.InputEvent;
global.Event = dom.window.Event;
global.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
global.CSS = { escape: (s) => String(s).replace(/([^a-zA-Z0-9_-])/g, '\\$1') };
global.chrome = { runtime: { sendMessage: async () => ({ ok: false }), getManifest: () => ({ version: 'test' }) }, storage: { local: { get: (k, cb) => cb({}), set: (v, cb) => cb && cb() } } };
// data-box="left,top,width,height"
dom.window.Element.prototype.getBoundingClientRect = function () {
  const [left, top, width, height] = (this.getAttribute('data-box') || '0,0,100,20').split(',').map(Number);
  return { width, height, left, top, right: left + width, bottom: top + height };
};
dom.window.Element.prototype.scrollIntoView = function () {};
dom.window.HTMLElement.prototype.scrollIntoView = function () {};
document.elementFromPoint = () => null;

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { executeStep, paddingDistances, paddingExpectations as replayExpectations, isPaddingCheck } from './stepExecutor.js';
import SpacingMeasurer, { paddingMeasurement, PADDING_SIDES } from '../inspector/SpacingMeasurer.js';
import { buildPaddingCheckAction, buildSpacingCheckAction, paddingExpectations, checkLabel } from '../recorder/ActionBuilder.js';
import FigmaService from '../services/FigmaService.js';
import StorageService from '../services/StorageService.js';

const CARD = '<div id="card" data-box="100,200,300,60"><span>Total</span> <button id="buy" data-box="116,212,100,20">Buy</button></div><p id="other" data-box="0,400,100,20">Other</p>';
const act = (visual_check_data, action_type = 'spacing-check') => ({ id: 'a', sequence: 3, action_type, visual_check_data });
const click = (el) => el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));

describe('picking a padding check', () => {
  test('paddingMeasurement: only for an element inside the other, whichever was clicked first', () => {
    document.body.innerHTML = CARD;
    const buy = document.getElementById('buy'), card = document.getElementById('card'), other = document.getElementById('other');
    const m = paddingMeasurement(buy, card);
    assert.equal(m.innerNode, buy); assert.equal(m.containerNode, card);
    assert.deepEqual(m.distances, { top: 12, right: 184, bottom: 28, left: 16 });
    assert.deepEqual(paddingMeasurement(card, buy).distances, m.distances, 'container first, inner second: the same measurement');
    assert.equal(paddingMeasurement(buy, other), null);
    assert.equal(paddingMeasurement(buy, buy), null);
    assert.deepEqual(PADDING_SIDES, ['top', 'right', 'bottom', 'left']);
  });

  test('the measurer hands a nested pair over as a padding measurement and lets the person tick the sides', () => {
    document.body.innerHTML = CARD;
    const measurer = new SpacingMeasurer();
    const seen = [];
    measurer.activate((m) => seen.push(m));
    click(document.getElementById('buy')); click(document.getElementById('card'));
    assert.equal(seen.length, 1);
    const measurement = seen[0];
    assert.deepEqual(measurement.padding.distances, { top: 12, right: 184, bottom: 28, left: 16 });
    assert.equal(measurement.padding.inner.node.id, 'buy'); assert.equal(measurement.padding.container.node.id, 'card');

    let picked = 'unset';
    measurer.pickSides(measurement, (sides) => { picked = sides; });
    const box = document.getElementById('qa-padding-side-picker');
    assert.ok(box, 'the side picker is on the page'); assert.equal(box.getAttribute('data-qa-extension'), 'true');
    assert.deepEqual([...box.querySelectorAll('input[data-side]')].map(i => [i.getAttribute('data-side'), i.checked]), [['top', true], ['right', true], ['bottom', true], ['left', true]]);
    assert.match(box.textContent, /Top\s*12 px/); assert.match(box.textContent, /Right\s*184 px/);
    // a click on the page while the picker is open is not a new pick
    click(document.getElementById('other'));
    assert.equal(seen.length, 1); assert.equal(measurer.firstElement, null);
    // untick right and bottom, then save
    for (const side of ['right', 'bottom']) { const tick = box.querySelector(`input[data-side="${side}"]`); tick.checked = false; tick.dispatchEvent(new dom.window.Event('change', { bubbles: true })); }
    box.querySelector('button[data-action="save"]').click();
    assert.deepEqual(picked, ['top', 'left']);
    assert.equal(document.getElementById('qa-padding-side-picker'), null, 'the picker closes');

    // nothing ticked: Save is off; Cancel answers null
    measurer.pickSides(measurement, (sides) => { picked = sides; });
    const again = document.getElementById('qa-padding-side-picker');
    for (const tick of again.querySelectorAll('input[data-side]')) { tick.checked = false; tick.dispatchEvent(new dom.window.Event('change', { bubbles: true })); }
    assert.equal(again.querySelector('button[data-action="save"]').disabled, true);
    again.querySelector('button[data-action="cancel"]').click();
    assert.equal(picked, null);
    measurer.deactivate();
    assert.equal(document.querySelectorAll('[data-qa-extension]').length, 0, 'guides, frame and picker are gone');
  });

  test('two elements side by side are still a gap measurement', () => {
    document.body.innerHTML = '<div id="a" data-box="0,0,100,20">A</div><div id="b" data-box="0,36,100,20">B</div>';
    const measurer = new SpacingMeasurer(); const seen = [];
    measurer.activate((m) => seen.push(m));
    click(document.getElementById('a')); click(document.getElementById('b'));
    measurer.deactivate();
    assert.equal(seen[0].padding, undefined);
    assert.equal(buildSpacingCheckAction(seen[0], { selectorsFor: () => [] }).visualCheckData.expectedV, 16);
  });

  test('buildPaddingCheckAction: inner element and container get the chain and text of a gap check\'s ends; only the ticked sides are expected', () => {
    document.body.innerHTML = CARD;
    const measurer = new SpacingMeasurer();
    const measurement = measurer._measure(document.getElementById('card'), document.getElementById('buy'));
    const a = buildPaddingCheckAction(measurement, ['left', 'top'], { checkKey: 'k1', selectorsFor: (node) => [`#${node.id}`, `//*[@id='${node.id}']`] });
    assert.equal(a.actionType, 'spacing-check'); assert.equal(a.inputType, 'spacing-comparison');
    const d = a.visualCheckData;
    assert.equal(d.mode, 'padding');
    assert.deepEqual(d.expectedPadding, { top: 12, left: 16 });
    assert.equal(d.expectedH, null); assert.equal(d.expectedV, null); assert.equal(d.tolerance, 4);
    assert.deepEqual(d.element1Selectors, ['#buy', "//*[@id='buy']"]); assert.equal(d.element1Selector, '#buy'); assert.equal(d.element1Text, 'Buy');
    assert.deepEqual(d.element2Selectors, ['#card', "//*[@id='card']"]); assert.equal(d.element2Selector, '#card'); assert.equal(d.element2Text, 'Total Buy');
    assert.equal(d.checkKey, 'k1');
    assert.match(d.label, / inside /); assert.equal(checkLabel('spacing-check', d), d.label);
    assert.equal(checkLabel('spacing-check', { mode: 'padding', element1Tag: 'button', element2Tag: 'div' }), 'button inside div');
    assert.equal(buildPaddingCheckAction(measurement, []), null, 'no side, no check');
    assert.equal(buildPaddingCheckAction({ spacing: {} }, ['top']), null, 'not a padding measurement');
    assert.deepEqual(paddingExpectations({ top: 11.6, right: 3.2, bottom: NaN, left: -4.4 }, ['top', 'bottom', 'left']), { top: 12, left: -4 });
  });
});

describe('replaying a padding check in the browser', () => {
  const data = (over = {}) => ({ mode: 'padding', element1Selector: '#buy', element2Selector: '#card', element1Text: 'Buy', element2Text: 'Total Buy', expectedH: null, expectedV: null, tolerance: 4, ...over });

  test('the same four functions as the runner', () => {
    assert.deepEqual(paddingDistances({ left: 116, top: 212, right: 216, bottom: 232 }, { left: 100, top: 200, right: 400, bottom: 260 }), { top: 12, right: 184, bottom: 28, left: 16 });
    assert.deepEqual(replayExpectations({ expectedPadding: { left: 16, top: '12', bottom: null, right: 'x' } }), [['top', 12], ['left', 16]]);
    assert.equal(isPaddingCheck({ mode: 'padding' }), true); assert.equal(isPaddingCheck({ expectedPadding: { top: 1 } }), false);
  });

  test('passes on the picked sides, in the result shape the runner reports', async () => {
    document.body.innerHTML = CARD;
    const r = await executeStep(act(data({ expectedPadding: { top: 12, left: 16 } })));
    assert.equal(r.ok, true);
    const vc = r.visualComparison;
    assert.equal(vc.mode, 'padding'); assert.equal(vc.passed, true);
    assert.deepEqual(vc.actualPadding, { top: 12, right: 184, bottom: 28, left: 16 });
    assert.deepEqual(vc.details, [{ direction: 'top', expected: 12, actual: 12, tolerance: 4, passed: true }, { direction: 'left', expected: 16, actual: 16, tolerance: 4, passed: true }]);
    assert.deepEqual(vc.matched, { element1: { selectorUsed: '#buy', text: 'Buy' }, element2: { selectorUsed: '#card', text: 'Total Buy' } });
  });

  test('a side outside the tolerance fails; a container that is now a different element is refused; no side is a failure', async () => {
    document.body.innerHTML = CARD;
    const off = await executeStep(act(data({ expectedPadding: { top: 12, right: 24 } })));
    assert.equal(off.ok, false);
    assert.deepEqual(off.visualComparison.details.filter(d => !d.passed), [{ direction: 'right', expected: 24, actual: 184, tolerance: 4, passed: false }]);
    const lookalike = await executeStep(act(data({ element2Text: 'Shipping Buy', expectedPadding: { top: 12 } })));
    assert.equal(lookalike.ok, false); assert.match(lookalike.error, /^The second part of the spacing check is not what was measured when the check was made: it read “Shipping Buy” then and reads “/); assert.equal(lookalike.visualComparison.mode, 'padding');
    const none = await executeStep(act(data({ expectedPadding: {} })));
    assert.equal(none.ok, false); assert.match(none.error, /names no side/);
  });
});

describe('a design check\'s choice of what to compare', () => {
  const figmaText = { type: 'TEXT', absoluteBoundingBox: { width: 100, height: 20 }, style: { fontFamily: 'Inter', fontSize: 16, fontWeight: 400, lineHeightPx: 24, textAlignHorizontal: 'LEFT' }, fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } }] };
  const BLUE = '<p id="t" style="color: rgb(0, 0, 255); font-family: Inter; font-size: 16px; font-weight: 400; font-style: normal; text-transform: none; line-height: 24px; text-align: left">Hi</p>';
  const visual = (vcd) => act({ figmaNodeId: '1:2', elementSelector: '#t', ...vcd }, 'visual-check');

  test('in-browser replay: a wrong colour is reported when colour is compared, and not when it is left out', async () => {
    FigmaService.getNodeData = async () => figmaText;
    StorageService.getBackendUrl = async () => 'http://backend'; StorageService.getBackendApiKey = async () => 'k';
    document.body.innerHTML = BLUE;
    // No choice anywhere: the standard set (colour, typography, border). A difference is a
    // warning on a step that passed: the page works, it does not look as designed.
    const standard = await executeStep(visual({}), { projectId: 'p1' });
    assert.equal(standard.ok, true); assert.equal(standard.warned, true);
    assert.equal(standard.visualComparison.verdict, 'different'); assert.equal(standard.visualComparison.choice, 'default');
    assert.match(standard.warning, /^1 difference from the design: text colour is #0000FF on the page and #FF0000 in Figma/);
    // A check from before single things were ticked: its groups are its own choice.
    const typography = await executeStep(visual({ compareGroups: ['typography'] }), { projectId: 'p1' });
    assert.equal(typography.ok, true); assert.equal(typography.warned, undefined);
    assert.equal(typography.visualComparison.verdict, 'same'); assert.equal(typography.visualComparison.choice, 'design');
    assert.ok(!typography.visualComparison.things.includes('color'));
    // The test's choice, written into the step by the platform when the run starts.
    const ticked = await executeStep(visual({ compareThings: ['fontSize', 'color'], compareChoice: 'test' }), { projectId: 'p1' });
    assert.equal(ticked.visualComparison.choice, 'test');
    assert.deepEqual(ticked.visualComparison.parts[0].rows.map(r => [r.thing, r.match]).sort(), [['color', false], ['fontSize', true]]);
    assert.deepEqual(ticked.visualComparison.mismatches.map(m => m.property), ['color']);
  });
});
