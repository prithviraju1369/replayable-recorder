import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { isSiteOrigin, signedInFor, tokenExpired, bridgeReply, recordIntoRequest, SITE_ORIGINS } from './pageBridge.js';
import { isDashboardOrigin } from './dashboardOrigin.js';

const jwt = (payload) => ['e30', Buffer.from(JSON.stringify(payload)).toString('base64url'), 'sig'].join('.');
const NOW = Date.parse('2026-11-15T12:00:00Z');

describe('which pages may talk to the extension', () => {
  test('the configured dashboard (localhost:3000 by default, also 127.0.0.1) is exactly that origin', () => {
    for (const dev of [true, false]) {
      assert.equal(isSiteOrigin('http://localhost:3000', { dev }), true);
      assert.equal(isSiteOrigin('http://127.0.0.1:3000', { dev }), true);
      for (const o of ['https://localhost:3000', 'http://localhost:3000.evil.io', 'http://evil.localhost:3000', 'http://localhost.evil.io:3000', 'http://127.0.0.1.evil.io:3000', 'https://replay.example.test', 'null', '', undefined]) assert.equal(isSiteOrigin(o, { dev }), false, `${o} dev=${dev}`);
    }
    assert.equal(isSiteOrigin('http://localhost:3001', { dev: false }), false);
    assert.deepEqual([...SITE_ORIGINS].sort(), ['http://127.0.0.1:3000', 'http://localhost:3000']);
  });

  test('a differently configured dashboard is exact too, and look-alikes are refused', () => {
    const site = ['https://dash.example.test'];
    assert.equal(isSiteOrigin('https://dash.example.test', { dev: false, site }), true);
    for (const o of ['http://dash.example.test', 'https://dash.example.test.evil.io', 'https://evil-dash.example.test', 'https://x.dash.example.test']) assert.equal(isSiteOrigin(o, { dev: false, site }), false, o);
  });

  test('localhost counts as the site only in a development (unlocked) build', () => {
    for (const o of ['http://localhost:4321', 'http://localhost', 'http://127.0.0.1:8080']) {
      assert.equal(isSiteOrigin(o, { dev: true }), true, o);
      assert.equal(isSiteOrigin(o, { dev: false }), false, o);
    }
    assert.equal(isSiteOrigin('https://localhost:4321', { dev: true }), false);
    assert.equal(isSiteOrigin('http://localhost.evil.io', { dev: true }), false);
    // The unit tests are an unlocked build.
    assert.equal(isSiteOrigin('http://localhost:4321'), true);
  });

  test('the dashboard check is exact and covers both spellings of localhost', () => {
    assert.equal(isDashboardOrigin('http://localhost:3000', 'http://localhost:5001', 'http://localhost:3000'), true);
    assert.equal(isDashboardOrigin('http://127.0.0.1:3000', 'http://localhost:5001', 'http://localhost:3000'), true);
    assert.equal(isDashboardOrigin('http://localhost:3000.evil.io', 'http://localhost:5001', 'http://localhost:3000'), false);
    assert.equal(isDashboardOrigin('http://localhost:4000', 'http://localhost:5001', 'http://localhost:3000'), false);
  });
});

describe('signed in to this backend', () => {
  test('a token stored for the backend in use counts', () => {
    assert.equal(signedInFor({ backendUrl: 'http://localhost:5001', backendApiKey: 'qa_org_x' }, { locked: false, fallback: 'http://localhost:5001' }), true);
    assert.equal(signedInFor({ backendApiKey: 'qa_org_x' }, { locked: true, fallback: 'https://replay.example.test' }), true);
    assert.equal(signedInFor({ backendUrl: 'https://replay.example.test/', backendApiKey: 'qa_org_x' }, { locked: true, fallback: 'https://replay.example.test' }), true);
  });
  test('no token, or a token for another server in a locked build, does not', () => {
    assert.equal(signedInFor({}, { locked: false }), false);
    assert.equal(signedInFor({ backendUrl: 'http://localhost:5001', backendApiKey: '' }, { locked: false }), false);
    assert.equal(signedInFor({ backendUrl: 'http://localhost:5001', backendApiKey: 'qa_org_x' }, { locked: true, fallback: 'https://replay.example.test' }), false);
  });
  test('an expired user token is signed out; an unexpired one and an API key are not', () => {
    const opts = { locked: true, fallback: 'https://replay.example.test', now: NOW };
    assert.equal(signedInFor({ backendApiKey: jwt({ exp: NOW / 1000 - 60 }) }, opts), false);
    assert.equal(signedInFor({ backendApiKey: jwt({ exp: NOW / 1000 + 3600 }) }, opts), true);
    assert.equal(tokenExpired('qa_org_abc.def', NOW), false);
    assert.equal(tokenExpired('a.!!!.c', NOW), false);
    assert.equal(tokenExpired(jwt({}), NOW), false);
  });
});

