// Page side of noticing a download (services/downloadDetect.js has the whole picture):
// the page hands the browser a file through a link. Three shapes, all the same to the
// browser: a link with `download` the person clicks, a link to a blob: or data: address,
// and a link the page makes on the spot and clicks itself without ever putting it on the
// page (how nearly every "Export" button built in script works).
//
// Runs in the page's own world with the request interceptor (networkInterceptorCore.js).
// It only watches: the click goes on as the page meant it, and `click` on a link keeps its
// name, its length and what it returns.
export function installDownloadCapture(win, post) {
  if (!win || win.__qaDownloadCapture) return win && win.__qaDownloadCapture;
  const api = { installed: true };
  try { Object.defineProperty(win, '__qaDownloadCapture', { value: api, enumerable: false }); } catch { win.__qaDownloadCapture = api; }
  const doc = win.document;
  const Anchor = win.HTMLAnchorElement;
  if (!doc || !Anchor) return api;

  const isFileLink = (a) => {
    try {
      if (!a || !(a instanceof Anchor)) return false;
      const href = String(a.getAttribute('href') || '');
      return a.hasAttribute('download') || /^(blob|data):/i.test(href.trim());
    } catch { return false; }
  };
  const nameOf = (a) => {
    try {
      const given = String(a.getAttribute('download') || '').trim();
      if (given) return given.replace(/^.*[\\/]/, '').slice(0, 200);
      const href = String(a.href || '');
      if (/^(blob|data):/i.test(href)) return 'download';
      const last = new URL(href, doc.baseURI).pathname.split('/').filter(Boolean).pop() || '';
      try { return decodeURIComponent(last).slice(0, 200) || 'download'; } catch { return last.slice(0, 200) || 'download'; }
    } catch { return 'download'; }
  };
  // The link's address when a server answers it (http or https): the service worker
  // joins this sign with that answer (services/downloadDetect.js). A file the page built
  // has none.
  const addressOf = (a) => {
    try { const u = new URL(String(a.href || ''), doc.baseURI); if (!/^https?:$/.test(u.protocol)) return ''; u.hash = ''; return u.href; } catch { return ''; }
  };
  let lastAt = 0, lastLink = null;
  const report = (a) => {
    try {
      const now = Date.now();
      // One click reaches here twice for a link on the page that script clicks (the
      // patched method, then the event): said once.
      if (lastLink === a && now - lastAt < 50) return;
      lastLink = a; lastAt = now;
      post({ fileName: nameOf(a), via: 'link', url: addressOf(a), at: now });
    } catch { /* noticing must never break the page */ }
  };

  // A click the person makes (or script makes) on a link that is on the page. Whether the
  // page cancelled it is only known once every listener has run.
  doc.addEventListener('click', (e) => {
    let a = null;
    try { a = e.target && e.target.closest ? e.target.closest('a') : null; } catch { a = null; }
    if (!isFileLink(a)) return;
    win.setTimeout(() => { if (!e.defaultPrevented) report(a); }, 0);
  }, true);

  // A link that is not on the page, clicked by script: no event reaches the document.
  const original = Anchor.prototype.click;
  if (typeof original === 'function') {
    const patched = new Proxy(original, {
      apply(target, self, args) {
        try { if (isFileLink(self) && !self.isConnected) report(self); } catch { /* as above */ }
        return Reflect.apply(target, self, args);
      },
    });
    try { Anchor.prototype.click = patched; } catch { /* a page that froze the prototype */ }
  }
  return api;
}
