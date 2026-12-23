// Assert-mode behaviour of EventRecorder: which action a page click produces for
// each assert kind, and that the click itself is swallowed so the page doesn't react.
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<html><body></body></html>', { url: 'https://example.com/app' });
global.window = dom.window;
global.document = dom.window.document;
global.XPathResult = dom.window.XPathResult;
global.CSS = { escape: (s) => String(s).replace(/([^a-zA-Z0-9_-])/g, '\\$1') };

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import EventRecorder, { ASSERT_KINDS, DEFAULT_ASSERT_KIND } from './EventRecorder.js';

let recorder;
let recorded;

function makeButton(id, text) {
  const el = document.createElement('button');
  el.id = id;
  el.textContent = text;
  document.body.appendChild(el);
  return el;
}

function click(el) {
  const ev = new dom.window.MouseEvent('click', { bubbles: true, cancelable: true });
  el.dispatchEvent(ev);
  return ev;
}

beforeEach(() => {
  document.body.innerHTML = '';
  recorded = [];
  recorder = new EventRecorder((action, element) => recorded.push({ action, element }));
  recorder.start();
  recorded.length = 0; // drop the initial navigate
});

afterEach(() => {
  recorder.stop();
});

describe('assert mode kinds', () => {
  test('default kind is element-visible', () => {
    assert.equal(recorder.assertKind, DEFAULT_ASSERT_KIND);
    assert.equal(ASSERT_KINDS[DEFAULT_ASSERT_KIND], 'assert-element-visible');
  });

  test('element-visible: click records assert-element-visible targeting the element', () => {
    const btn = makeButton('submit', 'Submit');
    recorder.setAssertMode(true, 'element-visible');
    click(btn);
    assert.equal(recorded.length, 1);
    assert.equal(recorded[0].action.actionType, 'assert-element-visible');
    assert.ok(recorded[0].action.locatorValues.includes('#submit'));
    assert.equal(recorded[0].element, btn);
  });

  test('element-not-visible: click records assert-element-not-visible', () => {
    const btn = makeButton('spinner', '');
    recorder.setAssertMode(true, 'element-not-visible');
    click(btn);
    assert.equal(recorded[0].action.actionType, 'assert-element-not-visible');
    assert.ok(recorded[0].action.locatorValues.includes('#spinner'));
  });

  test('text-visible: click records assert-text-visible with the element text as value', () => {
    const btn = makeButton('ok', 'Order confirmed');
    recorder.setAssertMode(true, 'text-visible');
    click(btn);
    assert.equal(recorded[0].action.actionType, 'assert-text-visible');
    assert.equal(recorded[0].action.value, 'Order confirmed');
  });

  test('text-not-visible: click records assert-text-not-visible', () => {
    const btn = makeButton('err', 'Something went wrong');
    recorder.setAssertMode(true, 'text-not-visible');
    click(btn);
    assert.equal(recorded[0].action.actionType, 'assert-text-not-visible');
    assert.equal(recorded[0].action.value, 'Something went wrong');
  });

  test('text kinds: an element with no text records nothing and reports why', () => {
    const div = document.createElement('div');
    div.id = 'empty';
    document.body.appendChild(div);
    const skipped = [];
    recorder.onAssertSkipped = (reason, el) => skipped.push({ reason, el });
    recorder.setAssertMode(true, 'text-visible');
    click(div);
    assert.equal(recorded.length, 0);
    assert.equal(skipped.length, 1);
    assert.equal(skipped[0].el, div);
  });

  test('setAssertKind can change the kind while assert mode stays on', () => {
    const btn = makeButton('b', 'B');
    recorder.setAssertMode(true);
    recorder.setAssertKind('element-not-visible');
    click(btn);
    assert.equal(recorded[0].action.actionType, 'assert-element-not-visible');
  });

  test('unknown kind falls back to the default', () => {
    recorder.setAssertKind('nonsense');
    assert.equal(recorder.assertKind, DEFAULT_ASSERT_KIND);
  });

  test('the click is swallowed so the page does not react', () => {
    const btn = makeButton('submit', 'Submit');
    recorder.setAssertMode(true);
    const ev = click(btn);
    assert.equal(ev.defaultPrevented, true);
  });

  test('assert mode off: a click records a plain click action again', () => {
    const btn = makeButton('go', 'Go');
    recorder.setAssertMode(true);
    recorder.setAssertMode(false);
    click(btn);
    assert.equal(recorded[0].action.actionType, 'click');
  });
});

describe('suppressed (another tool owns clicks)', () => {

  test('clicks are not recorded while suppressed, and record again after', () => {
    const btn = makeButton('b1', 'Buy');
    recorder.setSuppressed(true);
    click(btn);
    assert.equal(recorded.length, 0);
    recorder.setSuppressed(false);
    click(btn);
    assert.equal(recorded.length, 1);
    assert.equal(recorded[0].action.actionType, 'click');
  });

  test('suppression does not change the pause state', () => {
    recorder.pause();
    recorder.setSuppressed(true);
    recorder.setSuppressed(false);
    assert.equal(recorder.isActive, false);
  });
});

describe('fill capture time', () => {
  test('a fill recorded on change is stamped with the first keystroke, not the blur', async () => {
    const input = document.createElement('input'); input.type = 'text'; document.body.appendChild(input);
    const t0 = Date.now();
    input.value = 'sh';
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 40));
    input.value = 'shoes';
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 40));
    input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    const fill = recorded.find(r => r.action.actionType === 'fill');
    assert.ok(fill, 'fill recorded');
    assert.ok(fill.action.capturedAt >= t0 && fill.action.capturedAt <= t0 + 25, `stamped at typing start (${fill.action.capturedAt - t0} ms after t0)`);
    const other = document.createElement('input'); other.type = 'text'; other.id = 'other'; document.body.appendChild(other);
    other.value = 'x'; other.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    const second = recorded.filter(r => r.action.actionType === 'fill').at(-1);
    assert.ok(second.action.capturedAt > fill.action.capturedAt, 'a fill without typing uses the change time');
  });
});

