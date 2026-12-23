import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

let generateSelectors, chooseByConsensus, matchesOf, queryDeep, dom;
function page(html) {
  dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`);
  for (const k of ['document', 'window']) globalThis[k] = k === 'window' ? dom.window : dom.window.document;
  for (const k of ['Element', 'HTMLElement', 'Node', 'XPathResult', 'getComputedStyle']) globalThis[k] = k === 'getComputedStyle' ? dom.window.getComputedStyle.bind(dom.window) : dom.window[k];
  globalThis.CSS = { escape: (v) => String(v).replace(/([^\w-])/g, '\\$1') };
  // No layout here: a box for everything that is not hidden.
  dom.window.Element.prototype.getBoundingClientRect = function () { const on = !this.closest('[hidden]'); return { width: on ? 100 : 0, height: on ? 20 : 0, left: 0, top: 0, right: on ? 100 : 0, bottom: on ? 20 : 0 }; };
  return dom.window.document;
}
const $ = (s) => dom.window.document.querySelector(s), $$ = (s) => [...dom.window.document.querySelectorAll(s)];
// The way a run looks: every selector asked, what is on show kept, the most votes win.
const finds = (chain) => { const r = chooseByConsensus(chain.map(s => { const all = /^\(?\//.test(s) ? matchesOf(s) : queryDeep(s); return { all, visible: all.filter(e => !e.closest('[hidden]')) }; })); return r?.element ?? r?.el ?? r?.winner ?? null; };
before(async () => { page(''); ({ generateSelectors } = await import('./SelectorGenerator.js')); ({ chooseByConsensus } = await import('./consensus.js')); ({ matchesOf } = await import('./uniquenessResolver.js')); ({ queryDeep } = await import('./shadowQuery.js')); });

const card = (name, text = 'Add to cart') => `<div class="cell"><div class="box"><a href="/p/${name.toLowerCase().replace(/ /g, '-')}"><img alt="${name} on a table"></a><p>${name}</p><div><button type="button"><span>${text}</span></button></div></div></div>`;

describe('the search for selectors', () => {
  test('a second button of the same name waiting out of sight: still named, not placed', () => {
    page('<main><div id="start"><textarea></textarea><button aria-label="Send message"></button></div><div id="later" hidden><textarea></textarea><button aria-label="Send message"></button></div></main>');
    const shown = $('#start button'), chain = generateSelectors(shown);
    assert.ok(chain.length >= 4, chain.join('\n'));
    assert.ok(chain.some(s => /Send message/.test(s) && !/\[\d+\]/.test(s)), chain.join('\n'));
    assert.equal(finds(chain), shown);
  });

  test('cards in boxes in boxes: found by what is on the card, wherever the card goes', () => {
    page(`<div id="grid">${['Oak desk', 'Pine desk', 'Steel desk', 'Glass desk'].map(n => card(n)).join('')}</div>`);
    const pine = $$('button')[1], chain = generateSelectors(pine);
    assert.ok(chain.filter(s => /pine/i.test(s)).length >= 3, chain.join('\n'));
    const grid = $('#grid'); grid.append(grid.children[0]); grid.prepend(grid.children[2]);
    assert.equal(finds(chain), pine);
  });

  test('no single change leaves it with nothing', () => {
    page(`<div id="grid">${['Oak desk', 'Pine desk', 'Steel desk'].map(n => card(n)).join('')}</div>`);
    const pine = $$('button')[1], chain = generateSelectors(pine), box = pine.closest('.cell');
    const change = [[() => box.querySelector('p'), 'textContent', 'Renamed'], [() => box.querySelector('img'), 'alt', 'Another picture'], [() => box.querySelector('a'), 'href', '/new-address'], [() => pine.firstElementChild, 'textContent', 'Buy']];
    for (const [of, prop, value] of change) { const el = of(), was = el[prop]; el[prop] = value; assert.equal(finds(chain), pine, `${prop} changed: ${chain.join('\n')}`); el[prop] = was; }
  });

  test('a cell of a table is said by its row and its column', () => {
    page('<table><thead><tr><th>Name</th><th>Due</th><th>Paid</th></tr></thead><tbody><tr><td>Smith</td><td>$5</td><td>$1</td></tr><tr><td>Doe</td><td>$5</td><td>$1</td></tr></tbody></table>');
    const cell = $$('td')[4], chain = generateSelectors(cell);
    assert.ok(chain.some(s => /'Doe'/.test(s) && /'Due'/.test(s)), chain.join('\n'));
  });

  test('its own words changed: never the button of the next card', () => {
    page(`<div id="grid">${['Oak desk', 'Pine desk'].map(n => card(n)).join('')}</div>`);
    const oak = $$('button')[0], chain = generateSelectors(oak);
    oak.textContent = 'Sold out';
    const got = finds(chain);
    assert.ok(got === oak || got === null, chain.join('\n'));
  });

  test('names a build or a render makes up are in no selector', () => {
    page('<div id="demo-_R_7id9l7aqll6_"><p>Volume</p><button class="css-1x2y3z" id=":r1a:">Mute</button><button class="css-9x8y7z" id=":r1b:">Louder</button></div>');
    for (const s of generateSelectors($$('button')[0])) assert.doesNotMatch(s, /_R_7|r1a|css-1x/, s);
  });

  test('a made-up name that reads like a word, beside one that does not, is in no selector', () => {
    page('<div><div class="sc-8e1fb296-3 kgaHyo"><span></span><span></span></div><div class="sc-8e1fb296-4 ixyuNP"><span></span><span></span></div></div>');
    for (const e of $$('div div, span')) for (const s of generateSelectors(e)) assert.doesNotMatch(s, /kgaHyo|ixyuNP|sc-8e/, s);
  });

  test('its card gone: nothing is found, not the button of the next card', () => {
    page(`<div id="grid">${['Oak desk', 'Pine desk', 'Steel desk', 'Glass desk'].map(n => card(n)).join('')}</div>`);
    const pine = $$('button')[1], chain = generateSelectors(pine).filter(s => !s.startsWith('/html'));
    pine.closest('.cell').remove();
    assert.equal(finds(chain), null, chain.join('\n'));
  });

  test('the button of its card gone, the card still there: not the button of the next card either', () => {
    page(`<div id="grid">${['Oak desk', 'Pine desk', 'Steel desk'].map(n => card(n)).join('')}</div>`);
    const pine = $$('button')[1], chain = generateSelectors(pine).filter(s => !s.startsWith('/html'));
    pine.remove();
    assert.equal(finds(chain), null, chain.join('\n'));
  });

  test('no selector is kept twice', () => {
    page(`<div id="grid">${['Oak desk', 'Pine desk', 'Steel desk'].map(n => card(n)).join('')}</div>`);
    for (const e of $$('button, p, img, a, .box')) { const chain = generateSelectors(e); assert.equal(new Set(chain).size, chain.length, chain.join('\n')); }
  });

  test('the same page gives the same selectors', () => {
    page(`<div>${['Oak desk', 'Pine desk'].map(n => card(n)).join('')}</div>`);
    assert.deepEqual(generateSelectors($$('button')[1]), generateSelectors($$('button')[1]));
  });
});
