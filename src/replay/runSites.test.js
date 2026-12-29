import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browserRunHosts, browserRunPlan } from './runSites.js';

const answers = (map) => { const asked = []; return { asked, fetchImpl: async (url) => { asked.push(url); const [status, body] = map(url); return { ok: status < 400, status, json: async () => body }; } }; };

test('the sites are the server\'s, for the environment and row chosen', async () => {
  const a = answers(() => [200, { ok: true, sites: ['https://staging.shop.test', 'https://login.test:8443'] }]);
  assert.deepEqual(await browserRunHosts({ base: 'https://a.test', key: 'k', sessionId: 's1', environmentId: 'e1', row: 'none', fetchImpl: a.fetchImpl }), ['login.test:8443', 'staging.shop.test']);
  assert.deepEqual(a.asked, ['https://a.test/api/sessions/s1/browser-options?environmentId=e1&row=none']);
});

test('an older server does not know the question: the recorded steps say it; any other refusal is told', async () => {
  const old = answers((url) => (/browser-options/.test(url) ? [404, {}] : [200, { actions: [{ url: 'https://shop.test/a' }] }]));
  assert.deepEqual(await browserRunHosts({ base: 'https://a.test', key: 'k', sessionId: 's1', fetchImpl: old.fetchImpl }), ['shop.test']);
  const no = answers(() => [422, { error: 'Step 2 uses a test that no longer exists.' }]);
  await assert.rejects(browserRunHosts({ base: 'https://a.test', key: 'k', sessionId: 's1', fetchImpl: no.fetchImpl }), /no longer exists/);
});

test('the plan of a run also says the mark of the steps and the site that can be forgotten', async () => {
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({ sites: ['https://shop.com'], version: 'v2', clean: { site: 'shop.com' } }) });
  assert.deepEqual(await browserRunPlan({ base: 'https://a.test', key: 'k', sessionId: 's1', fetchImpl }), { hosts: ['shop.com'], version: 'v2', othersEdit: true, clean: 'shop.com' });
});