describe('repeated clicks', () => {
  test('two deliberate clicks on the same button are two steps; a re-dispatch within a few ms is one', async () => {
    const btn = makeButton('add', 'Add to cart');
    click(btn); click(btn);                       // same tick: page re-dispatch
    assert.equal(recorded.filter(r => r.action.actionType === 'click').length, 1);
    await new Promise(r => setTimeout(r, 120));
    click(btn);                                   // the user clicked again
    assert.equal(recorded.filter(r => r.action.actionType === 'click').length, 2);
  });
});

describe('scroll recording', () => {
  test('a burst of document scrolling becomes one scroll step with the final position', async () => {
    Object.defineProperty(window, 'scrollX', { value: 0, configurable: true });
    Object.defineProperty(window, 'scrollY', { value: 300, configurable: true });
    window.dispatchEvent(new dom.window.Event('wheel')); // the user turned the wheel
    document.dispatchEvent(new dom.window.Event('scroll', { bubbles: true }));
    Object.defineProperty(window, 'scrollY', { value: 900, configurable: true });
    document.dispatchEvent(new dom.window.Event('scroll', { bubbles: true }));
    await new Promise(r => setTimeout(r, 450));
    const scrolls = recorded.filter(r => r.action.actionType === 'scroll');
    assert.equal(scrolls.length, 1);
    assert.deepEqual(JSON.parse(scrolls[0].action.value), { x: 0, y: 900 });
    assert.deepEqual(scrolls[0].action.locatorValues, []);
    assert.ok(Date.now() - scrolls[0].action.capturedAt >= 400, 'stamped when the scrolling started, not when it settled');
    document.dispatchEvent(new dom.window.Event('scroll', { bubbles: true }));
    await new Promise(r => setTimeout(r, 450));
    assert.equal(recorded.filter(r => r.action.actionType === 'scroll').length, 1, 'same position again is not a new step');
  });

  test('a scroll the page did by itself (carousel, scrollIntoView) is not a step', async () => {
    Object.defineProperty(window, 'scrollX', { value: 0, configurable: true });
    Object.defineProperty(window, 'scrollY', { value: 1200, configurable: true });
    document.dispatchEvent(new dom.window.Event('scroll', { bubbles: true }));
    await new Promise(r => setTimeout(r, 450));
    assert.equal(recorded.filter(r => r.action.actionType === 'scroll').length, 0);
  });
});

// ---- Accuracy fixes: control kinds, pending fills, key presses, pointer kinds ----------
import { keyToPress, isElementVisible } from './EventRecorder.js';

const W = dom.window;
const types = () => recorded.map(r => r.action.actionType);
const tick = (ms = 5) => new Promise(r => setTimeout(r, ms));
function add(html) { const t = document.createElement('div'); t.innerHTML = html; const el = t.firstElementChild; document.body.appendChild(el); return el; }
function typeInto(el, value) { el.value = value; el.dispatchEvent(new W.Event('input', { bubbles: true })); }
function key(el, k, init = {}) { const ev = new W.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }); el.dispatchEvent(ev); return ev; }
function fire(el, type, init = {}) { const ev = new W.MouseEvent(type, { bubbles: true, cancelable: true, ...init }); el.dispatchEvent(ev); return ev; }

describe('checkbox, radio and file changes', () => {
  test('a visible checkbox records check with the state after the action, never a fill', () => {
    const box = add('<input type="checkbox" id="terms">');
    box.checked = true;
    box.dispatchEvent(new W.Event('change', { bubbles: true }));
    assert.deepEqual(types(), ['check']);
    assert.equal(recorded[0].action.value, 'true');
    assert.ok(recorded[0].action.locatorValues.includes('#terms'));
    recorded.length = 0;
    return tick(100).then(() => {
      box.checked = false;
      box.dispatchEvent(new W.Event('change', { bubbles: true }));
      assert.equal(recorded[0].action.actionType, 'check');
      assert.equal(recorded[0].action.value, 'false');
    });
  });

  test('a radio records check true', () => {
    const radio = add('<input type="radio" name="plan" id="pro">');
    radio.checked = true;
    radio.dispatchEvent(new W.Event('change', { bubbles: true }));
    assert.deepEqual(types(), ['check']);
    assert.equal(recorded[0].action.value, 'true');
  });

  test('a hidden checkbox (custom-styled control) records nothing for the change', () => {
    const wrap = add('<label id="fancy"><input type="checkbox" id="native" style="display:none"><span>Subscribe</span></label>');
    const box = wrap.querySelector('input');
    assert.equal(isElementVisible(box), false);
    box.checked = true;
    box.dispatchEvent(new W.Event('change', { bubbles: true }));
    assert.deepEqual(types(), []);
    const faded = add('<input type="checkbox" id="faded" style="opacity:0">');
    faded.dispatchEvent(new W.Event('change', { bubbles: true }));
    assert.deepEqual(types(), []);
  });

  test('a click the page dispatches on a hidden checkbox is not a step', () => {
    const box = add('<input type="checkbox" id="hiddenbox" style="display:none">');
    click(box);
    assert.deepEqual(types(), []);
  });

  test('a click on the label of a visible checkbox is one step: the tick', async () => {
    const label = add('<label id="lbl">Remember me <input type="checkbox" id="remember"></label>');
    click(label);
    await tick();
    assert.deepEqual(types(), ['check']);
    assert.equal(recorded[0].action.value, 'true');
    assert.ok(recorded[0].action.locatorValues.includes('#remember'));
  });

  test('a click on a visible checkbox is one step, not Click then Tick', async () => {
    const box = add('<input type="checkbox" id="news">');
    click(box);
    await tick();
    assert.deepEqual(types(), ['check']);
    assert.equal(recorded[0].action.value, 'true');
  });

  test('a click that changes nothing (the page refused it) is still recorded, as the click', async () => {
    const box = add('<input type="checkbox" id="locked">');
    box.addEventListener('click', (e) => e.preventDefault());
    click(box);
    assert.deepEqual(types(), [], 'held until the change has had its chance');
    await tick();
    assert.deepEqual(types(), ['click']);
  });

  test('a held checkbox click is recorded before the next step, in order', () => {
    const box = add('<input type="checkbox" id="locked2">');
    box.addEventListener('click', (e) => e.preventDefault());
    const btn = add('<button id="next">Next</button>');
    click(box);
    click(btn);
    assert.deepEqual(types(), ['click', 'click']);
    assert.ok(recorded[0].action.locatorValues.includes('#locked2'));
  });

  test('a file input records upload with name, type and size; a cancelled picker records nothing', () => {
    const input = add('<input type="file" id="cv" style="display:none">');
    input.dispatchEvent(new W.Event('change', { bubbles: true }));
    assert.deepEqual(types(), []);
    Object.defineProperty(input, 'files', { value: [{ name: 'a.pdf', type: 'application/pdf', size: 1234 }], configurable: true });
    input.dispatchEvent(new W.Event('change', { bubbles: true }));
    assert.deepEqual(types(), ['upload']);
    assert.deepEqual(JSON.parse(recorded[0].action.value), { files: [{ name: 'a.pdf', type: 'application/pdf', size: 1234 }] });
    recorded.length = 0;
    click(input); // opening the picker is not a step
    assert.deepEqual(types(), []);
  });
});

