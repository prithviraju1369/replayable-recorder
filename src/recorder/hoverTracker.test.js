// The decision behind a recorded `hover` step: pure functions first, then the tracker on
// a jsdom document (mouseover + MutationObserver + a stylesheet).
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<html><head></head><body></body></html>', { url: 'https://example.com/' });
global.window = dom.window;
global.document = dom.window.document;
global.XPathResult = dom.window.XPathResult;
global.CSS = { escape: (s) => String(s).replace(/([^a-zA-Z0-9_-])/g, '\\$1') };

import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import HoverTracker, { decideMutationHover, hoverPlainlyRevealed, parseHoverSelector, splitCompounds, splitSelectorList, collectHoverRules, findCssHover, ancestorChain, HOVER_DWELL_MS, CLICK_REVEAL_MS, HOVER_SYNC_MS } from './hoverTracker.js';

const el = (html) => { const t = document.createElement('div'); t.innerHTML = html; const node = t.firstElementChild; document.body.appendChild(node); return node; };
beforeEach(() => { document.body.innerHTML = ''; document.head.innerHTML = ''; });

describe('decideMutationHover', () => {
  test('a menu opened from its heading: later changes while the pointer is on the bar or in the menu do not make the bar the trigger', () => {
    // A shop's navigation: the bar holds the headings and the panel; the panel holds the link.
    const bar = el('<div id="bar"><a id="heading">New</a><div id="panel"><a id="link">Just do the work</a></div></div>');
    const heading = bar.querySelector('#heading'), panel = bar.querySelector('#panel'), link = bar.querySelector('#link');
    const hovers = [
      { el: heading, enteredAt: 1000, leftAt: 1300 },   // rested on the heading: the panel opens
      { el: bar, enteredAt: 1300, leftAt: 1600 },       // crossed the bar's own padding
      { el: link, enteredAt: 1600, leftAt: null },
    ];
    const mutations = [{ node: panel, at: 1050 }, { node: panel, at: 1400 }, { node: bar, at: 1450 }];
    assert.equal(decideMutationHover({ target: link, hovers, mutations, now: 1700 }), heading);
    // With nothing apart from the revealed element to choose, the surrounding element still counts.
    assert.equal(decideMutationHover({ target: link, hovers: hovers.slice(1), mutations: mutations.slice(1), now: 1700 }), bar);
  });

  test('target revealed while the pointer rested on H → H', () => {
    const trigger = el('<button id="t">Menu</button>');
    const menu = el('<ul id="m"><li id="item">Item</li></ul>');
    const item = menu.querySelector('li');
    const hovers = [{ el: trigger, enteredAt: 1000, leftAt: 1400 }, { el: item, enteredAt: 1400, leftAt: null }];
    assert.equal(decideMutationHover({ target: item, hovers, mutations: [{ node: menu, at: 1050 }], now: 1500 }), trigger);
  });

  test('the pointer only passed over H (dwell under the threshold) → no hover', () => {
    const trigger = el('<button id="t">Menu</button>');
    const item = el('<a id="item">Item</a>');
    const hovers = [{ el: trigger, enteredAt: 1000, leftAt: 1000 + HOVER_DWELL_MS - 1 }];
    assert.equal(decideMutationHover({ target: item, hovers, mutations: [{ node: item, at: 1010 }], now: 2000 }), null);
  });

  test('a node that appeared before the pointer entered H, or an unrelated node → no hover', () => {
    const trigger = el('<button id="t">Menu</button>');
    const item = el('<a id="item">Item</a>');
    const unrelated = el('<div id="toast">Saved</div>');
    const hovers = [{ el: trigger, enteredAt: 1000, leftAt: null }];
    assert.equal(decideMutationHover({ target: item, hovers, mutations: [{ node: item, at: 900 }], now: 2000 }), null);
    assert.equal(decideMutationHover({ target: item, hovers, mutations: [{ node: unrelated, at: 1100 }], now: 2000 }), null);
  });

  test('H is never the click target itself', () => {
    const btn = el('<button id="b" class="x">Go</button>');
    assert.equal(decideMutationHover({ target: btn, hovers: [{ el: btn, enteredAt: 1000, leftAt: null }], mutations: [{ node: btn, at: 1100 }], now: 2000 }), null);
  });

  test('an ancestor of the target that was revealed counts; body and html do not', () => {
    const trigger = el('<span id="t">More</span>');
    const panel = el('<div id="panel"><div><button id="deep">Delete</button></div></div>');
    const deep = panel.querySelector('button');
    const hovers = [{ el: trigger, enteredAt: 1000, leftAt: 1300 }];
    assert.equal(decideMutationHover({ target: deep, hovers, mutations: [{ node: panel, at: 1100 }], now: 2000 }), trigger);
    assert.equal(decideMutationHover({ target: deep, hovers, mutations: [{ node: document.body, at: 1100 }], now: 2000 }), null);
    assert.deepEqual(ancestorChain(deep).map(n => n.tagName), ['BUTTON', 'DIV', 'DIV']);
  });
});

