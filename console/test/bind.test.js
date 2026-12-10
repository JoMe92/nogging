// Small tests of the bind policy (design Decision 4): the literal private address list, pure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authorizeBind, checkBind } from '../server/bind.js';

const accepted = (text) => {
  const verdict = checkBind(text);
  assert.equal(verdict.ok, true, `${text}: ${verdict.message}`);
  return verdict;
};
const refused = (text, pattern) => {
  const verdict = checkBind(text);
  assert.equal(verdict.ok, false, text);
  assert.match(verdict.message, pattern, text);
  assert.ok(verdict.message.startsWith(`refusing --bind ${text}:`), verdict.message);
};

test('loopback is accepted and marked as loopback', () => {
  for (const text of ['127.0.0.1', '127.255.255.254', '::1', '0:0:0:0:0:0:0:1']) {
    assert.equal(accepted(text).loopback, true, text);
  }
  assert.equal(accepted('0:0:0:0:0:0:0:1').address, '::1');
});

test('the RFC 1918 and link-local IPv4 ranges are accepted, edges included', () => {
  for (const text of ['10.0.0.0', '10.255.255.255', '172.16.0.1', '172.31.255.255', '192.168.0.1',
    '192.168.255.255', '169.254.0.1', '169.254.255.255']) {
    const verdict = accepted(text);
    assert.deepEqual(verdict, { ok: true, address: text, loopback: false, family: 4 });
  }
});

test('CGNAT and ULA are accepted', () => {
  for (const text of ['100.64.0.0', '100.101.102.103', '100.127.255.255']) assert.equal(accepted(text).family, 4, text);
  for (const text of ['fd00::1', 'fc00::', 'fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff']) assert.equal(accepted(text).family, 6, text);
});

test('IPv6 is canonical: lower case, compressed', () => {
  assert.equal(accepted('FD12:3456:0:0:0:0:0:0001').address, 'fd12:3456::1');
  assert.equal(accepted('fd00:0:1:0:0:1:0:0').address, 'fd00:0:1::1:0:0');
  assert.equal(accepted('fd00:1:2:3:4:5:6:7').address, 'fd00:1:2:3:4:5:6:7');
});

test('link-local IPv6 needs a zone, and keeps it', () => {
  assert.equal(accepted('fe80::1%eth0').address, 'fe80::1%eth0');
  assert.equal(accepted('FE80::ABCD%wlan0').address, 'fe80::abcd%wlan0');
  refused('fe80::1', /needs a zone/);
  refused('fe80::1%', /needs a zone/);
  refused('fe80::1%a/b', /needs a zone/);
  refused('fe80::1%eth0%x', /needs a zone/);
});

test('A wildcard is refused', () => {
  refused('0.0.0.0', /wildcard/);
  refused('::', /wildcard/);
  refused('0:0:0:0:0:0:0:0', /wildcard/);
});

test('A public address is refused', () => {
  for (const text of ['8.8.8.8', '1.1.1.1', '100.63.255.255', '100.128.0.0', '172.15.255.255', '172.32.0.0',
    '192.169.0.1', '169.253.255.255', '11.0.0.1', '255.255.255.255', '224.0.0.1']) {
    refused(text, /not a private address/);
  }
  for (const text of ['2001:db8::1', '2606:4700::1111', 'fe00::1', 'ff02::1', 'fec0::1']) refused(text, /not a private address/);
});

test('a hostname is refused, localhost included', () => {
  for (const text of ['localhost', 'pi.local', 'example.com', 'pi.tailnet.ts.net', '', ' 127.0.0.1', '127.0.0.1 ']) {
    refused(text, /literal IP address, not a hostname/);
  }
});

test('malformed literals are refused, never guessed', () => {
  for (const text of ['127.1', '127.0.0.01', '010.0.0.1', '192.168.1.256', '192.168.1', '1.2.3.4.5', '0x7f.0.0.1',
    'fd00:::1', 'fd00::1::2', 'fd00:12345::1', '1:2:3:4:5:6:7:8:9', 'fd00:1:2:3:4:5:6', ':fd00::1', 'g::1']) {
    refused(text, /literal IP address, not a hostname/);
  }
});

test('IPv4-mapped is refused', () => {
  refused('::ffff:192.168.1.10', /IPv4-mapped/);
  refused('::FFFF:127.0.0.1', /IPv4-mapped/);
  refused('0:0:0:0:0:ffff:c0a8:010a', /IPv4-mapped/);
});

test('only a link-local IPv6 address takes a zone', () => {
  refused('192.168.1.10%eth0', /zone/);
  refused('fd00::1%eth0', /zone/);
});

test('a non-loopback bind asks the caller gate; loopback never does', async () => {
  let asked = 0;
  const verdict = (answer) => async () => { asked += 1; return answer; };
  assert.deepEqual(await authorizeBind(accepted('127.0.0.1'), verdict({ ok: false, reason: 'x' })), { ok: true, gate: null });
  assert.equal(asked, 0);
  const operator = { ok: true, reason: 'operator terminal', class: 'operator', name: null };
  assert.deepEqual(await authorizeBind(accepted('100.64.0.7'), verdict(operator)), { ok: true, gate: operator });
  const orchestrator = { ok: true, reason: 'the Orchestration Agent', class: 'orchestrator', name: 'nogg-orchestrator-x' };
  assert.deepEqual(await authorizeBind(accepted('100.101.102.103'), verdict(orchestrator)), { ok: true, gate: orchestrator });
  const no = await authorizeBind(accepted('192.168.1.10'), verdict({ ok: false, reason: 'caller class session (a Lead)' }));
  assert.equal(no.ok, false);
  assert.match(no.message, /^refusing --bind 192\.168\.1\.10: caller class session.*operator.*Orchestration Agent/);
  const failed = await authorizeBind(accepted('fd00::1'), async () => { throw new Error('nogg api caller timed out'); });
  assert.equal(failed.ok, false);
  assert.match(failed.message, /timed out/);
  assert.equal(asked, 3);
});
