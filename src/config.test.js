import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveBackend, DEFAULT_BACKEND, BACKEND_LOCKED } from './config.js';

test('a development build honours the stored address and falls back to the default', () => {
  assert.equal(BACKEND_LOCKED, false, 'the unit tests run as a development build');
  assert.equal(resolveBackend('http://localhost:5001/'), 'http://localhost:5001');
  assert.equal(resolveBackend('https://qa.internal/api'), 'https://qa.internal');
  assert.equal(resolveBackend(null), DEFAULT_BACKEND);
  assert.equal(resolveBackend(''), DEFAULT_BACKEND);
});

test('a production build ignores whatever storage holds', () => {
  const prod = { locked: true, fallback: 'https://replay.example.test' };
  assert.equal(resolveBackend('http://localhost:5001', prod), 'https://replay.example.test');
  assert.equal(resolveBackend('https://evil.example', prod), 'https://replay.example.test');
  assert.equal(resolveBackend(null, prod), 'https://replay.example.test');
});