describe('hover rules from stylesheets', () => {
  test('splitCompounds / splitSelectorList respect brackets and parentheses', () => {
    assert.deepEqual(splitCompounds('.menu li:hover > ul.sub'), { compounds: ['.menu', 'li:hover', 'ul.sub'], combinators: [' ', '>'] });
    assert.deepEqual(splitCompounds('a[title="x y"]:hover+.tip').compounds, ['a[title="x y"]:hover', '.tip']);
    assert.deepEqual(splitSelectorList('.a:hover .b, .c:is(.d, .e) .f'), ['.a:hover .b', '.c:is(.d, .e) .f']);
  });

  test('parseHoverSelector keeps only rules that style something other than the hovered element', () => {
    assert.deepEqual(parseHoverSelector('.menu li:hover > ul.sub'), { subject: '.menu li > ul.sub', trigger: '.menu li', sibling: false });
    assert.deepEqual(parseHoverSelector('a:hover + .tip'), { subject: 'a + .tip', trigger: 'a', sibling: true });
    assert.equal(parseHoverSelector(':hover > .x').trigger, '*');
    assert.equal(parseHoverSelector('.btn:hover'), null, 'a hover effect on the element itself reveals nothing');
    assert.equal(parseHoverSelector('.card:not(:hover) .actions'), null);
    assert.equal(parseHoverSelector('.card:hover .actions::before'), null);
    assert.equal(parseHoverSelector('.plain .rule'), null);
  });

  test('collectHoverRules reads reveal rules (also inside @media) and skips the rest', () => {
    document.head.innerHTML = `<style>
      .menu li:hover > ul { display: block; }
      .btn:hover { opacity: .8; }
      .card:hover .title { color: red; }
      @media (min-width: 1px) { .row:hover .actions { opacity: 1; } }
    </style>`;
    const rules = collectHoverRules(document);
    assert.deepEqual(rules.map(r => r.subject).sort(), ['.menu li > ul', '.row .actions']);
  });

  test('a sheet whose rules cannot be read (cross-origin) is skipped', () => {
    const fakeDoc = { styleSheets: [{ get cssRules() { throw new Error('SecurityError'); } }, { cssRules: [{ selectorText: '.a:hover .b', style: { getPropertyValue: (p) => (p === 'visibility' ? 'visible' : '') } }] }] };
    assert.deepEqual(collectHoverRules(fakeDoc), [{ subject: '.a .b', trigger: '.a', sibling: false, shows: true }]);
  });

  test('findCssHover: the element whose :hover shows the target', () => {
    const nav = el('<ul class="menu"><li id="products"><a id="top">Products</a><ul><li><a id="pricing">Pricing</a></li></ul></li></ul>');
    const rules = [parseHoverSelector('.menu li:hover > ul')];
    assert.equal(findCssHover(nav.querySelector('#pricing'), rules), nav.querySelector('#products'));
    assert.equal(findCssHover(nav.querySelector('#top'), rules), null, 'the top-level link is not inside a revealed list');
    const tipWrap = el('<p><a id="help" class="help">?</a><span class="tip"><button id="more">More</button></span></p>');
    assert.equal(findCssHover(tipWrap.querySelector('#more'), [parseHoverSelector('a.help:hover + .tip')]), tipWrap.querySelector('#help'));
  });
});

