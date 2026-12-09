import { resolveBackend } from '../config.js';
const StorageService = {
  async get(key) {
    return new Promise((resolve) => {
      chrome.storage.local.get([key], (result) => resolve(result[key] ?? null));
    });
  },
  async set(key, value) {
    return new Promise((resolve) => {
      chrome.storage.local.set({ [key]: value }, resolve);
    });
  },
  async remove(key) {
    return new Promise((resolve) => {
      chrome.storage.local.remove([key], resolve);
    });
  },
  async getSessionState() {
    return (await this.get('sessionState')) || { sessionId: null, projectId: null, title: null, status: 'idle', actionCount: 0 };
  },
  async setSessionState(state) { return this.set('sessionState', state); },
  // The one place a page or the popup learns the server: a production build ignores what is stored (config.js).
  async getBackendUrl() { return resolveBackend(await this.get('backendUrl')); },
  async setBackendUrl(url) { return this.set('backendUrl', url); },
  async getProjectConfig() { return this.get('projectConfig'); },
  async setProjectConfig(config) { return this.set('projectConfig', config); },
  async getBackendApiKey() { return this.get('backendApiKey'); },
  async setBackendApiKey(key) { return this.set('backendApiKey', key); },
  // The design and spacing checks this recording has saved (the panel's list). A cache
  // for the page that loads next; the session on the backend is the truth and the
  // content script re-reads it on restore.
  async getSavedChecks() { return (await this.get('savedChecks')) || []; },
  // "Run in this browser" opens its page in a new window instead of a tab.
  async getBrowserRunNewWindow() { return !!(await this.get('browserRunNewWindow')); },
  async setBrowserRunNewWindow(on) { return this.set('browserRunNewWindow', !!on); },
  // How fast "Run in this browser" replays: normal, slow or step (replay/replaySpeed.js).
  async getBrowserRunSpeed() { const v = await this.get('browserRunSpeed'); return ['slow', 'step'].includes(v) ? v : 'normal'; },
  async setBrowserRunSpeed(speed) { return this.set('browserRunSpeed', ['slow', 'step'].includes(speed) ? speed : 'normal'); },
  // After Stop, the saved session opens on the dashboard (default on; an explicit false turns it off).
  async getOpenDashboardOnStop() { const v = await this.get('openDashboardOnStop'); return v !== false; },
  async setOpenDashboardOnStop(on) { return this.set('openDashboardOnStop', !!on); },
  async setSavedChecks(items) { return this.set('savedChecks', items); },
};
export default StorageService;
