// "A file is downloaded" (`download` step): what the step says about the file the step
// before it made the browser download, and how it is judged. Recorded by itself when a
// click downloads a file (the recorder's downloadCapture.js), like a `dialog` step; the
// rules are edited on the test page.
//
// This file is a whole-file mirror: the extension's src/replay/downloadCheck.js is the
// same text (runner mirrors.test.js). It imports only valueCompare.js.
//
// Spec (JSON in action.value):
//   { fileName: 'orders-2026-11.csv',     the name when it was recorded: words only, not a rule
//     rules: [ { kind: 'name', op: 'equals' | 'contains' | 'matches', value, matchCase? },
//              { kind: 'size', op: 'notEmpty' } | { kind: 'size', op: 'atLeast', bytes },
//              { kind: 'text', op: 'contains' | 'notContains' | 'matches', value, matchCase? } ],
//     timeoutMs }
// No rules: the step only says that a file is downloaded. `matchCase: true` (a step that came
// from code): "contains" goes by capital letters as well.
//
// Facts (what an engine knows about the file): { fileName, size, text, failure }.
//   size / text `undefined`: this engine cannot read the file (a run in the person's own
//   browser sees that a download started and its name, nothing more): a rule about them is
//   NOT CHECKED there, said as a warning, never passed silently.
//   text `null`: the file is not text (a picture, a PDF, a zip) or too large to read.
import { emptiedReason, compareValue, opWords, opShould, clipText, execPattern, PATTERN_TEXT_MAX } from './valueCompare.js';

export const DOWNLOAD_TIMEOUT_MS = 15000;
export const DOWNLOAD_MAX_BYTES = 20 * 1024 * 1024;   // read at most this much of a file
export const DOWNLOAD_TEXT_MAX = 2 * 1024 * 1024;     // and judge text rules on at most this much
export const DOWNLOAD_RULE_KINDS = ['name', 'size', 'text'];
const NAME_OPS = ['equals', 'contains', 'matches'];
const TEXT_OPS = ['contains', 'notContains', 'matches'];

export function parseDownloadSpec(value) {
  let spec = value;
  if (typeof value === 'string') {
    if (value.trim() === '') spec = {};
    else { try { spec = JSON.parse(value); } catch (e) { throw new Error('The settings of this download step cannot be read (its value is not valid JSON)'); } }
  }
  if (spec == null) spec = {};
  if (typeof spec !== 'object' || Array.isArray(spec)) throw new Error('This download step does not say what to check');
  const rules = Array.isArray(spec.rules) ? spec.rules : [];
  for (const r of rules) {
    if (r && r.kind !== 'size' && emptiedReason({ ...r, op: 'contains' })) throw new Error(`This download step has a rule that cannot be judged: ${emptiedReason({ ...r, op: 'contains' })}`);
    const ok = r && (
      (r.kind === 'name' && NAME_OPS.includes(r.op) && String(r.value == null ? '' : r.value).trim() !== '')
      || (r.kind === 'size' && (r.op === 'notEmpty' || (r.op === 'atLeast' && Number.isFinite(Number(r.bytes)) && Number(r.bytes) > 0)))
      || (r.kind === 'text' && TEXT_OPS.includes(r.op) && String(r.value == null ? '' : r.value).trim() !== ''));
    // An engine older than a rule fails the step: it never passes what it cannot judge.
    if (!ok) throw new Error('This download step has a rule this version cannot check');
  }
  return { ...spec, rules };
}
export function downloadTimeoutOf(spec) {
  const n = Number(spec && spec.timeoutMs);
  return Number.isFinite(n) && n >= 1000 && n <= 120000 ? n : DOWNLOAD_TIMEOUT_MS;
}

export function showBytes(n) {
  const b = Number(n);
  if (!Number.isFinite(b) || b < 0) return 'unknown size';
  if (b < 1024) return `${b} ${b === 1 ? 'byte' : 'bytes'}`;
  if (b < 1024 * 1024) return `${Math.round(b / 102.4) / 10} KB`;
  return `${Math.round(b / (1024 * 102.4)) / 10} MB`;
}

// Does this file read as text? By its name; a file without a known ending is tried.
const TEXT_ENDINGS = /\.(csv|tsv|txt|json|xml|html?|md|log|ya?ml|ics|vcf|sql|svg|js|css|ini|conf)$/i;
const BINARY_ENDINGS = /\.(pdf|zip|gz|tgz|rar|7z|xlsx?|docx?|pptx?|png|jpe?g|gif|webp|bmp|ico|mp[34]|mov|avi|wav|ogg|woff2?|ttf|exe|dmg|pkg|iso|bin|parquet)$/i;
export function looksLikeTextFile(fileName) {
  const n = String(fileName || '');
  if (TEXT_ENDINGS.test(n)) return true;
  if (BINARY_ENDINGS.test(n)) return false;
  return null;   // not known by its name: decided by its bytes
}
// Bytes → text, or null for what is not text (a zero byte among the first, or not UTF-8).
export function textOfBytes(bytes, fileName) {
  const known = looksLikeTextFile(fileName);
  if (known === false) return null;
  const head = bytes.subarray ? bytes.subarray(0, 4096) : bytes.slice(0, 4096);
  for (let i = 0; i < head.length; i++) if (head[i] === 0) return null;
  try {
    const slice = bytes.length > DOWNLOAD_TEXT_MAX ? bytes.subarray(0, DOWNLOAD_TEXT_MAX) : bytes;
    return new TextDecoder('utf-8', { fatal: known !== true }).decode(slice).replace(/^﻿/, '');
  } catch (e) { return null; }
}

