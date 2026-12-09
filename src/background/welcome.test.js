import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { welcomeUrlFor, registerWelcome, WELCOME_URL } from './welcome.js';

const PROD = { locked: true, dev: false, dashboard: 'http://localhost:3000' };

describe('welcome page after install', () => {
  test('a first install of the production build opens the page', () => {
    assert.equal(welcomeUrlFor({ reason: 'install' }, PROD), 'http://localhost:3000/welcome');
    assert.equal(WELCOME_URL, 'http://localhost:3000/welcome');
    assert.equal(welcomeUrlFor({ reason: 'install' }, { ...PROD, dashboard: 'https://dash.example.test/' }), 'https://dash.example.test/welcome');
  });

  test('an update, a browser update or anything else opens nothing', () => {
    for (const reason of ['update', 'chrome_update', 'shared_module_update', undefined]) assert.equal(welcomeUrlFor({ reason }, PROD), null, String(reason));
    assert.equal(welcomeUrlFor(null, PROD), null);
  });

  test('a development (unlocked) build never opens the page', () => {
    assert.equal(welcomeUrlFor({ reason: 'install' }, { ...PROD, dev: true }), null);
    assert.equal(welcomeUrlFor({ reason: 'install' }, { ...PROD, locked: false }), null);
    // The unit tests themselves are an unlocked build with a local backend.
    assert.equal(welcomeUrlFor({ reason: 'install' }), null);
  });

  test('the listener opens one tab on install and none on update', () => {
    let listener; const opened = [];
    const chromeApi = { runtime: { onInstalled: { addListener: (fn) => { listener = fn; } } }, tabs: { create: (o) => { opened.push(o.url); return Promise.resolve(); } } };
    registerWelcome(chromeApi, PROD);
    listener({ reason: 'update', previousVersion: '1.0.2' });
    assert.deepEqual(opened, []);
    listener({ reason: 'install' });
    assert.deepEqual(opened, [WELCOME_URL]);
  });
  test('a second "install" in the same profile opens nothing', async () => {
    const opened = []; let listener; const kept = {};
    const api = { runtime: { onInstalled: { addListener: (fn) => { listener = fn; } } }, tabs: { create: async (t) => { opened.push(t.url); } },
      storage: { local: { get: async (k) => ({ [k]: kept[k] }), set: async (v) => { Object.assign(kept, v); } } } };
    registerWelcome(api, PROD);
    listener({ reason: 'install' }); await new Promise(r => setTimeout(r, 10));
    listener({ reason: 'install' }); await new Promise(r => setTimeout(r, 10));
    assert.deepEqual(opened, [WELCOME_URL]);
  });
});
