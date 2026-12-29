// What a check takes for the thing it was recorded on, and what it does not: the same cases
// for the runner (wordsFit.test.js) and the extension (src/replay/wordsFit.test.js).
// WHOLE-FILE MIRROR of the extension's src/replay/wordsFit.cases.js. Invented pages of
// different kinds of sites: the rule knows no site.
//   found: the id of what it takes; missing: what the failure names as the closest (null: nothing).
const has = (...rules) => ({ action_type: 'assert-element-has', value: JSON.stringify({ rules }) });
const shown = { kind: 'state', name: 'visible' };
const like = (value, words) => ({ kind: 'text', op: 'matches', value, like: words });
const VISIBLE = { action_type: 'assert-element-visible' };
const allRooms = ["//span[normalize-space(.)='View All 40 Rooms']", "//button//span[normalize-space(.)='View All 40 Rooms']", 'span.btn-label', "//button[@data-testid='kit-button']/span[1]"];
const roomsRule = like('^View\\s+All\\s+\\d+\\s+Rooms$', 'View All … Rooms');

export const CASES = [
  { name: 'travel: another number, found by the words that stay', step: has(shown, roomsRule), locators: allRooms,
    html: '<button data-testid="kit-button"><span class="btn-label">View Details</span></button><button data-testid="kit-button"><span id="t" class="btn-label">View All 12 Rooms</span></button>', found: 't' },
  { name: 'travel: another layout, six buttons that only look like it', step: has(shown, { kind: 'text', op: 'notEmpty' }, roomsRule), locators: allRooms,
    html: '<button data-testid="kit-button"><span class="btn-label">View Details</span></button>'.repeat(6), missing: 'View Details' },
  { name: 'travel: the site\'s own error, one button', step: has(shown, roomsRule), locators: allRooms,
    html: '<button data-testid="kit-button"><span class="btn-label">Try again</span></button>', missing: 'Try again' },
  { name: 'a changing part, and nothing there that even looks like it', step: has(shown, roomsRule), locators: allRooms,
    html: '<p>No results</p>', missing: null },
  { name: 'a pattern written by hand, without its example', step: has(like('^View All \\d+ Rooms$')), locators: allRooms,
    html: '<button><span id="t" class="btn-label">View All 7 Rooms</span></button>', found: 't' },
  { name: 'a changing part made of words', step: has(like('^Welcome\\s+back,\\s+[^\\W\\d_]+$', 'Welcome back, …')), locators: ["//h1[normalize-space(.)='Welcome back, Ana']", 'h1.hero'],
    html: '<h1 class="hero">Today\'s offers</h1><h1 id="t">Welcome back, Bo</h1>', found: 't' },
  { name: 'shop: "is shown" does not pass on another button', step: VISIBLE, locators: ["//button[normalize-space(.)='Add to cart']", 'button.btn-primary'],
    html: '<button class="btn-primary">Notify me</button>', missing: 'Notify me' },
  { name: 'shop: a price is data, its place is what was meant', step: VISIBLE, locators: ["//span[normalize-space(.)='$29.99']", 'span.price'],
    html: '<span id="t" class="price">$31.00</span>', found: 't' },
  { name: 'shop: a count in the words may change', step: VISIBLE, locators: ["//button[normalize-space(.)='Cart (3)']", 'button.cart'],
    html: '<button id="t" class="cart">Cart (12)</button>', found: 't' },
  { name: 'news: another headline in the same place', step: VISIBLE, locators: ["//h2[normalize-space(.)='Rain expected today']", 'h2.lead-title'],
    html: '<h2 id="t" class="lead-title">Sun returns</h2><h2>More</h2>', found: 't' },
  { name: 'news: several that look like it, none reads so', step: VISIBLE, locators: ["//h2[normalize-space(.)='Rain expected today']", 'h2.title'],
    html: '<h2 class="title">Sun returns</h2><h2 class="title">Markets</h2>', missing: 'Sun returns' },
  { name: 'bank: its test id finds it, so the words are the rule\'s to judge', step: has(like('^Transfer\\s+\\d+\\s+of\\s+\\d+$', 'Transfer … of …')), locators: ["[data-testid=\"transfer-state\"]", "//p[normalize-space(.)='Transfer 1 of 3']"],
    html: '<p id="t" data-testid="transfer-state">All done</p>', found: 't' },
  { name: 'bank: a renamed button that has an id is still that button', step: VISIBLE, locators: ['#pay', "//button[normalize-space(.)='Pay now']"],
    html: '<button id="pay">Pay</button>', found: 'pay' },
  { name: 'a rule that compares the words answers for them itself', step: has({ kind: 'text', op: 'equals', value: 'Paid' }), locators: ["//button[normalize-space(.)='Paid']", 'button.state'],
    html: '<button id="t" class="state">Pending</button>', found: 't' },
  { name: 'capitals and line breaks do not count', step: VISIBLE, locators: ["//button[normalize-space(.)='Sign out']", 'button.link'],
    html: '<button id="t" class="link">SIGN\n  OUT</button><button class="other">x</button>', found: 't' },
  { name: 'a place in the page alone vouches for nothing', step: VISIBLE, locators: ["//button[normalize-space(.)='Accept offer']", '/html/body/div/button[1]'],
    html: '<div><button>Decline offer</button><button>Later</button></div>', missing: 'Decline offer' },
];
// Inside a web component: found by the words that stay, through its shadow root.
export const SHADOW = { step: has(roomsRule), locators: ['room-card >> text="View All 40 Rooms"', 'room-card >> button'], host: 'room-card',
  inside: '<button>View Details</button><button id="t">View All 9 Rooms</button>', found: 't' };

