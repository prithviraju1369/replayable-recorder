// Which pages a recording can start on, and what to call them. The browser's own pages
// (chrome://, the new-tab page, the extension gallery) take no content script; Replayable's
// own pages are the tool, not the site under test.
import { dashboardOrigins } from './dashboardOrigin.js';

export const UNRECORDABLE_MESSAGE = "This page can't be recorded. Open your site in a tab first.";

// Hosts where Chrome refuses content scripts whatever the manifest says.
const STORE_HOSTS = new Set(['chromewebstore.google.com']);
const isStorePage = (u) => STORE_HOSTS.has(u.hostname) || (u.hostname === 'chrome.google.com' && u.pathname.startsWith('/webstore'));

// Replayable's own origins for a backend: the API, the dashboard the server named and the
// one derived for local development.
export function ownOrigins(backendUrl, dashboardUrl = null) {
  return [...dashboardOrigins(backendUrl, dashboardUrl)];
}

// → { ok, host, reason }: `host` is what the popup shows ("example.com"), `reason` one of
// 'browser-page' | 'store' | 'own' | null. Pure.
export function recordablePage(url, { own = [] } = {}) {
  let u;
  try { u = new URL(String(url || '')); } catch { return { ok: false, host: null, reason: 'browser-page' }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, host: null, reason: 'browser-page' };
  if (isStorePage(u)) return { ok: false, host: u.host, reason: 'store' };
  if (own.includes(u.origin)) return { ok: false, host: u.host, reason: 'own' };
  return { ok: true, host: u.host, reason: null };
}
