// How many steps the saved test will have, while it is still being recorded.
//
// The recorder queues everything it hears; when a recording is stopped the platform tidies
// the list (backend/src/services/actionFilter.js): the click that only put the cursor in a
// field before typing is not a step, a double-click's two clicks are not steps, the same
// click reported twice within 300 ms is one. The toolbar used to count what was queued, so
// it said "26 steps" for a test that was saved with 21 (usability review, 2026-12-06).
// This file applies the platform's rules to a short note of every queued step, so the
// counter and the popup's step numbers are the ones the dashboard will show.
//
// A note is { t: type, l: first locator, v: value (fills only), at: capture time, f: frame }.
// The rules must stay the same as actionFilter.js; keptSteps.test.js pins them by example.

export const DBLCLICK_WINDOW_MS = 700;
export const CLICK_REDISPATCH_MS = 300;
export const KEPT_LOG_DEPTH = 4000;

const IMPLIES_PRECEDING_CLICK = new Set(['fill', 'check']);
const COLLAPSIBLE = new Set(['click', 'fill', 'scroll']);

// The note of a queued action (camelCase, as the recorder builds it).
export function noteOf(action = {}) {
  const frame = action.frameChain;
  return {
    t: String(action.actionType || ''),
    l: (Array.isArray(action.locatorValues) && action.locatorValues[0]) || '',
    v: action.actionType === 'fill' ? String(action.value ?? '') : '',
    at: Number(action.capturedAt) || Date.now(),
    f: frame ? (typeof frame === 'string' ? frame : JSON.stringify(frame)) : '',
    ...(action.clientId ? { id: action.clientId } : {}),
  };
}
// The note of a row of GET /api/sessions/:id (snake_case), for the popup's list.
export function noteOfRow(row = {}) {
  const frame = row.frame_chain;
  const at = Number(row.capturedAt ?? row.captured_at);
  return {
    t: String(row.action_type || ''),
    l: row.locator_value_1 || '',
    v: row.action_type === 'fill' ? String(row.value ?? '') : '',
    at: Number.isFinite(at) ? at : null,
    f: frame ? (typeof frame === 'string' ? frame : JSON.stringify(frame)) : '',
  };
}

const sameElement = (a, b) => !!a.l && !!b.l && a.l === b.l && a.f === b.f;

function dropClicksBeforeDblclick(list) {
  const drop = new Set();
  for (let i = 0; i < list.length; i++) {
    if (list[i].t !== 'dblclick') continue;
    for (let j = i - 1; j >= 0 && j >= i - 2; j--) {
      const prev = list[j];
      if (prev.t !== 'click' || !sameElement(prev, list[i])) break;
      if (list[i].at == null || prev.at == null || list[i].at - prev.at > DBLCLICK_WINDOW_MS || list[i].at - prev.at < 0) break;
      drop.add(j);
    }
  }
  return drop.size ? list.filter((_, i) => !drop.has(i)) : list;
}
function dropClickBeforeType(list) {
  return list.filter((cur, i) => !(cur.t === 'click' && list[i + 1] && IMPLIES_PRECEDING_CLICK.has(list[i + 1].t) && sameElement(cur, list[i + 1])));
}
function isDuplicate(a, b) {
  if (a.t !== b.t || !COLLAPSIBLE.has(a.t)) return false;
  if (a.t === 'scroll') return a.l === b.l && a.f === b.f;
  if (!sameElement(a, b)) return false;
  if (a.t === 'fill') return a.v === b.v;
  if (a.at != null && b.at != null) return Math.abs(b.at - a.at) <= CLICK_REDISPATCH_MS;
  return true;
}
function dropConsecutiveDuplicates(list) {
  const out = [];
  for (const cur of list) {
    const prev = out[out.length - 1];
    if (prev && isDuplicate(prev, cur)) { if (cur.t === 'fill' || cur.t === 'scroll') out[out.length - 1] = cur; continue; }
    out.push(cur);
  }
  return out;
}

// The notes the platform will keep, in the order it will number them. `ordered: true` when
// the list is already in the platform's order (rows it sent); otherwise by capture time,
// arrival order on a tie (typed text is stamped at its first key, before the click after it).
export function keptNotes(notes = [], { ordered = false } = {}) {
  let list = (notes || []).filter(n => n && n.t);
  if (!ordered) list = list.map((n, i) => ({ n, i })).sort((a, b) => ((a.n.at ?? 0) - (b.n.at ?? 0)) || (a.i - b.i)).map(x => x.n);
  return dropConsecutiveDuplicates(dropClickBeforeType(dropClicksBeforeDblclick(list)));
}
export function keptCount(notes = [], opts) { return keptNotes(notes, opts).length; }

// "0 steps", "1 step", "12 steps".
export function stepsText(n) { const v = Math.max(0, Number(n) || 0); return `${v} ${v === 1 ? 'step' : 'steps'}`; }

// What the toolbar and the popup show: the steps the saved test will have, at every moment.
// Opening the page is the test's first step, so the count is 1 as soon as a recording
// starts. (It used to say 0 until the person did something, while the popup's list already
// showed "1 Go to …" and the saved test had it as step 1, so the counter jumped from 0 to
// 2: usability review, 2026-12-06. The counter's tooltip says what step 1 is: countTip.)
export function shownCount(notes = [], opts) { return keptCount(notes, opts); }

// The line under the pointer on the counter: what is counted, and what step 1 is.
const OWN_DOING = new Set(['navigate', 'wait', 'wait-for-url']);
export function countTip(notes = [], opts) {
  const kept = keptNotes(notes, opts);
  const opens = kept[0]?.t === 'navigate';
  if (!kept.length) return 'Steps in this test so far. Each thing you do on the page is a step.';
  if (kept.every(n => OWN_DOING.has(n.t))) return opens ? 'Step 1 is opening this page. Each thing you do on the page is the next step.' : 'Each thing you do on the page is the next step.';
  return `Steps in this test so far, checks included.${opens ? ' Step 1 is opening the page.' : ''}`;
}
