// Small tests of the pure envelope contract (architecture-improvements-32).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as envelope from '../server/nogg-envelope.js';
import * as client from '../server/nogg-client.js';

const { API_VERSION, NoggError, unwrap, versionMismatch } = envelope;
const doc = (value) => JSON.stringify(value);
function refused(fn, code, message) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof NoggError);
    assert.equal(error.code, code);
    if (message !== undefined) assert.equal(error.message, message);
    return true;
  });
}

test('the client re-exports the very same envelope names', () => {
  assert.equal(client.API_VERSION, API_VERSION);
  assert.equal(client.NoggError, NoggError);
  assert.equal(client.unwrap, unwrap);
  assert.equal(client.versionMismatch, versionMismatch);
  const error = new client.NoggError('x', 'y');
  assert.ok(error instanceof envelope.NoggError && error instanceof Error);
  assert.equal(error.name, 'NoggError');
});

test('a successful envelope yields its data, even null or false', () => {
  assert.deepEqual(unwrap('chat', 0, doc({ api_version: API_VERSION, data: { a: 1 } })), { a: 1 });
  assert.equal(unwrap('chat', 0, doc({ api_version: API_VERSION, data: null })), null);
  assert.equal(unwrap('chat', 0, doc({ api_version: API_VERSION, data: false })), false);
});

test('malformed output is bad_output with the exact label', () => {
  refused(() => unwrap('chat', 0, 'not json'), 'bad_output', 'nogg api chat exited 0 without a JSON document');
  refused(() => unwrap('ticket chat-send', 1, '', false, 'ticket'), 'bad_output',
    'nogg ticket chat-send exited 1 without a JSON document');
});

test('a version mismatch is refused unless anyVersion is set', () => {
  refused(() => unwrap('chat', 0, doc({ api_version: 2, data: 1 })), 'api_version_mismatch',
    `nogg api chat answered in version 2, the Console speaks ${API_VERSION}`);
  refused(() => unwrap('chat', 0, 'null'), 'api_version_mismatch');
  refused(() => unwrap('chat', 0, '5', true), 'api_version_mismatch');
  assert.equal(unwrap('version', 0, doc({ api_version: 9, data: 'ok' }), true), 'ok');
  assert.match(versionMismatch([]), /supports version none;/);
  assert.match(versionMismatch([2, 3]), /version 1, but nogg supports version 2, 3;/);
});

test('error document and status precedence', () => {
  // data wins only with exit 0
  refused(() => unwrap('chat', 1, doc({ api_version: API_VERSION, data: 1, error: { code: 'denied', message: 'no' } })),
    'denied', 'no');
  assert.equal(unwrap('chat', 0, doc({ api_version: API_VERSION, data: 1, error: { code: 'denied' } })), 1);
  refused(() => unwrap('chat', 1, doc({ api_version: API_VERSION, error: { code: 'denied' } })), 'denied', '');
  refused(() => unwrap('chat', 2, doc({ api_version: API_VERSION })), 'usage', 'nogg api chat exited 2');
  refused(() => unwrap('chat', 1, doc({ api_version: API_VERSION, error: { code: 7 } })), 'bad_output', 'nogg api chat exited 1');
  refused(() => unwrap('chat', 0, doc({ api_version: API_VERSION })), 'bad_output', 'nogg api chat exited 0');
});
