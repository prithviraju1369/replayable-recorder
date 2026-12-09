import { xpathTag } from './xpathUtils.js';

export function generateRelativeXpath(element) {
  const tag = xpathTag(element);
  const parent = element.parentElement;
  if (!parent) return null;
  const siblings = Array.from(parent.children).filter(c => c.tagName === element.tagName);
  const index = siblings.indexOf(element) + 1;
  if (parent.id) return `//*[@id="${parent.id}"]/${tag}${siblings.length > 1 ? `[${index}]` : ''}`;
  const parentRole = parent.getAttribute('role');
  if (parentRole) return `//${xpathTag(parent)}[@role="${parentRole}"]/${tag}${siblings.length > 1 ? `[${index}]` : ''}`;
  return `//${xpathTag(parent)}/${tag}[${index}]`;
}
