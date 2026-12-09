// How fast "Run in this browser" replays, so a person can watch it. Pure; shared by the
// service worker (BrowserRunner), the popup and the content-script bridge.
//   normal  as fast as the page allows (what a run always did)
//   slow    a pause after each step
//   step    waits after each step until the person presses "Next step" on the banner
// The pause comes AFTER a step's result is reported, so it is in no step's duration; and
// there is none before a network check, which looks at the traffic of the step just run
// and must not see later calls because someone was watching. Same rule as the runner's
// testExecutor.pauseAfterStep.
export const REPLAY_SPEEDS = ['normal', 'slow', 'step'];
export const SLOW_STEP_MS = 1000;
export const SPEED_LABELS = { normal: 'Normal', slow: 'Slow (a pause after each step)', step: 'Step by step (you press Next)' };

export function normalizeSpeed(value) {
  return REPLAY_SPEEDS.includes(value) ? value : 'normal';
}

const NETWORK_CHECKS = new Set(['assert-network-request', 'assert-network-not-called']);
// Whether the run pauses after step `index` (0-based): never after the last step.
export function pausesAfter(actions, index, speed) {
  if (normalizeSpeed(speed) === 'normal' || index >= actions.length - 1) return false;
  return !NETWORK_CHECKS.has(actions[index + 1]?.action_type);
}
