import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

let sameKind, dataSeen, pattern, recordLists, generateSelectors, findKindInPage, kindFor, kindSettles, kindTimeout, isNamed, dom;
function page(html) {
  dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`);
  globalThis.window = dom.window; globalThis.document = dom.window.document;
  for (const k of ['Element', 'HTMLElement', 'Node', 'XPathResult']) globalThis[k] = dom.window[k];
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.CSS = { escape: (v) => String(v).replace(/([^\w-])/g, '\\$1') };
  dom.window.Element.prototype.getBoundingClientRect = function () { const on = !this.closest('[hidden]'); return { width: on ? 100 : 0, height: on ? 20 : 0, left: 0, top: 0, right: 100, bottom: 20 }; };
}
const $ = (s) => dom.window.document.querySelector(s), $$ = (s) => [...dom.window.document.querySelectorAll(s)];
before(async () => {
  page('');
  ({ sameKind, dataSeen, pattern } = await import('./sameKind.js')); ({ recordLists } = await import('./records.js'));
  ({ generateSelectors } = await import('./SelectorGenerator.js')); ({ findKindInPage } = await import('../replay/kindInPage.js'));
  ({ kindFor, kindSettles, kindTimeout, isNamed } = await import('../replay/kindUse.js'));
});

const card = ([name, price]) => `<div class="cell"><div data-testid="card"><button aria-label="Open details for ${name}"><p>${name}</p></button><button aria-label="Favorite"></button><span class="price">${price}</span><a href="/h/${name.toLowerCase().replace(/ /g, '-')}">View rates</a><button class="del">Remove ${name}</button></div></div>`;
const list = (items) => `<main><div class="cards">${items.map(card).join('')}</div></main>`;
const NY = [['The Lindenhof', '$210'], ['Nova Chelsea', '$180'], ['Harborview Marquis', '$320']], MIAMI = [['Harborview Miami', '$250'], ['Nova Wynwood', '$140'], ['South Beach', '$410']];
const kindAt = (el, more) => sameKind(el, generateSelectors(el), more);

describe('what is data on a page and what is not', () => {
  test('cards and table rows are records; a menu, a row of buttons, a switch and its label are not', () => {
    page(`${list(NY)}<nav><ul><li><a href="#a">Home page</a></li><li><a href="#b">Your trips</a></li><li><a href="#c">Settings</a></li></ul></nav>
      <div id="paging"><button>Go to the first page</button><button>Go to the previous page</button><button>Go to the next page</button></div>
      <div id="set"><div><label>Email me every week</label><input type="checkbox"></div><div><label>Text me about my trips</label><input type="checkbox"></div></div>`);
    assert.equal(recordLists($('[aria-label^="Open"]')).length > 0, true);
    for (const el of [...$$('nav a'), ...$$('#paging button'), ...$$('#set label')]) assert.equal(kindAt(el), null, el.textContent);
  });
  test('the words all of them begin or end with', () => {
    assert.deepEqual(pattern(['Open details for A', 'Open details for B C']), { start: 'Open details for ', end: '' });
    assert.deepEqual(pattern(['3 hours ago', '12 hours ago']), { start: '', end: ' hours ago' });
    assert.equal(pattern(['Nova', 'Harborview']), null);
  });
});

describe('the kind of a step', () => {
  test('a label with a name in it: by the words around the name, and never by the name', () => {
    page(list(NY));
    const kind = kindAt($('[aria-label^="Open"]'));
    assert.deepEqual(kind.reads, { from: 'aria-label', start: 'Open details for ', end: '' });
    assert.equal(kind.name, 'The Lindenhof');
    assert.ok(kind.selectors.length >= 2, kind.selectors.join('\n'));
    assert.ok(!kind.selectors.some(s => /Lindenhof/i.test(s)), kind.selectors.join('\n'));
    assert.ok(kind.names.some(n => /Lindenhof/.test(n)));
  });
  test('other data: the one in the same place; fewer items: the first', () => {
    page(list(NY)); const second = kindAt($$('[aria-label^="Open"]')[1]);
    page(list(MIAMI)); assert.equal(findKindInPage({ kind: second }).el, $$('[aria-label^="Open"]')[1]);
    page(list(MIAMI.slice(0, 1))); assert.equal(findKindInPage({ kind: second }).el, $('[aria-label^="Open"]'));
    page('<main><p>Nothing found</p></main>'); assert.equal(findKindInPage({ kind: second }), null);
  });
  test('a press lands on the words in the button: they are data, the button around them says what they are', () => {
    page(list(NY)); const kind = kindAt($$('[aria-label^="Open"] p')[1]);
    assert.ok(kind.selectors.some(s => /starts-with\(@aria-label, 'Open details for '\)\]\/\/p$/.test(s)), kind.selectors.join('\n'));
    assert.ok(!kind.selectors.some(s => /Nova|Chelsea/.test(s)));
    page(list(MIAMI)); assert.equal(findKindInPage({ kind, strict: true }).el, $$('[aria-label^="Open"] p')[1]);
  });
  test('"is shown" takes only what reads like the kind', () => {
    page(list(NY)); const kind = kindAt($('[aria-label^="Open"]'));
    page(list(MIAMI).replace(/Open details for/g, 'See'));
    assert.equal(findKindInPage({ kind, strict: true }), null);
  });
  test('a step that removes is about this one only', () => {
    page(list(NY));
    assert.equal(kindAt($('.del'), { acts: true }).only, true);
    assert.equal(kindAt($('[aria-label="Favorite"]'), { acts: true }).only, undefined);
    page(list(NY).replace(/(<button class="del">)(.*?)(<\/button>)/g, '$1<div>$2</div>$3'));
    assert.equal(kindAt($('.del div'), { acts: true }).only, true, 'the press lands on the words in the button');
  });
  test('the title of a panel that says nothing but the name: by the class around it, and by its place in the panel', () => {
    // As a real one is built: every word and address in it is the hotel's, the same title stands in it twice.
    const panel = (n) => `<div id="quick" role="dialog"><div><div class="bar"><h2>${n}</h2></div><div><div><a class="panel__name" href="/hotels/${n.toLowerCase().replace(/ /g, '-')}"><div>${n}</div></a></div><div><a href="#r"><div>(1,480 reviews)</div></a><div>4.4</div></div><button><div>View Property Website</div></button></div></div></div>`;
    const seen = dataSeen(); page(list(NY)); seen.add($('[aria-label^="Open"]'));
    page(list(NY) + panel('Nova Chelsea'));
    const at = $('#quick a > div'), kind = kindAt(at, { seen });
    assert.ok(kind, 'it has a kind'); assert.ok(!kind.selectors.some(s => /Nova/i.test(s)), kind.selectors.join('\n')); assert.ok(kind.selectors.length >= 2, kind.selectors.join('\n'));
    page(list(MIAMI) + panel('Nova Wynwood')); assert.equal(findKindInPage({ kind }).el, $('#quick a > div'));
    page(list(MIAMI)); assert.equal(findKindInPage({ kind }), null, 'the panel did not open: nothing is taken for its title');
  });
  test('the name of an item is its heading or its first words, not the next best text in it', () => {
    page(list(NY)); let kind = kindAt($('[aria-label^="Open"]'), { acts: true });
    assert.deepEqual([kind.name, kind.item], ['The Lindenhof', undefined]);
    kind = kindAt($('.del'), { acts: true });
    assert.equal(kind.item, 'The Lindenhof', 'the button that removes it is called after it');
  });
  test('what takes something away is told by its code or its icon as well; a bare icon counts as one', () => {
    const rows = (act) => `<main><div>${['Lease contract', 'Travel receipts', 'Birth certificate'].map((n, i) => `<div class="file"><h3>${n}</h3><span>${i + 3} pages</span><img alt="">${act}</div>`).join('')}</div></main>`;
    const at = (act, s) => { page(rows(act)); return kindAt($$('.file')[1].querySelector(s), { acts: true }); };
    for (const act of ['<button><svg><path/></svg></button>', '<button class="btn-trash"><svg></svg></button>', '<button aria-label="More"><i class="icon-delete"></i></button>', '<button data-testid="removeRow">x</button>', '<button><svg><title>Delete</title></svg></button>']) {
      const kind = at(act, 'button'); assert.ok(!kind || kind.only === true, act);
    }
    assert.equal(at('<button class="see">Open file</button>', 'button').only, undefined);
    assert.equal(at('<a href="/files/view"><svg></svg></a>', 'a').only, undefined, 'a link opens a page');
  });
  test('the title of a panel is data when its words were, in a list this recording touched', () => {
    const seen = dataSeen(); page(list(NY)); seen.add($('[aria-label^="Open"]'));
    const panel = '<main><div role="dialog" id="panel"><h2 class="hotel-title">The Lindenhof</h2><h3 class="part">Reviews</h3></div></main>';
    page(panel);
    assert.equal(kindAt($('.part'), { seen }), null, 'words nobody saw in a list stay what they are');
    const kind = kindAt($('.hotel-title'), { seen });
    page(panel.replace('The Lindenhof', 'Harborview Miami'));
    assert.equal(findKindInPage({ kind, strict: true }).el, $('.hotel-title'));
  });
});

describe('when another one may be taken', () => {
  const step = (more) => { page(list(NY)); const el = $('[aria-label^="Open"]'), l = generateSelectors(el); return [{ action_type: 'click', by_kind: sameKind(el, l), ...more }, l]; };
  const has = (...rules) => step({ action_type: 'assert-element-has', value: JSON.stringify({ rules }) });
  test('never for a step that asks that it is gone, is done only if shown, or was pointed at something else since', () => {
    assert.ok(kindFor(...step()));
    assert.equal(kindFor(...step({ only_if_shown: true })), null);
    assert.equal(kindFor(...step({ action_type: 'assert-element-not-visible' })), null);
    for (const name of ['hidden', 'absent']) assert.equal(kindFor(...has({ kind: 'state', name })), null, name);
    const [a, l] = step(); assert.equal(kindFor(a, ['#other', ...l]), null);
  });
  test('a rule on the words around the name is no demand for the name; one with the name waits for it', () => {
    assert.equal(kindFor(...has({ kind: 'attribute', name: 'aria-label', op: 'contains', value: 'Open details for' })).exact, false);
    assert.equal(kindFor(...has({ kind: 'attribute', name: 'aria-label', op: 'equals', value: 'Open details for The Lindenhof' })).exact, true);
    assert.equal(kindFor(...has({ kind: 'text', op: 'contains', value: 'Lindenhof' })).exact, true);
    assert.equal(kindFor(...has({ kind: 'state', name: 'enabled' })).strict, true);
  });
  test('not before what is there has stopped changing, and at once at the end', () => {
    const settles = kindSettles(20000, {}, false);
    assert.deepEqual([settles({ sig: 'a' }, 0), settles({ sig: 'a' }, 4900), settles({ sig: 'b' }, 5000), settles({ sig: 'b' }, 9900), settles({ sig: 'b' }, 10000)], [false, false, false, false, true]);
    assert.equal(kindSettles(100, {}, false)({ sig: 'a' }, 100), true);
    const short = kindSettles(20000, {}, false); short({ sig: 'a', short: true }, 0); assert.equal(short({ sig: 'a', short: true }, 9000), false);
  });
  test('data is waited for longer, once: when none came, the next step does not wait as long again', () => {
    const use = kindFor(...step());
    assert.deepEqual([kindTimeout(10000, use), kindTimeout(10000, use, true), kindTimeout(10000, { ...use, only: true }), kindTimeout(3000, use)], [30000, 10000, 10000, 3000]);
  });
  test('the price in the row of “Oak desk” is that one, whatever it is today', () => {
    const use = { kind: { item: 'Oak desk' }, named: ["//td[.='$120']", "//tr[.//td='Oak desk']/td[2]", "//td[2][.='$120']"] };
    assert.equal(isNamed(use, [use.named[1]]), true);
    assert.equal(isNamed({ ...use, kind: {} }, [use.named[1]]), false);
    assert.equal(isNamed(use, []), false);
  });
});
