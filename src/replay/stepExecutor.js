// Executes one recorded step inside the page for "Run in this browser". The service worker
// (BrowserRunner.js) drives the run and handles navigation, waits, screenshots, dialogs,
// URL waits and network checks; everything that needs the DOM lands here. Semantics follow
// the runner's handlers (runner/src/engine/actionHandlers.js, assertHandlers.js,
// visualChecker.js, spacingChecker.js) so a session passes or fails the same way on either
// path. The rules both engines share are named where they are implemented.
import FigmaService from '../services/FigmaService.js';
import StorageService from '../services/StorageService.js';
import { partsOf, choiceOf, designReport, notComparedReport, partOff, partMissing, partCompared, otherElementReason, NO_DESIGN_MESSAGE, visualSelectors } from './designReport.js';
export { visualSelectors };
import { extractStyles as extractFigmaStyles } from './figmaStyles.js';
import { readElementStyles } from './pageStyles.js';
import { parseUploadSpec, fileOf, hasContent, placeholderWarning } from './placeholderFiles.js';
import { installDialogRelay } from './dialogs.js';
import { dateFieldWords, DATE_FIELD_KINDS } from './dateFieldWords.js';
import { chooseByConsensus, keepFitting, fitsWords } from '../selectors/consensus.js';
import { queryDeep, allElementsDeep, textSample } from '../selectors/shadowQuery.js';
import { onlyIfShown, notShownResult, ONLY_IF_SHOWN_MS } from './onlyIfShown.js';
import { parseA11ySpec, axeOptions, summarizeAxe, judgeA11y, a11yFailureMessage, a11yWarningMessage, framesPassedBy } from './a11yCheck.js';
import { ensureAxe, axeContext, EXTENSION_EXCLUDE, EXTENSION_PARTS } from './axeLoader.js';
import { wordsOf, wordsToAct, wordsMissing, onlyItsPlace } from './wordsFit.js';
import { findKindInPage } from './kindInPage.js';
import { kindFor, isNamed, kindTimeout, kindSettles, kindMissing, FINAL } from './kindUse.js';
import { readElementFacts, parseElementSpec, factOptionsOf, evaluateElementRules, missedAsHidden, sureCopy, absentCheck, absentResult, elementFailureMessage, ELEMENT_HAS_TIMEOUT_MS, parseRememberSpec, rememberFrom, rememberFailureMessage } from './elementFacts.js';
import { emptiedBy, emptiedNote, parsePageSpec, judgePage, textInPage, textThere, aboutTag, tagNever, tagsInPage, askTags, tagClock, pageFailureMessage, compareValue, parseNumber, evalNumberExpression } from './valueCompare.js';
import { parseConditionSpec, conditionHolds, conditionWords, lastRoundWarning, judgeValueCondition, CONDITION_WAIT_MS } from './conditions.js';
import { readPageHealth, parseHealthSpec, healthReadOptions, needsErrors, needsLoad, evaluateHealthRules, healthFailureMessage, healthWarningMessage, HEALTH_LOAD_WAIT_MS } from './pageHealth.js';
import { readListItems, parseListSpec, listReadOptions, listPageLimit, sameItems, evaluateListRules, listFailureMessage, listSummary, listIsEach, eachLabel, LIST_TIMEOUT_MS, LIST_PAGE_WAIT_MS, LIST_SLOW_PAGE_MS, readPageTurn, judgePageTurn, pageFailure, pagesWarning, LIST_MAX_ITEMS } from './listCheck.js';
import { parseCompareSpec, valuesOf, judgeCompare, compareFailureMessage, compareDetails } from './compareCheck.js';
// A failure sentence starts with a capital, whatever the check's own name for the thing starts with.
const sentenceStart = (t) => { const s = String(t == null ? '' : t); return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; };

const STEP_TIMEOUT_MS = 15000;
const ACTION_TIMEOUT_MS = 10000;   // the runner's locator.click({ timeout: 10000 })
const ASSERT_TIMEOUT_MS = 10000;
const NEG_ASSERT_TIMEOUT_MS = 3000;
const POLL_MS = 200;
// Same constants as the runner (selfHealingLocator.HEAL_GRACE_MS, assertHandlers.ABSENCE_STABLE_MS).
export const HEAL_GRACE_MS = 3000;
export const ABSENCE_STABLE_MS = 500;
const ABSENCE_POLL_MS = 100;
// Where a mutating step notes that it is about to act (see markActing).
export const ACTING_KEY = 'swBrowserRunActing';
// Where a list check that walks several pages keeps what it has read so far (see listCheck).
export const LIST_PROGRESS_KEY = 'swBrowserRunList';

// Dialog answers the page's MAIN-world override announces are relayed to storage from here.
installDialogRelay();

const FILLABLE_INPUT_TYPES = new Set(['text', 'password', 'email', 'search', 'number', 'tel', 'url']);
const NON_INTERACTIVE_TAGS = new Set(['div', 'span', 'p', 'li', 'ul', 'ol', 'section', 'article']);
const EXTENSION_UI = '#qa-capture-overlay, [data-qa-extension="true"]';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

