export function rgbaToObj(rgbaStr) {
  const match = rgbaStr.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
  if (!match) return null;
  return { r: parseInt(match[1]) / 255, g: parseInt(match[2]) / 255, b: parseInt(match[3]) / 255, a: match[4] ? parseFloat(match[4]) : 1 };
}
export function formatColor(c) {
  if (!c) return 'N/A';
  return `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, ${c.a ?? 1})`;
}
export function colorsMatch(a, b, tolerance = 5) {
  if (!a || !b) return false;
  return Math.abs(a.r * 255 - b.r * 255) <= tolerance && Math.abs(a.g * 255 - b.g * 255) <= tolerance && Math.abs(a.b * 255 - b.b * 255) <= tolerance && Math.abs((a.a ?? 1) - (b.a ?? 1)) * 255 <= tolerance;
}
export function hexToObj(hex) {
  const cleaned = hex.replace('#', '');
  const r = parseInt(cleaned.substring(0, 2), 16) / 255;
  const g = parseInt(cleaned.substring(2, 4), 16) / 255;
  const b = parseInt(cleaned.substring(4, 6), 16) / 255;
  const a = cleaned.length === 8 ? parseInt(cleaned.substring(6, 8), 16) / 255 : 1;
  return { r, g, b, a };
}

export function objToHex(c) {
  if (!c) return '#000000';
  const r = Math.round(c.r * 255).toString(16).padStart(2, '0');
  const g = Math.round(c.g * 255).toString(16).padStart(2, '0');
  const b = Math.round(c.b * 255).toString(16).padStart(2, '0');
  return `#${r}${g}${b}`;
}