// What a step that clicks takes, far less strict: a renamed or moved button is still that button,
// another one standing in its place is not.
const CLICK = { action_type: 'click' };
const headerSignIn = ["//a[normalize-space(.)='Sign in']", "//a[@href='/sign-in']", '.right > a:nth-child(1)', "//div[contains(normalize-space(.), 'Sign inCreate account')]/a[1]", '/html/body/header/div/a[1]'];
const formSignIn = ["//button[normalize-space(.)='Sign in']", "//label[normalize-space(.)='Password']/following-sibling::*[1][self::button]", 'button.main-button', 'button.wide', '//form//button', '//main//button'];
const signedIn = '<header><div class="right"><a href="/account">Hello, Ana</a><form><button class="link">Sign out</button></form></div></header>';
export const CLICKED = [
  { name: 'signed in already: the link in the place of "Sign in" is not it', step: CLICK, locators: headerSignIn, html: signedIn, missing: 'Hello, Ana' },
  { name: 'signed in already: "Sign out" is not "Sign in"', step: CLICK, locators: formSignIn, html: signedIn, missing: 'Sign out' },
  { name: 'signed out: the button itself', step: CLICK, locators: headerSignIn, html: '<header><div class="right"><a id="t" href="/sign-in">Sign in</a><a href="/sign-up">Create account</a></div></header>', found: 't' },
  { name: 'renamed, and most of what it was found by still finds it', step: CLICK, locators: ["//button[normalize-space(.)='Buy now']", 'button.main-button', 'button.wide', '//form//button'], html: '<form><button id="t" class="main-button wide">Purchase</button></form>', found: 't' },
  { name: 'renamed, and its address still names it', step: CLICK, locators: headerSignIn, html: '<nav><a id="t" href="/sign-in">Log on</a></nav>', found: 't' },
  { name: 'longer words, same place', step: CLICK, locators: ["//button[normalize-space(.)='Save']", "//button[@id='s']", 'button.x', '//form//button'], html: '<form><button id="t">Save changes</button></form>', found: 't' },
  { name: 'a picture in its place says nothing, so it is taken as before', step: CLICK, locators: ["//button[normalize-space(.)='Menu']", 'button.m', 'button.n', '//nav//button'], html: '<nav><button id="t"><svg></svg></button></nav>', found: 't' },
  { name: 'a number is data: another one is taken as before', step: CLICK, locators: ["//td[normalize-space(.)='14']", 'td.day', 'td.free', '//table//td'], html: '<table><tr><td id="t">15</td></tr></table>', found: 't' },
  { name: 'the right one is there too: it is taken, not the one in the old place', step: CLICK, locators: ["//a[normalize-space(.)='Help']", '.right > a:nth-child(1)', '/html/body/header/div/a[1]'], html: '<header><div class="right"><a href="/x">News</a><a id="t" href="/help">Help</a></div></header>', found: 't' },
];
