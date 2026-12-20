import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sizeOf, sizeChanged } from './windowSize.js';

const win = (innerWidth, innerHeight, devicePixelRatio = 2) => sizeOf({ innerWidth, innerHeight, devicePixelRatio });

test('a narrower window and a phone in the device toolbar are changes of size', () => {
  assert.equal(sizeChanged(win(1440, 800), win(1024, 800)), true);
  assert.equal(sizeChanged(win(1440, 800, 2), win(390, 844, 3)), true);
  assert.equal(sizeChanged(win(390, 844, 3), win(844, 390, 3)), true, 'turned on its side');
});

test('the height alone, zooming and no change are not', () => {
  assert.equal(sizeChanged(win(1440, 800), win(1440, 500)), false, 'developer tools at the bottom');
  assert.equal(sizeChanged(win(1440, 800, 2), win(1309, 727, 2.2)), false, 'zoomed to 110%');
  assert.equal(sizeChanged(win(1440, 800, 2), win(1920, 1067, 1.5)), false, 'zoomed to 75%');
  assert.equal(sizeChanged(win(1440, 800), win(1441, 800)), false);
  assert.equal(sizeChanged(null, win(1440, 800)), false, 'nothing known before');
});
