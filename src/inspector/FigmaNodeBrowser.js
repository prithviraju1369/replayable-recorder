import FigmaService from '../services/FigmaService.js';

class FigmaNodeBrowser {
  constructor() {
    this.nodes = [];
    this.images = {};
    this.loading = {};
    this.errors = {};
    this.currentIndex = 0;
    this.backendUrl = null;
    this.apiKey = null;
    this.projectId = null;
    this.override = null;
    this.onStateChange = null;
  }

  configure(backendUrl, apiKey, projectId, override, nodeIds = [], onStateChange = null) {
    this.backendUrl = backendUrl;
    this.apiKey = apiKey;
    this.projectId = projectId;
    this.override = override;
    this.nodes = nodeIds;
    this.currentIndex = 0;
    this.images = {};
    this.loading = {};
    this.errors = {};
    this.onStateChange = onStateChange;

    if (this.nodes.length > 0 && this.apiKey) {
      this._prefetchCurrentAndAdjacent();
    }
  }

  async loadImage(nodeId) {
    if (this.images[nodeId]) return this.images[nodeId];
    if (this.loading[nodeId]) return null;
    // Nothing to fetch from until a Figma file is connected: say so instead of surfacing a 404.
    if (!this.backendUrl || !this.apiKey) {
      this.errors[nodeId] = 'Connect a Figma file above to preview this design';
      this._notifyChange();
      return null;
    }

    this.loading[nodeId] = true;
    this.errors[nodeId] = null;
    this._notifyChange();

    try {
      const url = await FigmaService.getNodeImage(this.backendUrl, this.apiKey, this.projectId, nodeId, this.override);
      if (url) {
        this.images[nodeId] = url;
      } else {
        this.errors[nodeId] = 'Image not available';
      }
      return url;
    } catch (err) {
      this.errors[nodeId] = err.message;
      return null;
    } finally {
      this.loading[nodeId] = false;
      this._notifyChange();
    }
  }

  async retryLoad(nodeId) {
    delete this.images[nodeId];
    delete this.errors[nodeId];
    return this.loadImage(nodeId);
  }

  async getCurrentImage() {
    if (this.nodes.length === 0) return null;
    return this.loadImage(this.nodes[this.currentIndex]);
  }

  next() {
    if (this.currentIndex < this.nodes.length - 1) {
      this.currentIndex++;
      this._prefetchCurrentAndAdjacent();
      this._notifyChange();
      return this.nodes[this.currentIndex];
    }
    return null;
  }

  prev() {
    if (this.currentIndex > 0) {
      this.currentIndex--;
      this._prefetchCurrentAndAdjacent();
      this._notifyChange();
      return this.nodes[this.currentIndex];
    }
    return null;
  }

  goToIndex(index) {
    if (index >= 0 && index < this.nodes.length) {
      this.currentIndex = index;
      this._prefetchCurrentAndAdjacent();
      this._notifyChange();
      return this.nodes[this.currentIndex];
    }
    return null;
  }

  addNode(nodeId) {
    if (!this.nodes.includes(nodeId)) {
      this.nodes.push(nodeId);
    }
    this.currentIndex = this.nodes.indexOf(nodeId);
    this._prefetchCurrentAndAdjacent();
    this._notifyChange();
    return this.currentIndex;
  }

  removeNode(nodeId) {
    const idx = this.nodes.indexOf(nodeId);
    if (idx === -1) return;
    this.nodes.splice(idx, 1);
    delete this.images[nodeId];
    delete this.loading[nodeId];
    delete this.errors[nodeId];
    if (this.currentIndex >= this.nodes.length) {
      this.currentIndex = Math.max(0, this.nodes.length - 1);
    }
    this._notifyChange();
  }

  getCurrentNodeId() {
    return this.nodes[this.currentIndex] || null;
  }

  getState() {
    const nodeId = this.getCurrentNodeId();
    return {
      nodes: this.nodes,
      currentIndex: this.currentIndex,
      currentNodeId: nodeId,
      currentImage: nodeId ? this.images[nodeId] || null : null,
      isLoading: nodeId ? !!this.loading[nodeId] : false,
      error: nodeId ? this.errors[nodeId] || null : null,
      total: this.nodes.length,
      images: { ...this.images },
    };
  }

  _prefetchCurrentAndAdjacent() {
    const current = this.nodes[this.currentIndex];
    const prev = this.currentIndex > 0 ? this.nodes[this.currentIndex - 1] : null;
    const next = this.currentIndex < this.nodes.length - 1 ? this.nodes[this.currentIndex + 1] : null;

    if (current && !this.images[current]) this.loadImage(current);
    if (prev && !this.images[prev]) this.loadImage(prev);
    if (next && !this.images[next]) this.loadImage(next);
  }

  _notifyChange() {
    if (this.onStateChange) {
      this.onStateChange(this.getState());
    }
  }
}

export default FigmaNodeBrowser;