describe('pending fill', () => {
  test('Tab records nothing, on a button or anywhere else', () => {
    const btn = makeButton('next', 'Next');
    btn.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    btn.dispatchEvent(new W.KeyboardEvent('keyup', { key: 'Tab', bubbles: true }));
    assert.deepEqual(types(), []);
  });

  test('typed text becomes one fill when the field is left (blur), also without a change event', () => {
    const input = add('<input type="text" id="city">');
    typeInto(input, 'l'); typeInto(input, 'lo'); typeInto(input, 'lon');
    assert.deepEqual(types(), [], 'nothing while typing');
    input.dispatchEvent(new W.FocusEvent('focusout', { bubbles: true }));
    assert.deepEqual(types(), ['fill']);
    assert.equal(recorded[0].action.value, 'lon');
  });

  test('autocomplete: fill "lon" then the click, though the field is cleared and removed by then', async () => {
    const input = add('<input type="text" id="search" name="q">');
    const option = add('<div role="option" id="opt-london">London</div>');
    typeInto(input, 'lon');
    await tick();
    // The suggestion's mousedown is prevented (focus stays), the page clears and unmounts the field.
    option.addEventListener('mousedown', (e) => { e.preventDefault(); input.value = ''; input.remove(); });
    fire(option, 'mousedown');
    fire(option, 'mouseup');
    click(option);
    assert.deepEqual(types(), ['fill', 'click']);
    assert.equal(recorded[0].action.value, 'lon', 'the value typed, not the cleared field');
    assert.ok(recorded[0].action.locatorValues.length > 0, 'selectors taken while the field was on the page');
    assert.ok(recorded[0].action.locatorValues.includes('#search'));
    assert.ok(recorded[0].action.capturedAt < recorded[1].action.capturedAt, 'fill is stamped before the click');
    assert.ok(recorded[1].action.locatorValues.includes('#opt-london'));
  });

  test('no duplicate fill when change follows a flush with the same value; a new value is a new fill', async () => {
    const input = add('<input type="text" id="name">');
    const btn = makeButton('save', 'Save');
    typeInto(input, 'Ada');
    click(btn);                                                     // flushes the fill
    input.dispatchEvent(new W.Event('change', { bubbles: true }));   // blur confirms the same text
    assert.deepEqual(types(), ['fill', 'click']);
    input.value = 'Grace';
    input.dispatchEvent(new W.Event('change', { bubbles: true }));   // set without typing (autofill)
    assert.deepEqual(types(), ['fill', 'click', 'fill']);
    assert.equal(recorded[2].action.value, 'Grace');
  });

  test('in-field clear button: fill "abc" before the click, and "xyz" gets its own later stamp', async () => {
    const input = add('<input type="text" id="filter">');
    const clear = add('<button id="clear" type="button">×</button>');
    typeInto(input, 'abc');
    await tick(15);
    click(clear);            // focus stays in the field; the page empties it without an input event
    input.value = '';
    await tick(15);
    typeInto(input, 'xyz');
    input.dispatchEvent(new W.Event('change', { bubbles: true }));
    assert.deepEqual(types(), ['fill', 'click', 'fill']);
    assert.deepEqual(recorded.filter(r => r.action.actionType === 'fill').map(r => r.action.value), ['abc', 'xyz']);
    const [first, x, second] = recorded.map(r => r.action.capturedAt);
    assert.ok(first < x && x < second, `capture times keep the order (${first}, ${x}, ${second})`);
  });

  test('typing in a second field flushes the first', () => {
    const a = add('<input type="text" id="first">');
    const b = add('<input type="text" id="last">');
    typeInto(a, 'Ada'); typeInto(b, 'Lovelace');
    assert.deepEqual(types(), ['fill']);
    recorder.flushPending();
    assert.deepEqual(recorded.map(r => r.action.value), ['Ada', 'Lovelace']);
  });

  test('a rich-text editor (contenteditable) gets a fill on its editing host', () => {
    const editor = add('<div contenteditable="true" id="editor"><p>Hello</p></div>');
    const p = editor.querySelector('p');
    p.textContent = 'Hello world';
    p.dispatchEvent(new W.Event('input', { bubbles: true }));
    recorder.flushPending();
    assert.deepEqual(types(), ['fill']);
    assert.equal(recorded[0].action.value, 'Hello world');
    assert.equal(recorded[0].element, editor);
  });

  test('input events from a checkbox or a button never produce a fill', () => {
    const box = add('<input type="checkbox" id="cb">');
    box.dispatchEvent(new W.Event('input', { bubbles: true }));
    const btn = makeButton('b', 'B');
    btn.dispatchEvent(new W.Event('input', { bubbles: true }));
    btn.dispatchEvent(new W.Event('change', { bubbles: true }));
    recorder.flushPending();
    assert.deepEqual(types(), []);
  });

  test('pause and stop record the text typed so far', () => {
    const input = add('<input type="text" id="note">');
    typeInto(input, 'draft');
    recorder.pause();
    assert.deepEqual(types(), ['fill']);
  });
});

