// The name test for an element in an XPath step. In an HTML document an unprefixed name
// (`//svg`, `/path[2]`) only matches HTML-namespace elements, so every XPath through an
// inline SVG (icons, charts) matched nothing and was dropped from the chain. Foreign
// elements are written `*[local-name(.)='svg']`, which matches in any namespace.
const HTML_NS = 'http://www.w3.org/1999/xhtml';
export function xpathTag(element) {
  const ns = element.namespaceURI;
  if (!ns || ns === HTML_NS) return element.tagName.toLowerCase();
  return `*[local-name(.)='${element.localName}']`;
}

// Returns an XPath 1.0 string literal for `value`, correctly quoted.
// XPath has no backslash escape — must switch quote style or use concat().
export function xpathLiteral(value) {
  if (value == null) return "''";
  const str = String(value);
  if (!str.includes("'")) return `'${str}'`;
  if (!str.includes('"')) return `"${str}"`;
  const parts = str.split("'").map(p => `'${p}'`).join(`, "'", `);
  return `concat(${parts})`;
}