export function locatorsOf(action) {
  return [1, 2, 3, 4, 5, 6, 7].map(i => action[`locator_value_${i}`]).filter(Boolean);
}
export function isXPath(selector) {
  const s = String(selector).trim();
  return s.startsWith('/') || s.startsWith('(/') || s.startsWith('./');
}
// Through open shadow roots and ` >> ` chains, like the runner (selectors/shadowQuery.js).
export function queryAll(selector, root = document) {
  try { return queryDeep(selector, root); } catch { return []; }
}
// Playwright's notion: a non-empty box and not visibility:hidden. The extension's own
// overlay is never a match.
export function isVisible(el) {
  if (!(el instanceof Element)) return false;
  if (el.closest(EXTENSION_UI)) return false;
  const cs = getComputedStyle(el);
  if (cs.visibility === 'hidden' || cs.display === 'none') return false;
  // What a closed section (<details>) holds has a size and is not shown; Playwright says so too.
  if (typeof el.checkVisibility === 'function' && !el.checkVisibility()) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

// A selector of wordsOf's `relaxed`; one that ends in `reads=` is any element there that reads so.
function queryReading(selector, words) {
  const m = /^(?:(.*) >> )?reads=$/.exec(selector);
  if (!m) return queryAllStrict(selector).filter(el => el instanceof Element && fitsWords(el, words));
  const hits = (m[1] ? queryAllStrict(m[1]) : [document]).flatMap(allElementsDeep).filter(el => fitsWords(el, words));
  return hits.filter((el, i) => hits.indexOf(el) === i && !hits.some(o => o !== el && el.contains(o)));
}

// Like queryAll, but a malformed selector throws so the log can say "invalid".
function queryAllStrict(selector) { return queryDeep(selector, document); }

// Same shape as the runner's selfHealingLocator.buildLocatorLog: which locator matched and
// what happened to the others, stored with the step result as `locatorLog`.
export function buildLocatorLog(locators, usedIndex, outcomes, startedAt) {
  return {
    used: usedIndex >= 0 ? locators[usedIndex] : null,
    index: usedIndex >= 0 ? usedIndex + 1 : null,
    total: locators.length,
    healed: usedIndex > 0,
    attempts: locators.map((selector, i) => ({
      index: i + 1,
      selector,
      outcome: i === usedIndex ? 'used' : outcomes[i]?.outcome ? outcomes[i].outcome : (usedIndex >= 0 && i > usedIndex) ? 'skipped' : 'not-found',
      ...(outcomes[i]?.matches != null ? { matches: outcomes[i].matches } : {}),
    })),
    durationMs: Math.max(0, Date.now() - startedAt),
  };
}

// Self-healing lookup by consensus (selectors/consensus.js): every selector is evaluated
// and the visible element most of them agree on is used, polling until the timeout.
// The runner's findElement does the same inside the page, including the heal grace: the
// winner is accepted at once only when the primary selector (chain index 0) or a strict
// majority of the valid selectors points at it. Mid-render the primary has nothing to
// match yet while a class/positional fallback matches the old or half-built page, so a
// weak winner is re-evaluated for HEAL_GRACE_MS (bounded by the step timeout) and used
// only if it is still the best answer when the grace ends. `log.healGrace` records the wait.
// options.state 'attached': a match counts without being visible (hidden file input).
// A step on something whose words are data: the one that was named, or, when the page shows others
// this time, the one of the same kind (kindUse.js). Mirrors the runner's findNamedOrKind.
let otherData = false;   // a step of this run found other data than was recorded (on this page)
let inVain = false;      // the last step waited for data that never came
async function findNamedOrKind(action, locators, use, timeoutMs, options) {
  const startedAt = Date.now(), deadline = startedAt + timeoutMs, settles = kindSettles(deadline, use, otherData);
  const attached = options.state === 'attached', words = use.strict ? options.words || null : null;
  let outcomes = [];
  for (;;) {
    let matches = locators.map((selector) => {
      if (!use.named.includes(selector)) return null;
      let all; try { all = queryAllStrict(selector).filter(el => !el.closest || !el.closest(EXTENSION_UI)); } catch { return null; }
      return { all, visible: attached ? all.filter(el => el instanceof Element) : all.filter(isVisible) };
    });
    if (words) matches = keepFitting(matches, words).matches;
    const choice = chooseByConsensus(matches), took = choice ? choice.outcomes : matches.map(m => !m ? 'skipped' : m.all.length ? 'hidden' : 'not-found');
    outcomes = took.map((outcome, i) => (matches[i] ? { outcome, matches: matches[i].all.length } : { outcome: 'skipped' }));
    if (choice && isNamed(use, locators.filter((s, i) => took[i] === 'used' || took[i] === 'agree'))) {
      const log = buildLocatorLog(locators, choice.selectorIndex, outcomes, startedAt);
      log.consensus = { votes: choice.votes, dissent: choice.dissent };
      return { el: choice.element, selectorUsed: log.used, locatorLog: log };
    }
    const found = use.only && !use.must ? null : findKindInPage({ kind: use.kind, strict: use.strict, final: use.acts ? FINAL : '', must: use.must || null }), now = Date.now();
    if (settles(found, now)) {
      const log = buildLocatorLog(locators, -1, outcomes, startedAt);
      log.used = use.kind.selectors[found.index];
      if (use.must) return { el: found.el, selectorUsed: log.used, locatorLog: log };
      otherData = true;
      log.byKind = { recorded: use.kind.name || null, found: found.name || null };
      return { el: found.el, selectorUsed: log.used, locatorLog: log };
    }
    if (now >= deadline) break;
    await sleep(POLL_MS);
  }
  inVain = true;
  throw Object.assign(new Error(kindMissing(timeoutMs, use)), { locatorLog: buildLocatorLog(locators, -1, outcomes, startedAt) });
}

// One look at the page: what each way of finding the element matches now, and which one most of them agree on.
function voteNow(locators, attached, words) {
  const relaxedUsed = [];
  let closest = null;
  let matches = locators.map((selector, i) => {
    let all;
    try { all = queryAllStrict(selector); } catch { return null; }
    // Nothing reads exactly what was recorded: the same place, with the words that stay.
    if (!all.length && words && words.relaxed[i]) {
      try { all = queryReading(words.relaxed[i], words); relaxedUsed[i] = all.length > 0; } catch { all = []; }
    }
    all = all.filter(el => !el.closest || !el.closest(EXTENSION_UI));
    return { all, visible: attached ? all.filter(el => el instanceof Element) : all.filter(isVisible) };
  });
  if (words) { const r = keepFitting(matches, words); matches = r.matches; closest = r.closest; }
  const choice = chooseByConsensus(matches);
  if (!choice) return { matches, closest, relaxedUsed, choice };
  const agree = choice.outcomes.filter(o => o === 'used' || o === 'agree').length;
  const valid = choice.outcomes.filter(o => o !== 'invalid').length;
  return { matches, closest, relaxedUsed, choice, agree, valid, strong: choice.selectorIndex === 0 || agree * 2 > valid, outcomes: choice.outcomes.map((outcome, i) => ({ outcome, matches: matches[i] ? matches[i].all.length : undefined })) };
}

// A check found its element hidden: a copy of it that is shown now, or null. The runner's shownCopy (selfHealingLocator.js).
function shownCopy(action, hidden, words) {
  const all = locatorsOf(action), use = kindFor(action, all), locators = use ? use.named : all;
  if (!locators.length) return null;
  const startedAt = Date.now(), vote = voteNow(locators, false, use ? null : words);
  if (!vote.choice || !sureCopy(vote, hidden.locatorLog)) return null;
  const log = buildLocatorLog(locators, vote.choice.selectorIndex, vote.outcomes, startedAt);
  log.consensus = { votes: vote.choice.votes, dissent: vote.choice.dissent };
  if (vote.relaxedUsed[vote.choice.selectorIndex]) log.used = words.relaxed[vote.choice.selectorIndex];
  return { el: vote.choice.element, selectorUsed: log.used, locatorLog: log };
}

export async function findElement(action, timeoutMs = STEP_TIMEOUT_MS, options = {}) {
  const locators = locatorsOf(action);
  if (locators.length === 0) throw new Error('This step does not say what to look for on the page. Record the step again.');
  const use = kindFor(action, locators);
  const waited = inVain; inVain = false;
  if (use) return findNamedOrKind(action, locators, use, kindTimeout(timeoutMs, use, waited), options);
  const attached = options.state === 'attached';
  const words = options.words || wordsToAct(action, locators);   // what the element must read (wordsFit.js)
  let closest = null;
  const startedAt = Date.now();
  const deadline = startedAt + timeoutMs;
  const graceEnd = startedAt + Math.min(options.healGraceMs ?? HEAL_GRACE_MS, timeoutMs);
  let graceWaited = false;
  let outcomes = [];
  for (;;) {
    const vote = voteNow(locators, attached, words), { matches, relaxedUsed, choice } = vote;
    if (words) closest = vote.closest;
    if (choice) {
      const { strong } = vote;
      outcomes = vote.outcomes;
      if (strong || Date.now() >= graceEnd) {
        const log = buildLocatorLog(locators, choice.selectorIndex, outcomes, startedAt);
        log.consensus = { votes: choice.votes, dissent: choice.dissent };
        if (graceWaited) log.healGrace = { waitedMs: Math.max(0, Date.now() - startedAt), accepted: choice.selectorIndex === 0 ? 'primary' : strong ? 'majority' : 'fallback' };
        if (relaxedUsed[choice.selectorIndex]) log.used = words.relaxed[choice.selectorIndex];
        return { el: choice.element, selectorUsed: log.used, locatorLog: log };
      }
      graceWaited = true;
    } else {
      outcomes = matches.map(m => !m ? { outcome: 'invalid' } : m.all.length === 0 ? { outcome: 'not-found', matches: 0 } : { outcome: m.misfit ? 'mismatch' : 'hidden', matches: m.all.length });
    }
    if (Date.now() >= deadline) break;
    await sleep(POLL_MS);
  }
  throw Object.assign(new Error(words && (words.always || closest) ? wordsMissing(timeoutMs, words, closest) : `Not found on the page after ${Math.round(timeoutMs / 100) / 10} s (looked for in ${locators.length} ${locators.length === 1 ? 'way' : 'ways'})`), { locatorLog: buildLocatorLog(locators, -1, outcomes, startedAt) });
}

// ── Actionability ────────────────────────────────────────────────────────────────────────
// Playwright refuses to click what a user could not click, and waits for it to become
// clickable. This replay dispatches synthetic events straight at the element, so without
// the same checks it "clicked" buttons under a modal backdrop, reported disabled buttons
// as done and wrote into read-only inputs: steps passed here that fail on a worker.
// Before acting, wait (up to the action timeout) for the element to be enabled, at rest,
// and the thing that receives pointer events at its click point; otherwise fail and say
// what was in the way.

// → null, or why the element is disabled (Playwright's notion of "enabled").
export function disabledReason(el) {
  if (/^(BUTTON|INPUT|SELECT|TEXTAREA|OPTION|OPTGROUP)$/.test(el.tagName) && el.disabled) return 'disabled';
  const fieldset = el.closest('fieldset[disabled]');
  // Controls inside a disabled fieldset's first legend stay enabled.
  if (fieldset && /^(BUTTON|INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) {
    const legend = fieldset.querySelector(':scope > legend');
    if (!(legend && legend.contains(el))) return 'inside a disabled fieldset';
  }
  if (el.closest('[aria-disabled="true"]')) return 'marked aria-disabled';
  return null;
}

// `<div id="x" class="modal backdrop">`, for messages.
export function describeElement(el) {
  if (!el || !el.tagName) return 'another element';
  const id = el.id ? ` id="${el.id}"` : '';
  const cls = typeof el.className === 'string' && el.className.trim() ? ` class="${el.className.trim().split(/\s+/).slice(0, 3).join(' ')}"` : '';
  return `<${el.tagName.toLowerCase()}${id}${cls}>`;
}

function clickPoint(el) {
  const r = el.getBoundingClientRect();
  const vw = window.innerWidth || document.documentElement.clientWidth || 0;
  const vh = window.innerHeight || document.documentElement.clientHeight || 0;
  // The centre of the part of the box that is inside the viewport.
  const left = Math.max(r.left, 0), right = vw ? Math.min(r.right, vw) : r.right;
  const top = Math.max(r.top, 0), bottom = vh ? Math.min(r.bottom, vh) : r.bottom;
  if (right <= left || bottom <= top) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  return { x: (left + right) / 2, y: (top + bottom) / 2 };
}

// The element that would receive a pointer event at the point, through open shadow roots,
// ignoring this extension's own UI (the replay banner must not count as a cover: the events
// are dispatched at the element, not through the compositor). null when hit testing has
// nothing to say (point outside the viewport, no layout).
function topElementAt(x, y) {
  let root = document, hit = null;
  for (let depth = 0; depth < 10; depth++) {
    const stack = typeof root.elementsFromPoint === 'function' ? root.elementsFromPoint(x, y) : [typeof root.elementFromPoint === 'function' ? root.elementFromPoint(x, y) : null];
    const top = (stack || []).find(el => el && !(el.closest && el.closest(EXTENSION_UI)));
    if (!top || top === hit) break;
    hit = top;
    if (!top.shadowRoot) break;
    root = top.shadowRoot;
  }
  return hit;
}
// Is `inner` the same as, or inside, `outer` (crossing shadow boundaries)?
function composedContains(outer, inner) {
  for (let n = inner; n; n = n.parentNode || n.host) if (n === outer) return true;
  return false;
}

// → null when the element receives pointer events at its click point (the hit lands on
// it, inside it, or on a label that activates it), else the element in the way.
export function clickBlocker(el) {
  const { x, y } = clickPoint(el);
  const hit = topElementAt(x, y);
  if (!hit) return null;
  if (composedContains(el, hit)) return null;
  const label = hit.closest ? hit.closest('label') : null;
  if (label && (label.control === el || (el.labels && Array.from(el.labels).includes(label)))) return null;
  return hit;
}

// Is the whole box inside the window (a box larger than the window: its click point)?
export function isInViewport(el, win = window) {
  if (!el || typeof el.getBoundingClientRect !== 'function') return false;
  const r = el.getBoundingClientRect();
  const vw = win.innerWidth || win.document?.documentElement?.clientWidth || 0;
  const vh = win.innerHeight || win.document?.documentElement?.clientHeight || 0;
  if (!vw || !vh || (!r.width && !r.height)) return false;
  if (r.width > vw || r.height > vh) { const x = r.left + r.width / 2, y = r.top + r.height / 2; return x >= 0 && x <= vw && y >= 0 && y <= vh; }
  return r.top >= 0 && r.left >= 0 && r.bottom <= vh && r.right <= vw;
}
// Scroll only when needed, like a person and like the cloud engine (Playwright's
// scrollIntoViewIfNeeded). Centring an element that is already on screen moves the page,
// and pages close what they opened when the page moves: on a hotel site's date picker the
// day to click was found, the page was scrolled to centre it, the picker closed on that
// scroll and the step then failed with "element not found".
export function bringIntoView(el) {
  if (typeof el.scrollIntoView !== 'function' || isInViewport(el)) return false;
  el.scrollIntoView({ block: 'center', inline: 'center' });
  return true;
}

const DETACHED = 'ELEMENT_DETACHED';
const sameBox = (a, b) => Math.abs(a.left - b.left) < 0.5 && Math.abs(a.top - b.top) < 0.5 && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;

// verb: 'click' | 'fill' | … for the message. needs: { visible, hit, editable }.
export async function waitActionable(el, verb, { visible = true, hit = true, editable = false, timeoutMs = ACTION_TIMEOUT_MS } = {}) {
  const deadline = Date.now() + timeoutMs;
  bringIntoView(el);
  for (;;) {
    if (el.isConnected === false) throw Object.assign(new Error('It was removed from the page before the step could act on it'), { code: DETACHED });
    let reason = null;
    if (visible && !isVisible(el)) reason = 'it is not visible';
    else if (disabledReason(el)) reason = `it is ${disabledReason(el)}`;
    else if (editable && el.readOnly) reason = 'it is read-only';
    else if (hit) {
      // At rest: the same box on two looks a moment apart (an element sliding in would be
      // hit-tested at a point it is about to leave).
      const before = el.getBoundingClientRect();
      await sleep(50);
      const after = el.getBoundingClientRect();
      if (!sameBox(before, after)) reason = 'it is still moving';
      else {
        const blocker = clickBlocker(el);
        if (blocker) {
          reason = `it is covered by ${describeElement(blocker)}`;
          if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center', inline: 'center' });
        }
      }
    }
    if (!reason) return;
    if (Date.now() >= deadline) throw new Error(`Cannot ${verb} the element: ${reason} (waited ${timeoutMs}ms)`);
    await sleep(100);
  }
}

// Before a step changes the page it notes so in storage, with the lookup's result. If the
// page then navigates and the answer to the service worker is lost with it, BrowserRunner
// reads this note: present means "the step did act, the navigation is its effect" (and
// gives it the locator log back); absent means the step had not acted yet and can be sent
// again to the new page. Asserts and checks never write it: they are always safe to repeat.
async function markActing(ctx, found) {
  if (!ctx || ctx.stepToken == null) return;
  try { await chrome.storage.local.set({ [ACTING_KEY]: { token: ctx.stepToken, selectorUsed: found.selectorUsed ?? null, locatorLog: found.locatorLog ?? null } }); }
  catch { /* storage unavailable: the step still runs, it just cannot be told apart later */ }
}

const MAX_REFINDS = 2;
// Locate → wait until actionable → note "acting" → act. A node that was detached between
// the lookup and the action (a re-render) is looked up again instead of acted on blind,
// like the runner's firstAction. Errors carry the locator log.
async function actOn(action, ctx, verb, needs, act, findOptions = {}) {
  for (let attempt = 0; ; attempt++) {
    const found = await findElement(action, STEP_TIMEOUT_MS, findOptions);
    try {
      await waitActionable(found.el, verb, needs);
      await markActing(ctx, found);
      const extra = await act(found.el, found);
      return { ok: true, selectorUsed: found.selectorUsed, locatorLog: found.locatorLog, ...(extra || {}) };
    } catch (err) {
      if (err.code === DETACHED && attempt < MAX_REFINDS) continue;
      if (err.locatorLog == null) err.locatorLog = found.locatorLog;
      throw err;
    }
  }
}

function center(el) {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}
function mouse(el, type, { x, y }, extra = {}) {
  const init = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 0, buttons: type.endsWith('down') || type.endsWith('move') ? 1 : 0, view: window, ...extra };
  if (type.startsWith('pointer')) el.dispatchEvent(new PointerEvent(type, { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
  else el.dispatchEvent(new MouseEvent(type, init));
}

// A real user click is a pointer sequence, not just a `click` event; frameworks that
// open menus on mousedown or track pointerdown need the whole sequence. The caller has
// already established that the element receives events at its click point.
// A control (button, link, field…) is clicked at its centre: robust when its size changes.
// A container is clicked where the user clicked it when that was recorded (`point`): its
// centre can be a different control altogether.
const CONTROL = 'a[href],button,input,select,textarea,label,option,summary,[role=button],[role=link],[role=menuitem],[role=tab],[role=option],[role=checkbox],[role=radio],[role=switch],[contenteditable=""],[contenteditable=true]';
export function isControl(el) { try { return !!el.matches(CONTROL); } catch { return false; } }
export function recordedPoint(el, point) {
  if (!point || isControl(el) || typeof el.getBoundingClientRect !== 'function') return null;
  const fx = Number(point.x), fy = Number(point.y);
  if (!(fx >= 0 && fx <= 1 && fy >= 0 && fy <= 1)) return null;
  const r = el.getBoundingClientRect();
  if (!(r.width > 0 && r.height > 0)) return null;
  return { x: r.left + Math.min(Math.max(fx * r.width, 1), r.width - 1), y: r.top + Math.min(Math.max(fy * r.height, 1), r.height - 1) };
}
export function realClick(el, point = null) {
  const c = recordedPoint(el, point) || clickPoint(el);
  const hit = topElementAt(c.x, c.y);
  const target = hit && composedContains(el, hit) ? hit : el;
  mouse(target, 'pointerover', c); mouse(target, 'mouseover', c);
  mouse(target, 'pointerdown', c); mouse(target, 'mousedown', c);
  if (typeof el.focus === 'function') el.focus({ preventScroll: true });
  mouse(target, 'pointerup', c); mouse(target, 'mouseup', c);
  if (typeof target.click === 'function') target.click(); else mouse(target, 'click', c);
}

// Pointer movement onto the element. Scripts listening for mouseenter/mouseover see it; a
// CSS-only `:hover` rule cannot be triggered from a content script (documented limitation).
export function clickHolding(el, keys) {
  const c = clickPoint(el), hit = topElementAt(c.x, c.y), target = hit && composedContains(el, hit) ? hit : el;
  const mac = /Mac/.test(navigator.platform || ''), held = new Set((Array.isArray(keys) ? keys : []).map(k => (k === 'ControlOrMeta' ? (mac ? 'Meta' : 'Control') : k)));
  const init = { bubbles: true, cancelable: true, composed: true, view: window, clientX: c.x, clientY: c.y, button: 0, ctrlKey: held.has('Control'), metaKey: held.has('Meta'), shiftKey: held.has('Shift'), altKey: held.has('Alt') };
  target.dispatchEvent(new MouseEvent('mousedown', { ...init, buttons: 1 }));
  if (typeof el.focus === 'function') el.focus({ preventScroll: true });
  target.dispatchEvent(new MouseEvent('mouseup', init));
  target.dispatchEvent(new MouseEvent('click', init));
}
export function hoverElement(el) {
  const c = clickPoint(el);
  const hit = topElementAt(c.x, c.y);
  const target = hit && composedContains(el, hit) ? hit : el;
  mouse(target, 'pointerover', c); mouse(target, 'mouseover', c);
  // Enter events do not bubble: the browser fires one on every element the pointer comes
  // to be inside, outermost first. A menu whose listener sits on a wrapper of the hovered
  // element only opens when the wrapper gets its own event.
  const chain = [];
  for (let n = target; n && n.nodeType === 1; n = n.parentElement || (n.getRootNode && n.getRootNode().host) || null) chain.unshift(n);
  for (const node of chain) {
    for (const type of ['pointerenter', 'mouseenter']) {
      const init = { bubbles: false, cancelable: false, composed: false, clientX: c.x, clientY: c.y, view: window };
      node.dispatchEvent(type === 'pointerenter' ? new PointerEvent(type, { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true }) : new MouseEvent(type, init));
    }
  }
  mouse(target, 'pointermove', c, { buttons: 0 }); mouse(target, 'mousemove', c, { buttons: 0 });
}

export function doubleClick(el) {
  realClick(el);
  realClick(el);
  mouse(el, 'dblclick', clickPoint(el), { detail: 2 });
}

export function rightClick(el) {
  const c = clickPoint(el);
  const right = { button: 2, buttons: 2 };
  mouse(el, 'pointerdown', c, right); mouse(el, 'mousedown', c, right);
  mouse(el, 'pointerup', c, { button: 2, buttons: 0 }); mouse(el, 'mouseup', c, { button: 2, buttons: 0 });
  mouse(el, 'contextmenu', c, { button: 2, buttons: 0 });
}

// ── Keys ─────────────────────────────────────────────────────────────────────────────────
// `press` values are in Playwright form: `Enter`, `Escape`, `ArrowDown`, `Control+a`.
const KEY_CODES = { Enter: 13, Escape: 27, Tab: 9, Backspace: 8, Delete: 46, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35, PageUp: 33, PageDown: 34, ' ': 32 };
// `ControlOrMeta+k` is Cmd on a Mac and Ctrl anywhere else, and so is `Meta+k` off a Mac, where it was
// recorded (the runner's actionHandlers.js keyHere says the same).
export function parseKeyCombo(combo, mac = /Mac/.test(globalThis.navigator?.platform || '')) {
  const raw = String(combo || '').trim();
  if (!raw) return null;
  // "Control++" is Control and the plus key.
  const parts = raw.endsWith('++') ? [...raw.slice(0, -2).split('+'), '+'] : raw === '+' ? ['+'] : raw.split('+');
  let key = parts.pop();
  if (key === 'Space') key = ' ';
  const mods = new Set(parts.map(m => (m === 'ControlOrMeta' || (m === 'Meta' && !mac && !parts.includes('Control')) ? (mac ? 'Meta' : 'Control') : m)));
  const code = key.length === 1 ? (/[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : /\d/.test(key) ? `Digit${key}` : key === ' ' ? 'Space' : '') : key;
  const keyCode = KEY_CODES[key] ?? (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0);
  return { key, code, keyCode, ctrlKey: mods.has('Control'), metaKey: mods.has('Meta'), shiftKey: mods.has('Shift'), altKey: mods.has('Alt') };
}

// Synthetic key events are not trusted: the browser does not run a key's default action
// for them. The defaults a recording actually relies on are done by hand when the page
// did not cancel the keydown: Enter submits the form of a text field or activates a
// button/link, Space activates a button or toggles a checkbox, Control/Meta+A selects a
// field's text. Caret movement, text deletion and native widget keys (a <select>'s arrow
// keys) are not reproduced; the worker run (real key input) is the reference for those.
export function pressKey(el, combo) {
  const k = parseKeyCombo(combo);
  if (!k) throw new Error('This step does not say which key to press');
  const target = el || document.activeElement || document.body;
  const init = { key: k.key, code: k.code, keyCode: k.keyCode, which: k.keyCode, ctrlKey: k.ctrlKey, metaKey: k.metaKey, shiftKey: k.shiftKey, altKey: k.altKey, bubbles: true, cancelable: true, composed: true, view: window };
  const proceed = target.dispatchEvent(new KeyboardEvent('keydown', init));
  if (proceed) {
    const tag = target.tagName;
    const type = String(target.type || '').toLowerCase();
    const isButton = tag === 'BUTTON' || tag === 'SUMMARY' || (tag === 'INPUT' && /^(button|submit|reset|image)$/.test(type)) || target.getAttribute?.('role') === 'button';
    const modified = k.ctrlKey || k.metaKey || k.altKey;
    if (k.key === 'Enter' && !modified) {
      if (isButton || (tag === 'A' && target.hasAttribute('href'))) target.click();
      else if (tag === 'INPUT' && !/^(checkbox|radio|file|button|submit|reset|image)$/.test(type) && target.form) {
        // Implicit submission: through the form's default button when it has one.
        const btn = target.form.querySelector('[type="submit"]:not([disabled]), button:not([type]):not([disabled])');
        if (btn) btn.click(); else if (typeof target.form.requestSubmit === 'function') target.form.requestSubmit(); else target.form.submit();
      }
    } else if (k.key === ' ' && !modified) {
      if (isButton || (tag === 'INPUT' && /^(checkbox|radio)$/.test(type))) target.click();
    } else if (k.key.toLowerCase() === 'a' && (k.ctrlKey || k.metaKey) && typeof target.select === 'function') {
      target.select();
    }
  }
  target.dispatchEvent(new KeyboardEvent('keyup', init));
}

function submitForm(el) {
  const form = el.tagName === 'FORM' ? el : el.closest('form');
  if (!form) return;
  const btn = form.querySelector('[type="submit"], button:not([type="button"])');
  if (btn) btn.click(); else form.requestSubmit();
}

// A date or time field keeps nothing of a text written another way than its own (2026-12-05), and
// Chrome says nothing: the step passed here with an empty field while the same step failed on a
// computer and in the cloud (so it fails here too). The sentence is
// the runner's own (dateFieldWords.js, a whole-file mirror). null when the field kept the text,
// when the step's text is empty, or for any other field.
export function dateFieldProblem(el, text) {
  const kind = el?.tagName === 'INPUT' ? String(el.type || '').toLowerCase() : '';
  const wanted = String(text ?? '').trim();
  if (!DATE_FIELD_KINDS.includes(kind) || !wanted) return null;
  return String(el.value ?? '') === '' ? dateFieldWords(kind, wanted, '') : null;
}

// Sets a value the way typing would, so React/Vue/Angular see the change: the native
// setter bypasses the framework's instrumented property, then input/change events fire.
// The caller has checked that the element is enabled and editable.
export function fillElement(el, value) {
  if (typeof el.focus === 'function') el.focus({ preventScroll: true });
  if (el.isContentEditable) {
    el.textContent = value;
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
    return;
  }
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, value); else el.value = value;
  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}
// A fill recorded as typed (`action.typed`: the recorder saw keys go down in the field
// while the text arrived) is entered the way the keyboard brings text: for every character
// keydown, keypress, the character with an input event, keyup. A page whose script reacts
// to keys (a button turned on at "keyup") then sees what it saw from the person; set in one
// go by fillElement it sees none of it. The runner does the same with real key input
// (actionHandlers.js typeText); here the key events are made by script, like pressKey's.
// Same limits as the runner: fields the keyboard does not spell into (a date, a colour) and
// text with a line break outside a text area are set in one go, what the field holds is
// replaced, and of a very long text only the end is typed.
const TYPED_KINDS = new Set(['text', 'search', 'email', 'password', 'tel', 'url', 'number']);
export const TYPE_KEYS_MAX = 400;
function charKey(ch) {
  const letter = /^[a-z]$/i.test(ch), digit = /^\d$/.test(ch);
  const keyCode = ch === '\n' ? 13 : letter || digit ? ch.toUpperCase().charCodeAt(0) : ch === ' ' ? 32 : 0;
  return { key: ch === '\n' ? 'Enter' : ch, code: ch === '\n' ? 'Enter' : letter ? `Key${ch.toUpperCase()}` : digit ? `Digit${ch}` : ch === ' ' ? 'Space' : '', keyCode, which: keyCode, shiftKey: letter && ch !== ch.toLowerCase(), bubbles: true, cancelable: true, composed: true, view: window };
}
// `over` (the step's `typed_over`, recorder 1.0.30; the runner's typeText `existing: 'typedOver'`): the
// text is typed over what the field holds, the first key taking its place, so the field is never empty
// on the way (a page that reacts to an empty field sees none). Without it, as before: emptied first.
export function typeElement(el, value, { over = false } = {}) {
  const text = String(value ?? '');
  const rich = !!el.isContentEditable;
  const kind = el.tagName === 'INPUT' ? String(el.getAttribute('type') || 'text').toLowerCase() : null;
  const spelled = rich || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && TYPED_KINDS.has(kind));
  if (!spelled || (text.includes('\n') && el.tagName !== 'TEXTAREA')) { fillElement(el, text); return; }
  if (typeof el.focus === 'function') el.focus({ preventScroll: true });
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = rich ? null : Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  const set = (v) => { if (rich) el.textContent = v; else if (setter) setter.call(el, v); else el.value = v; };
  const input = (inputType, data) => el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType, data }));
  if ((rich ? el.textContent : el.value) !== '' && !(over && text)) { set(''); input('deleteContentBackward', null); }
  const head = text.length > TYPE_KEYS_MAX ? text.slice(0, text.length - TYPE_KEYS_MAX) : '';
  let now = head;
  if (head) { set(head); input('insertText', head); }
  // A field with a length limit takes no more characters than that, as it would from the keyboard.
  const limit = !rich && el.maxLength > 0 ? el.maxLength : Infinity;
  for (const ch of text.slice(head.length)) {
    const init = charKey(ch);
    if (el.dispatchEvent(new KeyboardEvent('keydown', init))) {
      el.dispatchEvent(new KeyboardEvent('keypress', { ...init, charCode: ch === '\n' ? 13 : ch.codePointAt(0) }));
      if (now.length + ch.length <= limit) { now += ch; set(now); input(ch === '\n' ? 'insertLineBreak' : 'insertText', ch === '\n' ? null : ch); }
    }
    el.dispatchEvent(new KeyboardEvent('keyup', init));
  }
  if (!rich) el.dispatchEvent(new Event('change', { bubbles: true }));
}
// Playwright's fill only accepts these; filling anything else is a recording that no
// longer points at a field.
function assertFillable(el) {
  if (el.isContentEditable || el.tagName === 'TEXTAREA') return;
  if (el.tagName === 'INPUT' && !/^(checkbox|radio|file|button|submit|reset|image|hidden)$/i.test(el.type || '')) return;
  throw new Error(`This is no field that can be typed into (${describeElement(el)})`);
}

