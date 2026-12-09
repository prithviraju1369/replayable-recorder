// A download, noticed without the `downloads` permission (which would put a new warning
// in front of everyone who installs the recorder). Two signs, each seen by a different
// part of the extension, joined here:
//   - the server answers a navigation with a file (Content-Disposition: attachment, or a
//     kind of content the browser saves instead of showing): the service worker's
//     webRequest listener, `downloadFromResponse`;
//   - the page gives the browser a file through a link (`<a download>`, a blob: or data:
//     address, also a link the page makes and clicks itself): the page-side hook,
//     recorder/downloadCapture.js.
// One download can give both signs (a download link whose server also says "attachment"):
// `mergeDownloads` makes one of them, with the name the browser will use.
// Pure functions, no chrome API: tested as they are.

// The kinds of content a navigation is saved as a file for, whatever the server says about
// its disposition. Kept short on purpose: what is not in it and has no "attachment" is a
// page the browser shows.
const SAVED_TYPES = /^(application\/(octet-stream|zip|x-zip-compressed|gzip|x-gzip|x-tar|x-7z-compressed|x-rar-compressed|vnd\.rar|msword|vnd\.ms-excel|vnd\.ms-powerpoint|vnd\.openxmlformats-officedocument\.[\w.-]+|x-msdownload|x-apple-diskimage)|text\/csv)\b/i;

const clean = (name) => String(name || '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/^.*[\\/]/, '').trim().slice(0, 200);

// `attachment; filename="orders.csv"`, `attachment; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf`
// → the file's name ('' when the header names none).
export function fileNameFromDisposition(header) {
  const h = String(header || '');
  const star = h.match(/filename\*\s*=\s*([\w-]+)'[^']*'([^;]+)/i);
  if (star) { try { return clean(decodeURIComponent(star[2].trim())); } catch { /* fall through to the plain form */ } }
  const quoted = h.match(/filename\s*=\s*"((?:[^"\\]|\\.)*)"/i);
  if (quoted) return clean(quoted[1].replace(/\\(.)/g, '$1'));
  const bare = h.match(/filename\s*=\s*([^;]+)/i);
  return bare ? clean(bare[1]) : '';
}
// The last part of an address's path, decoded: what the browser names a file that comes
// with no name of its own.
export function fileNameFromUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'blob:' || u.protocol === 'data:') return '';
    const last = u.pathname.split('/').filter(Boolean).pop() || '';
    try { return clean(decodeURIComponent(last)); } catch { return clean(last); }
  } catch { return ''; }
}

// A webRequest.onHeadersReceived detail of a navigation → { fileName, via: 'response', at }
// when the browser will save the answer as a file, else null.
export function downloadFromResponse(details, now = Date.now()) {
  if (!details || (details.type !== 'main_frame' && details.type !== 'sub_frame')) return null;
  if (details.statusCode && (details.statusCode < 200 || details.statusCode >= 300)) return null;
  const headers = Array.isArray(details.responseHeaders) ? details.responseHeaders : [];
  const header = (name) => { const h = headers.find(x => String(x.name || '').toLowerCase() === name); return h ? String(h.value || '') : ''; };
  const disposition = header('content-disposition');
  const attachment = /^\s*attachment\b/i.test(disposition);
  if (!attachment && !SAVED_TYPES.test(header('content-type').trim())) return null;
  return { fileName: fileNameFromDisposition(disposition) || fileNameFromUrl(details.url) || 'download', via: 'response', url: addressOf(details.url), at: now };
}
// An address as two signs of one download share it: without what comes after a #.
export function addressOf(url) { try { const u = new URL(url); if (!/^https?:$/.test(u.protocol)) return ''; u.hash = ''; return u.href; } catch { return ''; } }

// Signs of downloads → one entry per download, in the order the downloads began. A link
// and a server's answer are one download only when they are the SAME ADDRESS and the
// answer came within `windowMs` after the click; the answer's name wins, as it does in
// the browser. Everything else is a download of its own: a file the page built (it has no
// address a server answers), two links, two answers. Two downloads a moment apart must
// never become one: a replay makes them faster than a person does.
export const DOWNLOAD_MERGE_MS = 2500;
export function mergeDownloads(events, windowMs = DOWNLOAD_MERGE_MS) {
  const signs = (events || []).filter(e => e && typeof e.fileName === 'string')
    .map((e, i) => ({ fileName: e.fileName || 'download', via: e.via === 'response' ? 'response' : 'link', url: typeof e.url === 'string' ? e.url : '', at: Number(e.at) || 0, i }))
    .sort((a, b) => (a.at - b.at) || (a.i - b.i));
  const out = [];
  for (const e of signs) {
    if (e.via === 'response' && e.url) {
      const link = out.find(d => d.via === 'link' && !d.merged && d.url === e.url && e.at - d.at >= -50 && e.at - d.at <= windowMs);
      if (link) { link.fileName = e.fileName || link.fileName; link.via = 'response'; link.merged = true; continue; }
    }
    out.push({ ...e });
  }
  return out.map(({ fileName, via, at }) => ({ fileName, via, at }));
}

// What a recorded download step checks until the person says more on the test page: that
// the file is not empty, and its name when the name looks like one that stays (a name
// with a number in it, a date or an order, changes from run to run: it is kept as words
// only, and the person can add a pattern for it).
export function defaultDownloadRules(fileName) {
  const name = clean(fileName);
  const rules = [{ kind: 'size', op: 'notEmpty' }];
  if (name && name !== 'download' && !/\d/.test(name)) rules.unshift({ kind: 'name', op: 'equals', value: name });
  return rules;
}
