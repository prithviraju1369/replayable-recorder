import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runHosts, mayNavigate } from './runHosts.js';

test('hosts of a session, web pages only', () => {
  assert.deepEqual(runHosts([{ url: 'https://shop.example.com/a' }, { url: 'https://shop.example.com/b?x=1' }, { url: 'http://localhost:8940/app' }, { url: 'javascript:alert(1)' }, { url: null }, { url: 'file:///etc/passwd' }]), ['localhost:8940', 'shop.example.com']);
});
test('a run may only open web pages on the hosts the user agreed to', () => {
  const ok = ['shop.example.com'];
  assert.equal(mayNavigate('https://shop.example.com/cart', ok), true);
  assert.equal(mayNavigate('https://mail.example.com/inbox', ok), false);
  assert.equal(mayNavigate('https://shop.example.com.evil.net/', ok), false);
  assert.equal(mayNavigate('javascript:alert(1)', ok), false);
  assert.equal(mayNavigate('file:///etc/passwd', ok), false);
  assert.equal(mayNavigate('chrome://settings', null), false, 'never a non-web scheme, even without a host list');
  assert.equal(mayNavigate('https://anything.example/', null), true);
});

test('an API step\'s own address is a site the run goes to; one on the page\'s site adds nothing', () => {
  const hosts = runHosts([
    { action_type: 'navigate', url: 'https://shop.test/' },
    { action_type: 'api-call', url: null, value: JSON.stringify({ method: 'POST', url: 'https://api.shop.test/v1/orders' }) },
    { action_type: 'api-call', url: null, value: JSON.stringify({ method: 'GET', url: '/api/orders' }) },
    { action_type: 'api-call', url: null, value: '{not json' },
    { action_type: 'fill', url: 'https://shop.test/', value: 'https://not-a-step-address.test/' },
  ]);
  assert.deepEqual(hosts, ['api.shop.test', 'shop.test']);
});
