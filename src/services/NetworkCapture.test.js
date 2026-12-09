import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NetworkCaptureImpl, sameRequest, checkCapturedAt, urlToDefaultPattern, urlToPathPattern, graphqlOperation } from './NetworkCapture.js';

test('loadFromBuffer adds new events', () => {
  const nc = new NetworkCaptureImpl();
  nc.loadFromBuffer([{ id: 'a', url: 'http://x/' }, { id: 'b', url: 'http://y/' }]);
  assert.equal(nc.getEvents().length, 2);
});

test('loadFromBuffer skips duplicates by id', () => {
  const nc = new NetworkCaptureImpl();
  nc.loadFromBuffer([{ id: 'a', url: 'http://x/' }, { id: 'a', url: 'http://x/' }]);
  assert.equal(nc.getEvents().length, 1);
});

test('loadFromBuffer preserves _trackedIds', () => {
  const nc = new NetworkCaptureImpl();
  nc._events = [{ id: 'A', url: 'http://x/' }];
  nc._trackedIds.add('A');
  nc.loadFromBuffer([{ id: 'A', url: 'http://x/' }]);
  assert.ok(nc._trackedIds.has('A'));
  assert.equal(nc._events.length, 1);
});

test('loadFromBuffer handles empty array', () => {
  const nc = new NetworkCaptureImpl();
  nc.loadFromBuffer([]);
  assert.equal(nc.getEvents().length, 0);
});

test('loadFromBuffer handles null/undefined', () => {
  const nc = new NetworkCaptureImpl();
  assert.doesNotThrow(() => nc.loadFromBuffer(null));
  assert.doesNotThrow(() => nc.loadFromBuffer(undefined));
});

test('loadFromBuffer applies noise filter', () => {
  const nc = new NetworkCaptureImpl();
  nc.loadFromBuffer([{ id: 'noise', url: 'https://www.google-analytics.com/collect' }]);
  assert.equal(nc.getEvents().length, 0);
});

test('loadFromBuffer calls _notify once if events added', () => {
  const nc = new NetworkCaptureImpl();
  let notified = 0;
  nc.subscribe(() => notified++);
  nc.loadFromBuffer([
    { id: 'x', url: 'http://a/' },
    { id: 'y', url: 'http://b/' },
    { id: 'z', url: 'http://c/' },
  ]);
  assert.equal(notified, 1);
});

test('loadFromBuffer does not call _notify if no events added', () => {
  const nc = new NetworkCaptureImpl();
  let notified = 0;
  nc.subscribe(() => notified++);
  nc.loadFromBuffer([]);
  assert.equal(notified, 0);
});

// --- live merge of rich interceptor events with basic webRequest events ---
const basicRaw = (requestId, timeStamp, url = 'https://api.example.com/items', method = 'GET') => ({ requestId, timeStamp, url, method, statusCode: 200 });
const richRaw = (id, timeStamp, url = 'https://api.example.com/items', method = 'GET') => ({ id, url, method, status: 200, timeStamp, capturedAt: timeStamp, requestHeaders: { accept: 'application/json' }, requestBody: null, responseHeaders: { 'content-type': 'application/json' }, responseBody: '{"ok":true}', error: null });

test('a rich event replaces the basic entry for the same request and keeps its step anchor and tracked state', () => {
  const nc = new NetworkCaptureImpl();
  const basic = nc.addFromRaw(basicRaw('r1', 10_900), 4, 'https://app/page');
  nc.markTracked(basic.id);
  const stored = nc.upsertRich(richRaw('rich-1', 10_000), 9, 'https://app/other');
  const events = nc.getEvents();
  assert.equal(events.length, 1, 'no duplicate row');
  assert.equal(events[0].id, 'rich-1');
  assert.equal(events[0].responseBody, '{"ok":true}');
  assert.equal(events[0].anchorStep, 4, 'anchor from the basic event, which arrived first');
  assert.equal(events[0].tracked, true, 'tracked state migrated to the rich id');
  assert.equal(stored.ts, 10_000);
});

test('a basic completion echo after a rich event is not added as a second row', () => {
  const nc = new NetworkCaptureImpl();
  nc.upsertRich(richRaw('rich-1', 10_000), 2, 'https://app/page');
  assert.equal(nc.addFromRaw(basicRaw('r1', 12_500), 3, 'https://app/page'), null);
  assert.equal(nc.getEvents().length, 1);
  assert.equal(nc.getEvents()[0].anchorStep, 2);
});