describe('key presses', () => {
  test('keyToPress: which keys are steps', () => {
    assert.equal(keyToPress({ key: 'Enter' }), 'Enter');
    assert.equal(keyToPress({ key: 'Escape' }), 'Escape');
    assert.equal(keyToPress({ key: 'ArrowDown' }, { textEntry: true }), 'ArrowDown');
    assert.equal(keyToPress({ key: 'ArrowLeft' }, { textEntry: true }), null, 'caret movement');
    assert.equal(keyToPress({ key: 'ArrowLeft' }), 'ArrowLeft');
    assert.equal(keyToPress({ key: 'Backspace' }, { textEntry: true }), null);
    assert.equal(keyToPress({ key: 'Backspace' }), 'Backspace');
    assert.equal(keyToPress({ key: 'Delete' }), 'Delete');
    assert.equal(keyToPress({ key: 'a' }, { textEntry: true }), null, 'plain typing');
    assert.equal(keyToPress({ key: 'Tab' }), null);
    assert.equal(keyToPress({ key: 'Shift', shiftKey: true }), null);
    assert.equal(keyToPress({ key: 'k', metaKey: true }), 'Meta+k');
    // A shortcut is kept as the shortcut key of whatever computer the test runs on.
    assert.equal(keyToPress({ key: 'k', metaKey: true }, { mac: true }), 'ControlOrMeta+k');
    assert.equal(keyToPress({ key: 'K', ctrlKey: true, shiftKey: true }, { mac: false }), 'ControlOrMeta+Shift+k');
    assert.equal(keyToPress({ key: 'k', ctrlKey: true }, { mac: true }), 'Control+k', 'Ctrl on a Mac is its own key');
    assert.equal(keyToPress({ key: 'k', metaKey: true }, { mac: false }), 'Meta+k');
    assert.equal(keyToPress({ key: 'f', ctrlKey: true, metaKey: true }, { mac: true }), 'Control+Meta+f');
    assert.equal(keyToPress({ key: 'v', ctrlKey: true }, { textEntry: true, mac: false }), null);
    assert.equal(keyToPress({ key: 'A', ctrlKey: true }), 'Control+a');
    assert.equal(keyToPress({ key: 'K', ctrlKey: true, shiftKey: true }), 'Control+Shift+k');
    assert.equal(keyToPress({ key: 'v', ctrlKey: true }, { textEntry: true }), null, 'paste: the fill has the text');
    assert.equal(keyToPress({ key: 'r', metaKey: true }), null, 'browser reload');
    assert.equal(keyToPress({ key: 'Enter', metaKey: true }), 'Meta+Enter');
  });

  test('Enter that submits a form with a submit button: fill, then the button click, no press', async () => {
    const form = add('<form id="login"><input type="text" id="user"><button type="submit" id="go">Sign in</button></form>');
    form.addEventListener('submit', (e) => e.preventDefault());
    const input = form.querySelector('input');
    typeInto(input, 'ada');
    key(input, 'Enter');
    form.dispatchEvent(new W.Event('submit', { bubbles: true, cancelable: true })); // the keydown's default action
    await tick();
    assert.deepEqual(types(), ['fill', 'click']);
    assert.ok(recorded[1].action.locatorValues.includes('#go'));
  });

  test('Enter in a form with no submit button records press Enter', async () => {
    const form = add('<form id="quick"><input type="text" id="term"></form>');
    form.addEventListener('submit', (e) => e.preventDefault());
    const input = form.querySelector('input');
    typeInto(input, 'shoes');
    key(input, 'Enter');
    form.dispatchEvent(new W.Event('submit', { bubbles: true, cancelable: true }));
    await tick();
    assert.deepEqual(types(), ['fill', 'press']);
    assert.equal(recorded[1].action.value, 'Enter');
    assert.ok(recorded[1].action.locatorValues.includes('#term'));
    assert.ok(recorded[0].action.capturedAt <= recorded[1].action.capturedAt);
  });

  test('Enter in a search box without a form records fill then press Enter', async () => {
    const input = add('<input type="search" id="q">');
    typeInto(input, 'lamp');
    key(input, 'Enter');
    await tick();
    assert.deepEqual(types(), ['fill', 'press']);
    assert.equal(recorded[0].action.value, 'lamp');
  });

  test('chat box: Enter sends (page clears the textarea) → fill with the message, then press Enter', async () => {
    const box = add('<textarea id="chat"></textarea>');
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); box.value = ''; } });
    typeInto(box, 'hello there');
    key(box, 'Enter');
    await tick();
    assert.deepEqual(types(), ['fill', 'press']);
    assert.equal(recorded[0].action.value, 'hello there');
  });

  // A chat page (a real recording, 2026-12-23): Enter in the box on show makes the page press its OTHER
  // send button, one that is not on show. That click is the page's; the step is the person's Enter.
  test('Enter makes the page press a hidden button: the Enter is the step, not the hidden button', async () => {
    const chat = add('<div><textarea id="start"></textarea><div hidden><button id="later" aria-label="Send message">Send</button></div></div>');
    const box = chat.querySelector('textarea');
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); chat.querySelector('#later').click(); } });
    typeInto(box, 'family friendly hotels');
    key(box, 'Enter');
    await tick();
    assert.deepEqual(types(), ['fill', 'press']);
    assert.equal(recorded[1].action.value, 'Enter');
    assert.ok(recorded[1].action.locatorValues.includes('#start'));
  });

  test('a form whose send button is not on show: Enter is the step', async () => {
    const form = add('<form><input type="text" id="find"><button type="submit" hidden id="go2">Go</button></form>');
    form.addEventListener('submit', (e) => e.preventDefault());
    const input = form.querySelector('input');
    typeInto(input, 'lamp');
    key(input, 'Enter');
    form.querySelector('#go2').click();
    form.dispatchEvent(new W.Event('submit', { bubbles: true, cancelable: true }));
    await tick();
    assert.deepEqual(types(), ['fill', 'press']);
  });

  test('a click on something on show makes the page press a hidden button: one step, the click made', async () => {
    const wrap = add('<div><button id="shown">Send</button><button id="unseen" hidden>Send</button></div>');
    wrap.querySelector('#shown').addEventListener('click', () => wrap.querySelector('#unseen').click());
    wrap.querySelector('#shown').click();
    await tick();
    assert.deepEqual(types(), ['click']);
    assert.ok(recorded[0].action.locatorValues.includes('#shown'));
  });

  test('Enter that only adds a line in a textarea is typing, not a press', async () => {
    const box = add('<textarea id="notes"></textarea>');
    typeInto(box, 'line one');
    key(box, 'Enter');
    typeInto(box, 'line one\n');   // the default action inserts the line break
    await tick();
    typeInto(box, 'line one\nline two');
    recorder.flushPending();
    assert.deepEqual(types(), ['fill']);
    assert.equal(recorded[0].action.value, 'line one\nline two');
  });

  test('Enter on a focused button: the click it produces is the step', async () => {
    const btn = makeButton('ok', 'OK');
    key(btn, 'Enter');
    click(btn); // the browser's synthesized click
    await tick();
    assert.deepEqual(types(), ['click']);
  });

  test('Escape, arrows and shortcuts record press; the text typed before comes first', () => {
    const input = add('<input type="text" id="combo">');
    add('<ul role="listbox" id="suggestions"><li role="option">London</li></ul>');   // what Escape closes
    typeInto(input, 'lon');
    key(input, 'ArrowDown');
    key(input, 'Escape');
    key(document.body, 'k', { metaKey: true });
    key(input, 'x');
    assert.deepEqual(types(), ['fill', 'press', 'press', 'press']);
    assert.deepEqual(recorded.slice(1).map(r => r.action.value), ['ArrowDown', 'Escape', /Mac/.test(navigator.platform || '') ? 'ControlOrMeta+k' : 'Meta+k']);
    assert.deepEqual(recorded[3].action.locatorValues, [], 'a shortcut on the page has no locators');
    assert.equal(recorded[3].action.locatorType, null);
  });
});