function ctx(over = {}) {
  const calls = { connect: 0 };
  const c = {
    alive: () => true, isDashboard: async () => false, isSite: () => false, version: () => '1.0.9',
    signedIn: async () => false, connect: async () => { calls.connect++; return { code: 'ABCD-1234' }; }, ...over,
  };
  return { c, calls };
}

describe('PING', () => {
  test('the dashboard gets version, features with connect, and signedIn', async () => {
    const { c } = ctx({ isDashboard: async () => true, signedIn: async () => true });
    assert.deepEqual(await bridgeReply({ type: 'QA_EXTENSION_PING' }, c), { type: 'QA_EXTENSION_PONG', version: '1.0.9', features: ['replay-speed', 'connect', 'record-into', 'run-data', 'clean-start', 'open-site'], signedIn: true });
    const { c: out } = ctx({ isDashboard: async () => true, signedIn: async () => { throw new Error('storage'); } });
    assert.equal((await bridgeReply({ type: 'QA_EXTENSION_PING' }, out)).signedIn, false);
  });
  test('the product site gets presence only', async () => {
    const { c } = ctx({ isSite: () => true, signedIn: async () => true });
    const r = await bridgeReply({ type: 'QA_EXTENSION_PING' }, c);
    assert.deepEqual(r, { type: 'QA_EXTENSION_PONG', version: '1.0.9', site: true });
    assert.equal('signedIn' in r, false); assert.equal('features' in r, false);
  });
  test('any other page, or an orphaned script, gets silence', async () => {
    assert.equal(await bridgeReply({ type: 'QA_EXTENSION_PING' }, ctx().c), null);
    assert.equal(await bridgeReply({ type: 'QA_EXTENSION_PING' }, ctx({ alive: () => false, isDashboard: async () => true }).c), null);
  });
  test('messages this module does not handle are left to the caller', async () => {
    assert.equal(await bridgeReply({ type: 'QA_RUN_IN_BROWSER' }, ctx().c), undefined);
    assert.equal(await bridgeReply(null, ctx().c), undefined);
  });
});

describe('QA_CONNECT_START', () => {
  test('on the dashboard: the hand-off code, with the request id', async () => {
    const { c, calls } = ctx({ isDashboard: async () => true });
    assert.deepEqual(await bridgeReply({ type: 'QA_CONNECT_START', requestId: 'r1' }, c), { type: 'QA_CONNECT_RESULT', requestId: 'r1', code: 'ABCD-1234' });
    assert.equal(calls.connect, 1);
  });
  test('already signed in: already, nothing else', async () => {
    const { c } = ctx({ isDashboard: async () => true, connect: async () => ({ already: true }) });
    assert.deepEqual(await bridgeReply({ type: 'QA_CONNECT_START', requestId: 7 }, c), { type: 'QA_CONNECT_RESULT', requestId: 7, already: true });
  });
  test('a failure is an error reply, thrown or answered', async () => {
    const thrown = ctx({ isDashboard: async () => true, connect: async () => { throw new Error('Could not start sign-in (503)'); } }).c;
    assert.deepEqual(await bridgeReply({ type: 'QA_CONNECT_START', requestId: 'r' }, thrown), { type: 'QA_CONNECT_RESULT', requestId: 'r', error: 'Could not start sign-in (503)' });
    const answered = ctx({ isDashboard: async () => true, connect: async () => ({ error: 'nope' }) }).c;
    assert.equal((await bridgeReply({ type: 'QA_CONNECT_START', requestId: 'r' }, answered)).error, 'nope');
    const silent = ctx({ isDashboard: async () => true, connect: async () => undefined }).c;
    assert.ok((await bridgeReply({ type: 'QA_CONNECT_START', requestId: 'r' }, silent)).error);
  });
  test('the product site and other pages cannot connect (silence, no hand-off)', async () => {
    const site = ctx({ isSite: () => true });
    assert.equal(await bridgeReply({ type: 'QA_CONNECT_START', requestId: 'r' }, site.c), null);
    const other = ctx();
    assert.equal(await bridgeReply({ type: 'QA_CONNECT_START', requestId: 'r' }, other.c), null);
    assert.equal(site.calls.connect + other.calls.connect, 0);
  });
  test('an orphaned content script answers with the reload message', async () => {
    const { c, calls } = ctx({ alive: () => false, isDashboard: async () => true, orphanedMessage: 'Reload this page' });
    assert.deepEqual(await bridgeReply({ type: 'QA_CONNECT_START', requestId: 'r' }, c), { type: 'QA_CONNECT_RESULT', requestId: 'r', error: 'Reload this page' });
    assert.equal(calls.connect, 0);
  });
  test('a request id that is not a short string or a number is not echoed', async () => {
    const { c } = ctx({ isDashboard: async () => true });
    assert.equal((await bridgeReply({ type: 'QA_CONNECT_START', requestId: { x: 1 } }, c)).requestId, null);
    assert.equal((await bridgeReply({ type: 'QA_CONNECT_START', requestId: 'x'.repeat(201) }, c)).requestId, null);
  });
});

