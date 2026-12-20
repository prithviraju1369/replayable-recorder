// Minimal browser environment shim for node:test — a real jsdom document, since
// generateSelectors() (called by buildDragAction/buildDragOffsetAction via
// buildAction) now does live uniqueness checks via document.querySelectorAll/
// document.evaluate, which a bare {} document or disconnected plain-object
// "elements" can't support.
import { JSDOM } from 'jsdom';

// jsdom does not implement the CSS global at all (dom.window.CSS is undefined),
// but generateIdSelector calls CSS.escape(). A real browser always provides this.
// Minimal spec-compliant polyfill (CSSOM serialize-an-identifier algorithm).
function cssEscape(value) {
  const string = String(value);
  const length = string.length;
  const firstCodeUnit = string.charCodeAt(0);
  let result = '';
  for (let index = 0; index < length; index++) {
    const codeUnit = string.charCodeAt(index);
    if (codeUnit === 0x0000) {
      result += '�';
      continue;
    }
    if (
      (codeUnit >= 0x0001 && codeUnit <= 0x001f) || codeUnit === 0x007f ||
      (index === 0 && codeUnit >= 0x0030 && codeUnit <= 0x0039) ||
      (index === 1 && codeUnit >= 0x0030 && codeUnit <= 0x0039 && firstCodeUnit === 0x002d)
    ) {
      result += '\\' + codeUnit.toString(16) + ' ';
      continue;
    }
    if (index === 0 && length === 1 && codeUnit === 0x002d) {
      result += '\\' + string.charAt(index);
      continue;
    }
    if (
      codeUnit >= 0x0080 || codeUnit === 0x002d || codeUnit === 0x005f ||
      (codeUnit >= 0x0030 && codeUnit <= 0x0039) ||
      (codeUnit >= 0x0041 && codeUnit <= 0x005a) ||
      (codeUnit >= 0x0061 && codeUnit <= 0x007a)
    ) {
      result += string.charAt(index);
      continue;
    }
    result += '\\' + string.charAt(index);
  }
  return result;
}

const dom = new JSDOM('<html><body></body></html>', { url: 'https://example.com/' });
global.window = dom.window;
global.document = dom.window.document;
global.XPathResult = dom.window.XPathResult;
global.CSS = { escape: cssEscape };

import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { buildNetworkAssertionAction, buildNetworkNotCalledAction, buildDesignCheckAction, buildWindowSizeAction, designCheckLabel, buildDragAction, buildDragOffsetAction, buildAssertionAction, buildTextAssertionAction, buildUrlAssertionAction, buildPageAssertionAction, buildRememberAction, buildPageHealthAction, buildLooksSameAction, buildValuesAction, buildCompareAction, buildListAction, TEXT_ASSERT_MAX_LEN, resetSequence } from './ActionBuilder.js';

// Clears accumulated elements between tests — without this, ids from an earlier
// test (e.g. two tests both calling makeElement('drag-handle')) would collide
// and generateSelectors would see #drag-handle as ambiguous (count > 1) instead
// of already-unique.
beforeEach(() => {
  document.body.innerHTML = '';
});

function makeElement(id, tagName = 'div') {
  const el = document.createElement(tagName);
  el.id = id;
  document.body.appendChild(el);
  return el;
}

describe('buildNetworkAssertionAction', () => {
  beforeEach(() => {
    resetSequence();
  });

  test('includes checks when provided', () => {
    const checks = [{ field: 'status', op: 'equals', value: '200' }];
    const action = buildNetworkAssertionAction({
      urlPattern: 'https://api.example.com/*',
      method: 'GET',
      checks,
    });
    const parsed = JSON.parse(action.value);
    assert.deepStrictEqual(parsed.checks, checks);
    assert.equal('expectedStatus' in parsed, false);
    assert.equal('requestBodyContains' in parsed, false);
    assert.equal('responseBodyContains' in parsed, false);
  });

  test('uses flat fields when no checks', () => {
    const action = buildNetworkAssertionAction({
      urlPattern: 'https://api.example.com/*',
      method: 'POST',
      expectedStatus: 201,
      requestBodyContains: 'foo',
      responseBodyContains: 'bar',
    });
    const parsed = JSON.parse(action.value);
    assert.equal(parsed.expectedStatus, 201);
    assert.equal('checks' in parsed, false);
  });

  test('always includes urlPattern, method, anchorStep', () => {
    const action = buildNetworkAssertionAction({
      urlPattern: 'https://api.example.com/login',
      method: 'POST',
      anchorStep: 3,
      checks: [{ field: 'status', op: 'equals', value: '200' }],
    });
    const parsed = JSON.parse(action.value);
    assert.equal(parsed.urlPattern, 'https://api.example.com/login');
    assert.equal(parsed.method, 'POST');
    assert.equal(parsed.anchorStep, 3);

    const action2 = buildNetworkAssertionAction({
      urlPattern: 'https://api.example.com/data',
      method: 'GET',
      anchorStep: 5,
    });
    const parsed2 = JSON.parse(action2.value);
    assert.equal(parsed2.urlPattern, 'https://api.example.com/data');
    assert.equal(parsed2.method, 'GET');
    assert.equal(parsed2.anchorStep, 5);
  });

  test('empty checks array falls back to flat fields', () => {
    const action = buildNetworkAssertionAction({
      urlPattern: 'https://api.example.com/*',
      method: 'GET',
      expectedStatus: 200,
      checks: [],
    });
    const parsed = JSON.parse(action.value);
    assert.equal(parsed.expectedStatus, 200);
    assert.equal('checks' in parsed, false);
  });

  test('action type is assert-network-request', () => {
    const action = buildNetworkAssertionAction({
      urlPattern: 'https://api.example.com/*',
      method: 'GET',
    });
    assert.equal(action.actionType, 'assert-network-request');
  });

  test('value is valid JSON', () => {
    const action = buildNetworkAssertionAction({
      urlPattern: 'https://api.example.com/*',
      method: 'GET',
      checks: [{ field: 'status', op: 'equals', value: '200' }],
    });
    assert.doesNotThrow(() => JSON.parse(action.value));
  });
});

