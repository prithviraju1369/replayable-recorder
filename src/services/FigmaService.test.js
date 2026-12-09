import { test } from 'node:test';
import assert from 'node:assert/strict';
import FigmaService from './FigmaService.js';

function withMockedFetch(responseBody, fn) {
  return async () => {
    const original = global.fetch;
    const calls = [];
    global.fetch = async (url, opts) => { calls.push({ url, opts }); return { ok: true, json: async () => responseBody }; };
    try { await fn(calls); } finally { global.fetch = original; }
  };
}

test(
  'getNodeData: calls the backend proxy with the project id, not Figma directly',
  withMockedFetch({ ok: true, data: { id: '1:1', name: 'Button' } }, async (calls) => {
    const result = await FigmaService.getNodeData('http://backend', 'key123', 'proj1', '1:1');
    assert.equal(calls[0].url, 'http://backend/api/projects/proj1/figma/nodes/1:1');
    assert.equal(calls[0].opts.headers.Authorization, 'Bearer key123');
    assert.deepEqual(result, { id: '1:1', name: 'Button' });
  })
);

test(
  'getNodeData: with an ad-hoc override, sends figmaToken/figmaFileKey as headers, not a query string',
  withMockedFetch({ ok: true, data: {} }, async (calls) => {
    await FigmaService.getNodeData('http://backend', 'key123', 'proj1', '1:1', { figmaToken: 'adhoc', figmaFileKey: 'file1' });
    assert.equal(calls[0].url, 'http://backend/api/projects/proj1/figma/nodes/1:1');
    assert.equal(calls[0].opts.headers['X-Figma-Override-Token'], 'adhoc');
    assert.equal(calls[0].opts.headers['X-Figma-Override-File-Key'], 'file1');
  })
);

test(
  'getNodeImages: POSTs nodeIds in the body to the batch images route',
  withMockedFetch({ ok: true, data: { 'a': 'url-a' } }, async (calls) => {
    const result = await FigmaService.getNodeImages('http://backend', 'key123', 'proj1', ['a', 'b']);
    assert.equal(calls[0].url, 'http://backend/api/projects/proj1/figma/images');
    assert.equal(calls[0].opts.method, 'POST');
    assert.deepEqual(JSON.parse(calls[0].opts.body), { nodeIds: ['a', 'b'] });
    assert.equal(calls[0].opts.headers['X-Figma-Override-Token'], undefined);
    assert.deepEqual(result, { 'a': 'url-a' });
  })
);

test(
  'getNodeImages: with an ad-hoc override, sends it as headers, not mixed into the body',
  withMockedFetch({ ok: true, data: {} }, async (calls) => {
    await FigmaService.getNodeImages('http://backend', 'key123', 'proj1', ['a'], { figmaToken: 'adhoc', figmaFileKey: 'file1' });
    assert.deepEqual(JSON.parse(calls[0].opts.body), { nodeIds: ['a'] });
    assert.equal(calls[0].opts.headers['X-Figma-Override-Token'], 'adhoc');
    assert.equal(calls[0].opts.headers['X-Figma-Override-File-Key'], 'file1');
  })
);

test('extractStyles: unchanged pure behavior (no network, no token needed)', () => {
  const node = { absoluteBoundingBox: { width: 100, height: 50 }, type: 'TEXT', opacity: 1, visible: true };
  const styles = FigmaService.extractStyles(node);
  assert.equal(styles.width.value, 100);
});
