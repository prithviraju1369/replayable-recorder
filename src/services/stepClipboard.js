// The step clipboard: one or more recorded steps as plain text, so they survive any
// clipboard (a chat, an email, a note) and can be pasted into a test on the dashboard.
//
//   Replayable step: Click “Accept all cookies”        one readable line per step
//   replayable-steps:v1:<base64url of JSON>            the data
//
// JSON: { "v": 1, "steps": [ <action>, … ], "from": { "url", "title" } }. An <action> is
// the object SyncService sends to the backend, without what ties it to one recording
// (ids, sequence, clientId, sessionId, arrival index, timestamps) and never with a secret:
// a typed private value stays its {{NAME}} placeholder and `secretValue` is dropped. A step
// may carry the hint `inLayer: true` (its element sat in a dialog / banner / overlay; see
// recorder/layerDetect.js), which the dashboard uses to pre-tick "Only if shown".
//
// The dashboard (replayable frontend) has its own copy of this format; both sides
// test against the same sample, stepClipboard.vector.json. Only the data line has to be
// identical: the readable lines are for people and are ignored when decoding.
import { stepSentence } from './stepWords.js';

export const CLIPBOARD_PREFIX = 'replayable-steps:';
export const CLIPBOARD_VERSION = 1;
export const LABEL_PREFIX = 'Replayable step: ';
export const MAX_STEPS = 50;
export const MAX_BYTES = 200 * 1024;

// Keys an action never carries on the clipboard (clipboardStep copies a fixed list, so
// these are left out by construction): id, sequence, clientId, sessionId, arrivalIndex,
// capturedAt / created_at, and secretValue, the typed text of a password field.
// Inside visualCheckData: the panel's row key (a new paste is a new check) and any token
// (an ad-hoc Figma token once lived there; the backend strips it too).
const DROPPED_DATA_KEY = /^(checkKey|stepToken)$|token|secret|password/i;
const PLACEHOLDER = /^\{\{\s*[A-Za-z_][\w.]*\s*\}\}$/;

const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

function cleanData(data) {
  if (!isObj(data)) return data ?? null;
  const out = {};
  for (const [k, v] of Object.entries(data)) if (!DROPPED_DATA_KEY.test(k)) out[k] = v;
  return out;
}

// A step as the clipboard holds it, from an action as SyncService queues it (camelCase)
// or a row of GET /api/sessions/:id (snake_case). Key order is fixed, so the same step
// always encodes to the same text.
export function clipboardStep(a = {}, { inLayer } = {}) {
  const camel = 'actionType' in a;
  const locators = camel ? (Array.isArray(a.locatorValues) ? a.locatorValues : [])
    : [1, 2, 3, 4, 5, 6, 7].map(i => a[`locator_value_${i}`]);
  const step = {
    actionType: String((camel ? a.actionType : a.action_type) || ''),
    url: (a.url ?? null) || null,
    locatorType: (camel ? a.locatorType : a.locator_type) ?? null,
    locatorValues: locators.filter(v => typeof v === 'string' && v).slice(0, 7),
    inputType: (camel ? a.inputType : a.input_type) ?? null,
    value: a.value ?? null,
    visualCheckData: cleanData(camel ? a.visualCheckData : a.visual_check_data),
  };
  // A secret field: the recorder gave the fill a {{NAME}} placeholder and every other step
  // on it no value. Anything else that rode along under a secret-looking input is dropped.
  if (step.inputType === 'password' && step.value != null && !PLACEHOLDER.test(String(step.value))) step.value = null;
  const frameChain = camel ? a.frameChain : a.frame_chain;
  if (Array.isArray(frameChain) && frameChain.length) step.frameChain = frameChain;
  const clickPoint = camel ? a.clickPoint : a.click_point;
  if (isObj(clickPoint)) step.clickPoint = clickPoint;
  // Of what kind its element is, for a page that shows other data.
  const byKind = camel ? a.byKind : a.by_kind;
  if (isObj(byKind)) step.byKind = byKind;
  // A fill entered with the keyboard (replayed key by key). The same key in both shapes.
  if (step.actionType === 'fill' && a.typed === true) step.typed = true;
  // Only the keys above: everything else an action can hold (DROPPED_KEYS) ties it to one
  // recording or is secret, and a hand-edited paste cannot smuggle anything in.
  const layer = inLayer ?? a.inLayer;
  if (layer === true) step.inLayer = true;
  return step;
}

// "Click “Accept all cookies”", "Type “hello”", "Go to shop.test/cart" (services/stepWords.js).
export function stepLabel(step = {}) {
  return stepSentence(step);
}

