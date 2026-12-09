// Which fields hold a secret (their content is never a step value), and what a visible
// check keeps of an element.
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<html><body></body></html>', { url: 'https://example.com/' });
global.window = dom.window;
global.document = dom.window.document;

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { secretFieldName, secretKindFromWords, nameWords, assertionValue, detectInputType, ASSERT_VALUE_MAX_LEN } from './ValueExtractor.js';

const mk = (html) => { document.body.innerHTML = html; return document.body.querySelector('input, textarea, p, div'); };

describe('secretFieldName: what the page declares', () => {
  test('password fields keep their naming', () => {
    assert.equal(secretFieldName(mk('<input type="password" name="password">')), 'PASSWORD');
    assert.equal(secretFieldName(mk('<input type="password" name="confirmPassword">')), 'CONFIRM_PASSWORD');
    assert.equal(secretFieldName(mk('<input type="text" autocomplete="current-password" name="x">')), 'PASSWORD');
  });
  test('autocomplete card and one-time-code fields', () => {
    assert.equal(secretFieldName(mk('<input autocomplete="cc-number">')), 'CARD_NUMBER');
    assert.equal(secretFieldName(mk('<input autocomplete="cc-csc">')), 'CARD_SECURITY_CODE');
    assert.equal(secretFieldName(mk('<input autocomplete="one-time-code">')), 'ONE_TIME_CODE');
  });
});

describe('secretFieldName: what the field is called', () => {
  const cases = [
    ['<input type="text" name="user_password">', 'PASSWORD'],
    ['<input type="text" name="adminPassword">', 'ADMIN_PASSWORD'],
    ['<input type="text" id="passcode">', 'PASSCODE'],
    ['<input type="tel" name="pin">', 'PIN'],
    ['<input type="text" name="otp">', 'ONE_TIME_CODE'],
    ['<input type="text" id="otpCode">', 'ONE_TIME_CODE'],
    ['<input type="text" name="cvv">', 'CARD_SECURITY_CODE'],
    ['<input type="text" name="card-cvc">', 'CARD_SECURITY_CODE'],
    ['<input type="text" name="cardNumber">', 'CARD_NUMBER'],
    ['<input type="text" name="card_number">', 'CARD_NUMBER'],
    ['<input type="text" name="ssn">', 'SSN'],
    ['<input type="text" name="client_secret">', 'SECRET'],
    ['<input type="text" name="access_token">', 'TOKEN'],
    ['<input type="text" name="apiKey">', 'API_KEY'],
    ['<input type="text" name="api-key">', 'API_KEY'],
    ['<input type="text" aria-label="API key">', 'API_KEY'],
    ['<input type="text" placeholder="Card number">', 'CARD_NUMBER'],
    ['<label for="f1">Security PIN</label><input type="text" id="f1">', 'PIN'],
    ['<label>One-time code <input type="text"></label>', 'ONE_TIME_CODE'],
  ];
  for (const [html, expected] of cases) test(`${html} → ${expected}`, () => assert.equal(secretFieldName(mk(html)), expected));

  const ordinary = [
    '<input type="text" name="email">',
    '<input type="text" name="pincode">',
    '<input type="text" name="pin_code">',
    '<input type="text" name="shipping">',
    '<input type="text" name="spinner">',
    '<input type="text" name="tokenName">',
    '<input type="text" name="password_hint">',
    '<input type="text" name="secret_question">',
    '<input type="text" name="cardholder_name">',
    '<input type="text" name="card_holder">',
    '<input type="text" name="description">',
    '<input type="search" name="token">',
    '<input type="email" name="secret">',
    '<input type="checkbox" name="token">',
    '<input type="text" placeholder="Search for a token by its name or by the first letters of its value">',
    '<label for="f2">Postal PIN code</label><input type="text" id="f2">',
  ];
  for (const html of ordinary) test(`${html} is an ordinary field`, () => assert.equal(secretFieldName(mk(html)), null));

  test('only inputs: a textarea called "secret" is not treated as one', () => {
    assert.equal(secretFieldName(mk('<textarea name="secret"></textarea>')), null);
  });
});

describe('the words behind the guess', () => {
  test('nameWords splits camelCase and separators', () => {
    assert.deepEqual(nameWords('userApiKey'), ['user', 'api', 'key']);
    assert.deepEqual(nameWords('card-number_2'), ['card', 'number', '2']);
    assert.deepEqual(nameWords(null), []);
  });
  test('secretKindFromWords matches whole words only', () => {
    assert.equal(secretKindFromWords(['shipping']), null);
    assert.equal(secretKindFromWords(['pin']), 'PIN');
    assert.equal(secretKindFromWords(['api', 'key']), 'API_KEY');
    assert.equal(secretKindFromWords(['key']), null);
    assert.equal(secretKindFromWords([]), null);
  });
});

describe('assertionValue', () => {
  test('nothing for a secret field, by type or by name', () => {
    const pw = mk('<input type="password">'); pw.value = 'hunter2';
    assert.equal(assertionValue(pw), null);
    const key = mk('<input type="text" name="api_key">'); key.value = 'sk-1';
    assert.equal(assertionValue(key), null);
  });
  test('text is collapsed and capped', () => {
    const p = mk(`<p>${'lorem  ipsum\n'.repeat(100)}</p>`);
    const v = assertionValue(p);
    assert.equal(v.length, ASSERT_VALUE_MAX_LEN);
    assert.ok(!/\s{2}/.test(v));
    assert.equal(assertionValue(mk('<div></div>')), null);
  });
  test('an ordinary field keeps what it holds', () => {
    const f = mk('<input type="text" name="city">'); f.value = ' Lisbon ';
    assert.equal(assertionValue(f), 'Lisbon');
  });
});

// Review of 2026-12-06: only a date field was stored as what it is; a time, date and time, month or
// week field was stored as plain text, so the test page offered it a made-up day it cannot take.
test('a date or time field of any of the five kinds is stored as its own kind; any other field as before', () => {
  const field = (type) => { const el = document.createElement('input'); el.setAttribute('type', type); return el; };
  for (const kind of ['date', 'time', 'datetime-local', 'month', 'week']) assert.equal(detectInputType(field(kind)), kind, kind);
  for (const kind of ['email', 'password', 'number', 'tel', 'url']) assert.equal(detectInputType(field(kind)), kind, kind);
  for (const kind of ['text', 'search', 'color', 'range']) assert.equal(detectInputType(field(kind)), 'text', kind);
  assert.equal(detectInputType(field('checkbox')), 'checkbox');
  assert.equal(detectInputType(document.createElement('textarea')), 'text');
});
