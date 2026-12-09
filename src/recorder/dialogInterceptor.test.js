import { JSDOM } from 'jsdom';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { installDialogInterceptor, describeDialog } from './dialogInterceptor.js';
import { installNetworkInterceptor } from './networkInterceptorCore.js';

// A window whose native dialogs are stand-ins we control (jsdom's own only log "not implemented").
function makeWindow(answers = {}) {
  const dom = new JSDOM('<html><body></body></html>', { url: 'https://example.com/', runScripts: 'outside-only' });
  const win = dom.window;
  const calls = [];
  win.alert = function alert(message) { calls.push({ type: 'alert', self: this, args: [...arguments] }); return undefined; };
  win.confirm = function confirm(message) { calls.push({ type: 'confirm', self: this, args: [...arguments] }); return answers.confirm ?? true; };
  win.prompt = function prompt(message, value) { calls.push({ type: 'prompt', self: this, args: [...arguments] }); return 'prompt' in answers ? answers.prompt : 'typed'; };
  return { win, calls };
}

describe('describeDialog', () => {
  test('alert / confirm / prompt answers', () => {
    assert.deepEqual(describeDialog('alert', ['Saved'], undefined), { type: 'alert', message: 'Saved', accepted: true, promptText: null });
    assert.deepEqual(describeDialog('confirm', ['Delete?'], false), { type: 'confirm', message: 'Delete?', accepted: false, promptText: null });
    assert.deepEqual(describeDialog('prompt', ['Name?', 'x'], 'Ada'), { type: 'prompt', message: 'Name?', accepted: true, promptText: 'Ada' });
    assert.deepEqual(describeDialog('prompt', ['Name?'], null), { type: 'prompt', message: 'Name?', accepted: false, promptText: null });
    assert.equal(describeDialog('prompt', [], '').promptText, '', 'an empty answer is still an accepted prompt');
    assert.equal(describeDialog('alert', [], undefined).message, '');
    assert.equal(describeDialog('alert', ['x'.repeat(5000)], undefined).message.length, 2000);
  });
});

describe('installDialogInterceptor', () => {
  test('the native dialog still runs, the page gets the real answer, and one description is posted', () => {
    const { win, calls } = makeWindow({ confirm: false, prompt: 'Ada' });
    const posted = [];
    installDialogInterceptor(win, (d) => posted.push(d));
    assert.equal(win.alert('Saved'), undefined);
    assert.equal(win.confirm('Delete the order?'), false);
    assert.equal(win.prompt('Name?', 'anon'), 'Ada');
    assert.deepEqual(calls.map(c => c.type), ['alert', 'confirm', 'prompt']);
    assert.deepEqual(calls[2].args, ['Name?', 'anon'], 'arguments reach the native function untouched');
    assert.deepEqual(posted.map(({ openedAt, closedAt, ...d }) => d), [
      { type: 'alert', message: 'Saved', accepted: true, promptText: null },
      { type: 'confirm', message: 'Delete the order?', accepted: false, promptText: null },
      { type: 'prompt', message: 'Name?', accepted: true, promptText: 'Ada' },
    ]);
    assert.ok(posted.every(d => typeof d.openedAt === 'number' && d.closedAt >= d.openedAt));
  });

  test('a dismissed prompt reports accepted false', () => {
    const { win } = makeWindow({ prompt: null });
    const posted = [];
    installDialogInterceptor(win, (d) => posted.push(d));
    assert.equal(win.prompt('Name?'), null);
    assert.equal(posted[0].accepted, false);
    assert.equal(posted[0].promptText, null);
  });

  test('the page cannot tell: this, name, length and toString are the native function\'s', () => {
    const { win, calls } = makeWindow();
    const native = win.confirm;
    installDialogInterceptor(win, () => {});
    assert.equal(win.confirm.name, 'confirm');
    assert.equal(win.confirm.length, native.length);
    assert.equal(win.confirm.toString(), native.toString());
    assert.equal(String(win.confirm), String(native));
    assert.match(Function.prototype.toString.call(win.confirm), /\[native code\]/);
    const holder = { ask: win.confirm };
    holder.ask('as a method');
    win.confirm.call(win, 'explicit this');
    assert.equal(calls[0].self, holder);
    assert.equal(calls[1].self, win);
  });

  test('a failing reporter or a throwing native dialog never changes what the page sees', () => {
    const { win } = makeWindow({ confirm: true });
    installDialogInterceptor(win, () => { throw new Error('reporter down'); });
    assert.equal(win.confirm('ok?'), true);
    const { win: win2 } = makeWindow();
    win2.alert = () => { throw new win2.Error('blocked by sandbox'); };
    const posted = [];
    installDialogInterceptor(win2, (d) => posted.push(d));
    assert.throws(() => win2.alert('x'), /blocked by sandbox/);
    assert.equal(posted.length, 0);
  });

  test('installing twice wraps once', () => {
    const { win, calls } = makeWindow();
    const posted = [];
    installDialogInterceptor(win, (d) => posted.push(d));
    installDialogInterceptor(win, (d) => posted.push(d));
    win.alert('once');
    assert.equal(calls.length, 1);
    assert.equal(posted.length, 1);
  });
});

describe('dialogs through the interceptor queue', () => {
  test('queued until QA_CS_READY, then posted as QA_DIALOG_EVENT', async () => {
    const { win } = makeWindow({ confirm: true });
    // jsdom's postMessage leaves `source` unset; deliver same-window messages the way a browser does.
    win.postMessage = (data) => { win.dispatchEvent(new win.MessageEvent('message', { data, source: win, origin: 'https://example.com' })); };
    const received = [];
    win.addEventListener('message', (ev) => { if (ev.data?.type === 'QA_DIALOG_EVENT') received.push(ev.data.dialog); });
    installNetworkInterceptor(win);
    win.confirm('Leave the page?');
    await new Promise(r => setTimeout(r, 20));
    assert.equal(received.length, 0, 'held back until the content script listens');
    win.postMessage({ type: 'QA_CS_READY' }, '*');
    await new Promise(r => setTimeout(r, 30));
    assert.equal(received.length, 1);
    assert.equal(received[0].type, 'confirm');
    assert.equal(received[0].accepted, true);
    assert.equal(received[0].message, 'Leave the page?');
    win.alert('now live');
    await new Promise(r => setTimeout(r, 20));
    assert.equal(received.length, 2);
  });
});