describe('double click, right click and click retargeting', () => {
  test('dblclick and contextmenu record dblclick and rightclick steps', async () => {
    const row = add('<div id="row" role="button">Rename me</div>');
    fire(row, 'dblclick');
    await tick(100);
    fire(row, 'contextmenu');
    assert.deepEqual(types(), ['dblclick', 'rightclick']);
    assert.equal(recorded[0].action.value, null);
    assert.ok(recorded[1].action.locatorValues.includes('#row'));
  });

  test('a click on the caption span or the icon path of a button is recorded on the button', async () => {
    const btn = add('<button id="buy"><svg viewBox="0 0 1 1"><path d="M0 0"/></svg><span>Buy now</span></button>');
    click(btn.querySelector('span'));
    await tick(100);
    click(btn.querySelector('path'));
    assert.equal(recorded.length, 2);
    for (const r of recorded) { assert.equal(r.element, btn); assert.ok(r.action.locatorValues.includes('#buy')); }
  });
});

describe('assert mode swallows press and release too', () => {
  test('mousedown / pointerdown / mouseup / pointerup handlers on the page do not run', () => {
    const btn = makeButton('menu', 'Menu');
    const seen = [];
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) btn.addEventListener(type, () => seen.push(type));
    recorder.setAssertMode(true);
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
      const ev = fire(btn, type);
      assert.equal(ev.defaultPrevented, true, type);
    }
    assert.deepEqual(seen, []);
    recorder.setAssertMode(false);
    fire(btn, 'mousedown');
    assert.deepEqual(seen, ['mousedown'], 'back to normal afterwards');
  });

  test('the extension overlay keeps receiving them', () => {
    const overlay = add('<div id="qa-capture-overlay"><button id="tool">Done</button></div>');
    const seen = [];
    overlay.querySelector('button').addEventListener('mousedown', () => seen.push('mousedown'));
    recorder.setAssertMode(true);
    const ev = fire(overlay.querySelector('button'), 'mousedown');
    assert.equal(ev.defaultPrevented, false);
    assert.deepEqual(seen, ['mousedown']);
  });
});

describe('assert mode and overlay drags', () => {
  test('a drag that starts on the overlay still gets its release when the pointer ends over the page', () => {
    const overlay = add('<div id="qa-capture-overlay"><div id="handle">Recording</div></div>');
    const page = makeButton('under', 'Under the pointer');
    const ups = [];
    document.addEventListener('pointerup', () => ups.push('up'), true); // DraggableDock listens like this
    recorder.setAssertMode(true);
    fire(overlay.querySelector('#handle'), 'pointerdown');
    const up = fire(page, 'pointerup');
    assert.equal(up.defaultPrevented, false);
    assert.deepEqual(ups, ['up']);
    fire(page, 'pointerdown');
    assert.equal(fire(page, 'pointerup').defaultPrevented, true, 'a press on the page is swallowed whole');
  });
});

