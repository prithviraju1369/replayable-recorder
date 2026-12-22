// MAIN-world network interceptor: patches fetch, XMLHttpRequest, navigator.sendBeacon and
// WebSocket on a window and sends one `QA_NETWORK_EVENT` (pageChannel.js) per request with headers and
// bodies. `networkInterceptor.js` (the bundle entry) installs it on `window`; tests install
// it on a jsdom window. It also carries the native-dialog hook (dialogInterceptor.js), which
// needs the same MAIN world, document_start timing and queue.
//
// Rules this module must keep:
// - Install once. The service worker registers the script at document_start and injects it
//   again after navigation; a second install must be a no-op or every request is reported
//   twice (and every body read twice).
// - Never hold the page's response. The event is posted when the body has been read in the
//   background; the page gets its Response as soon as the headers are in. Streaming bodies
//   (SSE, NDJSON, long-poll) are reported without a body instead of blocking forever.
// - Patch XHR on the prototype, not by replacing the constructor: replacing it dropped
//   XMLHttpRequest.DONE and friends and piled a new listener on every send().
// - Credentials are redacted here, before anything leaves the page.
import { truncateBody, generateEventId, headersToObject, redactHeaders, serializeRequestBody } from './networkInterceptorHelpers.js';
import { redactBodyText } from './bodyRedaction.js';
import { installDialogInterceptor } from './dialogInterceptor.js';
import { installDownloadCapture } from './downloadCapture.js';
import { installPageErrorCapture } from './pageErrorCapture.js';
import { hearPage, pageSender } from './pageChannel.js';

export const BODY_READ_TIMEOUT_MS = 8000;
export const BODY_READ_CAP_CHARS = 64 * 1024; // read a little past the 50 KB record cap, then stop
export const MAX_QUEUE = 200;
export const MAX_WS_FRAMES = 300;
const STREAMING_TYPES = /text\/event-stream|application\/x-ndjson|application\/stream\+json|multipart\/x-mixed-replace/i;

