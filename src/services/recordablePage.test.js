import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recordablePage, ownOrigins, UNRECORDABLE_MESSAGE } from './recordablePage.js';

const own = ownOrigins('https://replay.example.test', 'https://replay.example.test');

test('an ordinary site can be recorded and is named by its host', () => {
  assert.deepEqual(recordablePage('https://shop.example.com/cart?x=1', { own }), { ok: true, host: 'shop.example.com', reason: null });
  assert.deepEqual(recordablePage('http://localhost:8080/', { own }), { ok: true, host: 'localhost:8080', reason: null });
});

test('the browser\'s own pages cannot', () => {
  for (const url of ['chrome://extensions', 'chrome://newtab/', 'chrome-extension://abc/popup.html', 'about:blank', 'edge://settings', 'file:///tmp/a.html', 'view-source:https://example.com', '', undefined]) {
    const r = recordablePage(url, { own });
    assert.equal(r.ok, false, String(url));
    assert.equal(r.reason, 'browser-page');
  }
});

test('the extension gallery cannot', () => {
  assert.equal(recordablePage('https://chromewebstore.google.com/detail/x', { own }).reason, 'store');
  assert.equal(recordablePage('https://chrome.google.com/webstore/detail/x', { own }).reason, 'store');
  assert.equal(recordablePage('https://chrome.google.com/intl/en/chrome/', { own }).ok, true);
});

test('Replayable\'s own pages cannot, by exact origin', () => {
  assert.equal(recordablePage('https://replay.example.test/sessions/1', { own }).reason, 'own');
  assert.equal(recordablePage('https://docs.example.test/', { own }).ok, true, 'a sibling host is another site');
  const dev = ownOrigins('http://localhost:5001');
  assert.equal(recordablePage('http://localhost:3000/projects', { own: dev }).reason, 'own');
  assert.equal(recordablePage('http://localhost:5001/api/health', { own: dev }).reason, 'own');
  assert.equal(recordablePage('http://localhost:4200/', { own: dev }).ok, true);
});

test('the message is the one the popup and the service worker show', () => {
  assert.match(UNRECORDABLE_MESSAGE, /can't be recorded/);
});
