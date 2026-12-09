// A check of what the page sends to ANOTHER site in the background (analytics, error reports: the
// recorder marks such a check, `background: { kind, host, other }`, src/services/networkBackground.js).
// Such a message is often not sent at all where the test runs: a cloud computer or another network may
// be refused by that site, and an ad or tracking blocker stops it. So when the check fails because the
// message was not seen, the failure says so in one more line, after the engine's own sentence.
// The same file in the platform's engine (runner/src/engine) and in the recorder's own replay
// (src/replay): mirrors.test.js compares them.

/** The other site a check is about ("events.backtrace.io"), or '' when it is about the tested site. */
export function otherSiteHost(spec) {
  const bg = spec && typeof spec === 'object' ? spec.background : null;
  if (!bg || typeof bg !== 'object' || !bg.host || !(bg.other === true || bg.kind === 'other-site')) return '';
  return String(bg.host).toLowerCase().replace(/^www\./, '').replace(/[^a-z0-9.:-]/g, '').slice(0, 120);
}

/** The line a failed check adds, or ''. */
export function otherSiteNote(spec) {
  const host = otherSiteHost(spec);
  return host ? `This message goes to another site (${host}) in the background: it may not be sent on the computer that ran the test.` : '';
}

/** Was the failure that the message was not seen (none, or fewer than asked for)? Never of a message that came and held something else. */
export function notSeen(err) {
  const d = err && err.details && typeof err.details === 'object' ? err.details : null;
  if (!d || d.notCalled === true) return false;
  if (d.expectedCalls && typeof d.callCount === 'number') return d.callCount < Number(d.expectedCalls.value);
  return Array.isArray(d.candidates) && d.candidates.length === 0;
}

/** The same error, with the line added once when it applies. */
export function withOtherSiteNote(err, spec) {
  const note = otherSiteNote(spec);
  if (note && notSeen(err) && typeof err.message === 'string' && !err.message.includes(note)) err.message = `${err.message}\n${note}`;
  return err;
}
