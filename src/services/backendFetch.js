// All backend calls made from a page go through the service worker. A content script's
// own fetch runs under the host page's Content-Security-Policy, and sites with a strict
// `connect-src` (Wikipedia, many banks and shops) block it, which silently prevented
// sessions from starting there. The service worker fetches from the extension origin,
// which the page cannot restrict. Extension pages (popup) call fetch directly.
const IN_EXTENSION_PAGE = typeof location !== 'undefined' && location.protocol === 'chrome-extension:';
const HAS_RUNTIME = typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.sendMessage === 'function';

export function responseLike({ ok, status, statusText = '', text = '', headers = {} }) {
  return {
    ok, status, statusText, headers: { get: (n) => headers[String(n).toLowerCase()] ?? null },
    text: async () => text,
    json: async () => JSON.parse(text),
  };
}

export async function backendFetch(url, init = {}) {
  if (IN_EXTENSION_PAGE || !HAS_RUNTIME) return fetch(url, init);
  const payload = {
    type: 'BACKEND_FETCH',
    url,
    method: init.method || 'GET',
    headers: init.headers || {},
    body: init.body == null ? null : (typeof init.body === 'string' ? init.body : JSON.stringify(init.body)),
    keepalive: !!init.keepalive,
    // The page-unload batch: the service worker (which outlives the page) removes the
    // confirmed actions from the stored `pendingActions` copy. See SyncService.flushSync.
    ...(init.confirmsPending ? { confirmsPending: true } : {}),
  };
  const r = await chrome.runtime.sendMessage(payload);
  if (!r || r.error) throw new TypeError(`Failed to fetch: ${r?.error || 'no response from the service worker'}`);
  return responseLike(r);
}

// Service-worker side: performs the request and returns a serialisable summary.
export async function performBackendFetch({ url, method = 'GET', headers = {}, body = null, keepalive = false }) {
  const res = await fetch(url, { method, headers, body: body ?? undefined, keepalive });
  const text = await res.text().catch(() => '');
  const out = {};
  res.headers.forEach((v, k) => { out[k] = v; });
  return { ok: res.ok, status: res.status, statusText: res.statusText, text, headers: out };
}