describe('HoverTracker on a document', () => {
  test('CSS-only menu: the hovered <li> is returned for a click in its submenu', () => {
    document.head.innerHTML = '<style>.menu li:hover > ul { display: block; }</style>';
    const nav = el('<ul class="menu"><li id="products">Products<ul><li><a id="pricing" href="#p">Pricing</a></li></ul></li></ul>');
    const tracker = new HoverTracker();
    tracker.start();
    try {
      assert.equal(tracker.hoverBeforeClick(nav.querySelector('#pricing')), nav.querySelector('#products'));
      assert.equal(tracker.hoverBeforeClick(nav), null);
    } finally { tracker.stop(); }
  });

  test('script-driven reveal: mouseover + a class change on the target\'s ancestor; a recorded step ends the window', async () => {
    const trigger = el('<button id="acct">Account</button>');
    const menu = el('<div id="dropdown" class="closed"><a id="logout" href="#">Log out</a></div>');
    const tracker = new HoverTracker({ isExtensionElement: (n) => !!n.closest?.('[data-qa-extension]') });
    tracker.start();
    try {
      trigger.dispatchEvent(new dom.window.MouseEvent('mouseover', { bubbles: true }));
      await new Promise(r => setTimeout(r, 5));
      menu.className = 'open';
      await new Promise(r => setTimeout(r, HOVER_DWELL_MS + 30));
      const logout = menu.querySelector('#logout');
      logout.dispatchEvent(new dom.window.MouseEvent('mouseover', { bubbles: true }));
      assert.equal(tracker.hoverBeforeClick(logout), trigger);
      tracker.noteStep();
      assert.equal(tracker.hoverBeforeClick(logout), null, 'nothing carries over a recorded step');
    } finally { tracker.stop(); }
  });

  test('resting on the page\'s own background is not a hover: a change on the page is not put down to it', async () => {
    const field = el('<p id="row"><input id="search"></p>');
    const tracker = new HoverTracker({ isExtensionElement: (n) => !!n.closest?.('[data-qa-extension]') });
    tracker.start();
    try {
      // The pointer leaves the recorder's bar for the empty space below the content.
      document.documentElement.dispatchEvent(new dom.window.MouseEvent('mouseover', { bubbles: true }));
      await new Promise(r => setTimeout(r, 5));
      document.body.className = 'has-toast';   // the page changes something on <body>
      await new Promise(r => setTimeout(r, HOVER_DWELL_MS + 30));
      assert.equal(tracker.hoverBeforeClick(field.querySelector('#search')), null);
      assert.equal(tracker.hovers.every(h => h.el === null), true, 'the background is nothing to hover');
    } finally { tracker.stop(); document.body.className = ''; }
  });

  test('moving across a button\'s icon and caption is one hover on the button', () => {
    const btn = el('<button id="b"><i id="icon"></i><span id="cap">Open</span></button>');
    const tracker = new HoverTracker();
    tracker._noteHover({ target: btn.querySelector('#icon') }, 1000);
    tracker._noteHover({ target: btn.querySelector('#cap') }, 1050);
    assert.equal(tracker.hovers.length, 1);
    assert.equal(tracker.hovers[0].el, btn);
    assert.equal(tracker.hovers[0].enteredAt, 1000);
  });
});

describe('a reveal that follows a click is the click\'s doing', () => {
  test('revealed within a second of a click → no hover, although the pointer rested elsewhere', () => {
    const other = el('<a id="rest">Somewhere else</a>');
    const dialog = el('<div id="dlg"><button id="ok">OK</button></div>');
    const ok = dialog.querySelector('#ok');
    const hovers = [{ el: other, enteredAt: 1100, leftAt: 1900 }];
    const mutations = [{ node: dialog, at: 1400 }];
    assert.equal(decideMutationHover({ target: ok, hovers, mutations, now: 2500 }), other, 'without a click it is a hover');
    assert.equal(decideMutationHover({ target: ok, hovers, mutations, now: 2500, lastClickAt: 1000 }), null);
  });

  test('revealed later than that, or before the click → still a hover', () => {
    const trigger = el('<button id="menu">Menu</button>');
    const menu = el('<ul id="list"><li id="item">Item</li></ul>');
    const item = menu.querySelector('#item');
    const hovers = [{ el: trigger, enteredAt: 3000, leftAt: null }];
    assert.equal(decideMutationHover({ target: item, hovers, mutations: [{ node: menu, at: 1000 + CLICK_REVEAL_MS + 2100 }], now: 4000, lastClickAt: 1000 }), trigger);
    assert.equal(decideMutationHover({ target: item, hovers, mutations: [{ node: menu, at: 3100 }], now: 4000, lastClickAt: 3500 }), trigger);
  });

  test('the tracker remembers the click across the step that clears its window', () => {
    const tracker = new HoverTracker({ doc: document });
    const other = el('<a id="rest2">Elsewhere</a>');
    const dialog = el('<div id="dlg2"><button id="ok2">OK</button></div>');
    tracker.noteStep();
    tracker.noteClick(1000);
    tracker._noteHover({ target: other }, 1100);
    tracker._noteMutations([{ type: 'childList', addedNodes: [dialog] }], 1400);
    assert.equal(tracker.hoverBeforeClick(dialog.querySelector('#ok2'), 2500), null);
    // (a second note of the same node in a row is dropped as an animation; use its child)
    tracker._noteMutations([{ type: 'childList', addedNodes: [dialog.querySelector('#ok2')] }], 2600);
    assert.equal(tracker.hoverBeforeClick(dialog.querySelector('#ok2'), 3000), other);
  });
});

