import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileNameFromDisposition, fileNameFromUrl, downloadFromResponse, mergeDownloads, defaultDownloadRules } from './downloadDetect.js';

const response = (headers, extra = {}) => ({ type: 'main_frame', statusCode: 200, url: 'https://shop.test/export/orders?month=11', responseHeaders: Object.entries(headers).map(([name, value]) => ({ name, value })), ...extra });

test('the name a server gives a file', () => {
  assert.equal(fileNameFromDisposition('attachment; filename="orders-2026-11.csv"'), 'orders-2026-11.csv');
  assert.equal(fileNameFromDisposition('attachment; filename=report.pdf; size=12'), 'report.pdf');
  assert.equal(fileNameFromDisposition("attachment; filename=\"plain.pdf\"; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf"), 'résumé.pdf', 'the encoded form wins, as in the browser');
  assert.equal(fileNameFromDisposition('attachment; filename="..\\\\..\\\\evil.exe"'), 'evil.exe', 'a path in a name is only its last part');
  assert.equal(fileNameFromDisposition('attachment'), '');
  assert.equal(fileNameFromUrl('https://shop.test/files/My%20report.pdf?x=1'), 'My report.pdf');
  assert.equal(fileNameFromUrl('blob:https://shop.test/3f1c'), '');
});

test('a navigation the browser saves as a file is a download; a page it shows is not', () => {
  assert.deepEqual(downloadFromResponse(response({ 'Content-Disposition': 'attachment; filename="orders.csv"', 'Content-Type': 'text/csv' }), 1000), { fileName: 'orders.csv', via: 'response', url: 'https://shop.test/export/orders?month=11', at: 1000 });
  assert.equal(downloadFromResponse(response({ 'content-type': 'application/zip' }), 1).fileName, 'orders', 'no name from the server: the address gives it');
  assert.equal(downloadFromResponse(response({ 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 1).via, 'response');
  assert.equal(downloadFromResponse(response({ 'content-type': 'text/html; charset=utf-8' })), null);
  assert.equal(downloadFromResponse(response({ 'content-type': 'application/pdf', 'content-disposition': 'inline; filename="shown.pdf"' })), null, 'a PDF the browser shows is a page');
  assert.equal(downloadFromResponse(response({ 'content-type': 'application/json' })), null);
  assert.equal(downloadFromResponse(response({ 'content-disposition': 'attachment; filename="x.csv"' }, { statusCode: 404 })), null, 'an error page is not a file');
  assert.equal(downloadFromResponse(response({ 'content-disposition': 'attachment; filename="x.csv"' }, { type: 'xmlhttprequest' })), null, 'a request the page makes itself is the page\'s business');
});

test('a link and the server\'s answer to the same address are one download, with the name the browser uses', () => {
  const url = 'https://shop.test/files/report';
  assert.deepEqual(mergeDownloads([{ fileName: 'report.txt', via: 'link', url, at: 1000 }, { fileName: 'report-final.txt', via: 'response', url, at: 1400 }]), [{ fileName: 'report-final.txt', via: 'response', at: 1000 }]);
  // The answer can reach the worker before the link's own sign does: the times decide, not the order of arrival.
  assert.deepEqual(mergeDownloads([{ fileName: 'report-final.txt', via: 'response', url, at: 1400 }, { fileName: 'report.txt', via: 'link', url, at: 1000 }]), [{ fileName: 'report-final.txt', via: 'response', at: 1000 }]);
});

test('two downloads a moment apart are never one: a replay makes them faster than a person does', () => {
  // A server\'s file, then a file the page built (no address a server answers), then a download link.
  const fast = [{ fileName: 'orders.csv', via: 'response', url: 'https://shop.test/export.csv', at: 1000 }, { fileName: 'made-in-the-page.csv', via: 'link', url: '', at: 1300 }, { fileName: 'price-list.txt', via: 'link', url: 'https://shop.test/files/list', at: 1600 }];
  assert.deepEqual(mergeDownloads(fast).map(d => d.fileName), ['orders.csv', 'made-in-the-page.csv', 'price-list.txt']);
  // A built file, then a server\'s file: a link without an address never takes an answer.
  assert.deepEqual(mergeDownloads([{ fileName: 'built.csv', via: 'link', url: '', at: 1000 }, { fileName: 'orders.csv', via: 'response', url: 'https://shop.test/export.csv', at: 1200 }]).map(d => d.fileName), ['built.csv', 'orders.csv']);
  assert.deepEqual(mergeDownloads([{ fileName: 'a.csv', via: 'link', url: 'https://shop.test/a', at: 1000 }, { fileName: 'b.csv', via: 'response', url: 'https://shop.test/b', at: 1200 }]).length, 2, 'another address: another file');
  assert.deepEqual(mergeDownloads([{ fileName: 'a.csv', via: 'link', url: 'https://shop.test/a', at: 1000 }, { fileName: 'a.csv', via: 'response', url: 'https://shop.test/a', at: 9000 }]).length, 2, 'far apart: the same link pressed again');
  assert.deepEqual(mergeDownloads([{ fileName: 'a.csv', via: 'link', url: 'https://shop.test/a', at: 1000 }, { fileName: 'a1.csv', via: 'response', url: 'https://shop.test/a', at: 1100 }, { fileName: 'a2.csv', via: 'response', url: 'https://shop.test/a', at: 1200 }]).map(d => d.fileName), ['a1.csv', 'a2.csv'], 'a joined pair does not take a second answer');
  assert.deepEqual(mergeDownloads(null), []);
});

test('what a recorded download checks until the person says more', () => {
  assert.deepEqual(defaultDownloadRules('price-list.pdf'), [{ kind: 'name', op: 'equals', value: 'price-list.pdf' }, { kind: 'size', op: 'notEmpty' }]);
  assert.deepEqual(defaultDownloadRules('orders-2026-11.csv'), [{ kind: 'size', op: 'notEmpty' }], 'a name with a number changes from run to run');
  assert.deepEqual(defaultDownloadRules('download'), [{ kind: 'size', op: 'notEmpty' }]);
});
