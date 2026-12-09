import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import StorageService from './StorageService.js';

function mockChromeStorage() {
  const store = {};
  global.chrome = {
    storage: {
      local: {
        get(keys, cb) {
          const key = Array.isArray(keys) ? keys[0] : keys;
          cb({ [key]: store[key] });
        },
        set(obj, cb) { Object.assign(store, obj); cb(); },
        remove(keys, cb) { delete store[Array.isArray(keys) ? keys[0] : keys]; cb(); },
      },
    },
  };
  return store;
}

beforeEach(() => { mockChromeStorage(); });

test('getBackendApiKey: returns null when nothing is stored', async () => {
  const key = await StorageService.getBackendApiKey();
  assert.equal(key, null);
});

test('setBackendApiKey/getBackendApiKey: round-trips a stored value', async () => {
  await StorageService.setBackendApiKey('my-api-key');
  const key = await StorageService.getBackendApiKey();
  assert.equal(key, 'my-api-key');
});
