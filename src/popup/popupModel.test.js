import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeStep, latestSteps, targetName, testRow, ago, defaultTitle, otherSite, projectNamed, runPlan, startedText, numberedSteps, latestNumbered, plainStepWords } from './popupModel.js';
import { stepSentence, capturedName, checkSaid, callRuleWords, callRulesWords, elementHasSentence, nameSaidOnce, elementRuleWords, healthSentence } from '../services/stepWords.js';

test('a step names what it acted on', () => {
  assert.deepEqual(describeStep({ action_type: 'click', locator_value_1: "//button[normalize-space(.)='Add to cart']" }), { verb: 'Click', detail: 'Add to cart', check: false });
  assert.deepEqual(describeStep({ action_type: 'fill', value: 'maya@example.com', locator_value_1: '#email' }), { verb: 'Type', detail: '“maya@example.com”', check: false });
  assert.equal(describeStep({ action_type: 'navigate', url: 'https://shop.example.com/cart' }).detail, 'shop.example.com/cart');
  assert.equal(describeStep({ action_type: 'assert-text-visible', value: 'Order placed' }).check, true);
  assert.equal(describeStep({ action_type: 'assert-network-request', value: JSON.stringify({ method: 'POST', urlPattern: '/api/orders' }) }).detail, 'the page sends “orders” to the server');
  assert.equal(describeStep({ action_type: 'visual-check', visual_check_data: { label: 'Checkout button' } }).detail, '“Checkout button” matches its Figma design');
  assert.equal(describeStep({ action_type: 'something-new' }).verb, 'something-new');
});

test('targetName reads labels, test attributes and ids, not structure', () => {
  assert.equal(targetName(["//input[@aria-label='Search']"]), 'Search');
  assert.equal(targetName(['[data-testid="buy"]']), 'buy');
  assert.equal(targetName(['#checkout']), '#checkout');
  assert.equal(targetName(['/html/body/div[2]/button']), null);
});

test('latest steps are the newest by arrival, newest first', () => {
  const steps = [
    { id: 'a', created_at: '2026-11-15T10:00:00Z' },
    { id: 'b', created_at: '2026-11-15T10:00:02Z' },
    { id: 'c', created_at: '2026-11-15T10:00:01Z' },
  ];
  assert.deepEqual(latestSteps(steps, 2).map(s => s.id), ['b', 'c']);
});

test('a recent test reads its last run', () => {
  const now = Date.parse('2026-11-15T12:00:00Z');
  assert.deepEqual(testRow({ action_count: 12, last_run: { status: 'completed', at: '2026-11-15T11:58:00Z' } }, now), { tone: 'pass', status: 'Passed', meta: '12 steps · 2 min ago' });
  assert.equal(testRow({ action_count: 1, last_run: { status: 'failed', at: '2026-11-15T09:00:00Z' } }, now).tone, 'fail');
  assert.deepEqual(testRow({ action_count: 1, last_run: null }, now), { tone: 'none', status: 'Not run yet', meta: '1 step' });
  assert.equal(testRow({ status: 'recording', action_count: 3 }, now).tone, 'draft');
  assert.equal(ago('2026-11-14T10:00:00Z', now), 'yesterday');
});

test('an unnamed recording is named after its site', () => {
  assert.match(defaultTitle('shop.example.com', new Date('2026-11-15T14:05:00')), /^shop\.example\.com · Nov 15, 2:05\s?PM$/);
});

test('an anchored XPath is named by the element, not the landmark it is anchored on', () => {
  assert.equal(targetName(["//main[.//h2[normalize-space(.)='Linen shirt']]//button[normalize-space(.)='Add to cart']"]), 'Add to cart');
  assert.equal(targetName(["//main[.//h2[normalize-space(.)='Linen shirt']]//button[@data-testid='add']"]), 'add');
  assert.equal(targetName(["(//div[@role='dialog']//button[normalize-space(.)='OK'])[2]"]), 'OK');
});

