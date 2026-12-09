const CAP = 50 * 1024;

export function truncateBody(text, cap = CAP) {
  if (!text) return { text: null, truncated: false };
  if (text.length <= cap) return { text, truncated: false };
  return { text: text.slice(0, cap), truncated: true };
}

export function generateEventId(method, url, ts) {
  return `${method}:${url}:${ts}`;
}

export function headersToObject(headers) {
  if (!headers) return {};
  const obj = {};
  if (typeof headers.forEach === 'function') {
    headers.forEach((value, name) => { obj[String(name).toLowerCase()] = value; });
  } else if (Array.isArray(headers)) {
    for (const pair of headers) if (pair && pair.length >= 2) obj[String(pair[0]).toLowerCase()] = pair[1];
  } else {
    for (const [k, v] of Object.entries(headers)) {
      obj[k.toLowerCase()] = v;
    }
  }
  return obj;
}

// Credentials never leave the page: they are replaced before an event is posted to the
// content script, so they are not in the service worker's storage buffer, the panel, a
// recorded rule or a run result. The runner applies the same list (networkCapture.js).
export const SENSITIVE_HEADERS = /^(authorization|proxy-authorization|cookie|cookie2|set-cookie|set-cookie2|x-api-key|api-key|apikey|x-auth-token|x-access-token|x-refresh-token|x-id-token|x-csrf-token|x-xsrf-token|csrf-token|x-amz-security-token|x-goog-api-key)$/i;
export const REDACTED = '«redacted»';

export function redactHeaders(headers) {
  if (!headers) return {};
  const out = {};
  for (const [k, v] of Object.entries(headers)) out[k] = SENSITIVE_HEADERS.test(k) ? REDACTED : v;
  return out;
}

// A request body as text, in the form the runner sees it (Playwright's postData()):
// strings as they are, URLSearchParams URL-encoded, FormData as one `name=value` line per
// field (files by name and size), binary payloads as a size descriptor. Realm-independent:
// FormData from a page and from a test harness are both recognised by their class tag.
export function serializeRequestBody(body) {
  if (body == null) return null;
  if (typeof body === 'string') return body;
  const tag = Object.prototype.toString.call(body).slice(8, -1);
  try {
    if (tag === 'URLSearchParams') return body.toString();
    if (tag === 'FormData') {
      const parts = [];
      for (const [k, v] of body.entries()) {
        parts.push(`${k}=${typeof v === 'string' ? v : `[file ${v && v.name ? v.name : ''} ${v && v.size != null ? v.size : '?'} bytes]`}`);
      }
      return parts.join('\n');
    }
    if (tag === 'Blob' || tag === 'File') return `[${body.type || 'blob'} ${body.size} bytes]`;
    if (tag === 'ArrayBuffer') return `[binary ${body.byteLength} bytes]`;
    if (ArrayBuffer.isView(body)) return `[binary ${body.byteLength} bytes]`;
    if (tag === 'ReadableStream') return '[stream]';
    if (tag === 'Document' || tag === 'XMLDocument' || tag === 'HTMLDocument') return '[document]';
    return JSON.stringify(body);
  } catch {
    try { return String(body); } catch { return null; }
  }
}
