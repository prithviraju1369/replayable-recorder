export function isInShadowDom(element) {
  let node = element;
  while (node) { if (node instanceof ShadowRoot) return true; node = node.parentNode; }
  return false;
}
export function getShadowPath(element) {
  const segments = [];
  let node = element;
  while (node && node !== document) {
    if (node instanceof ShadowRoot) { segments.unshift({ type: 'shadow', host: node.host.tagName.toLowerCase() }); node = node.host; }
    else if (node.parentNode) {
      const tag = node.tagName?.toLowerCase();
      if (tag) { const parent = node.parentNode; if (parent && !(parent instanceof ShadowRoot)) { const siblings = Array.from(parent.children).filter(c => c.tagName === node.tagName); segments.unshift({ type: 'element', tag, index: siblings.indexOf(node) + 1 }); } }
      node = node.parentNode;
    } else break;
  }
  return segments;
}
