import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import { redactBodyText, redactKnownValues, isSensitiveField, REDACTED_VALUE as R } from './bodyRedaction.js';

test('JSON: credential fields at any depth, everything else untouched', () => {
  const out = JSON.parse(redactBodyText(JSON.stringify({ email: 'a@b.c', password: 's3cret', profile: { newPassword: 'x', name: 'Ada' }, tokens: [{ access_token: 'abc', expires_in: 3600 }], apiKey: 'k', count: 2 })));
  assert.deepEqual(out, { email: 'a@b.c', password: R, profile: { newPassword: R, name: 'Ada' }, tokens: R, apiKey: R, count: 2 });
  assert.deepEqual(JSON.parse(redactBodyText(JSON.stringify({ auth: [{ access_token: 'abc', expires_in: 3600 }] }))), { auth: [{ access_token: R, expires_in: 3600 }] });
});
test('a body with nothing to hide is returned byte for byte', () => {
  const body = '{ "ok": true,\n  "items": [1, 2] }';
  assert.equal(redactBodyText(body), body);
  assert.equal(redactBodyText('plain text, password: none'), 'plain text, password: none');
  assert.equal(redactBodyText('<html><input name="password" value="x"></html>'), '<html><input name="password" value="x"></html>');
});
test('form bodies: URL-encoded and one field per line', () => {
  assert.equal(redactBodyText('username=tom&password=Super%20Secret&remember=1'), `username=tom&password=${encodeURIComponent(R)}&remember=1`);
  assert.equal(redactBodyText('user[email]=a%40b.c&user[password]=x'), `user[email]=a%40b.c&user[password]=${encodeURIComponent(R)}`);
  assert.equal(redactBodyText('name=Ada\ncard_number=4111111111111111\ncvv=123'), `name=Ada\ncard_number=${encodeURIComponent(R)}\ncvv=${encodeURIComponent(R)}`);
});
test('truncated JSON that no longer parses is still redacted by pattern', () => {
  const cut = '{"user":"tom","password":"s3cr\\"et","token":"abc","list":[1,2';
  assert.equal(redactBodyText(cut), `{"user":"tom","password":"${R}","token":"${R}","list":[1,2`);
});
test('field names: a credential word anywhere, short names as whole words, descriptions left alone', () => {
  for (const k of ['password', 'password_confirmation', 'passwordConfirm', 'newPassword', 'passcode', 'user[password]', 'client_secret', 'access_token', 'csrfToken', 'api_key', 'apiKey', 'Authorization', 'card_number', 'cardNumber', 'cvv', 'card_cvc', 'pin', 'userPin', 'otp', 'pass', 'totp', 'userpass', 'cardcvv', 'mfa_otp']) assert.equal(isSensitiveField(k), true, k);
  for (const k of ['tokenUrl', 'token_type', 'passwordHint', 'password_policy', 'secretSanta', 'token_expires_in', 'keyboard', 'passenger', 'shipping', 'spinner', 'spin', 'email', 'bypass_reason']) assert.equal(isSensitiveField(k), false, k);
});
test('a secret that is not a plain string is redacted whole', () => {
  assert.deepEqual(JSON.parse(redactBodyText(JSON.stringify({ pin: 1234, tokens: { a: 'x', b: 'y' }, password: ['a', 'b'], remember: true, token: null }))), { pin: R, tokens: R, password: R, remember: true, token: null });
});
test('FormData lines: a value may contain & and line breaks; all of it goes', () => {
  const e = encodeURIComponent(R);
  assert.equal(redactBodyText('user=tom\npassword=a&b=c&d\nremember=1'), `user=tom\npassword=${e}\nremember=1`);
  assert.equal(redactBodyText('note=hello\npassword=line one\nline two of the password\nremember=1'), `note=hello\npassword=${e}\nremember=1`);
  assert.equal(redactBodyText('a=1&password=x%26y&b=2'), `a=1&password=${e}&b=2`);
  assert.equal(redactBodyText('user=tom&password=hunter2\n'), `user=tom&password=${e}\n`, 'a URL-encoded body that ends in a line break');
  assert.equal(redactBodyText('a=1&token=abc\nb=2&pin=1234'), `a=1&token=${e}\nb=2&pin=${e}`);
});
test('cut-off JSON: numbers and a last value with no closing quote', () => {
  assert.equal(redactBodyText('{"user":"tom","pin":123456,"list":[1,'), `{"user":"tom","pin":"${R}","list":[1,`);
  assert.equal(redactBodyText('{"user":"tom","password":"s3cret that was cut he'), `{"user":"tom","password":"${R}"`);
});
test('known secret values are removed wherever they appear', () => {
  assert.equal(redactKnownValues('{"creds":"tom:hunter2!"}', ['hunter2!']), `{"creds":"tom:${R}"}`);
  assert.equal(redactKnownValues('q=hunter2%21&x=1', ['hunter2!']), `q=${R}&x=1`);
  assert.equal(redactKnownValues('pin 12 stays', ['12']), 'pin 12 stays', 'values under 4 characters are not replaced');
  assert.equal(redactKnownValues('nothing here', ['hunter2!']), 'nothing here');
});
test('the runner\'s copy is the same code', { skip: !fs.existsSync(new URL('../../../replayable/runner/src/engine/bodyRedaction.js', import.meta.url)) }, () => {
  const strip = (s) => s.split('\n').filter(l => !/^\/\/ Mirrored in/.test(l)).join('\n');
  assert.equal(strip(fs.readFileSync(new URL('../../../replayable/runner/src/engine/bodyRedaction.js', import.meta.url), 'utf8')), strip(fs.readFileSync(new URL('./bodyRedaction.js', import.meta.url), 'utf8')));
});
