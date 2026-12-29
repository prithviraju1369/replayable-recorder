// Tests this browser knows: recorded here, or agreed to once in the box before a run. A person who has
// just recorded a test is not asked whether they trust it. Held to the sites seen then: a test that opens
// another site since, was changed since in a workspace with more than one editor (`version`, the server's
// mark of its steps), or was made by somebody else, is asked about. Kept with the sign-in it was given
// under. `clean`: whether its last run here started clean, for "Run again" (startClean.js).
export const KNOWN_TESTS_KEY = 'knownTests';   // { who, tests: { [sessionId]: { hosts, version, clean, at } } }
const MOST = 200;
const whoOf = (key) => (key ? String(key).slice(-12) : null);

async function read(storage, key) {
  const { [KNOWN_TESTS_KEY]: kept } = await storage.get([KNOWN_TESTS_KEY]);
  const who = whoOf(key);
  return kept && who && kept.who === who && kept.tests && typeof kept.tests === 'object' ? kept.tests : {};
}

/** → { hosts, version, clean } of a test this browser knows, or null. */
export async function knownTest(storage, key, sessionId) {
  const t = (await read(storage, key))[sessionId];
  return t && Array.isArray(t.hosts) ? { hosts: t.hosts.map(String), version: t.version || null, clean: !!t.clean } : null;
}

export async function rememberTest(storage, key, sessionId, { hosts, version = null, clean = false }, now = Date.now()) {
  const who = whoOf(key);
  if (!who || !sessionId) return;
  const tests = { ...(await read(storage, key)), [sessionId]: { hosts: [...hosts], version, clean: !!clean, at: now } };
  const newest = Object.entries(tests).sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).slice(0, MOST);
  await storage.set({ [KNOWN_TESTS_KEY]: { who, tests: Object.fromEntries(newest) } });
}
