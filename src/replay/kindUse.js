// When a run may take another thing of the same kind than the one a step was recorded on, and
// how long it waits for the named one first. (`by_kind`: written by the recorder's
// selectors/sameKind.js; found in the page by kindInPage.js.)
//
// WHOLE-FILE MIRROR: identical, byte for byte, in the runner (src/engine/kindUse.js) and the
// extension (src/replay/kindUse.js). Change both (runner/src/engine/mirrors.test.js).
//
//   R1  The named one wins, whenever it is there: half of what named it still says so, or what
//       its item is called does (the price in the row of “Oak desk”, whatever it is today).
//   R2  Only when the page shows things of that kind, stopped changing, and it is not among them,
//       another is taken. An answer still being written is not an answer without it, and a list
//       about to be replaced is not the new one: five seconds without a change the first time in
//       a run, less once the run knows that the data is different this time.
//   R3  The rule of the step judges what was found, unchanged: "starts with Open details for"
//       holds for any hotel, "reads The Lindenhof" for one. A check with no rule on its words
//       ("is shown") takes only what reads like the kind.
//       A rule that asks for the recorded words themselves waits its full time for them.
//   R4  Never for "is not shown" and "is not on the page" (those are about that one), or for a step
//       done only if its element shows.
//   R6  A step tied to this one (`only`: it removes or pays, or a person said so) finds this one
//       or fails. Not even what stands in its place is taken. Its item's name says which, and only
//       that: another row may well have the same price. When nobody can say which one it
//       was, it fails. A person who points it at something else has said so: that is the one.
//   R7  What is pressed in another one's place must not remove, pay or cancel either, whatever the
//       recorded one did (`FINAL`, asked of the thing itself in kindInPage.js).
//   R5  The run says what it took.
import { absentRule } from './elementFacts.js';

// What cannot be taken back, in the languages the recorder meets most.
export const FINAL = 'delete|remove|discard|erase|cancel|unsubscribe|deactivate|pay|buy|purchase|order now|place order|checkout|book now|transfer|send money|löschen|entfernen|bezahlen|kaufen|supprimer|payer|acheter|eliminar|borrar|pagar|comprar|excluir|elimina|paga|verwijderen|betalen|trash|destroy|wipe|revoke|reject|refund|withdraw|terminate|archive|unpublish';

const ACTS = new Set(['click', 'dblclick', 'rightclick', 'hover']);
const CHECKS = new Set(['assert-element-visible', 'assert-element-has', 'remember']);
const LONG_MS = 30000, SETTLED_MS = 5000, KNOWN_MS = 1500;

const parsed = (v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch (e) { return null; } };
const isNot = (r) => !r || absentRule(r) || (r.kind === 'state' && r.name === 'hidden') || r.kind === 'count';
// A rule on what it says or is made of judges for itself; "is enabled" and the like need the right thing first.
const SAYS = new Set(['text', 'attribute', 'class', 'value', 'property']);

// → null, or { kind, named: [selector…], strict, exact, only, acts[, must] }
export function kindFor(action, locators) {
  const kind = parsed(action && action.by_kind), type = action && action.action_type;
  if (!kind || !Array.isArray(kind.selectors) || !kind.selectors.length) return null;
  const only = kind.only === true;
  if (action.only_if_shown && !only) return null;
  // Made for other selectors than the step has now: somebody pointed it at something else.
  if (!(ACTS.has(type) || CHECKS.has(type))) return null;
  if (kind.of !== locators[0]) return only && ACTS.has(type) && locators[0] ? { kind: { only }, named: [locators[0]], strict: false, exact: false, only } : null;
  const data = [kind.name, ...(kind.names || [])].filter(Boolean).map(v => String(v).toLowerCase());
  const asks = (v) => { const s = String(v == null ? '' : v).toLowerCase(); return s.length >= 3 && data.some(d => s.includes(d) || (d.includes(s) && !readsLike(kind, s))); };
  let exact = type === 'assert-element-visible' && action.input_type === 'validate' && asks(action.value);
  let strict = type === 'assert-element-visible' && !(action.input_type === 'validate' && action.value);
  if (type === 'assert-element-has') {
    const spec = parsed(action.value), rules = (spec && spec.rules) || [];
    if (!rules.length || rules.some(isNot)) return null;
    strict = !rules.some(r => SAYS.has(r.kind));
    exact = rules.some(r => SAYS.has(r.kind) && !/^not/.test(String(r.op || '')) && asks(r.value));
  }
  const which = only ? kind.item || kind.name || '' : null;
  const named = locators.filter(l => (only ? which && l.includes(which) : (kind.names || []).some(n => l.includes(n))));
  // No selector says which one: its item is asked for by name; without a name nothing is found.
  return { kind, named, strict, exact, only, acts: ACTS.has(type) && type !== 'hover', ...(only && !named.length ? { must: which } : {}) };
}
// Words every one of its kind has are no data: "starts with Open details for".
function readsLike(kind, s) {
  const r = kind.reads;
  return !!r && [r.is, r.start, r.end].some(p => p && String(p).trim().toLowerCase().includes(s.trim()));
}

// Is what the naming selectors found the named one? `hits`: those that found it, `asked`: all of them.
export function isNamed(use, hits) {
  const item = use.kind.item;
  return hits.length > 0 && (hits.length * 2 >= use.named.length || (!use.only && !!item && hits.some(s => s.includes(item))));
}

// Data comes late (an answer being written): a step that asks for some waits longer for it. `inVain`: the
// step before it did, and nothing came: no answer will be there for this one either.
export const kindTimeout = (timeoutMs, use, inVain = false) => (timeoutMs >= 10000 && !use.exact && !use.only && !inVain ? Math.max(timeoutMs, LONG_MS) : timeoutMs);

// Asked at every look at the page; true once what is there may be taken. `known`: an earlier step
// of this run found other data than was recorded.
export function kindSettles(deadline, use, known) {
  let sig = null, since = 0;
  return (found, now) => {
    if (!found) { sig = null; return false; }
    if (found.sig !== sig) { sig = found.sig; since = now; }
    if (use.must) return true;   // the recorded one itself
    return now >= deadline || (!use.exact && !found.short && now - since >= (known ? KNOWN_MS : SETTLED_MS));
  };
}

export function kindMissing(timeoutMs, use) {
  const which = use.kind.item || use.kind.name;
  if (use.must === '') return `Not found on the page after ${Math.round(timeoutMs / 100) / 10} s: this step is only about one item, and nothing in it says which. Point the step at it again.`;
  if (use.only) return `Not found on the page after ${Math.round(timeoutMs / 100) / 10} s${which ? `: “${which}”` : ''}. This step is only about that one, so no other was taken.`;
  return `Not found on the page after ${Math.round(timeoutMs / 100) / 10} s: ${use.kind.name ? `neither “${use.kind.name}” nor anything else of its kind` : 'nothing of its kind'} was there.`;
}
