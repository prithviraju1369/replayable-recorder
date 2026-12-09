// "Page is accessible" checks (`assert-accessible`): how an axe-core scan is asked for and
// judged, and the plain words people read. One meaning in every place that runs it: the
// runner, the extension's in-browser replay and the recorder's live preview.
//
// WHOLE-FILE MIRROR: identical, byte for byte, to the extension's src/replay/a11yCheck.js
// (runner/src/engine/mirrors.test.js compares them). Change both. No imports.
//
// The step's `value` is JSON: { standard, failOn, target?, known?, ignore?, bestPractice?, frames?, partNames? }.
//   standard  wcag2a | wcag2aa | wcag21aa (default) | wcag22aa
//   failOn    critical | serious (default: critical and serious) | all
//   target    how the checked part reads ("dialog “Checkout”"); absent = the whole page,
//             and the step's locators are empty. With a part, the locators find it.
//   known     ["<rule> <where>", …]: problems accepted when the check was added. They are
//             listed but never fail or warn, so only NEW problems do.
//   ignore    CSS selectors of parts left out of the scan (axe's `exclude`): what the code leaves
//             out, or what a person left out on the test page or from a run's finding. Desktop app
//             1.1.39, recorder 1.0.30 (backend stepVersions.js, stepCode.js recorderNeeds).
//   bestPractice  true: also axe's best-practice rules (one main heading on a page, …), beyond
//             the standard. Desktop app 1.1.39, recorder 1.0.30.
//   frames    true: the scan also looks inside the frames of the page (a chat window, a payment
//             form), as axe does where it is loaded in every frame (Playwright's AxeBuilder, the
//             WebDriver packages). Steps added since 2026-12-06 and tests from code say it; desktop
//             app 1.1.40, recorder 1.0.30. A scan without it looks at the top page only, as it
//             always did, and its result says how many frames it passed by (`framesNotScanned`).
//   partNames { selector: words }: how a person reads each part left out ("the chat window").
//             The dashboard's alone: no engine reads it.
// A scan without the last four finds exactly what it always did.
// Automated rules find part of what a person would (about a third to a half); the words
// below never claim the page "is accessible", only that no problem of these kinds was found.