test('repeated identical requests (polling) pair one basic with one rich each', () => {
  const nc = new NetworkCaptureImpl();
  nc.upsertRich(richRaw('rich-1', 10_000), 1, 'u');
  nc.upsertRich(richRaw('rich-2', 15_000), 1, 'u');
  nc.addFromRaw(basicRaw('r1', 10_300), 1, 'u');
  nc.addFromRaw(basicRaw('r2', 15_300), 1, 'u');
  assert.equal(nc.getEvents().length, 2);
  // a third basic with no rich partner stays as a plain row
  nc.addFromRaw(basicRaw('r3', 20_000), 1, 'u');
  assert.equal(nc.getEvents().length, 3);
  assert.equal(nc.getEvents()[2]._rich, false);
});

test('different requests are never merged', () => {
  const nc = new NetworkCaptureImpl();
  nc.addFromRaw(basicRaw('r1', 10_000, 'https://api.example.com/a'), 1, 'u');
  nc.upsertRich(richRaw('rich-1', 10_000, 'https://api.example.com/b'), 1, 'u');
  nc.upsertRich(richRaw('rich-2', 10_000, 'https://api.example.com/a', 'POST'), 1, 'u');
  assert.equal(nc.getEvents().length, 3);
});

test('loadFromBuffer merges a rich buffer copy over the basic row already on the page', () => {
  const nc = new NetworkCaptureImpl();
  const basic = nc.addFromRaw(basicRaw('r1', 10_900), 5, 'https://app/page');
  nc.markTracked(basic.id);
  nc.loadFromBuffer([{ ...richRaw('rich-1', 10_000), _rich: true }, { ...basic }]);
  const events = nc.getEvents();
  assert.equal(events.length, 1);
  assert.equal(events[0].id, 'rich-1');
  assert.equal(events[0].anchorStep, 5);
  assert.equal(events[0].tracked, true);
  assert.equal(events[0].responseBody, '{"ok":true}');
});

test('sameRequest tolerates the gap between request start (interceptor) and completion (webRequest)', () => {
  const rich = { url: 'u', method: 'GET', timeStamp: 10_000, _rich: true };
  assert.ok(sameRequest(rich, { url: 'u', method: 'GET', ts: 10_000 + 45_000, _rich: false }), 'slow request');
  assert.ok(sameRequest(rich, { url: 'u', method: 'GET', ts: 9_500, _rich: false }), 'clock skew');
  assert.ok(!sameRequest(rich, { url: 'u', method: 'GET', ts: 8_000, _rich: false }), 'completion well before start');
  assert.ok(!sameRequest(rich, { url: 'u', method: 'GET', ts: 10_000 + 61_000, _rich: false }), 'too far apart');
});

test('a rich event with a relative URL merges with the absolute webRequest copy', () => {
  const nc = new NetworkCaptureImpl();
  nc.addFromRaw(basicRaw('r1', 10_200, 'https://app.example.com/api/orders'), 1, 'https://app.example.com/page');
  nc.upsertRich(richRaw('rich-1', 10_000, '/api/orders'), 1, 'https://app.example.com/page');
  assert.equal(nc.getEvents().length, 1);
  assert.equal(nc.getEvents()[0].url, 'https://app.example.com/api/orders');
});

test('the extension\'s own backend calls are not listed', () => {
  const nc = new NetworkCaptureImpl();
  nc.setIgnoredPrefix('http://localhost:5001/');
  assert.equal(nc.addFromRaw(basicRaw('r1', 1, 'http://localhost:5001/api/sessions/abc/actions', 'PUT'), 1, 'u'), null);
  assert.equal(nc.upsertRich(richRaw('rich-1', 1, 'http://localhost:5001/api/projects/p'), 1, 'u'), null);
  nc.loadFromBuffer([{ id: 'x', url: 'http://localhost:5001/api/sessions', method: 'POST', _rich: true }]);
  assert.equal(nc.getEvents().length, 0);
  // the page's own API on the same host but a different path is kept
  assert.ok(nc.addFromRaw(basicRaw('r2', 1, 'http://localhost:5001/health'), 1, 'u'));
});

test('a check is stamped strictly after the step recorded before its request', () => {
  const nc = new NetworkCaptureImpl();
  nc.noteActionCaptured(5000);               // the click
  const rich = nc.upsertRich(richRaw('rich-1', 5000), 3, 'u'); // request started in the same ms
  assert.equal(rich.anchorCapturedAt, 5000);
  assert.equal(checkCapturedAt(rich), 5001);
  nc.noteActionCaptured(9000);
  const basic = nc.addFromRaw(basicRaw('r9', 9400, 'https://api.example.com/other'), 4, 'u');
  assert.equal(checkCapturedAt(basic), basic.capturedAt, 'a request clearly after the step keeps its own time');
  assert.equal(checkCapturedAt({ capturedAt: 10 }), 10, 'no step known: own time');
});

