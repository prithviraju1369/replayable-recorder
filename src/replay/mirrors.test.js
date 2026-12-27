// Code that must be the same text in the extension's in-browser replay and in the runner.
// Compared only when the platform repo is checked out next to this one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ext = path.resolve(here, '..');
const runner = path.resolve(here, '../../../replayable/runner/src');
const read = (p) => fs.readFileSync(p, 'utf8');
const core = (text) => { const a = text.indexOf('// ── shared core'), b = text.indexOf('// ── end shared core'); assert.ok(a >= 0 && b > a, 'shared core markers'); return text.slice(a, b); };
const skip = !fs.existsSync(runner) && 'platform repo not checked out next to this one';

test('whole-file mirrors are identical', { skip }, () => {
  for (const name of ['urlPattern.js', 'placeholderFiles.js', 'pageStyles.js', 'turnedOff.js', 'otherSite.js', 'selectorVariables.js', 'wordsFit.js', 'wordsFit.cases.js', 'networkRules.js']) {
    assert.equal(read(path.join(ext, 'replay', name)), read(path.join(runner, 'engine', name)), `${name} differs between extension src/replay and runner/src/engine`);
  }
});

test('shared-core blocks are identical', { skip }, () => {
  assert.equal(core(read(path.join(ext, 'inspector/PropertyComparator.js'))), core(read(path.join(runner, 'services/comparisonService.js'))), 'PropertyComparator.js vs comparisonService.js');
  assert.equal(core(read(path.join(ext, 'replay/figmaStyles.js'))), core(read(path.join(runner, 'services/figmaService.js'))), 'replay/figmaStyles.js vs figmaService.js');
  assert.equal(core(read(path.join(ext, 'replay/designReport.js'))), core(read(path.join(runner, 'engine/visualChecker.js'))), 'replay/designReport.js vs visualChecker.js');
});

// Finding a recorded frame by its address: the same functions and the same failure sentence.
const frameCore = (text) => { const a = text.indexOf('// ── shared with the extension'), b = text.indexOf('// ── end shared ──'); assert.ok(a >= 0 && b > a, 'frame markers'); return text.slice(a, b); };
test('frame matching is identical', { skip }, () => {
  assert.equal(frameCore(read(path.join(ext, 'replay/frameMatch.js'))), frameCore(read(path.join(runner, 'engine/frames.js'))), 'engine/frames.js vs replay/frameMatch.js');
});
