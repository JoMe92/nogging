// Pure Tailscale Serve state decisions: DNS identity, HTTPS availability, and exact path ownership.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFunnelStatus, SERVE_PATH, SERVE_PORT, serveMapping, tailnetHost } from '../server/tailscale-serve.js';

const host = 'console.tailnet.ts.net';
const state = (mapping = null, https = true) => JSON.stringify({
  TCP: https ? { '443': { HTTPS: true } } : {},
  Web: { [`${host}:443`]: { Handlers: {
    ...(mapping ? { '/': { Proxy: mapping } } : {}),
    '/other': { Proxy: 'http://127.0.0.1:3005' },
  } } },
});

test('only a verified Tailscale DNS name is accepted', () => {
  assert.equal(tailnetHost(JSON.stringify({ Self: { DNSName: 'Console.Tailnet.ts.net.' } })), host);
  for (const DNSName of [undefined, 'console.example.com.', '127.0.0.1', 'bad..ts.net.', '-bad.ts.net.']) {
    assert.equal(tailnetHost(JSON.stringify({ Self: { DNSName } })), null);
  }
});

test('Serve state verifies HTTPS and observes only the Console root path', () => {
  assert.deepEqual(serveMapping(state(), host), { ok: true, handler: null, existed: false, funnelEnabled: false });
  assert.deepEqual(serveMapping(state('http://127.0.0.1:7480'), host), {
    ok: true, handler: { Proxy: 'http://127.0.0.1:7480' }, existed: true, funnelEnabled: false,
  });
  assert.equal(serveMapping(state(null, false), host).ok, false);
  assert.equal(serveMapping(JSON.stringify({ ...JSON.parse(state()), AllowFunnel: { [`${host}:443`]: true } }), host).ok, false);
  assert.equal(SERVE_PATH, '/');
  assert.equal(SERVE_PORT, 443);
  assert.deepEqual(parseFunnelStatus(`https://${host} (Funnel on)\n|-- / proxy http://127.0.0.1:7480`, host), { ok: true, public: true });
  assert.deepEqual(parseFunnelStatus(`https://${host} (tailnet only)\n|-- / proxy http://127.0.0.1:7480`, host), { ok: true, public: false });
  assert.deepEqual(parseFunnelStatus('https://other.tailnet.ts.net (Funnel on)', host), { ok: true, public: false });
  assert.deepEqual(parseFunnelStatus('not a Tailscale status document', host), { ok: false, public: true });
});