describe('buildDesignCheckAction', () => {
  beforeEach(() => {
    resetSequence();
  });
  const design = { fileKey: 'FILE1', fileName: 'Shop', nodeId: '1:50', nodeName: 'Primary button' };

  test('one design, every part of the page; the first part is also written where older apps read one element', () => {
    const a = buildDesignCheckAction(design, [
      { node: null, selector: 'main > button:nth-of-type(1)', label: 'the button “Add to basket” in “Backpack”' },
      { node: null, selector: 'main > button:nth-of-type(2)', label: 'the button “Add to basket” in “Mug”' },
    ], { checkKey: 'k1' });
    const d = a.visualCheckData;
    assert.equal(a.actionType, 'visual-check'); assert.equal(a.inputType, 'figma-comparison');
    assert.equal(d.figmaFileKey, 'FILE1'); assert.equal(d.figmaFileName, 'Shop'); assert.equal(d.figmaNodeId, '1:50'); assert.equal(d.figmaNodeName, 'Primary button');
    assert.deepEqual(d.parts.map(p => [p.key, p.elementSelector, p.elementLabel]), [['p1', 'main > button:nth-of-type(1)', 'the button “Add to basket” in “Backpack”'], ['p2', 'main > button:nth-of-type(2)', 'the button “Add to basket” in “Mug”']]);
    assert.equal(d.elementSelector, 'main > button:nth-of-type(1)'); assert.equal(d.elementLabel, 'the button “Add to basket” in “Backpack”');
    assert.equal('key' in d, false);
    assert.equal(d.checkKey, 'k1');
    assert.equal(d.label, 'Primary button → 2 parts of the page');
  });

  test('what is compared is not part of the step, and neither is a token', () => {
    const a = buildDesignCheckAction({ ...design, figmaToken: 'adhoc-token', token: 'adhoc-token' }, [{ node: null, selector: '#a' }]);
    assert.equal('compareGroups' in a.visualCheckData, false); assert.equal('compareThings' in a.visualCheckData, false);
    assert.equal(JSON.stringify(a).includes('adhoc-token'), false);
    assert.equal(a.visualCheckData.label, 'Primary button → #a');
  });

  test('designCheckLabel: parts switched off are not counted', () => {
    assert.equal(designCheckLabel('Card', [{ elementLabel: 'a' }, { elementLabel: 'b', off: true }]), 'Card → a');
    assert.equal(designCheckLabel('Card', [{ elementLabel: 'a' }, { elementLabel: 'b' }, { elementLabel: 'c' }]), 'Card → 3 parts of the page');
  });

  test('a change of the window\'s size is a browser step with the size', () => {
    const a = buildWindowSizeAction({ width: 390.4, height: 844 }, 123);
    assert.equal(a.actionType, 'browser'); assert.equal(a.capturedAt, 123);
    assert.deepEqual(JSON.parse(a.value), { do: 'windowSize', width: 390, height: 844 });
    assert.deepEqual(a.locatorValues, []);
  });
});

describe('buildDragAction', () => {
  beforeEach(() => {
    resetSequence();
  });

  test('action type is "drag"', () => {
    const action = buildDragAction(makeElement('drag-handle'), makeElement('drop-zone'));
    assert.equal(action.actionType, 'drag');
  });

  test('source element\'s selectors go in locatorValues (self-healing, like every other action)', () => {
    const action = buildDragAction(makeElement('drag-handle'), makeElement('drop-zone'));
    assert.ok(action.locatorValues.includes('#drag-handle'));
  });

  test('target element\'s best-candidate selector goes in value (single selector, no fallback chain)', () => {
    const action = buildDragAction(makeElement('drag-handle'), makeElement('drop-zone'));
    assert.equal(action.value, '#drop-zone');
  });

  test('uses the given pageUrl override when provided (e.g. for drops that trigger navigation)', () => {
    const action = buildDragAction(makeElement('drag-handle'), makeElement('drop-zone'), 'https://example.com/other');
    assert.equal(action.url, 'https://example.com/other');
  });
});

describe('buildDragOffsetAction', () => {
  beforeEach(() => {
    resetSequence();
  });

  test('action type is "drag-offset"', () => {
    const action = buildDragOffsetAction(makeElement('slider-handle'), 150, -10);
    assert.equal(action.actionType, 'drag-offset');
  });

  test('source element\'s selectors go in locatorValues', () => {
    const action = buildDragOffsetAction(makeElement('slider-handle'), 150, -10);
    assert.ok(action.locatorValues.includes('#slider-handle'));
  });

  test('value is valid JSON with rounded deltaX/deltaY', () => {
    const action = buildDragOffsetAction(makeElement('slider-handle'), 150.6, -10.4);
    const parsed = JSON.parse(action.value);
    assert.equal(parsed.deltaX, 151);
    assert.equal(parsed.deltaY, -10);
  });
});

describe('buildAssertionAction', () => {
  beforeEach(() => {
    resetSequence();
  });

  test('defaults to assert-element-visible with the element\'s selectors', () => {
    const el = makeElement('save-btn', 'button');
    el.textContent = 'Save';
    const action = buildAssertionAction({ target: el });
    assert.equal(action.actionType, 'assert-element-visible');
    assert.ok(action.locatorValues.includes('#save-btn'));
    assert.equal(action.locatorType, 'id');
  });

  test('records assert-element-not-visible when asked, still with a locator chain for self-healing', () => {
    const el = makeElement('spinner');
    const action = buildAssertionAction({ target: el }, 'assert-element-not-visible');
    assert.equal(action.actionType, 'assert-element-not-visible');
    assert.ok(action.locatorValues.length > 0);
  });
});

