// How a design check is reported, the same in every place a test runs. The block between
// the "shared core" markers is the same text as the platform's
// qa-automation-main/runner/src/engine/visualChecker.js (mirrors.test.js compares them):
// the parts of a check, whose choice of things it compares, the report and its sentences.
import { compareProperties, normalizeThings, normalizeGroups, thingsOfGroups, thingOf, DEFAULT_THINGS } from '../inspector/PropertyComparator.js';

// ── shared core (keep identical in both repos) ──────────────────────────────────────────
export function visualSelectors(vcd) {
  const chain = Array.isArray(vcd?.elementSelectors) ? vcd.elementSelectors.filter(Boolean) : [];
  return chain.length ? chain : [vcd?.elementSelector].filter(Boolean);
}

/** The parts of the page a design is compared with: `parts`, or the one element of an older check. */
export function partsOf(vcd) {
  const list = Array.isArray(vcd?.parts) ? vcd.parts.filter(p => p && typeof p === 'object') : [];
  const parts = list
    .map((p, i) => ({ key: String(p.key || `p${i + 1}`), selectors: visualSelectors(p), text: p.elementText || null, label: p.elementLabel || null, off: p.off === true }))
    .filter(p => p.selectors.length);
  if (parts.length) return parts;
  const single = visualSelectors(vcd);
  return single.length ? [{ key: 'p1', selectors: single, text: vcd?.elementText || null, label: vcd?.elementLabel || null, off: false }] : [];
}

/** The things a design compares and whose choice it is: its own, the test's (written by the backend), or the standard set. */
export function choiceOf(vcd) {
  const own = normalizeThings(vcd?.compareThings);
  if (own) return { things: own, choice: ['test', 'default'].includes(vcd.compareChoice) ? vcd.compareChoice : 'design' };
  const groups = normalizeGroups(vcd?.compareGroups);
  if (groups) return { things: thingsOfGroups(groups), choice: 'design' };
  return { things: DEFAULT_THINGS, choice: 'default' };
}

const WORDS = { color: 'text colour', backgroundColor: 'background', fontFamily: 'font', fontWeight: 'weight', fontStyle: 'italic', textAlign: 'alignment', textDecoration: 'underline', textTransform: 'capitals', borderRadius: 'corner radius' };
/** A property in a person's words: "font size", "corner radius", "background". */
export function propertyWords(prop) {
  return WORDS[prop] || String(prop).replace(/([A-Z])/g, ' $1').toLowerCase().replace(/^border (top|bottom) (left|right) radius$/, '$1 $2 corner').replace(/^padding (\w+)$/, '$1 padding');
}
/** A compared value as a person reads it: a colour as #RRGGBB (with "at 50%" when see-through), a number without a tail of zeros. */
export function sayValue(value) {
  const s = String(value ?? '');
  const m = s.match(/^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/);
  if (m) {
    const hex = '#' + [m[1], m[2], m[3]].map(n => Number(n).toString(16).padStart(2, '0')).join('').toUpperCase();
    const a = Number(m[4]);
    return a >= 0.995 ? hex : a <= 0.005 ? 'no colour' : `${hex} at ${Math.round(a * 100)}%`;
  }
  const n = Number(s);
  return s !== '' && Number.isFinite(n) ? String(Math.round(n * 100) / 100) : s;
}

const named = (vcd) => String(vcd?.figmaNodeName || vcd?.label || '').replace(/\s+/g, ' ').trim();
const partSaid = (part, n) => part.label || (n > 1 ? `part ${n}` : 'the part of the page');

