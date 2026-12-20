import { test } from 'node:test';
import assert from 'node:assert/strict';
import { panelPlace } from './panelPlace.js';

test('a wide window: where the person put it, 400 wide', () => {
  assert.deepEqual(panelPlace({ x: 996, y: 60 }, { w: 1440, h: 900 }), { left: 996, top: 60, width: 400, maxHeight: 738 });
  // Dragged past the edge: brought back inside.
  assert.equal(panelPlace({ x: 1300, y: 60 }, { w: 1440, h: 900 }).left, 1032);
  assert.equal(panelPlace({ x: -50, y: -20 }, { w: 1440, h: 900 }).left, 8);
  assert.equal(panelPlace({ x: -50, y: -20 }, { w: 1440, h: 900 }).top, 8);
});

test('a phone-wide window: as wide as the window allows, inside it', () => {
  const p = panelPlace({ x: 390 - 444, y: 60 }, { w: 390, h: 844 });
  assert.deepEqual([p.left, p.width], [8, 374]);
  assert.ok(p.left + p.width <= 390 - 8);
  assert.equal(panelPlace({ x: 0, y: 60 }, { w: 320, h: 568 }).width, 304);
});

test('it ends above a toolbar that rests low, and starts under one at the top', () => {
  const low = panelPlace({ x: 8, y: 60 }, { w: 390, h: 844 }, { left: 0, top: 669, right: 390, bottom: 705 });
  assert.equal(low.top + low.maxHeight, 669 - 8);
  // A toolbar beside the panel is not in its way.
  assert.equal(panelPlace({ x: 996, y: 60 }, { w: 1440, h: 900 }, { left: 520, top: 760, right: 920, bottom: 796 }).maxHeight, 738);
  // A low window: the panel starts higher rather than getting too short to use.
  const tight = panelPlace({ x: 8, y: 200 }, { w: 390, h: 500 }, { left: 0, top: 380, right: 390, bottom: 416 });
  assert.ok(tight.top + tight.maxHeight <= 380 - 8 && tight.maxHeight >= 200, JSON.stringify(tight));
  const high = panelPlace({ x: 8, y: 8 }, { w: 390, h: 844 }, { left: 0, top: 8, right: 390, bottom: 44 });
  assert.equal(high.top, 52); assert.ok(high.top + high.maxHeight <= 844 - 8);
});
