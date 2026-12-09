import { xpathLiteral, xpathTag } from './xpathUtils.js';

// Generates XPath selectors combining multiple attributes with `and`.
// e.g., //button[@data-testid='login' and @aria-label='Sign in']
export function generateCombinedXpath(element) {
  const tag = xpathTag(element);
  const conditions = [];

  const testAttrs = ['data-testid', 'data-qa', 'data-test', 'data-cy'];
  for (const attr of testAttrs) {
    const val = element.getAttribute(attr);
    if (val) conditions.push(`@${attr}=${xpathLiteral(val)}`);
  }

  const attrs = ['aria-label', 'role', 'name', 'type'];
  for (const attr of attrs) {
    const val = element.getAttribute(attr);
    if (val) conditions.push(`@${attr}=${xpathLiteral(val)}`);
  }

  const placeholder = element.getAttribute('placeholder');
  if (placeholder && placeholder.length < 50) {
    conditions.push(`@placeholder=${xpathLiteral(placeholder)}`);
  }

  if (conditions.length < 2) return null;

  const selected = conditions.slice(0, 3);
  return `//${tag}[${selected.join(' and ')}]`;
}
