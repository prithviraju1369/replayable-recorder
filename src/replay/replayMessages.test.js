import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replayDoneText, replayProgressText } from './replayMessages.js';

test('the banner says the result, not just that the run ended', () => {
  assert.equal(replayDoneText({ failed: false }), 'Test passed. The results are in the dashboard.');
  assert.equal(replayDoneText({ failed: true, failedStep: 4 }), 'Test failed at step 4. The results are in the dashboard.');
  assert.equal(replayDoneText({ failed: true, failedStep: 2, error: 'The tab running the test was closed.' }), 'Test failed at step 2: The tab running the test was closed. The results are in the dashboard.');
  assert.equal(replayDoneText({ failed: true }), 'Test failed. The results are in the dashboard.');
});

test('a stopped run is a failed run with its reason', () => {
  assert.equal(replayDoneText({ failed: true, failedStep: 3, stopped: true }), 'Test failed at step 3: you stopped the run. The remaining steps were not run.');
});

test('progress names the step', () => {
  assert.match(replayProgressText({ index: 2, total: 9 }), /step 2 of 9/);
});
