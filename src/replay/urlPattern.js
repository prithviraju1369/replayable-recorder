// MIRRORED FILE: byte-for-byte the same in replayable/runner/src/engine/ and
// replayable-recorder/src/replay/ (mirrors.test.js in both repos compares them
// when the sibling repo is checked out). Change both copies together.
// `wait-for-url` patterns: the recorder stores the pathname the previous step led to, with
// id-like segments as `*` (e.g. `/orders/*`). Matching is on the pathname only:
// `*` is exactly one path segment, a trailing slash is ignored, origin, query and hash are
// ignored.
function pathOf(urlOrPath) {
  const raw = String(urlOrPath ?? '').trim();
  if (!raw) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) { try { return new URL(raw).pathname; } catch { return null; } }
  return raw.split(/[?#]/)[0];
}
function segments(path) {
  return path.split('/').filter((s, i, all) => !(s === '' && (i === 0 || i === all.length - 1)));
}
const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

// The pattern a step waits for: its value, or (a step saved without one) the path of the
// URL it recorded.
export function urlPatternOf(action) {
  return pathOf(action?.value) || pathOf(action?.url) || null;
}

export function pathMatchesPattern(pattern, url) {
  const want = pathOf(pattern), have = pathOf(url);
  if (want == null || have == null) return false;
  const a = segments(want), b = segments(have);
  if (a.length !== b.length) return false;
  return a.every((seg, i) => seg === '*' ? b[i] !== '' : decode(seg) === decode(b[i]));
}

export const WAIT_FOR_URL_TIMEOUT_MS = 15000;
export function waitForUrlMessage(pattern, currentUrl) {
  return `Expected the previous step to lead to ${pattern}, but the page is on ${currentUrl}`;
}