export const DEFAULT_STANDARD = 'wcag21aa';
export const DEFAULT_FAIL_ON = 'serious';
export const STANDARDS = {
  wcag2a: { label: 'WCAG 2.0 A', tags: ['wcag2a'] },
  wcag2aa: { label: 'WCAG 2.0 AA', tags: ['wcag2a', 'wcag2aa'] },
  wcag21aa: { label: 'WCAG 2.1 AA', tags: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
  wcag22aa: { label: 'WCAG 2.2 AA', tags: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
};
export const FAIL_ON = {
  critical: { label: 'Critical only', impacts: ['critical'] },
  serious: { label: 'Critical and serious', impacts: ['critical', 'serious'] },
  all: { label: 'Every problem', impacts: ['critical', 'serious', 'moderate', 'minor'] },
};
export const IMPACT_ORDER = ['critical', 'serious', 'moderate', 'minor'];
const MAX_NODES = 10;     // places kept per problem (the count stays exact)
const HTML_LENGTH = 200;

export function parseA11ySpec(value) {
  let spec = value;
  if (typeof value === 'string') {
    if (!value.trim()) spec = {};
    else { try { spec = JSON.parse(value); } catch (e) { throw new Error('The settings of this check cannot be read (its value is not valid JSON)'); } }
  }
  spec = spec && typeof spec === 'object' ? spec : {};
  const ignore = Array.isArray(spec.ignore) ? spec.ignore.filter(s => typeof s === 'string' && s.trim()).map(s => s.trim()).slice(0, 20) : [];
  return {
    standard: STANDARDS[spec.standard] ? spec.standard : DEFAULT_STANDARD,
    failOn: FAIL_ON[spec.failOn] ? spec.failOn : DEFAULT_FAIL_ON,
    target: spec.target ? String(spec.target) : null,
    known: Array.isArray(spec.known) ? spec.known.map(String) : [],
    // Only when there are some, or when it is on: a step as recorded reads exactly as it always did.
    ...(ignore.length ? { ignore } : {}),
    ...(spec.bestPractice === true ? { bestPractice: true } : {}),
    ...(spec.frames === true ? { frames: true } : {}),
  };
}

// What axe.run is given: only the rules of the chosen standard (and its best practices when
// asked), and only the results we show.
export const BEST_PRACTICE_TAG = 'best-practice';
export function axeOptions(spec) {
  const s = STANDARDS[spec && spec.standard] || STANDARDS[DEFAULT_STANDARD];
  // `iframes`: inside the frames only where the step says so. Said also when it does not, so that a
  // scan of the top page stays one after a step before it has put axe into the frames.
  return { runOnly: { type: 'tag', values: spec && spec.bestPractice === true ? [...s.tags, BEST_PRACTICE_TAG] : s.tags }, resultTypes: ['violations', 'incomplete'], iframes: !!(spec && spec.frames === true) };
}

// The frames a scan of the top page passes by: those in the scanned part that show something (they
// have a box on the page) and stand outside every part left out. It runs IN the page, so it reads
// nothing but its two arguments: the scanned element (null: the page) and the parts left out.
export function framesPassedBy(el, ignore) {
  const root = el && el.nodeType === 1 ? el : document;
  const out = Array.isArray(ignore) ? ignore : [];
  const list = Array.from(root.querySelectorAll('iframe, frame'));
  if (root !== document && /^i?frame$/i.test(root.tagName)) list.push(root);
  let n = 0;
  for (const f of list) {
    const box = f.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) continue;
    const style = getComputedStyle(f);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    let left = false;
    for (const sel of out) { try { if (f.closest(sel)) { left = true; break; } } catch (e) { /* not a selector: the scan itself says so */ } }
    if (!left) n++;
  }
  return n;
}

// What a run's page says of them. A scan that looks inside frames says it only of a frame it could
// not get into; a scan of the top page says where the tick is.
export function framesWords(details) {
  const n = Math.floor(Number(details && details.framesNotScanned)) || 0;
  if (n <= 0) return null;
  const frames = `${n} ${n === 1 ? 'frame' : 'frames'} of the page`;
  return details.frames === true
    ? `This scan could not look inside ${frames}.`
    : `This scan did not look inside ${frames}. To scan ${n === 1 ? 'it' : 'them'} too, tick “Also inside frames” on the step.`;
}

// Plain words for the rules people meet most: [one, many]. Others use axe's own `help`.
const RULE_WORDS = {
  'image-alt': ['image has no description', 'images have no description'],
  'input-image-alt': ['image button has no description', 'image buttons have no description'],
  'role-img-alt': ['image has no description', 'images have no description'],
  'svg-img-alt': ['image has no description', 'images have no description'],
  'area-alt': ['image map area has no description', 'image map areas have no description'],
  'object-alt': ['embedded object has no description', 'embedded objects have no description'],
  'button-name': ['button has no name a screen reader can read', 'buttons have no name a screen reader can read'],
  'link-name': ['link has no name a screen reader can read', 'links have no name a screen reader can read'],
  'label': ['form field has no label', 'form fields have no label'],
  'select-name': ['dropdown has no label', 'dropdowns have no label'],
  'aria-input-field-name': ['input has no label', 'inputs have no label'],
  'aria-toggle-field-name': ['toggle has no label', 'toggles have no label'],
  'aria-command-name': ['button or menu item has no name', 'buttons or menu items have no name'],
  'color-contrast': ['text is too faint against its background', 'texts are too faint against their background'],
  'link-in-text-block': ['link can only be told apart by its colour', 'links can only be told apart by their colour'],
  'html-has-lang': ['page does not say its language', 'pages do not say their language'],
  'html-lang-valid': ['page names a language that does not exist', 'pages name a language that does not exist'],
  'document-title': ['page has no title', 'pages have no title'],
  'frame-title': ['frame has no title', 'frames have no title'],
  'duplicate-id-aria': ['id used for labels is not unique', 'ids used for labels are not unique'],
  'aria-required-attr': ['element is missing a required ARIA attribute', 'elements are missing a required ARIA attribute'],
  'aria-valid-attr-value': ['ARIA attribute has a wrong value', 'ARIA attributes have a wrong value'],
  'aria-valid-attr': ['ARIA attribute does not exist', 'ARIA attributes do not exist'],
  'aria-allowed-attr': ['ARIA attribute is not allowed on its element', 'ARIA attributes are not allowed on their elements'],
  'aria-hidden-focus': ['hidden element can still be reached with the keyboard', 'hidden elements can still be reached with the keyboard'],
  'aria-required-children': ['element is missing the parts its role needs', 'elements are missing the parts their role needs'],
  'aria-required-parent': ['element is outside the container its role needs', 'elements are outside the container their role needs'],
  'list': ['list holds something that is not a list item', 'lists hold something that is not a list item'],
  'listitem': ['list item is not inside a list', 'list items are not inside a list'],
  'nested-interactive': ['control is placed inside another control', 'controls are placed inside other controls'],
  'scrollable-region-focusable': ['scrolling area cannot be reached with the keyboard', 'scrolling areas cannot be reached with the keyboard'],
  'meta-viewport': ['page stops people from zooming in', 'pages stop people from zooming in'],
  'target-size': ['touch target is too small', 'touch targets are too small'],
  'autocomplete-valid': ['field has a wrong autocomplete value', 'fields have a wrong autocomplete value'],
  'video-caption': ['video has no captions', 'videos have no captions'],
  'td-headers-attr': ['table cell points at a header that is not there', 'table cells point at headers that are not there'],
  'th-has-data-cells': ['table header has no cells under it', 'table headers have no cells under them'],
  'bypass': ['page has no way to skip to the main content', 'pages have no way to skip to the main content'],
  // Best practices (bestPractice): the ones met most.
  'page-has-heading-one': ['page has no main heading', 'pages have no main heading'],
  'heading-order': ['heading skips a level', 'headings skip a level'],
  'empty-heading': ['heading has no text', 'headings have no text'],
  'landmark-one-main': ['page has no part marked as its main content', 'pages have no part marked as their main content'],
  'image-redundant-alt': ['image description repeats the text beside it', 'image descriptions repeat the text beside them'],
};

export function problemWords(rule, count, help) {
  const w = RULE_WORDS[rule];
  if (w) return `${count} ${count === 1 ? w[0] : w[1]}`;
  const text = String(help || rule || 'accessibility rule').replace(/\.$/, '');
  return `${text} (${count} ${count === 1 ? 'place' : 'places'})`;
}

const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
// axe names a place by a selector path; inside frames or shadow roots it is a list.
const whereOf = (target) => (Array.isArray(target) ? target.map(t => (Array.isArray(t) ? t.join(' >> ') : String(t))).join(' >> ') : String(target || ''));
export function knownKey(rule, where) { return `${rule} ${where}`; }

function nodeDetail(rule, node) {
  if (rule !== 'color-contrast') return null;
  const d = ((node.any || [])[0] || {}).data || {};
  if (d.contrastRatio == null) return null;
  return `contrast ${Number(d.contrastRatio).toFixed(1)}:1, needs ${d.expectedContrastRatio || '4.5:1'}`;
}

// The "How to fix" link is shown as a link in the dashboard: only axe's own help pages are
// kept. Results come from a page that may be hostile, so anything else (a javascript: URL a
// page could plant) is dropped.
export function safeHelpUrl(url) {
  return /^https:\/\/dequeuniversity\.com\//.test(String(url || '')) ? String(url) : null;
}

function summarizeGroup(list) {
  return (list || []).map(v => {
    const nodes = v.nodes || [];
    return {
      rule: String(v.id || ''), impact: IMPACT_ORDER.includes(v.impact) ? v.impact : 'minor', help: String(v.help || ''), helpUrl: safeHelpUrl(v.helpUrl),
      criteria: (v.tags || []).filter(t => /^wcag\d{3,4}$/.test(t)).map(t => t.replace(/^wcag(\d)(\d)(\d+)$/, '$1.$2.$3')),
      count: nodes.length,
      nodes: nodes.slice(0, MAX_NODES).map(n => ({ where: whereOf(n.target), html: clip(n.html, HTML_LENGTH), detail: nodeDetail(v.id, n) })),
      allWhere: nodes.map(n => whereOf(n.target)),
    };
  }).sort((a, b) => IMPACT_ORDER.indexOf(a.impact) - IMPACT_ORDER.indexOf(b.impact) || b.count - a.count);
}

// axe's result, kept to what is shown and judged.
export function summarizeAxe(raw) {
  return { problems: summarizeGroup(raw && raw.violations), review: summarizeGroup(raw && raw.incomplete) };
}

// Pass, warn or fail. A problem whose impact is in `failOn` fails the step; any other
// problem warns. Places in `known` are counted apart and neither fail nor warn.
export function judgeA11y(summary, specIn) {
  const spec = parseA11ySpec(specIn);
  const failImpacts = FAIL_ON[spec.failOn].impacts;
  const known = new Set(spec.known);
  const failing = [], warnings = [];
  let knownCount = 0;
  for (const p of summary.problems || []) {
    const fresh = p.allWhere.filter(w => !known.has(knownKey(p.rule, w)));
    knownCount += p.allWhere.length - fresh.length;
    if (!fresh.length) continue;
    const entry = { ...p, count: fresh.length, nodes: p.nodes.filter(n => !known.has(knownKey(p.rule, n.where))), words: problemWords(p.rule, fresh.length, p.help) };
    (failImpacts.includes(p.impact) ? failing : warnings).push(entry);
  }
  const review = (summary.review || []).map(p => ({ ...p, words: problemWords(p.rule, p.count, p.help) }));
  const strip = (list) => list.map(({ allWhere, ...rest }) => rest);
  // How many parts were left out and whether best practices were asked for, so that a run's
  // page never reads "no problems" as the whole page; said only when so.
  return { passed: failing.length === 0, failing: strip(failing), warnings: strip(warnings), review: strip(review), knownCount, standard: spec.standard, failOn: spec.failOn, target: spec.target,
    ...(spec.ignore ? { leftOut: spec.ignore.length } : {}), ...(spec.bestPractice ? { bestPractice: true } : {}), ...(spec.frames ? { frames: true } : {}) };
}

const scopeWords = (target) => (target ? `${target.charAt(0).toUpperCase()}${target.slice(1)}` : 'The page');
const rulesWords = (judged) => `${STANDARDS[judged.standard].label}${judged.bestPractice ? ' and best practices' : ''}`;

// "The page: 2 images have no description; 1 button has no name a screen reader can read (WCAG 2.1 AA)".
export function a11yFailureMessage(judged) {
  return `${scopeWords(judged.target)}: ${judged.failing.map(p => p.words).join('; ')} (${rulesWords(judged)})`;
}
export function a11yWarningMessage(judged) {
  if (!judged.warnings.length) return null;
  return `Less serious accessibility problems: ${judged.warnings.map(p => p.words).join('; ')}`;
}
