// "Page is healthy…" checks (`assert-page-health`): things that are wrong with a page
// while every step on it still passes. Its scripts logged errors, an image did not load, a
// link leads nowhere, it took too long to load. One meaning in every place that evaluates
// them: the runner, the extension's in-browser replay and the recorder's live preview.
//
// WHOLE-FILE MIRROR: identical, byte for byte, to the extension's src/replay/pageHealth.js
// (runner/src/engine/mirrors.test.js compares them). Change both. No imports.
//
// The step has no locators (it is about the page). Its `value` is JSON:
//   { rules: [rule…] }
//   { kind: 'errors', known?: [text…] }        the page's scripts logged no error since it
//                                              loaded; an error holding a `known` text is
//                                              set aside (a third-party widget's own noise)
//   { kind: 'images' }                         no image failed to load
//   { kind: 'links', max? }                    no link of this page to the same site answers
//                                              with an error (asked with HEAD, never opened)
//   { kind: 'loadTime', maxMs, warnOnly? }     the page finished loading within
//   { kind: 'shownTime', maxMs, warnOnly? }    its main content was shown within (the
//                                              largest contentful paint)
// The two times depend on the computer and the network a run uses, so a miss only warns
// unless the rule says `warnOnly: false`.
//
// What is an "error": an exception nothing caught, a promise rejected with nothing
// handling it, and what the page's own scripts wrote with console.error. The browser's own
// console lines (a resource that did not load, a blocked request) are not errors of the
// page's scripts; a failed image or link is what the other rules look at.

export const HEALTH_RULE_KINDS = ['errors', 'images', 'links', 'loadTime', 'shownTime'];
export const HEALTH_MAX_LINKS = 40;         // links asked for at most, by default
export const HEALTH_LINKS_LIMIT = 100;      // never more than this, whatever the step says
export const HEALTH_LOAD_WAIT_MS = 10000;   // how long a check waits for the page to finish loading
export const HEALTH_FINDINGS = 20;          // findings kept per rule for the run page