test('urlToDefaultPattern generalises ids and drops the query string', () => {
  assert.equal(urlToDefaultPattern('https://x/api/orders/8213?x=1'), '*/api/orders/**');
  assert.equal(urlToDefaultPattern('https://x/api/orders/8213/items'), '*/api/orders/*/items*');
  assert.equal(urlToDefaultPattern('https://x/u/3f1e2d4c-9a8b-4c7d-8e6f-0a1b2c3d4e5f/profile'), '*/u/*/profile*');
  // A message to another site is found by that site too (usability review, 2026-12-06).
  assert.equal(urlToDefaultPattern('https://events.backtrace.io/api/unique-events/submit?universe=x', { withHost: true }), '*://events.backtrace.io/api/unique-events/submit*');
  assert.equal(urlToDefaultPattern('https://x/en-gb/hybrid-presentation/api/v1/getUserDetails'), '*/en-gb/hybrid-presentation/api/v1/getUserDetails*');
  assert.equal(urlToDefaultPattern('https://x/G1lAcD/rn60/jri/0K-/gFdVZkTzk6E/NbV5V0N5'), '*/G1lAcD/rn60/jri/0K-/gFdVZkTzk6E/NbV5V0N5*', 'short tokens are kept');
});

test('a slow response is anchored to the step that fired it, not to a click made while waiting', () => {
  const nc = new NetworkCaptureImpl();
  nc.noteActionCaptured(1000, 5); // click "Search" → request starts at 1050
  nc.noteActionCaptured(1500, 6); // click "Sort" while the response is still in flight
  const e = nc.upsertRich({ id: 'GET:https://x/api/search:1050', url: 'https://x/api/search', method: 'GET', status: 200, timeStamp: 1050, capturedAt: 1050, anchorStep: 6 }, 6, 'https://x/');
  assert.equal(e.anchorStep, 5);
  assert.equal(e.anchorCapturedAt, 1000);
  assert.equal(checkCapturedAt(e), 1050, 'ordered after step 5 (t=1000) and before step 6 (t=1500)');
});

test('a basic webRequest row uses the start time the service worker saw', () => {
  const nc = new NetworkCaptureImpl();
  nc.noteActionCaptured(1000, 3);
  nc.noteActionCaptured(2000, 4);
  const e = nc.addFromRaw({ requestId: '7', url: 'https://x/api/a', method: 'GET', statusCode: 200, timeStamp: 2500, startedAt: 1200 }, 4, 'https://x/');
  assert.equal(e.anchorStep, 3);
  assert.equal(e.startedAt, 1200);
  // Without a start time it falls back to the current step, as before.
  const f = nc.addFromRaw({ requestId: '8', url: 'https://x/api/b', method: 'GET', statusCode: 200, timeStamp: 2600 }, 4, 'https://x/');
  assert.equal(f.anchorStep, 4);
});

test('anchorFor picks the latest step at or before the start, tolerating out-of-order fill stamps', () => {
  const nc = new NetworkCaptureImpl();
  nc.noteActionCaptured(1000, 1);
  nc.noteActionCaptured(900, 2);  // fill stamped at its first keystroke, recorded after the click
  nc.noteActionCaptured(3000, 3);
  assert.deepEqual(nc.anchorFor(1500), { ts: 1000, step: 1 });
  assert.equal(nc.anchorFor(500), null);
});

test('graphqlOperation reads the operation from the body, the query text or the URL', () => {
  assert.equal(graphqlOperation({ url: 'https://x/graphql', requestBody: '{"operationName":"GetCart","query":"query GetCart { cart { id } }"}' }), 'GetCart');
  assert.equal(graphqlOperation({ url: 'https://x/graphql', requestBody: '{"query":"mutation AddItem($id: ID!) { add(id: $id) }"}' }), 'AddItem');
  assert.equal(graphqlOperation({ url: 'https://x/graphql?operationName=Me', requestBody: null }), 'Me');
  assert.equal(graphqlOperation({ url: 'https://x/api/items', requestBody: '{"id":1}' }), null);
  assert.equal(urlToDefaultPattern('https://x/reports/2026-01-05/items'), '*/reports/*/items*');
});

