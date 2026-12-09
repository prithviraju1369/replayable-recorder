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
    if (m.visible.length === 0) return 'hidden';
    if (i === selectorIndex) return 'used';
    if (m.visible.includes(winner)) return 'agree';
    dissent++;
    return 'mismatch';
  });
  return { element: winner, selectorIndex, nth, votes: Math.round(best * 100) / 100, dissent, outcomes };
}