// value "true" | "false": the state after the user's action (Playwright's setChecked).
function setChecked(el, want) {
  const native = el.tagName === 'INPUT' && /^(checkbox|radio)$/i.test(el.type || '');
  const aria = el.getAttribute('aria-checked');
  if (!native && aria == null) throw new Error(`This is no box that can be ticked (${describeElement(el)})`);
  const state = () => native ? el.checked === true : el.getAttribute('aria-checked') === 'true';
  const isRadio = native ? el.type === 'radio' : el.getAttribute('role') === 'radio';
  // A radio can only be turned on.
  if (isRadio && !want) return { noop: true };
  if (state() === want) return {};
  realClick(el);
  if (state() !== want) throw new Error('Clicking the checkbox did not change its state');
  return {};
}

// The recording has no file bytes: a generated placeholder with the recorded name and
// type goes on the input (placeholderFiles.js), without the input having to be visible.
function setPlaceholderFiles(el, recorded) {
  const input = el.tagName === 'LABEL' && el.control ? el.control : el;
  if (!(input.tagName === 'INPUT' && String(input.type).toLowerCase() === 'file')) throw new Error(`Cannot upload: ${describeElement(el)} is not a file input`);
  const chosen = input.multiple ? recorded : recorded.slice(0, 1);
  const dt = new DataTransfer();
  for (const f of chosen.map(fileOf)) {
    const bytes = Uint8Array.from(atob(f.base64), ch => ch.charCodeAt(0));
    dt.items.add(new File([bytes], f.name, { type: f.mimeType }));
  }
  input.files = dt.files;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return chosen;
}

