import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideHistoryMove, watchHistoryMoves, MAX_MOVES } from './historyMoves.js';

const ev = (over = {}) => ({ navigationType: 'traverse', userInitiated: true, destination: { sameDocument: true, index: 1, key: 'k1' }, ...over });

test('Back pressed in the browser, inside one document → back; Forward → forward', () => {
  assert.deepEqual(decideHistoryMove(ev(), 2), { value: 'back', times: 1, key: 'k1' });
  assert.deepEqual(decideHistoryMove(ev({ destination: { sameDocument: true, index: 3, key: 'k3' } }), 2), { value: 'forward', times: 1, key: 'k3' });
  assert.equal(decideHistoryMove(ev({ destination: { sameDocument: true, index: 0, key: 'k0' } }), 3).times, 3);
  assert.equal(decideHistoryMove(ev({ destination: { sameDocument: true, index: 0, key: 'k0' } }), 40).times, MAX_MOVES);
});

test('not recorded: the page\'s own history.back(), a move to another document, a link, an unknown place', () => {
  assert.equal(decideHistoryMove(ev({ userInitiated: false }), 2), null, 'the click on the site\'s button is the step');
  assert.equal(decideHistoryMove(ev({ destination: { sameDocument: false, index: 1 } }), 2), null, 'a page load is recorded as one');
  assert.equal(decideHistoryMove(ev({ navigationType: 'push' }), 2), null);
  assert.equal(decideHistoryMove(ev({ destination: { sameDocument: true, index: -1 } }), 2), null);
  assert.equal(decideHistoryMove(ev(), null), null);
  assert.equal(decideHistoryMove(ev(), 1), null);
  assert.equal(decideHistoryMove(null, 1), null);
});

// A stand-in for window.navigation.
function fakeNavigation(index = 2, key = 'k2') {
  const listeners = {};
  return {
    currentEntry: { index, key },
    addEventListener: (t, f) => { (listeners[t] || (listeners[t] = new Set())).add(f); },
    removeEventListener: (t, f) => { listeners[t]?.delete(f); },
    fire(t, e) { for (const f of listeners[t] || []) f(e); },
    count: (t) => (listeners[t] ? listeners[t].size : 0),
  };
}

test('the watcher reports the move once it has happened, and only then', () => {
  const nav = fakeNavigation();
  const seen = [];
  const stop = watchHistoryMoves({ navigation: nav }, (m) => seen.push(m));
  nav.fire('navigate', ev());
  assert.deepEqual(seen, [], 'not before it happened');
  nav.currentEntry = { index: 1, key: 'k1' };
  nav.fire('currententrychange', { navigationType: 'traverse' });
  assert.deepEqual(seen, [{ value: 'back', times: 1 }]);
  // The page's own history.back(): nothing.
  nav.fire('navigate', ev({ userInitiated: false, destination: { sameDocument: true, index: 0, key: 'k0' } }));
  nav.currentEntry = { index: 0, key: 'k0' };
  nav.fire('currententrychange', { navigationType: 'traverse' });
  // A link of the site (a push) after a move that never happened: nothing.
  nav.fire('navigate', ev({ destination: { sameDocument: true, index: 1, key: 'k1' } }));
  nav.fire('currententrychange', { navigationType: 'push' });
  // It ended on another entry than announced: not guessed.
  nav.fire('navigate', ev({ destination: { sameDocument: true, index: 1, key: 'k1' } }));
  nav.currentEntry = { index: 2, key: 'other' };
  nav.fire('currententrychange', { navigationType: 'traverse' });
  assert.equal(seen.length, 1);
  stop();
  assert.equal(nav.count('navigate'), 0);
  assert.equal(nav.count('currententrychange'), 0);
});

test('a browser without the Navigation API: nothing is watched, nothing breaks', () => {
  const stop = watchHistoryMoves({}, () => { throw new Error('never'); });
  assert.equal(typeof stop, 'function');
  stop();
});

