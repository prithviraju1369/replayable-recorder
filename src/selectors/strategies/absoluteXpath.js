import { xpathTag } from './xpathUtils.js';

export function generateAbsoluteXpath(element) {
  const parts = [];
  let current = element;
  while (current && current !== document.documentElement) {
    const tag = xpathTag(current);
    const parent = current.parentElement;
    if (!parent) break;
    const siblings = Array.from(parent.children).filter(c => c.tagName === current.tagName);
    const index = siblings.indexOf(current) + 1;
    parts.unshift(`${tag}[${index}]`);
    current = parent;
  }
  return `/html/${parts.join('/')}`;
}
