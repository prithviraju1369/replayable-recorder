// Keys the recorder's own screens take: they are not something the person did to the page.
//
// Escape closes a card, a panel, the instruction bar or the "+ Add check" menu. People
// press it once more to be sure ("is it closed?"), and that second press, with nothing of
// the recorder's open any more, was recorded as a step "Press Escape" that a run then
// replayed on the page (usability review, 2026-12-06). So an Escape within
// OWN_ESCAPE_ECHO_MS of one the recorder took is the recorder's too. An Escape pressed on
// the page at any other moment is the person's and is recorded as before.
export const OWN_ESCAPE_ECHO_MS = 1500;

// `isOpen()`: is something of the recorder's open that Escape closes? Returns the function
// EventRecorder asks for every key (`ownsKey`).
export function makeOwnsKey(isOpen, now = () => Date.now()) {
  let tookAt = 0;
  const owns = (event) => {
    if (!event || event.key !== 'Escape') return false;
    if (isOpen()) { tookAt = now(); return true; }
    return tookAt > 0 && now() - tookAt <= OWN_ESCAPE_ECHO_MS;
  };
  // The recorder's own screen took an Escape and stopped it before the recorder's listener
  // could ask (its listener runs later on the way down): said here, so the echo is known.
  owns.took = () => { tookAt = now(); };
  return owns;
}
