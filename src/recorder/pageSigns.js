// Two things a page says about itself that a person recording on it should hear once.
// Both read only what the page shows or links to: no request, no permission.
//
// 1. Someone is signed in (`signedInSign`). A run opens the first page of a test fresh,
//    signed out, so a recording that starts on a page reached after signing in replays on
//    the sign-in page and fails (second review, 2026-12-07). The sign: a control whose
//    words are "Log out", "Logout", "Sign out" (or "Log off", "Sign off"), also inside a
//    menu that is closed. Nothing else is taken as one: no guess from an avatar, a name
//    or a cookie.
// 2. A list goes on over more pages (`morePagesSign`): "1000 results - showing 1 to 20", a
//    "next" link, rel="next", a block of page numbers. A check of several values covers
//    the page it was made on only, and the card says so.

const ownPart = (el) => !!(el && el.closest && (el.closest('#qa-capture-overlay') || el.closest('[data-qa-extension="true"]')));
const words = (t) => String(t == null ? '' : t).replace(/\s+/g, ' ').trim();

const SIGN_OUT = /^(log\s?out|sign\s?out|log\s?off|sign\s?off)$/i;
const CONTROLS = 'a, button, [role="button"], [role="menuitem"], [role="link"], input[type="submit"], input[type="button"]';

// → the control's words ("Logout") or null. `textContent`, not what is shown: a closed menu counts.
export function signedInSign(doc) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return null;
  let list = [];
  try { list = Array.from(doc.querySelectorAll(CONTROLS)); } catch { return null; }
  for (const el of list.slice(0, 5000)) {
    if (ownPart(el)) continue;
    const said = [el.textContent, el.getAttribute && el.getAttribute('aria-label'), el.value, el.getAttribute && el.getAttribute('title')].map(words).find(t => t && t.length <= 12 && SIGN_OUT.test(t));
    if (said) return said;
  }
  return null;
}
export const SIGNED_IN_LINE = 'You seem to be signed in here. A run opens this page fresh, signed out: start the recording on the sign-in page so the test signs in by itself.';

// "showing 1 to 20", "1 - 20 of 1000", "page 1 of 50": the page shows a part of more. Not
// when it shows all of them ("1 to 20 of 20", "page 1 of 1").
function countSign(text) {
  const t = words(text).toLowerCase().replace(/[,.](?=\d{3}\b)/g, '');
  let m = t.match(/\b(\d+)\s*(?:results?|items?|products?|entries|records|rows)\b[^.]{0,20}\bshowing\s+(\d+)\s*(?:to|-|–)\s*(\d+)/);
  if (m) return Number(m[1]) > Number(m[3]) - Number(m[2]) + 1;
  m = t.match(/\b(?:showing\s+)?(\d+)\s*(?:to|-|–)\s*(\d+)\s+of\s+(?:about\s+|over\s+)?(\d+)\b/);
  if (m) return Number(m[3]) > Number(m[2]) - Number(m[1]) + 1 && Number(m[2]) >= Number(m[1]);
  m = t.match(/\bpage\s+(\d+)\s+of\s+(\d+)\b/);
  if (m) return Number(m[2]) > 1;
  return false;
}
const NEXT_WORDS = /^(next|next page|older|older posts|›|»|→|next ›|next »|next →)$/i;
const usable = (el) => !(el.disabled || (el.getAttribute && (el.getAttribute('aria-disabled') === 'true' || /\bdisabled\b/.test(el.getAttribute('class') || ''))) || (el.closest && el.closest('.disabled, [aria-disabled="true"]')));

// → what tells it ('count' | 'next' | 'pages') or null. `text`: what the page shows (its
// body's text), read by the caller where there is layout; the body's textContent otherwise.
export function morePagesSign(doc, text = null) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return null;
  try {
    if (doc.querySelector('link[rel~="next"][href]')) return 'next';
    for (const el of Array.from(doc.querySelectorAll('a[rel~="next"], a, button, [role="button"], [role="link"]')).slice(0, 5000)) {
      if (ownPart(el) || !usable(el)) continue;
      const rel = el.getAttribute && el.getAttribute('rel');
      if (rel && /\bnext\b/i.test(rel) && el.tagName === 'A') return 'next';
      const said = [el.textContent, el.getAttribute && el.getAttribute('aria-label'), el.getAttribute && el.getAttribute('title')].map(words).find(t => t && t.length <= 12 && NEXT_WORDS.test(t));
      // "Next" alone is also a wizard's button: it counts inside a block of pages or as a link to another page.
      // A picture slider's arrow is one too: never inside one, and a link counts only when it leads to another address.
      if (!said || (el.closest && el.closest('[class*="carousel" i], [class*="slider" i], [class*="swiper" i], [class*="slick" i], [role="tablist"]'))) continue;
      const inPages = !!(el.closest && el.closest('nav, [class*="pag" i], [aria-label*="pag" i]'));
      const href = el.tagName === 'A' ? words(el.getAttribute('href')) : '';
      if (inPages || (href && !/^(#|javascript:)/i.test(href))) return 'next';
    }
    // A block of page numbers with more than one page in it.
    for (const block of Array.from(doc.querySelectorAll('[class*="pagination" i], [class*="pager" i], nav[aria-label*="pagination" i], [role="navigation"][aria-label*="pag" i]')).slice(0, 50)) {
      if (ownPart(block)) continue;
      const pages = Array.from(block.querySelectorAll('a, button')).filter(el => /^\d+$/.test(words(el.textContent)));
      if (pages.length >= 2) return 'pages';
      if (countSign(block.textContent)) return 'count';
    }
    const shown = text != null ? text : (doc.body ? doc.body.textContent : '');
    if (countSign(String(shown || '').slice(0, 200000))) return 'count';
  } catch { return null; }
  return null;
}
export const MORE_PAGES_LINE = 'This list goes on over more pages: this check covers this page only.';
