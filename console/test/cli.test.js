// Small tests of the command line: every verb and flag of phase (a), parsed without effects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs, parsePort, UsageError } from '../bin/nogg-console.js';

test('no verb is serve on 127.0.0.1:7480', () => {
  assert.deepEqual(parseArgs([]), { verb: 'serve', bind: '127.0.0.1', port: 7480, rotate: false });
  assert.deepEqual(parseArgs(['serve']), { verb: 'serve', bind: '127.0.0.1', port: 7480, rotate: false });
});

test('--bind and --port, separate or inline', () => {
  assert.deepEqual(parseArgs(['--port', '9000']), { verb: 'serve', bind: '127.0.0.1', port: 9000, rotate: false });
  assert.deepEqual(parseArgs(['serve', '--bind=192.168.1.10', '--port=0']),
    { verb: 'serve', bind: '192.168.1.10', port: 0, rotate: false });
});

test('login and login --rotate', () => {
  assert.deepEqual(parseArgs(['login']), { verb: 'login', bind: '127.0.0.1', port: 7480, rotate: false });
  assert.deepEqual(parseArgs(['login', '--rotate']), { verb: 'login', bind: '127.0.0.1', port: 7480, rotate: true });
  assert.deepEqual(parseArgs(['login', '--port', '7500']), { verb: 'login', bind: '127.0.0.1', port: 7500, rotate: false });
});

test('service enable, disable and status', () => {
  assert.deepEqual(parseArgs(['service', 'enable', '--bind', '100.64.0.7']),
    { verb: 'service', action: 'enable', bind: '100.64.0.7', port: 7480, servePort: 8443 });
  assert.deepEqual(parseArgs(['service', 'enable', '--serve-port', '9443']),
    { verb: 'service', action: 'enable', bind: '127.0.0.1', port: 7480, servePort: 9443 });
  assert.deepEqual(parseArgs(['service', 'disable']), { verb: 'service', action: 'disable', bind: '127.0.0.1', port: 7480 });
  assert.deepEqual(parseArgs(['service', 'status']), { verb: 'service', action: 'status', bind: '127.0.0.1', port: 7480 });
});

test('help', () => {
  for (const argv of [['help'], ['--help'], ['-h'], ['login', '--help']]) assert.deepEqual(parseArgs(argv), { verb: 'help' });
});

test('usage errors', () => {
  for (const argv of [
    ['frobnicate'], ['--verbose'], ['serve', 'extra'], ['--rotate'], ['serve', '--rotate'], ['login', '--rotate=yes'],
    ['service'], ['service', 'restart'], ['service', 'disable', '--bind', '127.0.0.1'], ['service', 'status', '--port', '1'],
    ['--bind'], ['--bind='], ['--port'], ['--port', 'x'], ['--port', '-1'], ['--port', '65536'], ['--port', '1e3'],
    ['--port', '1', '--port', '2'], ['--bind', 'a', '--bind', 'b'],
    ['service', 'enable', '--serve-port', '0'], ['service', 'enable', '--serve-port', '65536'],
    ['service', 'enable', '--serve-port', '443'],
    ['service', 'status', '--serve-port', '8443'],
  ]) {
    assert.throws(() => parseArgs(argv), UsageError, argv.join(' '));
  }
});

test('ports from 0 to 65535', () => {
  assert.equal(parsePort('0'), 0);
  assert.equal(parsePort('65535'), 65535);
  assert.throws(() => parsePort('65536'), UsageError);
  assert.throws(() => parsePort(' 80'), UsageError);
});

test('only serve starts a reader; login and the service actions read without one', async () => {
  const { readerFor } = await import('../bin/nogg-console.js');
  assert.deepEqual(readerFor('serve'), {});
  assert.deepEqual(readerFor('login'), { reader: null });
  assert.deepEqual(readerFor('service'), { reader: null });
});
