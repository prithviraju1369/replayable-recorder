// What was typed into secret fields must be removed from captured requests wherever it
// turns up, and a page and its frames are separate documents with separate recorders:
//  - a secret typed INSIDE A FRAME reaches the page's recorder with its step
//    (`secretValue`); `noteSecret` adds it to the page's set, so the page's own captured
//    requests are cleaned of it too (a card number typed in a payment frame and then
//    posted by the page);
//  - a request captured inside a frame is cleaned there with the secrets that frame
//    knows, and AGAIN by the page when it arrives (`redactEventSecrets` with the page's
//    set, which holds every secret of the page and of all its frames); when that changed
//    anything, the page sends the cleaned copy back so the service worker's buffer holds
//    it too. Secret values themselves are never sent to the frames.
import { redactKnownValues } from './bodyRedaction.js';

const FIELDS = ['requestBody', 'responseBody', 'url', 'finalUrl'];

// Adds a typed secret to a recorder's set (creating it). Returns true when it was added.
export function noteSecret(recorder, value) {
  if (!recorder || value == null || String(value) === '') return false;
  if (!recorder.secretValues) recorder.secretValues = new Set();
  recorder.secretValues.add(String(value));
  return true;
}

// The event with every known secret removed from its bodies and addresses. Returns
// { event, changed }; the input is not modified.
export function redactEventSecrets(event, secrets, redact = redactKnownValues) {
  if (!event || !secrets || !secrets.size) return { event, changed: false };
  let changed = false;
  const out = { ...event };
  for (const field of FIELDS) {
    if (typeof out[field] !== 'string') continue;
    const cleaned = redact(out[field], secrets);
    if (cleaned !== out[field]) { out[field] = cleaned; changed = true; }
  }
  return { event: out, changed };
}
