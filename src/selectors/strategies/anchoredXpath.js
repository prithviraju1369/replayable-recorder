// "Multi-tree" selectors: the element's own stable predicate, anchored under one or two
// ancestor landmarks (see ../landmarks.js). Several candidates come back, most specific
// first; the generator keeps the ones that resolve to exactly this element.
//
//   //section[@data-testid='cart']//tr[.//*[normalize-space(.)='Item A']]//button[normalize-space(.)='Remove']
//   //tr[.//*[normalize-space(.)='Item A']]//button[normalize-space(.)='Remove']
//   //form[@id='checkout']//input[@name='email']
import { xpathLiteral, xpathTag } from './xpathUtils.js';
import { collectLandmarks, looksGenerated, normText, TEST_ATTRS } from '../landmarks.js';

const OWN_TEXT_MAX = 60;
const MAX_CANDIDATES = 10;
const MAX_OWN_PREDICATES = 3;
const TEXTUAL = new Set(['BUTTON', 'A', 'LABEL', 'SPAN', 'LI', 'TD', 'TH', 'OPTION', 'SUMMARY', 'LEGEND', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'P', 'DIV', 'DT', 'DD']);

// The element's own predicates, best first: [{ predicate, kind, score }].
export function ownPredicates(element) {
  const out = [];
  for (const attr of TEST_ATTRS) {
    const v = element.getAttribute(attr);
    if (v && !looksGenerated(v)) out.push({ predicate: `@${attr}=${xpathLiteral(v)}`, kind: 'test-attr', score: 95 });
  }
  if (element.id && !looksGenerated(element.id)) out.push({ predicate: `@id=${xpathLiteral(element.id)}`, kind: 'id', score: 88 });
  const name = element.getAttribute('name');
  if (name && !looksGenerated(name)) out.push({ predicate: `@name=${xpathLiteral(name)}`, kind: 'name', score: 82 });
  const ariaLabel = element.getAttribute('aria-label');
  if (ariaLabel && ariaLabel.length < 80) out.push({ predicate: `@aria-label=${xpathLiteral(ariaLabel)}`, kind: 'aria-label', score: 80 });
  const placeholder = element.getAttribute('placeholder');
  if (placeholder && placeholder.length < 60) out.push({ predicate: `@placeholder=${xpathLiteral(placeholder)}`, kind: 'placeholder', score: 72 });
  const title = element.getAttribute('title');
  if (title && title.length < 60) out.push({ predicate: `@title=${xpathLiteral(title)}`, kind: 'title', score: 68 });
  if (TEXTUAL.has(element.tagName)) {
    const text = normText(element);
    if (text && text.length <= OWN_TEXT_MAX) out.push({ predicate: `normalize-space(.)=${xpathLiteral(text)}`, kind: 'text', score: 70 });
  }
  const role = element.getAttribute('role');
  const type = element.getAttribute('type');
  if (role && type) out.push({ predicate: `@role=${xpathLiteral(role)} and @type=${xpathLiteral(type)}`, kind: 'role-type', score: 55 });
  else if (type && /^(submit|reset|checkbox|radio|search|email|password|tel|url|number|file|date)$/.test(type)) out.push({ predicate: `@type=${xpathLiteral(type)}`, kind: 'type', score: 45 });
  else if (role) out.push({ predicate: `@role=${xpathLiteral(role)}`, kind: 'role', score: 45 });
  const alt = element.getAttribute('alt');
  if (alt && alt.length < 60) out.push({ predicate: `@alt=${xpathLiteral(alt)}`, kind: 'alt', score: 66 });
  const href = element.getAttribute('href');
  if (href && href !== '#' && !/^javascript:/i.test(href) && href.length < 120 && !/[?&](sid|token|session|ts|_)=/i.test(href)) out.push({ predicate: `@href=${xpathLiteral(href)}`, kind: 'href', score: 60 });
  return out.sort((a, b) => b.score - a.score);
}

export function generateAnchoredXpath(element) {
  const tag = xpathTag(element);
  const own = ownPredicates(element);
  const landmarks = collectLandmarks(element);
  if (landmarks.length === 0) return null;
  const candidates = [];
  const push = (xpath) => { if (!candidates.includes(xpath)) candidates.push(xpath); };

  // Element predicates to anchor: the best few, and always the bare tag as well. Under a
  // named container the bare tag is often the most durable selector there is
  // (`//div[@data-testid='sign-in-pwrd']//input` outlives every generated id and name).
  const preds = [...own.slice(0, MAX_OWN_PREDICATES).map(p => `${tag}[${p.predicate}]`), tag];
  // Landmark pairs: the nearest landmark under the strongest one outside it (a named
  // region beats an anonymous <table>), then each single landmark.
  const nearest = landmarks[0];
  const outer = landmarks.filter(l => l !== nearest && l.element.contains(nearest.element) && l.kind !== 'row-text').sort((a, b) => b.score - a.score)[0];
  const pairs = [];
  if (outer) pairs.push([outer, nearest]);
  for (const l of landmarks.slice(0, 3)) pairs.push([l]);
  // A row landmark on its own is meaningful; the most stable far landmark alone is too.
  const strongest = [...landmarks].sort((a, b) => b.score - a.score)[0];
  if (strongest && !pairs.some(p => p.length === 1 && p[0] === strongest)) pairs.push([strongest]);

  for (const pred of preds) {
    for (const pair of pairs) {
      push(`//${pair.map(l => l.step).join('//')}//${pred}`);
      if (candidates.length >= MAX_CANDIDATES) return candidates;
    }
  }
  return candidates;
}
