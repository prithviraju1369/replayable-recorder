import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { signedInSign, morePagesSign, SIGNED_IN_LINE, MORE_PAGES_LINE } from './pageSigns.js';

const doc = (body, head = '') => new JSDOM(`<!doctype html><head>${head}</head><body>${body}</body>`).window.document;

test('signed in: a control that says "Log out", "Logout" or "Sign out", also in a closed menu', () => {
  // saucedemo.com after signing in: the link sits in a menu that is closed.
  assert.equal(signedInSign(doc('<div class="bm-menu-wrap" hidden aria-hidden="true" style="display:none"><nav><a id="inventory_sidebar_link" href="#">All Items</a><a id="logout_sidebar_link" href="#">Logout</a></nav></div><button>Add to cart</button>')), 'Logout');
  assert.equal(signedInSign(doc('<button>  Log\n out </button>')), 'Log out');
  assert.equal(signedInSign(doc('<a href="/signout">Sign out</a>')), 'Sign out');
  assert.equal(signedInSign(doc('<button aria-label="Sign out"><svg></svg></button>')), 'Sign out');
  assert.equal(signedInSign(doc('<input type="submit" value="LOG OUT">')), 'LOG OUT');
  assert.equal(signedInSign(doc('<div role="menuitem">Log off</div>')), 'Log off');
});

test('no line when no such control exists', () => {
  assert.equal(signedInSign(doc('<form><input name="user"><input type="password"><button>Login</button></form>')), null, 'the sign-in page itself');
  assert.equal(signedInSign(doc('<a href="/login">Sign in</a><a href="/join">Sign up</a>')), null);
  assert.equal(signedInSign(doc('<p>Log out</p><span>Sign out</span>')), null, 'words that are no control');
  assert.equal(signedInSign(doc('<a href="/help/logout">How to log out of all devices</a><button>Sign out everywhere else too</button>')), null, 'a sentence that holds the words');
  assert.equal(signedInSign(doc('<div id="qa-capture-overlay"><button>Log out</button></div><span data-qa-extension="true"><button>Sign out</button></span>')), null, 'never the recorder\'s own');
  assert.equal(signedInSign(doc('')), null);
  assert.equal(signedInSign(null), null);
  assert.match(SIGNED_IN_LINE, /^You seem to be signed in here\. A run opens this page fresh, signed out: start the recording on the sign-in page so the test signs in by itself\.$/);
});

test('a list that goes on over more pages: a count, a "next" link, rel="next", page numbers', () => {
  // books.toscrape.com
  assert.equal(morePagesSign(doc('<form class="form-horizontal"><strong>1000</strong> results - showing <strong>1</strong> to <strong>20</strong>.</form><ol><li>£51.77</li></ol><ul class="pager"><li class="current">Page 1 of 50</li><li class="next"><a href="catalogue/page-2.html">next</a></li></ul>')), 'next');
  assert.equal(morePagesSign(doc('<p><strong>1000</strong> results - showing <strong>1</strong> to <strong>20</strong>.</p>')), 'count');
  assert.equal(morePagesSign(doc('<p>Showing 1 to 25 of 1,240 entries</p>')), 'count');
  assert.equal(morePagesSign(doc('<p>1–10 of 57</p>')), 'count');
  assert.equal(morePagesSign(doc('<p>Page 2 of 7</p>')), 'count');
  assert.equal(morePagesSign(doc('', '<link rel="next" href="/list?page=2">')), 'next');
  assert.equal(morePagesSign(doc('<a rel="next" href="?p=2"><svg></svg></a>')), 'next');
  assert.equal(morePagesSign(doc('<nav aria-label="Pagination"><button>Next</button></nav>')), 'next');
  assert.equal(morePagesSign(doc('<div class="Pagination_root"><a href="?p=1">1</a><a href="?p=2">2</a><a href="?p=3">3</a></div>')), 'pages');
  assert.equal(morePagesSign(doc('<p>nothing here says so</p>'), '12 results - showing 1 to 5'), 'count', 'what the page shows, read by the caller');
});

test('no line when nothing says the list goes on', () => {
  // saucedemo.com: six products, one page.
  assert.equal(morePagesSign(doc('<div class="inventory_list"><div class="inventory_item">$29.99<button>Add to cart</button></div></div><a href="/about">About</a>')), null);
  assert.equal(morePagesSign(doc('<p>20 results - showing 1 to 20.</p>')), null, 'all of them are on this page');
  assert.equal(morePagesSign(doc('<p>Showing 1 to 8 of 8 entries</p><p>Page 1 of 1</p>')), null);
  assert.equal(morePagesSign(doc('<form><button>Next</button></form>')), null, 'a form\'s own "Next" is no next page');
  assert.equal(morePagesSign(doc('<div class="carousel"><a class="carousel-control-next" href="#slides" role="button"><span>Next</span></a><a href="/more">›</a></div><a href="#top">»</a>')), null, 'the arrow of a picture slider');
  assert.equal(morePagesSign(doc('<nav class="pagination"><button disabled>Next</button><a class="disabled" href="#">next</a><a href="?p=1">1</a></nav>')), null, 'the last page');
  assert.equal(morePagesSign(doc('<div id="qa-capture-overlay"><nav class="pagination"><a href="#">next</a></nav></div>')), null);
  assert.equal(morePagesSign(null), null);
  assert.equal(MORE_PAGES_LINE, 'This list goes on over more pages: this check covers this page only.');
});