describe('buildTextAssertionAction', () => {
  beforeEach(() => {
    resetSequence();
  });

  test('puts normalised text in value — the runner matches with getByText and ignores locators', () => {
    const el = makeElement('greeting', 'h1');
    const action = buildTextAssertionAction(el, '  Welcome   back,\n  Pritu  ', 'assert-text-visible');
    assert.equal(action.actionType, 'assert-text-visible');
    assert.equal(action.value, 'Welcome back, Pritu');
  });

  test('supports the negative variant', () => {
    const action = buildTextAssertionAction(makeElement('err'), 'Error', 'assert-text-not-visible');
    assert.equal(action.actionType, 'assert-text-not-visible');
  });

  test('keeps the source element\'s selectors for the dashboard when an element is given', () => {
    const action = buildTextAssertionAction(makeElement('greeting', 'h1'), 'Hi');
    assert.ok(action.locatorValues.includes('#greeting'));
  });

  test('works without an element (typed text) — no locators', () => {
    const action = buildTextAssertionAction(null, 'Order confirmed');
    assert.deepEqual(action.locatorValues, []);
    assert.equal(action.locatorType, null);
    assert.equal(action.value, 'Order confirmed');
  });

  test('returns null for empty text instead of recording a step the runner would reject', () => {
    assert.equal(buildTextAssertionAction(makeElement('blank'), '   '), null);
    assert.equal(buildTextAssertionAction(null, null), null);
  });

  test(`truncates to ${TEXT_ASSERT_MAX_LEN} chars (substring match on replay still passes)`, () => {
    const action = buildTextAssertionAction(null, 'x'.repeat(TEXT_ASSERT_MAX_LEN + 50));
    assert.equal(action.value.length, TEXT_ASSERT_MAX_LEN);
  });
});

describe('buildUrlAssertionAction', () => {
  beforeEach(() => {
    resetSequence();
  });

  test('action type is assert-url-contains with the fragment in value and no locator', () => {
    const action = buildUrlAssertionAction('  /checkout/success ');
    assert.equal(action.actionType, 'assert-url-contains');
    assert.equal(action.value, '/checkout/success');
    assert.equal(action.locatorType, null);
    assert.deepEqual(action.locatorValues, []);
    assert.equal(action.url, 'https://example.com/');
  });

  test('returns null for an empty fragment', () => {
    assert.equal(buildUrlAssertionAction(''), null);
    assert.equal(buildUrlAssertionAction(undefined), null);
  });

  test('advances the shared sequence counter like every other builder', () => {
    buildUrlAssertionAction('/a');
    const second = buildUrlAssertionAction('/b');
    assert.equal(second.sequence, 2);
  });
});

describe('network spec timing and count fields', () => {
  beforeEach(() => { resetSequence(); });
  test('timeoutMs and expectedCalls are kept when valid and dropped otherwise', () => {
    const spec = JSON.parse(buildNetworkAssertionAction({ urlPattern: '*/a*', checks: [{ field: 'status', op: 'equals', value: '200' }], timeoutMs: 30000, expectedCalls: { op: 'lte', value: '1' } }).value);
    assert.equal(spec.timeoutMs, 30000);
    assert.deepEqual(spec.expectedCalls, { op: 'lte', value: 1 });
    const none = JSON.parse(buildNetworkAssertionAction({ urlPattern: '*/a*', checks: [{ field: 'status', op: 'equals', value: '200' }], timeoutMs: undefined, expectedCalls: { op: 'equals', value: 'x' } }).value);
    assert.equal('timeoutMs' in none, false);
    assert.equal('expectedCalls' in none, false);
  });
  test('a not-called spec can carry graceMs', () => {
    const spec = JSON.parse(buildNetworkNotCalledAction({ urlPattern: '*/x*', method: null, anchorStep: 2, graceMs: 3000 }).value);
    assert.deepEqual(spec, { urlPattern: '*/x*', method: null, anchorStep: 2, graceMs: 3000 });
  });
});


// ---- readable labels and the checkKey that ties a panel row to its backend action ----
import { describeElement, checkLabel, buildSpacingCheckAction } from './ActionBuilder.js';

test('describeElement: tag, #id and the first words of the text', () => {
  assert.equal(describeElement({ tag: 'BUTTON', id: '', text: '  Sign   in ' }), 'button "Sign in"');
  assert.equal(describeElement({ tag: 'input', id: 'email', text: '' }), 'input#email');
  assert.equal(describeElement({ tag: 'p', text: 'x'.repeat(50) }), `p "${'x'.repeat(29)}…"`);
  assert.equal(describeElement({}), 'element');
});

test('checkLabel: stored label first, raw ids and selectors as the fallback', () => {
  assert.equal(checkLabel('visual-check', { label: 'Hero → h1 "Build"' }), 'Hero → h1 "Build"');
  assert.equal(checkLabel('visual-check', { figmaNodeId: '1:60', elementSelector: 'body > h1' }), '1:60 → body > h1');
  assert.equal(checkLabel('spacing-check', { element1Tag: 'img', element2Tag: 'input' }), 'img → input');
  assert.equal(checkLabel('spacing-check', null), 'element → element');
});


test('buildSpacingCheckAction: labels both elements and keeps the measured gaps', () => {
  const a = buildSpacingCheckAction({
    element1: { tag: 'img', id: 'logo', selector: '#logo', text: '' },
    element2: { tag: 'input', id: '', selector: 'input.search', text: '' },
    spacing: { left: 24.4, right: -300, top: -10, bottom: -10 },
  }, { checkKey: 'k2' });
  assert.equal(a.actionType, 'spacing-check');
  const d = a.visualCheckData;
  assert.equal(d.checkKey, 'k2');
  assert.equal(d.element1Label, 'img#logo');
  assert.equal(d.element2Label, 'input');
  assert.equal(d.label, 'img#logo → input');
  assert.equal(d.expectedH, 24);
  assert.equal(d.expectedV, null);
  assert.equal(d.tolerance, 4);
});

