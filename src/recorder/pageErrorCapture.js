// MAIN-world hook for the errors a page's own scripts log, for "Page is healthy" checks:
// an exception nothing caught, a promise rejected with nothing handling it, and what the
// scripts write with console.error. Installed with the network interceptor (while
// recording and during "Run in this browser"), reported through the same queue.
//
// The runner hears the same three things from the browser (its engine/pageErrors.js) and
// words them the same way: "TypeError: cart is undefined", "Error: profile request failed",
// and a console.error line as its values joined by spaces. The browser's own console lines
// (a resource that did not load, a blocked request) never reach a page script and are left
// out there as well.
//
// It must not change what the page observes: console.error is replaced by a Proxy of the
// native one (name, length, `this` and toString stay the browser's own), the two events
// are only listened to, and a failure in reporting never reaches the page.
const TEXT_MAX = 2000;

// One value as a console line shows it: text as it is, an error as "Name: message",
// anything else as JSON when it has any.
export function describeValue(value) {
  if (typeof value === 'string') return value;
  if (value == null || typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
  try {
    if (value instanceof Error || (typeof value.message === 'string' && typeof value.name === 'string')) return errorText(value);
  } catch { /* a getter that throws */ }
  try { const json = JSON.stringify(value); if (typeof json === 'string') return json; } catch { /* circular */ }
  try { return String(value); } catch { return '[value]'; }
}
// "TypeError: cart is undefined": the name once, also when the message already starts with it.
export function errorText(error) {
  let name = 'Error', message = '';
  try { name = String(error.name || 'Error'); message = String(error.message ?? ''); } catch { /* keep the defaults */ }
  if (!message) return name;
  return message.startsWith(`${name}:`) ? message : `${name}: ${message}`;
}
// A page that writes the same line without end (a loop of its own) is not reported without end.
const SAME_LINE_MAX = 20;
const LINES_MAX = 1000;
const clip = (text) => { const t = String(text ?? ''); return t.length > TEXT_MAX ? t.slice(0, TEXT_MAX) : t; };

// `post({ kind, text, at })` delivers one error (the interceptor's queue-until-ready channel).
export function installPageErrorCapture(win, post) {
  if (win.__qaPageErrorCapture) return win.__qaPageErrorCapture;
  const api = { installed: true };
  try { Object.defineProperty(win, '__qaPageErrorCapture', { value: api, configurable: true, enumerable: false }); } catch { win.__qaPageErrorCapture = api; }
  const times = new Map();
  const report = (kind, text) => {
    try {
      const t = clip(text).trim(), n = (times.get(t) || 0) + 1;
      if (!t || n > SAME_LINE_MAX || (n === 1 && times.size >= LINES_MAX)) return;
      times.set(t, n);
      post({ kind, text: t, at: Date.now() });
    } catch { /* reporting must never break the page */ }
  };
  // Whether this was listening from the page's start. Put in place after the page had
  // begun (recording started on a page that was already open), the errors its scripts
  // logged while loading were never heard: said once, so nobody reads "none" as "none".
  try { api.late = !!(win.document && win.document.readyState !== 'loading'); } catch { api.late = false; }
  try { post({ kind: 'hearing', late: api.late, at: Date.now() }); } catch { /* reporting must never break the page */ }

  // An exception nothing caught. A resource that failed to load also fires "error", on the
  // element and without a message: that is not a script's error.
  win.addEventListener('error', (event) => {
    try {
      if (!event || typeof event.message !== 'string' || !event.message) return;
      const err = event.error;
      report('exception', err && typeof err === 'object' ? errorText(err) : event.message.replace(/^Uncaught\s+/, ''));
    } catch { /* never the page's problem */ }
  }, true);
  win.addEventListener('unhandledrejection', (event) => {
    try {
      const reason = event ? event.reason : undefined;
      report('exception', reason && typeof reason === 'object' ? describeValue(reason) : `Unhandled rejection: ${describeValue(reason)}`);
    } catch { /* never the page's problem */ }
  });

  const native = win.console && win.console.error;
  if (typeof native === 'function' && typeof Proxy === 'function') {
    api.nativeConsoleError = native;
    win.console.error = new Proxy(native, {
      apply(target, thisArg, args) {
        try { report('console', Array.from(args).map(describeValue).join(' ')); } catch { /* reporting must never break the page */ }
        return Reflect.apply(target, thisArg, args);
      },
    });
  }
  return api;
}
