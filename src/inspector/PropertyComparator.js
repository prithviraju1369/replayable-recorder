// Compares a Figma node's styles with an element's computed styles: the inspector's live
// score (compareStyles) and the in-browser replay of a design check (compareProperties).
//
// SHARED WITH THE RUNNER: everything between the "shared core" markers is the same text as
// replayable/runner/src/services/comparisonService.js. IGNORED_FOR_SCORE,
// TOLERANCES, COLOR_TOLERANCE and compareProperty must stay identical on both sides,
// otherwise the inspector, a browser run and a worker run disagree about the same check.
// PropertyComparator.test.js pins the constants and mirrors.test.js compares the block.

// ── shared core (keep identical in both repos) ──────────────────────────────────────────
// Properties ignored from match score (still reported as informational): layout
// properties vary by viewport.
export const IGNORED_FOR_SCORE = new Set([
  'width', 'height',
  'paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom',
  'marginLeft', 'marginRight', 'marginTop', 'marginBottom',
]);

// Numeric tolerance thresholds
export const TOLERANCES = {
  width: 2, height: 2,
  paddingLeft: 1, paddingRight: 1, paddingTop: 1, paddingBottom: 1,
  fontSize: 1, fontWeight: 1, lineHeight: 2, letterSpacing: 0.5,
  opacity: 0.05, gap: 1,
  borderWidth: 1, borderRadius: 1,
  borderTopLeftRadius: 1, borderTopRightRadius: 1,
  borderBottomRightRadius: 1, borderBottomLeftRadius: 1,
};

// Per channel, on the 0..255 scale (alpha included).
export const COLOR_TOLERANCE = 5;

// What a person can choose to compare, by group (`visual_check_data.compareGroups`). Every
// property a design check reads belongs to exactly one group.
export const PROPERTY_GROUPS = {
  color: ['color', 'backgroundColor', 'opacity'],
  typography: ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'textAlign', 'textDecoration', 'textTransform'],
  size: ['width', 'height'],
  spacing: ['paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom', 'marginLeft', 'marginRight', 'marginTop', 'marginBottom', 'gap'],
  border: ['borderWidth', 'borderColor', 'borderRadius', 'borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius'],
};
export const GROUP_IDS = Object.keys(PROPERTY_GROUPS);
// What a new check compares until the person changes it: the groups that count toward the
// verdict of a check without a choice. Size and spacing follow the window.
export const DEFAULT_GROUPS = ['color', 'typography', 'border'];
export function groupOf(prop) { return GROUP_IDS.find(g => PROPERTY_GROUPS[g].includes(prop)) || null; }
// The stored choice → the list of known groups in a fixed order, or null for "no choice"
// (absent, not a list, or nothing known in it): the check then behaves as checks always
// did, every property compared and layout properties for information only.
export function normalizeGroups(value) {
  if (!Array.isArray(value)) return null;
  const chosen = GROUP_IDS.filter(g => value.includes(g));
  return chosen.length ? chosen : null;
}

const COLOR_PROPS = new Set(['color', 'backgroundColor', 'borderColor']);
// CSS and Figma name the same alignment differently.
const TEXT_ALIGN_ALIASES = { start: 'left', end: 'right', justified: 'justify' };
const TEXT_DECORATION_ALIASES = { strikethrough: 'line-through' };
const TEXT_CASE_TO_CSS = { upper: 'uppercase', lower: 'lowercase', title: 'capitalize', original: 'none' };

