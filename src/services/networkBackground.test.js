import test from 'node:test';
import assert from 'node:assert/strict';
import { siteOf, backgroundOf, isBackground, hiddenLine, backgroundNote } from './networkBackground.js';

const page = 'https://www.saucedemo.com/inventory.html';

test('the site a page belongs to: without "www", with two-part endings, an address as it is', () => {
  assert.equal(siteOf('https://www.saucedemo.com/cart.html'), 'saucedemo.com');
  assert.equal(siteOf('https://api.shop.co.uk/orders'), 'shop.co.uk');
  assert.equal(siteOf('http://localhost:3000/x'), 'localhost');
  assert.equal(siteOf('http://127.0.0.1:8080/'), '127.0.0.1');
});

test('what the practice shop sends to its crash reporter is background; its own pages are not', () => {
  // The six lines the reviewer saw in place of an order (usability review, 2026-12-06).
  assert.deepEqual(backgroundOf({ url: 'https://events.backtrace.io/api/unique-events/submit?universe=x', method: 'POST' }, page), { kind: 'tracking', host: 'events.backtrace.io', other: true });
  assert.equal(backgroundOf({ url: 'https://www.saucedemo.com/static/media/bike-light.jpg' }, page), null);
  assert.equal(backgroundOf({ url: 'https://api.saucedemo.com/orders', method: 'POST' }, page), null, 'another name of the same site is the site');
});

test('another company is "other site"; fonts and visitor counting are background wherever they are', () => {
  assert.equal(backgroundOf({ url: 'https://cdn.example.net/lib.js' }, page).kind, 'other-site');
  assert.equal(backgroundOf({ url: 'https://fonts.gstatic.com/s/inter.woff2' }, page).kind, 'tracking');
  assert.equal(backgroundOf({ url: 'https://www.google-analytics.com/g/collect?v=2' }, page).kind, 'tracking');
  assert.equal(backgroundOf({ url: 'https://www.saucedemo.com/collect?e=view' }, page).kind, 'tracking', 'the site reporting to itself');
  assert.equal(backgroundOf({ url: 'https://www.saucedemo.com/collect?e=view' }, page).other, false, 'and that is not another site');
  assert.equal(backgroundOf({ url: 'https://cdn.example.net/lib.js' }, page).other, true);
  assert.equal(backgroundOf({ url: 'https://www.saucedemo.com/ping', kind: 'beacon' }, page).kind, 'tracking');
  // The page the message was sent from is the event's own, when it has one.
  assert.equal(isBackground({ url: 'https://books.toscrape.com/x', pageUrl: 'https://books.toscrape.com/' }, page), false);
});

test('the lines read as sentences', () => {
  assert.equal(hiddenLine(1), '1 background message to other sites is hidden.');
  assert.equal(hiddenLine(12), '12 background messages to other sites are hidden.');
  assert.match(backgroundNote({ kind: 'other-site', host: 'cdn.example.net' }), /another site \(cdn\.example\.net\).*may not happen on another computer/);
  assert.equal(backgroundNote(null), '');
});

test('a background line leads with where it went; a refusal of one is "Refused"', async () => {
  const { backgroundLine, backgroundAnswer } = await import('./networkBackground.js');
  const bg = { other: true, host: 'events.backtrace.io' };
  assert.equal(backgroundLine({ method: 'POST', url: 'https://events.backtrace.io/api/unique-events/submit?universe=U&token=T' }, bg), 'A message to events.backtrace.io');
  assert.equal(backgroundLine({ method: 'GET', url: 'https://fonts.googleapis.com/css2?family=X' }, { other: true, host: 'fonts.googleapis.com' }), 'A file from fonts.googleapis.com');
  assert.equal(backgroundLine({ kind: 'beacon', url: 'https://stats.example.net/collect' }, { other: true, host: 'stats.example.net' }), 'A message to stats.example.net');
  assert.equal(backgroundLine({ method: 'GET' }, null), '');
  assert.equal(backgroundAnswer(401, 'Not signed in'), 'Refused');
  assert.equal(backgroundAnswer(403, 'Not allowed'), 'Refused');
  assert.equal(backgroundAnswer(200, 'Worked'), 'Worked');
  assert.equal(backgroundAnswer(0, 'No answer'), 'No answer');
});
