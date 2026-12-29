// The page ↔ extension bridge (window.postMessage in the same window), the pure part.
//
// Two kinds of page may talk to the extension:
// - the dashboard (exact origin, services/dashboardOrigin.js): PING answers the
//   version, the features and whether the extension is signed in to this backend;
//   QA_CONNECT_START signs the extension in through the existing hand-off (the dashboard
//   approves the code with the signed-in person's session after an explicit click);
//   QA_RECORD_INTO {requestId, sessionId, afterSequence, startUrl?, testName, orgId?} starts
//   a recording whose steps are inserted into that test (the service worker checks the
//   origin again and that the test is in the recorder's workspace) and answers
//   QA_RECORD_INTO_RESULT {requestId, ok, error?};
//   QA_RUN_IN_BROWSER is handled in content/index.js (it needs the extension's own confirm).
// - the configured dashboard address (config.js, http://localhost:3000 by default; also its
//   127.0.0.1 spelling), and http://localhost:* in a development or unlocked build so a
//   page can be tried locally: PING answers presence only,
//   { version, site: true }. No account fact and no other message is honoured there.
// Any other page gets silence, so an arbitrary site cannot even detect the extension.
import { BACKEND_LOCKED, IS_DEV_BUILD, DEFAULT_BACKEND, DEFAULT_DASHBOARD, resolveBackend } from '../config.js';
import { dashboardOrigins } from './dashboardOrigin.js';

// Exact origins only (scheme + host + port): a host that merely contains the name is refused.
export const SITE_ORIGINS = [...dashboardOrigins(DEFAULT_DASHBOARD)];
export const DASHBOARD_FEATURES = ['replay-speed', 'connect', 'record-into', 'run-data', 'clean-start', 'open-site'];

const LOCALHOST = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
export function isSiteOrigin(origin, { dev = IS_DEV_BUILD || !BACKEND_LOCKED, site = SITE_ORIGINS } = {}) {
  const o = String(origin || '');
  if (site.includes(o)) return true;
  return !!dev && LOCALHOST.test(o);
}

// A user token is a JWT with an expiry; an organization API key (qa_org_…) has none. An
// expired token counts as signed out, otherwise the welcome page would believe the
// recorder is connected while the popup asks the person to sign in again.
export function tokenExpired(token, now = Date.now()) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return false;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary');
    const exp = Number(JSON.parse(json).exp);
    return Number.isFinite(exp) && exp * 1000 <= now;
  } catch { return false; }
}

const trim = (url) => String(url || '').trim().replace(/\/api\/?$|\/+$/, '');
// Whether the stored credential belongs to the backend this build talks to. A locked
// build ignores a stored backendUrl, so a token left by a development build for another
// server is not a sign-in here.
export function signedInFor({ backendUrl, backendApiKey } = {}, { locked = BACKEND_LOCKED, fallback = DEFAULT_BACKEND, now = Date.now() } = {}) {
  if (!backendApiKey || typeof backendApiKey !== 'string') return false;
  const tokenFor = trim(backendUrl) || trim(fallback);
  if (tokenFor !== resolveBackend(backendUrl, { locked, fallback })) return false;
  return !tokenExpired(backendApiKey, now);
}

const cleanId = (id) => (typeof id === 'string' && id.length <= 200) || (typeof id === 'number' && Number.isFinite(id)) ? id : null;

// What to post back for a bridge message, or null for silence. `undefined` means the
// message is not one this module handles (the caller may have its own handler).
// ctx: { alive(), isDashboard(): Promise<bool>, isSite(): bool, version(),
//        signedIn(): Promise<bool>, connect(): Promise<{ already?, code?, error? }>,
//        recordInto(request): Promise<{ ok, error? }> }
export async function bridgeReply(data, ctx) {
  const type = data && data.type;
  if (type === 'QA_EXTENSION_PING') {
    if (!ctx.alive()) return null;
    if (await ctx.isDashboard()) {
      return { type: 'QA_EXTENSION_PONG', version: ctx.version(), features: [...DASHBOARD_FEATURES], signedIn: !!(await ctx.signedIn().catch(() => false)) };
    }
    if (ctx.isSite()) return { type: 'QA_EXTENSION_PONG', version: ctx.version(), site: true };
    return null;
  }
  if (type === 'QA_CONNECT_START') {
    const requestId = cleanId(data.requestId);
    const reply = (payload) => ({ type: 'QA_CONNECT_RESULT', requestId, ...payload });
    if (!ctx.alive()) return reply({ error: ctx.orphanedMessage || 'The recorder was reloaded or updated. Reload this page and try again.' });
    // Not the dashboard (the product site included): silence, like any unknown page.
    if (!(await ctx.isDashboard())) return null;
    try {
      const r = await ctx.connect();
      if (!r || r.error) return reply({ error: String(r?.error || 'The recorder did not respond') });
      if (r.already) return reply({ already: true });
      if (!r.code) return reply({ error: 'The recorder could not start connecting' });
      return reply({ code: String(r.code) });
    } catch (err) {
      return reply({ error: String(err?.message || err) });
    }
  }
  if (type === 'QA_RECORD_INTO') {
    const requestId = cleanId(data.requestId);
    const reply = (payload) => ({ type: 'QA_RECORD_INTO_RESULT', requestId, ...payload });
    if (!ctx.alive()) return reply({ ok: false, error: ctx.orphanedMessage || 'The recorder was reloaded or updated. Reload this page and try again.' });
    if (!(await ctx.isDashboard())) return null;
    const request = recordIntoRequest(data);
    if (!request) return reply({ ok: false, error: 'The request did not name a test and a position in it' });
    try {
      const r = await ctx.recordInto(request);
      return r && r.ok ? reply({ ok: true }) : reply({ ok: false, error: String(r?.error || 'The recorder did not respond') });
    } catch (err) {
      return reply({ ok: false, error: String(err?.message || err) });
    }
  }
  // "Open my site" on the welcome page: the site in a new tab with the recorder's window open on it.
  if (type === 'QA_OPEN_SITE') {
    const reply = (payload) => ({ type: 'QA_OPEN_SITE_RESULT', requestId: cleanId(data.requestId), ...payload });
    if (!ctx.alive() || !(await ctx.isDashboard())) return null;
    const url = typeof data.url === 'string' && data.url.length <= 2048 && /^https?:\/\//i.test(data.url) ? data.url : null;
    if (!url || !ctx.openSite) return reply({ ok: false });
    return reply({ ok: !!(await ctx.openSite(url).catch(() => null))?.ok });
  }
  return undefined;
}

// The fields of QA_RECORD_INTO the service worker gets, checked and bounded; null when the
// test or the position is missing.
export function recordIntoRequest(data = {}) {
  const sessionId = typeof data.sessionId === 'string' && /^[\w-]{1,100}$/.test(data.sessionId) ? data.sessionId : null;
  const afterSequence = Number(data.afterSequence);
  if (!sessionId || !Number.isInteger(afterSequence) || afterSequence < 0) return null;
  const startUrl = typeof data.startUrl === 'string' && data.startUrl.length <= 2048 && /^https?:\/\//i.test(data.startUrl) ? data.startUrl : null;
  const testName = typeof data.testName === 'string' ? data.testName.trim().slice(0, 200) : '';
  const orgId = typeof data.orgId === 'string' && data.orgId.length <= 100 ? data.orgId : null;
  return { sessionId, afterSequence, startUrl, testName, orgId };
}
