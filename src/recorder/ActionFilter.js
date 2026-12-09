/**
 * Smart action filter — cleans up recorded actions before syncing.
 * Handles combobox sequences, date picker consolidation, click-before-type, and semantic dedup.
 */

const COMBOBOX_SELECTORS = ['[role="combobox"]', '[role="listbox"]', '[role="option"]', 'select'];

export function filterActions(actions) {
  let filtered = actions;
  filtered = consolidateComboboxSequences(filtered);
  filtered = consolidateDatePickers(filtered);
  filtered = removeClickBeforeType(filtered);
  filtered = removeSemanticDuplicates(filtered);
  return filtered;
}

/**
 * Combobox: click on combobox → click on option → converts to single "select" action
 */
function consolidateComboboxSequences(actions) {
  const result = [];
  let i = 0;

  while (i < actions.length) {
    const current = actions[i];
    const next = actions[i + 1];

    if (current.actionType === 'click' && next?.actionType === 'click' && isComboboxInteraction(current, next)) {
      result.push({
        ...next,
        actionType: 'select',
        inputType: 'select',
        value: next.value || extractTextFromSelector(next),
        locatorValues: current.locatorValues,
        locatorType: current.locatorType,
      });
      i += 2;
    } else {
      result.push(current);
      i++;
    }
  }

  return result;
}

function isComboboxInteraction(clickAction, optionAction) {
  const clickSelectors = (clickAction.locatorValues || []).join(' ');
  const optionSelectors = (optionAction.locatorValues || []).join(' ');

  const isComboboxClick = COMBOBOX_SELECTORS.some(sel =>
    clickSelectors.includes('combobox') || clickSelectors.includes('listbox') ||
    clickAction.inputType === 'select'
  );

  const isOptionClick = optionSelectors.includes('option') || optionSelectors.includes('listbox');

  return isComboboxClick || isOptionClick;
}

/**
 * Date picker: open picker → click month/year nav → click date → consolidate to single fill with date value
 */
function consolidateDatePickers(actions) {
  const result = [];
  let i = 0;

  while (i < actions.length) {
    const current = actions[i];

    if (current.inputType === 'date' && current.actionType === 'click') {
      // Look ahead for the final date value
      let j = i + 1;
      let lastDateAction = current;

      while (j < actions.length) {
        const next = actions[j];
        if (isDatePickerInteraction(next)) {
          lastDateAction = next;
          j++;
        } else {
          break;
        }
      }

      // Use the last date action's value (the final selected date)
      result.push({
        ...current,
        actionType: 'fill',
        inputType: 'date',
        value: lastDateAction.value || current.value,
      });
      i = j;
    } else {
      result.push(current);
      i++;
    }
  }

  return result;
}

function isDatePickerInteraction(action) {
  if (!action) return false;
  if (action.inputType === 'date') return true;

  const selectors = (action.locatorValues || []).join(' ').toLowerCase();
  return selectors.includes('datepicker') || selectors.includes('calendar') ||
    selectors.includes('date-picker') || selectors.includes('day') ||
    selectors.includes('month') || selectors.includes('year');
}

/**
 * Click-before-type: if a click is immediately followed by a fill on the same element, remove the click
 */
function removeClickBeforeType(actions) {
  const result = [];

  for (let i = 0; i < actions.length; i++) {
    const current = actions[i];
    const next = actions[i + 1];

    if (current.actionType === 'click' && next?.actionType === 'fill' && sameElement(current, next)) {
      // Skip the click, keep the fill
      continue;
    }

    result.push(current);
  }

  return result;
}

/**
 * Semantic dedup: remove consecutive identical actions on the same element
 */
function removeSemanticDuplicates(actions) {
  const result = [];

  for (let i = 0; i < actions.length; i++) {
    const current = actions[i];
    const prev = result[result.length - 1];

    if (prev && isDuplicate(prev, current)) {
      // Replace previous with current (latest value wins for fills)
      if (current.actionType === 'fill') {
        result[result.length - 1] = current;
      }
      // For clicks, just skip the duplicate
      continue;
    }

    result.push(current);
  }

  return result;
}

function sameElement(a, b) {
  if (!a.locatorValues?.length || !b.locatorValues?.length) return false;
  return a.locatorValues[0] === b.locatorValues[0];
}

function isDuplicate(a, b) {
  if (a.actionType !== b.actionType) return false;
  if (!sameElement(a, b)) return false;
  if (a.actionType === 'fill' && a.value === b.value) return true;
  if (a.actionType === 'click') return true;
  return false;
}

function extractTextFromSelector(action) {
  // Try to extract text from XPath text() selectors
  const selector = action.locatorValues?.[0] || '';
  const textMatch = selector.match(/text\(\)="([^"]+)"/);
  return textMatch ? textMatch[1] : action.value || '';
}
