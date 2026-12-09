import { finder } from '@medv/finder';
export function generateFinderSelector(element) {
  try {
    return finder(element, { root: document.body, idName: () => true, className: (name) => !name.match(/^[a-z]{1,3}[A-Z]/), tagName: () => true, attr: (name) => ['data-testid', 'data-qa', 'role', 'aria-label'].includes(name), seedMinLength: 1, optimizedMinLength: 2, threshold: 1000 });
  } catch { return null; }
}
