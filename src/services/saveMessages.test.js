import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saveFailureText, unsavedTestText } from './saveMessages.js';

test('says how many steps, why, and that nothing is lost', () => {
  assert.equal(saveFailureText({ unsent: 1 }), '1 step is not saved yet. Replayable could not be reached. Check your connection, then retry. The recording is still open and nothing is lost.');
  assert.match(saveFailureText({ unsent: 4, auth: true }), /^4 steps are not saved yet\. Replayable no longer accepts this sign-in\. Sign in again/);
  assert.match(saveFailureText({ unsent: 0 }), /^The test could not be marked as finished\./);
  assert.match(saveFailureText(), /nothing is lost/);
});

test('a test whose tab is gone', () => {
  assert.match(unsavedTestText({ unsent: 2 }), /^2 steps of your last test are not saved yet/);
  assert.match(unsavedTestText({ unsent: 0 }), /could not be marked as finished/);
});

test('a red "Not saving" says why and what happens to the steps', async () => {
  const { notSavingText, notSavingReason } = await import('./saveMessages.js');
  assert.equal(notSavingText({ online: false, pending: 3 }).full, 'Not saving: no connection. 3 steps are kept and sent when it is back. You can go on recording.');
  assert.equal(notSavingText({ online: false }).chip, 'Not saving: no connection');
  assert.equal(notSavingReason({ status: 429, message: 'Too many requests at once' }), 'the server is busy');
  assert.equal(notSavingReason({ status: 503, message: 'Backend returned 503' }), 'the server has a problem');
  assert.equal(notSavingReason({ message: 'Failed to fetch' }), 'the server cannot be reached');
  assert.match(notSavingText({ status: 404, message: 'Session not found' }).full, /no longer on the server.*Press Stop/);
  assert.doesNotMatch(JSON.stringify(notSavingText({ status: 500, message: 'Backend returned 500' })), /Backend|500/);
});

test('a recording that ended without Stop says so, with the steps that were saved', async () => {
  const { endedText, savedText } = await import('./saveMessages.js');
  assert.equal(endedText({ why: 'tab-closed', saved: 12, title: 'Buy a backpack' }), 'The tab you were recording was closed, so the recording ended. “Buy a backpack” was saved with 12 steps.');
  assert.match(endedText({ why: 'signed-out', saved: 1, unsent: 2 }), /^Replayable no longer accepts this sign-in, so the recording ended\. Your test was saved with 1 step\. 2 more steps are kept in this browser/);
  assert.equal(savedText({ title: 'Buy a backpack', steps: 21 }), 'Saved “Buy a backpack”: 21 steps.');
  assert.equal(savedText({ title: 'Checkout', steps: 1, added: true }), 'Added 1 step to “Checkout”.');
});

test('a busy server is not "signed out"; a refused key is said in plain words', async () => {
  const { accountProblemText, connectProblemText } = await import('./saveMessages.js');
  assert.match(accountProblemText({ status: 429 }), /busy right now\. You are still signed in/);
  assert.match(accountProblemText({ online: false }), /^No connection\. You are still signed in/);
  assert.match(connectProblemText({ status: 401, message: 'Unauthorized' }), /^That key was not accepted/);
  assert.doesNotMatch(connectProblemText({ status: 401, message: 'Unauthorized' }), /Unauthorized|401/);
});

test('the "recording ended" line names the test only on the site the recording ended on', async () => {
  const { endedNoteFor, hostOfUrl } = await import('./saveMessages.js');
  const ended = { host: 'shop.example', text: '✓ Saved “Buy a backpack”: 6 steps.', textElsewhere: '✓ Saved your test: 6 steps.' };
  assert.equal(endedNoteFor(ended, 'https://shop.example/cart'), ended.text);
  assert.equal(endedNoteFor(ended, 'https://other.example/'), ended.textElsewhere, 'another site does not get the name');
  assert.equal(endedNoteFor({ ...ended, host: null }, 'https://shop.example/'), ended.textElsewhere, 'no site known: no name');
  assert.equal(endedNoteFor(ended, 'not a url'), ended.textElsewhere);
  assert.equal(endedNoteFor({ host: 'shop.example', text: 'The recording was stopped, but 2 steps are not saved yet.' }, 'https://other.example/'), 'The recording was stopped, but 2 steps are not saved yet.');
  assert.equal(hostOfUrl('https://shop.example:8443/a?b'), 'shop.example');
});