// A person clicks, and within a second opens a menu by hovering its heading and clicks in
// it. The reveal falls inside the click's window, and used to be put down to the click: no
// hover step, and the replay clicked a menu item that was not there. Found in the harness's
// shop flow (a click into a chat box, "hi", Enter, the pointer onto "Account" 500 ms after
// the click), which failed at that step on every engine.
describe('a hover shortly after a click still gets its step when the reveal is plainly the hover\'s', () => {
  test('the shop flow: a menu built beside its heading on mouseenter, half a second after a click elsewhere', () => {
    document.body.innerHTML = '<section><input id="chat"></section><section><div id="acctWrap"><span id="acct">Account</span></div></section>';
    const chat = document.getElementById('chat'), wrap = document.getElementById('acctWrap'), acct = document.getElementById('acct');
    const tracker = new HoverTracker({ doc: document });
    tracker.noteClick(1000, chat);   // the click into the chat box
    tracker.noteStep();              // "hi" and Enter are recorded
    tracker._noteHover({ target: acct }, 1500);
    const menu = document.createElement('div'); menu.id = 'acctMenu'; menu.innerHTML = '<button id="prefs">Preferences</button>';
    wrap.appendChild(menu);
    tracker._noteMutations([{ type: 'childList', addedNodes: [menu] }], 1501);
    const prefs = menu.querySelector('#prefs');
    tracker._noteHover({ target: prefs }, 2000);
    assert.equal(tracker.hoverBeforeClick(prefs, 2010), acct);
  });

  test('beside the heading, also when the menu takes its time (a delay before it opens)', () => {
    const nav = el('<ul id="nav"><li id="home"><a id="homeLink" href="#">Home</a></li><li id="products"><a id="heading" href="#">Products</a><ul id="sub" class="closed"><li><a id="pricing" href="#p">Pricing</a></li></ul></li></ul>');
    const q = (id) => nav.querySelector(`#${id}`);
    const hovers = [{ el: q('heading'), enteredAt: 1200, leftAt: 1900 }];
    // The submenu's class changes 300 ms after the pointer came onto "Products", 500 ms after a click on "Home".
    const mutations = [{ node: q('sub'), at: 1500 }];
    assert.equal(decideMutationHover({ target: q('pricing'), hovers, mutations, now: 2000, lastClickAt: 1000, lastClickEl: q('homeLink') }), q('heading'));
    // The item itself getting an "open" class is the same thing.
    assert.equal(decideMutationHover({ target: q('pricing'), hovers, mutations: [{ node: q('products'), at: 1500 }], now: 2000, lastClickAt: 1000, lastClickEl: q('homeLink') }), q('heading'));
    // What was clicked is not known (an older caller): beside the heading is enough.
    assert.equal(decideMutationHover({ target: q('pricing'), hovers, mutations, now: 2000, lastClickAt: 1000 }), q('heading'));
  });

  test('anywhere in the page when it appears the moment the pointer comes on (a menu put at the end of <body>)', () => {
    const trigger = el('<button id="more">More</button>');
    const clicked = el('<button id="save">Save</button>');
    const portal = el('<div id="portal"><a id="rename" href="#">Rename</a></div>');
    const hovers = [{ el: trigger, enteredAt: 1400, leftAt: null }];
    const at = (ms) => decideMutationHover({ target: portal.querySelector('#rename'), hovers, mutations: [{ node: portal, at: ms }], now: 2000, lastClickAt: 1000, lastClickEl: clicked });
    assert.equal(at(1400 + 3), trigger);
    assert.equal(at(1400 + HOVER_SYNC_MS), trigger);
    assert.equal(at(1400 + HOVER_SYNC_MS + 250), null, 'later, and nowhere near the pointer: the click\'s doing, as before');
  });

  test('the pointer is still on what was clicked: the click opened it, however close the menu is', () => {
    const box = el('<div id="dd"><button id="open"><i id="icon"></i><span id="cap">Options</span></button><ul id="opts"><li id="one">One</li></ul></div>');
    const open = box.querySelector('#open'), opts = box.querySelector('#opts'), one = box.querySelector('#one');
    // After the click the pointer moves from the icon to the caption: a new hover on the same button.
    const hovers = [{ el: open, enteredAt: 1005, leftAt: 1800 }];
    assert.equal(decideMutationHover({ target: one, hovers, mutations: [{ node: opts, at: 1010 }], now: 2000, lastClickAt: 1000, lastClickEl: open }), null);
    assert.equal(hoverPlainlyRevealed({ h: hovers[0], node: opts, at: 1010, lastClickAt: 1000, clicked: open }), false);
    // On a part of what was clicked, or on something around it: the same.
    assert.equal(hoverPlainlyRevealed({ h: { el: box.querySelector('#cap'), enteredAt: 1005 }, node: opts, at: 1010, lastClickAt: 1000, clicked: open }), false);
    assert.equal(hoverPlainlyRevealed({ h: { el: box, enteredAt: 1005 }, node: opts, at: 1010, lastClickAt: 1000, clicked: open }), false);
    // A hover that began before the click (the pointer has not moved onto anything since).
    assert.equal(hoverPlainlyRevealed({ h: { el: el('<a id="x">x</a>'), enteredAt: 900 }, node: opts, at: 1010, lastClickAt: 1000, clicked: open }), false);
  });

  test('content a click loads into the list the pointer rests in is the click\'s, not a hover on a neighbour', () => {
    const list = el('<div id="list"><p id="row1">First row</p><button id="load">Load more</button></div>');
    const row1 = list.querySelector('#row1'), load = list.querySelector('#load');
    const added = document.createElement('p'); added.id = 'row2'; added.innerHTML = '<a id="open2" href="#">Open</a>'; list.appendChild(added);
    // Click "Load more" at 1000, the pointer comes to rest on the first row at 1200, the new row arrives at 1500.
    const hovers = [{ el: row1, enteredAt: 1200, leftAt: 1900 }];
    assert.equal(decideMutationHover({ target: added.querySelector('#open2'), hovers, mutations: [{ node: added, at: 1500 }], now: 2000, lastClickAt: 1000, lastClickEl: load }), null);
  });
});

