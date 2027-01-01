// The two addresses a build talks to, from REPLAY_API_URL and REPLAY_DASHBOARD_URL. With only the
// API's given, the dashboard is at the same address, or on port 3000 beside an API on port 5001:
// the same rule the recorder uses for an address typed in a development build
// (src/services/dashboardOrigin.js). Left at localhost, the recorder would open the sign-in of
// another server than the one it was built for.
const strip = (u) => String(u || '').trim().replace(/\/+$/, '').replace(/\/api$/, '').replace(/\/+$/, '');
function addresses(env = {}) {
  const api = strip(env.REPLAY_API_URL) || 'http://localhost:5001';
  const dashboard = strip(env.REPLAY_DASHBOARD_URL) || api.replace(/:500[01]$/, ':3000');
  return { api, dashboard };
}
module.exports = { addresses };
