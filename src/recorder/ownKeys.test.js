import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeOwnsKey, OWN_ESCAPE_ECHO_MS } from './ownKeys.js';

test('Escape that closes something of the recorder, and one pressed again right after, are not the page\'s', () => {
  let open = true, t = 1000;
  const owns = makeOwnsKey(() => open, () => t);
  assert.equal(owns({ key: 'Escape' }), true, 'it closes the card');
  open = false; t += 900;
  assert.equal(owns({ key: 'Escape' }), true, 'pressed again to be sure');
  t = 1000 + OWN_ESCAPE_ECHO_MS + 1;
  assert.equal(owns({ key: 'Escape' }), false, 'later: an Escape on the page is recorded');
});

test('Escape on the page with nothing of the recorder open is the person\'s; other keys always are', () => {
  let t = 5000;
  const owns = makeOwnsKey(() => false, () => t);
  assert.equal(owns({ key: 'Escape' }), false);
  const open = makeOwnsKey(() => true, () => t);
  assert.equal(open({ key: 'Enter' }), false);
  assert.equal(open({ key: 'ArrowDown' }), false);
  assert.equal(open(null), false);
});

test('an Escape the recorder\'s own screen stopped before the recorder heard it still starts the echo', () => {
  let t = 1000;
  const owns = makeOwnsKey(() => false, () => t);
  assert.equal(owns({ key: 'Escape' }), false, 'nothing of the recorder\'s was open: the page\'s own Escape');
  owns.took();              // the card closed on an Escape the recorder never saw
  t += 300;
  assert.equal(owns({ key: 'Escape' }), true, 'the second press right after it is not a step');
  t += 2000;
  assert.equal(owns({ key: 'Escape' }), false, 'a later Escape on the page is recorded');
});