// The same wiring content/index.js uses: a same-window message on a page, answered with
// window.postMessage. Messages from another window (an iframe, an opener) are ignored.
describe('round trip on a page', () => {
  function page(origin, c) {
    const dom = new JSDOM('<!doctype html><body></body>', { url: `${origin}/welcome` });
    const win = dom.window; const replies = [];
    win.addEventListener('message', async (ev) => {
      if (ev.data?.type?.endsWith('_PONG') || ev.data?.type?.endsWith('_RESULT')) { replies.push(ev.data); return; }
      if (ev.source !== win || !ev.data || typeof ev.data.type !== 'string') return;
      const reply = await bridgeReply(ev.data, c);
      if (reply) win.postMessage(reply, '*');
    });
    // jsdom's postMessage leaves `source` null, so the page's own messages are dispatched
    // with source = the window, as Chrome delivers them.
    const send = (data, source = win) => win.dispatchEvent(new win.MessageEvent('message', { data, source }));
    return { win, replies, send };
  }
  const settle = () => new Promise(r => setTimeout(r, 30));

  test('the dashboard pings and connects', async () => {
    const origin = 'http://localhost:3000';
    const { c } = ctx({ isDashboard: async () => isDashboardOrigin(origin, 'http://localhost:5001'), isSite: () => isSiteOrigin(origin, { dev: true }) });
    const { replies, send } = page(origin, c);
    send({ type: 'QA_EXTENSION_PING' });
    send({ type: 'QA_CONNECT_START', requestId: 'abc' });
    await settle();
    assert.deepEqual(replies.find(r => r.type === 'QA_EXTENSION_PONG'), { type: 'QA_EXTENSION_PONG', version: '1.0.9', features: ['replay-speed', 'connect', 'record-into', 'run-data', 'clean-start', 'open-site'], signedIn: false });
    assert.deepEqual(replies.find(r => r.type === 'QA_CONNECT_RESULT'), { type: 'QA_CONNECT_RESULT', requestId: 'abc', code: 'ABCD-1234' });
  });

  test('a site page that is not the dashboard gets presence only and no connect result', async () => {
    const origin = 'https://site.example.test';
    const { c, calls } = ctx({ isDashboard: async () => isDashboardOrigin(origin, 'https://replay.example.test', 'https://replay.example.test'), isSite: () => isSiteOrigin(origin, { dev: false, site: [origin] }), signedIn: async () => true });
    const { replies, send } = page(origin, c);
    send({ type: 'QA_EXTENSION_PING' });
    send({ type: 'QA_CONNECT_START', requestId: 'abc' });
    await settle();
    assert.deepEqual(replies, [{ type: 'QA_EXTENSION_PONG', version: '1.0.9', site: true }]);
    assert.equal(calls.connect, 0);
  });

  test('a message from another window (null source, e.g. an iframe) is ignored', async () => {
    const { c, calls } = ctx({ isDashboard: async () => true });
    const { replies, send } = page('http://localhost:3000', c);
    send({ type: 'QA_CONNECT_START', requestId: 'x' }, null);
    await settle();
    assert.deepEqual(replies, []); assert.equal(calls.connect, 0);
  });
});

describe('QA_RECORD_INTO', () => {
  const ask = { type: 'QA_RECORD_INTO', requestId: 'r1', sessionId: 'sess-1', afterSequence: 3, startUrl: 'https://shop.test/', testName: '  Checkout  ' };
  test('the dashboard: forwarded checked, answered with ok', async () => {
    let got = null;
    const { c } = ctx({ isDashboard: async () => true, recordInto: async (req) => { got = req; return { ok: true }; } });
    assert.deepEqual(await bridgeReply(ask, c), { type: 'QA_RECORD_INTO_RESULT', requestId: 'r1', ok: true });
    assert.deepEqual(got, { sessionId: 'sess-1', afterSequence: 3, startUrl: 'https://shop.test/', testName: 'Checkout', orgId: null });
  });
  test('a refusal is passed on as the error', async () => {
    const { c } = ctx({ isDashboard: async () => true, recordInto: async () => ({ ok: false, error: 'other workspace' }) });
    assert.deepEqual(await bridgeReply(ask, c), { type: 'QA_RECORD_INTO_RESULT', requestId: 'r1', ok: false, error: 'other workspace' });
  });
  test('any other page gets silence and nothing starts', async () => {
    const { c } = ctx({ isSite: () => true, recordInto: async () => assert.fail('must not start') });
    assert.equal(await bridgeReply(ask, c), null);
  });
  test('a request without a test or a position is refused; a script URL is dropped', async () => {
    const { c } = ctx({ isDashboard: async () => true, recordInto: async () => assert.fail('must not start') });
    assert.equal((await bridgeReply({ ...ask, afterSequence: -1 }, c)).ok, false);
    assert.equal((await bridgeReply({ ...ask, sessionId: '../x' }, c)).ok, false);
    assert.equal(recordIntoRequest({ sessionId: 's', afterSequence: 0, startUrl: 'javascript:alert(1)' }).startUrl, null);
  });
});
