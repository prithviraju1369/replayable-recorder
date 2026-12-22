// When the person did it, on the wall clock.
//
// A step used to be stamped with the moment the recorder's own listener ran. The page's
// listeners can run before it: a page that reports a click from its own capture listener, or
// on the press of the button, had sent its request a few milliseconds BEFORE the click's
// time. Steps are ordered by time, so a check of that request was placed above the click
// that sent it (a real recording: 4 and 7 ms).
//
// The browser stamps an event when the input arrives, before any listener is called. It does
// so on the page's own clock, which can drift from the wall clock while a computer sleeps, so
// the event's AGE is taken from now and never its position since the page was opened.
const OLDEST_MS = 5000;

export function happenedAt(event, now = Date.now()) {
  const stamp = event && event.timeStamp;
  if (typeof stamp !== 'number' || !(stamp > 0) || typeof performance === 'undefined') return now;
  const age = performance.now() - stamp;
  return age > 0 && age <= OLDEST_MS ? Math.floor(now - age) : now;
}
