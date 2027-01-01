import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { addresses } = createRequire(import.meta.url)('../scripts/addresses.cjs');

test('the addresses of a build: this computer, one server for both, or two addresses', () => {
  assert.deepEqual(addresses({}), { api: 'http://localhost:5001', dashboard: 'http://localhost:3000' });
  assert.deepEqual(addresses({ REPLAY_API_URL: 'https://qa.example.com/api/' }), { api: 'https://qa.example.com', dashboard: 'https://qa.example.com' });
  assert.deepEqual(addresses({ REPLAY_API_URL: 'http://build-box:5001' }), { api: 'http://build-box:5001', dashboard: 'http://build-box:3000' });
  assert.deepEqual(addresses({ REPLAY_API_URL: 'https://api.example.com', REPLAY_DASHBOARD_URL: 'https://qa.example.com/' }), { api: 'https://api.example.com', dashboard: 'https://qa.example.com' });
});
