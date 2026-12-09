import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { clipboardStep, encodeSteps, decodeSteps, stepLabel, looksLikeSteps, MAX_STEPS } from './stepClipboard.js';

const vector = JSON.parse(fs.readFileSync(new URL('./stepClipboard.vector.json', import.meta.url), 'utf8'));
const b64url = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

test('the shared vector: encode gives its data line, decode gives its payload', () => {
  const text = encodeSteps(vector.payload.steps, vector.payload.from);
  assert.equal(text.split('\n').pop(), vector.dataLine);
  assert.equal(text, vector.text);
  assert.deepEqual(decodeSteps(vector.text), { steps: vector.payload.steps, from: vector.payload.from });
  // Only the data line matters: the readable lines may say anything (another side's labels).
  assert.deepEqual(decodeSteps(`Replayable step: something else\n${vector.dataLine}`).steps, vector.payload.steps);
});

test('decode survives what clipboards do to text: CRLF, surrounding prose, indentation', () => {
  const pasted = `Here are the steps:\r\n  ${vector.text.replace(/\n/g, '\r\n')}  \r\n`;
  assert.deepEqual(decodeSteps(pasted).steps, vector.payload.steps);
  assert.equal(looksLikeSteps(pasted), true);
  assert.equal(looksLikeSteps('hello'), false);
});

test('a step never carries ids, sequence, timestamps or a secret', () => {
  const recorded = {
    sequence: 4, actionType: 'fill', url: 'https://a.test/login', locatorType: 'css', locatorValues: ['#pw'], inputType: 'password',
    value: '{{PASSWORD}}', secretValue: 'hunter2', visualCheckData: null, capturedAt: 1, arrivalIndex: 9, clientId: 'c-1',
  };
  const step = clipboardStep(recorded);
  assert.deepEqual(step, { actionType: 'fill', url: 'https://a.test/login', locatorType: 'css', locatorValues: ['#pw'], inputType: 'password', value: '{{PASSWORD}}', visualCheckData: null });
  const data = Buffer.from(encodeSteps([recorded]).split(':').pop(), 'base64url').toString('utf8');
  assert.ok(!data.includes('hunter2') && !data.includes('clientId') && !data.includes('arrivalIndex'));
  // A password field whose value is not a placeholder loses it.
  assert.equal(clipboardStep({ ...recorded, value: 'hunter2' }).value, null);
  // Tokens and the panel's row key leave visualCheckData.
  const vcd = clipboardStep({ actionType: 'visual-check', locatorValues: [], visualCheckData: { figmaNodeId: '1:2', checkKey: 'k', figmaToken: 'figd_x', label: 'Header' } }).visualCheckData;
  assert.deepEqual(vcd, { figmaNodeId: '1:2', label: 'Header' });
});

test('a backend row (snake_case) becomes the same step as the recorded action', () => {
  const row = { id: 'u', session_id: 's', sequence: 3, action_type: 'click', url: 'https://a.test/', locator_type: 'css', locator_value_1: '#ok', locator_value_2: null,
    input_type: 'button', value: null, visual_check_data: null, frame_chain: null, click_point: { x: 0.2, y: 0.8 }, created_at: '2026-11-16T00:00:00Z' };
  assert.deepEqual(clipboardStep(row, { inLayer: true }), { actionType: 'click', url: 'https://a.test/', locatorType: 'css', locatorValues: ['#ok'], inputType: 'button', value: null, visualCheckData: null, clickPoint: { x: 0.2, y: 0.8 }, inLayer: true });
});

