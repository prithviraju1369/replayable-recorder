import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDashboardOrigin } from './dashboardOrigin.js';

test('local development: the dashboard port only, not every localhost app', () => {
  assert.equal(isDashboardOrigin('http://localhost:3000', 'http://localhost:5001'), true);
  assert.equal(isDashboardOrigin('http://localhost:5001', 'http://localhost:5001'), true);
  assert.equal(isDashboardOrigin('http://localhost:8080', 'http://localhost:5001'), false);
  assert.equal(isDashboardOrigin('http://127.0.0.1:3000', 'http://localhost:5001'), true, 'same computer, other spelling');
  assert.equal(isDashboardOrigin('http://127.0.0.1:8080', 'http://localhost:5001'), false);
  assert.equal(isDashboardOrigin('http://localhost.evil.io:3000', 'http://localhost:5001'), false);
});
test('production: the named dashboard and the backend origin, never a sibling subdomain', () => {
  const backend = 'https://api.example.com', dash = 'https://app.example.com';
  assert.equal(isDashboardOrigin('https://app.example.com', backend, dash), true);
  assert.equal(isDashboardOrigin('https://api.example.com', backend, dash), true);
  assert.equal(isDashboardOrigin('https://evil.example.com', backend, dash), false);
  assert.equal(isDashboardOrigin('https://blog.example.com', backend, dash), false);
  assert.equal(isDashboardOrigin('http://app.example.com', backend, dash), false, 'scheme is part of the origin');
  assert.equal(isDashboardOrigin('https://app.example.com.evil.net', backend, dash), false);
  assert.equal(isDashboardOrigin('https://app.example.com', backend), false, 'not guessed when the server did not name it');
});
test('garbage in, nothing allowed', () => {
  assert.equal(isDashboardOrigin('null', 'not a url'), false);
  assert.equal(isDashboardOrigin('https://x.test', '', 'javascript:alert(1)'), false);
});
