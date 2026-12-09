// What the banner in the replay tab says, and what a run's results say about steps that
// were not run. Pure, shared by the service worker (BrowserRunner) and the content script.

export const STOPPED_REASON = 'You stopped the run';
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
  if (stopped) return `Test failed${where}: you stopped the run. The remaining steps were not run.`;
  const why = error ? `: ${String(error).replace(/[.\s]+$/, '')}` : '';
  return `Test failed${where}${why}. The results are in the dashboard.`;
}
