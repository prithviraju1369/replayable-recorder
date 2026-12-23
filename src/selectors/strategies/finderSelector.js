import { finder } from '@medv/finder';
import { looksGenerated, looksGeneratedClass, writtenClasses } from '../landmarks.js';
// A made-up name can read like a word (kgaHyo); the name it stands beside gives it away.
const madeUp = (name) => { if (looksGeneratedClass(name)) return true; const el = document.getElementsByClassName(name)[0]; return !!el && !writtenClasses(el).includes(name); };
export function generateFinderSelector(element) {
  try {
    return finder(element, { root: document.body, idName: (name) => !looksGenerated(name), className: (name) => !madeUp(name), tagName: () => true, attr: (name, value) => ['data-testid', 'data-qa', 'role', 'aria-label'].includes(name) && !looksGenerated(value), seedMinLength: 1, optimizedMinLength: 2, threshold: 1000 });
  } catch { return null; }
}