// Several options of one list are kept as a JSON list of their words (the runner's severalOptions).
export function severalOptions(value) {
  if (!/^\s*\[/.test(String(value ?? ''))) return null;
  try { const v = JSON.parse(value); return Array.isArray(v) && v.every(x => typeof x === 'string') ? v : null; } catch { return null; }
}
export function selectOption(el, value) {
  const options = Array.from(el.options || []);
  const several = severalOptions(value);
  if (several && el.multiple) {
    const found = several.map(v => options.find(o => o.value === v) || options.find(o => o.label === v || o.textContent.trim() === v));
    const missing = several.find((_, i) => !found[i]);
    if (missing !== undefined) throw new Error(`Option "${missing}" not found in select (${options.length} options)`);
    for (const o of options) o.selected = found.includes(o);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }
  const match = options.find(o => o.value === value) || options.find(o => o.label === value || o.textContent.trim() === value);
  if (!match) throw new Error(`Option "${value}" not found in select (${options.length} options)`);
  el.value = match.value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function normalize(s) { return String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase(); }

// Is this text visible on the page? Same rules as the runner (engine/textMatch.js
// findVisibleTextInPage; change both): case-insensitive substring with whitespace collapsed
// on both sides, VISIBLE matches only (a hidden copy earlier in the DOM neither satisfies
// "visible" nor blocks a later visible one), first an element whose own text nodes contain
// it, then text split across inline children through the rendered text of the tightest
// visible element containing it. Returns that element or null.
const TEXT_SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1 };
export function findVisibleText(text) {
  const needle = normalize(text);
  if (!needle || !document.body) return null;
  const skip = (el) => !!TEXT_SKIP[el.tagName] || !!el.closest(EXTENSION_UI);
  const elements = allElementsDeep(document.body).filter(el => !skip(el));
  for (const el of elements) {
    if (el.tagName === 'DETAILS' && !el.open) continue;   // its own words are in the closed part; its heading is an element
    const own = Array.from(el.childNodes).filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent).join(' ');
    const haystack = normalize(own) || (el.tagName === 'INPUT' && ['submit', 'button', 'reset'].includes(el.type) ? normalize(el.value) : '');
    if (haystack.includes(needle) && isVisible(el)) return el;
  }
  // innerText leaves out visibility:hidden text, but for an element that is not rendered at
  // all it falls back to textContent, so display:none subtrees are skipped explicitly.
  const rendered = (el) => normalize(typeof el.innerText === 'string' ? el.innerText : el.textContent);
  const tightest = (el) => {
    let inChild = false;
    for (const child of el.children) {
      if (skip(child) || getComputedStyle(child).display === 'none') continue;
      if (!rendered(child).includes(needle)) continue;
      inChild = true;
      const hit = tightest(child);
      if (hit) return hit;
    }
    return !inChild && isVisible(el) ? el : null;
  };
  return rendered(document.body).includes(needle) ? tightest(document.body) : null;
}

async function pollUntil(fn, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() >= deadline) return null;
    await sleep(POLL_MS);
  }
}

// "Not visible", one meaning in both engines (the runner's waitStableAbsence): absent
// CONTINUOUSLY for ABSENCE_STABLE_MS, and that window completes within the 3 s deadline.
// A fading spinner passes; a banner that stays fails; a one-poll flicker does not pass.
export async function waitStableAbsence(probe, { stableMs = ABSENCE_STABLE_MS, timeoutMs = NEG_ASSERT_TIMEOUT_MS, pollMs = ABSENCE_POLL_MS } = {}) {
  const deadline = Date.now() + timeoutMs;
  let absentSince = null;
  for (;;) {
    const present = probe();
    const now = Date.now();
    if (present === false) {
      if (absentSince == null) absentSince = now;
      if (now - absentSince >= stableMs) return true;
    } else {
      absentSince = null;
    }
    if ((absentSince ?? now) + stableMs > deadline) return false;
    await sleep(pollMs);
  }
}

// A design check in the person's own browser: ONE Figma design compared with every part of
// the page the check names, reported like the runner's visualChecker.checkVisual does
// (replay/designReport.js is the same text as its report code): each part is located like a
// click (chain, consensus, waiting), confirmed by its recorded text, read with the shared
// style reader and compared with the shared comparator over the things the test ticked.
// The design is read through the platform with the project's token; the file is the
// check's own.
const FIGMA_CODES = { FIGMA_LIMIT: 'limit', FIGMA_TOKEN_REFUSED: 'refused', FIGMA_NOT_CONFIGURED: 'refused', FIGMA_FILE_NOT_FOUND: 'no-file', FIGMA_NO_FILE: 'no-file', FIGMA_NODE_NOT_FOUND: 'no-design', BAD_NODE: 'no-design' };
const NEXT_PART_TIMEOUT_MS = 5000;
async function visualCheck(action, ctx) {
  const vcd = action.visual_check_data;
  const parts = partsOf(vcd);
  const picked = choiceOf(vcd);
  const fileKey = vcd?.figmaFileKey || ctx?.figma?.fileKey || null;
  if (!vcd || !vcd.figmaNodeId || !parts.length) return notComparedReport(vcd, fileKey, picked, [], 'no-design', NO_DESIGN_MESSAGE);
  const projectId = ctx?.figma?.projectId || ctx?.projectId;
  let figmaStyles;
  try {
    if (!projectId) throw Object.assign(new Error('This run does not say which project its Figma token belongs to, so nothing was compared.'), { code: 'FIGMA_NOT_CONFIGURED' });
    const [backendUrl, apiKey] = await Promise.all([StorageService.getBackendUrl(), StorageService.getBackendApiKey()]);
    figmaStyles = extractFigmaStyles(await FigmaService.getNodeData(backendUrl, apiKey, projectId, vcd.figmaNodeId, fileKey));
  } catch (err) {
    return notComparedReport(vcd, fileKey, picked, parts, FIGMA_CODES[err?.code] || 'unreachable', err?.code ? err.message : `Figma could not be read (${err?.message || 'no answer'}), so nothing was compared.`);
  }
  const out = [];
  const timeoutMs = ctx?.visualTimeoutMs ?? STEP_TIMEOUT_MS;
  let waited = false;
  for (const [i, part] of parts.entries()) {
    if (part.off) { out.push(partOff(part)); continue; }
    const pseudo = Object.fromEntries(part.selectors.slice(0, 7).map((sel, n) => [`locator_value_${n + 1}`, sel]));
    let found;
    try { found = await findElement(pseudo, waited ? Math.min(timeoutMs, NEXT_PART_TIMEOUT_MS) : timeoutMs); }
    catch (err) {
      if (!/^(?:Element not found|Not found on the page)/.test(err.message)) throw err;
      out.push(partMissing(part, { locatorLog: err.locatorLog ?? null }));
      waited = true;
      continue;
    }
    waited = true;
    const identity = { selectorUsed: found.selectorUsed, locatorLog: found.locatorLog };
    if (part.text) {
      const mismatch = spacingTextMismatch(part.text, found.el.innerText ?? found.el.textContent ?? '');
      if (mismatch) { out.push(partMissing(part, { ...identity, reason: otherElementReason(mismatch) })); continue; }
    }
    const webStyles = readElementStyles(found.el);
    if (!webStyles) { out.push(partMissing(part, identity)); continue; }
    out.push(partCompared(part, i, parts.length, figmaStyles, webStyles, picked.things, identity));
  }
  return designReport(vcd, fileKey, picked, out);
}

// Which selectors one end of a spacing check replays with: the chain the recorder stored
// (element1Selectors), or the single selector of a check added from the dashboard or
// recorded before chains were kept.
export function spacingSelectors(scd, n) {
  const chain = scd?.[`element${n}Selectors`];
  const list = Array.isArray(chain) && chain.length ? chain : [scd?.[`element${n}Selector`]];
  return list.filter(Boolean);
}

// Did the selector land on the element that was measured? The recorder stored a sample
// of its visible text; an element with no text (an image, an icon) has nothing to compare.
export function spacingTextMismatch(recorded, actual) {
  const want = textSample(recorded);
  if (!want) return null;
  const got = textSample(actual);
  return want === got ? null : { expected: want, actual: got };
}

const spacingFailure = (errorMessage, extra = {}) => ({ passed: false, actualH: null, actualV: null, details: [], errorMessage, ...extra });

// A padding check (`mode: 'padding'`) measures an element inside its container instead of
// the gap between two elements: element 1 is the inner element, element 2 the container,
// and `expectedPadding` holds the distance from each chosen side of the inner element to
// the same side of the container ({ top?, right?, bottom?, left? }, only the sides the
// person picked). Same four functions as the runner's engine/spacingChecker.js.
export const PADDING_SIDES = ['top', 'right', 'bottom', 'left'];
export function isPaddingCheck(scd) { return scd?.mode === 'padding'; }
export function paddingExpectations(scd) {
  const want = scd?.expectedPadding && typeof scd.expectedPadding === 'object' ? scd.expectedPadding : {};
  return PADDING_SIDES.filter(side => want[side] != null && want[side] !== '' && Number.isFinite(Number(want[side]))).map(side => [side, Number(want[side])]);
}
export function paddingDistances(inner, container) {
  const round = (v) => Math.round(v * 10) / 10;
  return { top: round(inner.top - container.top), right: round(container.right - inner.right), bottom: round(container.bottom - inner.bottom), left: round(inner.left - container.left) };
}
export function paddingDetails(scd, actual) {
  const tolerance = scd.tolerance ?? 4;
  return paddingExpectations(scd).map(([side, expected]) => ({ direction: side, expected, actual: actual[side], tolerance, passed: Math.abs(actual[side] - expected) <= tolerance }));
}

// ── Measured when the page stands still (the runner's spacingChecker.js has the same) ──
// Right after the step that opened it a page is still moving: an image above the measured part
// has no height yet, a web font that has not arrived gives a text another width. So before the
// boxes are read the page's fonts are in, the images a person sees are loaded (a `loading="lazy"`
// one outside the window is not waited for), and two readings in a row agree. Every wait has an
// end; when one runs out the check still measures and its failure says the page was still changing.
export const SETTLE_LOAD_MS = 5000, SETTLE_STILL_MS = 3000, SETTLE_EVERY_MS = 100;
async function pageLoaded(limitMs) {
  const seen = (img) => {
    if (img.loading !== 'lazy') return true;
    const r = img.getBoundingClientRect();
    return r.bottom > 0 && r.top < (window.innerHeight || 0) && r.right > 0 && r.left < (window.innerWidth || 0);
  };
  const pending = () => [...document.images].filter(img => !img.complete && (img.currentSrc || img.src) && seen(img));
  const fontsLoading = () => !!document.fonts && document.fonts.status === 'loading';
  const started = Date.now();
  // A font is asked for only once a text that uses it is laid out: one turn first.
  await sleep(0);
  for (;;) {
    const images = pending().length, fonts = fontsLoading();
    if (!images && !fonts) return null;
    if (Date.now() - started >= limitMs) return images && fonts ? 'fonts and images' : images ? 'images' : 'fonts';
    await sleep(50);
  }
}
const rectsOf = (els) => els.map(el => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; });
const sameRects = (a, b) => a.length === b.length && a.every((r, i) => ['left', 'top', 'right', 'bottom'].every(k => Math.abs(r[k] - b[i][k]) < 0.05));
export async function measureWhenStill(els, { loadMs = SETTLE_LOAD_MS, stillMs = SETTLE_STILL_MS, everyMs = SETTLE_EVERY_MS } = {}) {
  const waiting = await pageLoaded(loadMs);
  const started = Date.now();
  let last = rectsOf(els);
  for (;;) {
    await sleep(everyMs);
    const next = rectsOf(els);
    if (sameRects(last, next)) return { rects: next, settled: !waiting, waiting };
    last = next;
    if (Date.now() - started >= stillMs) return { rects: last, settled: false, waiting };
  }
}
// What a check that did not hold says: each space that differed and the window it was measured in.
const SPACE_WHERE = { horizontal: 'across', vertical: 'down', top: 'above it', right: 'to its right', bottom: 'below it', left: 'to its left' };
export function spacingFailureSentence(details, { measuredAt = null, settled = true, waiting = null } = {}) {
  const miss = (details || []).filter(d => d && d.passed === false);
  if (!miss.length) return null;
  const spaces = miss.map((d, i) => `${i ? 'the' : 'The'} space ${SPACE_WHERE[d.direction] || 'on one side'} ${d.actual == null ? 'could not be measured' : `is ${d.actual} px`}, expected ${d.expected} px (${d.tolerance} px either way is allowed)`).join('; ');
  const size = measuredAt ? ` in a window of ${measuredAt.width} × ${measuredAt.height}` : '';
  const how = settled
    ? `Measured${size}, after the page’s fonts and images had loaded and the page stood still.`
    : `Measured${size} while the page was still changing${waiting ? ` (its ${waiting} had not loaded after ${Math.round(SETTLE_LOAD_MS / 1000)} s)` : ''}, so another run may measure something else.`;
  return `${spaces}. ${how}`;
}

