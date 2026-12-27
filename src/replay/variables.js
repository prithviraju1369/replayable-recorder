// The backend substitutes {{VAR}} placeholders before it hands the steps to "Run in this
// browser" (lib/variables.js there). A placeholder that is still in a step's value or url
// when it gets here means the run has no such variable: the step is failed with the same
// message the runner uses instead of typing the literal "{{PASSWORD}}" into the page.
// Mirrors unresolvedVariable in the runner's engine/variables.js; change both.
//
// Only the placeholder form `{{ IDENT }}` counts: JSON specs and values that merely contain
// braces are left alone. Network specs are inspected per JSON string field. A `dialog`
// step's value is text the page produced, not input, so it is never inspected.
import { fillSettings, fillPlaces, placeNames, fillSelector, emptiedName } from './selectorVariables.js';

const PLACEHOLDER = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;
// Several options of one list are kept as a JSON list of their words.
const isSpec = (type, value) => JSON_SPEC_TYPES.has(type) || (type === 'select' && /^\s*\[/.test(String(value ?? '')));
const JSON_SPEC_TYPES = new Set(['assert-network-request', 'assert-network-not-called', 'assert-element-has', 'assert-page', 'assert-list', 'assert-page-health', 'download', 'api-call', 'force-response', 'db-query', 'condition', 'email', 'assert-compare', 'browser', 'element', 'assert-browser', 'assert-looks-same', 'assert-accessible', 'dialog', 'upload']);
const NOT_INSPECTED = new Set(['dialog']);
// A step that DEFINES a name ("Remember a value"): its own spec is never read as using one.
const DEFINING_TYPES = new Set(['remember']);

// Values the run itself picks up on the way (`remember` steps, a network check's
// `remember`) are not known to the backend: they are put into the steps that follow here,
// when each one starts. The runner's substituteVariables (engine/variables.js), same rules:
// `value` and `url`, a JSON spec field by field so a quote in a value cannot break it.
function substituteString(text, variables) {
  if (typeof text !== 'string' || !text.includes('{{')) return text;
  return text.replace(PLACEHOLDER, (match, key) => (Object.prototype.hasOwnProperty.call(variables, key) ? String(variables[key] ?? '') : match));
}
export function substituteRemembered(action, remembered = {}) {
  if (!action || !remembered || Object.keys(remembered).length === 0) return action;
  const type = action.action_type ?? action.actionType;
  const out = { ...action, url: substituteString(action.url, remembered), ...fillPlaces(action, remembered) };
  if (DEFINING_TYPES.has(type)) return out;
  if (type === 'drag') out.value = fillSelector(action.value, remembered);
  else if (isSpec(type, action.value) && typeof action.value === 'string' && action.value.includes('{{')) {
    try { out.value = JSON.stringify(fillSettings(JSON.parse(action.value), remembered, substituteString)); } catch { out.value = substituteString(action.value, remembered); }
  } else out.value = substituteString(action.value, remembered);
  // "It says …" with a remembered value that is empty: marked, so that it does not pass unread.
  if (type === 'assert-element-visible' && emptiedName(action.value, out.value)) out.emptied = { value: emptiedName(action.value, out.value) };
  return out;
}

function firstUnresolved(text, variables) {
  if (typeof text !== 'string' || !text.includes('{{')) return null;
  for (const m of text.matchAll(PLACEHOLDER)) {
    if (!Object.prototype.hasOwnProperty.call(variables, m[1])) return m[1];
  }
  return null;
}
function firstUnresolvedDeep(node, variables) {
  if (typeof node === 'string') return firstUnresolved(node, variables);
  if (Array.isArray(node)) { for (const n of node) { const u = firstUnresolvedDeep(n, variables); if (u) return u; } return null; }
  if (node && typeof node === 'object') { for (const v of Object.values(node)) { const u = firstUnresolvedDeep(v, variables); if (u) return u; } }
  return null;
}
export function unresolvedVariable(action, variables = {}) {
  if (!action) return null;
  const vars = variables || {};
  const type = action.action_type ?? action.actionType;
  for (const name of placeNames(action)) if (!Object.prototype.hasOwnProperty.call(vars, name)) return name;
  if (NOT_INSPECTED.has(type) || DEFINING_TYPES.has(type)) return firstUnresolved(action.url, vars);
  let inValue = null;
  if (isSpec(type, action.value) && typeof action.value === 'string' && action.value.includes('{{')) {
    try { inValue = firstUnresolvedDeep(JSON.parse(action.value), vars); }
    catch { inValue = firstUnresolved(action.value, vars); }
  } else {
    inValue = firstUnresolved(action.value, vars);
  }
  return inValue || firstUnresolved(action.url, vars);
}
export function unresolvedVariableMessage(name) { return `Variable {{${name}}} is not defined for this run`; }