export function installNetworkInterceptor(win) {
  if (win.__qaNetworkInterceptor) return win.__qaNetworkInterceptor;
  const api = { installed: true, version: 2 };
  try { Object.defineProperty(win, '__qaNetworkInterceptor', { value: api, configurable: true, enumerable: false }); } catch { win.__qaNetworkInterceptor = api; }

  // The content script that receives the events attaches at document_idle; this runs at
  // document_start. Events are queued until it says it is listening, so the page's first
  // API calls keep their headers and bodies.
  let listenerReady = false;
  const queue = [];
  const send = pageSender(win);
  hearPage(win, (message) => {
    if (message.type !== 'QA_CS_READY') return;
    listenerReady = true;
    while (queue.length) send(queue.shift());
  });
  // One queue for everything this script reports (requests and native dialogs), so the
  // content script receives them in the order they happened.
  function post(message) {
    if (!listenerReady) { if (queue.length < MAX_QUEUE) queue.push(message); return; }
    send(message);
  }
  function emit(event) {
    // Pages fetch relative URLs; webRequest (and the runner's assertions) see absolute ones.
    try { event.url = new URL(event.url, win.location.href).href; } catch { /* keep as is */ }
    // Credentials in the bodies are replaced here, before anything leaves the page.
    if (typeof event.requestBody === 'string') event.requestBody = redactBodyText(event.requestBody);
    if (typeof event.responseBody === 'string') event.responseBody = redactBodyText(event.responseBody);
    post({ type: 'QA_NETWORK_EVENT', event });
  }
  api.emit = emit;

  // --- Native dialogs (alert / confirm / prompt): see dialogInterceptor.js ---
  installDialogInterceptor(win, (dialog) => post({ type: 'QA_DIALOG_EVENT', dialog }));
  // --- A file the page hands the browser through a link: see downloadCapture.js ---
  installDownloadCapture(win, (download) => post({ type: 'QA_DOWNLOAD_EVENT', download }));
  // --- Errors the page's scripts log, for "Page is healthy" checks: see pageErrorCapture.js ---
  installPageErrorCapture(win, (error) => post({ type: 'QA_PAGE_ERROR', error }));

  // --- Beacons (navigator.sendBeacon): fire-and-forget analytics/tracking posts ---
  const nav = win.navigator;
  if (nav && typeof nav.sendBeacon === 'function') {
    const _sendBeacon = nav.sendBeacon.bind(nav);
    nav.sendBeacon = function (url, data) {
      const ts = Date.now();
      const { text: requestBody, truncated: requestBodyTruncated } = truncateBody(serializeRequestBody(data));
      let queued = false;
      try { queued = _sendBeacon(url, data); } catch (err) { emit({ id: generateEventId('POST', String(url), ts), url: String(url), method: 'POST', status: 0, timeStamp: ts, capturedAt: ts, duration: 0, requestHeaders: {}, requestBody, requestBodyTruncated, responseHeaders: {}, responseBody: null, responseBodyTruncated: false, error: err && err.message || 'beacon failed', kind: 'beacon' }); throw err; }
      // A beacon has no readable response; status 0 with no error means "handed to the browser".
      emit({ id: generateEventId('POST', String(url), ts), url: String(url), method: 'POST', status: 0, timeStamp: ts, capturedAt: ts, duration: 0, requestHeaders: {}, requestBody, requestBodyTruncated, responseHeaders: {}, responseBody: null, responseBodyTruncated: false, error: queued ? null : 'beacon rejected', kind: 'beacon' });
      return queued;
    };
  }

  // --- WebSockets: every text frame sent or received becomes an event (method "WS") ---
  const _WebSocket = win.WebSocket;
  if (_WebSocket) {
    const Patched = function (url, protocols) {
      const ws = protocols === undefined ? new _WebSocket(url) : new _WebSocket(url, protocols);
      const wsUrl = String(url);
      let frames = 0;
      const frame = (direction, data) => {
        if (frames++ >= MAX_WS_FRAMES) return;
        const ts = Date.now();
        const text = typeof data === 'string' ? data : `[binary ${data?.byteLength ?? data?.size ?? '?'} bytes]`;
        const { text: body, truncated } = truncateBody(text);
        emit({ id: `${generateEventId('WS', wsUrl, ts)}-${frames}`, url: wsUrl, method: 'WS', status: 101, timeStamp: ts, capturedAt: ts, duration: 0,
          requestHeaders: {}, requestBody: direction === 'sent' ? body : null, requestBodyTruncated: direction === 'sent' && truncated,
          responseHeaders: {}, responseBody: direction === 'received' ? body : null, responseBodyTruncated: direction === 'received' && truncated,
          error: null, kind: 'websocket', direction });
      };
      const _send = ws.send;
      ws.send = function (data) { frame('sent', data); return _send.call(this, data); };
      ws.addEventListener('message', (ev) => frame('received', ev.data));
      return ws;
    };
    Patched.prototype = _WebSocket.prototype;
    for (const k of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) Patched[k] = _WebSocket[k];
    win.WebSocket = Patched;
  }

  // In case the content script attached first, let it answer.
  send({ type: 'QA_INTERCEPTOR_HELLO' });

  // --- fetch ---
  const _fetch = win.fetch;
  if (typeof _fetch === 'function') {
    win.fetch = function (input, init) {
      const isRequest = !!input && typeof input === 'object' && typeof input.url === 'string' && typeof input.method === 'string';
      const method = String((init && init.method) || (isRequest && input.method) || 'GET').toUpperCase();
      const url = typeof input === 'string' ? input : isRequest ? input.url : String(input);
      const ts = Date.now();
      const requestHeaders = redactHeaders(headersToObject((init && init.headers) || (isRequest ? input.headers : null)));
      // init.body wins; otherwise the Request object's own body, read from a clone so the
      // real one stays unread for the network. Read in parallel with the request itself.
      let bodyPromise;
      if (init && init.body != null) bodyPromise = Promise.resolve(serializeRequestBody(init.body));
      else if (isRequest && input.body && !input.bodyUsed && typeof input.clone === 'function') bodyPromise = Promise.resolve().then(() => input.clone().text()).catch(() => null);
      else bodyPromise = Promise.resolve(null);
      const base = { id: generateEventId(method, url, ts), url, method, timeStamp: ts, capturedAt: ts, requestHeaders };
      const self = this;

      return (async () => {
        let response;
        try {
          response = await _fetch.call(self, input, init);
        } catch (err) {
          const req = truncateBody(await bodyPromise);
          emit({ ...base, status: 0, duration: Date.now() - ts, requestBody: req.text, requestBodyTruncated: req.truncated, responseHeaders: {}, responseBody: null, responseBodyTruncated: false, error: (err && err.message) || 'fetch failed' });
          throw err;
        }
        const duration = Date.now() - ts; // time to headers, like the runner measures it
        const responseHeaders = redactHeaders(headersToObject(response.headers));
        // Hand the response back now; report once the body (if readable) is in.
        readResponseBody(response, responseHeaders).then(async (read) => {
          const req = truncateBody(await bodyPromise);
          const res = truncateBody(read.text);
          emit({ ...base, status: response.status, duration, requestBody: req.text, requestBodyTruncated: req.truncated, responseHeaders,
            responseBody: res.text, responseBodyTruncated: res.truncated || !!read.truncated,
            ...(read.streaming ? { responseBodyStreaming: true } : {}), error: null });
        }).catch(() => {});
        return response;
      })();
    };
  }

  // --- XMLHttpRequest (prototype patch; per-instance state in a WeakMap) ---
  const XHR = win.XMLHttpRequest;
  if (XHR && XHR.prototype) {
    const proto = XHR.prototype;
    const states = new WeakMap();
    const _open = proto.open, _setRequestHeader = proto.setRequestHeader, _send = proto.send;
    const stateOf = (xhr) => { let s = states.get(xhr); if (!s) { s = { listening: false, method: 'GET', url: '', requestHeaders: {}, requestBody: null, requestBodyTruncated: false, ts: 0, error: null }; states.set(xhr, s); } return s; };

    proto.open = function (m, u) {
      const s = stateOf(this);
      s.method = String(m || 'GET').toUpperCase();
      s.url = typeof u === 'string' ? u : String(u);
      s.requestHeaders = {}; s.requestBody = null; s.requestBodyTruncated = false; s.ts = 0; s.error = null;
      return _open.apply(this, arguments);
    };
    proto.setRequestHeader = function (name, value) {
      const s = stateOf(this);
      const k = String(name).toLowerCase();
      // Repeated setRequestHeader calls combine, as the browser does.
      s.requestHeaders[k] = s.requestHeaders[k] != null ? `${s.requestHeaders[k]}, ${value}` : String(value);
      return _setRequestHeader.apply(this, arguments);
    };
    proto.send = function (body) {
      const s = stateOf(this);
      s.ts = Date.now();
      s.error = null;
      const req = truncateBody(serializeRequestBody(body));
      s.requestBody = req.text; s.requestBodyTruncated = req.truncated;
      if (!s.listening) {
        s.listening = true;
        this.addEventListener('error', () => { stateOf(this).error = 'XHR network error'; });
        this.addEventListener('abort', () => { stateOf(this).error = 'XHR aborted'; });
        this.addEventListener('timeout', () => { stateOf(this).error = 'XHR timeout'; });
        this.addEventListener('loadend', () => {
          const st = stateOf(this);
          const responseHeaders = {};
          let raw = '';
          try { raw = this.getAllResponseHeaders() || ''; } catch { /* unavailable */ }
          raw.trim().split(/[\r\n]+/).forEach(line => {
            const idx = line.indexOf(': ');
            if (idx > 0) responseHeaders[line.slice(0, idx).toLowerCase()] = line.slice(idx + 2);
          });
          let respText = null;
          try {
            const type = this.responseType;
            if (!type || type === 'text') respText = this.responseText;
            else if (type === 'json') respText = this.response == null ? null : JSON.stringify(this.response);
            else if (type === 'document') respText = '[document response]';
            else respText = this.response ? `[${type} response${this.response.size != null ? ` ${this.response.size} bytes` : this.response.byteLength != null ? ` ${this.response.byteLength} bytes` : ''}]` : null;
          } catch { /* responseText throws for some responseTypes */ }
          const res = truncateBody(respText);
          let status = 0; try { status = this.status; } catch { /* detached */ }
          emit({ id: generateEventId(st.method, st.url, st.ts), url: st.url, method: st.method, status, timeStamp: st.ts, capturedAt: st.ts, duration: Date.now() - st.ts,
            requestHeaders: redactHeaders(st.requestHeaders), requestBody: st.requestBody, requestBodyTruncated: st.requestBodyTruncated,
            responseHeaders: redactHeaders(responseHeaders), responseBody: res.text, responseBodyTruncated: res.truncated, error: st.error });
        });
      }
      return _send.apply(this, arguments);
    };
  }

  return api;
}

