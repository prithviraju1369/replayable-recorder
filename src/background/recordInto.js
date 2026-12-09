// Pure parts of "Record into an existing test" (RECORD_INTO in the service worker).

const HTTP = /^https?:\/\//i;
const pageUrlOf = (a) => (a.action_type === 'navigate' && HTTP.test(String(a.value || '')) ? a.value : a.url);

// Where the new recording starts: the address the dashboard gave, otherwise the page the
// test is on at that point (the step it goes after; the first step when it goes first).
export function recordIntoStartUrl({ startUrl = null, actions = [], afterSequence = 0 } = {}) {
  if (typeof startUrl === 'string' && startUrl.length <= 2048 && HTTP.test(startUrl)) return startUrl;
  const steps = [...(actions || [])].filter(a => a && HTTP.test(String(pageUrlOf(a) || ''))).sort((x, y) => (x.sequence ?? 0) - (y.sequence ?? 0));
  if (!steps.length) return null;
  const before = steps.filter(a => (a.sequence ?? 0) <= afterSequence);
  return pageUrlOf(before.length ? before[before.length - 1] : steps[0]);
}

// Why the recorder will not add steps to this test, or null. `status` / `session` are the
// answer of GET /api/sessions/:id with the recorder's sign-in; `me` is GET /api/auth/me.
// The backend scopes tests to the sign-in's workspace, so a test of another workspace
// answers 404 (or 403).
export function recordIntoRefusal({ status, session, me = null, orgId = null }) {
  const where = me?.org?.name ? `the workspace “${me.org.name}”` : 'another workspace';
  const otherWorkspace = `The recorder is signed in to ${where}, which does not have this test. Switch workspace in the recorder (click its icon in the browser toolbar), then try again.`;
  if (status === 401) return 'The recorder’s sign-in is no longer accepted. Sign in again from the recorder, then try again.';
  if (status === 403 || status === 404) return otherWorkspace;
  if (!session) return `Replayable could not load the test${status ? ` (it answered ${status})` : ''}. Try again in a moment.`;
  if (orgId && me?.org?.id && String(me.org.id) !== String(orgId)) return otherWorkspace;
  if (session.status === 'recording') return 'This test is still being recorded. Stop that recording first.';
  return null;
}