// Same lookup as a click (self-healing over the chain), then the identity check, for each
// end. The measured gaps are the positive distances between the closest edges, mirroring
// SpacingMeasurer and the runner's spacingChecker.
async function spacingCheck(action) {
  const scd = action.visual_check_data;
  const sel1 = spacingSelectors(scd, 1), sel2 = spacingSelectors(scd, 2);
  if (!scd || !sel1.length || !sel2.length) return spacingFailure('Missing spacing check data (element1Selector or element2Selector)');
  const padding = isPaddingCheck(scd);
  const modeOf = padding ? { mode: 'padding' } : {};
  if (padding && !paddingExpectations(scd).length) return spacingFailure('Missing padding check data (expectedPadding names no side)', modeOf);
  const ends = [];
  const locatorLogs = {};
  for (const [n, selectors, recordedText] of [[1, sel1, scd.element1Text], [2, sel2, scd.element2Text]]) {
    const pseudo = Object.fromEntries(selectors.map((sel, i) => [`locator_value_${i + 1}`, sel]));
    let found;
    try { found = await findElement(pseudo, STEP_TIMEOUT_MS); }
    catch (err) { locatorLogs[`element${n}`] = err.locatorLog ?? null; return spacingFailure(`Element ${n} not found: ${selectors[0]}`, { locatorLogs, ...modeOf }); }
    locatorLogs[`element${n}`] = found.locatorLog;
    const text = found.el.innerText ?? found.el.textContent ?? '';
    const mismatch = spacingTextMismatch(recordedText, text);
    if (mismatch) return spacingFailure(`The ${n === 1 ? 'first' : 'second'} part of the spacing check is not what was measured when the check was made: it read “${mismatch.expected}” then and reads “${mismatch.actual}” now`, { locatorLogs, ...modeOf });
    ends.push({ el: found.el, selectorUsed: found.selectorUsed, text: textSample(text) });
  }
  const [e1, e2] = ends;
  const still = await measureWhenStill([e1.el, e2.el]);
  const [r1, r2] = still.rects;
  const measuredAt = window.innerWidth > 0 && window.innerHeight > 0 ? { width: window.innerWidth, height: window.innerHeight } : null;
  const how = { ...(measuredAt ? { measuredAt } : {}), settled: still.settled, ...(still.waiting ? { waiting: still.waiting } : {}) };
  const said = (details) => { const errorMessage = spacingFailureSentence(details, how); return errorMessage ? { errorMessage } : {}; };
  if (padding) {
    const actualPadding = paddingDistances(r1, r2);
    const details = paddingDetails(scd, actualPadding);
    return { passed: details.every(d => d.passed), mode: 'padding', actualH: null, actualV: null, actualPadding, details, matched: { element1: { selectorUsed: e1.selectorUsed, text: e1.text }, element2: { selectorUsed: e2.selectorUsed, text: e2.text } }, locatorLogs, ...how, ...said(details) };
  }
  const hGap1 = r2.left - r1.right, hGap2 = r1.left - r2.right, vGap1 = r2.top - r1.bottom, vGap2 = r1.top - r2.bottom;
  const actualH = hGap1 >= 0 ? Math.round(hGap1 * 10) / 10 : (hGap2 >= 0 ? Math.round(hGap2 * 10) / 10 : null);
  const actualV = vGap1 >= 0 ? Math.round(vGap1 * 10) / 10 : (vGap2 >= 0 ? Math.round(vGap2 * 10) / 10 : null);
  const tolerance = scd.tolerance ?? 4;
  const details = [];
  // No positive gap in a direction (the boxes overlap there) is `null`, and null is never
  // "within tolerance": Math.abs(null - 3) is 3 and used to pass any small expected gap.
  // Same guard as the runner's spacingChecker.
  const diff = (actual, expected) => actual === null ? Infinity : Math.abs(actual - expected);
  if (scd.expectedH != null) details.push({ direction: 'horizontal', expected: scd.expectedH, actual: actualH, tolerance, passed: diff(actualH, scd.expectedH) <= tolerance });
  if (scd.expectedV != null) details.push({ direction: 'vertical', expected: scd.expectedV, actual: actualV, tolerance, passed: diff(actualV, scd.expectedV) <= tolerance });
  const matched = { element1: { selectorUsed: e1.selectorUsed, text: e1.text }, element2: { selectorUsed: e2.selectorUsed, text: e2.text } };
  return { passed: details.length > 0 && details.every(d => d.passed), actualH, actualV, details, matched, locatorLogs, ...how, ...said(details) };
}

// Where on its box a drag took hold (x, y) and, for a drag onto something, where on the target it let
// go (`to`): fractions 0 to 1 (`click_point`, recorder 1.0.30; the runner's dragPointOf). null when the
// step has none: middle to middle, as before.
const isFraction = (n) => typeof n === 'number' && n >= 0 && n <= 1;
export function dragPointOf(p) {
  if (!p || typeof p !== 'object' || !isFraction(p.x) || !isFraction(p.y)) return null;
  const to = p.to && typeof p.to === 'object' && isFraction(p.to.x) && isFraction(p.to.y) ? { x: p.to.x, y: p.to.y } : null;
  return { x: p.x, y: p.y, ...(to ? { to } : {}) };
}
// That spot of an element on the screen, kept a pixel inside its box; its middle when it has no box.
function spotIn(el, point) {
  const r = el.getBoundingClientRect();
  if (!point || !(r.width > 0 && r.height > 0)) return center(el);
  const inBox = (part, size) => Math.min(Math.max(part * size, 1), Math.max(size - 1, 1));
  return { x: r.left + inBox(point.x, r.width), y: r.top + inBox(point.y, r.height) };
}
function dragTo(source, target, point = null) {
  const dt = new DataTransfer();
  const s = spotIn(source, point), t = point?.to ? spotIn(target, point.to) : center(target);
  source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: s.x, clientY: s.y }));
  target.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: t.x, clientY: t.y }));
  target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: t.x, clientY: t.y }));
  target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: t.x, clientY: t.y }));
  source.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: t.x, clientY: t.y }));
}

async function dragOffset(el, deltaX, deltaY, point = null) {
  // The distance was recorded from where the person pressed, so the press is there too.
  const start = spotIn(el, point);
  mouse(el, 'pointerdown', start); mouse(el, 'mousedown', start);
  for (let i = 1; i <= 10; i++) {
    const p = { x: start.x + deltaX * i / 10, y: start.y + deltaY * i / 10 };
    const over = document.elementFromPoint(p.x, p.y) || el;
    mouse(over, 'pointermove', p); mouse(over, 'mousemove', p);
    await sleep(10);
  }
  const end = { x: start.x + deltaX, y: start.y + deltaY };
  const over = document.elementFromPoint(end.x, end.y) || el;
  mouse(over, 'pointerup', end); mouse(over, 'mouseup', end);
}

// "Add step → Scroll" from recorder 1.0.30 writes { direction, amount, by: true }: so many pixels from
// where the page stands (the runner's scrollByOf). Without `by`, as before.
export function scrollByOf(pos) {
  if (!pos || typeof pos !== 'object' || pos.by !== true || (pos.direction !== 'down' && pos.direction !== 'up')) return null;
  const amount = Number(pos.amount);
  if (!Number.isFinite(amount) || amount < 0) return null;
  return pos.direction === 'up' ? -amount : amount;
}

// Files dropped onto the page from the desktop (`dropped: true`, recorder 1.0.30; the runner's dropFiles):
// the element the step names is where they land, whatever it is. The same stand-in files are made as for
// a chosen file and handed over the way a browser hands a drop: dragenter, dragover and drop at its middle,
// every file in the one drop. A file field that the page did not take the drop from gets them after it.
export function droppedOf(value) {
  if (typeof value !== 'string' || !value.includes('"dropped"')) return false;
  try { return (JSON.parse(value) || {}).dropped === true; } catch { return false; }
}
function dropFiles(el, recorded) {
  const made = recorded.map(f => ({ ...fileOf(f), real: hasContent(f) }));
  const transfer = (list) => {
    const dt = new DataTransfer();
    for (const f of list) dt.items.add(new File([Uint8Array.from(atob(f.base64), ch => ch.charCodeAt(0))], f.name, { type: f.mimeType }));
    return dt;
  };
  const dt = transfer(made);
  const at = center(el);
  const hit = typeof el.getRootNode?.().elementFromPoint === 'function' ? el.getRootNode().elementFromPoint(at.x, at.y) : null;
  const on = hit && el.contains(hit) ? hit : el;
  const send = (type) => on.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: at.x, clientY: at.y, dataTransfer: dt }));
  send('dragenter'); send('dragover');
  const taken = !send('drop');
  if (!taken && el.tagName === 'INPUT' && String(el.type).toLowerCase() === 'file' && !el.disabled) {
    el.files = el.multiple ? dt.files : transfer(made.slice(0, 1)).files;
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const files = recorded.map(({ name, type, size }) => ({ name, type, size }));
  if (made.every(f => f.real)) return { visualComparison: { kind: 'upload', placeholder: false, dropped: true, files, warnings: [] } };
  const warning = placeholderWarning(recorded.filter(f => !hasContent(f)));
  return { warned: true, warning, visualComparison: { kind: 'upload', placeholder: true, dropped: true, files, warnings: [warning] } };
}
const said = (sel) => (sel.length > 120 ? `${sel.slice(0, 119)}…` : sel);
// Is anything of `el` left to scan with these parts out? Something it shows itself (text of its own,
// or being a thing with nothing in it: an image, a field, an empty box), a shadow tree, or something
// left further in. What a page never shows (scripts, styles) is not counted, and neither are the
// recorder's own parts. The runner asks the same in the page (replayable runner
// assertHandlers.js SCAN_LEAVING_OUT): "body *" and "body > *" once passed a scan of nothing.
const UNSHOWN = /^(?:SCRIPT|STYLE|NOSCRIPT|TEMPLATE|LINK|META|BASE|TITLE|HEAD)$/i;
const OWN_PARTS = EXTENSION_EXCLUDE.map(part => part[0]).join(', ');
function leftToScan(el, parts) {
  if (parts.some(sel => el.matches(sel))) return false;
  if (el.shadowRoot) return true;
  let inside = 0;
  for (const n of el.childNodes) {
    if (n.nodeType === 3 && n.nodeValue.trim()) return true;
    if (n.nodeType === 1 && !UNSHOWN.test(n.tagName) && !n.matches(OWN_PARTS)) { inside++; if (leftToScan(n, parts)) return true; }
  }
  return inside === 0;
}

// Steps the browser-agent records that need capabilities this extension does not have are
// reported "not checked" (status skipped), never passed and never as a generic failure.
function notChecked(actionType, reason, note) {
  return { ok: true, skipped: true, selectorUsed: null, note: `Not checked: ${note}`, visualComparison: { notChecked: { reason, actionType, where: 'browser' } } };
}
function parseAgentSpec(action, type) {
  try { return JSON.parse(action.value || '{}') || {}; }
  catch { throw new Error(`The settings of this step cannot be read (its value is not valid JSON): ${String(action.value).slice(0, 80)}`); }
}
// Same messages as the runner's agentHandlers.assertStorage.
// "List or table…" (`assert-list`), the runner's assertList with the same rules
// (listCheck.js): the container is found like any element, its items are read, and the
// rules are judged over all of them; without pages the list is read again until every rule
// holds or the check's time runs out.
//
// With "also the next pages" the button for more is pressed while it is there and can be
// pressed. A page that draws the next items in place is simply read again. A page that
// LOADS the next items takes this script with it: what was read so far is noted in
// storage under the step's token just before the press, the runner sends the step again
// to the new page (a list check is safe to repeat), and it goes on from the note. Without
// that, a check sent again would start from the second page and could pass on a list
// whose first page it never saw.
async function listProgress(ctx) {
  if (!ctx || ctx.stepToken == null) return null;
  try { const s = (await chrome.storage.local.get(LIST_PROGRESS_KEY))?.[LIST_PROGRESS_KEY]; return s && s.token === ctx.stepToken ? s : null; } catch { return null; }
}
async function noteListProgress(ctx, progress) {
  if (!ctx || ctx.stepToken == null) return;
  try { await chrome.storage.local.set({ [LIST_PROGRESS_KEY]: { token: ctx.stepToken, ...progress } }); } catch { /* the step then starts over if the page loads anew */ }
}
async function forgetListProgress() { try { await chrome.storage.local.remove(LIST_PROGRESS_KEY); } catch { /* nothing kept */ } }
const canPress = (el) => !(el.disabled === true || el.getAttribute('aria-disabled') === 'true' || el.classList.contains('disabled') || (el.closest && !!el.closest('[aria-disabled="true"], .disabled')));

