import { DEFAULT_BACKEND, DEFAULT_DASHBOARD } from '../config.js';
// Which page origins are the dashboard, for the page ↔ extension bridge
// (extension detection and "run in this browser"). Exact origins only: the dashboard the
// server names (`dashboardUrl` from /auth/config, cached at sign-in), the one derived from
// the configured one (config.js; localhost:3000 by default), and the backend's own origin for single-origin
// deployments. No "same registrable domain" guess and no blanket localhost: any page on a
// sibling subdomain, or any app a developer runs on another localhost port, would
// otherwise be able to detect the extension and start runs in this browser.
const stripApi = (url) => String(url || '').replace(/\/api\/?$|\/+$/, '');
export function derivedDashboardUrl(backend) {
  const b = stripApi(backend || DEFAULT_BACKEND);
  // The backend this build was made for: its configured dashboard (one place: config.js).
  if (b === stripApi(DEFAULT_BACKEND)) return stripApi(DEFAULT_DASHBOARD);
  return b.replace(/:500[01]$/, ':3000');
}
const originOf = (url) => { try { const u = new URL(String(url)); return /^https?:$/.test(u.protocol) ? u.origin : null; } catch { return null; } };

// localhost and 127.0.0.1 are the same computer: a server on one is reachable on the other,
// so both spellings of a local origin count (same scheme and port, nothing else).
function withLoopbackTwin(origin) {
  try {
    const u = new URL(origin);
    if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) {
      u.hostname = u.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
      return [origin, u.origin];
    }
  } catch { /* not a URL */ }
  return [origin];
}

export function dashboardOrigins(backendUrl, dashboardUrl = null) {
  const base = [originOf(dashboardUrl), originOf(derivedDashboardUrl(backendUrl)), originOf(backendUrl)].filter(Boolean);
  return new Set(base.flatMap(withLoopbackTwin));
}
export function isDashboardOrigin(pageOrigin, backendUrl, dashboardUrl = null) {
  return dashboardOrigins(backendUrl, dashboardUrl).has(String(pageOrigin));
}
