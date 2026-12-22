// Where a run in this browser will go with the environment and the row of data chosen, asked of the
// server before anything opens (GET /api/sessions/:id/browser-options, `sites`): an environment may move
// the test to another address, and a test it uses may open a site of its own. The recorded steps alone
// do not say either. The run itself is still held to these sites (BrowserRunner start).
import { runHosts } from './runHosts.js';

export async function browserRunHosts({ base, key, sessionId, environmentId = null, row = null, fetchImpl = fetch }) {
  const get = async (path) => {
    const res = await fetchImpl(`${base}/api/sessions/${encodeURIComponent(sessionId)}${path}`, { headers: { Authorization: `Bearer ${key}` }, cache: 'no-store' });
    return { res, data: await res.json().catch(() => ({})) };
  };
  const asked = new URLSearchParams({ ...(environmentId ? { environmentId } : {}), ...(row ? { row } : {}) }).toString();
  const { res, data } = await get(`/browser-options${asked ? `?${asked}` : ''}`);
  if (res.ok && Array.isArray(data.sites)) return runHosts(data.sites.map(url => ({ url })));
  if (res.status !== 404) throw new Error(data.error || `Could not load the test (${res.status})`);
  // A server from before this question: the sites of the recorded steps.
  const test = await get('');
  if (!test.res.ok) throw new Error(test.data.error || `Could not load the test (${test.res.status})`);
  return runHosts(test.data.actions || test.data.session?.actions || []);
}
