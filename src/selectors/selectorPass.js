// One pass over a page that asks about many elements at once, without a pause in between (the
// AI assistant listing everything that can be used on a page). Nothing on the page can change
// in the middle of such a pass, so within it the answer to a question already asked is kept.
// Outside a pass nothing is kept: the recorder asks about one element at a time, moments
// apart, and the page may have changed in between.
let pass = null;

// Runs `fn` (which must not wait for anything) as one pass.
export function withSelectorPass(fn) {
  if (pass) return fn();
  pass = { xpath: new Map(), elements: new Map() };
  try { return fn(); } finally { pass = null; }
}
export const currentPass = () => pass;
