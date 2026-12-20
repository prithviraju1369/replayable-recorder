import { test } from 'node:test';
import assert from 'node:assert/strict';
import FigmaService from './FigmaService.js';

function withMockedFetch(responseBody, fn) {
  return async () => {
    const original = global.fetch;
    const calls = [];
    global.fetch = async (url, opts) => { calls.push({ url, opts }); return { ok: responseBody.ok !== false, status: responseBody.ok === false ? 400 : 200, json: async () => responseBody }; };
    try { await fn(calls); } finally { global.fetch = original; }
  };
}

test(
  'getNodeData: asks the platform (never Figma) and names the file the check holds',
  withMockedFetch({ ok: true, data: { id: '1:1', name: 'Button' } }, async (calls) => {
    const result = await FigmaService.getNodeData('http://backend', 'key123', 'proj1', '1:1', 'FILE9');
    assert.equal(calls[0].url, 'http://backend/api/projects/proj1/figma/nodes/1%3A1?file=FILE9');
    assert.equal(calls[0].opts.headers.Authorization, 'Bearer key123');
    assert.deepEqual(result, { id: '1:1', name: 'Button' });
    await FigmaService.getNodeData('http://backend', 'key123', 'proj1', '1:1');
    assert.equal(calls[1].url, 'http://backend/api/projects/proj1/figma/nodes/1%3A1', 'no file: the one the project had before');
  })
);

test(
  'no token ever leaves the extension: nothing but the sign-in is sent',
  withMockedFetch({ ok: true, data: {} }, async (calls) => {
    await FigmaService.getNodeData('http://backend', 'key123', 'proj1', '1:1', { figmaToken: 'adhoc', figmaFileKey: 'file1' });
    await FigmaService.getNodes('http://backend', 'key123', 'proj1', 'F', ['1:1']);
    for (const c of calls) {
      assert.deepEqual(Object.keys(c.opts.headers).filter(h => /figma|token/i.test(h)), []);
      assert.ok(!/adhoc/.test(c.url + (c.opts.body || '')));
    }
  })
);

test(
  'listDesigns: a pasted link goes as `link`; the inside of a row as `file` and `node`',
  withMockedFetch({ ok: true, data: { file: { key: 'F', name: 'Shop' }, designs: [] } }, async (calls) => {
    const found = await FigmaService.listDesigns('http://backend', 'k', 'p1', { link: 'https://www.figma.com/design/F/Shop?node-id=1-2' });
    assert.equal(calls[0].url, `http://backend/api/projects/p1/figma/designs?link=${encodeURIComponent('https://www.figma.com/design/F/Shop?node-id=1-2')}`);
    assert.equal(found.file.name, 'Shop');
    await FigmaService.listDesigns('http://backend', 'k', 'p1', { file: 'F', node: '1:2' });
    assert.equal(calls[1].url, 'http://backend/api/projects/p1/figma/designs?file=F&node=1%3A2');
  })
);

test(
  'getNodes: several designs of one file in one request',
  withMockedFetch({ ok: true, data: { '1:1': { id: '1:1' }, '1:2': null } }, async (calls) => {
    const nodes = await FigmaService.getNodes('http://backend', 'k', 'p1', 'F', ['1:1', '1:2'], { fresh: true });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'http://backend/api/projects/p1/figma/nodes');
    assert.deepEqual(JSON.parse(calls[0].opts.body), { file: 'F', ids: ['1:1', '1:2'], fresh: true });
    assert.equal(nodes['1:2'], null);
    assert.deepEqual(await FigmaService.getNodes('http://backend', 'k', 'p1', 'F', []), {});
    assert.equal(calls.length, 1, 'nothing to read, nothing asked');
  })
);

test(
  'a refusal carries the platform\'s sentence and its code',
  withMockedFetch({ ok: false, code: 'FIGMA_TOKEN_REFUSED', error: 'Figma refused the project\'s token.' }, async () => {
    await assert.rejects(() => FigmaService.listDesigns('http://backend', 'k', 'p1', { link: 'x' }), (err) => err.code === 'FIGMA_TOKEN_REFUSED' && /refused/.test(err.message));
  })
);
