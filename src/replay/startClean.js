// "Start clean": before a run in this browser, the browser forgets the tested site (cookies, storage),
// so that a test that signs in does not find the person signed in already. Only when the person ticked
// it, only for addresses this very test opens, and never for the dashboard or the server itself.
import { browserOptionsOf } from './runSites.js';

const hostOf = (url) => { try { return new URL(String(url)).host; } catch { return null; } };

/** The addresses to forget, of the server's answer (`clean.origins`), held to the sites the person agreed to
 * (`agreed`, hosts): the answer is asked for again right before the run and may have changed since. */
export function originsToForget(options, own = [], agreed = []) {
  const kept = new Set(own.map(hostOf).filter(Boolean)), hosts = new Set(agreed);
  const wanted = (Array.isArray(options?.clean?.origins) ? options.clean.origins : []).filter(o => /^https?:\/\//.test(o));
  if (wanted.some(o => !hosts.has(hostOf(o)))) return [];
  // Storage goes for these very addresses, cookies for the whole site they are on. The dashboard keeps its
  // sign-in in its storage, so a test of the practice shop on localhost:4400 leaves localhost:3000 signed in.
  return wanted.some(o => kept.has(hostOf(o))) ? [] : wanted;
}

/** Forgets them. Resolves to the addresses; throws in words a person reads when it cannot. */
export async function startClean({ base, key, sessionId, environmentId, row, dashboardUrl, hosts = [], browsingData = globalThis.chrome?.browsingData, fetchImpl }) {
  const options = await browserOptionsOf({ base, key, sessionId, environmentId, row, ...(fetchImpl ? { fetchImpl } : {}) });
  const origins = originsToForget(options, [base, dashboardUrl], hosts);
  if (!origins.length || !browsingData) throw new Error('This browser cannot start clean for this site. Untick “Sign me out first” and sign out of the site yourself first.');
  await browsingData.remove({ origins }, { cookies: true, localStorage: true, indexedDB: true, cacheStorage: true, serviceWorkers: true });
  return origins;
}
