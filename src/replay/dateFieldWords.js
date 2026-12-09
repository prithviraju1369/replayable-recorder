// What a step's failure says when a date or time field did not take the step's text. One file
// for every place a test runs: the runner (engine/actionHandlers.js handleFill) and the recorder's
// "Run in this browser" (replay/stepExecutor.js fillElement) hold the same text of it, so the same
// step fails with the same words on a computer, in the cloud and in the person's own browser.
// A whole-file mirror (mirrors.test.js); no imports.
//
// A date or time field takes its value only in its own form (2026-12-05), whatever the browser
// shows (12/05/2026). A person reads what the field takes and what to do, in one sentence per
// kind of field. The step's text is never repeated: it may come from a variable.

/** The kinds of <input> that are a date or time field. */
export const DATE_FIELD_KINDS = ['date', 'time', 'datetime-local', 'month', 'week'];

// The text is written another way than the field takes it.
const WRITTEN_ANOTHER_WAY = {
  date: 'This date field takes a date written 2026-12-05 (year, month, day); the text of this step is written another way. Write it 2026-12-05, or in “Use a variable” choose Dates: 2026-11-27.',
  time: 'This time field takes a time written 09:30 (hours, minutes); the text of this step is written another way. Write it 09:30.',
  'datetime-local': 'This date and time field takes a date and time written 2026-12-05T09:30 (year, month, day, then the time); the text of this step is written another way. Write it 2026-12-05T09:30.',
  month: 'This month field takes a month written 2026-12 (year, month); the text of this step is written another way. Write it 2026-12.',
  week: 'This week field takes a week written 2026-W49 (year, week); the text of this step is written another way. Write it 2026-W49.',
};
// The text is written the field's way, and the field still kept nothing of it: what it names is
// not in the calendar or on the clock (31 February, 25:00, month 13, week 60).
const NO_SUCH = {
  date: 'This date field takes only a date that exists; the text of this step is written the right way (year, month, day), but there is no such date. Check its month and its day.',
  time: 'This time field takes only a time that exists; the text of this step is written the right way (hours, minutes), but there is no such time. Hours go from 00 to 23 and minutes from 00 to 59.',
  'datetime-local': 'This date and time field takes only a date and time that exist; the text of this step is written the right way (year, month, day, then the time), but there is no such date or no such time. Check its month, its day, its hours and its minutes.',
  month: 'This month field takes only a month that exists; the text of this step is written the right way (year, month), but there is no such month. Months go from 01 to 12.',
  week: 'This week field takes only a week that exists; the text of this step is written the right way (year, week), but that year has no such week. Weeks go from W01 to W52, and to W53 in some years.',
};
// The form each kind of field takes, as HTML has it (the year has four digits or more).
const TIME = '\\d{2}:\\d{2}(?::\\d{2}(?:\\.\\d{1,3})?)?';
const OWN_FORM = {
  date: /^\d{4,}-\d{2}-\d{2}$/,
  time: new RegExp(`^${TIME}$`),
  'datetime-local': new RegExp(`^\\d{4,}-\\d{2}-\\d{2}T${TIME}$`),
  month: /^\d{4,}-\d{2}$/,
  week: /^\d{4,}-W\d{2}$/,
};

/** Is the text written in the form a field of this kind takes? (Spaces around it do not count: a fill leaves them out.) */
export function inOwnForm(kind, text) {
  return Object.hasOwn(OWN_FORM, kind) && OWN_FORM[kind].test(String(text ?? '').trim());
}

/**
 * What a date or time field of this kind takes, as a step's failure says it; null for any other
 * field. With the step's `text` and what the field `kept` of it ('' when it kept nothing): a text
 * in the field's own form that it kept nothing of names a date or time that does not exist, and
 * the sentence says that. Anything else is written another way, as it is without a text.
 */
export function dateFieldWords(kind, text = null, kept = '') {
  if (!Object.hasOwn(WRITTEN_ANOTHER_WAY, kind)) return null;
  if (text != null && String(kept ?? '') === '' && inOwnForm(kind, text)) return NO_SUCH[kind];
  return WRITTEN_ANOTHER_WAY[kind];
}