// ── A move that loads another document (third review round, 2026-12-07) ──
import { leavingMove, watchLeaving, decideLoadedMove, JUST_BEFORE_MS } from './historyMoves.js';

test('the page being left says what it knows of the move: which way, how far, who asked', () => {
  const leave = (over = {}) => ({ navigationType: 'traverse', userInitiated: true, destination: { sameDocument: false, index: 1, key: 'k1' }, ...over });
  assert.deepEqual(leavingMove(leave(), 2), { value: 'back', times: 1, key: 'k1', userInitiated: true });
  assert.deepEqual(leavingMove(leave({ destination: { sameDocument: false, index: 4, key: 'k4' } }), 2), { value: 'forward', times: 2, key: 'k4', userInitiated: true });
  assert.deepEqual(leavingMove(leave({ userInitiated: false }), 2), { value: 'back', times: 1, key: 'k1', userInitiated: false }, 'the page\'s own history.back() is told too: the next page must know it was not the person');
  assert.equal(leavingMove(leave({ destination: { sameDocument: true, index: 1, key: 'k1' } }), 2), null, 'inside one document: the other watcher\'s');
  assert.equal(leavingMove(leave({ navigationType: 'push' }), 2), null, 'a link');
  assert.equal(leavingMove(leave({ navigationType: 'reload' }), 2), null);
  assert.deepEqual(leavingMove(leave({ destination: { sameDocument: false, index: -1, key: 'kx' } }), 2), { value: null, times: null, key: 'kx', userInitiated: true }, 'where it leads is not known here');
  assert.equal(leavingMove(null, 2), null);
  const nav = fakeNavigation(2, 'k2');
  const told = [];
  const stop = watchLeaving({ navigation: nav }, (m) => told.push(m));
  nav.fire('navigate', leave());
  nav.fire('navigate', ev());                       // a move inside the document: not this watcher's
  nav.fire('navigate', leave({ navigationType: 'push' }));
  assert.deepEqual(told, [{ value: 'back', times: 1, key: 'k1', userInitiated: true }]);
  stop();
  assert.equal(nav.count('navigate'), 0);
  assert.equal(typeof watchLeaving({}, () => {}), 'function', 'a browser without the Navigation API: nothing is watched');
});

test('the page that loaded: Back or Forward pressed in the browser is "Go back" / "Go forward"', () => {
  const load = (over = {}) => ({ transitionType: 'link', transitionQualifiers: ['forward_back'], timeStamp: 100_000, ...over });
  const act = (from, to, key = 'k1') => ({ navigationType: 'traverse', from: from == null ? null : { index: from, key: `k${from}` }, entry: { index: to, key } });
  const person = { value: 'back', times: 1, key: 'k1', userInitiated: true };
  // The page before said the person asked for it.
  assert.deepEqual(decideLoadedMove({ activation: act(2, 1), navigation: load({ leaving: person }) }), { kind: 'history', value: 'back', times: 1 });
  assert.deepEqual(decideLoadedMove({ activation: act(1, 2, 'k2'), navigation: load({ leaving: { value: 'forward', times: 1, key: 'k2', userInitiated: true } }) }), { kind: 'history', value: 'forward', times: 1 });
  assert.deepEqual(decideLoadedMove({ activation: act(4, 1), navigation: load({ leaving: { ...person, times: 3 } }) }), { kind: 'history', value: 'back', times: 3 }, 'Back held down: three entries');
  // … even right after a click: who asked is known, so the time between does not decide.
  assert.deepEqual(decideLoadedMove({ activation: act(2, 1), navigation: load({ leaving: person }), lastInteractionAt: 99_900 }), { kind: 'history', value: 'back', times: 1 });
  // `entry` missing on the activation: the page's current entry.
  assert.deepEqual(decideLoadedMove({ activation: { navigationType: 'traverse', from: { index: 2, key: 'k2' } }, currentEntry: { index: 1, key: 'k1' }, navigation: load({ leaving: person }) }), { kind: 'history', value: 'back', times: 1 });
});

