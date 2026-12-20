import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareProperties, compareProperty, IGNORED_FOR_SCORE, TOLERANCES, COLOR_TOLERANCE, PROPERTY_GROUPS, GROUP_IDS, DEFAULT_GROUPS, normalizeGroups, groupOf } from './PropertyComparator.js';

// PINNED: the runner's runner/src/services/comparisonService.test.js asserts the very same
// literals. Changing a value here means changing it there (and in both modules), or the
// inspector, a browser run and a worker run score the same check differently.
test('shared constants are pinned (must equal the runner\'s comparisonService)', () => {
  assert.deepEqual([...IGNORED_FOR_SCORE].sort(), ['height', 'marginBottom', 'marginLeft', 'marginRight', 'marginTop', 'paddingBottom', 'paddingLeft', 'paddingRight', 'paddingTop', 'width']);
  assert.deepEqual(TOLERANCES, {
    width: 2, height: 2,
    paddingLeft: 1, paddingRight: 1, paddingTop: 1, paddingBottom: 1,
    fontSize: 1, fontWeight: 1, lineHeight: 2, letterSpacing: 0.5,
    opacity: 0.05, gap: 1,
    borderWidth: 1, borderRadius: 1,
    borderTopLeftRadius: 1, borderTopRightRadius: 1,
    borderBottomRightRadius: 1, borderBottomLeftRadius: 1,
  });
  assert.equal(COLOR_TOLERANCE, 5);
});

const entry = (value, extra = {}) => ({ value, eligible: true, auto: false, ...extra });

test('compareProperties gives the runner\'s result shape (what a browser run reports)', () => {
  const r = compareProperties({ fontSize: 16, width: 100, borderWidth: 2, textDecoration: 'none' }, { fontSize: 16, width: 140, borderWidth: 0, textDecoration: 'underline' });
  assert.deepEqual(Object.keys(r), ['matchScore', 'mismatches', 'propertiesCompared', 'scoredProperties', 'informationalProperties', 'rows', 'passed']);
  assert.deepEqual(r.mismatches.map(m => [m.property, m.ignored]), [['width', true], ['borderWidth', false], ['textDecoration', false]]);
  assert.equal(r.matchScore, 33.33); assert.equal(r.passed, false);
  assert.equal(compareProperty('textAlign', 'justified', 'justify').match, true);
});

// ── Real designs against real elements ───────────────────────────────────────────────────
// The recorder's "now" line and a run in this browser use ONE path (replay/figmaStyles →
// compareProperties → replay/designReport.js); these pairs exercise it on a DOM.
import { extractStyles as extractReplayStyles } from '../replay/figmaStyles.js';
import { readElementStyles } from '../replay/pageStyles.js';
import { JSDOM } from 'jsdom';

const NODES = {
  text: { type: 'TEXT', absoluteBoundingBox: { width: 120, height: 24 }, style: { fontFamily: 'Inter', fontSize: 16, fontWeight: 600, lineHeightPx: 24, letterSpacing: 0.2, textAlignHorizontal: 'JUSTIFIED', italic: true }, fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } }] },
  textAutoLineHeight: { type: 'TEXT', style: { fontFamily: 'Inter', fontSize: 16, fontWeight: 400, lineHeightPx: 19.4, lineHeightUnit: 'INTRINSIC_%', textDecoration: 'STRIKETHROUGH', textCase: 'UPPER' }, fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } }] },
  smallCaps: { type: 'TEXT', style: { fontFamily: 'Inter', fontSize: 12, fontWeight: 400, lineHeightPx: 16, textCase: 'SMALL_CAPS' } },
  frame: { type: 'FRAME', absoluteBoundingBox: { width: 320, height: 48 }, layoutMode: 'HORIZONTAL', layoutSizingHorizontal: 'HUG', paddingLeft: 16, paddingRight: 16, itemSpacing: 8, opacity: 0.9,
    fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 } }], strokes: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } }], strokeWeight: 2, rectangleCornerRadii: [4, 8, 0, 0] },
  rounded: { type: 'RECTANGLE', absoluteBoundingBox: { width: 40, height: 40 }, cornerRadius: 6, fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 1, a: 1 }, opacity: 0.5 }] },
};
const ELEMENTS = {
  matchingText: 'width: 120px; color: rgb(255, 0, 0); font-family: Inter; font-size: 16px; font-weight: 600; font-style: italic; line-height: 24px; letter-spacing: 0.2px; text-align: justify; text-transform: none',
  driftedText: 'color: #00f; font-family: Arial; font-size: 18px; font-weight: 400; font-style: normal; text-align: left; text-transform: uppercase; text-decoration-line: underline',
  struck: 'color: rgb(0, 0, 0); font-family: Inter; font-size: 16px; font-weight: 400; font-style: normal; text-transform: uppercase; text-decoration-line: line-through',
  box: 'background-color: rgb(255, 255, 255); border-top-width: 1px; border-top-color: rgb(0, 0, 0); border-top-left-radius: 4px; border-top-right-radius: 2px; display: flex; column-gap: 12px; padding-left: 16px; padding-right: 8px; opacity: 0.9',
  blue: 'background-color: rgba(0, 0, 255, 0.5); border-top-left-radius: 6px; opacity: 1',
};

