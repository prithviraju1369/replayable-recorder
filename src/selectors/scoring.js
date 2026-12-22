// How likely a selector is to still point at the same element after the page changes.
// The chain is ordered by this, not by which strategy produced it: a positional path like
// //div/button[3] is unique today and silently wrong tomorrow, so it must come after
// anything that names the element or its surroundings.
import { looksGenerated, looksGeneratedClass, looksIndexed } from './landmarks.js';

const TEST_ATTR_RE = /@?(data-testid|data-qa|data-test|data-cy|data-automation-id)[=\]]/;

// `*[local-name(.)='path']` is how a foreign (SVG) element's tag is written in XPath (see
// xpathTag); for scoring it is the bare tag it stands for.
const FOREIGN_TAG_RE = /\*\[local-name\(\.\)='([A-Za-z][\w-]*)'\]/g;
const plainTags = (s) => String(s).replace(FOREIGN_TAG_RE, '$1');

// Classifies one predicate/step (or a whole CSS selector / chain part).
function classify(s) {
  if (/^\/html\//.test(s)) return 'absolute';
  if (/^text=/.test(s)) return 'text';
  if (/^[a-z][a-z0-9]*(-[a-z0-9]+)+(\[|$)/.test(s) && !/\s/.test(s)) return 'host';
  if (TEST_ATTR_RE.test(s)) return 'test-attr';
  if (/\/\/label\[|@aria-labelledby=|\]\/@for\]/.test(s)) return 'label';
  if (/^#|@id=/.test(s)) return 'id';
  if (/@aria-label=|@name=|@placeholder=|@title=|@alt=/.test(s)) return 'semantic';
  if (/normalize-space\(/.test(s)) return 'text';
  if (/@role=|@type=|@href=/.test(s)) return 'attribute';
  if (/^[a-z][a-z0-9-]*(\.[^.\s>+~\[\]:]+)+$/i.test(s)) return 'class';
  if (/^\(?\/\//.test(s) && !/\[@|\[\.|\[normalize|\[contains/.test(s)) return 'positional';
  if (/:nth-(child|of-type)\(/.test(s)) return 'positional';
  // A bare tag step: structure only on its own, but under a named landmark it is the most
  // durable selector there is (`//div[@data-testid='pwd']//input`).
  if (/^[a-z][a-z0-9-]*$/i.test(s) || s === '*') return 'tag';
  if (/^[a-z][a-z0-9-]*\[\d+\]$/i.test(s) || /^[a-z][a-z0-9-]*\/[a-z]/i.test(s)) return 'positional';
  return 'css';
}

// Splits an XPath into its top-level steps, at `//` and `/` alike (slashes inside brackets
// belong to a predicate). `//*[@id='x']/input` → ['*[@id='x']', 'input'].
function steps(xpath) {
  const out = []; let depth = 0, cur = '';
  for (let i = 0; i < xpath.length; i++) {
    const ch = xpath[i];
    if (ch === '[') depth++; else if (ch === ']') depth--;
    if (depth === 0 && ch === '/') { if (cur) out.push(cur); cur = ''; if (xpath[i + 1] === '/') i++; continue; }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out.filter(Boolean);
}

// The element's own kind: for an XPath, the last `//` step (the landmarks before it are
// scored separately as anchors).
export function selectorKind(selector) {
  const s = plainTags(selector).trim();
  if (s.includes(' >> ')) return classify(s.split(' >> ').at(-1).trim());
  if (/^\/html\//.test(s)) return 'absolute';
  if (!/^\(?\//.test(s)) return classify(s);
  const own = steps(s.replace(/^\((.*)\)\[\d+\]$/, '$1')).at(-1) || s;
  const kind = classify(own);
  // A label selector names the element through another node; keep that classification
  // even when the label step is the whole selector.
  if (kind === 'css' || kind === 'positional') { const whole = classify(s); if (whole === 'label') return 'label'; }
  return kind;
}

const BASE = { 'test-attr': 95, label: 84, id: 85, semantic: 76, text: 70, attribute: 56, host: 55, class: 50, css: 42, tag: 36, positional: 20, absolute: 1 };
const ANCHOR_BONUS = { 'test-attr': 12, id: 10, label: 8, semantic: 8, host: 7, text: 6, attribute: 4 };

export function scoreSelector(selector) {
  const s = plainTags(selector).trim();
  const kind = selectorKind(s);
  let score = BASE[kind] ?? 40;
  if (s.includes(' >> ')) {
    // A shadow chain: the inner part's kind, plus a bonus for each host that is named.
    const hosts = s.split(' >> ').slice(0, -1).map(h => h.trim());
    let bonus = 0;
    for (const h of hosts) bonus += ANCHOR_BONUS[classify(h)] || 0;
    score += Math.min(18, bonus);
  } else if (/^\(?\//.test(s) && kind !== 'absolute') {
    // Landmarks before the element's own step: a named region is worth a few points, two
    // named landmarks a few more; anonymous steps are a liability.
    const all = steps(s.replace(/^\((.*)\)\[\d+\]$/, '$1'));
    const anchors = all.slice(0, -1);
    let bonus = 0;
    for (const a of anchors) { const k = classify(a); bonus += ANCHOR_BONUS[k] || (k === 'positional' ? -6 : 0); }
    score += Math.min(18, bonus);
    // `/` steps inside a `//` segment are positional structure.
    const anonymous = (s.match(/(?<!\/)\/(?!\/)[a-z][a-z0-9-]*/gi) || []).length;
    score -= anonymous * 4;
  }
  // Every positional index is a bet on the page keeping its shape.
  const indices = (s.match(/\[\d+\]/g) || []).length + (s.match(/:nth-(child|of-type)\(\d+\)/g) || []).length;
  score -= indices * 12;
  // Values that look generated will not be there next time.
  const values = [...s.matchAll(/=(?:'([^']*)'|"([^"]*)")/g)].map(m => m[1] ?? m[2]);
  // A CSS id with its escapes undone (`#\:rd\:-email` is the id ":rd:-email").
  const idToken = s.match(/^#((?:\\.|[^\s.>+~\[\]:])+)/);
  if (idToken) values.push(idToken[1].replace(/\\(.)/g, '$1'));
  if (values.some(v => v && v.length >= 4 && looksGenerated(v) && !/\s/.test(v))) score -= 35;
  else if (values.some(v => v && looksIndexed(v))) score -= 20;
  // A caption with a number in it ("Cart (3)", "$20") changes with the data.
  if (/normalize-space\(\.\)=(?:'[^']*\d[^']*'|"[^"]*\d[^"]*")|text="[^"]*\d[^"]*"/.test(s)) score -= 10;
  if (!/^\(?\//.test(s) && [...s.replace(/\[[^\]]*\]|"[^"]*"/g, '').matchAll(/\.((?:\\.|[\w-])+)/g)].some(m => looksGeneratedClass(m[1].replace(/\\(.)/g, '$1')))) score -= 15;
  score -= Math.floor(s.length / 120) * 3;
  return Math.max(1, Math.min(100, score));
}

// Highest score first; equal scores keep generation order (earlier strategies first).
export function rankSelectors(selectors) {
  return selectors
    .map((selector, i) => ({ selector, i, score: scoreSelector(selector) }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map(x => x.selector);
}
