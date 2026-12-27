// What the banner in the replay tab says, and what a run's results say about steps that
// were not run. Pure, shared by the service worker (BrowserRunner) and the content script.

export const STOPPED_REASON = 'You stopped the run';
// Stopped on the platform while it ran here: on the run's page, or with its batch, by whoever did.
export const STOPPED_THERE = 'The run was stopped in Replayable';
export const STOPPED_STEP_MESSAGE = 'You stopped the run while this step was running.';
export const NOT_RUN_MESSAGE = 'Not run: you stopped the run before this step.';

export function replayProgressText({ index, total }) {
  return `Running your test: step ${index} of ${total}. Keep this tab in front and leave it alone until it finishes.`;
}

// A step-by-step run waiting for "Next step".
export function replayPausedText({ index, total }) {
  return `Step ${index} of ${total} is done. Press Next step to continue.`;
}

// outcome: { failed, failedStep, error, stopped } from BrowserRunner.
export function replayDoneText({ failed = false, failedStep = null, error = null, stopped = false } = {}) {
  if (!failed) return 'Test passed. The results are in the dashboard.';
  const where = Number.isFinite(failedStep) && failedStep > 0 ? ` at step ${failedStep}` : '';
  // The person pressed Stop: that is said as what they did, not as a failed test (the
  // run is kept as failed on the dashboard, where the steps that were not run are listed).
  if (stopped) return `${error === STOPPED_THERE ? STOPPED_THERE : 'You stopped the run'}${where}. The steps after it were not run.`;
  const why = error ? `: ${String(error).replace(/[.\s]+$/, '')}` : '';
  return `Test failed${where}${why}. The results are in the dashboard.`;
}
