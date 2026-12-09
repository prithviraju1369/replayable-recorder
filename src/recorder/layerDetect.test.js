import { JSDOM } from 'jsdom';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { isInLayer } from './layerDetect.js';

const dom = new JSDOM('<html><body></body></html>', { url: 'https://example.com/' });
const win = dom.window;
const doc = win.document;
Object.defineProperty(win, 'innerWidth', { value: 1000, configurable: true });
Object.defineProperty(win, 'innerHeight', { value: 800, configurable: true });
// jsdom lays nothing out: each element says its box in data-rect="left,top,width,height".
win.HTMLElement.prototype.getBoundingClientRect = function () {
  const [left, top, width, height] = (this.dataset.rect || '0,0,0,0').split(',').map(Number);
  return { left, top, width, height, right: left + width, bottom: top + height };
};
const html = (s) => { doc.body.innerHTML = s; return doc.querySelector('[data-target]'); };
beforeEach(() => { doc.body.innerHTML = ''; });

test('a dialog by role, aria-modal or the native element', () => {
  assert.equal(isInLayer(html('<div role="dialog"><button data-target>OK</button></div>'), win), true);
  assert.equal(isInLayer(html('<div role="alertdialog"><span><a data-target>Yes</a></span></div>'), win), true);
  assert.equal(isInLayer(html('<div aria-modal="true"><button data-target>OK</button></div>'), win), true);
  assert.equal(isInLayer(html('<dialog open><button data-target>OK</button></dialog>'), win), true);
});

test('a fixed layer covering much of the viewport, or a fixed bar at its bottom', () => {
  assert.equal(isInLayer(html('<div style="position:fixed" data-rect="100,100,600,400"><button data-target>Accept</button></div>'), win), true);
  assert.equal(isInLayer(html('<div style="position:fixed" data-rect="0,700,1000,100"><button data-target>Accept</button></div>'), win), true);
  // A small fixed widget (a chat bubble) is not a layer.
  assert.equal(isInLayer(html('<div style="position:fixed" data-rect="900,700,80,80"><button data-target>Chat</button></div>'), win), false);
  // A fixed site header is the page itself.
  assert.equal(isInLayer(html('<header style="position:fixed" data-rect="0,0,1000,64"><a data-target>Home</a></header>'), win), false);
});

test('a consent manager root, recognised by its id, whatever it says', () => {
  assert.equal(isInLayer(html('<div id="onetrust-banner-sdk"><div><button data-target>Tout accepter</button></div></div>'), win), true);
});

test('an ordinary element in the page flow', () => {
  assert.equal(isInLayer(html('<main><section><button data-target>Add to cart</button></section></main>'), win), false);
  assert.equal(isInLayer(null, win), false);
});

test('inside a shadow root under a dialog host', () => {
  doc.body.innerHTML = '<div role="dialog" id="host"></div>';
  const root = doc.getElementById('host').attachShadow({ mode: 'open' });
  root.innerHTML = '<button>OK</button>';
  assert.equal(isInLayer(root.querySelector('button'), win), true);
});
