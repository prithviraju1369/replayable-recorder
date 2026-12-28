// Native dialogs (alert / confirm / prompt) for "Run in this browser". Same contract as the
// runner's engine/dialogs.js: a `dialog` step describes a dialog the PREVIOUS step opened;
// before any non-dialog step runs, the answers of the dialog steps right after it are
// armed; a dialog nobody armed is accepted if it is an alert and dismissed otherwise; the
// dialog step itself passes when that dialog was seen.
//
// A service worker cannot answer a real dialog (that needs the debugger), and a real one
// would freeze the page and the content script with it. So BrowserRunner injects
// installDialogOverrides into the page's MAIN world (chrome.scripting.executeScript)
// before each step: window.alert / confirm / prompt answer from the armed list without
// opening anything, and announce every call with a DOM event. The content script
// (installDialogRelay, isolated world, same document) hears that event synchronously and
// writes the list to chrome.storage.local, which is how the answer survives when the
// dialog's own handler navigates the page away a moment later.
//
// Not covered: a dialog raised while a page is still loading (the override is injected
// after the load; arming at document_start needs a registered MAIN-world script, i.e. a
// build entry and a manifest change), and dialogs in cross-origin iframes that load later.
export const DIALOG_WAIT_MS = 3000;
export const DIALOG_EVENT = 'qa-replay-dialog';
export const DIALOG_STORAGE_PREFIX = 'swBrowserRunDialogs:';
const DIALOG_TYPES = new Set(['alert', 'confirm', 'prompt', 'any']);

export function parseDialogSpec(action) {
  let spec;
  try { spec = JSON.parse(action?.value || '{}') || {}; } catch { throw new Error('The settings of this dialog step cannot be read (its value is not valid JSON)'); }
  if (!DIALOG_TYPES.has(spec.type)) throw new Error('This dialog step does not say which kind of dialog it answers');
  return { type: spec.type, accepted: spec.accepted !== false, promptText: typeof spec.promptText === 'string' ? spec.promptText : null, message: typeof spec.message === 'string' ? spec.message : '', ...(typeof spec.says === 'string' ? { says: spec.says } : {}) };
}

// The answers of the dialog steps right after step `index`, in order.
export function dialogLookahead(actions, index) {
  const out = [];
  for (let i = index + 1; i < actions.length; i++) {
    const a = actions[i];
    const type = a.action_type ?? a.actionType;
    // The start of an "only if": the question comes before the condition is looked at, so the answer
    // inside the block is ready too (until 2026-12-28 it was turned down, and its step always failed).
    if (type === 'condition') continue;
    if (type !== 'dialog') break;
    try { out.push(parseDialogSpec(a)); } catch { break; }
  }
  return out;
}

const article = (type) => (/^[aeiou]/i.test(type) ? 'an' : 'a');
export function noDialogMessage(type) { return `Expected ${type === 'any' ? 'a' : `${article(type)} ${type}`} dialog after the previous step, but none appeared`; }
// A dialog whose words are part of the test (`says`, from a test brought from code; what a
// recording saw is `message`, and only told).
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
export function saysEnough(spec, message) { return spec.says == null || oneLine(message).includes(oneLine(spec.says)); }
export function wrongWordsMessage(spec, message) { return `The dialog should say “${oneLine(spec.says).slice(0, 200)}”, but it says “${oneLine(message).slice(0, 200)}”`; }
export function wrongDialogMessage(type, seenType) { return `Expected ${article(type)} ${type} dialog after the previous step, but ${article(seenType)} ${seenType} dialog appeared`; }

// Runs in the page's MAIN world; must be self-contained. `slot` names the storage key the
// relay writes to (one per injection, so two pages of one step never overwrite each other).
export function installDialogOverrides(answers, slot, eventName) {
  const state = window.__qaReplayDialogs || (window.__qaReplayDialogs = { armed: [], slot: null, installed: false });
  state.armed = Array.isArray(answers) ? answers.slice() : [];
  state.slot = slot;
  if (state.installed) return true;
  state.installed = true;
  const answer = (type, message) => {
    const armed = state.armed.shift() || null;
    // Un-armed: an alert is acknowledged, a confirm or prompt is cancelled.
    const accepted = armed ? armed.accepted !== false : type === 'alert';
    const promptText = type === 'prompt' && accepted ? (armed && armed.promptText != null ? String(armed.promptText) : '') : null;
    try {
      document.dispatchEvent(new CustomEvent(eventName, { detail: JSON.stringify({ slot: state.slot, type, message: String(message === undefined ? '' : message), accepted, armed: !!armed, promptText }) }));
    } catch { /* the relay is gone; the page still gets its answer */ }
    return { accepted, promptText };
  };
  window.alert = function alert(message) { answer('alert', message); };
  window.confirm = function confirm(message) { return answer('confirm', message).accepted; };
  window.prompt = function prompt(message) { const r = answer('prompt', message); return r.accepted ? r.promptText : null; };
  return true;
}

// Content-script side: keep what each slot has seen and mirror it into storage. Whole-list
// writes from the one page that owns the slot, so there is nothing to race with.
export function installDialogRelay(doc = typeof document !== 'undefined' ? document : null, storage = typeof chrome !== 'undefined' ? chrome.storage?.local : null) {
  if (!doc || !storage || doc.__qaReplayDialogRelay) return;
  doc.__qaReplayDialogRelay = true;
  const seenBySlot = new Map();
  doc.addEventListener(DIALOG_EVENT, (event) => {
    let d;
    try { d = JSON.parse(event.detail); } catch { return; }
    if (!d || d.slot == null || !DIALOG_TYPES.has(d.type)) return;
    const list = seenBySlot.get(d.slot) || [];
    list.push({ type: d.type, message: String(d.message ?? ''), accepted: d.accepted === true, armed: d.armed === true, promptText: d.promptText ?? null });
    seenBySlot.set(d.slot, list);
    try { const p = storage.set({ [`${DIALOG_STORAGE_PREFIX}${d.slot}`]: list }); if (p && typeof p.catch === 'function') p.catch(() => {}); } catch { /* extension context gone */ }
  });
}