test('buildSpacingCheckAction: with the DOM nodes each end gets a selector chain and a text sample', () => {
  const node1 = { tagName: 'YT-FORMATTED-STRING' }, node2 = { tagName: 'YT-FORMATTED-STRING' };
  const selectorsFor = (node) => node === node1 ? ['//a[.="History"]/yt-formatted-string', '(//yt-formatted-string[@class="title"])[5]'] : ['#guide-signin-promo yt-formatted-string'];
  const a = buildSpacingCheckAction({
    element1: { tag: 'yt-formatted-string', id: '', selector: 'yt-formatted-string.title', text: 'History', node: node1 },
    element2: { tag: 'yt-formatted-string', id: '', selector: 'yt-formatted-string.style-scope', text: '  Sign in to like videos,\n comment, and subscribe.  ', node: node2 },
    spacing: { left: -10, right: -10, top: 39.2, bottom: -100 },
  }, { selectorsFor });
  const d = a.visualCheckData;
  // The first selector of the chain is still the single selector older replays read.
  assert.equal(d.element1Selector, '//a[.="History"]/yt-formatted-string');
  assert.deepEqual(d.element1Selectors, ['//a[.="History"]/yt-formatted-string', '(//yt-formatted-string[@class="title"])[5]']);
  assert.deepEqual(d.element2Selectors, ['#guide-signin-promo yt-formatted-string']);
  assert.equal(d.element1Text, 'History');
  assert.equal(d.element2Text, 'Sign in to like videos, comment, and subscribe.');
  assert.equal(d.expectedV, 39);
});

test('buildSpacingCheckAction: a generator that finds nothing leaves the tag/class selector as the chain', () => {
  const a = buildSpacingCheckAction({
    element1: { tag: 'div', id: '', selector: 'div.tab', text: '', node: {} },
    element2: { tag: 'div', id: 'posts', selector: '#posts', text: 'Posts', node: {} },
    spacing: { left: 24, right: -300, top: -10, bottom: -10 },
  }, { selectorsFor: () => { throw new Error('no document'); } });
  const d = a.visualCheckData;
  assert.deepEqual(d.element1Selectors, ['div.tab']);
  assert.deepEqual(d.element2Selectors, ['#posts']);
  assert.equal(d.element1Text, '');
});

// ---- Accuracy fixes: new step kinds, click retargeting, visual-check target ----
import { buildAction, buildPressAction, buildHoverAction, buildDialogAction, buildWaitForUrlAction, resolveClickTarget, visualCheckTarget } from './ActionBuilder.js';

function mount(html) { const t = document.createElement('div'); t.innerHTML = html; const el = t.firstElementChild; document.body.appendChild(el); return el; }
const KEYS = ['sequence', 'actionType', 'url', 'locatorType', 'locatorValues', 'inputType', 'value', 'visualCheckData', 'capturedAt'];

describe('buildAction: event kinds', () => {
  test('dblclick → dblclick and contextmenu → rightclick, value null', () => {
    const row = makeElement('row');
    const d = buildAction({ type: 'dblclick', target: row });
    const r = buildAction({ type: 'contextmenu', target: row });
    assert.equal(d.actionType, 'dblclick');
    assert.equal(r.actionType, 'rightclick');
    assert.equal(d.value, null); assert.equal(r.value, null);
    assert.deepEqual(Object.keys(d), KEYS);
    assert.ok(d.locatorValues.includes('#row'));
  });

  test('change on a checkbox → check, on a file input → upload with the files as JSON, on text → fill', () => {
    const box = mount('<input type="checkbox" id="agree">'); box.checked = true;
    assert.equal(buildAction({ type: 'change', target: box }).actionType, 'check');
    assert.equal(buildAction({ type: 'change', target: box }).value, 'true');
    const file = mount('<input type="file" id="doc">');
    Object.defineProperty(file, 'files', { value: [{ name: 'a.pdf', type: 'application/pdf', size: 1234 }, { name: 'b.png', type: 'image/png', size: 9 }] });
    const up = buildAction({ type: 'change', target: file });
    assert.equal(up.actionType, 'upload');
    assert.deepEqual(JSON.parse(up.value), { files: [{ name: 'a.pdf', type: 'application/pdf', size: 1234 }, { name: 'b.png', type: 'image/png', size: 9 }] });
    const text = mount('<input type="text" id="name">'); text.value = 'Ada';
    assert.equal(buildAction({ type: 'change', target: text }).actionType, 'fill');
  });

  test('locatorValues override is used for an element that has left the page', () => {
    const gone = document.createElement('input');
    const a = buildAction({ type: 'change', target: gone }, { actionType: 'fill', value: 'lon', locatorValues: ['#search', '//input[@name=\'q\']'], capturedAt: 5 });
    assert.deepEqual(a.locatorValues, ['#search', '//input[@name=\'q\']']);
    assert.equal(a.locatorType, 'id');
    assert.equal(a.value, 'lon');
    assert.equal(a.capturedAt, 5);
  });
});