describe('hover before a click', () => {
  test('a menu item added while the pointer rested on the trigger gets a hover step first', async () => {
    const trigger = add('<div id="products" class="nav-item">Products</div>');
    const other = add('<button id="elsewhere">text</button>');
    fire(trigger, 'mouseover');
    await tick(10);
    const item = add('<a href="#pricing" id="pricing">Pricing</a>'); // the page opens its menu
    await tick(150);
    fire(item, 'mouseover');
    click(item);
    assert.deepEqual(types(), ['hover', 'click']);
    assert.equal(recorded[0].element, trigger);
    assert.ok(recorded[0].action.locatorValues.includes('#products'));
    assert.equal(recorded[0].action.capturedAt, recorded[1].action.capturedAt - 1, 'stamped just before the click');
    recorded.length = 0;
    await tick(100);
    click(other);
    assert.deepEqual(types(), ['click'], 'an ordinary click gets no hover');
  });

  test('a click into a field, typing, Enter, then a menu opened by hovering its heading: the hover is a step', async () => {
    // The harness's shop flow, which lost this hover: the menu appeared within a second
    // of the click into the chat box and was put down to that click.
    const chat = add('<input type="text" id="chat">');
    const wrap = add('<div id="acctWrap"><span id="acct">Account</span></div>');
    const acct = wrap.querySelector('#acct');
    wrap.addEventListener('mouseenter', () => { if (document.getElementById('acctMenu')) return; const m = document.createElement('div'); m.id = 'acctMenu'; m.innerHTML = '<button id="prefs">Preferences</button>'; wrap.appendChild(m); });
    click(chat);
    typeInto(chat, 'hi');
    key(chat, 'Enter');
    await tick(20);
    fire(acct, 'mouseover');
    wrap.dispatchEvent(new W.MouseEvent('mouseenter'));
    await tick(150);
    const prefs = document.getElementById('prefs');
    fire(prefs, 'mouseover');
    click(prefs);
    assert.deepEqual(types(), ['click', 'fill', 'press', 'hover', 'click']);
    assert.equal(recorded[3].element, acct, 'the hover is on the heading');
    assert.equal(recorded[4].element, prefs);
    assert.ok(recorded[3].action.capturedAt < recorded[4].action.capturedAt, 'and comes before the click in the menu');
  });

  test('a menu that a click opens under its own button gets no hover', async () => {
    const dd = add('<div id="dd"><button id="open"><span id="cap">Options</span></button></div>');
    const open = dd.querySelector('#open');
    open.addEventListener('click', () => { const ul = document.createElement('ul'); ul.id = 'opts'; ul.innerHTML = '<li id="one" role="option">One</li>'; dd.appendChild(ul); });
    fire(open, 'mouseover');
    click(open);
    fire(dd.querySelector('#cap'), 'mouseover'); // the pointer shifts within the button
    await tick(150);
    const one = document.getElementById('one');
    fire(one, 'mouseover');
    click(one);
    assert.deepEqual(types(), ['click', 'click']);
  });

  test('no hover is recorded for the extension overlay', async () => {
    const overlay = add('<div id="qa-capture-overlay"><button id="tool">Add check</button></div>');
    fire(overlay.querySelector('button'), 'mouseover');
    await tick(10);
    const item = add('<button id="late">Late</button>');
    await tick(150);
    click(item);
    assert.deepEqual(types(), ['click']);
  });
});

// ---- Review fixes: page shortcuts, text selection is not a drag -------------------------
import { shortcutKeyAllowed, isTextSelectionDrag } from './EventRecorder.js';

describe('single-key page shortcuts', () => {
  test('keyToPress records a shortcut character only when nothing takes typing', () => {
    assert.equal(keyToPress({ key: '/' }), '/');
    assert.equal(keyToPress({ key: 'j' }), 'j');
    assert.equal(keyToPress({ key: '?', shiftKey: true }), '?');
    assert.equal(keyToPress({ key: 'G', shiftKey: true }), 'G');
    for (const k of ['.', ',', '[', ']']) assert.equal(keyToPress({ key: k }), k);
    assert.equal(keyToPress({ key: '/' }, { textEntry: true }), null);
    assert.equal(keyToPress({ key: 'j' }, { takesKeys: true }), null);
    assert.equal(keyToPress({ key: ' ' }), null, 'space is a click or a scroll');
    assert.equal(keyToPress({ key: 'j', altKey: true }), null);
  });

  test('a digit is never a step, wherever the focus is', () => {
    for (const d of '0123456789') assert.equal(keyToPress({ key: d }), null);
    key(document.body, '4');
    key(add('<button id="b0">Go</button>'), '7');
    assert.deepEqual(types(), []);
  });

  test('characters outside the shortcut list are not recorded', () => {
    for (const k of ['-', '=', ';', '\'', '!', '@', '#', '*', 'é']) assert.equal(keyToPress({ key: k }), null, k);
  });

  test('shortcutKeyAllowed: the page itself and elements that clearly take no text', () => {
    assert.equal(shortcutKeyAllowed(document.body, document.body), true);
    assert.equal(shortcutKeyAllowed(document.documentElement, document.body), true);
    const btn = add('<button>Go</button>');
    assert.equal(shortcutKeyAllowed(btn, btn), true);
    const link = add('<a href="/x">Link</a>');
    assert.equal(shortcutKeyAllowed(link, link), true);
    const row = add('<div tabindex="0">Row</div>');
    assert.equal(shortcutKeyAllowed(row, row), true);
  });

  test('shortcutKeyAllowed: never for anything that could be taking text', () => {
    const no = (html) => { const el = add(html); assert.equal(shortcutKeyAllowed(el, el), false, html); return el; };
    no('<input type="text">');
    no('<input type="checkbox">');
    no('<textarea></textarea>');
    no('<select><option>a</option></select>');
    no('<div contenteditable="true">x</div>');
    no('<div role="textbox" tabindex="0"></div>');
    no('<div role="searchbox" tabindex="0"></div>');
    no('<div role="combobox" tabindex="0"></div>');
    no('<span role="spinbutton" tabindex="0"></span>');
    no('<pin-input></pin-input>');
    no('<iframe></iframe>');
    const inside = add('<div role="textbox"><span id="in-role">x</span></div>').querySelector('#in-role');
    assert.equal(shortcutKeyAllowed(inside, inside), false, 'inside a role=textbox');
    const editableChild = add('<div contenteditable="true"><b id="in-edit">x</b></div>').querySelector('#in-edit');
    assert.equal(shortcutKeyAllowed(editableChild, editableChild), false, 'inside an editable region');
    const host = add('<div id="host"></div>');
    host.attachShadow({ mode: 'open' });
    assert.equal(shortcutKeyAllowed(host, host), false, 'a shadow host');
    const closed = add('<div id="closed-host"></div>');
    const root = closed.attachShadow({ mode: 'closed' });
    root.innerHTML = '<span id="deep">x</span>';
    assert.equal(shortcutKeyAllowed(root.querySelector('#deep'), closed), false, 'inside a shadow tree');
  });

  test('shortcutKeyAllowed: the focused element counts too', () => {
    const widget = add('<otp-field></otp-field>');
    assert.equal(shortcutKeyAllowed(document.body, widget), false, 'focus in a custom element');
    assert.equal(shortcutKeyAllowed(document.body, add('<div role="textbox" tabindex="0"></div>')), false);
    assert.equal(shortcutKeyAllowed(document.body, add('<iframe></iframe>')), false, 'focus inside a frame');
    assert.equal(shortcutKeyAllowed(document.body, add('<input type="text">')), false);
  });

  test('"/" with the focus on the page is a press step; in a text field it is typing', () => {
    key(document.body, '/');
    assert.deepEqual(types(), ['press']);
    assert.equal(recorded[0].action.value, '/');
    assert.deepEqual(recorded[0].action.locatorValues, []);
    recorded.length = 0;
    const input = add('<input type="text" id="q">');
    key(input, '/');
    key(input, 'j');
    assert.deepEqual(types(), []);
  });

  test('a custom element does not record a typed character', () => {
    const widget = add('<secure-code id="code"></secure-code>');
    key(widget, 'a');
    key(widget, '/');
    assert.deepEqual(types(), []);
  });

  test('a role=textbox div does not record a typed character', () => {
    const box = add('<div role="textbox" tabindex="0" id="fake-field"></div>');
    key(box, 'j');
    key(box, '?', { shiftKey: true });
    assert.deepEqual(types(), []);
  });

  test('a shortcut pressed with the focus on a button is recorded on that button', () => {
    const btn = add('<button id="row">Row</button>');
    key(btn, 'j');
    assert.deepEqual(types(), ['press']);
    assert.equal(recorded[0].action.value, 'j');
  });
});

