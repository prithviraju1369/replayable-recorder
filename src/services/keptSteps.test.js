import test from 'node:test';
import assert from 'node:assert/strict';
import { noteOf, noteOfRow, keptNotes, keptCount, stepsText } from './keptSteps.js';

const act = (actionType, locator, extra = {}) => ({ actionType, locatorValues: locator ? [locator] : [], capturedAt: 0, ...extra });

test('the click that puts the cursor in a field before typing is not counted', () => {
  // What the recorder queued while signing in on the practice shop: 7 heard, 5 saved.
  const queued = [
    act('navigate', null, { capturedAt: 1000 }),
    act('click', '#user', { capturedAt: 2000 }),
    act('fill', '#user', { capturedAt: 2100, value: 'standard_user' }),
    act('click', '#pass', { capturedAt: 3000 }),
    act('fill', '#pass', { capturedAt: 3100, value: '{{PASSWORD}}' }),
    act('click', '#login', { capturedAt: 4000 }),
    act('click', '#add', { capturedAt: 6000 }),
  ].map(noteOf);
  assert.equal(keptCount(queued), 5);
  assert.deepEqual(keptNotes(queued).map(n => n.t), ['navigate', 'fill', 'fill', 'click', 'click']);
});

test('typed text is counted where it was started, whenever it was queued', () => {
  // A fill is queued when something else happens, stamped at its first key: the click on
  // "Login" is queued first here and still comes after the fill.
  const queued = [
    act('click', '#user', { capturedAt: 1000 }),
    act('click', '#login', { capturedAt: 3000 }),
    act('fill', '#user', { capturedAt: 1100, value: 'a' }),
  ].map(noteOf);
  assert.deepEqual(keptNotes(queued).map(n => n.t), ['fill', 'click']);
});

test('a double-click is one step; the same click reported twice at once is one', () => {
  const dbl = [act('click', '#row', { capturedAt: 100 }), act('click', '#row', { capturedAt: 250 }), act('dblclick', '#row', { capturedAt: 260 })].map(noteOf);
  assert.deepEqual(keptNotes(dbl).map(n => n.t), ['dblclick']);
  const twice = [act('click', '#add', { capturedAt: 100 }), act('click', '#add', { capturedAt: 180 })].map(noteOf);
  assert.equal(keptCount(twice), 1);
  const onPurpose = [act('click', '#add', { capturedAt: 100 }), act('click', '#add', { capturedAt: 900 })].map(noteOf);
  assert.equal(keptCount(onPurpose), 2);
});

test('the same element in two frames is two elements; checks and waits are counted', () => {
  const frames = [act('click', '#ok', { capturedAt: 100, frameChain: [{ url: 'a' }] }), act('fill', '#ok', { capturedAt: 200, value: 'x' })].map(noteOf);
  assert.equal(keptCount(frames), 2);
  const mixed = [act('navigate', null, { capturedAt: 1 }), act('wait', null, { capturedAt: 2, value: '2000' }), act('assert-text-visible', null, { capturedAt: 3, value: 'Hi' }), act('assert-text-visible', null, { capturedAt: 4, value: 'Hi' })].map(noteOf);
  assert.equal(keptCount(mixed), 4);
});

test('rows the platform sent are numbered as the dashboard numbers them', () => {
  const rows = [
    { action_type: 'navigate', captured_at: 1 },
    { action_type: 'click', locator_value_1: '#user', captured_at: 2 },
    { action_type: 'fill', locator_value_1: '#user', value: 'a', captured_at: 3 },
    { action_type: 'click', locator_value_1: '#login', captured_at: 4 },
  ].map(noteOfRow);
  assert.deepEqual(keptNotes(rows, { ordered: true }).map(n => n.t), ['navigate', 'fill', 'click']);
});

test('the counter reads as words', () => {
  assert.equal(stepsText(0), '0 steps');
  assert.equal(stepsText(1), '1 step');
  assert.equal(stepsText(21), '21 steps');
});

test('the counter is the saved test\'s own count at every moment: opening the page is step 1', async () => {
  const { shownCount, countTip } = await import('./keptSteps.js');
  const opened = [act('navigate', null, { capturedAt: 1 })].map(noteOf);
  assert.equal(shownCount([]), 0);
  assert.equal(shownCount(opened), 1);
  assert.equal(countTip(opened), 'Step 1 is opening this page. Each thing you do on the page is the next step.');
  const clicked = [...opened, noteOf(act('click', '#a', { capturedAt: 5 }))];
  assert.equal(shownCount(clicked), 2);
  assert.equal(countTip(clicked), 'Steps in this test so far, checks included. Step 1 is opening the page.');
  // Steps added to an existing test do not begin with opening a page.
  assert.equal(countTip([noteOf(act('click', '#a', { capturedAt: 5 }))]), 'Steps in this test so far, checks included.');
  assert.match(countTip([]), /^Steps in this test so far\./);
});
