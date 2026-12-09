// The page opened once, right after the recorder is installed: the dashboard's /welcome
// (the configured dashboard, localhost:3000 by default, src/config.js),
// which shows that the recorder is added, creates or signs in to the account, connects the
// recorder in one click (the page bridge, services/pageBridge.js) and starts a first
// recording.
// Never on an update, a browser update or a reload, and never from a development build.
import { DEFAULT_DASHBOARD, BACKEND_LOCKED, IS_DEV_BUILD } from '../config.js';

const stripSlash = (u) => String(u).replace(/\/+$/, '');
export const WELCOME_URL = `${stripSlash(DEFAULT_DASHBOARD)}/welcome`;

// Pure: the address to open for an onInstalled event, or null. The build facts are
// parameters so every case is tested.
export function welcomeUrlFor(details, { locked = BACKEND_LOCKED, dev = IS_DEV_BUILD, dashboard = DEFAULT_DASHBOARD } = {}) {
  if (!details || details.reason !== 'install') return null;
  if (dev || !locked) return null;
  return `${stripSlash(dashboard)}/welcome`;
}

export function registerWelcome(chromeApi = globalThis.chrome, build) {
  chromeApi?.runtime?.onInstalled?.addListener((details) => {
    const url = welcomeUrlFor(details, build);
    if (!url) return;
    // Once per browser profile, whatever the browser reports: an extension loaded by hand
    // from a folder has been seen to report "install" again on a later start.
    const open = () => { try { Promise.resolve(chromeApi.tabs.create({ url })).catch(() => { /* no window to open it in */ }); } catch { /* same */ } };
    const store = chromeApi.storage?.local;
    if (!store?.get) return open();
    Promise.resolve(store.get('welcomeShown')).then((got) => {
      if (got?.welcomeShown) return;
      Promise.resolve(store.set({ welcomeShown: true })).catch(() => {});
      open();
    }).catch(open);
  });
}
