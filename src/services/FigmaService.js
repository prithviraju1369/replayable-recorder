import { backendFetch } from './backendFetch.js';

// Every Figma read goes through the platform, which uses the token saved on the project:
// a token never reaches this extension. `file` is the Figma file a read is about (a file's
// key): the one a pasted link names, or the one a design check holds. A refusal carries
// the platform's own sentence and its `code` (FIGMA_NOT_CONFIGURED, BAD_LINK,
// FIGMA_TOKEN_REFUSED, FIGMA_FILE_NOT_FOUND, FIGMA_LIMIT, …).
async function answer(res) {
  let body = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  if (!res.ok || !body?.ok) throw Object.assign(new Error(body?.error || `Replayable answered ${res.status}`), { code: body?.code || null, status: res.status });
  return body.data;
}
const query = (params) => {
  const q = Object.entries(params).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  return q ? `?${q}` : '';
};
async function proxyGet(backendUrl, apiKey, path) {
  return answer(await backendFetch(`${backendUrl}${path}`, { headers: { Authorization: `Bearer ${apiKey}` } }));
}
async function proxyPost(backendUrl, apiKey, path, body) {
  return answer(await backendFetch(`${backendUrl}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` }, body: JSON.stringify(body),
  }));
}

const FigmaService = {
  // What a pasted link shows: { file: { key, name }, page, pages, from, designs: [row] },
  // a row being { id, name, type, width, height, text?, children?, more? }. With `file`
  // and `node` instead of `link`: what is inside one row (a page, or a frame cut short).
  async listDesigns(backendUrl, apiKey, projectId, { link = null, file = null, node = null } = {}) {
    return proxyGet(backendUrl, apiKey, `/api/projects/${projectId}/figma/designs${query(link ? { link } : { file, node })}`);
  },

  // Several designs of one file in one read: { id: node | null }. `fresh` asks Figma again
  // (a run does; the recorder's list may be two minutes old).
  async getNodes(backendUrl, apiKey, projectId, file, ids, { fresh = false } = {}) {
    if (!ids || !ids.length) return {};
    return proxyPost(backendUrl, apiKey, `/api/projects/${projectId}/figma/nodes`, { file: file || null, ids, fresh });
  },

  async getNodeData(backendUrl, apiKey, projectId, nodeId, file = null, { fresh = false } = {}) {
    return proxyGet(backendUrl, apiKey, `/api/projects/${projectId}/figma/nodes/${encodeURIComponent(nodeId)}${query({ file: typeof file === 'string' ? file : null, fresh: fresh ? 1 : null })}`);
  },
};
export default FigmaService;
