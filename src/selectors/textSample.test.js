import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textSample, TEXT_SAMPLE_LENGTH } from './shadowQuery.js';
import { spacingTextMismatch } from '../replay/stepExecutor.js';

// The sample a design or spacing check keeps of an element's text, and the question a
// replay asks with it: is this still that element? (The runner's copy: spacingChecker.js.)
test('a sample of a sample is the same sample, also when the cut ends on a space', () => {
  const card = 'Canvas backpack ★★★★★ Twenty litres, a padded laptop pocket and leather straps. $129.00 Add to basket';
  assert.equal(card[TEXT_SAMPLE_LENGTH - 1], ' ');
  assert.equal(textSample(card), 'Canvas backpack ★★★★★ Twenty litres, a padded laptop pocket and leather straps.');
  assert.equal(textSample(textSample(card)), textSample(card));
  assert.equal(spacingTextMismatch(textSample(card), card), null);
  // A sample stored before the fix kept the space: still the same element.
  assert.equal(spacingTextMismatch(card.slice(0, TEXT_SAMPLE_LENGTH), card), null);
  // Another element is still another element.
  assert.deepEqual(spacingTextMismatch(textSample(card), 'Ceramic mug'), { expected: textSample(card), actual: 'Ceramic mug' });
  assert.equal(textSample('  Sign\n in  '), 'Sign in');
});