test('the site\'s own back button adds no "Go back": the move is the effect of the click', () => {
  const load = (over = {}) => ({ transitionType: 'link', transitionQualifiers: ['forward_back'], timeStamp: 100_000, ...over });
  const act = { navigationType: 'traverse', from: { index: 2, key: 'k2' }, entry: { index: 1, key: 'k1' } };
  // The page before said the page itself did it (history.back() behind its button).
  assert.deepEqual(decideLoadedMove({ activation: act, navigation: load({ leaving: { value: 'back', times: 1, key: 'k1', userInitiated: false } }), lastInteractionAt: 99_800 }), { kind: 'effect' });
  assert.deepEqual(decideLoadedMove({ activation: act, navigation: load({ leaving: { value: 'back', times: 1, key: 'k1', userInitiated: false } }) }), { kind: 'effect' }, 'also with no step before it: the page went back by itself');
  // Nothing was heard from the page before: a click or key step just before the move made it.
  assert.deepEqual(decideLoadedMove({ activation: act, navigation: load(), lastInteractionAt: 100_000 - 300 }), { kind: 'effect' });
  assert.deepEqual(decideLoadedMove({ activation: act, navigation: load(), lastInteractionAt: 100_000 - JUST_BEFORE_MS }), { kind: 'effect' });
  // A step made a while before is not what moved it: the person pressed Back.
  assert.deepEqual(decideLoadedMove({ activation: act, navigation: load(), lastInteractionAt: 100_000 - 4000 }), { kind: 'history', value: 'back', times: 1 });
  assert.deepEqual(decideLoadedMove({ activation: act, navigation: load() }), { kind: 'history', value: 'back', times: 1 });
  // What the page before said about ANOTHER entry is not about this load.
  assert.deepEqual(decideLoadedMove({ activation: act, navigation: load({ leaving: { value: 'back', times: 1, key: 'other', userInitiated: false } }), lastInteractionAt: 90_000 }), { kind: 'history', value: 'back', times: 1 });
});

test('where it cannot be told, the load is recorded as before', () => {
  const load = (over = {}) => ({ transitionType: 'link', transitionQualifiers: ['forward_back'], timeStamp: 100_000, ...over });
  const act = { navigationType: 'traverse', from: { index: 2, key: 'k2' }, entry: { index: 1, key: 'k1' } };
  assert.equal(decideLoadedMove({ activation: act, navigation: null }), null, 'the service worker did not see the load');
  assert.equal(decideLoadedMove({ activation: act, navigation: load({ transitionQualifiers: [] }) }), null, 'the browser does not call it a move in the history');
  assert.equal(decideLoadedMove({ activation: null, navigation: load() }), null, 'a browser without navigation.activation');
  assert.equal(decideLoadedMove({ activation: { ...act, navigationType: 'push' }, navigation: load() }), null, 'the page was reached by a link');
  assert.equal(decideLoadedMove({ activation: { ...act, navigationType: 'reload' }, navigation: load() }), null);
  assert.equal(decideLoadedMove({ activation: { navigationType: 'traverse', from: null, entry: { index: 1, key: 'k1' } }, navigation: load() }), null, 'the page before was another site\'s: which way is not known');
  assert.equal(decideLoadedMove({ activation: { navigationType: 'traverse', from: { index: -1, key: 'x' }, entry: { index: 1, key: 'k1' } }, navigation: load() }), null);
  // … unless the page before said which way.
  assert.deepEqual(decideLoadedMove({ activation: { navigationType: 'traverse', from: null, entry: { index: 1, key: 'k1' } }, navigation: load({ leaving: { value: 'back', times: 1, key: 'k1', userInitiated: true } }) }), { kind: 'history', value: 'back', times: 1 });
  assert.equal(decideLoadedMove(), null);
});