// What the page shows about itself, read in the page. Self-contained and async (no
// outside names) so the runner can hand it to Playwright as is:
// `page.evaluate(readPageHealth, { images, links, maxLinks, times })`.
// → { images: [{ src, alt }], links: [{ url, text, status, reason? }], linksChecked,
//     linksLeftOut, times: { loadMs, shownMs } }
// Links: only links a person can see, to the same site (the same origin), each asked with
// HEAD: a link is never opened, and one that reads like signing out or removing something
// is not asked at all. An answer of 405 or 501 means the site does not answer HEAD: such a
// link is "not checked", not broken.
export async function readPageHealth(options) {
  const o = options || {};
  const clip = (s, n) => { const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
  const shown = (el) => {
    try {
      if (typeof el.checkVisibility === 'function') return el.checkVisibility({ checkVisibilityCSS: true });
      const cs = el.ownerDocument.defaultView.getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden';
    } catch (e) { return true; }
  };
  const out = { images: [], links: [], linksChecked: 0, linksLeftOut: 0, times: { loadMs: null, shownMs: null } };

  if (o.images) {
    for (const img of Array.from(document.images || [])) {
      const src = img.currentSrc || img.getAttribute('src') || '';
      if (!src) continue;                         // an <img> a script has not filled yet
      // Loaded and empty: the browser gave up on it. One still loading (lazy) is not broken.
      if (img.complete && img.naturalWidth === 0 && img.naturalHeight === 0 && shown(img)) {
        out.images.push({ src: clip(src, 300), alt: clip(img.getAttribute('alt') || '', 80) });
        if (out.images.length >= 50) break;
      }
    }
  }

  if (o.links) {
    const limit = Math.max(1, Math.min(100, Number(o.maxLinks) || 40));
    const location = document.location;        // the page's own address, wherever this runs
    const here = location.href.split('#')[0];
    const risky = /log[\s_-]?out|sign[\s_-]?out|sign[\s_-]?off|delete|remove|unsubscribe|destroy|cancel/i;
    const seen = new Set();
    const ask = [];
    for (const a of Array.from(document.querySelectorAll('a[href]'))) {
      let url;
      try { url = new URL(a.getAttribute('href'), location.href); } catch (e) { continue; }
      if (!/^https?:$/.test(url.protocol) || url.origin !== location.origin) continue;
      const bare = url.href.split('#')[0];
      if (bare === here || seen.has(bare) || !shown(a)) continue;
      seen.add(bare);
      const text = clip(a.innerText || a.textContent || a.getAttribute('aria-label') || '', 60);
      if (a.hasAttribute('download') || risky.test(url.pathname + url.search) || risky.test(text)) { out.linksLeftOut++; continue; }
      if (ask.length >= limit) { out.linksLeftOut++; continue; }
      ask.push({ url: bare, text });
    }
    const head = async (link) => {
      const control = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = setTimeout(() => { try { control && control.abort(); } catch (e) { /* gone */ } }, 6000);
      try {
        const res = await fetch(link.url, { method: 'HEAD', credentials: 'include', redirect: 'follow', cache: 'no-store', signal: control ? control.signal : undefined });
        if (res.status === 405 || res.status === 501) return null;      // the site does not answer HEAD
        out.linksChecked++;
        return res.status >= 400 ? { url: link.url, text: link.text, status: res.status } : null;
      } catch (e) {
        out.linksChecked++;
        return { url: link.url, text: link.text, status: 0, reason: e && e.name === 'AbortError' ? 'no answer in 6 s' : 'no answer' };
      } finally { clearTimeout(timer); }
    };
    // Six at a time: enough to be quick, few enough not to look like an attack.
    let next = 0;
    const worker = async () => { while (next < ask.length) { const link = ask[next++]; const bad = await head(link); if (bad) out.links.push(bad); } };
    await Promise.all([0, 1, 2, 3, 4, 5].map(worker));
  }

  if (o.times) {
    try {
      const nav = performance.getEntriesByType('navigation')[0];
      if (nav && nav.loadEventEnd > 0) out.times.loadMs = Math.round(nav.loadEventEnd - nav.startTime);
    } catch (e) { /* no navigation timing */ }
    out.times.shownMs = await new Promise((resolve) => {
      try {
        let last = null;
        const po = new PerformanceObserver((list) => { const entries = list.getEntries(); if (entries.length) last = entries[entries.length - 1]; });
        po.observe({ type: 'largest-contentful-paint', buffered: true });
        setTimeout(() => { try { po.disconnect(); } catch (e) { /* done */ } resolve(last ? Math.round(last.startTime) : null); }, 60);
      } catch (e) { resolve(null); }
    });
  }
  return out;
}

export function parseHealthSpec(value) {
  let spec = value;
  if (typeof value === 'string') {
    try { spec = JSON.parse(value); } catch (e) { throw new Error('The settings of this check cannot be read (its value is not valid JSON)'); }
  }
  if (!spec || !Array.isArray(spec.rules) || spec.rules.length === 0) throw new Error('This check has no rules');
  return spec;
}
// What readPageHealth needs from the spec.
export function healthReadOptions(spec) {
  const rules = (spec && spec.rules) || [];
  const links = rules.find(r => r && r.kind === 'links');
  const n = links ? Number(links.max) : NaN;
  return {
    images: rules.some(r => r && r.kind === 'images'),
    links: !!links,
    maxLinks: links ? Math.max(1, Math.min(HEALTH_LINKS_LIMIT, Number.isFinite(n) && n > 0 ? Math.floor(n) : HEALTH_MAX_LINKS)) : 0,
    times: rules.some(r => r && (r.kind === 'loadTime' || r.kind === 'shownTime')),
  };
}
export function needsErrors(spec) { return ((spec && spec.rules) || []).some(r => r && r.kind === 'errors'); }
// A time rule waits for the page to finish loading (its time is not known before).
export function needsLoad(spec) { return ((spec && spec.rules) || []).some(r => r && r.kind === 'loadTime'); }

const collapse = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const clipText = (s, n = 120) => { const t = collapse(s); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const seconds = (ms) => { const s = Math.round(Number(ms) / 100) / 10; return `${s} s`; };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// A link as a person reads it in a sentence: its path on the site.
const pathOf = (url) => { try { const u = new URL(url); return u.pathname + u.search; } catch (e) { return String(url || ''); } };

// One error as the engines report it: { kind: 'exception' | 'rejection' | 'console', text }.
// An error is known when it holds one of the rule's `known` texts (capital letters and
// spacing aside).
export function isKnownError(error, known) {
  const text = collapse(error && error.text).toLowerCase();
  return (known || []).some(k => { const needle = collapse(k).toLowerCase(); return needle !== '' && text.includes(needle); });
}
// The text an error is accepted as "known" by: its beginning, before any value a script
// appended to it. An object reads differently in each place that prints it ({code: 7} in
// the runner's console, {"code":7} in the page), and a known error must be recognised in
// both, so only the words in front of it are kept.
export function knownTextFor(text) {
  const t = collapse(text);
  const cut = t.search(/[{[]/);
  const head = (cut > 8 ? t.slice(0, cut) : t).replace(/[\s:,]+$/, '').trim();
  return head.length > 100 ? head.slice(0, 100).trim() : head;
}
// The same error logged twice (a render loop) is one finding with a count.
export function groupErrors(errors) {
  const groups = new Map();
  for (const e of errors || []) {
    const text = clipText(e && e.text, 300);
    if (!text) continue;
    const g = groups.get(text);
    if (g) g.count++; else groups.set(text, { text, kind: (e && e.kind) || 'console', count: 1 });
  }
  return [...groups.values()];
}

// One rule in words: "no errors on the page", "every image loaded", "no broken links",
// "loaded within 3 s", "main content shown within 2.5 s".
export function healthRuleWords(rule) {
  const r = rule || {};
  if (r.kind === 'errors') return (r.known || []).length ? `no errors on the page (${plural(r.known.length, 'known one', 'known ones')} set aside)` : 'no errors on the page';
  if (r.kind === 'images') return 'every image loaded';
  if (r.kind === 'links') return 'no broken links';
  if (r.kind === 'loadTime') return `loaded within ${seconds(r.maxMs)}`;
  if (r.kind === 'shownTime') return `main content shown within ${seconds(r.maxMs)}`;
  return 'unknown rule';
}

// Whether one rule holds, and what was there instead:
// { passed, warned?, actual, findings }. `facts`: { errors: [{ kind, text }], images, links,
// linksChecked, linksLeftOut, times } (the engine's errors and readPageHealth's answer).
export function evaluateHealthRule(rule, facts) {
  const r = rule || {};
  const f = facts || {};
  if (r.kind === 'errors') {
    const all = groupErrors(f.errors);
    const fresh = all.filter(e => !isKnownError(e, r.known));
    const known = all.length - fresh.length;
    if (fresh.length === 0) return { passed: true, actual: known ? `only ${plural(known, 'known error', 'known errors')}` : 'none were logged', findings: [] };
    const total = fresh.reduce((n, e) => n + e.count, 0);
    return { passed: false, actual: `${plural(total, 'error was', 'errors were')} logged: “${clipText(fresh[0].text, 140)}”${fresh.length > 1 ? `, and ${fresh.length - 1} more` : ''}`, findings: fresh.slice(0, HEALTH_FINDINGS) };
  }
  if (r.kind === 'images') {
    const bad = f.images || [];
    if (bad.length === 0) return { passed: true, actual: 'all of them loaded', findings: [] };
    return { passed: false, actual: `${plural(bad.length, 'image', 'images')} did not load: ${clipText(pathOf(bad[0].src), 100)}${bad.length > 1 ? `, and ${bad.length - 1} more` : ''}`, findings: bad.slice(0, HEALTH_FINDINGS) };
  }
  if (r.kind === 'links') {
    const bad = f.links || [];
    const asked = Number(f.linksChecked) || 0, leftOut = Number(f.linksLeftOut) || 0;
    const about = `${plural(asked, 'link', 'links')} asked${leftOut ? `, ${leftOut} left out` : ''}`;
    if (bad.length === 0) return { passed: true, actual: about, findings: [] };
    const first = bad[0];
    return { passed: false, actual: `${plural(bad.length, 'link is', 'links are')} broken: ${clipText(pathOf(first.url), 100)} (${first.status ? first.status : first.reason || 'no answer'})${bad.length > 1 ? `, and ${bad.length - 1} more` : ''}`, findings: bad.slice(0, HEALTH_FINDINGS) };
  }
  if (r.kind === 'loadTime' || r.kind === 'shownTime') {
    const ms = f.times ? (r.kind === 'loadTime' ? f.times.loadMs : f.times.shownMs) : null;
    const soft = r.warnOnly !== false;
    if (ms == null) return { passed: soft, ...(soft ? { warned: true } : {}), actual: r.kind === 'loadTime' ? 'the page had not finished loading' : 'the browser did not say when the main content was shown', findings: [] };
    const within = ms <= Number(r.maxMs);
    if (within) return { passed: true, actual: `it took ${seconds(ms)}`, findings: [] };
    return { passed: soft, ...(soft ? { warned: true } : {}), actual: `it took ${seconds(ms)}`, findings: [] };
  }
  return { passed: false, actual: 'this rule is not understood', findings: [] };
}

export function evaluateHealthRules(spec, facts) {
  return (spec.rules || []).map(rule => ({ rule, words: healthRuleWords(rule), ...evaluateHealthRule(rule, facts) }));
}

// What a missed rule reads like.
export function healthRuleFailure(rule, actual) {
  const r = rule || {};
  if (r.kind === 'errors') return actual;                                   // "2 errors were logged: “…”"
  if (r.kind === 'images') return actual;                                   // "1 image did not load: /a.png"
  if (r.kind === 'links') return actual;                                    // "1 link is broken: /old (404)"
  if (r.kind === 'loadTime') return `it should load within ${seconds(r.maxMs)} (${actual})`;
  if (r.kind === 'shownTime') return `its main content should be shown within ${seconds(r.maxMs)} (${actual})`;
  return `a rule could not be checked (${actual})`;
}
// The failure sentence: `The page: 2 errors were logged: “TypeError: x is undefined”; 1
// image did not load: /img/hero.png`.
export function healthFailureMessage(results) {
  const failed = (results || []).filter(r => !r.passed);
  return `The page: ${failed.map(r => healthRuleFailure(r.rule, r.actual)).join('; ')}`;
}
// A passing check that only warned (a time that was missed).
export function healthWarningMessage(results) {
  const warned = (results || []).filter(r => r.passed && r.warned);
  return warned.length ? `The page: ${warned.map(r => healthRuleFailure(r.rule, r.actual)).join('; ')} (warn only)` : null;
}
