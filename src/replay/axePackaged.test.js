// The copy of axe-core the recorder ships: readable, without the part the Chrome Web Store
// refuses (scripts/axeForStore.cjs), and still a working axe.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { readableAxe, FORBIDDEN } = require(path.join(root, 'scripts/axeForStore.cjs'));
const published = fs.readFileSync(path.join(root, 'node_modules/axe-core/axe.js'), 'utf8');

test('the shipped axe-core has no hidden iframe, no ActiveX document and no script written into a frame', () => {
  // the published file has them: this is what the store's reviewer quoted
  for (const re of FORBIDDEN) assert.match(published, re);
  const shipped = readableAxe(published);
  for (const re of FORBIDDEN) assert.doesNotMatch(shipped, re);
  assert.doesNotMatch(shipped, /createElement\(['"]iframe['"]\)[\s\S]{0,400}\.write\(/);
});

test('only that one part is changed, and the change is said in the file', () => {
  const shipped = readableAxe(published);
  const a = published.split('\n'); const b = shipped.split('\n');
  let head = 0; while (head < a.length && a[head] === b[head]) head += 1;
  let tail = 0; while (tail < a.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  const taken = a.slice(head, a.length - tail); const put = b.slice(head, b.length - tail);
  assert.ok(taken.length > 30 && taken.length < 60, `${taken.length} lines taken out`);
  assert.ok(put.length <= 6, `${put.length} lines in their place`);
  assert.ok(taken.join('\n').includes('NullProtoObjectViaIFrame'));
  assert.match(put.join('\n'), /Changed for the Replayable Recorder/);
  assert.match(put.join('\n'), /module\.exports = Object\.create;/);
  // readable: the library's own file, not its minified one
  assert.ok(shipped.split('\n').length > 30000);
  assert.match(fs.readFileSync(path.join(root, 'scripts/axe-core-CHANGES.txt'), 'utf8'), /one change/);
});

test('an upgrade of axe-core that moves that code fails the build instead of shipping it', () => {
  assert.throws(() => readableAxe(published.replace("var SCRIPT = 'script';", "var SCRIPT = 'scr' + 'ipt';")), /axe-core has changed/);
  assert.throws(() => readableAxe(published + "\nvar x = new ActiveXObject('htmlfile');\n"), /still holds/);
});

test('the shipped axe-core still scans a page', async () => {
  const dom = new JSDOM('<!doctype html><html lang="en"><head><title>Shop</title></head><body><main><h1>Shop</h1><img src="a.png"><button></button></main></body></html>', { runScripts: 'outside-only', pretendToBeVisual: true });
  dom.window.eval(readableAxe(published));
  assert.equal(typeof dom.window.axe.run, 'function');
  assert.equal(dom.window.axe.version, require(path.join(root, 'node_modules/axe-core/package.json')).version);
  const result = await dom.window.axe.run(dom.window.document, { runOnly: { type: 'rule', values: ['image-alt', 'button-name'] } });
  assert.equal(Array.from(result.violations, v => v.id).sort().join(' '), 'button-name image-alt');
});

test('the package takes the changed file, and the service worker loads that one', () => {
  const config = fs.readFileSync(path.join(root, 'webpack.config.js'), 'utf8');
  assert.match(config, /from: 'node_modules\/axe-core\/axe\.js', to: 'vendor\/axe\.js', transform: \(content\) => readableAxe\(/);
  assert.doesNotMatch(config, /axe\.min\.js'/);
  const worker = fs.readFileSync(path.join(root, 'src/background/serviceWorker.js'), 'utf8');
  assert.equal(worker.match(/files: \['vendor\/axe\.js'\]/g).length, 2);
  assert.doesNotMatch(worker, /axe\.min\.js/);
});
