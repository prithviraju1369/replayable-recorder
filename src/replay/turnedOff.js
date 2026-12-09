// "Turn this step off" (the test page's step menu; `actions.turned_off`, migration 131): the step
// stays in the test and a run leaves it out. It is reported `skipped` with the sentence below, so the
// run page says so; nothing of it is done, nothing is waited for, and the run's verdict is what the
// other steps make it. A check that is turned off is no passed check. Switched on again, the step runs
// as before.
// A `condition` (what a block of the test becomes in a run) is never left out: the steps of its block
// hang on it, and the test page offers the switch on no block.
// The same file in the platform's engine (runner/src/engine) and in the recorder's own replay
// (src/replay): mirrors.test.js compares them. Desktop app 1.1.41, recorder 1.0.32 (backend
// lib/stepVersions.js TURNED_OFF_APP, lib/codeImport/stepCode.js recorderNeeds): an older one would
// run the step.

/** Is this step of a run turned off? */
export function isTurnedOff(action) {
  if (!action || (action.action_type ?? action.actionType) === 'condition') return false;
  return action.turned_off === true || action.turnedOff === true;
}

/** "Step 7 is turned off: left out" */
export const turnedOffMessage = (action) => `Step ${action?.sequence ?? '?'} is turned off: left out`;

/** What the result of such a step carries, so every reader knows why it was not run. */
export const TURNED_OFF_DETAILS = Object.freeze({ kind: 'off', skipped: true });

/** The result a turned-off step reports. */
export function turnedOffResult(action) {
  return {
    actionId: action.id, sequence: action.sequence, status: 'skipped', screenshotPath: null,
    errorMessage: turnedOffMessage(action), selectorUsed: null, visualComparison: { ...TURNED_OFF_DETAILS }, executionTimeMs: 0,
  };
}

/** The steps a run does: what looks ahead in the list (a dialog's answer, the pause before a check) reads this. */
export const withoutTurnedOff = (actions) => (actions || []).filter(a => !isTurnedOff(a));
