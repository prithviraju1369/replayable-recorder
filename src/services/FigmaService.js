import { backendFetch } from './backendFetch.js';
import { extractStyles as extractReplayStyles } from '../replay/figmaStyles.js';
// The ad-hoc override travels via headers, not a query string or request body —
// a query string would land in server/proxy access logs even though this is a
// transient, user-pasted, one-off credential rather than a stored long-lived secret.
function overrideHeaders(override) {
  if (!override?.figmaToken || !override?.figmaFileKey) return {};
  return { 'X-Figma-Override-Token': override.figmaToken, 'X-Figma-Override-File-Key': override.figmaFileKey };
}

async function proxyGet(backendUrl, apiKey, path, override) {
  const res = await backendFetch(`${backendUrl}${path}`, {
    headers: { Authorization: `Bearer ${apiKey}`, ...overrideHeaders(override) },
  });
  const body = await res.json();
  if (!res.ok || !body.ok) throw new Error(body.error || `Backend returned ${res.status}`);
  return body.data;
}

const FigmaService = {
  async getNodeData(backendUrl, apiKey, projectId, nodeId, override) {
    return proxyGet(backendUrl, apiKey, `/api/projects/${projectId}/figma/nodes/${nodeId}`, override);
  },

  async getNodeImage(backendUrl, apiKey, projectId, nodeId, override) {
    return proxyGet(backendUrl, apiKey, `/api/projects/${projectId}/figma/nodes/${nodeId}/image`, override);
  },

  async getNodeImages(backendUrl, apiKey, projectId, nodeIds, override) {
    if (!nodeIds.length) return {};
    const res = await backendFetch(`${backendUrl}/api/projects/${projectId}/figma/images`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`, ...overrideHeaders(override) },
      body: JSON.stringify({ nodeIds }),
    });
    const body = await res.json();
    if (!res.ok || !body.ok) return {};
    return body.data || {};
  },

  async fetchContentChildren(backendUrl, apiKey, projectId, parentNodeId, override) {
    return proxyGet(backendUrl, apiKey, `/api/projects/${projectId}/figma/nodes/${parentNodeId}/children`, override);
  },

  // The inspector's entries ({ value, eligible, auto }) over the ONE extraction replay
  // uses (replay/figmaStyles.js, mirrored from the runner's figmaService): same property
  // set and values (font style, the "none" defaults for text decoration and case, per-corner
  // radii, border, gap), so the live score is the score a run will report. `auto` marks a
  // value Figma computes itself (a line height left to the font).
  extractStyles(node) {
    const flat = extractReplayStyles(node);
    const styles = {};
    for (const prop of Object.keys(flat)) {
      styles[prop] = this._createEntry(flat[prop]);
      styles[prop].auto = flat.autoProps.has(prop);
    }
    return styles;
  },

  _createEntry(value) {
    const eligible = value !== undefined && value !== null && value !== 'N/A';
    return { value, eligible, auto: false };
  },

  getChildren(node) {
    if (!node.children) return [];
    return node.children.map(child => ({ id: child.id, name: child.name, type: child.type, visible: child.visible !== false }));
  },

  createNodeHash(node, hash = {}) {
    hash[node.id] = node;
    if (node.children) for (const child of node.children) this.createNodeHash(child, hash);
    return hash;
  },
};
export default FigmaService;