test('readable text anywhere in the chain beats an id', () => {
  assert.equal(targetName(['#buy', "//button[normalize-space(.)='Add to cart']"]), 'Add to cart');
});

test('a first project is named after the site', async () => {
  const { firstProjectName } = await import('./popupModel.js');
  assert.equal(firstProjectName('shop.example.com'), 'shop.example.com');
  assert.equal(firstProjectName('www.Example.com'), 'example.com');
  assert.equal(firstProjectName('localhost:3000'), 'localhost:3000');
  assert.equal(firstProjectName(''), 'My first project');
  assert.equal(firstProjectName(undefined), 'My first project');
  assert.equal(firstProjectName('a'.repeat(300)).length, 100);
});

// Where a run goes is the platform's choice; this browser only when nothing else can, or on request.
const pc = (over = {}) => ({ id: 'c1', name: 'MacBook-Pro', mine: true, ownerName: 'Me', busy: false, ...over });
const route = (over = {}) => ({ place: 'computer', reason: 'own', computer: pc(), waiting: false, computers: 1, ...over });

test('runPlan: a computer or the cloud takes the run when one can, and says which', () => {
  assert.deepEqual(runPlan(route()), { where: 'computer', browserOffered: true, line: 'Runs on your computer (MacBook-Pro), in the background.' });
  assert.equal(runPlan(route({ reason: 'teammate', computer: pc({ mine: false, ownerName: 'Asha', name: 'asha-mbp' }) })).line, "Runs on Asha's computer (asha-mbp), in the background.");
  assert.equal(runPlan(route({ reason: 'shared', computer: pc({ mine: false, ownerName: null, name: 'build-box' }) })).line, 'Runs on build-box, in the background.');
  assert.match(runPlan(route({ waiting: true, reason: 'busy' })).line, /when it is free/);
  assert.deepEqual(runPlan(route({ place: 'cloud', reason: 'no-computer', computer: null })), { where: 'cloud', browserOffered: true, line: 'It will run in our cloud, because the Replayable app for your computer is not open.' });
  assert.equal(runPlan(route({ place: 'cloud', reason: 'computers-busy' })).line, 'Runs on your computer (MacBook-Pro) or in the cloud, whichever is free first.');
  assert.equal(runPlan(route({ place: 'cloud', reason: 'cloud', computer: null })).line, 'Runs in the cloud.');
});

test('runPlan: this browser only when nothing else can take it, with the reason and the way out', () => {
  const none = (over = {}) => route({ place: 'none', reason: 'plan', computer: null, ...over });
  const p = runPlan(none());
  assert.equal(p.where, 'browser'); assert.equal(p.browserOffered, false);
  assert.equal(p.line, 'Runs in this browser. No computer of yours is online. Open the Replayable desktop app to run tests in the background.');
  assert.match(runPlan(none({ computers: 0 })).line, /No computer is connected yet\./);
  assert.match(runPlan(none({ reason: 'localhost' })).line, /a site on this computer/);
  assert.match(runPlan(none({ reason: 'private-address' })).line, /your own network/);
  assert.match(runPlan(none({ reason: 'credits' })).line, /cloud minutes are used up/);
});

test('runPlan: on request this browser wins; an answer that could not be read leaves it to the platform', () => {
  assert.deepEqual(runPlan(route(), { preferBrowser: true }), { where: 'browser', line: 'Runs in this browser, as you asked.', browserOffered: false });
  assert.deepEqual(runPlan(null), { where: 'server', line: '', browserOffered: true });
  assert.equal(runPlan(null, { preferBrowser: true }).where, 'browser');
});

test('startedText: where the run is going', () => {
  assert.match(startedText('computer'), /on a computer of yours/);
  assert.match(startedText('cloud'), /in the cloud/);
  assert.match(startedText('server'), /^Running now/);
  assert.match(startedText('computer', { queued: true }), /^Queued/);
});

