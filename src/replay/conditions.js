// Loops and conditions at replay. The platform unrolls a test's blocks when it makes a run
// (backend lib/stepBlocks.js), so an engine sees a flat list. Two things are left to it:
//
//   - a `condition` step looks at the page and decides whether the steps of its block run
//     this time: an element is shown / is not shown, a text is on the page / is not. It
//     never fails a run by what it finds: both answers are answers.
//   - or it looks at a value the run remembered (`when: 'value'`, an "only if" block): the
//     status a call answered, a number read earlier. No look at the page and no wait: the
//     value is compared once, the way every value check compares (valueCompare.js, handed
//     in, since this file imports nothing). A value that cannot be compared the way it is
//     asked (a word where a number is asked for) fails the step, and its block is skipped:
//     a question that cannot be asked is no "no". No sentence says the value.
//   - a step that carries `when_keys` runs only when every one of those conditions held;
//     otherwise it is reported as not run (skipped), with the reason. A condition that is
//     itself not run did not hold (that is how a "repeat while" ends).
//
// This file is a whole-file mirror: the extension's src/replay/conditions.js is the same
// text (runner mirrors.test.js). It imports nothing.
export const CONDITION_WAIT_MS = 3000;
export const CONDITION_NOT_MET = 'Not run this time: the condition of its block did not hold';
const WHENS = ['shown', 'notShown', 'text', 'notText', 'value'];
// How a remembered value can be compared ("is exactly", "is not", "contains", "is the number",
// "is more than", "is at least", "is less than", "is at most", "is empty", "is not empty").
export const VALUE_CONDITION_OPS = ['equals', 'notEquals', 'contains', 'numEquals', 'gt', 'gte', 'lt', 'lte', 'empty', 'notEmpty'];
const NUMBER_CONDITION_OPS = ['numEquals', 'gt', 'gte', 'lt', 'lte'];
const NAME = /^[A-Z][A-Z0-9_]*$/;

export function parseConditionSpec(value) {
  let spec = value;
  if (typeof value === 'string') {
    try { spec = JSON.parse(value); } catch (e) { throw new Error('The settings of this condition cannot be read (its value is not valid JSON)'); }
  }
  if (!spec || typeof spec !== 'object' || typeof spec.key !== 'string' || !spec.key || !WHENS.includes(spec.when)) throw new Error('This condition does not say what to look for');
  const text = String(spec.text == null ? '' : spec.text);
  if ((spec.when === 'text' || spec.when === 'notText') && !text.trim()) throw new Error('This condition looks for a text, and none is given');
  const out = { key: spec.key, when: spec.when, text, kind: spec.kind === 'while' ? 'while' : 'if', round: Number(spec.round) || null, of: Number(spec.of) || null };
  if (spec.when !== 'value') return out;
  // `left`: the value as the run has it ({{STATUS}} filled in); `name`: what it is called, for
  // the words (never filled in); `value`: what it is compared with.
  if (!VALUE_CONDITION_OPS.includes(spec.op)) throw new Error('This condition does not say how to compare its value');
  if (typeof spec.left !== 'string') throw new Error('This condition does not say which value to look at');
  return { ...out, left: spec.left, op: spec.op, value: spec.value == null ? '' : String(spec.value), name: NAME.test(String(spec.name || '')) ? spec.name : 'the value', ...(spec.emptied && spec.emptied.value ? { emptied: spec.emptied } : {}) };
}
// Whether a value condition holds. `tools`: valueCompare.js's { compareValue, parseNumber,
// evalNumberExpression } (each engine hands in its own copy of that mirror). Throws, in words
// that hold no value, when the comparison cannot be made.
export function judgeValueCondition(spec, tools) {
  // Compared with a variable that is empty in this run (selectorVariables.js marks it).
  if (spec.emptied && (spec.op === 'contains' || NUMBER_CONDITION_OPS.includes(spec.op))) throw new Error(`What ${spec.name} is compared with is empty in this run (the variable ${spec.emptied.value}), so the steps of the block are not run`);
  if (NUMBER_CONDITION_OPS.includes(spec.op)) {
    if (tools.parseNumber(spec.left) == null) throw new Error(`${spec.name} does not read as a number, so the steps of the block are not run`);
    if (tools.evalNumberExpression(spec.value) == null) throw new Error(`What ${spec.name} is compared with does not read as a number, so the steps of the block are not run`);
  }
  const judged = tools.compareValue(spec.op, spec.left, spec.value);
  if (judged && judged.note) throw new Error(`${spec.name} could not be compared, so the steps of the block are not run`);
  return !!(judged && judged.passed);
}
// The conditions a step needs, that did not hold: [] when it may run.
export function unmetConditions(action, conditions) {
  const keys = action && Array.isArray(action.when_keys) ? action.when_keys : [];
  return keys.filter(k => !conditions || conditions[k] !== true);
}
// What was found → whether the condition holds. (A value condition: what was found is whether it holds.)
export function conditionHolds(spec, found) {
  return spec.when === 'shown' || spec.when === 'text' || spec.when === 'value' ? !!found : !found;
}
// "the element is shown", "the page says “Load more”", for the step's result. Of a value: only
// whether it is so, never the value (the step itself reads "Look whether STATUS is “201”").
export function conditionWords(spec, holds) {
  if (spec.when === 'value') return holds ? 'It is so, so the steps of the block run' : 'It is not so, so the steps of the block are skipped';
  const about = spec.when === 'shown' || spec.when === 'notShown' ? 'it' : `the text “${String(spec.text).replace(/\s+/g, ' ').trim().slice(0, 60)}”`;
  const found = conditionFound(spec, holds);
  const saw = spec.when === 'shown' || spec.when === 'notShown' ? `${about} ${found ? 'is shown' : 'is not shown'}` : `${about} ${found ? 'is on the page' : 'is not on the page'}`;
  const then = holds ? (spec.kind === 'while' ? 'so the steps of the block run once more' : 'so the steps of the block run')
    : (spec.kind === 'while' ? (spec.round && spec.round > 1 ? 'so the repeating ends here' : 'so the steps of the block are not run at all') : 'so the steps of the block are skipped');
  return `${saw.charAt(0).toUpperCase()}${saw.slice(1)}, ${then}`;
}
export function conditionFound(spec, holds) { return spec.when === 'shown' || spec.when === 'text' || spec.when === 'value' ? !!holds : !holds; }
// A "repeat while" that still held on its last allowed round: the loop was cut off, which
// a person should know (the page may never stop showing the thing).
export function lastRoundWarning(spec, holds) {
  return holds && spec.kind === 'while' && spec.round && spec.of && spec.round === spec.of
    ? `The condition still held on round ${spec.round}, the last one this block allows: the repeating was stopped there`
    : '';
}
