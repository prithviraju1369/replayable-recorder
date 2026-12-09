import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInsertSender, newInsertState, addedRange, insertBody, INSERT_STATE_KEY } from './insertSender.js';

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    async get(k) { return { [k]: data[k] }; },
    async set(o) { Object.assign(data, JSON.parse(JSON.stringify(o))); },
    async remove(k) { delete data[k]; },
  };
}
// A test of `n` steps on the server: an insert after `afterSequence` takes number +1 and
// pushes the later ones down, as sessionService.insertAction does.
function fakeServer(n) {
  const steps = Array.from({ length: n }, (_, i) => ({ id: `o${i + 1}`, sequence: i + 1 }));
  let next = 1;
  const calls = [];
  const fetchBackend = async ({ url, body }) => {
    const { afterSequence, action } = JSON.parse(body);
    calls.push({ url, afterSequence, action });
    const at = Math.min(afterSequence + 1, steps.length + 1);
    for (const s of steps) if (s.sequence >= at) s.sequence++;
    const row = { id: `n${next++}`, sequence: at, action_type: action.actionType, label: action.value };
    steps.push(row);
    return { ok: true, status: 201, text: JSON.stringify({ ok: true, action: row }) };
  };
  return { steps, calls, fetchBackend, order: () => [...steps].sort((a, b) => a.sequence - b.sequence).map(s => s.id) };
}
const auth = async () => ({ backend: 'https://b.test', token: 't' });
const act = (clientId, value) => ({ sequence: 1, actionType: 'click', locatorValues: ['#x'], value, clientId, arrivalIndex: 0 });

test('steps land in the order they were made, after the chosen step', async () => {
  const server = fakeServer(5);
  const storage = memoryStorage({ [INSERT_STATE_KEY]: newInsertState({ sessionId: 's1', afterSequence: 2, testName: 'Checkout' }) });
  const sender = createInsertSender({ storage, fetchBackend: server.fetchBackend, auth });
  const r1 = await sender.send('s1', [act('a', 'first'), act('b', 'second')]);
  const r2 = await sender.send('s1', [act('c', 'third')]);
  assert.equal(r1.ok, true); assert.equal(r1.inserted, 2); assert.equal(r2.inserted, 1);
  assert.deepEqual(server.order(), ['o1', 'o2', 'n1', 'n2', 'n3', 'o3', 'o4', 'o5']);
  assert.deepEqual(server.calls.map(c => c.afterSequence), [2, 3, 4]);
  assert.equal(server.calls[0].url, 'https://b.test/api/sessions/s1/actions/insert');
  assert.equal('sequence' in server.calls[0].action, false);
  assert.deepEqual(r1.actions.map(a => [a.clientId, a.sequence]), [['a', 3], ['b', 4]]);
  assert.deepEqual(addedRange(storage.data[INSERT_STATE_KEY]), { first: 3, last: 5 });
});

test('an action sent twice is inserted once', async () => {
  const server = fakeServer(1);
  const storage = memoryStorage({ [INSERT_STATE_KEY]: newInsertState({ sessionId: 's1', afterSequence: 1 }) });
  const sender = createInsertSender({ storage, fetchBackend: server.fetchBackend, auth });
  await sender.send('s1', [act('a', 'x')]);
  const again = await sender.send('s1', [act('a', 'x'), act('b', 'y')]);
  assert.equal(server.calls.length, 2);
  assert.equal(again.inserted, 1);
  assert.deepEqual(again.actions.map(a => a.clientId), ['a', 'b']);
});

test('sends made at the same moment are serialised', async () => {
  const server = fakeServer(0);
  const storage = memoryStorage({ [INSERT_STATE_KEY]: newInsertState({ sessionId: 's1', afterSequence: 0 }) });
  const sender = createInsertSender({ storage, fetchBackend: server.fetchBackend, auth });
  await Promise.all([sender.send('s1', [act('a', '1')]), sender.send('s1', [act('b', '2')]), sender.send('s1', [act('c', '3')])]);
  assert.deepEqual(server.order(), ['n1', 'n2', 'n3']);
});

test('a failure stops the batch and keeps the position; the retry carries on', async () => {
  const server = fakeServer(2);
  let fail = true;
  const fetchBackend = async (req) => {
    if (fail && JSON.parse(req.body).action.clientId === 'b') return { ok: false, status: 500, text: '{"ok":false,"error":"boom"}' };
    return server.fetchBackend(req);
  };
  const storage = memoryStorage({ [INSERT_STATE_KEY]: newInsertState({ sessionId: 's1', afterSequence: 1 }) });
  const sender = createInsertSender({ storage, fetchBackend, auth });
  const r = await sender.send('s1', [act('a', '1'), act('b', '2')]);
  assert.equal(r.ok, false); assert.equal(r.error, 'boom'); assert.equal(r.inserted, 1);
  fail = false;
  const retry = await sender.send('s1', [act('a', '1'), act('b', '2')]);
  assert.equal(retry.ok, true); assert.equal(retry.inserted, 1);
  assert.deepEqual(server.order(), ['o1', 'n1', 'n2', 'o2']);
});

test('undo of an inserted step moves the position back', async () => {
  const server = fakeServer(3);
  const storage = memoryStorage({ [INSERT_STATE_KEY]: newInsertState({ sessionId: 's1', afterSequence: 1 }) });
  const sender = createInsertSender({ storage, fetchBackend: server.fetchBackend, auth });
  await sender.send('s1', [act('a', '1'), act('b', '2')]); // steps 2 and 3
  const r = await sender.removed(3);
  assert.equal(r.afterSequence, 2);
  const st = storage.data[INSERT_STATE_KEY];
  assert.equal(st.sent.b, undefined); assert.equal(st.sent.a.sequence, 2);
  assert.deepEqual(addedRange(st), { first: 2, last: 2 });
});

test('another test, or no insert in progress, is refused', async () => {
  const storage = memoryStorage({ [INSERT_STATE_KEY]: newInsertState({ sessionId: 's1', afterSequence: 1 }) });
  const sender = createInsertSender({ storage, fetchBackend: async () => assert.fail('no call'), auth });
  assert.equal((await sender.send('s2', [act('a', '1')])).ok, false);
  assert.equal(addedRange(newInsertState({ sessionId: 's', afterSequence: 4 })), null);
  assert.deepEqual(insertBody(3, { sequence: 9, actionType: 'click' }), { afterSequence: 3, action: { actionType: 'click' } });
});
