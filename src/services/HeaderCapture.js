// Picks out request headers that the user's browser adds on its own (a header-injecting
// extension, a corporate proxy, a policy) so a replay can send the same ones. Only page
// navigations are considered: page scripts cannot set headers on a top-level navigation,
// so anything non-standard there was added by the browser, not by the site.
const STANDARD = new Set([
  'accept', 'accept-encoding', 'accept-language', 'accept-charset', 'cache-control', 'connection',
  'content-length', 'content-type', 'cookie', 'dnt', 'host', 'origin', 'pragma', 'priority', 'purpose',
  'range', 'referer', 'te', 'upgrade-insecure-requests', 'user-agent', 'via', 'x-requested-with',
  'x-client-data', 'service-worker', 'save-data', 'device-memory', 'viewport-width', 'width', 'downlink', 'ect', 'rtt',
]);
// Chrome adds x-browser-* and x-client-data itself when talking to Google properties.
const NEVER = /^(authorization|proxy-authorization|cookie|cookie2|x-forwarded-.*|forwarded|x-real-ip|proxy-.*|x-browser-.*|x-client-data)$/i;
const NAV_TYPES = new Set(['main_frame', 'sub_frame']);
export const MAX_HEADERS = 20;

export function isCustomHeaderName(name) {
  const n = String(name || '').toLowerCase();
  if (!n || STANDARD.has(n) || NEVER.test(n)) return false;
  if (n.startsWith('sec-') || n.startsWith('if-') || n.startsWith('access-control-')) return false;
  return /^[a-z0-9-]+$/.test(n);
}

// `details` is a chrome.webRequest.onSendHeaders event. Returns { name: value } for the
// custom headers of a navigation request, or null when there is nothing to keep.
export function customHeadersFromRequest(details) {
  if (!details || !NAV_TYPES.has(details.type) || !Array.isArray(details.requestHeaders)) return null;
  const out = {};
  for (const h of details.requestHeaders) {
    if (!isCustomHeaderName(h.name)) continue;
    const value = typeof h.value === 'string' ? h.value : h.binaryValue ? '' : '';
    if (!value) continue;
    out[h.name] = value;
    if (Object.keys(out).length >= MAX_HEADERS) break;
  }
  return Object.keys(out).length ? out : null;
}

// Merges newly seen headers into the set captured so far (later values win).
export function mergeCaptured(current, found) {
  if (!found) return current || {};
  return { ...(current || {}), ...found };
}

export function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase(); } catch { return null; }
}

// Captured headers are kept per site: { 'www.example.com': { name: value } }, so a
// header seen on some other site visited mid-recording is never sent to this one.
export function mergeCapturedByHost(current, url, found) {
  const host = hostOf(url);
  if (!host || !found) return current || {};
  return { ...(current || {}), [host]: mergeCaptured(current?.[host], found) };
}
