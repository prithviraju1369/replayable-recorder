// Client-side aggregator for network events forwarded by the background service worker.
// Anchors each event to the recording's current action sequence so that assertions
// can be replayed against the same relative point in the flow.

const MAX_STEPS = 2000;
const NOISE_PATTERNS = [
  /\/favicon\.ico$/i,
  /google-analytics\.com/i,
  /googletagmanager\.com/i,
  /\.hotjar\.com/i,
  /doubleclick\.net/i,
  /segment\.io/i,
  /amplitude\.com/i,
  /sentry\.io\/api\/\d+\/(envelope|store)/i,
];

class NetworkCaptureImpl {
  constructor() {
    this._events = [];
    this._trackedIds = new Set();
    this._listeners = new Set();
    this._ignoredPrefix = null;
    this._lastActionCapturedAt = 0;
    this._steps = []; // { ts, step } for every recorded step on this page, in arrival order
  }

  // Capture time (and running step count) of each recorded step. A request is anchored to
  // the last step captured before the request STARTED, not before its response arrived:
  // a slow response must not be attributed to a click the user made while waiting. The
  // anchor's capture time (`anchorCapturedAt`) orders the check strictly after that step,
  // even when both happened in the same millisecond.
  //
  // A step can be stamped EARLIER than the moment it is noted: typed text becomes one fill
  // when something else happens, stamped at its first keystroke. Requests the page sent
  // while the person typed (an autocomplete) were anchored before that fill existed, to
  // the step before it. They are moved to the new step here, exactly as `anchorFor` would
  // now answer for them. Returns the moved events as [{ id, anchorStep, anchorCapturedAt }]
  // so the caller can tell the service worker, whose buffer holds its own copies.
  noteActionCaptured(ts, step = null) {
    if (!ts) return [];
    this._lastActionCapturedAt = Math.max(this._lastActionCapturedAt, ts);
    this._steps.push({ ts, step });
    if (this._steps.length > MAX_STEPS) this._steps.splice(0, this._steps.length - MAX_STEPS);
    const moved = [];
    if (step == null) return moved;
    for (const e of this._events) {
      const started = e._rich ? e.ts : e.startedAt;
      if (!started || started < ts || (e.anchorCapturedAt || 0) > ts) continue;
      if (e.anchorStep === step && e.anchorCapturedAt === ts) continue;
      e.anchorStep = Math.max(1, step);
      e.anchorCapturedAt = ts;
      moved.push({ id: e.id, anchorStep: e.anchorStep, anchorCapturedAt: ts });
    }
    if (moved.length) this._notify();
    return moved;
  }

  // A step taken back with Undo. Its number is given to the next step recorded, so
  // requests it caused must not wait there to be listed under that later step: they go
  // back to the step before it, as if it had never been recorded. Returns the moved
  // events like noteActionCaptured.
  forgetStep(step) {
    if (step == null) return [];
    const gone = this._steps.filter(s => s.step === step);
    if (!gone.length) return [];
    this._steps = this._steps.filter(s => s.step !== step);
    const moved = [];
    for (const e of this._events) {
      if (e.anchorStep !== step) continue;
      const started = (e._rich ? e.ts : e.startedAt) || e.anchorCapturedAt || 0;
      const prev = this.anchorFor(started);
      e.anchorStep = Math.max(1, (prev && prev.step) || step - 1 || 1);
      e.anchorCapturedAt = prev ? prev.ts : null;
      moved.push({ id: e.id, anchorStep: e.anchorStep, anchorCapturedAt: e.anchorCapturedAt });
    }
    if (moved.length) this._notify();
    return moved;
  }

  // Capture time of the latest step on this page (0 when there is none): what a step that
  // must sort after "the step before it" adds 1 ms to.
  lastActionCapturedAt() { return this._lastActionCapturedAt || 0; }

