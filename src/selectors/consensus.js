// Which element a chain of selectors is really about. Every selector is evaluated and
// each visible element it matches gets that selector's vote; the element with the most
// weighted votes wins. Weight falls with position in the chain (the chain is ordered by
// robustness), a selector that matches several elements votes with half weight for each,
// and a tie goes to the earliest selector. "First selector that matches anything visible"
// let one drifted selector pick the wrong element while six others agreed on the right one.
//
// `matches` is an array (one entry per selector, in chain order) of
//   { all: Element[] (every match, in document order), visible: Element[] } or null for
//   a selector that threw.
// Returns null when nothing visible matched, otherwise
//   { element, selectorIndex, nth (index in that selector's `all`), votes, dissent,
//     outcomes: per selector 'used' | 'agree' | 'mismatch' | 'hidden' | 'not-found' | 'invalid' }
//
// The runner has the same algorithm in runner/src/engine/locatorConsensus.js; change both.
export function chooseByConsensus(matches) {
  const n = matches.length;
  const scores = new Map(); // element → weighted votes
  const first = new Map();  // element → earliest selector index matching it
  for (let i = 0; i < n; i++) {
    const m = matches[i];
    if (!m || !m.visible || m.visible.length === 0) continue;
    const weight = (n - i) / (m.visible.length > 1 ? 2 : 1);
    for (const el of m.visible) {
      scores.set(el, (scores.get(el) || 0) + weight);
      if (!first.has(el)) first.set(el, i);
    }
  }
  if (scores.size === 0) return null;
  let winner = null, best = -1;
  for (const [el, score] of scores) {
    const fi = first.get(el);
    if (score > best || (score === best && fi < first.get(winner))) { winner = el; best = score; }
  }
  const selectorIndex = first.get(winner);
  const nth = Math.max(0, matches[selectorIndex].all.indexOf(winner));
  let dissent = 0;
  const outcomes = matches.map((m, i) => {
    if (!m) return 'invalid';
    if (m.all.length === 0) return 'not-found';
    if (m.visible.length === 0) return m.misfit ? 'mismatch' : 'hidden';
    if (i === selectorIndex) return 'used';
    if (m.visible.includes(winner)) return 'agree';
    dissent++;
    return 'mismatch';
  });
  return { element: winner, selectorIndex, nth, votes: Math.round(best * 100) / 100, dissent, outcomes };
}

// ── the words a check's element must have (wordsFit.js wordsOf) ──
// Leaves out what only looks like the thing, or stands where it stood, and reads otherwise.
// Kept whatever it reads: what a selector that names it finds alone. Text that is no
// control's caption is kept too when a class still finds it alone: a hotel's name in its
// place is data, "Save" on a button is what the button is.
const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
export const fitsWords = (el, words) => {
  const parts = words.parts;
  const reads = (text) => {
    const s = norm(text).toLowerCase();
    if (words.numbers) { const p = s.split(/\d[\d.,]*/); return p.length === parts.length && p.every((x, i) => x === parts[i]); }
    const last = parts[parts.length - 1];
    if (!s.startsWith(parts[0]) || !s.endsWith(last)) return false;
    let at = parts[0].length;
    for (const part of parts.slice(1, -1)) { const i = s.indexOf(part, at); if (i < 0) return false; at = i + part.length; }
    return parts.length === 1 ? s === parts[0] : at <= s.length - last.length;
  };
  return [el.textContent, el.innerText, /^(submit|button|reset)$/.test(el.type) && el.tagName === 'INPUT' ? el.value : ''].some(reads);
};
export const keepFitting = (matches, words) => {
  const caption = (el) => { const c = el.closest && el.closest('button, summary, label, input, [role="button"], [role="tab"], [role="menuitem"], [role="switch"]'); return !!c && norm(c.textContent) === norm(el.textContent); };
  const alone = (el, says) => matches.some((m, i) => m && m.all.length === 1 && m.all[0] === el && words.says[i] === says);
  // A step that acts (`words.acts`) refuses less, a button may be renamed: only what few of the
  // selectors find, none of them by a name, and which reads as something else altogether.
  const actsOn = (el) => {
    const by = matches.flatMap((m, i) => (m && m.visible.includes(el) ? [i] : []));
    if (by[0] === 0 || by.length * 2 > matches.filter(Boolean).length || by.some(i => words.says[i] === 'name')) return true;
    const text = norm(el.tagName === 'INPUT' ? el.value : el.innerText || el.textContent).toLowerCase(), was = norm(words.reads).toLowerCase();
    return !text || text.includes(was) || (/\p{L}{3}/u.test(text) && was.includes(text));
  };
  const keep = new Map();
  const kept = (el) => {
    if (!keep.has(el)) keep.set(el, words.acts ? actsOn(el) || fitsWords(el, words) : fitsWords(el, words) || alone(el, 'name') || (!words.always && !caption(el) && alone(el, 'look')));
    return keep.get(el);
  };
  let closest = null, most = 0;
  const left = matches.map(m => {
    if (!m) return null;
    const visible = m.visible.filter(kept);
    for (const el of m.visible) {
      if (kept(el)) continue;
      const n = matches.filter(o => o && o.visible.includes(el)).length;
      if (n > most && norm(el.textContent)) { most = n; closest = norm(el.textContent).slice(0, 200); }
    }
    return { all: m.all, visible, misfit: visible.length < m.visible.length };
  });
  return { matches: left, closest };
};
// ── end of the words ──