// One of several values a step names, each with its own selectors (the runner's actionAt).
const actionAt = (action, locators) => { const a = { ...action }; for (let i = 1; i <= 7; i++) a[`locator_value_${i}`] = (locators || [])[i - 1] || null; return a; };

// A list check whose values were clicked one by one (the runner's assertEachValue).
async function eachValueCheck(action, spec) {
  const found = spec.each.map(() => null);
  let selectorUsed = null, locatorLog = null, pass = 0;
  const readAll = async () => {
    const items = [];
    let missing = null;
    for (let i = 0; i < spec.each.length; i++) {
      const v = spec.each[i];
      let text = '';
      try {
        if (!found[i] || !found[i].el.isConnected) {
          found[i] = await findElement(actionAt(action, v.locators), pass === 0 ? ASSERT_TIMEOUT_MS : 1500, { state: 'attached' });
          if (selectorUsed == null) { selectorUsed = found[i].selectorUsed; locatorLog = found[i].locatorLog; }
        }
        const got = rememberFrom({ from: v.from }, readElementFacts(found[i].el, {}));
        if (got.ok) text = got.value; else missing = missing || `${eachLabel(spec, i)} could not be read: ${got.reason}`;
      } catch (err) {
        missing = missing || `${eachLabel(spec, i)} was not found on the page`;
        found[i] = null;
      }
      items.push({ text, where: [] });
    }
    pass++;
    return { items, missing };
  };
  const timeoutMs = Number.isFinite(Number(spec.timeoutMs)) ? Number(spec.timeoutMs) : LIST_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  let read, results = [];
  for (;;) {
    read = await readAll();
    results = read.missing ? [] : evaluateListRules(spec, read.items);
    if (!read.missing && results.every(r => r.passed)) return { ok: true, selectorUsed, locatorLog, visualComparison: { kind: 'list', target: spec.target || null, results, each: true, ...listSummary(read.items, 1) } };
    if (Date.now() >= deadline) break;
    await sleep(200);
  }
  const message = read.missing ? `${sentenceStart(spec.target || 'The values')}: ${read.missing}` : listFailureMessage(spec.target, results, spec);
  throw Object.assign(new Error(message), { locatorLog, details: { kind: 'list', target: spec.target || null, results, each: true, ...listSummary(read.items, 1) } });
}

// "Compare values…" (compareCheck.js, the runner's assertCompare): every value read where
// it is, the relation judged, read again until it holds or the time is up.
async function compareValuesCheck(action) {
  const spec = parseCompareSpec(action.value);
  const values = valuesOf(spec);
  const found = values.map(() => null);
  let selectorUsed = null, locatorLog = null, pass = 0;
  const readOne = async (v, i) => {
    if (v.kind === 'value') return {};
    try {
      if (!found[i] || !found[i].el.isConnected) {
        found[i] = await findElement(actionAt(action, v.locators), pass === 0 ? ASSERT_TIMEOUT_MS : 1500, { state: 'attached' });
        if (selectorUsed == null) { selectorUsed = found[i].selectorUsed; locatorLog = found[i].locatorLog; }
      }
      if (v.kind === 'list') {
        const read = readListItems(found[i].el, { items: v.items, part: v.part, wheres: [] });
        return read.invalid ? { missing: `the items could not be looked for (${v.items.selector} cannot be read)` } : { texts: read.items.map(item => item.text) };
      }
      const got = rememberFrom({ from: v.from }, readElementFacts(found[i].el, {}));
      return got.ok ? { text: got.value } : { missing: got.reason };
    } catch (err) {
      found[i] = null;
      return { missing: 'it was not found on the page' };
    }
  };
  const deadline = Date.now() + spec.timeoutMs;
  let judged;
  for (;;) {
    const reads = [];
    for (let i = 0; i < values.length; i++) reads.push(await readOne(values[i], i));
    pass++;
    judged = judgeCompare(spec, reads);
    if (judged.passed) return { ok: true, selectorUsed, locatorLog, visualComparison: compareDetails(spec, judged) };
    if (Date.now() >= deadline) break;
    await sleep(200);
  }
  throw Object.assign(new Error(compareFailureMessage(spec, judged)), { locatorLog, details: compareDetails(spec, judged) });
}

// Requests this page made at `since` that nothing answered yet, as the extension's background sees
// them; NaN when it does not say.
async function requestsOpen(since) {
  try { return Number((await chrome.runtime.sendMessage({ type: 'OPEN_REQUESTS', since }))?.open ?? NaN); } catch { return NaN; }
}
async function listCheck(action, ctx) {
  const spec = parseListSpec(action.value);
  if (listIsEach(spec)) return eachValueCheck(action, spec);
  const options = listReadOptions(spec);
  const timeoutMs = Number.isFinite(Number(spec.timeoutMs)) ? Number(spec.timeoutMs) : LIST_TIMEOUT_MS;
  const maxPages = listPageLimit(spec);
  const details = (results, items, pages) => ({ kind: 'list', target: spec.target || null, results, ...listSummary(items, pages) });
  // No new items after the button for more: the end of the list, or a page that did not load
  // (listCheck.js judgePageTurn, the runner's rule). `why` null: the end.
  const turned = (all, pages, why, { selectorUsed, locatorLog }) => {
    const items = all.slice(0, LIST_MAX_ITEMS), results = evaluateListRules(spec, items);
    if (why?.failed) throw Object.assign(new Error(pageFailure(spec.target, pages + 1, why.failed)), { locatorLog, details: details(results, items, pages) });
    const warning = why ? pagesWarning(pages, why.unsure) : null;
    if (results.every(r => r.passed)) return { ok: true, selectorUsed, locatorLog, ...(warning ? { warned: true, warning } : {}), visualComparison: details(results, items, pages) };
    throw Object.assign(new Error(`${listFailureMessage(spec.target, results, spec)}${onlyItsPlace(locatorLog, items.length)}${warning ? `. ${warning}` : ''}`), { locatorLog, details: details(results, items, pages) });
  };
  // Going on after a page load: what the pages before this one held.
  const kept = maxPages > 1 ? await listProgress(ctx) : null;
  let found;
  try { found = await findElement(action, ASSERT_TIMEOUT_MS, { state: 'attached' }); }
  catch (err) {
    // The page the button for more led to, without the list on it: it did not load, or the list ended there.
    if (!kept) throw err;
    await forgetListProgress();
    return turned(kept.items, kept.pages, judgePageTurn({ turn: readPageTurn(kept.pressedAt), waiting: false, items: 0 }), { selectorUsed: null, locatorLog: err.locatorLog || null });
  }
  const { selectorUsed, locatorLog } = found;
  const read = async () => {
    if (!found.el.isConnected) found = await findElement(action, 3000, { state: 'attached' });   // the list was drawn again
    return readListItems(found.el, options);
  };
  const fail = (results, items, pages) => Object.assign(new Error(listFailureMessage(spec.target, results, spec) + onlyItsPlace(locatorLog, items.length)), { locatorLog, details: details(results, items, pages) });
  const all = kept ? [...kept.items] : [];
  let pages = kept ? kept.pages : 0;
  let last = kept ? kept.last : null;

  const deadline = Date.now() + (kept ? LIST_PAGE_WAIT_MS : timeoutMs);
  let now = { items: [], total: 0 };
  let results = [];
  for (;;) {
    now = await read().catch(() => ({ items: [], total: 0 }));
    if (now.invalid) { await forgetListProgress(); throw Object.assign(new Error(`${sentenceStart(spec.target || 'The list')}: the items could not be looked for (${spec.items.selector} cannot be read)`), { locatorLog }); }
    results = evaluateListRules(spec, now.items);
    if (maxPages === 1 ? results.every(r => r.passed) : now.items.length > 0 && !(last && sameItems(now.items, last))) break;
    if (Date.now() >= deadline) break;
    await sleep(200);
  }
  if (maxPages === 1) {
    if (results.every(r => r.passed)) return { ok: true, selectorUsed, locatorLog, visualComparison: details(results, now.items, 1) };
    throw fail(results, now.items, 1);
  }
  // The page this script woke up on after a press: new items are a page more; the same
  // ones again (or none) mean the press led nowhere, and the pages before were the list.
  if (now.items.length > 0 && !(last && sameItems(now.items, last))) { all.push(...now.items); last = now.items; pages++; }
  else if (kept) {
    await forgetListProgress();
    return turned(all, pages, judgePageTurn({ turn: readPageTurn(kept.pressedAt), waiting: false, items: now.items.length }), { selectorUsed, locatorLog });
  }

  const next = { ...action };
  for (let i = 1; i <= 7; i++) next[`locator_value_${i}`] = null;
  spec.pages.next.filter(Boolean).slice(0, 7).forEach((sel, i) => { next[`locator_value_${i + 1}`] = sel; });
  let why = null;   // the list was not seen to its end
  while (pages >= 1 && pages < maxPages && all.length < LIST_MAX_ITEMS) {
    let button;
    try { button = await findElement(next, 1500); } catch { break; }
    if (!canPress(button.el)) break;
    const pressedAt = Date.now(), busyBefore = readPageTurn(pressedAt).busy;
    await noteListProgress(ctx, { items: all, pages, last, pressedAt });
    // The page is being left: the next one is on its way, however long it takes to answer.
    let leaving = false;
    const onLeave = () => { leaving = true; };
    window.addEventListener('beforeunload', onLeave);
    realClick(button.el);
    // The next page drawn in place: other items than the ones just read. (When the page
    // loads anew instead, this script ends here and the step is sent again.)
    const until = Date.now() + LIST_PAGE_WAIT_MS;
    let more = null, shown = 0, turn = null, waiting = false;
    for (;;) {
      await sleep(200);
      more = await read().catch(() => null);
      if (more && more.items.length > 0 && !sameItems(more.items, last)) break;
      shown = more ? more.items.length : 0;
      more = null;
      if (Date.now() < until) continue;
      turn = readPageTurn(pressedAt);
      const open = await requestsOpen(pressedAt);
      waiting = leaving || turn.busy > busyBefore
        || open > 0;
      // Not known: with none answered yet, a button that can still be pressed gets the longer wait too.
      const maybe = Number.isNaN(open) && turn.done === 0 && button.el.isConnected && canPress(button.el);
      if (!(waiting || maybe) || Date.now() >= pressedAt + (ctx?.listSlowMs ?? LIST_SLOW_PAGE_MS) || judgePageTurn({ turn, waiting, items: shown })?.failed) break;
    }
    window.removeEventListener('beforeunload', onLeave);
    if (!more) { why = judgePageTurn({ turn, waiting, items: shown }); break; }
    all.push(...more.items);
    last = more.items;
    pages++;
  }
  await forgetListProgress();
  return turned(all, Math.max(1, pages), why, { selectorUsed, locatorLog });
}

function assertStorage(action) {
  const spec = parseAgentSpec(action, 'assert-storage');
  if (!spec.key) throw new Error('This check does not say which stored value to look at');
  const scope = spec.scope === 'sessionStorage' ? 'sessionStorage' : 'localStorage';
  const value = window[scope].getItem(spec.key);
  if (spec.exists === false) {
    if (value !== null) throw new Error(`The stored value “${spec.key}” (${scope}) is set, but it should not be`);
    return { ok: true, selectorUsed: null };
  }
  if (value === null) throw new Error(`The stored value “${spec.key}” (${scope}) is not set`);
  if (spec.expectedValue != null && value !== spec.expectedValue) throw new Error(`The stored value “${spec.key}” (${scope}) is “${value}”, but it should be “${spec.expectedValue}”`);
  return { ok: true, selectorUsed: null };
}
// The manifest has no `cookies` permission, so only what document.cookie shows can be
// judged: a cookie that is there can be confirmed (or contradict "absent"); one that is
// not there may simply be HttpOnly, which a page cannot see, so that is "not checked".
function assertCookie(action) {
  const spec = parseAgentSpec(action, 'assert-cookie');
  if (!spec.name) throw new Error('This check does not say which cookie to look at');
  const jar = new Map(String(document.cookie || '').split(';').map(p => p.trim()).filter(Boolean).map(p => { const i = p.indexOf('='); return i < 0 ? [p, ''] : [p.slice(0, i), p.slice(i + 1)]; }));
  const unreadable = () => notChecked('assert-cookie', 'cookie-not-readable', `cookie "${spec.name}" cannot be read from the page (it may be HttpOnly or belong to another domain); cookie checks like this are not supported when running in this browser`);
  const domain = String(spec.domain || '').replace(/^\./, '').toLowerCase();
  const host = String(window.location.hostname || '').toLowerCase();
  if (domain && !(host === domain || host.endsWith(`.${domain}`))) return unreadable();
  if (!jar.has(spec.name)) return unreadable();
  if (spec.exists === false) throw new Error(`The cookie “${spec.name}” is set, but it should not be`);
  const value = jar.get(spec.name);
  if (spec.expectedValue != null && value !== spec.expectedValue) throw new Error(`The cookie “${spec.name}” is “${value}”, but it should be “${spec.expectedValue}”`);
  return { ok: true, selectorUsed: null };
}

