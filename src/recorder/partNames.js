// The names of the parts of the page one design check holds. One design is often shown by
// several like parts (the button of every card), and five rows that all read
// the button “Add to basket” tell nobody which one differs: a name that occurs more than
// once gets the thing it sits in, the button “Add to basket” in “Ceramic mug”.
//   names:    what each part is called by itself
//   contexts: what each sits in ('' when nothing names it)
export function tellApart(names, contexts = []) {
  const count = new Map();
  for (const n of names) count.set(n, (count.get(n) || 0) + 1);
  return names.map((name, i) => {
    const within = String(contexts[i] || '').trim();
    if (!name || count.get(name) < 2 || !within || name.includes(`“${within}”`)) return name;
    return `${name} in “${within}”`;
  });
}

// What a part sits in, for telling like parts apart: the repeated thing around it (a card,
// a row), named by its heading or, as shops write a product's name, by its first link.
// Only words the like thing beside it does not also say tell anything apart. '' when
// nothing does. (elementTree.contextName leaves links out: a link is not a name for a
// step's sentence in general, but between like cards it is what differs.)
const NAMING = 'h1, h2, h3, h4, h5, h6, [role="heading"], a[href], strong, b, th, legend, figcaption';
const words = (n) => String(n?.textContent || '').replace(/\s+/g, ' ').trim();
export function nameAround(el) {
  for (let a = el && el.parentElement, depth = 0; a && depth < 8; a = a.parentElement, depth++) {
    const parent = a.parentElement;
    if (!parent || a.tagName === 'BODY' || a.tagName === 'HTML') break;
    const like = Array.from(parent.children).filter(x => x !== a && x.tagName === a.tagName && x.className === a.className);
    if (!like.length) continue;
    const said = new Set(like.flatMap(x => Array.from(x.querySelectorAll(NAMING)).map(words)));
    for (const n of a.querySelectorAll(NAMING)) {
      if (n === el || n.contains(el) || el.contains(n)) continue;
      const t = words(n);
      if (t.length >= 2 && t.length <= 60 && /[^\W\d_]/.test(t) && !said.has(t)) return t;
    }
  }
  return '';
}