test('decode refuses other versions, too many steps, too much data and damaged text', () => {
  const code = (fn) => { try { fn(); return null; } catch (err) { return err.code; } };
  assert.equal(code(() => decodeSteps('just some text')), 'NOT_STEPS');
  assert.equal(code(() => decodeSteps(`replayable-steps:v2:${b64url('{"v":2,"steps":[]}')}`)), 'VERSION');
  assert.equal(code(() => decodeSteps(`replayable-steps:v1:${b64url('{"v":2,"steps":[{"actionType":"click"}]}')}`)), 'VERSION');
  const many = JSON.stringify({ v: 1, steps: Array.from({ length: MAX_STEPS + 1 }, () => ({ actionType: 'click', locatorValues: ['#a'] })), from: {} });
  assert.equal(code(() => decodeSteps(`replayable-steps:v1:${b64url(many)}`)), 'TOO_MANY');
  assert.equal(code(() => decodeSteps(`replayable-steps:v1:${'A'.repeat(210 * 1024)}`)), 'TOO_LARGE');
  assert.equal(code(() => decodeSteps('replayable-steps:v1:@@@')), 'BAD_DATA');
  assert.equal(code(() => decodeSteps(`replayable-steps:v1:${b64url('{"v":1,"steps":[{"locatorValues":[]}]}')}`)), 'BAD_DATA');
  assert.equal(code(() => decodeSteps(`replayable-steps:v1:${b64url('not json')}`)), 'BAD_DATA');
  assert.equal(code(() => encodeSteps([])), 'EMPTY');
});

test('decode drops what a hand-edited paste adds', () => {
  const edited = JSON.stringify({ v: 1, steps: [{ actionType: 'click', locatorValues: ['#a'], id: 'x', sequence: 1, secretValue: 's', sessionId: 'other', __proto__: { polluted: true } }], from: { url: 'https://a.test/' } });
  const { steps, from } = decodeSteps(`replayable-steps:v1:${b64url(edited)}`);
  assert.deepEqual(steps, [{ actionType: 'click', url: null, locatorType: null, locatorValues: ['#a'], inputType: null, value: null, visualCheckData: null }]);
  assert.deepEqual(from, { url: 'https://a.test/', title: '' });
  assert.equal({}.polluted, undefined);
});

test('the readable line says what the step does', () => {
  assert.equal(stepLabel({ actionType: 'click', locatorValues: ["//button[normalize-space(.)='Accept all cookies']"] }), 'Click “Accept all cookies”');
  assert.equal(stepLabel({ actionType: 'fill', locatorValues: ['#q'], value: 'shoes' }), 'Type “shoes”');
  assert.equal(stepLabel({ actionType: 'navigate', url: 'https://shop.test/cart', locatorValues: [] }), 'Go to shop.test/cart');
  assert.equal(stepLabel({ actionType: 'click', locatorValues: ['/html/body/div[3]'] }), 'Click');
});

test('popup copies: a backend row takes the recorded copy (with inLayer) when one matches', async () => {
  const { stepsForRows, copiedMessage } = await import('./stepClipboard.js');
  const rows = [
    { id: '1', sequence: 1, action_type: 'navigate', url: 'https://a.test/', locator_value_1: null, value: null },
    { id: '2', sequence: 2, action_type: 'click', url: 'https://a.test/', locator_type: 'css', locator_value_1: '#accept', input_type: 'button', value: null },
  ];
  const log = [{ step: { actionType: 'click', url: 'https://a.test/', locatorType: 'css', locatorValues: ['#accept', '//button[1]'], inputType: 'button', value: null, visualCheckData: null, inLayer: true }, clientId: 'c', at: 1, title: 'Shop' }];
  const out = stepsForRows(rows, log);
  assert.deepEqual(out.map(o => o.matched), [false, true]);
  assert.equal(out[1].step.inLayer, true);
  assert.deepEqual(out[1].step.locatorValues, ['#accept', '//button[1]']);
  assert.equal(out[1].title, 'Shop');
  assert.equal(copiedMessage([out[1].step]), 'Copied: Click #accept — paste it into any test on the dashboard');
  assert.match(copiedMessage(out.map(o => o.step)), /^Copied 2 steps, from Go to a\.test — paste them/);
});
