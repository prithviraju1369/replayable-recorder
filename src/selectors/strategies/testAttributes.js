import { xpathLiteral, xpathTag } from './xpathUtils.js';

const TEST_ATTRS = ['data-testid', 'data-qa', 'data-test', 'data-cy', 'data-automation-id'];

export function generateTestAttributeSelector(element) {
  for (const attr of TEST_ATTRS) {
    const value = element.getAttribute(attr);
    if (!value) continue;
    const tag = xpathTag(element);
    return [
      `[${attr}="${value}"]`,
      `//${tag}[@${attr}=${xpathLiteral(value)}]`,
    ];
  }
  return null;
}
