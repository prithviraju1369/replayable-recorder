// How a shown text or a field's value may be compared, in the order a person looks for
// them (replay/valueCompare.js VALUE_OPS), and what to type for each. Shared by the
// "Element has…" and "List or table…" panels.
export const COMPARE_CHOICES = [
  ['equals', 'is exactly'], ['contains', 'contains'], ['notContains', 'does not contain'], ['matches', 'matches the pattern'],
  ['numEquals', 'is the number'], ['gt', 'is more than'], ['gte', 'is at least'], ['lt', 'is less than'], ['lte', 'is at most'],
  ['dateEquals', 'is the date'], ['dateBefore', 'is before'], ['dateAfter', 'is after'],
  ['notEmpty', 'is not empty'], ['empty', 'is empty'],
];
export const EXPECTED_HINT = { matches: 'a pattern, e.g. ^\\d+ items$', numEquals: 'a number, or a sum: {{SUBTOTAL}} + {{TAX}}', gt: 'a number', gte: 'a number', lt: 'a number', lte: 'a number', dateEquals: 'a date, e.g. 2026-11-27 or {{TODAY}}', dateBefore: 'a date, or {{TODAY}}', dateAfter: 'a date, or {{TODAY}}' };
