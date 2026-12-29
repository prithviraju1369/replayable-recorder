import { test } from 'node:test';
import assert from 'node:assert/strict';
import { knownTest, rememberTest, KNOWN_TESTS_KEY } from './knownTests.js';
import { originsToForget, startClean } from './startClean.js';

const memory = () => { const m = {}; return { m, get: async (keys) => Object.fromEntries(keys.map(k => [k, m[k]])), set: async (o) => { Object.assign(m, o); } }; };

test('a test is known with its sites, and only under the same sign-in', async () => {
  const s = memory();
  await rememberTest(s, 'token-of-the-first-person', 't1', { hosts: ['shop.com'], version: 'v1', clean: true });
  assert.deepEqual(await knownTest(s, 'token-of-the-first-person', 't1'), { hosts: ['shop.com'], version: 'v1', clean: true });
  assert.equal(await knownTest(s, 'token-of-the-first-person', 't2'), null);
  assert.equal(await knownTest(s, 'token-of-somebody-else', 't1'), null);
  assert.equal(await knownTest(s, null, 't1'), null);
});
test('the oldest are dropped', async () => {
  const s = memory();
  for (let i = 0; i < 205; i++) await rememberTest(s, 'one-and-the-same', `t${i}`, { hosts: [] }, i + 1);
  const kept = Object.keys(s.m[KNOWN_TESTS_KEY].tests);
  assert.equal(kept.length, 200); assert.ok(kept.includes('t204') && !kept.includes('t0'));
});

const answer = { sites: ['https://shop.com', 'https://pay.example'], clean: { origins: ['https://shop.com'] } };
const agreed = ['shop.com', 'pay.example'];
test('start clean forgets the tested site, never the dashboard or a site the person did not agree to', () => {
  assert.deepEqual(originsToForget(answer, ['https://localhost:3000'], agreed), ['https://shop.com']);
  assert.deepEqual(originsToForget(answer, ['https://shop.com'], agreed), []);
  assert.deepEqual(originsToForget(answer, [], ['pay.example']), [], 'the server’s answer moved after the person agreed');
  assert.deepEqual(originsToForget({ ...answer, clean: { origins: ['https://shop.com', 'https://mail.example'] } }, [], agreed), []);
  assert.deepEqual(originsToForget({ sites: ['https://shop.com'] }, [], agreed), []);
});
test('a run that cannot start clean says so instead of running', async () => {
  const calls = [], browsingData = { remove: async (...a) => { calls.push(a); } };
  const ask = (body) => ({ base: 'https://api.example', key: 'k', sessionId: 's', hosts: agreed, browsingData, fetchImpl: async () => ({ ok: true, json: async () => body }) });
  assert.deepEqual(await startClean(ask(answer)), ['https://shop.com']);
  assert.deepEqual(calls[0][0], { origins: ['https://shop.com'] });
  assert.ok(calls[0][1].cookies && calls[0][1].localStorage && !('history' in calls[0][1]) && !('passwords' in calls[0][1]));
  await assert.rejects(startClean(ask({ sites: [] })), /cannot start clean/);
  assert.equal(calls.length, 1);
});
