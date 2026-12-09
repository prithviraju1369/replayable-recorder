import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteSecret, redactEventSecrets } from './secretSharing.js';

test('a secret typed inside a frame joins the page recorder\'s set', () => {
  const recorder = {};
  assert.equal(noteSecret(recorder, '4242424242424242'), true);
  assert.ok(recorder.secretValues.has('4242424242424242'));
  // A recorder that already holds secrets keeps them.
  const page = { secretValues: new Set(['hunter2-page']) };
  noteSecret(page, 'frame-card-9999');
  assert.deepEqual([...page.secretValues], ['hunter2-page', 'frame-card-9999']);
});

test('nothing to note: no recorder, no value', () => {
  assert.equal(noteSecret(null, 'x'), false);
  const recorder = {};
  assert.equal(noteSecret(recorder, undefined), false);
  assert.equal(noteSecret(recorder, ''), false);
  assert.equal(recorder.secretValues, undefined);
});

test('the page\'s own request is cleaned of a secret typed in one of its frames', () => {
  const page = {};
  noteSecret(page, '4242424242424242'); // arrived with the frame's fill step
  const event = { id: 'r1', url: 'https://shop.test/pay?card=4242424242424242', requestBody: '{"card":"4242424242424242"}', responseBody: '{"ok":true}', status: 200 };
  const { event: cleaned, changed } = redactEventSecrets(event, page.secretValues);
  assert.equal(changed, true);
  assert.ok(!JSON.stringify(cleaned).includes('4242424242424242'));
  assert.equal(cleaned.responseBody, '{"ok":true}');
  assert.equal(cleaned.status, 200);
  // The input is left as it was.
  assert.ok(event.requestBody.includes('4242424242424242'));
});

test('a request captured inside a frame is cleaned of a secret typed on the page', () => {
  // The frame's content script does not know the page's secrets; the page cleans the
  // frame's event when it arrives.
  const page = { secretValues: new Set(['s3cret-page-password']) };
  const fromFrame = { id: 'f1', url: 'https://widget.test/track', requestBody: 'pw=s3cret-page-password&x=1', frameUrl: 'https://widget.test/embed' };
  const { event, changed } = redactEventSecrets(fromFrame, page.secretValues);
  assert.equal(changed, true);
  assert.ok(!event.requestBody.includes('s3cret-page-password'));
  assert.equal(event.frameUrl, 'https://widget.test/embed');
});

test('no secrets, or none in the event: unchanged and said so', () => {
  const event = { id: 'r2', url: 'https://shop.test/', requestBody: 'a=1' };
  assert.deepEqual(redactEventSecrets(event, new Set()), { event, changed: false });
  assert.deepEqual(redactEventSecrets(event, undefined), { event, changed: false });
  assert.equal(redactEventSecrets(event, new Set(['not-in-there'])).changed, false);
});
