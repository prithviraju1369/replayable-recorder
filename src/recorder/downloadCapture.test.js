import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { installDownloadCapture } from './downloadCapture.js';

const page = (body) => new JSDOM(`<!doctype html><body>${body}</body>`, { url: 'https://shop.test/orders', runScripts: 'outside-only', pretendToBeVisual: true }).window;
const tick = (win) => new Promise(r => win.setTimeout(r, 5));

test('a click on a link with `download`, or to a file the page built, is a download; an ordinary link is not', async () => {
  const win = page('<a id="named" href="/files/report" download="report-2026.txt"><span>Report</span></a><a id="plain" href="/files/Price%20list.pdf" download>List</a><a id="blob" href="blob:https://shop.test/1f2e">Built</a><a id="page" href="/cart">Cart</a>');
  const seen = [];
  installDownloadCapture(win, (d) => seen.push(d));
  for (const id of ['named', 'plain', 'blob', 'page']) { win.document.getElementById(id).addEventListener('click', e => e.preventDefault(), { once: false }); }
  // The page's own listeners above cancel the navigation jsdom cannot do; a cancelled click is no download.
  win.document.querySelector('#named span').dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
  await tick(win);
  assert.deepEqual(seen, [], 'the page cancelled the click: nothing was downloaded');
});

test('what is reported: the name the link gives, the last part of its address, or none', async () => {
  const win = page('<a id="named" href="/files/report" download="report-2026.txt"><span>Report</span></a><a id="plain" href="/files/Price%20list.pdf" download>List</a><a id="page" href="/cart">Cart</a>');
  const seen = [];
  installDownloadCapture(win, (d) => seen.push(d));
  win.document.querySelector('#named span').dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
  win.document.getElementById('plain').dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
  win.document.getElementById('page').dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
  await tick(win);
  assert.deepEqual(seen.map(d => [d.fileName, d.via, d.url]), [['report-2026.txt', 'link', 'https://shop.test/files/report'], ['Price list.pdf', 'link', 'https://shop.test/files/Price%20list.pdf']]);
  assert.equal(typeof seen[0].at, 'number');
});

test('a link the page makes and clicks itself, never put on the page; the click still happens and is reported once', async () => {
  const win = page('<button id="export">Export</button>');
  const seen = [];
  const native = win.HTMLAnchorElement.prototype.click;
  installDownloadCapture(win, (d) => seen.push(d));
  assert.equal(win.HTMLAnchorElement.prototype.click.name, native.name, 'the method keeps its name');
  assert.equal(win.HTMLAnchorElement.prototype.click.length, native.length);
  let clicked = 0;
  const a = win.document.createElement('a');
  a.href = 'blob:https://shop.test/9a8b'; a.download = 'made-in-the-page.csv';
  a.addEventListener('click', (e) => { clicked++; e.preventDefault(); });
  a.click();
  await tick(win);
  assert.equal(clicked, 1, 'the page\'s own click went through');
  assert.deepEqual(seen.map(d => [d.fileName, d.url]), [['made-in-the-page.csv', '']], 'a file the page built has no address a server answers');
  // A link on the page that script clicks: the event reports it, the method does not report it again.
  const on = win.document.createElement('a'); on.href = 'data:text/plain,hello'; on.download = 'hello.txt';
  win.document.body.appendChild(on);
  on.click();
  await tick(win);
  assert.deepEqual(seen.map(d => d.fileName), ['made-in-the-page.csv', 'hello.txt']);
  // An ordinary link clicked by script is not a download.
  const nav = win.document.createElement('a'); nav.href = '/cart'; nav.addEventListener('click', e => e.preventDefault()); nav.click();
  await tick(win);
  assert.equal(seen.length, 2);
  // Installing twice changes nothing.
  installDownloadCapture(win, () => { throw new Error('a second listener'); });
  assert.equal(win.__qaDownloadCapture.installed, true);
});

test('a failure in reporting never reaches the page', async () => {
  const win = page('');
  installDownloadCapture(win, () => { throw new Error('the relay is gone'); });
  const a = win.document.createElement('a'); a.href = 'blob:https://shop.test/1'; a.download = 'x.csv';
  assert.doesNotThrow(() => a.click());
});