function utf8ToBase64Url(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function base64UrlToUtf8(b64) {
  const std = b64.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(std + '='.repeat((4 - (std.length % 4)) % 4));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

// The text written to the clipboard. `steps` are clipboard steps (clipboardStep);
// `from` is the page they were recorded on.
export function encodeSteps(steps, from = {}) {
  const list = (steps || []).map(s => clipboardStep(s));
  if (!list.length) throw clipError('EMPTY', 'There is no step to copy');
  if (list.length > MAX_STEPS) throw clipError('TOO_MANY', `At most ${MAX_STEPS} steps can be copied at once`);
  const payload = { v: CLIPBOARD_VERSION, steps: list, from: { url: String(from.url || ''), title: String(from.title || '') } };
  const text = [...list.map(s => LABEL_PREFIX + stepLabel(s)), `${CLIPBOARD_PREFIX}v${CLIPBOARD_VERSION}:${utf8ToBase64Url(JSON.stringify(payload))}`].join('\n');
  if (text.length > MAX_BYTES) throw clipError('TOO_LARGE', 'These steps are too large to copy; copy fewer at a time');
  return text;
}

function clipError(code, message) { return Object.assign(new Error(message), { code }); }

// Whether a piece of pasted text holds steps at all (cheap, for a paste handler).
export function looksLikeSteps(text) { return typeof text === 'string' && text.includes(CLIPBOARD_PREFIX); }

// { steps, from } from pasted text, or throws an Error with `code`:
// NOT_STEPS (no data line), VERSION (another version), TOO_LARGE, TOO_MANY, BAD_DATA.
// Every step is passed through clipboardStep again, so nothing a hand-edited text adds
// (an id, a secret) survives.
export function decodeSteps(text) {
  if (typeof text !== 'string' || !text.includes(CLIPBOARD_PREFIX)) throw clipError('NOT_STEPS', 'The clipboard does not hold Replayable steps');
  if (text.length > MAX_BYTES) throw clipError('TOO_LARGE', 'The pasted steps are larger than 200 KB');
  const m = text.match(/replayable-steps:v(\d+):([A-Za-z0-9_-]*)/);
  if (!m) throw clipError('BAD_DATA', 'The pasted steps are incomplete');
  if (Number(m[1]) !== CLIPBOARD_VERSION) throw clipError('VERSION', `These steps were copied by a version of Replayable this page cannot read (format v${m[1]})`);
  let payload;
  try {
    const json = base64UrlToUtf8(m[2]);
    if (json.length > MAX_BYTES) throw clipError('TOO_LARGE', 'The pasted steps are larger than 200 KB');
    payload = JSON.parse(json);
  } catch (err) {
    if (err.code) throw err;
    throw clipError('BAD_DATA', 'The pasted steps are damaged (copy them again)');
  }
  if (!isObj(payload) || payload.v !== CLIPBOARD_VERSION || !Array.isArray(payload.steps)) throw clipError(payload?.v !== CLIPBOARD_VERSION && isObj(payload) ? 'VERSION' : 'BAD_DATA', 'The pasted steps are not in a format this page can read');
  if (payload.steps.length > MAX_STEPS) throw clipError('TOO_MANY', `At most ${MAX_STEPS} steps can be pasted at once`);
  if (!payload.steps.length) throw clipError('BAD_DATA', 'The pasted text holds no steps');
  const steps = payload.steps.map((s) => {
    if (!isObj(s) || typeof s.actionType !== 'string' || !s.actionType || (s.locatorValues != null && !Array.isArray(s.locatorValues))) throw clipError('BAD_DATA', 'A pasted step is not readable');
    return clipboardStep(s);
  });
  const from = isObj(payload.from) ? { url: String(payload.from.url || ''), title: String(payload.from.title || '') } : { url: '', title: '' };
  return { steps, from };
}

// The popup copies steps from the test as the backend has it (GET /api/sessions/:id rows).
// The recorded page kept each step it made in the clipboard's shape, with the `inLayer`
// hint only the page could decide (`copyableSteps`, content/index.js). A row takes the
// recorded copy when one matches it (same kind, first selector and value; each copy used
// once, in order), otherwise it is converted as it is.
// Returns [{ row, step, matched, title }] in the rows' order.
const matchKey = (s) => [s.actionType, (s.locatorValues || [])[0] || '', s.value ?? ''].join('\u0001');
export function stepsForRows(rows = [], log = []) {
  const pool = new Map();
  for (const entry of log || []) {
    if (!entry || !entry.step) continue;
    const k = matchKey(entry.step);
    if (!pool.has(k)) pool.set(k, []);
    pool.get(k).push(entry);
  }
  return (rows || []).map((row) => {
    const converted = clipboardStep(row);
    const entry = pool.get(matchKey(converted))?.shift();
    return entry ? { row, step: clipboardStep(entry.step), matched: true, title: entry.title || '' } : { row, step: converted, matched: false, title: '' };
  });
}

// What the person is told after a copy.
export function copiedMessage(steps = []) {
  if (!steps.length) return '';
  const first = stepLabel(steps[0]);
  return steps.length === 1
    ? `Copied: ${first} — paste it into any test on the dashboard`
    : `Copied ${steps.length} steps, from ${first} — paste them into any test on the dashboard`;
}