// A "Point at “Continue”" step was recorded for a button nobody pointed at: the next view
// of a single-page shop put it where "Checkout" had been clicked, the pointer lay there,
// and a field's style changed meanwhile (usability review, 2026-12-06).
describe('a pointer the person has not moved does not point at what appears under it', () => {
  // What the browser sends: `mouseover` alone when the page changes under a resting
  // pointer; `mouseover` then `mousemove` with the same time stamp when the pointer moves.
  const over = (target, timeStamp) => ({ target, isTrusted: true, timeStamp });
  const move = (timeStamp) => ({ isTrusted: true, timeStamp });

  test('a button that appears under the resting pointer is not hovered; a change meanwhile is not put down to it', () => {
    const form = el('<form><input id="first"><input id="continue" type="submit" value="Continue"></form>');
    const first = form.querySelector('#first'), cont = form.querySelector('#continue');
    const tracker = new HoverTracker();
    tracker._noteHover(over(cont, 500), 1000);                                         // the page changed; the pointer did not move
    tracker._noteMutations([{ type: 'attributes', target: first, attributeName: 'style' }], 2000);
    tracker._noteHover(over(first, 9000), 3000); tracker._noteMove(move(9000), 3000);  // now the person moves to the field
    assert.equal(tracker.hovers[0].still, true);
    assert.equal(tracker.hoverBeforeClick(first, 3050), null);
  });

  test('the same with a pointer that was moved onto the button → it is a hover, as before', () => {
    const form = el('<form><input id="first"><input id="continue" type="submit" value="Continue"></form>');
    const first = form.querySelector('#first'), cont = form.querySelector('#continue');
    const tracker = new HoverTracker();
    tracker._noteHover(over(cont, 500), 1000); tracker._noteMove(move(500), 1000);    // one movement: over + move
    tracker._noteMutations([{ type: 'attributes', target: first, attributeName: 'style' }], 2000);
    tracker._noteHover(over(first, 9000), 3000); tracker._noteMove(move(9000), 3000);
    assert.equal(tracker.hovers[0].still, undefined);
    assert.equal(tracker.hovers[0].enteredAt, 1000);
    assert.equal(tracker.hoverBeforeClick(first, 3050), cont);
  });

  test('once the person moves over what came under the pointer, the rest counts from that moment', () => {
    const trigger = el('<button id="acct">Account</button>');
    const menu = el('<ul id="m"><li id="item">Log out</li></ul>');
    const item = menu.querySelector('#item');
    const tracker = new HoverTracker();
    tracker._noteHover(over(trigger, 100), 1000);                                      // appeared under the pointer
    tracker._noteMutations([{ type: 'attributes', target: menu, attributeName: 'class' }], 1500);   // the page's own doing
    assert.equal(tracker.hoverBeforeClick(item, 1600), null);
    tracker._noteMove(move(900), 2000);                                                // the person moves on it: pointing begins
    assert.equal(tracker.hovers[0].enteredAt, 2000);
    assert.equal(tracker.hoverBeforeClick(item, 2300), null, 'what appeared before the pointing is not its doing');
    tracker._noteMutations([{ type: 'childList', addedNodes: [item] }], 2200);         // the menu opens on the hover
    tracker._noteHover(over(item, 1300), 2400); tracker._noteMove(move(1300), 2400);
    assert.equal(tracker.hoverBeforeClick(item, 2500), trigger);
  });

  test('scrolled under the pointer by the person (a wheel just before) is pointing', () => {
    const trigger = el('<button id="acct">Account</button>');
    const menu = el('<ul id="m"><li id="item">Log out</li></ul>');
    const item = menu.querySelector('#item');
    const tracker = new HoverTracker();
    tracker._scrolledAt = Date.now();
    tracker._noteHover(over(trigger, 100));
    assert.equal(tracker.hovers[0].still, undefined);
    const hovers = [{ ...tracker.hovers[0], enteredAt: 1000, leftAt: 1400 }, { el: item, enteredAt: 1400, leftAt: null }];
    assert.equal(decideMutationHover({ target: item, hovers, mutations: [{ node: menu, at: 1050 }], now: 1500 }), trigger);
  });

  test('decideMutationHover leaves out a rest marked still', () => {
    const trigger = el('<button id="t">Menu</button>');
    const menu = el('<ul id="m"><li id="item">Item</li></ul>');
    const item = menu.querySelector('li');
    const hovers = [{ el: trigger, enteredAt: 1000, leftAt: 1400, still: true }, { el: item, enteredAt: 1400, leftAt: null }];
    assert.equal(decideMutationHover({ target: item, hovers, mutations: [{ node: menu, at: 1050 }], now: 1500 }), null);
  });

  test('before a check: a tooltip that waits a moment is shown by the hover; a list that loaded meanwhile is not', () => {
    const trigger = el('<button id="t">Info</button>');
    const tip = el('<div id="tip" style="position:fixed">Free of charge</div>');
    const list = el('<ul id="l"><li id="row">Result</li></ul>');
    const tracker = new HoverTracker();
    tracker.hovers = [{ el: trigger, enteredAt: 1000, leftAt: null }];
    tracker._noteMutations([{ type: 'childList', addedNodes: [tip] }], 1500);
    tracker._noteMutations([{ type: 'childList', addedNodes: [list] }], 1700);
    assert.equal(tracker.hoverShowing(tip, 2000), trigger);
    assert.equal(tracker.hoverShowing(list.querySelector('#row'), 2000), null);
    assert.equal(tracker.hoverBeforeClick(list.querySelector('#row'), 2000), trigger, 'a click still takes the doubtful one');
    tracker.mutations = []; tracker._noteMutations([{ type: 'childList', addedNodes: [list] }], 1020);
    assert.equal(tracker.hoverShowing(list.querySelector('#row'), 2000), trigger, 'it came with the pointer');
  });

  test('a click in a menu inside a menu needs both hovers, the outer one first; a mere hover effect adds none', () => {
    const style = el('<style>.m li:hover > ul { display: block } .box:hover .m { opacity: 0.9 }</style>');
    const box = el('<div class="box"><div class="m"><li id="n1">Two<ul><li id="n2">Sub<ul><li id="n3">Deep</li></ul></li></ul></li></div></div>');
    const tracker = new HoverTracker();
    assert.deepEqual(tracker.hoversBeforeClick(box.querySelector('#n3')).map(e => e.id), ['n1', 'n2']);
    style.remove();
  });
});
