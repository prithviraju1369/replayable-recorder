// Frames, seen from the document that holds them. Every frame of a tab runs the content
// script, and the service worker knows frames by id; what nobody is told is which
// <iframe> ELEMENT of the parent document a frame id lives in (a content script has no
// chrome.runtime.getFrameId here). So the two sides introduce themselves with a one-time
// random token through window.postMessage, the one channel that crosses a frame boundary
// of any origin:
//  - while recording, the child frame posts the token UP to its parent, whose content
//    script recognises the sending window as one of its <iframe> elements and names it
//    with the same selector chain a click gets (locateAnnouncedFrame);
//  - while replaying in this browser, the parent finds the <iframe> by the recorded
//    selectors and posts a token DOWN into it; the frame's content script reports the
//    token to the service worker, which thereby learns the frame's id (askFrame).
// The token is all that crosses: the page and the frame can see it and nothing else. A
// recorded step itself never travels through postMessage (a payment frame's typed text
// must not be shown to the page that embeds it); it goes through the service worker.
import { generateSelectors } from '../selectors/SelectorGenerator.js';
import { queryDeep } from '../selectors/shadowQuery.js';

const EXTENSION_UI = '#qa-capture-overlay, [data-qa-extension="true"]';
const UP = '__replayableFrameUp';
const DOWN = '__replayableFrameDown';
const TOKEN_MAX = 64;
const KEEP_MS = 15000;
const isToken = (v) => typeof v === 'string' && v.length > 0 && v.length <= TOKEN_MAX;

// token → { source: the child window that announced it, at }
const announced = new Map();

// Listens for both directions. Called once by the content script of every document.
export function installFrameHandshake({ win = window, runtime = chrome.runtime } = {}) {
  win.addEventListener('message', (ev) => {
    const data = ev.data;
    if (!data || typeof data !== 'object') return;
    if (isToken(data[UP]) && ev.source && ev.source !== win) {
      const now = Date.now();
      for (const [token, entry] of announced) if (now - entry.at > KEEP_MS) announced.delete(token);
      announced.set(data[UP], { source: ev.source, at: now });
    } else if (isToken(data[DOWN]) && win.parent !== win && ev.source === win.parent) {
      try { Promise.resolve(runtime.sendMessage({ type: 'FRAME_HELLO', token: data[DOWN] })).catch(() => {}); } catch { /* the extension was reloaded */ }
    }
  });
}

// Child side, recording: tell the parent document which window this is.
export function announceToParent(token, { win = window } = {}) {
  if (win.parent === win || !isToken(token)) return false;
  try { win.parent.postMessage({ [UP]: token }, '*'); return true; } catch { return false; }
}

// Every <iframe> / <frame> of this document, open shadow roots included.
export function frameElements(root = document) {
  let found = [];
  try { found = [...queryDeep('iframe', root), ...queryDeep('frame', root)]; } catch { found = [...root.querySelectorAll('iframe, frame')]; }
  return found.filter(el => !(el.closest && el.closest(EXTENSION_UI)));
}

// Parent side, recording: { selectors, name } of the <iframe> whose window announced the
// token, or null when none did in time (the frame is gone, or sits in a closed shadow root).
export async function locateAnnouncedFrame(token, { timeoutMs = 1000, selectorsFor = generateSelectors, root = document } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const entry = announced.get(token);
    if (entry) {
      announced.delete(token);
      for (const el of frameElements(root)) {
        let same = false;
        try { same = el.contentWindow === entry.source; } catch { same = false; }
        if (!same) continue;
        let selectors = [];
        try { selectors = selectorsFor(el) || []; } catch { selectors = []; }
        const name = el.getAttribute('name') || el.getAttribute('title') || el.id || null;
        return { selectors, name: name ? String(name).slice(0, 200) : null };
      }
      return null;
    }
    if (Date.now() >= deadline) return null;
    await new Promise(r => setTimeout(r, 40));
  }
}

// Parent side, replay: post the token into the frame an element holds. False when the
// element is not a frame (a selector that drifted onto something else is not followed).
export function askFrame(el, token) {
  if (!el || (el.tagName !== 'IFRAME' && el.tagName !== 'FRAME') || !isToken(token)) return false;
  try { el.contentWindow.postMessage({ [DOWN]: token }, '*'); return true; } catch { return false; }
}
