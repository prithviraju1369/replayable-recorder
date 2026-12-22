import test from 'node:test';
import assert from 'node:assert/strict';
import { triggerStepFor, groupByStep, groupTitle, sharedTrigger, repeatOf, requestCount, resumeCount } from './networkSteps.js';

const LOG = {
  1: { label: 'Go to shop.test/login', actionType: 'navigate' },
  2: { label: 'Type "ada"', actionType: 'fill' },
  3: { label: 'Click "Sign in"', actionType: 'click' },
  4: { label: 'Check request POST /api/login', actionType: 'assert-network-request' },
  5: { label: 'Arrive at /home', actionType: 'wait-for-url' },
  6: { label: 'Wait 2 s', actionType: 'wait' },
  7: { label: 'Click "Cart"', actionType: 'click' },
};
const ev = (id, anchorStep, ts, extra = {}) => ({ id, anchorStep, ts, url: `https://shop.test/api/${id}`, method: 'GET', ...extra });

test('a trigger step is its own group', () => {
  assert.deepEqual(triggerStepFor(3, LOG), { step: 3, label: 'Click "Sign in"' });
});

test('checks, arrivals and waits fold into the interaction before them', () => {
  assert.equal(triggerStepFor(4, LOG).step, 3);
  assert.equal(triggerStepFor(6, LOG).step, 3);
  assert.equal(triggerStepFor(7, LOG).step, 7);
});

test('a step the log does not know keeps its number and has no label', () => {
  assert.deepEqual(triggerStepFor(12, LOG), { step: 12, label: null });
  assert.equal(groupTitle({ step: 12, label: null }), 'Step 12');
  assert.deepEqual(triggerStepFor(undefined, {}), { step: 1, label: null });
});

test('the walk back stops at step 1', () => {
  const log = { 1: { label: 'Wait 2 s', actionType: 'wait' } };
  assert.equal(triggerStepFor(1, log).step, 1);
});

test('groups are in step order and a late response stays with the step that started it', () => {
  const events = [
    ev('cart', 7, 5000),
    ev('profile', 6, 3000, { pageUrl: 'https://shop.test/home' }),
    ev('login', 3, 2000, { pageUrl: 'https://shop.test/login' }),
    ev('slow', 3, 1900, { pageUrl: 'https://shop.test/login' }),   // listed last, started first
    ev('page', 1, 100),
  ];
  const groups = groupByStep(events, LOG);
  assert.deepEqual(groups.map(g => g.step), [1, 3, 7]);
  assert.deepEqual(groups[1].items.map(e => e.id), ['slow', 'login', 'profile']);
  assert.deepEqual(groups[1].pages, ['shop.test/home', 'shop.test/login']);
  assert.equal(groupTitle(groups[1]), 'Click "Sign in"');
});

test('the dialog names one trigger, or none when the selection spans steps', () => {
  assert.deepEqual(sharedTrigger([ev('a', 3, 1), ev('b', 4, 2)], LOG), { step: 3, title: 'Click "Sign in"' });
  assert.equal(sharedTrigger([ev('a', 3, 1), ev('b', 7, 2)], LOG), null);
  assert.equal(sharedTrigger([], LOG), null);
});

test('steps that read the same are numbered over the whole recording', () => {
  const log = { ...LOG, 8: { label: 'Click "Sign in"', actionType: 'click' }, 9: { label: 'Check request POST /api/login', actionType: 'assert-network-request' } };
  assert.equal(repeatOf(3, 'Click "Sign in"', log), 1);
  assert.equal(repeatOf(8, 'Click "Sign in"', log), 2);
  assert.equal(repeatOf(7, 'Click "Cart"', log), null, 'unique words get no number');
  const groups = groupByStep([ev('a', 3, 1), ev('b', 9, 2)], log);
  assert.deepEqual(groups.map(groupTitle), ['Click "Sign in" (1st)', 'Click "Sign in" (2nd)'], 'a request during the check after the 2nd click is the 2nd click\'s');
  // Filtering the list down to the second click still calls it the 2nd.
  assert.equal(groupTitle(groupByStep([ev('b', 9, 2)], log)[0]), 'Click "Sign in" (2nd)');
  assert.deepEqual(sharedTrigger([ev('b', 8, 2)], log), { step: 8, title: 'Click "Sign in" (2nd)' });
});

test('request counts say what they count', () => {
  assert.equal(requestCount(1), '1 message');
  assert.equal(requestCount(0), '0 messages');
  assert.equal(requestCount(12), '12 messages');
});

test('a new page goes on from the last step recorded, not from the last step the server has', () => {
  // Five steps recorded, three sent before the page went away.
  const log = { 1: { label: 'Click “Username”' }, 2: { label: 'Type' }, 3: { label: 'Click “Password”' }, 4: { label: 'Type' }, 5: { label: 'Click “Sign in”' } };
  assert.equal(resumeCount({ storedCount: 3, workerCount: 5, stepLog: log }), 5);
  assert.equal(resumeCount({ storedCount: 3, workerCount: 0, stepLog: log }), 5);   // a worker that just woke
  assert.equal(resumeCount({ storedCount: 3, workerCount: 5, stepLog: {} }), 5);    // a log that was not written
  assert.equal(resumeCount({ storedCount: 5, workerCount: 5, stepLog: log }), 5);
  assert.equal(resumeCount({ storedCount: 0, workerCount: 0, stepLog: {} }), 0);
  assert.equal(resumeCount({ storedCount: undefined, workerCount: 'x', stepLog: null }), 0);
  // The request of the new page is then listed under the step that made the page load.
  assert.equal(triggerStepFor(resumeCount({ storedCount: 3, workerCount: 5, stepLog: log }), log).label, 'Click “Sign in”');
});

test('a request that came late after its step is waited for longer, any other the usual time', async () => {
  const { waitSecondsFor } = await import('./networkSteps.js');
  const at = (late, duration = 40, more = {}) => ({ _rich: true, ts: 1000000 + late, duration, anchorCapturedAt: 1000000, ...more });
  assert.equal(waitSecondsFor([at(217)]), null);
  assert.equal(waitSecondsFor([at(5000, 0)]), null);
  assert.equal(waitSecondsFor([at(17656)]), 40);
  assert.equal(waitSecondsFor([at(200), at(8000)]), 20, 'the latest of those chosen');
  assert.equal(waitSecondsFor([at(200, 9000)]), 20, 'a slow answer counts');
  assert.equal(waitSecondsFor([at(600000)]), 120, 'never without end');
  assert.equal(waitSecondsFor([at(-7), { ts: 5 }, { _rich: false, ts: 1090000, startedAt: null, anchorCapturedAt: 1000000 }]), null, 'nothing known, nothing changed');
  assert.equal(waitSecondsFor(), null);
});
