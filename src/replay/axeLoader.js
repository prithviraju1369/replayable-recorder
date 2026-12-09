// axe-core in this content script's world, loaded on first use: the service worker injects
// the packaged copy (vendor/axe.min.js) into this frame. The scan context leaves out the
// extension's own overlay, so the recorder's toolbar and panels are never reported.
export const EXTENSION_EXCLUDE = [['#qa-capture-overlay'], ['[data-qa-extension="true"]']];

// `frames`: also into every frame of the tab, for a scan that looks inside them (a11yCheck.js
// `frames`): axe goes into a frame only where it is loaded. Asked every time, since a frame may have
// come since the last scan; a frame that has it already is left as it is (serviceWorker INJECT_AXE).
export async function ensureAxe(timeoutMs = 4000, { frames = false } = {}) {
  if (!frames && typeof window.axe === 'object' && typeof window.axe.run === 'function') return window.axe;
  const r = await chrome.runtime.sendMessage({ type: 'INJECT_AXE', ...(frames ? { frames: true } : {}) }).catch(err => ({ ok: false, error: err?.message }));
  if (!r?.ok) throw new Error(`The accessibility checker could not be loaded on this page${r?.error ? ` (${r.error})` : ''}`);
  const deadline = Date.now() + timeoutMs;
  while (!(typeof window.axe === 'object' && typeof window.axe.run === 'function')) {
    if (Date.now() > deadline) throw new Error('The accessibility checker did not start on this page');
    await new Promise(res => setTimeout(res, 50));
  }
  return window.axe;
}

// What axe.run scans: the page, or one element, never the extension's own UI, nor the parts the step
// leaves out (`ignore`: CSS selectors, a11yCheck.js; read by the browser before the scan).
// The same parts as CSS, for counting the frames a scan of the top page passes by (framesPassedBy).
export const EXTENSION_PARTS = EXTENSION_EXCLUDE.map(([sel]) => sel);

export function axeContext(element = null, ignore = []) {
  return { include: element ? [element] : [document], exclude: [...EXTENSION_EXCLUDE, ...(Array.isArray(ignore) ? ignore.map(sel => [sel]) : [])] };
}