// Reads a response body from a clone without ever blocking the page: streaming content
// types are skipped, reading stops past the record cap, and a body that has not finished
// after BODY_READ_TIMEOUT_MS is reported as streaming. Resolves { text, truncated?, streaming? }.
export function readResponseBody(response, headers, { timeoutMs = BODY_READ_TIMEOUT_MS, capChars = BODY_READ_CAP_CHARS } = {}) {
  const type = String(headers['content-type'] || '');
  if (STREAMING_TYPES.test(type)) return Promise.resolve({ text: null, streaming: true });
  if (!response.body) {
    // No body stream (204, opaque, or an environment without streams): text() is safe.
    return Promise.resolve().then(() => response.clone().text()).then(text => ({ text }), () => ({ text: null }));
  }
  let clone;
  try { clone = response.clone(); } catch { return Promise.resolve({ text: null }); }
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    let reader;
    try { reader = clone.body.getReader(); } catch { done({ text: null }); return; }
    const decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder() : null;
    let out = '';
    const timer = setTimeout(() => { reader.cancel().catch(() => {}); done({ text: out || null, streaming: true, truncated: out.length > 0 }); }, timeoutMs);
    (async () => {
      for (;;) {
        const { value, done: finished } = await reader.read();
        if (finished) break;
        out += decoder ? decoder.decode(value, { stream: true }) : String.fromCharCode.apply(null, value);
        if (out.length > capChars) { reader.cancel().catch(() => {}); clearTimeout(timer); done({ text: out, truncated: true }); return; }
      }
      if (decoder) out += decoder.decode();
      clearTimeout(timer);
      done({ text: out });
    })().catch(() => { clearTimeout(timer); done({ text: out || null }); });
  });
}