test('urlToPathPattern: pathname only, ids as *, no trailing slash, no origin / query / hash', () => {
  assert.equal(urlToPathPattern('https://x.test/orders/8213?x=1#frag'), '/orders/*');
  assert.equal(urlToPathPattern('https://x.test/orders/8213/'), '/orders/*');
  assert.equal(urlToPathPattern('https://x.test/u/550e8400-e29b-41d4-a716-446655440000/settings'), '/u/*/settings');
  assert.equal(urlToPathPattern('https://x.test/'), '/');
  assert.equal(urlToPathPattern('https://x.test'), '/');
  assert.equal(urlToPathPattern('https://x.test/checkout/step-2'), '/checkout/step-2');
});

test('lastActionCapturedAt is the latest step time on the page', () => {
  const nc = new NetworkCaptureImpl();
  assert.equal(nc.lastActionCapturedAt(), 0);
  nc.noteActionCaptured(500, 1); nc.noteActionCaptured(300, 2);
  assert.equal(nc.lastActionCapturedAt(), 500);
});

test('a request sent while a fill was being typed moves to the fill when it is recorded', () => {
  const nc = new NetworkCaptureImpl();
  nc.noteActionCaptured(1000, 1);                                  // open the page
  const suggest = nc.upsertRich(richRaw('suggest', 2100), 1, 'u'); // autocomplete, mid-typing
  const early = nc.upsertRich(richRaw('early', 1500), 1, 'u');     // before the first keystroke
  assert.equal(suggest.anchorStep, 1);
  // The fill is recorded later (on the next click) but stamped at its first keystroke.
  const moved = nc.noteActionCaptured(2000, 2);
  assert.deepEqual(moved, [{ id: 'suggest', anchorStep: 2, anchorCapturedAt: 2000 }]);
  const byId = Object.fromEntries(nc.getEvents().map(e => [e.id, e]));
  assert.equal(byId.suggest.anchorStep, 2);
  assert.equal(byId.early.anchorStep, 1, 'a request from before the typing stays where it was');
  // A step noted in order moves nothing, and a later step never takes a request back.
  assert.deepEqual(nc.noteActionCaptured(3000, 3), []);
  assert.equal(nc.getEvents().find(e => e.id === 'suggest').anchorStep, 2);
});

test('requests of a step taken back with Undo go back to the step before it', () => {
  const nc = new NetworkCaptureImpl();
  nc.noteActionCaptured(1000, 1);
  nc.noteActionCaptured(2000, 2);                                 // a click, then undone
  nc.upsertRich(richRaw('cart', 2100), 2, 'u');
  nc.upsertRich(richRaw('page', 1100), 1, 'u');
  const moved = nc.forgetStep(2);
  assert.deepEqual(moved, [{ id: 'cart', anchorStep: 1, anchorCapturedAt: 1000 }]);
  // The next step recorded takes number 2 again; the old request stays with step 1.
  nc.noteActionCaptured(5000, 2);
  const byId = Object.fromEntries(nc.getEvents().map(e => [e.id, e]));
  assert.equal(byId.cart.anchorStep, 1);
  assert.equal(byId.page.anchorStep, 1);
  assert.deepEqual(nc.forgetStep(7), [], 'an unknown step moves nothing');
});

test('a message sent before the first step was recorded belongs to opening the page (step 1), whenever its answer arrives', () => {
  const nc = new NetworkCaptureImpl();
  nc.noteActionCaptured(1600, 1);   // recording began on a page that was already open
  nc.noteActionCaptured(2800, 4);   // sign in
  nc.noteActionCaptured(5400, 5);   // add to cart
  assert.equal(nc.anchorFor(200), null);
  assert.deepEqual(nc.stepFor(200), { ts: 1600, step: 1 });
  assert.deepEqual(nc.stepFor(3000), { ts: 2800, step: 4 });
  // The page's crash reporter was contacted at 200 and gave up at 15 200, five steps in.
  const stored = nc.upsertRich({ id: 'r1', url: 'https://events.example.io/api/submit', method: 'POST', status: 0, timeStamp: 200 }, 5, 'https://shop.example/inventory.html');
  assert.equal(stored.anchorStep, 1);
  // A later step does not take it over.
  assert.deepEqual(nc.noteActionCaptured(16000, 6), []);
  assert.equal(nc.getEvents().find(e => e.id === 'r1').anchorStep, 1);
  // On a later page (no step 1 in this page's history) nothing is guessed.
  const later = new NetworkCaptureImpl();
  later.noteActionCaptured(9000, 8);
  assert.equal(later.stepFor(8000), null);
});
