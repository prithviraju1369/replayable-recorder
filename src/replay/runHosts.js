// Where a recorded session will take the browser: the hosts of its steps' URLs, http(s)
// only. Shown to the user before a run in their own browser, and enforced while it runs.
export function hostOf(url) {
  try { const u = new URL(String(url)); return (u.protocol === 'http:' || u.protocol === 'https:') ? u.host : null; } catch { return null; }
}
export function runHosts(actions) {
  const out = new Set();
  for (const a of actions || []) {
    const h = hostOf(a.url); if (h) out.add(h);
    // An API step calls its own address (in its spec): the person agrees to that site too.
    if ((a.action_type ?? a.actionType) === 'api-call') {
      try { const spec = typeof a.value === 'string' ? JSON.parse(a.value) : a.value; const ah = hostOf(spec && spec.url); if (ah) out.add(ah); } catch { /* an unreadable spec fails as its own step */ }
    }
    // A step recorded inside a frame acts on the frame's site as well as the page's
    // (a payment form, an embedded widget): the person agrees to that site too.
    let chain = a.frame_chain ?? a.frameChain ?? null;
    if (typeof chain === 'string') { try { chain = JSON.parse(chain); } catch { chain = null; } }
    for (const hop of Array.isArray(chain) ? chain : []) { const fh = hostOf(hop && hop.url); if (fh) out.add(fh); }
  }
  return [...out].sort();
}
// May the run send the tab to this address? Web pages only, on a host the user agreed to.
export function mayNavigate(url, allowedHosts) {
  const h = hostOf(url);
  if (!h) return false;
  return !Array.isArray(allowedHosts) || allowedHosts.includes(h);
}