describe('resolveClickTarget', () => {
  test('inline children and SVG parts resolve to the actionable ancestor', () => {
    const btn = mount('<button id="save"><svg><g><path id="p" d="M0"/></g></svg><span id="s"><b id="b">Save</b></span></button>');
    for (const id of ['p', 's', 'b']) assert.equal(resolveClickTarget(btn.querySelector(`#${id}`)), btn, id);
    assert.equal(resolveClickTarget(btn.querySelector('svg')), btn);
    const link = mount('<a href="/x" id="l"><img id="i" alt="logo"></a>');
    assert.equal(resolveClickTarget(link.querySelector('#i')), link);
    const item = mount('<div role="menuitem" id="mi"><em id="e">Rename</em></div>');
    assert.equal(resolveClickTarget(item.querySelector('#e')), item);
    const label = mount('<label id="lab"><span id="ls">Accept</span></label>');
    assert.equal(resolveClickTarget(label.querySelector('#ls')), label);
  });

  test('targets that are themselves the thing clicked stay as they are', () => {
    const div = mount('<button id="outer"><div id="block">Card</div></button>');
    assert.equal(resolveClickTarget(div.querySelector('#block')).id, 'block', 'a block-level child is not retargeted');
    const span = mount('<p><span id="lonely">text</span></p>');
    assert.equal(resolveClickTarget(span.querySelector('#lonely')).id, 'lonely');
    const roleSpan = mount('<a href="/y"><span role="button" id="rb">×</span></a>');
    assert.equal(resolveClickTarget(roleSpan.querySelector('#rb')).id, 'rb', 'an inline element with its own role is the target');
    const chart = mount('<div><svg id="chart"><rect id="bar"/></svg></div>');
    assert.equal(resolveClickTarget(chart.querySelector('#bar')).id, 'bar', 'a bare SVG node keeps its identity');
    const anchorNoHref = mount('<a id="nohref"><span id="in">x</span></a>');
    assert.equal(resolveClickTarget(anchorNoHref.querySelector('#in')).id, 'in');
  });

  test('buildAction applies it to clicks only', () => {
    const btn = mount('<button id="pay"><span id="cap">Pay</span></button>');
    const span = btn.querySelector('#cap');
    assert.ok(buildAction({ type: 'click', target: span }).locatorValues.includes('#pay'));
    assert.equal(buildAction({ type: 'click', target: span }).inputType, 'button');
    assert.ok(buildAction({ type: 'click', target: span }, { actionType: 'assert-element-visible' }).locatorValues.includes('#cap'));
  });

  test('a click on a bare svg path with no actionable ancestor still gets a usable chain', () => {
    const wrap = mount('<div><svg class="chart main"><path d="M0"/><path d="M1" class="bar"/></svg></div>');
    const path = wrap.querySelectorAll('path')[1];
    const a = buildAction({ type: 'click', target: path });
    assert.ok(a.locatorValues.length >= 2, `chain: ${JSON.stringify(a.locatorValues)}`);
    const xpaths = a.locatorValues.filter(s => s.startsWith('/') || s.startsWith('('));
    assert.ok(xpaths.length >= 1, 'has XPath fallbacks');
    for (const x of xpaths) {
      assert.ok(!/\/(svg|path)\b/.test(x), `no bare SVG name test in ${x}`);
      const r = document.evaluate(x, document, null, dom.window.XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
      assert.equal(r.snapshotLength, 1); assert.equal(r.snapshotItem(0), path);
    }
    assert.ok(a.locatorValues.some(s => s.includes('path.bar')), 'the class selector works on SVG (className is not a string there)');
  });
});

describe('press / hover / dialog / wait-for-url builders', () => {
  test('buildPressAction: locators of the focused element, [] for the page', () => {
    const input = mount('<input type="search" id="q">');
    const a = buildPressAction(input, 'Enter', 77);
    assert.deepEqual(Object.keys(a), KEYS);
    assert.equal(a.actionType, 'press'); assert.equal(a.value, 'Enter'); assert.equal(a.capturedAt, 77);
    assert.ok(a.locatorValues.includes('#q'));
    const page = buildPressAction(document.body, 'Meta+k');
    assert.deepEqual(page.locatorValues, []); assert.equal(page.locatorType, null);
    assert.deepEqual(buildPressAction(null, 'Escape').locatorValues, []);
    assert.deepEqual(buildPressAction(document.createElement('input'), 'Enter', 1, { locatorValues: ['#was-here'] }).locatorValues, ['#was-here']);
  });

  test('buildHoverAction: chain of the hovered element, null value', () => {
    const menu = makeElement('products', 'li');
    const a = buildHoverAction(menu, 10);
    assert.deepEqual(Object.keys(a), KEYS);
    assert.equal(a.actionType, 'hover'); assert.equal(a.value, null); assert.equal(a.capturedAt, 10);
    assert.ok(a.locatorValues.includes('#products'));
  });

  test('buildDialogAction: JSON value in the contract shape, no locators', () => {
    const a = buildDialogAction({ type: 'prompt', accepted: true, promptText: 'Ada', message: 'Name?', openedAt: 1, closedAt: 2 }, 50);
    assert.deepEqual(Object.keys(a), KEYS);
    assert.equal(a.actionType, 'dialog');
    assert.deepEqual(a.locatorValues, []);
    assert.deepEqual(JSON.parse(a.value), { type: 'prompt', accepted: true, promptText: 'Ada', message: 'Name?' });
    assert.deepEqual(JSON.parse(buildDialogAction({ type: 'confirm', accepted: false, promptText: 'ignored', message: 'Sure?' }).value), { type: 'confirm', accepted: false, promptText: null, message: 'Sure?' });
    assert.deepEqual(JSON.parse(buildDialogAction({ type: 'alert', accepted: true }).value), { type: 'alert', accepted: true, promptText: null, message: '' });
    assert.equal(buildDialogAction({ type: 'beforeunload' }), null);
  });

  test('buildWaitForUrlAction: path pattern in value, full URL in url', () => {
    const a = buildWaitForUrlAction('https://shop.example.com/orders/8213/items/550e8400-e29b-41d4-a716-446655440000/?tab=2#top', 9);
    assert.deepEqual(Object.keys(a), KEYS);
    assert.equal(a.actionType, 'wait-for-url');
    assert.equal(a.value, '/orders/*/items/*');
    assert.equal(a.url, 'https://shop.example.com/orders/8213/items/550e8400-e29b-41d4-a716-446655440000/?tab=2#top');
    assert.deepEqual(a.locatorValues, []);
    assert.equal(buildWaitForUrlAction('https://shop.example.com/').value, '/');
    assert.equal(buildWaitForUrlAction('https://shop.example.com/login').value, '/login');
  });
});

describe('visual-check target', () => {
  test('each part gets the click-style chain and a sample of its text; the address from the body stays', () => {
    const h1 = mount('<h1 id="hero-title">Build   faster\n with us</h1>');
    const a = buildDesignCheckAction({ fileKey: 'F', nodeId: '1:60', nodeName: 'Hero title' }, [{ node: h1, selector: 'body > h1' }], { checkKey: 'k' });
    const part = a.visualCheckData.parts[0];
    assert.equal(part.elementSelector, 'body > h1');
    assert.ok(Array.isArray(part.elementSelectors) && part.elementSelectors.includes('#hero-title'));
    assert.equal(part.elementText, 'Build faster with us');
    assert.deepEqual(a.visualCheckData.elementSelectors, part.elementSelectors, 'the first part, where one element is read');
    assert.equal(a.visualCheckData.elementText, 'Build faster with us');
    assert.deepEqual(visualCheckTarget(h1, () => ['a', 'b']), { elementSelectors: ['a', 'b'], elementText: 'Build faster with us' });
    assert.equal(visualCheckTarget(mount(`<p>${'x'.repeat(200)}</p>`)).elementText.length, 80);
  });
});

// ---- Review fixes: spacing between overlapping elements, what a visible check stores ----
import { spacingExpectations, spacingMeasurable, SPACING_OVERLAP_MESSAGE, buildAssertionAction as buildVisibleCheck } from './ActionBuilder.js';

describe('spacing checks need a gap', () => {
  test('side by side → a horizontal gap; stacked → a vertical one', () => {
    assert.deepEqual(spacingExpectations({ left: 24.4, right: -300, top: -10, bottom: -10 }), { expectedH: 24, expectedV: null });
    assert.deepEqual(spacingExpectations({ left: -10, right: -10, top: -90, bottom: 12 }), { expectedH: null, expectedV: 12 });
    assert.equal(spacingMeasurable({ left: 0, right: -50, top: -10, bottom: -10 }), true, 'touching is a gap of 0');
  });

  test('nested or overlapping elements have no gap and no check is built', () => {
    const nested = { left: -80, right: -20, top: -30, bottom: -10 };
    assert.deepEqual(spacingExpectations(nested), { expectedH: null, expectedV: null });
    assert.equal(spacingMeasurable(nested), false);
    const el = { tag: 'div', id: '', selector: 'div.card', text: '' };
    assert.equal(buildSpacingCheckAction({ element1: el, element2: el, spacing: nested }), null);
    assert.match(SPACING_OVERLAP_MESSAGE, /overlap/);
  });
});

describe('what an "element is visible" check stores', () => {
  const mk = (html) => { document.body.innerHTML = html; return document.body.firstElementChild; };

  test('a password field stores nothing', () => {
    const el = mk('<input type="password" id="pw">'); el.value = 'hunter2';
    assert.equal(buildVisibleCheck({ target: el }).value, null);
  });

  test('a field named like a secret stores nothing', () => {
    const el = mk('<input type="text" name="api_key">'); el.value = 'sk-123';
    assert.equal(buildVisibleCheck({ target: el }).value, null);
  });

  test('a field that was a password before "show password" stores nothing', () => {
    const el = mk('<input type="text" id="login-field">'); el.value = 'hunter2';
    assert.equal(buildVisibleCheck({ target: el }, 'assert-element-visible', { secretName: 'PASSWORD' }).value, null);
  });

  test('long text is cut to 200 characters; an ordinary field keeps its content', () => {
    const el = mk(`<p id="long">${'word '.repeat(400)}</p>`);
    assert.equal(buildVisibleCheck({ target: el }).value.length, 200);
    const field = mk('<input type="text" id="city">'); field.value = 'Lisbon';
    assert.equal(buildVisibleCheck({ target: field }).value, 'Lisbon');
  });
});

describe('buildPageAssertionAction', () => {
  beforeEach(() => { resetSequence(); });

  test('an address that "contains" stays the older step every engine already replays', () => {
    const action = buildPageAssertionAction({ what: 'address', op: 'contains', value: ' /checkout/success ' });
    assert.equal(action.actionType, 'assert-url-contains');
    assert.equal(action.value, '/checkout/success');
  });

  test('the other forms are assert-page with a JSON spec and no locator', () => {
    for (const [what, op] of [['address', 'equals'], ['address', 'notContains'], ['address', 'matches'], ['title', 'contains'], ['title', 'equals'], ['title', 'matches'], ['title', 'notContains']]) {
      const action = buildPageAssertionAction({ what, op, value: ' Order confirmed ' });
      assert.equal(action.actionType, 'assert-page');
      assert.deepEqual(JSON.parse(action.value), { what, op, value: 'Order confirmed' });
      assert.deepEqual(action.locatorValues, []);
      assert.equal(action.locatorType, null);
    }
  });

  test('nothing to check, or a form that does not exist, builds nothing', () => {
    assert.equal(buildPageAssertionAction({ what: 'title', op: 'equals', value: '  ' }), null);
    assert.equal(buildPageAssertionAction({ what: 'body', op: 'equals', value: 'x' }), null);
    assert.equal(buildPageAssertionAction({ what: 'title', op: 'gt', value: 'x' }), null);
  });

  test('a text on the page takes a pattern only', async () => {
    const action = buildPageAssertionAction({ what: 'text', op: 'matches', value: ' Order #[A-Z]-\\d{4} ' });
    assert.equal(action.actionType, 'assert-page');
    assert.deepEqual(JSON.parse(action.value), { what: 'text', op: 'matches', value: 'Order #[A-Z]-\\d{4}' });
    assert.equal(buildPageAssertionAction({ what: 'text', op: 'contains', value: 'Order' }), null, 'a plain text is "Text is on the page"');
    const { stepSentence } = await import('../services/stepWords.js');
    assert.equal(stepSentence(action), 'Check a text on the page matches the pattern Order #[A-Z]-\\d{4}');
  });
});

describe('buildRememberAction', () => {
  beforeEach(() => { resetSequence(); });
  const el = {};

  test('a remember step carries the element\'s chain and a spec with only what was chosen', () => {
    const action = buildRememberAction(el, { name: 'ORDER_NUMBER', from: 'text', pattern: ' Order #(\\S+) ', target: 'heading “Order”' }, { selectorsFor: () => ['#order', '//h1'] });
    assert.equal(action.actionType, 'remember');
    assert.deepEqual(action.locatorValues, ['#order', '//h1']);
    assert.deepEqual(JSON.parse(action.value), { name: 'ORDER_NUMBER', from: 'text', target: 'heading “Order”', pattern: 'Order #(\\S+)' });
    assert.deepEqual(JSON.parse(buildRememberAction(el, { name: 'EMAIL', from: 'value', target: 'field “Email”' }, { selectorsFor: () => ['#mail'] }).value), { name: 'EMAIL', from: 'value', target: 'field “Email”' });
    assert.deepEqual(JSON.parse(buildRememberAction(el, { name: 'LINK', from: 'attribute', attribute: 'href', target: 'link' }, { selectorsFor: () => ['a'] }).value), { name: 'LINK', from: 'attribute', target: 'link', attribute: 'href' });
  });
});

describe('a selection of values, and a comparison', () => {
  beforeEach(() => { resetSequence(); });
  const selectorsFor = (el) => [`#${el.id}`, `.${el.id}`];

  test('values clicked one by one: each keeps its selectors and its name; what they read is kept for the test page', async () => {
    const els = [{ id: 'subtotal' }, { id: 'tax' }, { id: 'total' }];
    const action = buildValuesAction(els, { target: '3 values: Subtotal, Tax, Total', labels: ['Subtotal', 'Tax', 'Total'], froms: ['text', 'text', 'value'], rules: [], sample: ['$45.00', ' $3.25 ', '$48.25'] }, { selectorsFor });
    assert.equal(action.actionType, 'assert-list');
    assert.deepEqual(action.locatorValues, ['#subtotal', '.subtotal'], 'the step itself points at the first value');
    assert.deepEqual(JSON.parse(action.value), { target: '3 values: Subtotal, Tax, Total', each: [{ label: 'Subtotal', locators: ['#subtotal', '.subtotal'], from: 'text' }, { label: 'Tax', locators: ['#tax', '.tax'], from: 'text' }, { label: 'Total', locators: ['#total', '.total'], from: 'value' }], sample: ['$45.00', '$3.25', '$48.25'], rules: [] });
    const { stepSentence } = await import('../services/stepWords.js');
    assert.equal(stepSentence(action), 'Check 3 values: Subtotal, Tax, Total: selected, nothing to check yet');
    assert.equal(buildValuesAction([], { target: 'none' }), null);
    // A list found by its container keeps what it read too.
    const list = buildListAction({ id: 'cards' }, { target: 'prices', items: { selector: ':scope > li' }, rules: [{ kind: 'sequence', step: 5 }], sample: ['$10.00', '$15.00'] }, { selectorsFor });
    assert.deepEqual(JSON.parse(list.value), { target: 'prices', items: { selector: ':scope > li' }, sample: ['$10.00', '$15.00'], rules: [{ kind: 'sequence', step: 5 }] });
  });

  test('a comparison holds every value\'s own selectors: an element, a list added up or counted, a remembered value', async () => {
    const action = buildCompareAction({
      left: { kind: 'element', el: { id: 'found' }, label: 'Results' }, op: 'equals', as: 'number', dateOrder: 'dmy',
      right: [{ kind: 'list', agg: 'count', container: { id: 'cards' }, items: { selector: ':scope > li' }, part: null, label: 'cards' }, { kind: 'value', label: 'what it was', value: '{{BEFORE}}', sign: '-' }],
    }, { selectorsFor });
    assert.equal(action.actionType, 'assert-compare');
    assert.deepEqual(action.locatorValues, ['#found', '.found']);
    assert.deepEqual(JSON.parse(action.value), {
      left: { kind: 'element', label: 'Results', locators: ['#found', '.found'], from: 'text' }, op: 'equals', as: 'number',
      right: [{ kind: 'list', label: 'cards', agg: 'count', locators: ['#cards', '.cards'], items: { selector: ':scope > li' }, sign: '+' }, { kind: 'value', label: 'what it was', value: '{{BEFORE}}', sign: '-' }],
    });
    const { stepSentence } = await import('../services/stepWords.js');
    assert.equal(stepSentence(action), 'Check Results is how many cards there are − what it was');
    const engine = await import('../replay/compareCheck.js');
    assert.equal(engine.compareWords(engine.parseCompareSpec(action.value)), 'Results is how many cards there are − what it was');
  });
});

describe('buildLooksSameAction', () => {
  beforeEach(() => { resetSequence(); });

  test('a part of the page: the step carries the part, what is left out of the picture (once each) and how strict', async () => {
    const el = { id: 'card' };
    const action = buildLooksSameAction(el, { target: 'box “Linen shirt”', ignore: ['#clock', '#clock', '', '#ad'], strictness: 'exact' }, { selectorsFor: () => ['#card', '.card'] });
    assert.equal(action.actionType, 'assert-looks-same');
    assert.deepEqual(action.locatorValues, ['#card', '.card']);
    assert.deepEqual(JSON.parse(action.value), { target: 'box “Linen shirt”', ignore: ['#clock', '#ad'], strictness: 'exact' });
    const { stepSentence } = await import('../services/stepWords.js');
    assert.equal(stepSentence(action), 'Check box “Linen shirt” looks the same as last time, 2 parts left out');
  });

  test('the whole page: no locator, and a strictness nobody offers falls back to normal', async () => {
    const action = buildLooksSameAction(null, { target: 'ignored without a part', strictness: 'pixel-perfect' });
    assert.deepEqual(action.locatorValues, []);
    assert.equal(action.locatorType, null);
    assert.deepEqual(JSON.parse(action.value), { ignore: [], strictness: 'normal' });
    const { stepSentence, looksSentence } = await import('../services/stepWords.js');
    assert.equal(stepSentence(action), 'Check the page looks the same as last time');
    assert.equal(looksSentence({ ignore: ['#a'] }, 'this part'), 'this part looks the same as last time, 1 part left out');
  });
});

describe('buildPageHealthAction', () => {
  beforeEach(() => { resetSequence(); });

  test('a page health step has no locator and holds the rules as they were ticked', async () => {
    const rules = [{ kind: 'errors', known: ['Widget failed to load'] }, { kind: 'images' }, { kind: 'loadTime', maxMs: 3000 }];
    const action = buildPageHealthAction({ rules });
    assert.equal(action.actionType, 'assert-page-health');
    assert.deepEqual(action.locatorValues, []);
    assert.equal(action.locatorType, null);
    assert.deepEqual(JSON.parse(action.value), { rules });
    assert.equal(buildPageHealthAction({ rules: [] }), null);
    // The step reads in the engine's words (stepWords keeps its own short copy).
    const { stepSentence, healthRuleWords } = await import('../services/stepWords.js');
    const engine = await import('../replay/pageHealth.js');
    assert.equal(stepSentence(action), 'Check the page is healthy: no errors on the page (1 known one set aside), every image loaded, and loaded within 3 s');
    // The recorder's own note and list say every rule: "and 2 more" hid what was just added (usability review, 2026-12-06).
    const { checkSaid } = await import('../services/stepWords.js');
    assert.equal(checkSaid(action), 'the page is healthy: no errors on the page (1 known one set aside), every image loaded, and loaded within 3 s');
    for (const rule of [{ kind: 'errors' }, { kind: 'errors', known: ['a', 'b'] }, { kind: 'images' }, { kind: 'links' }, { kind: 'loadTime', maxMs: 3000 }, { kind: 'loadTime', maxMs: 2500 }, { kind: 'shownTime', maxMs: 1200 }]) {
      assert.equal(healthRuleWords(rule), engine.healthRuleWords(rule), JSON.stringify(rule));
    }
  });
});

describe('a text with a part that changes', () => {
  beforeEach(() => { resetSequence(); });
  test('the marked part becomes a pattern; the step says how the text reads, never the pattern', async () => {
    const { patternFromMarks, exampleWithMarks, stepSentence } = await import('../services/stepWords.js');
    const text = 'Order #12345 placed';
    const marks = [{ start: 7, end: 12, kind: 'number' }];
    const pattern = patternFromMarks(text, marks, { whole: false });
    assert.equal(pattern, 'Order\\s+#\\d+\\s+placed');
    const action = buildPageAssertionAction({ what: 'text', op: 'matches', value: pattern, like: exampleWithMarks(text, marks) });
    assert.deepEqual(JSON.parse(action.value), { what: 'text', op: 'matches', value: 'Order\\s+#\\d+\\s+placed', like: 'Order #… placed' });
    assert.equal(stepSentence(action), 'Check a text on the page reads like “Order #… placed”');
    // The engines judge by the pattern and speak of how it reads.
    const engine = await import('../replay/valueCompare.js');
    const spec = engine.parsePageSpec(action.value);
    assert.equal(engine.judgePage(spec, { text: 'Thanks!\nOrder #987 placed today' }).passed, true);
    const missed = engine.judgePage(spec, { text: 'Order pending' });
    assert.equal(engine.pageFailureMessage(spec, missed), 'A text on the page should read like “Order #… placed” (nothing the page shows does)');
    assert.equal(engine.pageWords(spec), 'a text on the page reads like “Order #… placed”');
    // Typed as a pattern, it still reads as one.
    assert.equal(stepSentence(buildPageAssertionAction({ what: 'text', op: 'matches', value: 'Order #\\d+' })), 'Check a text on the page matches the pattern Order #\\d+');
  });
});

// A scan added from recorder 1.0.30 on looks inside the frames of the page too (replay/a11yCheck.js `frames`).
test('a new accessibility check says that it looks inside frames', async () => {
  const { buildAccessibilityAction } = await import('./ActionBuilder.js');
  const { parseA11ySpec } = await import('../replay/a11yCheck.js');
  const page = buildAccessibilityAction(null, { standard: 'wcag21aa', failOn: 'serious', target: null, known: ['image-alt img', 'image-alt img'] });
  assert.deepEqual(JSON.parse(page.value), { standard: 'wcag21aa', failOn: 'serious', known: ['image-alt img'], frames: true });
  assert.deepEqual([page.actionType, page.locatorValues], ['assert-accessible', []]);
  assert.equal(parseA11ySpec(page.value).frames, true);
  const el = document.createElement('section');
  const part = buildAccessibilityAction(el, { standard: 'wcag22aa', failOn: 'all', target: 'dialog “Checkout”', known: [] }, { selectorsFor: () => ['#checkout'] });
  assert.deepEqual(JSON.parse(part.value), { standard: 'wcag22aa', failOn: 'all', target: 'dialog “Checkout”', known: [], frames: true });
});