// Returns { ok: true, selectorUsed, locatorLog?, visualComparison?, noop?, warned?, warning?, skipped?, note? }
// or { ok: false, error, details?, locatorLog?, visualComparison? }.
export async function executeStep(action, ctx = {}) {
  // "Only if shown" (replay/onlyIfShown.js): not there within 3 s → skipped, the run goes on.
  if (onlyIfShown(action)) {
    try { await findElement(action, ctx?.onlyIfShownMs ?? ONLY_IF_SHOWN_MS, { state: action.action_type === 'upload' ? 'attached' : undefined, ...(action.action_type === 'assert-element-visible' ? { words: wordsOf(action, locatorsOf(action)) } : {}) }); }
    catch (err) { return notShownResult(err.locatorLog ?? null); }
  }
  try {
    switch (action.action_type) {
      case 'click':
        return await actOn(action, ctx, 'click', { hit: true }, (el) => {
          const tag = el.tagName.toLowerCase();
          if (tag === 'form') { submitForm(el); return; }
          realClick(el, action.click_point || null);
          if (NON_INTERACTIVE_TAGS.has(tag) && action.input_type === 'button') submitForm(el);
          // A box nobody can type in (a date box that opens a calendar) was only clicked.
          if (action.value && FILLABLE_INPUT_TYPES.has(action.input_type) && !el.readOnly) {
            fillElement(el, action.value);
            if (action.input_type === 'password') submitForm(el);
          }
        });
      case 'fill':
        // Like Playwright's fill: visible, enabled and editable; it does not need to be
        // the top element at its centre.
        return await actOn(action, ctx, 'fill', { hit: action.code?.uncovered === true, editable: true }, (el) => { assertFillable(el); if (action.typed) typeElement(el, action.value || '', { over: action.typed_over === true }); else fillElement(el, action.value || ''); const refused = dateFieldProblem(el, action.value); if (refused) throw new Error(refused); });
      case 'select':
        return await actOn(action, ctx, 'select an option of', { hit: false }, (el) => { selectOption(el, action.value || ''); });
      case 'hover':
        return await actOn(action, ctx, 'hover', { hit: true }, (el) => { hoverElement(el); });
      case 'dblclick':
        return await actOn(action, ctx, 'double-click', { hit: true }, (el) => { doubleClick(el); });
      case 'rightclick':
        return await actOn(action, ctx, 'right-click', { hit: true }, (el) => { rightClick(el); });
      case 'check': {
        const want = String(action.value ?? 'true').trim().toLowerCase() !== 'false';
        return await actOn(action, ctx, 'check', { hit: true }, (el) => setChecked(el, want));
      }
      case 'press': {
        if (!String(action.value || '').trim()) throw new Error('This step does not say which key to press');
        if (!action.locator_value_1) {
          await markActing(ctx, {});
          pressKey(null, action.value);
          return { ok: true, selectorUsed: null };
        }
        return await actOn(action, ctx, 'press a key on', { hit: false }, (el) => {
          if (typeof el.focus === 'function') el.focus({ preventScroll: true });
          pressKey(el, action.value);
        });
      }
      case 'upload': {
        const recorded = parseUploadSpec(action.value);
        if (droppedOf(action.value)) return await actOn(action, ctx, 'drop files onto', { hit: false }, (el) => dropFiles(el, recorded));
        return await actOn(action, ctx, 'upload to', { visible: false, hit: false }, (el) => {
          const used = setPlaceholderFiles(el, recorded);
          if (used.every(hasContent)) return { visualComparison: { kind: 'upload', placeholder: false, files: used.map(({ name, type, size }) => ({ name, type, size })), warnings: [] } };
          const warning = placeholderWarning(used.filter(f => !hasContent(f)));
          return { warned: true, warning, visualComparison: { kind: 'upload', placeholder: true, files: used, warnings: [warning] } };
        }, { state: 'attached' });
      }
      case 'drag':
        return await actOn(action, ctx, 'drag', { hit: false }, (el) => {
          if (!action.value) throw new Error('This drag does not say where to drop');
          const target = queryAll(action.value).find(isVisible);
          if (!target) throw new Error(`Drag target not found: ${action.value}`);
          dragTo(el, target, dragPointOf(action.click_point));
        });
      case 'drag-offset': {
        const { deltaX, deltaY } = JSON.parse(action.value || '{}');
        if (typeof deltaX !== 'number' || typeof deltaY !== 'number') throw new Error('This drag does not say how far to move');
        return await actOn(action, ctx, 'drag', { hit: false }, async (el) => { await dragOffset(el, deltaX, deltaY, dragPointOf(action.click_point)); });
      }
      // Ways of acting of their own (the runner's browserSteps.js handleElement).
      case 'element': {
        let spec = {};
        try { spec = JSON.parse(action.value || '{}') || {}; } catch { spec = {}; }
        if (!['click', 'focus', 'blur', 'submit', 'scrollTo', 'setValue'].includes(spec.do)) throw new Error(`This version does not know how to “${String(spec.do).slice(0, 40)}” a part of the page`);
        return await actOn(action, ctx, spec.do === 'click' ? 'click' : 'act on', { hit: spec.do === 'click' }, (el) => {
          if (spec.do === 'click') return clickHolding(el, spec.keys);
          if (spec.do === 'focus') { el.focus(); return undefined; }
          if (spec.do === 'blur') { el.blur?.(); return undefined; }
          if (spec.do === 'scrollTo') { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); return undefined; }
          if (spec.do === 'submit') { const form = el.tagName === 'FORM' ? el : el.form || el.closest('form'); if (!form) throw new Error('There is no form here to send'); form.requestSubmit(); return undefined; }
          if (!/^(input|textarea|select)$/i.test(el.tagName)) throw new Error('This is no field whose value can be set');
          const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement : el.tagName === 'SELECT' ? HTMLSelectElement : HTMLInputElement;
          Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, String(spec.value ?? ''));
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return undefined;
        });
      }
      case 'scroll': {
        let pos = {};
        try { pos = JSON.parse(action.value || '{}'); } catch { /* defaults */ }
        // "Scroll the page down 300 px" (`by`, recorder 1.0.30): from where the page, or the element named, stands.
        const by = scrollByOf(pos);
        if (by != null) {
          if (action.locator_value_1) {
            const { el, selectorUsed, locatorLog } = await findElement(action);
            el.scrollBy({ top: by, left: 0, behavior: 'instant' });
            await sleep(150);
            return { ok: true, selectorUsed, locatorLog };
          }
          window.scrollBy({ top: by, left: 0, behavior: 'instant' });
          await sleep(150);
          return { ok: true, selectorUsed: null };
        }
        if (action.locator_value_1) {
          const { el, selectorUsed, locatorLog } = await findElement(action);
          el.scrollTop = pos.top ?? pos.y ?? 0; el.scrollLeft = pos.left ?? pos.x ?? 0;
          await sleep(150);
          return { ok: true, selectorUsed, locatorLog };
        }
        window.scrollTo({ left: pos.x ?? 0, top: pos.y ?? 0, behavior: 'instant' });
        await sleep(150);
        return { ok: true, selectorUsed: null };
      }
      case 'assert-element-visible': {
        const { el, selectorUsed, locatorLog } = await findElement(action, ASSERT_TIMEOUT_MS, { words: wordsOf(action, locatorsOf(action)) });
        if (action.input_type === 'validate' && emptiedBy(action)) throw Object.assign(new Error(`It is shown, but its text could not be checked: ${emptiedNote(emptiedBy(action))}`), { locatorLog });
        if (action.input_type === 'validate' && action.value) {
          const actualText = (el.textContent ?? '').trim();
          if (!normalize(actualText).includes(normalize(action.value))) throw new Error(`It is shown, but it reads “${actualText}”, which does not contain “${action.value}”`);
          return { ok: true, selectorUsed, locatorLog, visualComparison: { actualText } };
        }
        return { ok: true, selectorUsed, locatorLog };
      }
      // "Element has…": the runner's assertElementHas, with the same rules (elementFacts.js):
      // the element may be hidden, its facts are read again until every rule holds or the
      // check's time runs out.
      case 'assert-element-has': {
        const spec = parseElementSpec(action.value);
        // "Is not on the page at all": the runner's assertAbsent. No way of finding it finds anything,
        // shown or hidden.
        if (absentCheck(spec.rules)) {
          const locators = locatorsOf(action);
          if (!locators.length) throw new Error('This step does not say what to look for on the page. Record the step again.');
          const startedAt = Date.now();
          let outcomes = [], shown = false;
          const probe = () => {
            const found = locators.map(selector => { try { return queryAllStrict(selector).filter(el => !el.closest || !el.closest(EXTENSION_UI)); } catch { return null; } });
            outcomes = found.map(all => (!all ? { outcome: 'invalid' } : { outcome: !all.length ? 'not-found' : all.some(isVisible) ? 'mismatch' : 'hidden', matches: all.length }));
            if (!found.some(Boolean)) throw Object.assign(new Error(`The test's ways to find this cannot be read, so it could not be checked that it is not there. Record the step again.`), { locatorLog: buildLocatorLog(locators, -1, outcomes, startedAt) });
            shown = outcomes.some(o => o.outcome === 'mismatch');
            return found.some(all => all && all.length > 0);
          };
          const gone = await waitStableAbsence(probe, { timeoutMs: Math.max(2 * ABSENCE_STABLE_MS, Number.isFinite(Number(spec.timeoutMs)) ? Number(spec.timeoutMs) : NEG_ASSERT_TIMEOUT_MS) });
          const results = [absentResult(spec.rules[0], { there: !gone, shown })];
          const locatorLog = buildLocatorLog(locators, -1, outcomes, startedAt), visualComparison = { kind: 'element', target: spec.target || null, results };
          if (!gone) throw Object.assign(new Error(elementFailureMessage(spec.target, results)), { locatorLog, details: visualComparison });
          return { ok: true, selectorUsed: null, locatorLog, visualComparison };
        }
        const words = wordsOf(action, locatorsOf(action));
        let found = await findElement(action, ASSERT_TIMEOUT_MS, { state: 'attached', words });
        const factOptions = factOptionsOf(spec.rules);
        if (action.code && typeof action.code === 'object') delete factOptions.shownText;   // code reads hidden text
        const timeoutMs = Number.isFinite(Number(spec.timeoutMs)) ? Number(spec.timeoutMs) : ELEMENT_HAS_TIMEOUT_MS;
        const deadline = Date.now() + timeoutMs;
        let results = [], copied = false;
        for (;;) {
          const { el, selectorUsed, locatorLog } = found;
          results = el.isConnected
            ? evaluateElementRules(spec.rules, readElementFacts(el, factOptions))
            : spec.rules.map(rule => ({ rule, words: '', passed: false, actual: 'it was no longer on the page' }));
          if (results.every(r => r.passed)) return { ok: true, selectorUsed, locatorLog, visualComparison: { kind: 'element', target: spec.target || null, results } };
          // Its text is hidden: when the page shows a copy of it, that one is meant. Judged at once the first time.
          const copy = missedAsHidden(results) ? shownCopy(action, found, words) : null;
          if (copy) { found = copy; if (!copied) { copied = true; continue; } }
          if (Date.now() >= deadline) break;
          await sleep(200);
        }
        throw Object.assign(new Error(elementFailureMessage(spec.target, results)), { locatorLog: found.locatorLog, details: { kind: 'element', target: spec.target || null, results } });
      }
      // "Remember a value": the runner's handleRemember (elementFacts.js rememberFrom). The
      // value goes back to BrowserRunner, which puts it into the steps that follow.
      case 'remember': {
        const spec = parseRememberSpec(action.value);
        const { el, selectorUsed, locatorLog } = await findElement(action, ASSERT_TIMEOUT_MS, { state: 'attached' });
        const timeoutMs = Number.isFinite(Number(spec.timeoutMs)) ? Number(spec.timeoutMs) : ELEMENT_HAS_TIMEOUT_MS;
        const deadline = Date.now() + timeoutMs;
        let got;
        for (;;) {
          got = el.isConnected ? rememberFrom(spec, readElementFacts(el, {})) : { ok: false, reason: 'it was no longer on the page' };
          if (got.ok) return { ok: true, selectorUsed, locatorLog, remembered: { [spec.name]: got.value }, visualComparison: { kind: 'remember', name: spec.name, value: got.value, target: spec.target || null } };
          if (Date.now() >= deadline) break;
          await sleep(200);
        }
        throw Object.assign(new Error(rememberFailureMessage(spec, got.reason)), { locatorLog, details: { kind: 'remember', name: spec.name, target: spec.target || null, reason: got.reason } });
      }
      case 'assert-list':
        return await listCheck(action, ctx);
      case 'assert-compare':
        return await compareValuesCheck(action);
      // A `condition` step (conditions.js, the runner's handleCondition): looks at the
      // page and says whether the steps of its block run this time. Both answers are answers.
      case 'condition': {
        const spec = parseConditionSpec(action.value);
        const wait = ctx?.conditionWaitMs ?? CONDITION_WAIT_MS;
        let found = false;
        // A remembered value (recorder 1.0.30): compared once, no look at the page and no wait. A value that
        // cannot be compared the way it is asked fails the step (thrown), and its block is not run.
        if (spec.when === 'value') found = judgeValueCondition(spec, { compareValue, parseNumber, evalNumberExpression });
        else if (spec.when === 'shown' || spec.when === 'notShown') { try { await findElement(action, wait); found = true; } catch { found = false; } }
        else found = !!(await pollUntil(() => findVisibleText(spec.text), wait));
        const holds = conditionHolds(spec, found);
        const warning = lastRoundWarning(spec, holds);
        return { ok: true, holds, selectorUsed: null, visualComparison: { kind: 'condition', holds, when: spec.when, block: spec.kind, ...(spec.round ? { round: spec.round, of: spec.of } : {}), words: conditionWords(spec, holds) }, ...(warning ? { warned: true, warning } : {}) };
      }
      // "Page is healthy…", the runner's assertPageHealth with the same judging
      // (pageHealth.js). The errors are the ones this page's scripts logged since it
      // loaded: the content script hears them from the page (recorder/pageErrorCapture.js)
      // and hands them in as ctx.pageErrors.
      case 'assert-page-health': {
        const spec = parseHealthSpec(action.value);
        const options = healthReadOptions(spec);
        if (needsLoad(spec)) await pollUntil(() => { try { const nav = performance.getEntriesByType('navigation')[0]; return document.readyState === 'complete' && (!nav || nav.loadEventEnd > 0); } catch { return document.readyState === 'complete'; } }, ctx?.healthLoadWaitMs ?? HEALTH_LOAD_WAIT_MS);
        if (needsErrors(spec)) await sleep(ctx?.healthGraceMs ?? 500);
        const read = options.images || options.links || options.times ? await readPageHealth(options) : {};
        const errors = needsErrors(spec) ? (typeof ctx?.pageErrors === 'function' ? ctx.pageErrors() : null) : [];
        if (errors === null) throw new Error('This page\'s errors were not being listened to, so the check could not be made');
        const results = evaluateHealthRules(spec, { ...read, errors });
        const details = { kind: 'pageHealth', results, linksChecked: read.linksChecked ?? null, linksLeftOut: read.linksLeftOut ?? null, times: read.times ?? null };
        if (!results.every(r => r.passed)) throw Object.assign(new Error(healthFailureMessage(results)), { details });
        const warning = healthWarningMessage(results);
        return { ok: true, selectorUsed: null, visualComparison: details, ...(warning ? { warned: true, warning } : {}) };
      }
      // "Page address or title": BrowserRunner answers those from the tab (it survives
      // navigations). A pattern for the page's TEXT is answered here, where the text is.
      case 'assert-page': {
        const spec = parsePageSpec(action.value);
        // A tag in the page's code (the runner's assertPage).
        if (aboutTag(spec)) {
          let judged = null;
          const clock = tagClock();
          const look = () => { if (!judged?.over) judged = judgePage(spec, { tags: tagsInPage(askTags(spec, { skip: EXTENSION_UI })), clock }); return judged.passed; };
          const ok = tagNever(spec) ? await waitStableAbsence(() => !look()) : !!await pollUntil(look, ctx?.assertTimeoutMs ?? ASSERT_TIMEOUT_MS);
          const details = { kind: 'page', what: spec.what, op: spec.op, expected: spec.value ?? null, actual: judged.actual };
          if (!ok) throw Object.assign(new Error(pageFailureMessage(spec, judged.passed ? { note: 'the page kept changing' } : judged)), { details });
          return { ok: true, selectorUsed: null, visualComparison: details };
        }
        // A text that is on the page, or not at all, hidden parts included (the runner's assertPage).
        if (textThere(spec)) {
          const look = () => textInPage({ text: spec.value, skip: EXTENSION_UI });
          const there = spec.op === 'absent' ? !await waitStableAbsence(look) : !!await pollUntil(look, ctx?.assertTimeoutMs ?? ASSERT_TIMEOUT_MS);
          const judged = judgePage(spec, { there, shown: there && findVisibleText(spec.value) !== null });
          const details = { kind: 'page', what: spec.what, op: spec.op, expected: spec.value, actual: judged.actual };
          if (!judged.passed) throw Object.assign(new Error(pageFailureMessage(spec, judged)), { details });
          return { ok: true, selectorUsed: null, visualComparison: details };
        }
        const deadline = Date.now() + (ctx?.assertTimeoutMs ?? ASSERT_TIMEOUT_MS);
        for (;;) {
          const judged = judgePage(spec, { url: window.location.href, title: document.title, ...(spec.what === 'text' ? { text: document.body ? (document.body.innerText ?? document.body.textContent ?? '') : '' } : {}) });
          const details = { kind: 'page', what: spec.what, op: spec.op, expected: spec.value, actual: judged.actual };
          if (judged.passed) return { ok: true, selectorUsed: null, visualComparison: details };
          if (Date.now() >= deadline) throw Object.assign(new Error(pageFailureMessage(spec, judged)), { details });
          await sleep(200);
        }
      }
      // "Page is accessible": the runner's assertAccessible with the same judging (a11yCheck.js).
      case 'assert-accessible': {
        const spec = parseA11ySpec(action.value);
        // Inside the frames too where the step says so (`frames`, recorder 1.0.30): axe is put into each.
        const axe = await ensureAxe(4000, { frames: spec.frames === true });
        let el = null, selectorUsed = null, locatorLog = null;
        if (locatorsOf(action).length) ({ el, selectorUsed, locatorLog } = await findElement(action, ASSERT_TIMEOUT_MS));
        // Parts left out of the scan (`ignore`, recorder 1.0.30), as the runner leaves them out (assertHandlers.js).
        const ignore = spec.ignore || [];
        for (const sel of ignore) { try { document.querySelectorAll(sel); } catch { throw Object.assign(new Error(`“${said(sel)}” in the parts left out of the scan cannot be read by the browser (it has to be a CSS selector)`), { locatorLog }); } }
        const covers = ignore.find(sel => (el ? [el] : [document.documentElement, document.body].filter(Boolean)).some(x => x.closest(sel)));
        if (covers != null) throw Object.assign(new Error(`Nothing is left to scan: “${said(covers)}” leaves out ${el ? 'the part it scans' : 'the whole page'}`), { locatorLog });
        // The same when the parts take everything in it from the inside, alone or between them.
        const top = el || document.body;
        if (ignore.length && top && !leftToScan(top, ignore)) {
          const one = ignore.find(sel => !leftToScan(top, [sel]));
          throw Object.assign(new Error(one != null
            ? `Nothing is left to scan: “${said(one)}” leaves out ${el ? 'the part it scans' : 'the whole page'}`
            : `Nothing is left to scan: between them, the parts left out take all of ${el ? 'the part it scans' : 'the page'}`), { locatorLog });
        }
        const judged = judgeA11y(summarizeAxe(await axe.run(axeContext(el, ignore), axeOptions(spec))), spec);
        // A scan of the top page says how many frames it passed by, as the runner says it.
        let framesNotScanned = 0;
        if (!spec.frames) { try { framesNotScanned = framesPassedBy(el, [...ignore, ...EXTENSION_PARTS]); } catch { framesNotScanned = 0; } }
        const details = { kind: 'accessibility', ...judged, ...(framesNotScanned > 0 ? { framesNotScanned } : {}) };
        if (!judged.passed) throw Object.assign(new Error(a11yFailureMessage(judged)), { locatorLog, details });
        const warning = a11yWarningMessage(judged);
        return { ok: true, selectorUsed, locatorLog, visualComparison: details, ...(warning ? { warned: true, warning } : {}) };
      }
      case 'assert-element-not-visible': {
        const locators = locatorsOf(action);
        if (locators.length === 0) throw new Error('This step does not say what to look for on the page. Record the step again.');
        const startedAt = Date.now();
        let outcomes = [];
        // Visible through ANY selector of the chain counts. A chain in which no selector
        // can be evaluated proves nothing and must not read as "absent".
        const probe = () => {
          let valid = 0, visible = false;
          outcomes = locators.map(selector => {
            let all;
            try { all = queryAllStrict(selector); } catch { return { outcome: 'invalid' }; }
            valid++;
            if (all.length === 0) return { outcome: 'not-found', matches: 0 };
            if (!all.some(isVisible)) return { outcome: 'hidden', matches: all.length };
            visible = true;
            return { outcome: 'mismatch', matches: all.length };
          });
          if (valid === 0) throw Object.assign(new Error(`The test's ways to find this cannot be read, so it could not be checked that it is gone. Record the step again.`), { locatorLog: buildLocatorLog(locators, -1, outcomes, startedAt) });
          return visible;
        };
        const gone = await waitStableAbsence(probe);
        const locatorLog = buildLocatorLog(locators, -1, outcomes, startedAt);
        if (!gone) throw Object.assign(new Error('It is shown on the page, but it should not be'), { locatorLog });
        return { ok: true, selectorUsed: null, locatorLog };
      }
      case 'assert-text-visible': {
        if (!action.value) throw new Error('This check has no text to look for');
        const el = await pollUntil(() => findVisibleText(action.value), ASSERT_TIMEOUT_MS);
        if (!el) throw new Error(`The text “${action.value}” was not on the page (waited ${Math.round(ASSERT_TIMEOUT_MS / 100) / 10} s)`);
        return { ok: true, selectorUsed: `text=${action.value.slice(0, 60)}` };
      }
      case 'assert-text-not-visible': {
        if (!action.value) throw new Error('This check has no text to look for');
        const gone = await waitStableAbsence(() => findVisibleText(action.value) !== null);
        if (!gone) throw new Error(`The text “${action.value}” is still on the page`);
        return { ok: true, selectorUsed: null };
      }
      case 'assert-url-contains': {
        // BrowserRunner normally answers this from the tab's URL (it survives navigations);
        // kept here with the same polling for callers that send it to the page.
        if (!action.value) throw new Error('This check does not say what the page address should contain');
        const hit = await pollUntil(() => window.location.href.includes(action.value), ctx?.assertTimeoutMs ?? ASSERT_TIMEOUT_MS);
        if (!hit) throw new Error(`URL "${window.location.href}" does not contain "${action.value}"`);
        return { ok: true, selectorUsed: null };
      }
      case 'assert-storage':
        return assertStorage(action);
      case 'assert-cookie':
        return assertCookie(action);
      case 'visual-check': {
        // A report, not a verdict on the page: a difference from the design (or a design that
        // could not be read) is a warning on a step that passed; a part of the page that is
        // not there fails the step, as a missing element does everywhere.
        const { selectorUsed = null, locatorLog = null, errorMessage = null, ...comparison } = await visualCheck(action, ctx);
        if (comparison.verdict === 'same') return { ok: true, selectorUsed, locatorLog, visualComparison: comparison };
        if (comparison.verdict === 'missing') return { ok: false, selectorUsed, locatorLog, visualComparison: comparison, error: errorMessage || 'A part of the page this design is compared with was not found' };
        return { ok: true, warned: true, warning: errorMessage || 'The page differs from the Figma design', selectorUsed, locatorLog, visualComparison: comparison };
      }
      case 'spacing-check': {
        const comparison = await spacingCheck(action);
        return { ok: comparison.passed, selectorUsed: null, visualComparison: comparison, error: comparison.passed ? undefined : (comparison.errorMessage || 'Spacing differs from the recorded measurement') };
      }
      default:
        throw new Error(`Unknown action type: ${action.action_type}`);
    }
  } catch (err) {
    return { ok: false, error: err.message, details: err.details ?? null, locatorLog: err.locatorLog ?? null };
  }
}
