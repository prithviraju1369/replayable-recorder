// Finding the frame a step was recorded in, for "Run in this browser". The rule is the
// runner's (runner/src/engine/frames.js; the block between the markers is the same text
// there, compared by mirrors.test.js):
//  1. the hop's selectors are resolved in the parent document like any element;
//  2. only when they have found no frame for FRAME_URL_GRACE_MS is the recorded address
//     used: the one child frame at exactly that address, else the one with the same
//     origin and path. Two candidates are not an answer;
//  3. this repeats until the step timeout, then the step fails with the reason.
export const FRAME_TIMEOUT_MS = 15000;
export const FRAME_URL_GRACE_MS = 3000; // = HEAL_GRACE_MS, as in the runner

// The step's frame chain, or null for a step on the page itself.
export function frameChainOf(action) {
  let chain = action?.frame_chain ?? null;
  if (typeof chain === 'string') { try { chain = JSON.parse(chain); } catch { return null; } }
  if (!Array.isArray(chain) || chain.length === 0) return null;
  return chain.filter(h => h && typeof h === 'object').map(h => ({
    selectors: (Array.isArray(h.selectors) ? h.selectors : []).filter(s => typeof s === 'string' && s.trim()).slice(0, 7),
    url: typeof h.url === 'string' && h.url ? h.url : null,
    name: typeof h.name === 'string' && h.name ? h.name : null,
  }));
}

// ── shared with the extension (src/replay/frameMatch.js keeps the same two functions) ──
// How well a frame's present address matches the recorded one: 2 = the same address
// (fragment ignored), 1 = same origin and path (the query differs: a session id, a
// cache-buster), 0 = another document.
export function frameUrlMatch(recorded, actual) {
  if (!recorded || !actual) return 0;
  const strip = (u) => String(u).split('#')[0];
  if (strip(recorded) === strip(actual)) return 2;
  try {
    const a = new URL(recorded), b = new URL(actual);
    return a.origin === b.origin && a.pathname === b.pathname ? 1 : 0;
  } catch { return 0; }
}
// The index of the one candidate address that matches, exact matches first; -1 when none
// or several do.
export function pickFrameByUrl(recorded, candidates) {
  for (const level of [2, 1]) {
    const hits = [];
    candidates.forEach((url, i) => { if (frameUrlMatch(recorded, url) >= level) hits.push(i); });
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) return -1;
  }
  return -1;
}
export function describeHop(hop, index, total) {
  const what = hop.name ? `"${hop.name}"` : hop.url ? hop.url.slice(0, 120) : (hop.selectors[0] || 'frame');
  return total > 1 ? `frame ${index + 1} of ${total} (${what})` : `the frame ${what}`;
}
export function frameNotFoundMessage(hop, index, total, timeoutMs) {
  return `This step was recorded inside a frame, and ${describeHop(hop, index, total)} was not found on the page within ${timeoutMs}ms`;
}
// ── end shared ──
