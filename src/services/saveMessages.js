// What the toolbar and the popup say when Stop could not save the test. Pure.
// The recording is kept open in that case (SyncService.completeSession), so the words
// say what is missing, why, what to do, and that nothing is lost.
export function saveFailureText({ unsent = 0, auth = false } = {}) {
  const what = unsent > 0 ? `${unsent} ${unsent === 1 ? 'step is' : 'steps are'} not saved yet` : 'The test could not be marked as finished';
  const why = auth ? 'Replayable no longer accepts this sign-in. Sign in again from the extension, then retry.' : 'Replayable could not be reached. Check your connection, then retry.';
  return `${what}. ${why} The recording is still open and nothing is lost.`;
}

// The same for a test whose tab is gone: the steps wait in the extension's storage.
export function unsavedTestText({ unsent = 0 } = {}) {
  const what = unsent > 0 ? `${unsent} ${unsent === 1 ? 'step of your last test is' : 'steps of your last test are'} not saved yet` : 'Your last test could not be marked as finished';
  return `${what}. They are kept in this browser until the save works.`;
}

// ── While recording: why steps are not being saved, and what happens to them ─────────
// The toolbar's red chip said "Not saving" and nothing else (usability review, 2026-12-06).
// `chip` is the few words on the chip, `full` the sentence in its tooltip and under the
// toolbar. Nothing is lost in any of these cases: unsent steps wait and are sent again.
//   message  what the save answered (SyncService: the server's own words, or "Backend returned 503")
//   status   the HTTP status when there was an answer; none when the server was not reached
//   online   navigator.onLine
export function notSavingReason({ message = '', status = null, online = true } = {}) {
  const m = String(message || '');
  if (online === false) return 'no connection';
  if (Number(status) === 429 || /too many requests/i.test(m)) return 'the server is busy';
  if (Number(status) >= 500) return 'the server has a problem';
  if (Number(status) === 404 || Number(status) === 410) return 'this test is no longer on the server';
  if (Number(status) === 413) return 'a step is too large to save';
  if (Number(status) >= 400) return 'the server refused the steps';
  if (/failed to fetch|networkerror|network request failed|load failed|could not be reached|timed? ?out/i.test(m) || !status) return 'the server cannot be reached';
  return 'the server cannot be reached';
}
export function notSavingText(info = {}) {
  const reason = notSavingReason(info);
  const pending = Number(info.pending) || 0;
  const kept = pending > 0 ? `${pending} ${pending === 1 ? 'step is' : 'steps are'} kept` : 'Your steps are kept';
  const gone = reason === 'this test is no longer on the server';
  return {
    reason,
    chip: `Not saving: ${reason}`,
    full: gone
      ? 'Not saving: this test is no longer on the server (it may have been deleted). Press Stop, then record again.'
      : `Not saving: ${reason}. ${kept} and sent when it is back. You can go on recording.`,
  };
}

// ── A recording that ended without Stop ───────────────────────────────────────────────
// why: 'tab-closed' | 'signed-out' | 'gone' | 'lost'. `saved`: the steps the test has
// (null when it could not be read); `unsent`: steps still waiting in this browser.
export function endedText({ why = 'lost', saved = null, unsent = 0, title = '' } = {}) {
  const name = String(title || '').trim();
  const test = name ? `“${name}”` : 'Your test';
  const reason = {
    'tab-closed': 'The tab you were recording was closed, so the recording ended.',
    'signed-out': 'Replayable no longer accepts this sign-in, so the recording ended.',
    'gone': 'This test is no longer on the server, so the recording ended.',
    'lost': 'The recording ended by itself: the recorder lost track of this page.',
  }[why] || 'The recording ended.';
  const kept = saved == null ? `${test} was saved with the steps recorded so far.` : `${test} was saved with ${saved} ${saved === 1 ? 'step' : 'steps'}.`;
  const waiting = unsent > 0 ? ` ${unsent} more ${unsent === 1 ? 'step is' : 'steps are'} kept in this browser and sent when the save works.` : '';
  return `${reason} ${kept}${waiting}`;
}

// ── After Stop ────────────────────────────────────────────────────────────────────────
// "Saved “Buy a backpack”: 21 steps." and what to do next.
export function savedText({ title = '', steps = null, added = false } = {}) {
  const name = String(title || '').trim();
  const count = steps == null ? '' : `${steps} ${steps === 1 ? 'step' : 'steps'}`;
  if (added) return `Added ${count || 'your steps'} to ${name ? `“${name}”` : 'the test'}.`;
  return `Saved ${name ? `“${name}”` : 'your test'}${count ? `: ${count}` : ''}.`;
}
export const SAVED_NEXT = 'Open it to read the steps, change them, or run it.';

// The line a page shows when a recording ended on its tab without it. It names the test and
// is drawn on the page, so a page of another site than the one the recording ended on gets
// the line without the name (`textElsewhere`), and so does a page when no site is known.
export function hostOfUrl(url) {
  try { return new URL(String(url || '')).hostname || null; } catch { return null; }
}
export function endedNoteFor(ended, pageUrl) {
  if (!ended) return '';
  const here = hostOfUrl(pageUrl);
  const same = !!ended.host && !!here && here === ended.host;
  return same ? ended.text : (ended.textElsewhere || ended.text);
}

// ── The popup could not ask the server who is signed in ───────────────────────────────
// A busy server (429) or no connection is not "signed out": the popup stays signed in and
// says this instead of showing the sign-in screen.
export function accountProblemText({ status = null, message = '', online = true } = {}) {
  const reason = notSavingReason({ status, message, online });
  if (reason === 'no connection') return 'No connection. You are still signed in; this fills in when the connection is back.';
  if (reason === 'the server is busy') return 'Replayable is busy right now. You are still signed in; trying again in a few seconds.';
  return 'Replayable cannot be reached right now. You are still signed in; trying again in a few seconds.';
}
// What the sign-in screen says when a key or a sign-in was refused, in plain words.
export function connectProblemText({ status = null, message = '' } = {}) {
  const m = String(message || '');
  if (Number(status) === 401 || Number(status) === 403 || /unauthori[sz]ed|forbidden|invalid (api )?key|not valid/i.test(m)) return 'That key was not accepted. Copy it again from the dashboard (Settings, API keys) and paste the whole key.';
  if (Number(status) === 429 || /too many requests/i.test(m)) return 'Replayable is busy right now. Wait a few seconds and try again.';
  if (Number(status) >= 500) return 'Replayable has a problem right now. Try again in a minute.';
  if (/failed to fetch|networkerror|load failed/i.test(m) || !status) return 'Replayable could not be reached. Check your connection (and the server address, if you changed it) and try again.';
  return `Could not sign in: ${m || 'the server refused'}.`;
}
