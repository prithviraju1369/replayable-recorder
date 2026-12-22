import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { installPageErrorCapture, describeValue, errorText } from './pageErrorCapture.js';
import { installNetworkInterceptor } from './networkInterceptorCore.js';
import { hearPage, pageSender } from './pageChannel.js';

const page = () => new JSDOM('<!doctype html><body><img id="pic"></body>', { url: 'https://shop.test/', runScripts: 'outside-only' }).window;

test('values read as a console line shows them', () => {
  assert.equal(describeValue('text'), 'text');
  assert.equal(describeValue(7), '7');
  assert.equal(describeValue(null), 'null');
  assert.equal(describeValue(undefined), 'undefined');
  assert.equal(describeValue({ code: 7 }), '{"code":7}');
  assert.equal(describeValue(new TypeError('cart is undefined')), 'TypeError: cart is undefined');
  const loop = {}; loop.self = loop;
  assert.equal(typeof describeValue(loop), 'string', 'a value that cannot be written out still gives a line');
  assert.equal(errorText({ name: 'Error', message: 'Error: twice' }), 'Error: twice');
  assert.equal(errorText({ name: 'RangeError', message: '' }), 'RangeError');
});

test('console.error: reported as its values joined, and the page\'s own call still goes through unchanged', () => {
  const win = page();
  const seen = [];
  const calls = [];
  win.console.error = function error(...args) { calls.push(args); return 'native answer'; };
  const before = win.console.error;
  installPageErrorCapture(win, (e) => seen.push(e));
  assert.equal(win.console.error.name, 'error', 'the name is the native one');
  assert.equal(win.console.error.length, before.length);
  const answer = win.console.error('Widget failed to load', { code: 7 }, new Error('inner'));
  assert.equal(answer, 'native answer');
  assert.deepEqual(calls, [['Widget failed to load', { code: 7 }, calls[0][2]]]);
  assert.deepEqual(seen.map(e => e.kind), ['hearing', 'console'], 'it first says from when it listens');
  assert.equal(seen[0].late, false, 'put in place while the page was still loading: nothing was missed');
  seen.shift();
  assert.equal(seen.length, 1);
  assert.equal(seen[0].kind, 'console');
  assert.equal(seen[0].text, 'Widget failed to load {"code":7} Error: inner');
  assert.equal(typeof seen[0].at, 'number');
  // Installing twice changes nothing more.
  installPageErrorCapture(win, () => { throw new Error('a second listener'); });
  win.console.error('again');
  assert.equal(seen.length, 2);
});

test('an exception nothing caught and a rejection nothing handled are reported; a resource that did not load is not', () => {
  const win = page();
  const seen = [];
  installPageErrorCapture(win, (e) => seen.push(e));
  const err = new win.TypeError('cart is undefined');
  win.dispatchEvent(new win.ErrorEvent('error', { message: 'Uncaught TypeError: cart is undefined', error: err }));
  win.dispatchEvent(new win.ErrorEvent('error', { message: 'Uncaught SyntaxError: bad token' }));     // no error object (another origin's script)
  // An image that failed: an "error" event on the element, with no message.
  win.document.getElementById('pic').dispatchEvent(new win.Event('error'));
  const rejection = new win.Event('unhandledrejection');
  rejection.reason = new win.Error('profile request failed');
  win.dispatchEvent(rejection);
  const plain = new win.Event('unhandledrejection');
  plain.reason = 'timeout';
  win.dispatchEvent(plain);
  assert.deepEqual(seen.filter(e => e.kind !== 'hearing').map(e => [e.kind, e.text]), [
    ['exception', 'TypeError: cart is undefined'],
    ['exception', 'SyntaxError: bad token'],
    ['exception', 'Error: profile request failed'],
    ['exception', 'Unhandled rejection: timeout'],
  ]);
});

test('a failure in reporting never reaches the page', () => {
  const win = page();
  win.console.error = () => 'fine';
  installPageErrorCapture(win, () => { throw new Error('the relay is gone'); });
  assert.equal(win.console.error('x'), 'fine');
  assert.doesNotThrow(() => win.dispatchEvent(new win.ErrorEvent('error', { message: 'Uncaught Error: x', error: new win.Error('x') })));
});

test('the interceptor reports page errors through its queue, in order with everything else', () => {
  const win = page();
  const posted = [];
  hearPage(win, (message) => { posted.push(message); });
  win.console.error = () => {};
  installNetworkInterceptor(win);
  win.console.error('early error, before the content script listens');
  assert.equal(posted.some(m => m.type === 'QA_PAGE_ERROR'), false, 'held until the content script says it is ready');
  pageSender(win)({ type: 'QA_CS_READY' });
  const errors = posted.filter(m => m.type === 'QA_PAGE_ERROR' && m.error.kind !== 'hearing');
  assert.equal(errors.length, 1);
  assert.equal(errors[0].error.text, 'early error, before the content script listens');
  win.console.error('later');
  assert.equal(posted.filter(m => m.type === 'QA_PAGE_ERROR' && m.error.kind !== 'hearing').length, 2);
});

test('a page that logs an error for every message it hears gets none from us, so it cannot answer us for ever', async () => {
  const win = page();
  let heard = 0;
  win.console.error = () => {};
  installNetworkInterceptor(win);
  win.addEventListener('message', () => { heard++; win.console.error('Unexpected message source'); });
  const posted = [];
  hearPage(win, (m) => { if (m.type === 'QA_PAGE_ERROR' && m.error.kind === 'console') posted.push(m.error.text); });
  pageSender(win)({ type: 'QA_CS_READY' });
  win.console.error('one');
  await new Promise(r => setTimeout(r, 60));
  assert.deepEqual([heard, posted], [0, ['one']]);
});

test('the same line written again and again is reported a few times, another line still is', () => {
  const win = page(), seen = [];
  win.console.error = () => {};
  installPageErrorCapture(win, (e) => { if (e.kind === 'console') seen.push(e.text); });
  for (let i = 0; i < 5000; i++) win.console.error('loop');
  win.console.error('something else');
  assert.equal(seen.length, 21); assert.equal(seen.at(-1), 'something else');
});

test('put in place on a page that had already loaded, it says that what was logged before was not heard', () => {
  const win = page();
  Object.defineProperty(win.document, 'readyState', { value: 'complete', configurable: true });
  const seen = [];
  installPageErrorCapture(win, (e) => seen.push(e));
  assert.deepEqual(seen.map(e => [e.kind, e.late]), [['hearing', true]]);
});