// Usability review, 2026-12-06: the popup's step numbers are the dashboard's.
test('latest steps are numbered as the saved test will be: a click that only put the cursor in a field is not a step', () => {
  const rows = [
    { id: 'a', action_type: 'navigate', captured_at: '1000', arrival_index: 1 },
    { id: 'b', action_type: 'click', locator_value_1: '#user', captured_at: '2000', arrival_index: 2 },
    { id: 'c', action_type: 'fill', locator_value_1: '#user', value: 'standard_user', captured_at: '2100', arrival_index: 3 },
    { id: 'd', action_type: 'click', locator_value_1: '#pass', captured_at: '3000', arrival_index: 5 },
    // Typed text is stamped at its first key and can arrive after the click that followed it.
    { id: 'f', action_type: 'click', locator_value_1: '#login', captured_at: '4000', arrival_index: 6 },
    { id: 'e', action_type: 'fill', locator_value_1: '#pass', value: '{{PASSWORD}}', captured_at: '3100', arrival_index: 7 },
  ];
  assert.deepEqual(numberedSteps(rows).map(x => [x.n, x.row.id]), [[1, 'a'], [2, 'c'], [3, 'e'], [4, 'f']]);
  assert.deepEqual(latestNumbered(rows, 2).map(x => [x.n, x.row.id]), [[4, 'f'], [3, 'e']]);
});

