import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { installNetworkInterceptor, readResponseBody } from './networkInterceptorCore.js';
import { serializeRequestBody, redactHeaders, REDACTED } from './networkInterceptorHelpers.js';

const tick = (ms = 20) => new Promise(r => setTimeout(r, ms));

// A page-like window: Node's fetch primitives stand in for the browser's, same-window
// postMessage is dispatched synchronously with a real `source` (jsdom leaves it unset),
// and XHR.send is stubbed so no socket is opened.
function makeWindow({ fetchImpl } = {}) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://shop.example.com/cart', runScripts: 'outside-only' });
  const win = dom.window;
  win.Response = Response; win.Request = Request; win.Headers = Headers;
  win.fetch = fetchImpl || (async () => new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json', 'set-cookie': 'sid=1' } }));
  win.postMessage = (data) => { win.dispatchEvent(new win.MessageEvent('message', { data, source: win, origin: 'https://shop.example.com' })); };
  win.XMLHttpRequest.prototype.send = function () { setTimeout(() => this.dispatchEvent(new win.Event('loadend')), 0); };
  const events = [];
  win.addEventListener('message', (ev) => { if (ev.data?.type === 'QA_NETWORK_EVENT') events.push(ev.data.event); });
  const ready = () => win.postMessage({ type: 'QA_CS_READY' }, '*');
  return { win, events, ready };
}

describe('install', () => {
  test('installing twice patches once: one fetch, one event', async () => {
    const { win, events, ready } = makeWindow();
    const first = installNetworkInterceptor(win);
    const second = installNetworkInterceptor(win);
    assert.equal(first, second);
    ready();
    await win.fetch('/api/cart', { method: 'POST', body: '{"qty":1}' });
    await tick();
    assert.equal(events.length, 1);
    assert.equal(events[0].url, 'https://shop.example.com/api/cart');
  });

  test('XMLHttpRequest keeps its constants and identity', () => {
    const { win } = makeWindow();
    const before = win.XMLHttpRequest;
    installNetworkInterceptor(win);
    assert.equal(win.XMLHttpRequest, before);
    assert.equal(win.XMLHttpRequest.DONE, 4);
    assert.equal(win.XMLHttpRequest.UNSENT, 0);
    assert.ok(new win.XMLHttpRequest() instanceof win.XMLHttpRequest);
  });

  test('events are queued until the content script is ready', async () => {
    const { win, events, ready } = makeWindow();
    installNetworkInterceptor(win);
    await win.fetch('/api/early');
    await tick();
    assert.equal(events.length, 0);
    ready();
    assert.equal(events.length, 1);
  });
});

