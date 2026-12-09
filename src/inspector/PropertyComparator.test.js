import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareStyles, compareProperties, compareProperty, IGNORED_FOR_SCORE, TOLERANCES, COLOR_TOLERANCE, PROPERTY_GROUPS, GROUP_IDS, DEFAULT_GROUPS, normalizeGroups, groupOf } from './PropertyComparator.js';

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

test('compareStyles keeps the inspector shape and judges every row with the shared comparator', () => {
  const r = compareStyles(
    { color: entry({ r: 1, g: 0, b: 0, a: 1 }), fontSize: entry(16), width: entry(300), textAlign: entry('JUSTIFIED'), textDecoration: entry('STRIKETHROUGH'), textTransform: entry('UPPER'), visible: entry(true), gap: entry(undefined, { eligible: false }) },
    { color: 'color(srgb 1 0 0)', fontSize: 18, width: 320, textAlign: 'justify', textDecoration: 'line-through', textTransform: 'uppercase', gap: 4 },
  );
  assert.deepEqual(r.results.map(x => [x.property, x.match, x.ignored]), [['color', true, false], ['fontSize', false, false], ['textAlign', true, false], ['textDecoration', true, false], ['textTransform', true, false], ['width', false, true]]);
  assert.deepEqual({ matchScore: r.matchScore, total: r.total, matched: r.matched, mismatched: r.mismatched }, { matchScore: 80, total: 5, matched: 4, mismatched: 1 });
  assert.equal(r.results[0].webFormatted, 'rgba(255, 0, 0, 1.00)'); assert.equal(r.results[1].difference, 2);
  assert.equal(r.passed, false); assert.deepEqual(r.mismatches.map(m => m.property), ['fontSize', 'width']);
});

test('compareStyles: line-height normal (NaN from the inspector) is a visible mismatch; a colour nobody can parse too', () => {
  const r = compareStyles({ lineHeight: entry(24), color: entry({ r: 0, g: 0, b: 0, a: 1 }) }, { lineHeight: NaN, color: 'lab(50% 40 59.5)' });
  assert.deepEqual(r.results.map(x => [x.property, x.match, x.webFormatted]), [['lineHeight', false, 'normal'], ['color', false, 'lab(50% 40 59.5)']]);
  assert.equal(compareStyles({ lineHeight: entry(24, { auto: true }) }, { lineHeight: NaN }).results.length, 0);
  assert.equal(compareStyles({ width: entry(100, { auto: true }) }, { width: 500 }).results.length, 0, 'auto-sized dimensions are skipped');
});

test('compareProperties gives the runner\'s result shape (what a browser run reports)', () => {
  const r = compareProperties({ fontSize: 16, width: 100, borderWidth: 2, textDecoration: 'none' }, { fontSize: 16, width: 140, borderWidth: 0, textDecoration: 'underline' });
  assert.deepEqual(Object.keys(r), ['matchScore', 'mismatches', 'propertiesCompared', 'scoredProperties', 'informationalProperties', 'passed']);
  assert.deepEqual(r.mismatches.map(m => [m.property, m.ignored]), [['width', true], ['borderWidth', false], ['textDecoration', false]]);
  assert.equal(r.matchScore, 33.33); assert.equal(r.passed, false);
  assert.equal(compareProperty('textAlign', 'justified', 'justify').match, true);
});

// ── Inspector score === replay score ─────────────────────────────────────────────────────
// The same Figma node and the same element styles through the inspector path
// (FigmaService.extractStyles → compareStyles, what the panel shows while recording) and
// the replay path (replay/figmaStyles → compareProperties, what stepExecutor's visual check
// and the runner's visualChecker report) must give the same score and mismatch list.
import FigmaService from '../services/FigmaService.js';
import { extractStyles as extractReplayStyles } from '../replay/figmaStyles.js';
import { readElementStyles } from '../replay/pageStyles.js';
import ElementInspector from './ElementInspector.js';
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

