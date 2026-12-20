// The entries of the toolbar's "+ Add check" menu, in the order a QA needs them most: what
// is on the page, the page as a whole, what went on behind it, its design, its spacing.
// Five entries; the negative kinds (element-not-visible,
// text-not-visible) still exist in the recorder and the runner but are not listed here:
// testers found "hidden" confusing to record.
export const CHECK_MENU = [
  // Two ways to say what should be true (twelve entries asked a QA to
  // learn the tool before recording). The card that opens offers what fits what was clicked.
  { kind: 'thing', label: 'Something on the page', hint: 'Click it, then tick what should be true. Click several values to check them together: sorted, how many, a sum' },
  { kind: 'page', label: 'The whole page', hint: 'Its address, a text it says or does not say, no errors, looks the same as last time, accessibility' },
  { kind: 'network', label: 'What the page sent or received', hint: 'Behind the page: was the order really sent, did saving work, what did the server answer', divider: true },
  { kind: 'figma', label: 'Matches the Figma design', hint: 'Compare something on the page with its Figma drawing' },
  { kind: 'spacing', label: 'Spacing or padding', hint: 'Click two things: how far apart they are, or the space inside a box' },
];

export const FIGMA_OFF_HINT = 'Not available yet: this project has no Figma token. Any member can add one in the project’s settings on the dashboard, under “Design checks”.';

// The menu as it is drawn for this project. An entry that cannot be used here (the Figma
// check of a project with no Figma token) goes to the END, greyed (`off`) with its reason in
// place of its hint: a dead entry no longer sits above one that works (third review round,
// 2026-12-07). The line that sets the tools apart stays above the first of them.
export function checkMenuFor({ figmaConnected = false } = {}) {
  const items = CHECK_MENU.map(item => (item.kind === 'figma' && !figmaConnected ? { ...item, off: true, hint: FIGMA_OFF_HINT } : { ...item, off: false }));
  const ordered = [...items.filter(i => !i.off), ...items.filter(i => i.off)];
  const firstTool = ordered.findIndex(i => i.kind !== 'thing' && i.kind !== 'page');
  return ordered.map((item, i) => ({ ...item, divider: i === firstTool && i > 0 }));
}
