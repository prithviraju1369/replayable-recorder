// MAIN-world hook for the page's native dialogs. window.alert / confirm / prompt block the
// page and never reach the DOM, so the recorder cannot see them as events; without a step
// for them a replay either hangs on the dialog or answers it differently from the user.
//
// The native dialog still opens and the page gets the user's real answer; afterwards one
// message describes what happened: { type, accepted, promptText, message, openedAt, closedAt }.
//
// It must not change what the page observes: each function is replaced by a Proxy of the
// native one, so `name`, `length` and the `this` handling stay the browser's own,
// `alert.toString()` / `String(alert)` give the native text (Function.prototype.toString
// called directly still says "[native code]", without the name), and a failure in
// reporting never reaches the page.
export const DIALOG_TYPES = ['alert', 'confirm', 'prompt'];
const MESSAGE_MAX_CHARS = 2000;

export function describeDialog(type, args, result) {
  const message = args.length ? String(args[0]) : '';
  const base = { type, message: message.length > MESSAGE_MAX_CHARS ? message.slice(0, MESSAGE_MAX_CHARS) : message };
  if (type === 'alert') return { ...base, accepted: true, promptText: null };
  if (type === 'confirm') return { ...base, accepted: result === true, promptText: null };
  return { ...base, accepted: result !== null && result !== undefined, promptText: result == null ? null : String(result) };
}

// `post(dialog)` delivers the description (the interceptor's queue-until-ready channel).
export function installDialogInterceptor(win, post) {
  if (win.__qaDialogInterceptor) return win.__qaDialogInterceptor;
  const natives = {};
  for (const type of DIALOG_TYPES) {
    const native = win[type];
    if (typeof native !== 'function' || typeof Proxy !== 'function') continue;
    natives[type] = native;
    const wrapped = new Proxy(native, {
      apply(target, thisArg, args) {
        const openedAt = Date.now();
        // A throw (sandboxed frame without allow-modals) goes to the page as it would have.
        const result = Reflect.apply(target, thisArg, args);
        try { post({ ...describeDialog(type, args, result), openedAt, closedAt: Date.now() }); } catch { /* reporting must never break the page */ }
        return result;
      },
      get(target, prop, receiver) {
        if (prop === 'toString') return () => Function.prototype.toString.call(target);
        return Reflect.get(target, prop, receiver);
      },
    });
    try { win[type] = wrapped; } catch { /* not writable on this window */ }
  }
  const api = { installed: true, natives };
  try { Object.defineProperty(win, '__qaDialogInterceptor', { value: api, configurable: true, enumerable: false }); } catch { win.__qaDialogInterceptor = api; }
  return api;
}
