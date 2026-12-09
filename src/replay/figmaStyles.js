// The Figma side of a design check at replay. The block between the "shared core" markers
// is the runner's runner/src/services/figmaService.js extractStyles, kept identical
// (mirrors.test.js compares them), so "Run in this browser" and a worker run compare the
// same properties. The inspector's live panel still uses services/FigmaService.js
// (entry objects with `eligible` / `auto`).

// ── shared core (keep identical in both repos) ──────────────────────────────────────────
// The flat { property: value } map a design check compares. Same property set as the
// extension's inspector (services/FigmaService.js extractStyles): size, auto-layout
// padding and gap, typography, fill, stroke, radii, opacity. Values are in CSS terms
// (text case → text-transform, etc). `autoProps` (non-enumerable Set) names properties
// whose Figma value is automatic; today that is `lineHeight` when the line height is left
// to the font, which is what CSS `line-height: normal` means.
const LAYOUT_TYPES = ['FRAME', 'COMPONENT', 'INSTANCE', 'COMPONENT_SET'];

export function extractStyles(node) {
  const styles = {};
  const autoProps = new Set();
  Object.defineProperty(styles, 'autoProps', { value: autoProps, enumerable: false });

  // Layout (informational, excluded from score). A hug/fill dimension follows the content,
  // so it is not a design value to compare.
  const width = node.absoluteBoundingBox?.width ?? node.size?.x;
  const height = node.absoluteBoundingBox?.height ?? node.size?.y;
  if (!(node.layoutSizingHorizontal && node.layoutSizingHorizontal !== 'FIXED')) styles.width = width;
  if (!(node.layoutSizingVertical && node.layoutSizingVertical !== 'FIXED')) styles.height = height;

  const autoLayout = !!node.layoutMode && node.layoutMode !== 'NONE';
  if (LAYOUT_TYPES.includes(node.type) && autoLayout) {
    styles.paddingLeft = node.paddingLeft ?? 0;
    styles.paddingRight = node.paddingRight ?? 0;
    styles.paddingTop = node.paddingTop ?? 0;
    styles.paddingBottom = node.paddingBottom ?? 0;
  }
  // "Space between" distributes the children; itemSpacing is then not the gap on screen.
  if (autoLayout && node.itemSpacing !== undefined && node.primaryAxisAlignItems !== 'SPACE_BETWEEN') {
    styles.gap = node.itemSpacing;
  }

  // Typography
  if (node.type === 'TEXT' && node.style) {
    styles.fontFamily = node.style.fontFamily;
    styles.fontSize = node.style.fontSize;
    styles.fontWeight = node.style.fontWeight;
    styles.fontStyle = node.style.italic ? 'italic' : 'normal';
    styles.lineHeight = node.style.lineHeightPx;
    if (node.style.lineHeightUnit === 'INTRINSIC_%') autoProps.add('lineHeight');
    styles.letterSpacing = node.style.letterSpacing;
    styles.textAlign = node.style.textAlignHorizontal?.toLowerCase();
    // The API omits these when they are the default, which is a design value too.
    styles.textDecoration = node.style.textDecoration?.toLowerCase() || 'none';
    styles.textTransform = mapTextCase(node.style.textCase);
  }

  // Colours
  if (node.fills?.length > 0) {
    const solidFill = node.fills.find(f => f.type === 'SOLID' && f.visible !== false);
    if (solidFill) {
      const color = solidFill.color;
      const colorObj = { r: color.r, g: color.g, b: color.b, a: solidFill.opacity ?? color.a ?? 1 };
      if (node.type === 'TEXT') styles.color = colorObj;
      else styles.backgroundColor = colorObj;
    }
  }

  // Border
  if (node.strokes?.length > 0) {
    const solidStroke = node.strokes.find(s => s.type === 'SOLID' && s.visible !== false);
    if (solidStroke) {
      styles.borderWidth = node.strokeWeight;
      styles.borderColor = { r: solidStroke.color.r, g: solidStroke.color.g, b: solidStroke.color.b, a: solidStroke.opacity ?? solidStroke.color.a ?? 1 };
    }
  }
  if (node.cornerRadius !== undefined && node.cornerRadius > 0) {
    styles.borderRadius = node.cornerRadius;
  } else if (Array.isArray(node.rectangleCornerRadii)) {
    styles.borderTopLeftRadius = node.rectangleCornerRadii[0];
    styles.borderTopRightRadius = node.rectangleCornerRadii[1];
    styles.borderBottomRightRadius = node.rectangleCornerRadii[2];
    styles.borderBottomLeftRadius = node.rectangleCornerRadii[3];
  }

  styles.opacity = node.opacity ?? 1;

  return styles;
}

// null: no CSS text-transform equivalent (small caps), so the property is not compared.
function mapTextCase(textCase) {
  switch (textCase) {
    case undefined: case null: case 'ORIGINAL': return 'none';
    case 'UPPER': return 'uppercase';
    case 'LOWER': return 'lowercase';
    case 'TITLE': return 'capitalize';
    default: return null;
  }
}
// ── end shared core ──────────────────────────────────────────────────────────────────────