// ── choosing what a design check compares (visualCheckData.compareGroups) ──────────────
// PINNED like the tolerances: the runner's comparisonService.test.js asserts the same literals.
test('groups are pinned (must equal the runner\'s comparisonService)', () => {
  assert.deepEqual(GROUP_IDS, ['color', 'typography', 'size', 'spacing', 'border']);
  assert.deepEqual(DEFAULT_GROUPS, ['color', 'typography', 'border']);
  assert.deepEqual(PROPERTY_GROUPS, {
    color: ['color', 'backgroundColor', 'opacity'],
    typography: ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'textAlign', 'textDecoration', 'textTransform'],
    size: ['width', 'height'],
    spacing: ['paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom', 'marginLeft', 'marginRight', 'marginTop', 'marginBottom', 'gap'],
    border: ['borderWidth', 'borderColor', 'borderRadius', 'borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius'],
  });
  for (const none of [undefined, null, 'color', {}, [], ['shadow']]) assert.equal(normalizeGroups(none), null);
  assert.deepEqual(normalizeGroups(['border', 'color', 'shadow']), ['color', 'border']);
  assert.equal(groupOf('gap'), 'spacing'); assert.equal(groupOf('opacity'), 'color'); assert.equal(groupOf('visible'), null);
});

test('the default choice gives the verdict of a check without a choice (so an engine from before the choice agrees)', () => {
  const dom = new JSDOM('<body></body>');
  const w = dom.window;
  w.Element.prototype.getBoundingClientRect = () => ({ width: 120, height: 24, top: 0, left: 0, right: 120, bottom: 24 });
  global.window = w; global.document = w.document; global.getComputedStyle = w.getComputedStyle.bind(w);
  for (const [nodeName, node] of Object.entries(NODES)) {
    if (nodeName === 'frame') continue;   // has a gap, which counts without a choice and is "spacing" with one
    for (const [elName, css] of Object.entries(ELEMENTS)) {
      w.document.body.innerHTML = `<div id="el" style="${css}">x</div>`;
      const el = w.document.getElementById('el');
      const none = compareProperties(extractReplayStyles(node), readElementStyles(el));
      const chosen = compareProperties(extractReplayStyles(node), readElementStyles(el), { groups: DEFAULT_GROUPS });
      assert.equal(chosen.passed, none.passed, `${nodeName} × ${elName}`);
      assert.equal(chosen.matchScore, none.matchScore, `${nodeName} × ${elName}`);
    }
  }
});

// ── ticking single things (what a test compares: sessions.design_compare) ───────────────
import { COMPARE_THINGS, THING_IDS, DEFAULT_THINGS, normalizeThings, thingOf } from './PropertyComparator.js';
test('things are pinned (must equal the runner\'s comparisonService)', () => {
  assert.deepEqual(THING_IDS, ['color', 'backgroundColor', 'opacity', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'fontStyle', 'textAlign', 'textDecoration', 'textTransform', 'borderRadius', 'borderWidth', 'borderColor', 'width', 'height', 'padding', 'gap']);
  assert.deepEqual(DEFAULT_THINGS, THING_IDS.slice(0, 15));
  assert.equal(Object.keys(COMPARE_THINGS).length, 19);
  assert.equal(thingOf('paddingLeft'), 'padding'); assert.equal(thingOf('borderTopLeftRadius'), 'borderRadius'); assert.equal(thingOf('visible'), null);
  for (const none of [undefined, null, 'color', {}, [], ['shadow']]) assert.equal(normalizeThings(none), null);
  assert.deepEqual(normalizeThings(['gap', 'color', 'shadow']), ['color', 'gap']);
});
test('ticked things: only they are compared, and each compared property has a row', () => {
  const r = compareProperties({ fontSize: 16, color: 'rgba(0, 0, 0, 1.00)', width: 100 }, { fontSize: 14, color: 'rgb(0, 0, 0)', width: 300 }, { things: ['fontSize', 'color'] });
  assert.deepEqual(r.rows.map(x => [x.property, x.match]).sort(), [['color', true], ['fontSize', false]]);
  assert.deepEqual(r.thingsCompared, ['color', 'fontSize']);
  assert.equal(r.passed, false);
});
