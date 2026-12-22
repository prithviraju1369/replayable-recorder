// Which HTML element this is, the way the page's code writes it: `<button id="add-to-cart">`.
// Shown while "Something on the page" is chosen: beside the pointer, and on the card. A name in
// the page's own words does not say whether the button, the text in it or the box around it was taken.
// The one attribute that tells it apart is added, and only one that names the element: never
// what is typed in it, where it leads or what it says (an address can carry a sign-in).
const NAMING = ['id', 'data-testid', 'data-test', 'data-cy', 'name', 'class'];
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function htmlName(el, max = 40) {
  const tag = String(el?.tagName || '').toLowerCase();
  if (!tag) return '';
  for (const name of NAMING) {
    const value = String(el.getAttribute?.(name) ?? '').replace(/\s+/g, ' ').trim();
    if (value) return `<${tag} ${name}="${cut(value, max)}">`;
  }
  return `<${tag}>`;
}

/** Several elements in one line: the same one once, otherwise their tags; at most three. */
export function htmlNames(els) {
  const list = (els || []).filter(Boolean);
  const full = [...new Set(list.map(el => htmlName(el)))];
  if (full.length <= 1) return full[0] || '';
  const tags = [...new Set(list.map(el => `<${String(el.tagName).toLowerCase()}>`))];
  return tags.slice(0, 3).join(', ') + (tags.length > 3 ? ' …' : '');
}

/**
 * Where the note goes: above the element, below it when there is no room, always on the screen.
 * A big part of the page (`pointer` given: { x, y }): beside the pointer, or the note stood at the
 * top of the part, on something else, far from where the person looks.
 */
const BIG = 160;
export function notePlace(rect, size, view, pointer = null) {
  if (pointer && rect.bottom - rect.top > BIG) {
    const under = pointer.y + 20 + size.height <= view.height;
    return { left: Math.max(4, Math.min(pointer.x + 12, view.width - size.width - 4)), top: under ? pointer.y + 20 : Math.max(0, pointer.y - size.height - 10) };
  }
  const top = rect.top - size.height - 6 >= 0 ? rect.top - size.height - 6 : rect.bottom + 6 + size.height <= view.height ? rect.bottom + 6 : Math.max(0, rect.top) + 6;
  return { left: Math.max(4, Math.min(rect.left, view.width - size.width - 4)), top };
}
