import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadOverlayFont, base64ToBytes, _resetOverlayFont } from './overlayFont.js';
import { OVERLAY_FONT_FAMILY, fontStack } from '../design/ui.js';

function fakeDoc() {
  const set = new Set();
  return { fonts: Object.assign(set, { add: (f) => Set.prototype.add.call(set, f) }) };
}
class FakeFace { constructor(family, data, desc) { this.family = family; this.data = data; this.desc = desc; } async load() { return this; } }

test('the overlay font is registered under its own family, from the bytes the worker sends', async () => {
  _resetOverlayFont();
  const doc = fakeDoc();
  const sent = [];
  const chromeApi = { runtime: { sendMessage: async (m) => { sent.push(m.type); return { ok: true, data: Buffer.from([1, 2, 3]).toString('base64') }; } } };
  assert.equal(await loadOverlayFont({ doc, chromeApi, FontFaceCtor: FakeFace }), true);
  assert.deepEqual(sent, ['GET_OVERLAY_FONT']);
  const [face] = [...doc.fonts];
  assert.equal(face.family, OVERLAY_FONT_FAMILY);
  assert.deepEqual([...new Uint8Array(face.data)], [1, 2, 3]);
  // once per page
  assert.equal(await loadOverlayFont({ doc, chromeApi, FontFaceCtor: FakeFace }), true);
  assert.equal(sent.length, 1);
});

test('any failure leaves the system stack and never throws', async () => {
  _resetOverlayFont();
  const doc = fakeDoc();
  const chromeApi = { runtime: { sendMessage: async () => ({ error: 'nope' }) } };
  assert.equal(await loadOverlayFont({ doc, chromeApi, FontFaceCtor: FakeFace }), false);
  assert.equal(doc.fonts.size, 0);
  _resetOverlayFont();
  const throwing = { runtime: { sendMessage: async () => { throw new Error('gone'); } } };
  assert.equal(await loadOverlayFont({ doc, chromeApi: throwing, FontFaceCtor: FakeFace }), false);
  _resetOverlayFont();
  assert.equal(await loadOverlayFont({ doc: {}, chromeApi, FontFaceCtor: FakeFace }), false);
});

test('the overlay stack names our family first and falls back to the system stack', () => {
  assert.ok(fontStack.startsWith(`"${OVERLAY_FONT_FAMILY}"`));
  assert.match(fontStack, /-apple-system/);
  assert.deepEqual([...base64ToBytes('AQID')], [1, 2, 3]);
});