test('the inspector path and the replay path give the same score and the same mismatches', () => {
  const dom = new JSDOM('<body></body>');
  const w = dom.window;
  w.Element.prototype.getBoundingClientRect = () => ({ width: 120, height: 24, top: 0, left: 0, right: 120, bottom: 24 });
  global.window = w; global.document = w.document; global.getComputedStyle = w.getComputedStyle.bind(w);
  let pairs = 0, withMismatch = 0;
  for (const [nodeName, node] of Object.entries(NODES)) {
    for (const [elName, css] of Object.entries(ELEMENTS)) {
      w.document.body.innerHTML = `<div id="el" style="${css}">x</div>`;
      const el = w.document.getElementById('el');
      // inspector: what the panel computes while recording
      const live = compareStyles(FigmaService.extractStyles(node), new ElementInspector(() => {}).getElementStyles(el));
      // replay: what stepExecutor.visualCheck / the runner's checkVisual compute
      const replay = compareProperties(extractReplayStyles(node), readElementStyles(el));
      const where = `${nodeName} × ${elName}`;
      assert.equal(live.matchScore, replay.matchScore, where);
      assert.deepEqual(live.mismatches, replay.mismatches, where);
      assert.deepEqual(live.propertiesCompared, replay.propertiesCompared, where);
      assert.equal(live.passed, replay.passed, where);
      // the panel's table is the same verdicts, one row per compared property
      assert.deepEqual(live.results.map(r => r.property), replay.propertiesCompared, where);
      assert.deepEqual(live.results.filter(r => !r.match).map(r => r.property).sort(), replay.mismatches.map(m => m.property).sort(), where);
      assert.equal(live.matched, replay.scoredProperties.length - replay.mismatches.filter(m => !m.ignored).length, where);
      pairs++; if (replay.mismatches.length) withMismatch++;
    }
  }
  assert.equal(pairs, 25); assert.ok(withMismatch >= 15 && withMismatch < pairs, `the matrix has both passing and failing pairs (${withMismatch})`);
});

test('the inspector now sees what replay compares: font style, "none" defaults, line-height auto, per-corner radii', () => {
  const text = FigmaService.extractStyles(NODES.text);
  assert.equal(text.fontStyle.value, 'italic'); assert.equal(text.textDecoration.value, 'none'); assert.equal(text.textTransform.value, 'none');
  assert.equal(FigmaService.extractStyles(NODES.textAutoLineHeight).lineHeight.auto, true);
  assert.equal(FigmaService.extractStyles(NODES.smallCaps).textTransform.eligible, false);
  const frame = FigmaService.extractStyles(NODES.frame);
  assert.equal(frame.borderTopRightRadius.value, 8); assert.equal(frame.borderWidth.value, 2); assert.equal(frame.gap.value, 8);
  assert.equal(frame.width, undefined, 'a hug width is not compared');
});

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

test('with a choice the panel and the replay still agree, for every pair and several choices', () => {
  const dom = new JSDOM('<body></body>');
  const w = dom.window;
  w.Element.prototype.getBoundingClientRect = () => ({ width: 120, height: 24, top: 0, left: 0, right: 120, bottom: 24 });
  global.window = w; global.document = w.document; global.getComputedStyle = w.getComputedStyle.bind(w);
  let changedVerdict = 0;
  for (const groups of [['color'], ['typography'], ['border'], ['size', 'spacing'], DEFAULT_GROUPS, GROUP_IDS]) {
    for (const [nodeName, node] of Object.entries(NODES)) {
      for (const [elName, css] of Object.entries(ELEMENTS)) {
        w.document.body.innerHTML = `<div id="el" style="${css}">x</div>`;
        const el = w.document.getElementById('el');
        const live = compareStyles(FigmaService.extractStyles(node), new ElementInspector(() => {}).getElementStyles(el), { groups });
        const replay = compareProperties(extractReplayStyles(node), readElementStyles(el), { groups });
        const where = `${groups.join('+')}: ${nodeName} × ${elName}`;
        assert.equal(live.matchScore, replay.matchScore, where);
        assert.deepEqual(live.mismatches, replay.mismatches, where);
        assert.deepEqual(live.propertiesCompared, replay.propertiesCompared, where);
        assert.deepEqual(live.groupsCompared, replay.groupsCompared, where);
        assert.deepEqual(live.results.map(r => r.property), replay.propertiesCompared, where);
        // nothing outside the chosen groups is compared, nothing is merely informational
        for (const prop of replay.propertiesCompared) assert.ok(groups.includes(groupOf(prop)), `${where}: ${prop}`);
        assert.deepEqual(replay.informationalProperties, [], where);
        assert.ok(live.results.every(r => r.ignored === false), where);
        if (replay.passed !== compareProperties(extractReplayStyles(node), readElementStyles(el)).passed) changedVerdict++;
      }
    }
  }
  assert.ok(changedVerdict > 0, 'at least one pair is judged differently because of the choice');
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
