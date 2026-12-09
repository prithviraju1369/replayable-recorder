// "Only if shown" (actions.only_if_shown, set on the test page, e.g. for a cookie banner
// that appears on a first visit only): the step's element is looked for briefly with the
// normal lookup; when it does not appear the step is `skipped` with the runner's sentence
// and the run goes on; when it does, the step runs as usual and a failure after that is a
// real failure. Steps that act on no element ignore the flag, as the runner does.
// Used by stepExecutor (in the page) and BrowserRunner (a frame that is not there).
export const ONLY_IF_SHOWN_MS = 3000;
export const NOT_SHOWN_MESSAGE = 'Not shown this time, skipped';
const ELEMENT_STEPS = new Set(['click', 'element', 'fill', 'select', 'hover', 'dblclick', 'rightclick', 'check', 'press', 'upload', 'drag', 'drag-offset', 'scroll', 'assert-element-visible']);

export function onlyIfShown(action) {
  if (!action || !(action.only_if_shown === true || action.onlyIfShown === true) || !ELEMENT_STEPS.has(action.action_type)) return false;
  return [1, 2, 3, 4, 5, 6, 7].some(i => action[`locator_value_${i}`]);
}

export function notShownResult(locatorLog = null) {
  return { ok: true, skipped: true, notShown: true, selectorUsed: null, note: NOT_SHOWN_MESSAGE, locatorLog };
}