describe('selecting text is not a drag', () => {
  test('isTextSelectionDrag', () => {
    assert.equal(isTextSelectionDrag({ before: '', after: 'Hello wor' }), true);
    assert.equal(isTextSelectionDrag({ before: 'kept', after: 'kept' }), false, 'a selection made earlier says nothing about this drag');
    assert.equal(isTextSelectionDrag({ before: '', after: '' }), false);
    assert.equal(isTextSelectionDrag({ before: '', after: '', fieldRange: true }), true);
  });

  test('a press-and-move that selects text records nothing; one that selects nothing is a drag', () => {
    const p = add('<p id="copy">Some text to read</p>');
    const realGetSelection = window.getSelection;
    let selected = '';
    window.getSelection = () => ({ isCollapsed: !selected, toString: () => selected });
    try {
      fire(p, 'mousedown', { clientX: 10, clientY: 10 });
      selected = 'Some text';
      fire(p, 'mouseup', { clientX: 90, clientY: 10 });
      assert.deepEqual(types(), []);
      selected = '';
      const handle = add('<div id="slider">handle</div>');
      fire(handle, 'mousedown', { clientX: 10, clientY: 10 });
      fire(handle, 'mouseup', { clientX: 90, clientY: 10 });
      assert.deepEqual(types(), ['drag-offset']);
    } finally { window.getSelection = realGetSelection; }
  });
});

describe('a visible check on a secret field', () => {
  test('stores no value, also after "show password" turned the field into text', () => {
    const pw = add('<input type="password" id="pw2">');
    typeInto(pw, 'hunter2');
    recorder.flushPending();
    recorded.length = 0;
    pw.setAttribute('type', 'text');
    recorder.setAssertMode(true, 'element-visible');
    click(pw);
    assert.deepEqual(types(), ['assert-element-visible']);
    assert.equal(recorded[0].action.value, null);
  });
});

test('the click spot is recorded as fractions of the element', async () => {
  const { clickPointIn } = await import('./EventRecorder.js');
  const el = { getBoundingClientRect: () => ({ left: 100, top: 50, width: 600, height: 60 }) };
  assert.deepEqual(clickPointIn(el, { clientX: 670, clientY: 80 }), { x: 0.95, y: 0.5, w: 600, h: 60 });
  assert.equal(clickPointIn(el, { clientX: 50, clientY: 80 }), null, 'outside the box');
  assert.equal(clickPointIn(null, { clientX: 1, clientY: 1 }), null);
});

// ---- How the text of a fill was entered -------------------------------------------------
// A real shop's sign-in form (2026-11-24) turns its button on at "keyup". Replayed fills set
// the text without a key, the button stayed disabled and the click on it failed. The fill
// now says whether the keyboard brought the text, and the replay presses the keys again.
describe('a fill says whether its text was typed', () => {
  // What the browser does for one typed character: the key goes down, the text arrives.
  const typeKey = (el, ch) => { key(el, ch); el.value += ch; el.dispatchEvent(new W.Event('input', { bubbles: true })); el.dispatchEvent(new W.KeyboardEvent('keyup', { key: ch, bubbles: true })); };
  const leave = (el) => el.dispatchEvent(new W.FocusEvent('focusout', { bubbles: true }));

  test('text typed with the keyboard is a typed fill', () => {
    const input = add('<input type="email" id="login_email">');
    for (const ch of 'a@b.co') typeKey(input, ch);
    leave(input);
    assert.deepEqual(types(), ['fill']);
    assert.equal(recorded[0].action.value, 'a@b.co');
    assert.equal(recorded[0].action.typed, true);
  });

  test('a typed password is a typed fill whose value is still only the placeholder', () => {
    const input = add('<input type="password" id="login_pass">');
    for (const ch of 'hunter2') typeKey(input, ch);
    leave(input);
    assert.equal(recorded[0].action.typed, true);
    assert.equal(recorded[0].action.value, '{{PASSWORD}}');
    assert.equal(recorded[0].action.secretValue, 'hunter2');
  });

  test('text that arrives without a key (a paste from the menu, a drop, autofill, a script) is not typed', () => {
    const input = add('<input type="text" id="coupon">');
    typeInto(input, 'SAVE20');
    leave(input);
    assert.deepEqual(types(), ['fill']);
    assert.equal('typed' in recorded[0].action, false, 'absent, not false: the step has the keys it always had');
  });

  test('a paste made with the keyboard is typed: the page saw the keys of the shortcut', () => {
    const input = add('<input type="text" id="code">');
    key(input, 'v', { metaKey: true });
    typeInto(input, 'PASTED-123');
    leave(input);
    assert.deepEqual(types(), ['fill'], 'the shortcut itself is not a step in a text field');
    assert.equal(recorded[0].action.typed, true);
  });

  test('one typed character makes the fill typed, whatever else brought the rest', () => {
    const input = add('<input type="text" id="name">');
    typeInto(input, 'Jo');
    typeKey(input, 'e');
    leave(input);
    assert.equal(recorded[0].action.value, 'Joe');
    assert.equal(recorded[0].action.typed, true);
  });

  test('a key in another field, or one long before the text, does not make a fill typed', async () => {
    const first = add('<input type="text" id="first">');
    const second = add('<input type="text" id="second">');
    key(first, 'x');                       // a key in the first field
    typeInto(second, 'filled by the page'); // text arriving in the second
    leave(second);
    assert.equal('typed' in recorded[0].action, false);
    recorded.length = 0;
    const third = add('<input type="text" id="third">');
    key(third, 'Shift');
    await tick(1100);
    typeInto(third, 'autofilled later');
    leave(third);
    assert.equal('typed' in recorded[0].action, false);
  });

  test('a rich text box that is typed into is a typed fill too', () => {
    const box = add('<div contenteditable="true" id="msg"></div>');
    // jsdom has no isContentEditable; the recorder reads the attribute as well.
    key(box, 'h'); box.textContent = 'h'; box.dispatchEvent(new W.Event('input', { bubbles: true }));
    key(box, 'i'); box.textContent = 'hi'; box.dispatchEvent(new W.Event('input', { bubbles: true }));
    leave(box);
    const fill = recorded.find(r => r.action.actionType === 'fill');
    assert.ok(fill, `recorded: ${types().join(', ')}`);
    assert.equal(fill.action.typed, true);
  });

  test('only a fill ever carries it', () => {
    const input = add('<input type="text" id="q2">');
    add('<div role="dialog" id="open-dialog">Search</div>');   // what Escape closes
    typeKey(input, 'a');
    key(input, 'Escape');
    assert.deepEqual(types(), ['fill', 'press']);
    assert.equal(recorded[0].action.typed, true);
    assert.equal('typed' in recorded[1].action, false);
  });
});

