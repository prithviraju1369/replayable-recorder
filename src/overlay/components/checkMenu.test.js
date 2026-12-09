import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHECK_MENU, checkMenuFor, FIGMA_OFF_HINT } from './checkMenu.js';

test('five entries, in the order a QA needs them most', () => {
  assert.deepEqual(CHECK_MENU.map(i => i.label), ['Something on the page', 'The whole page', 'What the page sent or received', 'Matches the Figma design', 'Spacing or padding']);
  const menu = checkMenuFor({ figmaConnected: true });
  assert.deepEqual(menu.map(i => i.kind), ['thing', 'page', 'network', 'figma', 'spacing']);
  assert.ok(menu.every(i => !i.off));
  assert.deepEqual(menu.filter(i => i.divider).map(i => i.kind), ['network'], 'one line, above the first tool');
});

test('a project with no Figma file: that entry is last, greyed, with its reason', () => {
  const menu = checkMenuFor({ figmaConnected: false });
  assert.deepEqual(menu.map(i => i.kind), ['thing', 'page', 'network', 'spacing', 'figma']);
  const figma = menu[menu.length - 1];
  assert.equal(figma.off, true);
  assert.equal(figma.hint, FIGMA_OFF_HINT);
  assert.equal(figma.label, 'Matches the Figma design');
  assert.ok(menu.slice(0, -1).every(i => !i.off), 'no dead entry above a usable one');
  assert.deepEqual(menu.filter(i => i.divider).map(i => i.kind), ['network']);
  assert.deepEqual(checkMenuFor().map(i => i.kind), menu.map(i => i.kind), 'not known yet: as without a file');
});
