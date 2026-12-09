import { test } from 'node:test';
import assert from 'node:assert/strict';
import { customHeadersFromRequest, isCustomHeaderName, mergeCaptured, mergeCapturedByHost } from './HeaderCapture.js';

const nav = (headers, type = 'main_frame') => ({ type, url: 'https://site.test/', requestHeaders: headers.map(([name, value]) => ({ name, value })) });

test('a header injected on a navigation is captured; standard and sensitive ones are not', () => {
  const found = customHeadersFromRequest(nav([
    ['Accept', 'text/html'], ['User-Agent', 'x'], ['Cookie', 'a=b'], ['Authorization', 'Bearer t'], ['Sec-Fetch-Mode', 'navigate'],
    ['X-Client-Data', 'chrome'], ['X-QA-Bypass', 'secret-1'], ['x-akamai-test', 'yes'],
  ]));
  assert.deepEqual(found, { 'X-QA-Bypass': 'secret-1', 'x-akamai-test': 'yes' });
});

test('only navigations count: page-made XHR headers are ignored', () => {
  assert.equal(customHeadersFromRequest(nav([['X-CSRF-Token', 'abc']], 'xmlhttprequest')), null);
  assert.equal(customHeadersFromRequest(nav([['X-Thing', 'v']], 'fetch')), null);
  assert.deepEqual(customHeadersFromRequest(nav([['X-Thing', 'v']], 'sub_frame')), { 'X-Thing': 'v' });
});

test('nothing custom returns null; merge keeps earlier headers and lets later values win', () => {
  assert.equal(customHeadersFromRequest(nav([['Accept', '*/*'], ['Referer', 'x']])), null);
  assert.deepEqual(mergeCaptured({ A: '1', B: '2' }, { B: '3', C: '4' }), { A: '1', B: '3', C: '4' });
  assert.deepEqual(mergeCaptured(undefined, null), {});
});

test('isCustomHeaderName', () => {
  assert.ok(isCustomHeaderName('X-QA-Bypass') && isCustomHeaderName('akamai-bot-bypass'));
  for (const n of ['Cookie', 'authorization', 'Proxy-Authorization', 'X-Forwarded-For', 'If-None-Match', 'sec-ch-ua', 'Accept', '', 'bad header']) assert.ok(!isCustomHeaderName(n), n);
});

test("Chrome's own x-browser-* headers are never captured, and captures are kept per site", () => {
  assert.equal(customHeadersFromRequest(nav([['X-Browser-Year', '2026'], ['X-Browser-Validation', 'abc'], ['X-Client-Data', 'x']])), null);
  const byHost = mergeCapturedByHost(mergeCapturedByHost({}, 'https://www.google.com/', { 'X-Thing': 'g' }), 'https://www.site.test/page', { 'X-QA-Bypass': 's' });
  assert.deepEqual(byHost, { 'www.google.com': { 'X-Thing': 'g' }, 'www.site.test': { 'X-QA-Bypass': 's' } });
});
