/**
 * Enhanced JSON export — extracts comprehensive element data for test automation.
 * Includes XPath generation, DOM properties, Figma properties, and parent-child relationships.
 */

export function generateFullXPath(element) {
  if (!element || element === document) return '';
  if (element.id) return `//*[@id="${element.id}"]`;

  const parts = [];
  let current = element;
  while (current && current !== document.documentElement) {
    const tag = current.tagName.toLowerCase();
    const parent = current.parentElement;
    if (!parent) break;
    const siblings = Array.from(parent.children).filter(c => c.tagName === current.tagName);
    const index = siblings.indexOf(current) + 1;
    parts.unshift(`${tag}[${index}]`);
    current = parent;
  }
  return `/html/${parts.join('/')}`;
}

export function generateTreeSelector(element) {
  if (!element) return '';
  const parts = [];
  let current = element;
  while (current && current !== document.body && current !== document.documentElement) {
    const tag = current.tagName.toLowerCase();
    const parent = current.parentElement;
    if (!parent) break;
    const index = Array.from(parent.children).indexOf(current) + 1;
    parts.unshift(`${tag}:nth-child(${index})`);
    current = parent;
  }
  return parts.join(' > ');
}

export function extractElementXPaths(element) {
  return {
    fullXPath: generateFullXPath(element),
    treeSelector: generateTreeSelector(element),
    cssSelector: generateCssSelector(element),
    id: element.id || null,
    className: element.className && typeof element.className === 'string' ? element.className : null,
    dataAttributes: extractDataAttributes(element),
  };
}

function generateCssSelector(element) {
  if (element.id) return `#${CSS.escape(element.id)}`;

  const tag = element.tagName.toLowerCase();
  const classes = element.className && typeof element.className === 'string'
    ? element.className.split(/\s+/).filter(Boolean).slice(0, 3)
    : [];

  if (classes.length > 0) {
    const selector = `${tag}.${classes.map(c => CSS.escape(c)).join('.')}`;
    if (document.querySelectorAll(selector).length === 1) return selector;
  }

  // Fallback to nth-child
  const parent = element.parentElement;
  if (parent) {
    const index = Array.from(parent.children).indexOf(element) + 1;
    return `${tag}:nth-child(${index})`;
  }
  return tag;
}

function extractDataAttributes(element) {
  const data = {};
  for (const attr of element.attributes) {
    if (attr.name.startsWith('data-')) {
      data[attr.name] = attr.value;
    }
  }
  return data;
}

export function extractDomProperties(element) {
  const computed = window.getComputedStyle(element);
  const rect = element.getBoundingClientRect();

  return {
    tagName: element.tagName.toLowerCase(),
    textContent: element.textContent?.trim().substring(0, 200) || null,
    dimensions: {
      width: rect.width,
      height: rect.height,
    },
    padding: {
      top: parseFloat(computed.paddingTop),
      right: parseFloat(computed.paddingRight),
      bottom: parseFloat(computed.paddingBottom),
      left: parseFloat(computed.paddingLeft),
    },
    margin: {
      top: parseFloat(computed.marginTop),
      right: parseFloat(computed.marginRight),
      bottom: parseFloat(computed.marginBottom),
      left: parseFloat(computed.marginLeft),
    },
    typography: {
      fontSize: parseFloat(computed.fontSize),
      fontWeight: computed.fontWeight,
      fontFamily: computed.fontFamily.split(',')[0].replace(/['"]/g, '').trim(),
      fontStyle: computed.fontStyle,
      lineHeight: parseFloat(computed.lineHeight),
      letterSpacing: parseFloat(computed.letterSpacing) || 0,
      textAlign: computed.textAlign,
      textDecoration: computed.textDecorationLine || computed.textDecoration,
      textTransform: computed.textTransform,
    },
    colors: {
      color: computed.color,
      backgroundColor: computed.backgroundColor,
    },
    border: {
      width: parseFloat(computed.borderWidth),
      color: computed.borderColor,
      radius: parseFloat(computed.borderRadius),
    },
    opacity: parseFloat(computed.opacity),
    gap: parseFloat(computed.gap) || 0,
    position: {
      top: rect.top + window.scrollY,
      left: rect.left + window.scrollX,
    },
  };
}

export function buildEnhancedExport(taggedElements) {
  const elements = [];
  const parentChildMap = new Map();

  for (const item of taggedElements) {
    const el = item.element;
    const xpaths = extractElementXPaths(el);
    const domProps = extractDomProperties(el);

    const entry = {
      figmaNodeId: item.figmaNodeId,
      figmaName: item.figmaName || null,
      selectors: xpaths,
      domProperties: domProps,
      figmaProperties: item.figmaStyles || null,
      children: [],
      parentFigmaNodeId: null,
    };

    elements.push(entry);

    // Detect parent-child relationships among tagged elements
    for (const other of taggedElements) {
      if (other === item) continue;
      if (el.contains(other.element) && el !== other.element) {
        if (!parentChildMap.has(item.figmaNodeId)) {
          parentChildMap.set(item.figmaNodeId, []);
        }
        parentChildMap.get(item.figmaNodeId).push(other.figmaNodeId);
      }
    }
  }

  // Apply relationships
  for (const entry of elements) {
    const children = parentChildMap.get(entry.figmaNodeId) || [];
    entry.children = children;

    // Find parent
    for (const [parentId, childIds] of parentChildMap.entries()) {
      if (childIds.includes(entry.figmaNodeId)) {
        entry.parentFigmaNodeId = parentId;
        break;
      }
    }
  }

  return {
    version: '1.0',
    exportedAt: new Date().toISOString(),
    url: window.location.href,
    elementCount: elements.length,
    elements,
  };
}
