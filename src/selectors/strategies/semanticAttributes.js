import { xpathLiteral, xpathTag } from './xpathUtils.js';

const SEMANTIC_ATTRS = ['aria-label', 'name', 'placeholder', 'title', 'role'];

export function generateSemanticSelector(element) {
  for (const attr of SEMANTIC_ATTRS) {
    const value = element.getAttribute(attr);
    if (!value || value.length >= 100) continue;
    const tag = xpathTag(element);
    return [
      `[${attr}="${CSS.escape(value)}"]`,
      `//${tag}[@${attr}=${xpathLiteral(value)}]`,
    ];
  }
  return null;
}
