import { test } from 'node:test';
import assert from 'node:assert/strict';
import { truncateBody, generateEventId, headersToObject } from './networkInterceptorHelpers.js';

test('truncateBody returns null for null input', () => {
  assert.deepEqual(truncateBody(null), { text: null, truncated: false });
});

test('truncateBody returns null for empty string input', () => {
  assert.deepEqual(truncateBody(''), { text: null, truncated: false });
});

test('truncateBody does not truncate body under cap', () => {
  assert.deepEqual(truncateBody('hello'), { text: 'hello', truncated: false });
});

test('truncateBody truncates at 50 KB and sets flag', () => {
  const body = 'x'.repeat(51 * 1024);
  const result = truncateBody(body);
  assert.equal(result.text.length, 50 * 1024);
  assert.equal(result.truncated, true);
});

test('truncateBody respects custom cap', () => {
  const result = truncateBody('abcde', 3);
  assert.equal(result.text, 'abc');
  assert.equal(result.truncated, true);
});

test('generateEventId combines method url timestamp', () => {
  assert.equal(generateEventId('POST', 'http://x/api', 12345), 'POST:http://x/api:12345');
});

test('headersToObject converts Headers instance to plain object', () => {
  // Simulate Headers with forEach
  const headers = { forEach: (fn) => { fn('application/json', 'content-type'); fn('Bearer abc', 'authorization'); } };
  const obj = headersToObject(headers);
  assert.equal(obj['content-type'], 'application/json');
  assert.equal(obj['authorization'], 'Bearer abc');
});

test('headersToObject converts plain object, lowercasing keys', () => {
  const obj = headersToObject({ 'Content-Type': 'text/html', 'X-Token': '123' });
  assert.equal(obj['content-type'], 'text/html');
  assert.equal(obj['x-token'], '123');
});

test('headersToObject returns empty object for null', () => {
  assert.deepEqual(headersToObject(null), {});
});
