// Form controls found through the text a person reads next to them: a <label for>, a
// wrapping <label>, aria-labelledby, or aria-describedby. These survive id and class
// churn because the visible label is part of the product.
import { xpathLiteral } from './xpathUtils.js';
import { normText } from '../landmarks.js';

const CONTROL_TAGS = new Set(['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON']);
const LABEL_MAX = 80;

export function generateLabelSelector(element) {
  if (!CONTROL_TAGS.has(element.tagName)) return null;
  const tag = element.tagName.toLowerCase();
  const out = [];

  // <label for="id">Email</label> … <input id="id">
  if (element.id) {
    const labels = Array.from(document.querySelectorAll('label[for]')).filter(l => l.getAttribute('for') === element.id);
    for (const label of labels) {
      const text = normText(label);
      if (!text || text.length > LABEL_MAX) continue;
      out.push(`//${tag}[@id=//label[normalize-space(.)=${xpathLiteral(text)}]/@for]`);
    }
  }
  // <label>Email <input></label>
  const wrapping = element.closest('label');
  if (wrapping) {
    const text = normText(wrapping);
    if (text && text.length <= LABEL_MAX) out.push(`//label[normalize-space(.)=${xpathLiteral(text)}]//${tag}`);
  }
  // aria-labelledby="idA idB"
  const labelledBy = element.getAttribute('aria-labelledby');
  if (labelledBy) {
    const first = labelledBy.split(/\s+/).map(id => document.getElementById(id)).find(Boolean);
    const text = first ? normText(first) : '';
    if (text && text.length <= LABEL_MAX) out.push(`//${tag}[@aria-labelledby=//*[normalize-space(.)=${xpathLiteral(text)}]/@id]`);
  }
  return out.length ? out : null;
}
