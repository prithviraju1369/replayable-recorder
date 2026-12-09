import { xpathLiteral } from './xpathUtils.js';
import { normText } from '../landmarks.js';

// Text the user sees. `normalize-space(.)` reads the element's whole text, so a button
// whose caption sits in a <span> still matches (text() alone only saw direct text nodes).
const TEXTUAL_TAGS = new Set(['BUTTON', 'A', 'LABEL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'SPAN', 'LI', 'TD', 'TH', 'OPTION', 'SUMMARY', 'LEGEND', 'DT', 'P']);
const EXACT_MAX = 60;
const CONTAINS_MAX = 120;
const CONTAINS_PREFIX = 40;

export function generateTextContentSelector(element) {
  const role = element.getAttribute('role');
  const clickableRole = role && /^(button|link|tab|menuitem|option|checkbox|radio|switch|treeitem)$/.test(role);
  if (!TEXTUAL_TAGS.has(element.tagName) && !clickableRole) return null;
  const text = normText(element);
  if (!text || text.length > CONTAINS_MAX) return null;
  const tag = element.tagName.toLowerCase();
  const out = [];
  if (text.length <= EXACT_MAX) {
    out.push(`//${tag}[normalize-space(.)=${xpathLiteral(text)}]`);
    if (clickableRole) out.push(`//*[@role=${xpathLiteral(role)}][normalize-space(.)=${xpathLiteral(text)}]`);
    // Buttons and links are interchangeable in many UIs; match either by caption.
    if (tag === 'button' || tag === 'a') out.push(`//*[self::button or self::a or @role='button' or @role='link'][normalize-space(.)=${xpathLiteral(text)}]`);
  } else {
    out.push(`//${tag}[contains(normalize-space(.), ${xpathLiteral(text.slice(0, CONTAINS_PREFIX))})]`);
  }
  return out;
}
