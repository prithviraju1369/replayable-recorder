import { xpathLiteral, xpathTag } from './xpathUtils.js';

export function generateIdSelector(element) {
  if (!element.id) return null;
  if (/^[a-f0-9]{8,}$/i.test(element.id)) return null;
  if (/^\d+$/.test(element.id)) return null;
  if (/^(ember|react|ng-|_)[0-9]/.test(element.id)) return null;
  const tag = xpathTag(element);
  return [
    `#${CSS.escape(element.id)}`,
    `//${tag}[@id=${xpathLiteral(element.id)}]`,
  ];
}