// 'rgb(1, 2, 3)', 'rgba(1 2 3 / 50%)', 'color(srgb 0.1 0.2 0.3 / 0.5)', '#abc', '#aabbccdd',
// 'transparent' → { r, g, b, a } in 0..1; null for anything else (lab(), named colours:
// the in-page style reader normalises those through a canvas before they get here).
export function parseCssColor(value) {
  const str = String(value == null ? '' : value).trim().toLowerCase();
  if (!str) return null;
  const clamp01 = (n) => Math.min(1, Math.max(0, n));
  const channel = (t) => /%$/.test(t) ? clamp01(parseFloat(t) / 100) : clamp01(parseFloat(t) / 255);
  const alpha = (t) => t == null ? 1 : /%$/.test(t) ? clamp01(parseFloat(t) / 100) : clamp01(parseFloat(t));
  if (str === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  let m = str.match(/^rgba?\(\s*([\d.+-]+%?)[\s,]+([\d.+-]+%?)[\s,]+([\d.+-]+%?)(?:\s*[,/]\s*([\d.+-]+%?))?\s*\)$/);
  if (m) return { r: channel(m[1]), g: channel(m[2]), b: channel(m[3]), a: alpha(m[4]) };
  m = str.match(/^color\(\s*srgb\s+([\d.+-]+%?)\s+([\d.+-]+%?)\s+([\d.+-]+%?)(?:\s*\/\s*([\d.+-]+%?))?\s*\)$/);
  if (m) { const f = (t) => /%$/.test(t) ? clamp01(parseFloat(t) / 100) : clamp01(parseFloat(t)); return { r: f(m[1]), g: f(m[2]), b: f(m[3]), a: alpha(m[4]) }; }
  m = str.match(/^#([0-9a-f]{3,8})$/);
  if (m && [3, 4, 6, 8].includes(m[1].length)) {
    const h = m[1].length <= 4 ? m[1].split('').map(c => c + c).join('') : m[1];
    return { r: parseInt(h.slice(0, 2), 16) / 255, g: parseInt(h.slice(2, 4), 16) / 255, b: parseInt(h.slice(4, 6), 16) / 255, a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1 };
  }
  return null;
}

function toColor(value) {
  if (value && typeof value === 'object') return Number.isFinite(value.r) && Number.isFinite(value.g) && Number.isFinite(value.b) ? value : null;
  return parseCssColor(value);
}
function rawColor(value) {
  if (value && typeof value === 'object') return value.raw != null ? String(value.raw) : 'N/A';
  return String(value);
}

export function colorsMatch(a, b) {
  if (!a || !b) return false;
  const rDiff = Math.abs((a.r * 255) - (b.r * 255));
  const gDiff = Math.abs((a.g * 255) - (b.g * 255));
  const bDiff = Math.abs((a.b * 255) - (b.b * 255));
  const aDiff = Math.abs((a.a ?? 1) - (b.a ?? 1)) * 255;
  return rDiff <= COLOR_TOLERANCE && gDiff <= COLOR_TOLERANCE && bDiff <= COLOR_TOLERANCE && aDiff <= COLOR_TOLERANCE;
}

export function formatColor(c) {
  if (!c) return 'N/A';
  return `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, ${(c.a ?? 1).toFixed(2)})`;
}

const lower = (v) => String(v).toLowerCase().trim();

// One property, one verdict, for both the Figma API's raw enums (UPPER, STRIKETHROUGH,
// JUSTIFIED: what the extension's FigmaService hands over) and their CSS spellings (what
// the runner's figmaService produces).
//   → null when the pair is not comparable and says nothing (see lineHeight), otherwise
//     { match, expected, actual, difference? } with expected/actual ready to display.
// `auto`: the Figma value is automatic (line height left to the font).
export function compareProperty(prop, figmaVal, webVal, { auto = false } = {}) {
  if (COLOR_PROPS.has(prop)) {
    const f = toColor(figmaVal), w = toColor(webVal);
    // A colour the browser reports in a form nobody could read is a visible mismatch,
    // never a silent skip.
    return { match: !!f && !!w && colorsMatch(f, w), expected: f ? formatColor(f) : rawColor(figmaVal), actual: w ? formatColor(w) : rawColor(webVal) };
  }
  if (prop === 'fontFamily') {
    const f = lower(figmaVal).replace(/['"]/g, '');
    const w = lower(webVal).split(',')[0].replace(/['"]/g, '').trim();
    return { match: !!w && !!f && (w.includes(f) || f.includes(w)), expected: figmaVal, actual: webVal };
  }
  if (prop === 'textAlign') {
    const norm = (v) => { const t = lower(v).replace(/^-(webkit|moz)-/, ''); return TEXT_ALIGN_ALIASES[t] || t; };
    return { match: norm(figmaVal) === norm(webVal), expected: figmaVal, actual: webVal };
  }
  if (prop === 'textDecoration') {
    const f = TEXT_DECORATION_ALIASES[lower(figmaVal)] || lower(figmaVal);
    const lines = lower(webVal).split(/\s+/).filter(Boolean);
    // No decoration in the design means none on the page; a decoration in the design must
    // be among the lines the page draws.
    const match = f === 'none' ? (lines.length === 0 || (lines.length === 1 && lines[0] === 'none')) : lines.includes(f);
    return { match, expected: figmaVal, actual: webVal };
  }
  if (prop === 'textTransform') {
    const f = TEXT_CASE_TO_CSS[lower(figmaVal)] || lower(figmaVal);
    // Small caps are a font-variant in CSS, not a text-transform: nothing to compare.
    if (/^small_caps/.test(f)) return null;
    return { match: f === lower(webVal), expected: figmaVal, actual: webVal };
  }
  if (prop === 'fontStyle') {
    const norm = (v) => { const t = lower(v); return t.startsWith('oblique') ? 'italic' : t; };
    return { match: norm(figmaVal) === norm(webVal), expected: figmaVal, actual: webVal };
  }
  // Numeric with tolerance.
  const f = Number(figmaVal);
  const w = typeof webVal === 'number' ? webVal : Number(webVal);
  if (prop === 'lineHeight' && !Number.isFinite(w)) {
    // CSS `line-height: normal` is not a pixel value. When the design also leaves the line
    // height to the font the two agree and there is nothing to measure; when the design
    // sets one, the page not setting any is a mismatch (it used to compare NaN and pass).
    if (auto) return null;
    return { match: false, expected: `${figmaVal}`, actual: 'normal' };
  }
  if (!Number.isFinite(f) || !Number.isFinite(w)) return { match: false, expected: `${figmaVal}`, actual: `${webVal}` };
  const tolerance = TOLERANCES[prop] ?? 0;
  const diff = Math.abs(f - w);
  return { match: diff <= tolerance, expected: `${figmaVal}`, actual: `${webVal}`, difference: diff };
}

// figmaStyles / webStyles: flat { property: value } maps (figmaService.extractStyles and
// the in-page style reader). `figmaStyles.autoProps` (a Set, non-enumerable) names the
// properties whose Figma value is automatic.
// `groups` is the person's choice of what to compare (see PROPERTY_GROUPS). Without one
// nothing changes: every property is compared and the layout ones are informational. With
// one, only the properties of the chosen groups are compared and ALL of them count toward
// the verdict (choosing "size" means asking for it to be checked); the comparable
// properties of the other groups are named in `skippedProperties` and never looked at.
export function compareProperties(figmaStyles, webStyles, { groups = null } = {}) {
  const mismatches = [];
  const propertiesCompared = [];
  const informational = []; // Layout props excluded from score
  const skipped = [];
  const autoProps = figmaStyles.autoProps instanceof Set ? figmaStyles.autoProps : new Set();
  const chosen = normalizeGroups(groups);

  for (const prop of Object.keys(figmaStyles)) {
    const figmaVal = figmaStyles[prop];
    const webVal = webStyles[prop];

    if (figmaVal === undefined || figmaVal === null) continue;
    if (webVal === undefined || webVal === null) continue;

    if (chosen && !chosen.includes(groupOf(prop))) { skipped.push(prop); continue; }

    const verdict = compareProperty(prop, figmaVal, webVal, { auto: autoProps.has(prop) });
    if (!verdict) continue;

    const isIgnored = !chosen && IGNORED_FOR_SCORE.has(prop);
    (isIgnored ? informational : propertiesCompared).push(prop);

    if (!verdict.match) {
      mismatches.push({
        property: prop,
        expected: verdict.expected,
        actual: verdict.actual,
        ...(verdict.difference != null ? { difference: `${Math.round(verdict.difference * 100) / 100}` } : {}),
        ignored: isIgnored,
      });
    }
  }

  // Score only counts non-ignored properties
  const scoredMismatches = mismatches.filter(m => !m.ignored);
  const total = propertiesCompared.length;
  const matched = total - scoredMismatches.length;
  const matchScore = total > 0 ? Math.round((matched / total) * 10000) / 100 : 100;

  return {
    matchScore,
    mismatches,
    propertiesCompared: [...propertiesCompared, ...informational],
    scoredProperties: propertiesCompared,
    informationalProperties: informational,
    // Only for a check with a choice: which groups were compared, which were left out,
    // and the properties that were not looked at because of it.
    ...(chosen ? { groupsCompared: chosen, groupsSkipped: GROUP_IDS.filter(g => !chosen.includes(g)), skippedProperties: skipped } : {}),
    // Pass/fail looks only at scored mismatches (not informational layout diffs).
    passed: scoredMismatches.length === 0,
  };
}
// ── end shared core ──────────────────────────────────────────────────────────────────────

// The inspector panel's view of the SAME comparison a replay makes. figmaStyles is
// services/FigmaService.js extractStyles ({ prop: { value, eligible, auto } }, built from
// the replay's extractor) and webStyles is ElementInspector.getElementStyles (the replay's
// style reader). The entries are flattened and handed to compareProperties above, so the
// score, the compared properties and the mismatches are literally the replay's; `results`
// adds one row per compared property for the panel's table.
// `groups`: the person's choice of what to compare (PROPERTY_GROUPS); none = everything.
export function compareStyles(figmaStyles, webStyles, { groups = null } = {}) {
  const flat = {};
  const autoProps = new Set();
  Object.defineProperty(flat, 'autoProps', { value: autoProps, enumerable: false });
  for (const prop of Object.keys(figmaStyles)) {
    const entry = figmaStyles[prop];
    if (!entry || !entry.eligible) continue;
    // Not design values: visibility, and a dimension that follows its content.
    if (prop === 'visible') continue;
    if (entry.auto && (prop === 'width' || prop === 'height')) continue;
    flat[prop] = entry.value;
    if (entry.auto) autoProps.add(prop);
  }
  const web = {};
  for (const prop of Object.keys(webStyles || {})) {
    const raw = webStyles[prop];
    web[prop] = raw && typeof raw === 'object' && 'value' in raw ? raw.value : raw;
  }

  const comparison = compareProperties(flat, web, { groups });
  const informational = new Set(comparison.informationalProperties);
  const missed = new Map(comparison.mismatches.map(m => [m.property, m]));
  const results = comparison.propertiesCompared.map((prop) => {
    const verdict = compareProperty(prop, flat[prop], web[prop], { auto: autoProps.has(prop) });
    const row = { property: prop, figma: flat[prop], web: web[prop], match: !missed.has(prop), ignored: informational.has(prop) };
    if (verdict.difference != null) row.difference = verdict.difference;
    // Colours and font families are shown formatted; so is a value that is not what it
    // looks like (a line height of `normal`).
    if (COLOR_PROPS.has(prop) || prop === 'fontFamily' || String(verdict.actual) !== String(web[prop])) {
      row.figmaFormatted = String(verdict.expected);
      row.webFormatted = String(verdict.actual);
    }
    return row;
  });
  // Panel order: scored rows first is what compareProperties already gives.
  const total = comparison.scoredProperties.length;
  const mismatched = comparison.mismatches.filter(m => !m.ignored).length;
  return { ...comparison, results, total, matched: total - mismatched, mismatched };
}
