// The server a build talks to.
//
// The addresses are baked in at build time (webpack.config.js: REPLAY_API_URL and
// REPLAY_DASHBOARD_URL, default http://localhost:5001 and http://localhost:3000): the
// server you run on your own computer.
// A production build (`npm run build` / `npm run package`, webpack.prod.js) is locked to
// the address baked into it: a `backendUrl` left in storage by
// an earlier or a development build is ignored and the popup offers no way to change it.
// A development build (`npm run dev`) and the unit tests default to a local backend and
// honour a stored `backendUrl` (popup → Advanced).
/* global __DEFAULT_BACKEND__, __DEFAULT_DASHBOARD__, __LOCK_BACKEND__, __QA_DEBUG__ */
export const DEFAULT_BACKEND = (typeof __DEFAULT_BACKEND__ !== 'undefined' && __DEFAULT_BACKEND__) || 'http://localhost:5001';
export const DEFAULT_DASHBOARD = (typeof __DEFAULT_DASHBOARD__ !== 'undefined' && __DEFAULT_DASHBOARD__) || 'http://localhost:3000';
export const BACKEND_LOCKED = typeof __LOCK_BACKEND__ !== 'undefined' && !!__LOCK_BACKEND__;
// Development build: self-hosting options in the popup, console output from the content script.
export const IS_DEV_BUILD = typeof __QA_DEBUG__ !== 'undefined' && !!__QA_DEBUG__;

const trim = (url) => String(url || '').trim().replace(/\/api\/?$|\/+$/, '');

// The backend to use given what storage holds. Pure but for the build constants;
// `locked` is a parameter so both behaviours are tested.
export function resolveBackend(stored, { locked = BACKEND_LOCKED, fallback = DEFAULT_BACKEND } = {}) {
  if (locked) return trim(fallback);
  return trim(stored) || trim(fallback);
}
