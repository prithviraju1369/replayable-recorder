// A site's next build makes up its class names anew, and the same question brings other
// data. What the recorder saved must still find the same things: nothing it saves may stand
// on a made-up name. Pages written the way five kinds of tools write them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const window = new JSDOM('<!doctype html><body></body>', { url: 'https://site.test/' }).window;
for (const k of ['document', 'XPathResult', 'Element', 'Node', 'NodeFilter']) global[k] = k === 'document' ? window.document : window[k];
global.window = window;
global.getComputedStyle = window.getComputedStyle.bind(window);
global.CSS = { escape: (s) => String(s).replace(/([^a-zA-Z0-9_-])/g, '\\$1') };
const { listCandidates, listFromExamples } = await import('./listTree.js');
const { generateSelectors } = await import('../selectors/SelectorGenerator.js');
const { queryDeep } = await import('../selectors/shadowQuery.js');

// [a build's names, the next build's names]: box, card, inner, title.
const TOOLS = {
  'styled-components': [['sc-99c95ea1-0 YJaos', 'sc-99c95ea1-1 doKKil', 'sc-8e1fb296-2 HserYI', 'sc-8e1fb296-3 dGdmVc'], ['sc-1f0ab2c4-0 kTRbnE', 'sc-1f0ab2c4-1 jXwQpL', 'sc-77aa10bc-2 FasMar', 'sc-77aa10bc-3 bZxKqW']],
  Emotion: [['css-1x2y3z', 'css-vynzosf', 'css-175oi2r', 'css-aqxrkkw'], ['css-9k8j7h', 'css-lxykrwl', 'css-18t94o4', 'css-buqhkam']],
  'CSS modules': [['List_box__3xK9a', 'List_card__x7Gh2', 'List_inner__HqyY6', 'List_title__UsAR3'], ['List_box__p0Qw1', 'List_card__9sDf4', 'List_inner__Zx5Cv', 'List_title__Mn7Bv']],
  'atomic sheets': [['x1i10hfl x78zum5', 'x1n2onr6', 'x1lliihq x6ikm8r', 'xzsf02u x1s688f'], ['x9f619a xh8yej3', 'x2lah0s x1a2a7pz', 'xdt5ytf x5yr21d', 'x1qjc9v5 x1q0g3np']],
  'scoped styles': [['svelte-1x2y3z', 'svelte-1x2y3z', 'svelte-9a8b7c', 'svelte-9a8b7c'], ['svelte-k3j2h1', 'svelte-k3j2h1', 'svelte-q5w6e7', 'svelte-q5w6e7']],
};
const pageOf = ([box, card, inner, title], names) => `<main><h1>Results</h1><p>For you</p><div class="${box}">${names.map(n => `<div class="${card}"><img alt=""><div class="${inner}"><p class="${title}">${n}</p><span>Open today</span></div></div>`).join('')}</div></main>`;
const titles = () => Array.from(document.querySelectorAll('main p')).slice(1);

for (const [tool, [now, next]] of Object.entries(TOOLS)) test(`${tool}: a list and its box are found after the next build`, () => {
  document.body.innerHTML = pageOf(now, ['Harbour Inn', 'Lake House', 'Old Mill']);
  const made = now.join(' ').split(' ');
  const [a, b] = titles();
  const list = [].concat(listFromExamples([a, b]) || []).find(c => c.items);
  assert.ok(list, 'a list from two examples');
  assert.equal(list.count, 3);
  const box = generateSelectors(list.container);
  const saved = [...box, list.items.selector, ...listCandidates(a).filter(c => c.items).map(c => c.items.selector), ...generateSelectors(a)];
  for (const s of saved) for (const name of made) assert.ok(!s.includes(name), `${s} stands on ${name}`);

  document.body.innerHTML = pageOf(next, ['Rose Hotel', 'City Rooms', 'The Barn', 'Sea View']);
  const again = box.map(s => queryDeep(s)).find(els => els.length === 1);
  assert.ok(again, `the box is found again (${box.join(' | ')})`);
  assert.deepEqual(Array.from(again[0].querySelectorAll(list.items.selector), e => e.textContent), ['Rose Hotel', 'City Rooms', 'The Barn', 'Sea View']);
});