describe('fetch', () => {
  test('a Request object supplies method, body and headers', async () => {
    const { win, events, ready } = makeWindow();
    installNetworkInterceptor(win); ready();
    await win.fetch(new Request('https://shop.example.com/api/order', { method: 'POST', body: '{"id":7}', headers: { 'x-trace': 'abc' } }));
    await tick();
    assert.equal(events[0].method, 'POST');
    assert.equal(events[0].requestBody, '{"id":7}');
    assert.equal(events[0].requestHeaders['x-trace'], 'abc');
  });

  test('the page gets its response before the body is read; streaming bodies never block', async () => {
    let release;
    const gate = new Promise(r => { release = r; });
    const fetchImpl = async (input) => {
      const url = typeof input === 'string' ? input : input.url;
      if (url.includes('/stream')) {
        const body = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('data: hello\n\n')); /* never closes */ } });
        return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
      }
      const body = new ReadableStream({ async start(c) { c.enqueue(new TextEncoder().encode('{"slow":')); await gate; c.enqueue(new TextEncoder().encode('true}')); c.close(); } });
      return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const { win, events, ready } = makeWindow({ fetchImpl });
    installNetworkInterceptor(win); ready();

    const stream = await Promise.race([win.fetch('/api/stream').then(() => 'resolved'), tick(300).then(() => 'pending')]);
    assert.equal(stream, 'resolved');
    await tick();
    assert.equal(events.length, 1, 'a streaming response is reported right away, without a body');
    assert.equal(events[0].responseBodyStreaming, true);
    assert.equal(events[0].responseBody, null);

    const slow = await Promise.race([win.fetch('/api/slow').then(() => 'resolved'), tick(300).then(() => 'pending')]);
    assert.equal(slow, 'resolved', 'the page is not held until the body ends');
    assert.equal(events.length, 1, 'not reported until the body is in');
    release();
    await tick();
    assert.equal(events.length, 2);
    assert.equal(events[1].responseBody, '{"slow":true}');
  });

  test('a body that never ends is reported as streaming after the read timeout', async () => {
    const body = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('partial')); } });
    const res = new Response(body, { status: 200, headers: { 'content-type': 'application/octet-stream' } });
    const read = await readResponseBody(res, { 'content-type': 'application/octet-stream' }, { timeoutMs: 30 });
    assert.equal(read.streaming, true);
    assert.equal(read.text, 'partial');
  });

  test('reading stops past the cap', async () => {
    const big = 'x'.repeat(10_000);
    const res = new Response(big, { status: 200 });
    const read = await readResponseBody(res, {}, { capChars: 1000 });
    assert.equal(read.truncated, true);
    assert.ok(read.text.length >= 1000 && read.text.length <= 10_000);
  });

  test('URLSearchParams and FormData bodies are recorded as text, not "{}"', async () => {
    const { win, events, ready } = makeWindow();
    installNetworkInterceptor(win); ready();
    await win.fetch('/api/form', { method: 'POST', body: new win.URLSearchParams({ email: 'a@b.c', qty: '2' }) });
    const fd = new win.FormData(); fd.append('email', 'a@b.c'); fd.append('note', 'hi');
    await win.fetch('/api/form2', { method: 'POST', body: fd });
    await tick();
    assert.equal(events[0].requestBody, 'email=a%40b.c&qty=2');
    assert.equal(events[1].requestBody, 'email=a@b.c\nnote=hi');
  });

  test('credentials are redacted on both sides of the request', async () => {
    const { win, events, ready } = makeWindow();
    installNetworkInterceptor(win); ready();
    await win.fetch('/api/me', { headers: { Authorization: 'Bearer secret', 'X-Api-Key': 'k', 'X-Trace': 't' } });
    await tick();
    assert.equal(events[0].requestHeaders.authorization, REDACTED);
    assert.equal(events[0].requestHeaders['x-api-key'], REDACTED);
    assert.equal(events[0].requestHeaders['x-trace'], 't');
    assert.equal(events[0].responseHeaders['set-cookie'], REDACTED);
  });

  test('a failed fetch is reported with status 0 and the error, then rethrown', async () => {
    const { win, events, ready } = makeWindow({ fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
    installNetworkInterceptor(win); ready();
    await assert.rejects(() => win.fetch('/api/down', { method: 'POST', body: 'x' }));
    await tick();
    assert.equal(events[0].status, 0);
    assert.equal(events[0].error, 'Failed to fetch');
    assert.equal(events[0].requestBody, 'x');
  });
});

describe('XMLHttpRequest', () => {
  test('one XHR object reused for two sends reports each once', async () => {
    const { win, events, ready } = makeWindow();
    installNetworkInterceptor(win); ready();
    const xhr = new win.XMLHttpRequest();
    xhr.open('GET', '/api/a'); xhr.send();
    await tick();
    xhr.open('POST', '/api/b'); xhr.setRequestHeader('Authorization', 'Bearer t'); xhr.setRequestHeader('X-Trace', '1'); xhr.send('{"b":1}');
    await tick();
    assert.deepEqual(events.map(e => `${e.method} ${e.url}`), ['GET https://shop.example.com/api/a', 'POST https://shop.example.com/api/b']);
    assert.equal(events[1].requestBody, '{"b":1}');
    assert.equal(events[1].requestHeaders.authorization, REDACTED);
    assert.equal(events[1].requestHeaders['x-trace'], '1');
  });
});

describe('helpers', () => {
  test('serializeRequestBody shapes', () => {
    assert.equal(serializeRequestBody(null), null);
    assert.equal(serializeRequestBody('raw'), 'raw');
    assert.equal(serializeRequestBody(new URLSearchParams('a=1&b=x y')), 'a=1&b=x+y');
    assert.equal(serializeRequestBody(new Uint8Array(3)), '[binary 3 bytes]');
    assert.equal(serializeRequestBody(new Blob(['abc'], { type: 'text/plain' })), '[text/plain 3 bytes]');
    assert.equal(serializeRequestBody({ a: 1 }), '{"a":1}');
  });
  test('redactHeaders keeps names, hides values', () => {
    assert.deepEqual(redactHeaders({ cookie: 'a', 'content-type': 'json' }), { cookie: REDACTED, 'content-type': 'json' });
  });
});
