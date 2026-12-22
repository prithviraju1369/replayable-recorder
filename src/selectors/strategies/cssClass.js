import { writtenClasses } from '../landmarks.js';

export function generateCssClassSelector(element) {
  // Names a site's build makes up are left out: they are gone with its next release.
  const classes = writtenClasses(element);
  if (classes.length === 0) return null;
  const tag = element.tagName.toLowerCase();
  const selector = `${tag}.${classes.slice(0, 3).map(c => CSS.escape(c)).join('.')}`;
  if (document.querySelectorAll(selector).length === 1) return selector;
  return null;
}
