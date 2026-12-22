import assert from 'node:assert/strict';
import test from 'node:test';
import { identityOf, ownerCookies, secretsFor } from '../server/owner-identity.js';

const first = { owner: 'a'.repeat(32), device: '1'.repeat(32) };
const identities = new Map([
  ['old', first],
  ['new', { owner: first.owner, device: '2'.repeat(32) }],
  ['other', { owner: 'b'.repeat(32), device: '3'.repeat(32) }],
  ['invalid', { owner: 'not-an-id' }],
]);
const owners = { identify: (key) => identities.get(key) };
const chosen = { identity: first, name: 'nogg-owner-8000', key: 'old' };

test('one owner cookie selects the identity and retains its cookie name and key', () => {
  assert.deepEqual(identityOf(owners, 'nogg-owner-8000=old'), chosen);
});

test('two ports for one owner retain the first identity', () => {
  assert.deepEqual(identityOf(owners, 'nogg-owner-8000=old; nogg-owner-9000=new'), chosen);
});

test('two owners are ambiguous, not a choice between ports', () => {
  assert.deepEqual(identityOf(owners, 'nogg-owner-8000=old; nogg-owner-9000=other'), {
    ambiguous: true, identity: null,
  });
});

test('unknown keys and non-opaque owners are skipped', () => {
  const bad = 'nogg-owner-1=unknown; nogg-owner-2=invalid';
  assert.deepEqual(identityOf(owners, bad), { identity: null });
  assert.deepEqual(identityOf(owners, `${bad}; nogg-owner-8000=old`), chosen);
});

test('only the first eight owner cookies count', () => {
  const pairs = Array.from({ length: 8 }, (_, i) => [`nogg-owner-${8000 + i}`, 'old']);
  const header = ['ignored=x', ...pairs.map((pair) => pair.join('=')), 'nogg-owner-9000=other'].join('; ');
  assert.deepEqual(ownerCookies(header), pairs);
  assert.deepEqual(identityOf(owners, header), chosen);
});

test('non-string headers and names without a port suffix are ignored', () => {
  assert.deepEqual(ownerCookies(['nogg-owner-8000=old']), []);
  assert.deepEqual(ownerCookies('owner=old; nogg-owner-x=old; nogg-owner-123456=old'), []);
});

test('secret sources are supplied explicitly or created once per server with a state directory', () => {
  const secrets = {};
  assert.equal(secretsFor({ secrets }), secrets);
  assert.equal(secretsFor({}), null);
  const deps = { stateDir: '/unused' };
  const source = secretsFor(deps);
  assert.ok(source);
  assert.equal(secretsFor(deps), source);
  assert.notEqual(secretsFor({ ...deps }), source);
});
