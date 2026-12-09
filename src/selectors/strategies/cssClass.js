export function generateCssClassSelector(element) {
  // The attribute, not `className`: on SVG elements that is an SVGAnimatedString object.
  const className = element.getAttribute('class');
  if (!className) return null;
  const classes = className.split(/\s+/).filter(c => { if (!c) return false; if (/^[a-z]{1,3}[A-Z]/.test(c)) return false; if (/^_/.test(c) || /[0-9]{3,}/.test(c)) return false; return true; });
  if (classes.length === 0) return null;
  const tag = element.tagName.toLowerCase();
  const selector = `${tag}.${classes.slice(0, 3).map(c => CSS.escape(c)).join('.')}`;
  if (document.querySelectorAll(selector).length === 1) return selector;
  return null;
}