  // The step recorded most recently before `startTs` (fills are stamped at the first
  // keystroke, so the list is not strictly sorted; scan it). Null when nothing precedes it.
  anchorFor(startTs) {
    if (!startTs || !this._steps.length) return null;
    let best = null;
    for (const s of this._steps) if (s.ts <= startTs && (!best || s.ts >= best.ts)) best = s;
    return best;
  }

  // The step a message that started at `startTs` belongs to. A message the page sent
  // BEFORE the first step was recorded (the page was already open when recording began)
  // belongs to opening the page, step 1: in a run step 1 opens the page and the message
  // is sent then. Its answer can arrive many steps later; it used to be listed under the
  // step that was current at that moment, and a check on it then looked for a message
  // "since step 5" that a run sends at step 1 (usability review, 2026-12-06: a check on
  // the practice shop's background traffic failed in every run). Null when this page has
  // no step history for that moment (a copy from an earlier page keeps its own anchor).
  stepFor(startTs) {
    const a = this.anchorFor(startTs);
    if (a || !startTs) return a;
    const first = this._steps.find(s => s.step === 1);
    return first || null;
  }

  _anchor(startTs, currentActionCount) {
    const a = this.stepFor(startTs);
    return {
      anchorStep: Math.max(1, (a && a.step) || currentActionCount || 1),
      anchorCapturedAt: a ? a.ts : (this._lastActionCapturedAt || null),
    };
  }

  // The extension's own sync traffic (PUT /api/sessions/… to the Replayable backend)
  // is not something the page sent; keep it out of the panel.
  setIgnoredPrefix(backendUrl) {
    this._ignoredPrefix = backendUrl ? `${String(backendUrl).replace(/\/$/, '')}/api/` : null;
  }

  _isNoise(url) {
    if (!url) return false;
    if (this._ignoredPrefix && url.startsWith(this._ignoredPrefix)) return true;
    return NOISE_PATTERNS.some(re => re.test(url));
  }

  // Basic event from the service worker's webRequest listener (no headers/bodies).
  // If the MAIN-world interceptor already reported the same request with full
  // details, this is only its completion echo: nothing to add.
  addFromRaw(raw, currentActionCount, currentPageUrl) {
    if (!raw?.url) return null;
    if (this._isNoise(raw.url)) return null;

    // webRequest reports completion; the service worker adds the start it saw in
    // onBeforeRequest when it has one. Anchor by the start.
    const startedAt = raw.startedAt || null;
    const event = {
      id: `${raw.requestId}-${raw.timeStamp || Date.now()}`,
      url: raw.url,
      method: (raw.method || 'GET').toUpperCase(),
      status: typeof raw.statusCode === 'number' ? raw.statusCode : 0,
      ts: raw.timeStamp || Date.now(),
      startedAt,
      pageUrl: currentPageUrl || null,
      error: raw.error || null,
      capturedAt: startedAt || Date.now(),
      ...this._anchor(startedAt, currentActionCount),
      _rich: false,
    };
    const rich = this._events.find(e => e._rich && !e._paired && sameRequest(e, event));
    if (rich) { rich._paired = true; return null; }
    this._events.push(event);
    this._notify();
    return event;
  }

