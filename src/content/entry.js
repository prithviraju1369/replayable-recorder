// The recorder's page script, once per page. Record pressed while a page is still loading
// puts the script in by hand (the worker's ensureContentScript) and Chrome then loads it
// again by itself when the page is ready: two copies drew two toolbars and each began a
// test of its own (found 2026-12-18). The second copy stands down, unless the first one is
// dead: after the extension was updated, the copy an open page still holds can do nothing.
const KEY = '__replayableRecorderPage';
let live = false;
try { live = typeof globalThis[KEY] === 'function' && !!globalThis[KEY](); } catch { live = false; }
if (!live) {
  globalThis[KEY] = () => chrome.runtime.id;
  require('./index.js');
}