describe('a list that takes several, and a click with a key held', () => {
  test('all that are chosen are recorded, also none', () => {
    const el = document.createElement('select'); el.id = 'm'; el.multiple = true;
    for (const w of ['Apples', 'Pears', 'Plums']) { const o = document.createElement('option'); o.value = w[0]; o.textContent = w; el.appendChild(o); }
    document.body.appendChild(el);
    el.options[0].selected = true; el.options[2].selected = true; el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    assert.deepEqual([recorded.at(-1).action.actionType, JSON.parse(recorded.at(-1).action.value)], ['select', ['Apples', 'Plums']]);
  });
  test('Shift and Ctrl or Command are kept; a plain click stays a click', () => {
    const held = (id, init) => { const b = makeButton(id, id); b.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, ...init })); return recorded.at(-1).action; };
    assert.equal(held('plain', {}).actionType, 'click');
    for (const [init, keys] of [[{ shiftKey: true }, ['Shift']], [{ ctrlKey: true }, ['ControlOrMeta']], [{ metaKey: true, shiftKey: true }, ['ControlOrMeta', 'Shift']]]) {
      const a = held(`b${keys.join('')}`, init);
      assert.deepEqual([a.actionType, JSON.parse(a.value)], ['element', { do: 'click', keys }]); assert.ok(a.locatorValues.length);
    }
  });
});

test('a click on an option of a list is not a step beside the choice', () => {
  const el = document.createElement('select'); el.multiple = true; el.id = 'mm'; const o = document.createElement('option'); o.textContent = 'Apples'; el.appendChild(o); document.body.appendChild(el);
  const before = recorded.length;
  o.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
  assert.equal(recorded.length, before);
});

// The page can be told of a click before the recorder is (its own listener runs first, or it
// acts on the press): a request it sends then must not look older than the step.
describe('a step has the time the person made it', () => {
  const fire = (el, type, ago, init = {}) => {
    const Kind = type.startsWith('key') ? dom.window.KeyboardEvent : dom.window.MouseEvent;
    const ev = new Kind(type, { bubbles: true, cancelable: true, ...init });
    Object.defineProperty(ev, 'timeStamp', { value: performance.now() - ago });
    el.dispatchEvent(ev);
  };
  const near = (at, ago, now = Date.now()) => assert.ok(Math.abs(now - at - ago) <= 25, `${now - at} ms ago, not ${ago}`);

  test('a click has the time of its press', () => {
    const btn = makeButton('send', 'Send');
    fire(btn, 'mousedown', 90); fire(btn, 'mouseup', 7); fire(btn, 'click', 7, { detail: 1 });
    assert.equal(recorded.length, 1);
    near(recorded[0].action.capturedAt, 90);
  });
  test('a click without a press of its own has the time of the event, and an old press is not taken for it', () => {
    const btn = makeButton('send', 'Send');
    fire(btn, 'click', 40);
    near(recorded[0].action.capturedAt, 40);
    const other = makeButton('other', 'Other');
    fire(other, 'mousedown', 4000); fire(btn, 'contextmenu', 30, { button: 2 });
    near(recorded[1].action.capturedAt, 30);
  });
  test('a key has the time it went down', () => {
    fire(document.body, 'keydown', 50, { key: 'ArrowDown' });
    assert.equal(recorded[0].action.actionType, 'press');
    near(recorded[0].action.capturedAt, 50);
  });
  test('a step never comes before the one recorded before it', () => {
    const btn = makeButton('send', 'Send'), list = document.createElement('select');
    list.innerHTML = '<option>S<option>M'; document.body.appendChild(list);
    fire(btn, 'mousedown', 90);
    list.value = 'M'; fire(list, 'change', 20);
    fire(btn, 'click', 5, { detail: 1 });
    assert.deepEqual(recorded.map(r => r.action.actionType), ['select', 'click']);
    assert.equal(recorded[1].action.capturedAt, recorded[0].action.capturedAt + 1);
  });
  test('an event without a usable time is made now', async () => {
    const { happenedAt } = await import('./eventTime.js');
    for (const ev of [null, {}, { timeStamp: 0 }, { timeStamp: performance.now() + 5000 }, { timeStamp: performance.now() - 60000 }]) assert.equal(happenedAt(ev, 1000000), 1000000);
    assert.equal(happenedAt({ timeStamp: performance.now() - 100 }, 1000000) <= 999900, true);
  });
});
