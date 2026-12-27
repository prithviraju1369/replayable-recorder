// A path into an answer's JSON, read without jsonpath-plus (the engine in the cloud and on a
// computer has it: runner networkAssertEvaluator.js; an extension may not run code from text, which
// its filters do). What is read here is read as that library reads it:
//   $.a.b  $['a key']  $[0]  $[*]  .*  $..name  $..[*]  $[0,2]  $[1:3]  $[-2:]
//   $.items[?(@.price > 10 && @.kind == "book")]  $[?(@.name)]  $[?(!@.gone)]  $[?(/^A/.test(@.id))]
// Anything else is `unsupported`: the caller fails the rule and says so, it never passes one.
import { isListPath } from './networkRules.js';

const NAME = /[^\s.[\]*,:?()'"~^@`]+/y;
const SLICE = /^(-?\d*):(-?\d*)(?::(-?\d*))?$/;
const isObject = (v) => v !== null && typeof v === 'object';
const has = (o, k) => isObject(o) && Object.prototype.hasOwnProperty.call(o, k);
class Unsupported extends Error {}

// ── The path, cut into steps ─────────────────────────────────────────────────
function stepsOf(path) {
  let src = String(path).trim();
  if (src.startsWith('$')) src = src.slice(1); else if (!/^[.[]/.test(src)) src = `.${src}`;
  const steps = [];
  let i = 0, deep = false;
  const add = (step) => { steps.push(deep ? { ...step, deep: true } : step); deep = false; };
  while (i < src.length) {
    if (src.startsWith('..', i)) { if (deep) throw new Unsupported(); deep = true; i += 2; if (src[i] === '[') continue; i--; }
    if (src[i] === '.') {
      i++;
      if (src[i] === '*') { add({ all: true }); i++; continue; }
      NAME.lastIndex = i;
      const m = NAME.exec(src);
      if (!m) throw new Unsupported();
      add({ keys: [m[0]] });
      i = NAME.lastIndex;
    } else if (src[i] === '[') {
      const end = closing(src, i);
      add(bracket(src.slice(i + 1, end)));
      i = end + 1;
    } else throw new Unsupported();
  }
  if (deep) throw new Unsupported();
  return steps;
}
// Where the bracket that opens at `from` closes: quotes and brackets inside it are passed over.
function closing(src, from) {
  let depth = 0, quote = null;
  for (let i = from; i < src.length; i++) {
    const c = src[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '[') depth++;
    else if (c === ']' && --depth === 0) return i;
  }
  throw new Unsupported();
}
function bracket(inside) {
  if (inside === '*') return { all: true };
  if (inside.startsWith('?')) { const m = /^\?\s*\(([^]*)\)$/.exec(inside); if (!m) throw new Unsupported(); return { filter: filterOf(m[1]) }; }
  const slice = SLICE.exec(inside);
  if (slice) {
    const step = Number(slice[3] || 1);
    if (step < 1) throw new Unsupported();
    return { slice: { from: Number(slice[1] || 0), to: Number(slice[2]) || null, step } };
  }
  // One quoted key, or places and plain keys side by side (quoted ones side by side are not read there either).
  const quoted = /^(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")$/.exec(inside);
  if (quoted) return { keys: [(quoted[1] ?? quoted[2]).replace(/\\(.)/g, '$1')] };
  if (/^[^\s.[\]*,:?()'"~^@`]+(?:,[^\s.[\]*,:?()'"~^@`]+)*$/.test(inside)) return { keys: inside.split(',') };
  throw new Unsupported();
}

// ── [?( … )]: a question asked of each item ──────────────────────────────────
const TOKEN = /\s*(?:(&&|\|\||===|!==|==|!=|<=|>=|<|>|!|\(|\))|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(-?\d+(?:\.\d+)?)(?![\w.])|(true|false|null|undefined)\b|(@(?:\.[A-Za-z_$][\w$-]*|\[(?:\d+|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")\])*)(?![\w.[(])|(\/(?:[^/\\\n]|\\.)+\/[ims]*)\.test(?=\())/y;
const COMPARE = {
  // eslint-disable-next-line eqeqeq
  '==': (a, b) => a == b, '!=': (a, b) => a != b, '===': (a, b) => a === b, '!==': (a, b) => a !== b,
  '<': (a, b) => a < b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '>=': (a, b) => a >= b,
};
const unquoted = (s) => s.slice(1, -1).replace(/\\(.)/g, (_, c) => ({ n: '\n', t: '\t', r: '\r' })[c] || c);
function filterOf(text) {
  const tokens = [];
  TOKEN.lastIndex = 0;
  let end = 0;
  while (end < text.trimEnd().length) {
    const m = TOKEN.exec(text);
    if (!m) throw new Unsupported();
    end = TOKEN.lastIndex;
    if (m[1]) tokens.push({ sign: m[1] });
    else if (m[2]) { const v = unquoted(m[2]); tokens.push({ value: () => v }); }
    else if (m[3]) { const v = Number(m[3]); tokens.push({ value: () => v }); }
    else if (m[4]) { const v = { true: true, false: false, null: null }[m[4]]; tokens.push({ value: () => v }); }
    else if (m[5]) tokens.push({ value: fieldOf(m[5]) });
    else { const at = m[6].lastIndexOf('/'); let re; try { re = new RegExp(m[6].slice(1, at), m[6].slice(at + 1)); } catch { throw new Unsupported(); } tokens.push({ pattern: re }); }
  }
  let at = 0;
  const sign = (...s) => (tokens[at] && s.includes(tokens[at].sign) ? tokens[at++].sign : null);
  const either = () => { let left = both(); while (sign('||')) { const a = left, b = both(); left = (x) => a(x) || b(x); } return left; };
  const both = () => { let left = compared(); while (sign('&&')) { const a = left, b = compared(); left = (x) => a(x) && b(x); } return left; };
  const compared = () => { const left = single(), op = sign(...Object.keys(COMPARE)); if (!op) return left; const right = single(); if (tokens[at] && COMPARE[tokens[at].sign]) throw new Unsupported(); return (x) => COMPARE[op](left(x), right(x)); };
  const single = () => {
    if (sign('!')) { const v = single(); return (x) => !v(x); }
    if (sign('(')) { const v = either(); if (!sign(')')) throw new Unsupported(); return v; }
    const t = tokens[at++];
    if (t && t.pattern) { if (!sign('(')) throw new Unsupported(); const v = either(); if (!sign(')')) throw new Unsupported(); return (x) => t.pattern.test(v(x)); }
    if (!t || !t.value) throw new Unsupported();
    return t.value;
  };
  const question = either();
  if (at !== tokens.length) throw new Unsupported();
  return question;
}
// "@.a.b" of an item. Asking for a field of nothing is an error, as it is in the library.
function fieldOf(text) {
  const keys = [...text.matchAll(/\.([\w$-]+)|\[(\d+)\]|\[('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")\]/g)].map(m => m[1] ?? m[2] ?? unquoted(m[3]));
  return (item) => {
    let node = item;
    for (const k of keys) {
      if (node == null) throw new Error(`the filter asks for “${k}” of something that is not there`);
      node = Object.prototype.hasOwnProperty.call(Object(node), k) ? node[k] : undefined;
    }
    return node;
  };
}

// ── Walking ──────────────────────────────────────────────────────────────────
const inside = ({ node, keys }) => (isObject(node) ? Object.keys(node).map(k => ({ node: node[k], keys: [...keys, k] })) : []);
function take(step, at) {
  if (step.all) return inside(at);
  if (step.filter) return inside(at).filter(c => step.filter(c.node));
  if (step.slice) {
    if (!Array.isArray(at.node)) return [];
    const n = at.node.length, place = (v) => (v < 0 ? Math.max(0, n + v) : Math.min(n, v)), out = [];
    for (let i = place(step.slice.from), end = step.slice.to == null ? n : place(step.slice.to); i < end; i += step.slice.step) out.push({ node: at.node[i], keys: [...at.keys, String(i)] });
    return out;
  }
  return step.keys.filter(k => has(at.node, k)).map(k => ({ node: at.node[k], keys: [...at.keys, k] }));
}
const everywhere = (step, at) => [...take(step, at), ...inside(at).filter(c => isObject(c.node)).flatMap(c => everywhere(step, c))];

// → { found, value, keyPaths }, or { found: false, unsupported: true } for a path this cannot read,
// or with `message` one that cannot be asked of this answer.
// Each value is carried with the keys this walk took to reach it (`keyPaths`): what reports a
// value (apiCallSpec.js redactApiResults) decides by them whether it may be shown.
export function resolvePath(json, path) {
  if (!path || path === '$') return { found: true, value: json };
  let current = [{ node: json, keys: [] }];
  try {
    for (const step of stepsOf(path)) current = current.flatMap(at => (step.deep ? everywhere(step, at) : take(step, at)));
  } catch (err) {
    return err instanceof Unsupported ? { found: false, unsupported: true } : { found: false, message: `invalid path: ${err.message}` };
  }
  if (current.length === 0 || current[0].node === undefined) return { found: false, keyPaths: [] };
  return { found: true, value: isListPath(path) ? current.map(c => c.node) : current[0].node, keyPaths: current.map(c => c.keys) };
}
export const PATH_NOT_READ_HERE = 'this path cannot be read in a run in this browser, so nothing is known of it: run the test in the cloud, on a computer or from the command line';
// What the rules ask for (networkRules.js `readPath`).
export function readPath(json, path) {
  const r = resolvePath(json, path);
  return r.unsupported ? { message: PATH_NOT_READ_HERE } : r;
}