  // Rich event from the MAIN-world interceptor (headers + bodies), arriving live.
  // Replaces the basic webRequest entry for the same request when one exists (keeping
  // its step anchor and tracked state), otherwise appends. Returns the stored event.
  upsertRich(raw, currentActionCount, currentPageUrl) {
    if (!raw?.url) return null;
    const rich = normalizeRich(raw, currentActionCount, currentPageUrl);
    // The interceptor stamps the request's start; anchor from it when this page has the
    // step history (a copy re-hydrated after navigation keeps the anchor it was given).
    const own = this.stepFor(rich.ts);
    if (own) { rich.anchorStep = Math.max(1, own.step || rich.anchorStep); rich.anchorCapturedAt = own.ts; }
    else if (rich.anchorCapturedAt == null) rich.anchorCapturedAt = this._lastActionCapturedAt || null;
    if (this._isNoise(rich.url)) return null;
    if (this._events.some(e => e.id === raw.id)) return null;
    const idx = this._events.findIndex(e => !e._rich && sameRequest(e, rich));
    if (idx !== -1) {
      const basic = this._events[idx];
      if (!own) { rich.anchorStep = basic.anchorStep; rich.anchorCapturedAt = basic.anchorCapturedAt ?? rich.anchorCapturedAt; }
      rich.pageUrl = basic.pageUrl || rich.pageUrl;
      rich._paired = true;
      if (this._trackedIds.has(basic.id)) { this._trackedIds.delete(basic.id); this._trackedIds.add(rich.id); }
      this._events[idx] = rich;
    } else {
      this._events.push(rich);
    }
    this._notify();
    return rich;
  }

  markTracked(id) {
    this._trackedIds.add(id);
    this._notify();
  }

  isTracked(id) {
    return this._trackedIds.has(id);
  }

  getEvents() {
    return this._events.map(e => ({ ...e, tracked: this._trackedIds.has(e.id) }));
  }

  count() {
    return this._events.length;
  }

  untrackedCount() {
    return this._events.filter(e => !this._trackedIds.has(e.id)).length;
  }

  clear() {
    this._events = [];
    this._trackedIds.clear();
    this._notify();
  }

  subscribe(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  // Merges a buffer of rich network events (already fully shaped) into _events.
  // Deduplicates by id, preserves _trackedIds, applies noise filter, notifies once.
  // The buffer can hold both the basic and the rich copy of one request (they come
  // from different sources with different ids), so merge by request, not only by id.
  loadFromBuffer(events) {
    if (!events || !events.length) return;
    const existingIds = new Set(this._events.map(e => e.id));
    let changed = 0;
    for (const raw of events) {
      if (this._isNoise(raw.url)) continue;
      if (existingIds.has(raw.id)) continue;
      const e = raw._rich || raw.responseHeaders || raw.requestHeaders ? normalizeRich(raw, raw.anchorStep, raw.pageUrl) : { ...raw, _rich: false };
      if (e._rich) {
        const idx = this._events.findIndex(x => !x._rich && sameRequest(x, e));
        if (idx !== -1) {
          const basic = this._events[idx];
          e.anchorStep = basic.anchorStep; e.pageUrl = basic.pageUrl || e.pageUrl; e._paired = true;
          if (this._trackedIds.has(basic.id)) { this._trackedIds.delete(basic.id); this._trackedIds.add(e.id); }
          this._events[idx] = e; existingIds.add(e.id); changed++;
          continue;
        }
      } else {
        const rich = this._events.find(x => x._rich && !x._paired && sameRequest(x, e));
        if (rich) { rich._paired = true; continue; }
      }
      this._events.push(e);
      existingIds.add(e.id);
      changed++;
    }
    if (changed > 0) this._notify();
  }

  _notify() {
    for (const l of this._listeners) l();
  }
}

// The interceptor stamps a request when it starts; webRequest reports when it completes.
// Same URL and method, started no earlier than a second before the completion report and
// finished within a minute of it, is the same request.
export function eventTime(e) { return e.ts ?? e.timeStamp ?? 0; }
export function sameRequest(a, b) {
  if (!a || !b || a.url !== b.url || (a.method || 'GET').toUpperCase() !== (b.method || 'GET').toUpperCase()) return false;
  const [rich, basic] = a._rich ? [a, b] : [b, a];
  const delta = eventTime(basic) - eventTime(rich);
  return delta >= -1000 && delta <= 60_000;
}

function absoluteUrl(url, base) {
  try { return new URL(url, base || undefined).href; } catch { return url; }
}

function normalizeRich(raw, currentActionCount, currentPageUrl) {
  return {
    ...raw,
    url: absoluteUrl(raw.url, raw.pageUrl || currentPageUrl),
    method: (raw.method || 'GET').toUpperCase(),
    status: typeof raw.status === 'number' ? raw.status : 0,
    ts: raw.ts ?? raw.timeStamp ?? Date.now(),
    anchorStep: Math.max(1, raw.anchorStep || currentActionCount || 1),
    pageUrl: raw.pageUrl || currentPageUrl || null,
    error: raw.error || null,
    _rich: true,
  };
}

const NetworkCapture = new NetworkCaptureImpl();
export default NetworkCapture;
export { NetworkCaptureImpl };

// Convert a URL to a sensible default glob pattern that isolates the path
// (drops query string, wildcards the host).
// Pattern the check matches on replay: the path with every segment that looks like an
// id (number, uuid, long hex/base64 token) replaced by `*`, so /api/orders/8213 recorded
// today still matches /api/orders/9007 tomorrow. Query strings are never part of it.
const ID_SEGMENT = /^(\d+|\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,}|[A-Za-z0-9_-]{24,})$/i;
// `withHost`: the pattern names the site too ("*://stats.example.net/collect*"), for a
// message to ANOTHER site than the tested one: that site is what tells it from a path of the
// same name on the tested site, and it does not change with the environment a test runs on.
export function urlToDefaultPattern(url, { withHost = false } = {}) {
  try {
    const u = new URL(url);
    const path = u.pathname.split('/').map(seg => (ID_SEGMENT.test(seg) ? '*' : seg)).join('/');
    if (withHost && u.host) return `*://${u.host}${path}*`;
    return `*${path}*`;
  } catch {
    return url;
  }
}

