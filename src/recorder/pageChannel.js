// How the script in the page's own world (networkInterceptorCore.js) and the content script
// tell each other things: an event of our own name on the window, which both worlds hear.
//
// Not window.postMessage: the page hears every message of its window. A chat widget wrote
// console.error for each one it did not know, each such line was reported with another
// message, and the two went on for ever: the whole browser stood still while recording
// (seen on a real help site). A page listens to `message`; nobody listens to this.
// The text is JSON: a string is all that is handed from one world to the other as it is.
export const CHANNEL = 'replayable-capture';

// → send(message). The browser's own functions are kept from the start: a page may replace them.
export function pageSender(win) {
  const Event = win.CustomEvent, stringify = win.JSON ? win.JSON.stringify : JSON.stringify, dispatch = win.dispatchEvent;
  return (message) => { try { dispatch.call(win, new Event(CHANNEL, { detail: stringify(message) })); } catch { /* never the page's problem */ } };
}
// Calls hear(message) for each one, at once (inside the page's own call: put off what takes time).
export function hearPage(win, hear) {
  win.addEventListener(CHANNEL, (ev) => {
    let message = null;
    try { message = JSON.parse(ev.detail); } catch { return; }
    if (message && typeof message.type === 'string') hear(message);
  });
}