// One rule in words: "its name is “orders.csv”", "it is not empty", "its text contains “Total”".
export function downloadRuleWords(rule) {
  const r = rule || {};
  if (r.kind === 'name') return `its name ${opWords(r.op, r.value)}`;
  if (r.kind === 'size') return r.op === 'atLeast' ? `it is at least ${showBytes(r.bytes)}` : 'it is not empty';
  if (r.kind === 'text') return `its text ${opWords(r.op, r.value)}`;
  return 'unknown rule';
}
// The step in words: "a file is downloaded", "a file is downloaded: it is not empty and 1 more".
export function downloadWords(spec, options) {
  const rules = (spec && Array.isArray(spec.rules)) ? spec.rules : [];
  if (!rules.length) return 'a file is downloaded';
  const words = rules.map(downloadRuleWords);
  if (!(options && options.all)) return `a file is downloaded: ${words[0]}${rules.length > 1 ? ` and ${rules.length - 1} more` : ''}`;
  const joined = words.length === 1 ? words[0] : words.length === 2 ? `${words[0]} and ${words[1]}` : `${words.slice(0, -1).join(', ')}, and ${words[words.length - 1]}`;
  return `a file is downloaded: ${joined}`;
}

// → { rule, words, passed, actual, notChecked? }
export function evaluateDownloadRule(rule, facts) {
  const f = facts || {};
  const words = downloadRuleWords(rule);
  const how = { matchCase: rule.matchCase === true };
  if (rule.kind === 'name') {
    const name = String(f.fileName == null ? '' : f.fileName);
    // A file name compares as written: letters' case counts for "is", not for "contains"
    // (unless the rule says so).
    const c = rule.op === 'equals' ? { passed: name === String(rule.value).trim() } : compareValue(rule.op, name, rule.value, how);
    return { rule, words, passed: c.passed, actual: c.note || `it is “${clipText(name, 120)}”` };
  }
  if (rule.kind === 'size') {
    if (f.size === undefined) return { rule, words, passed: true, notChecked: true, actual: 'the size of the file cannot be read here' };
    const size = Number(f.size) || 0;
    const passed = rule.op === 'atLeast' ? size >= Number(rule.bytes) : size > 0;
    return { rule, words, passed, actual: size === 0 ? 'it is empty' : `it is ${showBytes(size)}` };
  }
  if (rule.kind === 'text') {
    if (f.text === undefined) return { rule, words, passed: true, notChecked: true, actual: 'the content of the file cannot be read here' };
    if (f.text === null) return { rule, words, passed: false, actual: f.tooLarge ? `the file is larger than ${showBytes(DOWNLOAD_MAX_BYTES)} and was not read` : 'the file is not text (a PDF, an image or another kind that cannot be read as text)' };
    // A pattern runs on the text as it is, lines kept (write /…/m for "a line that …");
    // "contains" ignores capital letters and how words are spaced.
    if (rule.op === 'matches') {
      const r = execPattern(rule.value, f.text);
      if (!r.ok) return { rule, words, passed: false, actual: `the pattern “${clipText(rule.value, 60)}” ${r.reason}` };
      return { rule, words, passed: !!r.match, actual: r.match ? `“${clipText(r.match[0], 80)}” does` : f.text.length > PATTERN_TEXT_MAX ? 'nothing in its first 100,000 characters does' : 'nothing in it does' };
    }
    const c = compareValue(rule.op, f.text, rule.value, how);
    return { rule, words, passed: c.passed, actual: c.note || (rule.op === 'notContains' ? 'it does' : `it begins “${clipText(f.text, 80)}”`) };
  }
  return { rule, words, passed: false, actual: 'this rule is not known to this version' };
}
export function evaluateDownloadRules(spec, facts) {
  return ((spec && spec.rules) || []).map(r => evaluateDownloadRule(r, facts));
}

const SHOULD = { name: (r) => `its name ${opShould(r.op, r.value)}`, size: (r) => (r.op === 'atLeast' ? `it should be at least ${showBytes(r.bytes)}` : 'it should not be empty'), text: (r) => `its text ${opShould(r.op, r.value)}` };
export function downloadFailureMessage(facts, results) {
  const failed = (results || []).filter(r => !r.passed);
  if (!failed.length) return '';
  const name = facts && facts.fileName ? `“${clipText(facts.fileName, 80)}”` : 'the file';
  return `The downloaded file ${name}: ${failed.map(r => `${(SHOULD[r.rule.kind] || (() => r.words))(r.rule)} (${r.actual})`).join('; ')}`;
}
export function noDownloadMessage(timeoutMs) {
  return `No file was downloaded within ${Math.round((Number(timeoutMs) || DOWNLOAD_TIMEOUT_MS) / 1000)} s of the previous step`;
}
export function downloadFailedMessage(facts) {
  return `The download of ${facts && facts.fileName ? `“${clipText(facts.fileName, 80)}”` : 'the file'} did not finish: ${clipText((facts && facts.failure) || 'the browser gave no reason', 160)}`;
}
// What was not checked, as one warning sentence (a run in the person's own browser).
export function downloadNotCheckedMessage(results) {
  const kinds = [...new Set((results || []).filter(r => r.notChecked).map(r => r.rule.kind))];
  if (!kinds.length) return '';
  const what = kinds.map(k => (k === 'size' ? 'its size' : 'its content')).join(' and ');
  return `A download started, but ${what} could not be checked in a run in your own browser: it is checked in the cloud, on a computer and from the command line`;
}