// The path pattern of a `wait-for-url` step: the pathname alone, id-like segments as `*`
// (the same wildcarding as above), no trailing slash. Origin, query and hash are not part
// of it, so the step holds on another environment's host.
export function urlToPathPattern(url) {
  try {
    const u = new URL(url);
    const path = u.pathname.split('/').map(seg => (ID_SEGMENT.test(seg) ? '*' : seg)).join('/');
    return path.length > 1 ? path.replace(/\/+$/, '') || '/' : '/';
  } catch {
    return String(url || '');
  }
}

// GraphQL calls all share one URL; the operation name is what tells them apart. Taken
// from the request body's `operationName`, or from the query text (`query Name {` /
// `mutation Name(`), or from the `operationName` query parameter on GET requests.
export function graphqlOperation(event) {
  if (!event) return null;
  const body = event.requestBody;
  if (typeof body === 'string' && body.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(body);
      const doc = Array.isArray(parsed) ? parsed[0] : parsed;
      if (doc && typeof doc === 'object') {
        if (typeof doc.operationName === 'string' && doc.operationName) return doc.operationName;
        if (typeof doc.query === 'string') { const m = doc.query.match(/^\s*(?:query|mutation|subscription)\s+([A-Za-z_][A-Za-z0-9_]*)/); if (m) return m[1]; }
      }
    } catch { /* not JSON */ }
  }
  try { const op = new URL(event.url).searchParams.get('operationName'); if (op) return op; } catch { /* unparsable */ }
  return null;
}
export function isGraphqlUrl(url) { try { return /\/graphql\/?$/i.test(new URL(url).pathname); } catch { return false; } }

export function shortPath(url) {
  try {
    const u = new URL(url);
    return u.pathname + (u.search ? '?…' : '');
  } catch {
    return url;
  }
}

export function shortHost(url) {
  try {
    const u = new URL(url);
    return u.host;
  } catch {
    return '';
  }
}

// Capture time for the check built from an event: the request's own time, but never
// earlier than the step recorded before it (plus 1 ms), so ordering keeps the check after
// its trigger.
export function checkCapturedAt(event) {
  const own = event.capturedAt ?? event.ts ?? Date.now();
  return event.anchorCapturedAt ? Math.max(own, event.anchorCapturedAt + 1) : own;
}