/** The report of one design check from what each part gave (see the head of visualChecker.js). */
export function designReport(vcd, fileKey, { things, choice }, parts, extra = {}) {
  const compared = parts.filter(p => p.found);
  const rows = compared.flatMap(p => p.rows);
  const different = rows.filter(r => !r.match);
  const missing = parts.filter(p => !p.off && p.found === false);
  const verdict = extra.notCompared ? 'not-compared' : missing.length ? 'missing' : different.length ? 'different' : 'same';
  const name = named(vcd);
  let errorMessage = null;
  if (extra.notCompared) errorMessage = extra.notCompared.message;
  else if (missing.length) errorMessage = missing[0].reason || `${missing.length === 1 ? `${capital(partSaid(missing[0], parts.indexOf(missing[0]) + 1))} was` : `${missing.length} parts of the page were`} not found on the page${name ? `, so ${missing.length === 1 ? 'it' : 'they'} could not be compared with the design “${name}”` : ''}`;
  else if (different.length) {
    // The same difference on several parts is said once ("on all 6 parts"), not six times.
    const groups = new Map();
    for (const p of compared) for (const r of p.rows.filter(x => !x.match)) {
      const words = `${propertyWords(r.property)} is ${sayValue(r.actual)} on the page and ${sayValue(r.expected)} in Figma`;
      groups.set(words, [...(groups.get(words) || []), p]);
    }
    const said = [...groups].map(([words, on]) => (compared.length < 2 ? words
      : on.length === compared.length ? `${words} on all ${on.length} parts`
        : on.length > 1 ? `${words} on ${on.length} of the ${compared.length} parts`
          : `${words}${on[0].label ? ` (${on[0].label})` : ''}`));
    errorMessage = `${different.length} difference${different.length === 1 ? '' : 's'} from the design${name ? ` “${name}”` : ''}: ${said.slice(0, 3).join('; ')}${said.length > 3 ? `; and ${said.length - 3} more` : ''}`;
  }
  return {
    kind: 'design', verdict,
    design: { fileKey: fileKey || null, fileName: vcd?.figmaFileName || null, nodeId: vcd?.figmaNodeId || null, nodeName: name || null },
    things, choice, parts,
    differences: different.length, partsCompared: compared.length, partsOff: parts.filter(p => p.off).length,
    ...(extra.notCompared ? { notCompared: extra.notCompared } : {}),
    // What results always carried, kept for the lists and reports that read them.
    matchScore: rows.length ? Math.round(((rows.length - different.length) / rows.length) * 10000) / 100 : (verdict === 'same' ? 100 : 0),
    mismatches: [
      ...missing.map(p => ({ property: 'element', expected: p.tried || p.label || 'the part of the page', actual: 'not found', ...(p.label ? { part: p.label } : {}) })),
      ...compared.flatMap(p => p.rows.filter(r => !r.match).map(r => ({ property: r.property, expected: r.expected, actual: r.actual, ...(p.label ? { part: p.label } : {}) }))),
      ...(extra.notCompared ? [{ property: 'config', expected: 'the design in Figma', actual: extra.notCompared.message }] : []),
    ],
    propertiesCompared: [...new Set(rows.map(r => r.property))],
    passed: verdict === 'same',
    ...(errorMessage ? { errorMessage } : {}),
    selectorUsed: compared[0]?.selectorUsed ?? null,
    locatorLog: (compared[0] || missing[0])?.locatorLog ?? null,
  };
}
const capital = (s) => s ? s[0].toUpperCase() + s.slice(1) : s;

/** A part that is not compared: switched off on the test's page. */
export const partOff = (part) => ({ key: part.key, label: part.label, off: true });
/** A part that was not found, or is another element now (`reason`). */
export const partMissing = (part, more = {}) => ({ key: part.key, label: part.label, found: false, tried: part.selectors[0], ...more });
/** Why a part whose text changed is not compared: the selector may have landed on another element. */
export const otherElementReason = (mismatch) => `The design check found something other than what was recorded: it read “${mismatch.expected}” then and reads “${mismatch.actual}” now`;
/** A part that was found: every ticked thing of it, compared with the design. */
export function partCompared(part, index, total, figmaStyles, webStyles, things, identity = {}) {
  const rows = compareProperties(figmaStyles, webStyles, { things }).rows.map(r => ({ thing: thingOf(r.property), ...r }));
  return { key: part.key, label: part.label || (total > 1 ? `part ${index + 1}` : null), found: true, ...identity, rows, differences: rows.filter(r => !r.match).length };
}
/** The report when Figma could not be read, or the check names no design: nothing compared, and why. */
export function notComparedReport(vcd, fileKey, picked, parts, code, message) {
  return designReport(vcd, fileKey, picked, parts.map(p => (p.off ? partOff(p) : { key: p.key, label: p.label })), { notCompared: { code, message } });
}
export const NO_DESIGN_MESSAGE = 'This check does not say which Figma design or which part of the page to compare. Add it again in the recorder.';
// ── end shared core ──────────────────────────────────────────────────────────────────────