test('a typed password reads as "the saved password" in the popup, never as its code name', () => {
  const d = plainStepWords({ action_type: 'fill', value: '{{PASSWORD}}', locator_value_1: '#password' });
  assert.equal(d.verb, 'Type');
  assert.match(d.detail, /^the saved password/);
  assert.ok(!/\{\{/.test(`${d.verb} ${d.detail}`));
});

// Usability review, 2026-12-06 (asked for by the builder of the test and run pages).
test('a wait reads in seconds a person says; a check of traffic to another site names that site', async () => {
  const { stepSentence, otherSiteOf } = await import('../services/stepWords.js');
  assert.equal(stepSentence({ action_type: 'wait', value: '2000' }), 'Wait 2 seconds');
  assert.equal(stepSentence({ action_type: 'wait', value: '1000' }), 'Wait 1 second');
  assert.equal(stepSentence({ action_type: 'wait', value: '65000' }), 'Wait 1 minute 5 seconds');
  const page = 'https://www.saucedemo.com/inventory.html';
  // Marked by the recorder (the pattern alone names no site).
  assert.equal(stepSentence({ action_type: 'assert-network-request', url: page, value: JSON.stringify({ method: 'POST', urlPattern: '*/collect*', background: { kind: 'tracking', host: 'www.google-analytics.com', other: true } }) }), 'Check that the page sends “collect” to another site (google-analytics.com)');
  // Named by the pattern, when the page's own address is known.
  assert.equal(stepSentence({ action_type: 'assert-network-request', url: page, value: JSON.stringify({ method: 'POST', urlPattern: '*://events.backtrace.io/api/unique-events/submit*' }) }), 'Check that the page sends “unique events submit” to another site (events.backtrace.io)');
  assert.equal(stepSentence({ action_type: 'assert-network-not-called', url: page, value: JSON.stringify({ method: 'GET', urlPattern: '*://stats.example.net/*' }) }), 'Check it never happens that the page contacts another site (stats.example.net)');
  // The tested site's own addresses stay "the server": another name of the same site, a path alone, the site reporting to itself.
  assert.equal(stepSentence({ action_type: 'assert-network-request', url: page, value: JSON.stringify({ method: 'POST', urlPattern: 'https://api.saucedemo.com/api/cart*' }) }), 'Check that the page sends “cart” to the server');
  assert.equal(stepSentence({ action_type: 'assert-network-request', url: page, value: JSON.stringify({ method: 'POST', urlPattern: '*/collect*', background: { kind: 'tracking', host: 'www.saucedemo.com' } }) }), 'Check that the page sends “collect” to the server');
  assert.equal(otherSiteOf({ urlPattern: '*://stats.example.net/*' }), '', 'without the page, a pattern names no other site');
});

// ── Usability review round two (2026-12-07) ──
test('a click reads by the words on the button and the item it sits in, when the recorder kept them', () => {
  const click = { action_type: 'click', locator_value_1: "//button[@data-test='add-to-cart-sauce-labs-backpack']", visual_check_data: { label: 'Add to cart', within: 'Sauce Labs Backpack' } };
  assert.equal(capturedName(click), '“Add to cart” in “Sauce Labs Backpack”');
  assert.equal(stepSentence(click), 'Click “Add to cart” in “Sauce Labs Backpack”');
  assert.deepEqual(plainStepWords({ actionType: 'click', locatorValues: ['#add-to-cart-sauce-labs-backpack'], visualCheckData: { label: 'Add to cart', within: 'Sauce Labs Backpack' } }), { verb: 'Click', detail: '“Add to cart” in “Sauce Labs Backpack”', check: false });
  assert.equal(stepSentence({ action_type: 'click', locator_value_1: '#checkout', visual_check_data: { label: 'Checkout' } }), 'Click “Checkout”');
  assert.equal(stepSentence({ action_type: 'hover', locator_value_1: '#menu', visual_check_data: { label: 'Products' } }), 'Hover “Products”');
  // A step recorded before names were kept reads as it did, from how it is found.
  assert.equal(stepSentence({ action_type: 'click', locator_value_1: "//button[@data-test='add-to-cart-sauce-labs-backpack']" }), 'Click “add to cart sauce labs backpack”');
  // Only for steps that click or point: a design check's label is its own.
  assert.equal(capturedName({ action_type: 'visual-check', visual_check_data: { label: 'Checkout button' } }), null);
  assert.equal(capturedName({ action_type: 'click', visual_check_data: { label: '  ' } }), null);
});

test('going back and forward in the browser are steps a person reads at once', () => {
  assert.equal(stepSentence({ action_type: 'history', value: 'back' }), 'Go back');
  assert.equal(stepSentence({ actionType: 'history', value: 'forward' }), 'Go forward');
  assert.deepEqual(plainStepWords({ actionType: 'history', value: 'back' }), { verb: 'Go back', detail: null });
});

test('"it works" is two rules in the saved step and one in words; a message nobody answers is not "works"', () => {
  const pair = [{ field: 'status', op: 'gte', value: '200' }, { field: 'status', op: 'lt', value: '300' }];
  assert.deepEqual(callRulesWords(pair), ['it works']);
  assert.deepEqual(callRulesWords([...pair, { field: 'responseBody', op: 'isNotEmpty', value: '' }]).length, 2);
  assert.equal(callRuleWords(pair[0]), 'an answer came');
  assert.deepEqual(callRulesWords([pair[0]]), ['an answer came'], 'alone it says what it checks');
  assert.deepEqual(callRulesWords([pair[1]]), ['it works'], 'a step saved before the pair reads as it did');
  assert.equal(checkSaid({ action_type: 'assert-network-request', value: JSON.stringify({ method: 'POST', urlPattern: '/api/orders', checks: pair }) }), 'the page sends “orders” to the server and it works');
});

test('a thing named by the words the rule expects is said once; "is shown", never "is visible"', () => {
  const says = (v) => [{ kind: 'text', op: 'equals', value: v }];
  assert.equal(elementHasSentence({ target: 'button “Remove” in “Sauce Labs Backpack”', rules: says('Remove') }), 'the button in “Sauce Labs Backpack” says “Remove”');
  assert.equal(elementHasSentence({ target: 'heading “Thank you for your order!”', rules: says('Thank you for your order!') }), 'the page shows the heading “Thank you for your order!”');
  assert.equal(elementHasSentence({ target: 'the text “Sauce Labs Onesie”', rules: says('Sauce Labs Onesie') }), 'the page shows the text “Sauce Labs Onesie”');
  assert.equal(elementHasSentence({ target: '“Total: $19.42”', rules: says('Total: $19.42') }), 'the page shows the text “Total: $19.42”');
  // With another rule beside it the thing keeps its place in the sentence.
  assert.equal(elementHasSentence({ target: 'heading “Thank you”', rules: [...says('Thank you'), { kind: 'state', name: 'visible' }] }), 'the heading says “Thank you” and is shown');
  // A name the recorder cut short is still the same words.
  assert.equal(nameSaidOnce('heading “Thank you for your order, it is on its…”', says('Thank you for your order, it is on its way to you')), 'the heading');
  // Another name than the value, a label, another rule: as they are.
  assert.equal(elementHasSentence({ target: 'the badge of “Cart”', rules: says('2') }), 'the badge of “Cart” says “2”');
  assert.equal(elementHasSentence({ target: '“Subtotal”', rules: says('$40.00') }), '“Subtotal” says “$40.00”');
  assert.equal(elementHasSentence({ target: 'button “Remove”', rules: [{ kind: 'state', name: 'visible' }] }), 'button “Remove” is shown');
  assert.equal(elementRuleWords({ kind: 'state', name: 'hidden' }), 'is on the page but not shown');
  // A page that is healthy says what each rule is, up to three.
  assert.equal(healthSentence({ rules: [{ kind: 'errors' }, { kind: 'images' }] }), 'the page is healthy: no errors on the page and every image loaded');
});

// ── Third review round (2026-12-07) ──
import { callRuleRows, checkSaid as said3, spacingSentence, designSentence, stepSentence as sentence3, plainStepWords as plain3, elementHasSentence as has3, rememberSentence as remember3 } from '../services/stepWords.js';

test('"It works" is one row with one verdict, however its two rules ended', () => {
  const came = (over = {}) => ({ field: 'status', op: 'gte', expected: '200', ...over });
  const works = (over = {}) => ({ field: 'status', op: 'lt', expected: '300', ...over });
  // Both held.
  assert.deepEqual(callRuleRows([came({ passed: true, actual: '201' }), works({ passed: true, actual: '201' })]).map(r => [r.words, r.passed, r.warned, r.actual, r.message]), [['it works', true, false, '201', null]]);
  // Nobody answered: "An answer came ✗" and "It works ✓" were two rows.
  const none = callRuleRows([came({ passed: false, actual: '0' }), works({ passed: true, actual: '0' })]);
  assert.equal(none.length, 1);
  assert.deepEqual([none[0].words, none[0].passed, none[0].warned, none[0].actual, none[0].message], ['it works', false, false, null, 'no answer came']);
  assert.equal(none[0].rules.length, 2, 'the two results it stands for');
  // The server refused: one row, failed, with the code that came.
  const refused = callRuleRows([came({ passed: true, actual: '500' }), works({ passed: false, actual: '500' })]);
  assert.deepEqual([refused[0].words, refused[0].passed, refused[0].actual, refused[0].message], ['it works', false, '500', null]);
  // A rule that only warns: the row warns.
  const warned = callRuleRows([came({ passed: false, warned: true, actual: '0' }), works({ passed: true, actual: '0' })]);
  assert.deepEqual([warned[0].passed, warned[0].warned], [false, true]);
  // The other rules keep their place and their own row; the pair sits where its first rule was.
  const rows = callRuleRows([{ field: 'responseBody', path: '$.total', op: 'equals', expected: '63', passed: true, actual: '63' }, came({ passed: true, actual: '200' }), { field: 'duration', op: 'lt', expected: '1000', passed: false, warned: true, actual: '1400' }, works({ passed: true, actual: '200' })]);
  assert.deepEqual(rows.map(r => r.words), ['in the answer, “total” is “63”', 'it works', 'the server answers within 1 s']);
  assert.deepEqual(rows.map(r => r.passed), [true, true, false]);
  assert.equal(rows[2].warned, true);
  // One half alone is its own row, as before; rules as a step holds them (`value`, not judged) read the same.
  assert.deepEqual(callRuleRows([works({ passed: true, actual: '204' })]).map(r => r.words), ['it works']);
  assert.deepEqual(callRuleRows([came({ passed: true, actual: '204' })]).map(r => r.words), ['an answer came']);
  assert.deepEqual(callRuleRows([{ field: 'status', op: 'gte', value: '200' }, { field: 'status', op: 'lt', value: '300' }]).map(r => [r.words, r.passed]), [['it works', null]]);
  assert.deepEqual(callRuleRows(null), []);
  // The recorder's own lists (the popup's steps, the note after adding) say it once too.
  const step = { actionType: 'assert-network-request', url: 'https://shop.test/cart', value: JSON.stringify({ method: 'POST', urlPattern: '*/api/orders*', checks: [{ field: 'status', op: 'gte', value: '200' }, { field: 'status', op: 'lt', value: '300' }] }) };
  assert.deepEqual(callRulesWords(JSON.parse(step.value).checks), ['it works']);
  assert.equal(said3(step), 'the page sends “orders” to the server and it works');
});

test('a spacing check, a design check and a "Remember" step read as on the test page', () => {
  const between = { element1Text: 'Remove', element1Label: 'the button “Remove”', element2Text: 'Add to cart', element2Label: 'the button “Add to cart”' };
  assert.equal(spacingSentence(between), 'Check the space between “Remove” and “Add to cart”');
  assert.equal(spacingSentence({ mode: 'padding', element1Text: 'Thank you for your order!', element2Text: '', element2Label: 'the box “checkout complete container”' }), 'Check the space around “Thank you for your order!” inside the box “checkout complete container”');
  assert.equal(spacingSentence({ mode: 'padding', element1Text: 'Thank you for your order!' }), 'Check the space around “Thank you for your order!” inside its box');
  assert.equal(spacingSentence({ element1Selector: '[data-testid="total"]', element2Selector: '#pay' }), 'Check the space between “total” and “pay”');
  assert.equal(spacingSentence(null), 'Check the space between two parts of the page');
  const spacing = { actionType: 'spacing-check', visualCheckData: between };
  assert.deepEqual(plain3(spacing), { verb: 'Check', detail: 'the space between “Remove” and “Add to cart”', check: true });
  assert.equal(sentence3(spacing), 'Check the space between “Remove” and “Add to cart”');
  assert.equal(said3(spacing), 'the space between “Remove” and “Add to cart” stays as it is now', 'the note after adding it');
  assert.equal(said3({ action_type: 'spacing-check', visual_check_data: { mode: 'padding', element1Text: 'Total', element2Label: 'the box around it' } }), 'the space around “Total” inside the box around it stays as it is now');

  assert.equal(designSentence({ label: 'Order summary card' }), 'Check that “Order summary card” matches its Figma design');
  assert.equal(designSentence({ figmaNodeName: 'Button/Primary', elementLabel: 'the button “Checkout”', label: 'Button/Primary → the button “Checkout”' }), 'Check that the button “Checkout” matches its Figma design', 'what the person sees, not "frame → part"');
  assert.equal(designSentence({ figmaNodeName: 'Hero', elementLabel: 'div#hero "Welcome"', label: 'Hero banner' }), 'Check that “Hero banner” matches its Figma design', 'a name from the site\'s code is never said bare');
  assert.equal(designSentence(null), 'Check that a part of the page matches its Figma design');
  const design = { action_type: 'visual-check', visual_check_data: { figmaNodeName: 'Button/Primary', elementLabel: 'the button “Checkout”', label: 'Button/Primary → the button “Checkout”' } };
  assert.deepEqual(plain3(design), { verb: 'Check that', detail: 'the button “Checkout” matches its Figma design', check: true });
  assert.equal(said3(design), 'the button “Checkout” matches its Figma design');

  const remember = { actionType: 'remember', value: JSON.stringify({ name: 'CART_COUNT', label: 'cart count', sample: '1', target: 'the badge “1”' }) };
  assert.deepEqual(plain3(remember), { verb: 'Remember', detail: 'cart count: “1”', check: false });
  assert.equal(`Remember ${remember3(JSON.parse(remember.value))}`, 'Remember cart count: “1”', 'the test page\'s sentence');
});

test('plain sentences say "is shown", never "visible", "hidden" or "element"', () => {
  const shown = { action_type: 'assert-element-visible', locator_value_1: "//button[normalize-space(.)='Add to cart']" };
  assert.equal(sentence3(shown), 'Check that “Add to cart” is shown');
  assert.equal(sentence3({ action_type: 'assert-element-not-visible', locator_value_1: '#spinner' }), 'Check that something on the page is not shown');
  assert.equal(sentence3({ action_type: 'assert-element-visible', value: 'Thank you for your order!', locator_value_1: '.complete-header' }), 'Check that “Thank you for your order!” is shown', 'the words on it, as the test page says it');
  assert.equal(has3({ target: 'the button “Pay”', rules: [{ kind: 'state', name: 'visible' }] }), 'the button “Pay” is shown');
  assert.equal(has3({ target: 'the button “Pay”', rules: [{ kind: 'state', name: 'hidden' }] }), 'the button “Pay” is on the page but not shown');
  assert.equal(has3({ rules: [{ kind: 'state', name: 'visible' }] }), 'something on the page is shown');
  assert.equal(remember3({ name: 'TOTAL' }), 'TOTAL from the text of something on the page');
  const kinds = ['assert-element-visible', 'assert-element-not-visible', 'assert-text-visible', 'assert-text-not-visible', 'assert-element-has', 'spacing-check', 'visual-check', 'remember', 'assert-list', 'assert-page-health', 'assert-looks-same', 'assert-accessible', 'block-start', 'condition', 'element'];
  for (const actionType of kinds) {
    // (a text check says the text it was given: no step's own words there)
    for (const value of /text/.test(actionType) ? [null, 'Sold out'] : [null, '{}', JSON.stringify({ rules: [{ kind: 'state', name: 'visible' }, { kind: 'state', name: 'hidden' }], when: 'shown', kind: 'if', do: 'click' })]) {
      const line = `${sentence3({ actionType, value })} | ${Object.values(plain3({ actionType, value })).join(' ')}`;
      assert.doesNotMatch(line, /\b(visible|hidden|element|validation|picture)\b/i, `${actionType}: ${line}`);
    }
  }
});

test('a text named by a mark is said as the text, and "does not say" stays what it is', async () => {
  const { elementHasSentence: f } = await import(new URL('../services/stepWords.js', import.meta.url)), rule = (op, value) => [{ kind: 'text', op, value }];
  assert.equal(f({ target: '“✓”', rules: rule('equals', 'Thank you, Emma') }), 'the text says “Thank you, Emma”');
  assert.match(f({ target: '“✓”', rules: rule('notContains', 'Sorry') }), /^the text .*not.*“Sorry”/); assert.equal(f({ target: '“Total”', rules: rule('equals', '5') }), '“Total” says “5”');
});

test('a second website is not silently saved into the first one’s project', () => {
  const first = { id: 1, name: 'saucedemo.com' }, second = { id: 2, name: 'Second.example' };
  assert.equal(otherSite(first, 'www.saucedemo.com'), null);
  assert.equal(otherSite(first, 'app.saucedemo.com'), null, 'a part of the same site');
  assert.equal(otherSite(first, 'www.second.example'), 'second.example');
  assert.equal(otherSite({ id: 3, name: 'Checkout' }, 'second.example'), null, 'a project with a name of its own takes every site');
  assert.equal(otherSite(null, 'second.example'), null);
  assert.equal(otherSite({ id: 4, name: 'localhost:4500' }, 'second.example'), 'second.example');
  assert.equal(otherSite({ id: 4, name: 'localhost:4500' }, 'localhost:3000'), null, 'another port of the same computer');
  assert.equal(projectNamed([first, second], 'www.second.example'), second);
  assert.equal(projectNamed([first], 'second.example'), null);
});
