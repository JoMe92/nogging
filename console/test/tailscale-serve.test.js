// Pure Tailscale Serve state decisions: DNS identity, HTTPS availability, and exact path ownership.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFunnelStatus, SERVE_PATH, SERVE_PORT, serveMapping, tailnetHost } from '../server/tailscale-serve.js';

const host = 'console.tailnet.ts.net';
const state = (mapping = null, https = true, port = SERVE_PORT) => JSON.stringify({
  TCP: https ? { [String(port)]: { HTTPS: true } } : {},
  Web: { [`${host}:${port}`]: { Handlers: {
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
  assert.equal(serveMapping(JSON.stringify({ ...JSON.parse(state()), AllowFunnel: { [`${host}:${SERVE_PORT}`]: true } }), host).ok, false);
  assert.equal(SERVE_PATH, '/');
  assert.equal(SERVE_PORT, 8443);
  assert.deepEqual(parseFunnelStatus(`https://${host}:8443 (Funnel on)\n|-- / proxy http://127.0.0.1:7480`, host), { ok: true, public: true });
  assert.deepEqual(parseFunnelStatus(`https://${host}:8443 (tailnet only)\n|-- / proxy http://127.0.0.1:7480`, host), { ok: true, public: false });
  assert.deepEqual(parseFunnelStatus('https://other.tailnet.ts.net (Funnel on)', host), { ok: true, public: false });
  assert.deepEqual(parseFunnelStatus('not a Tailscale status document', host), { ok: false, public: true });
});

test('Serve checks the exact configured port and accepts an empty state before setup', () => {
  assert.deepEqual(serveMapping('{}', host, { requireHttps: false }), {
    ok: true, handler: null, existed: false, funnelEnabled: false,
  });
  assert.equal(serveMapping(state(null, true, 9443), host, { port: 9443 }).ok, true);
  assert.equal(serveMapping(state(null, true, 443), host, { port: 9443 }).ok, false);
  assert.equal(serveMapping(JSON.stringify({ ...JSON.parse(state()), AllowFunnel: { [`${host}:443`]: true } }), host).ok, true);
  assert.equal(serveMapping(JSON.stringify({ ...JSON.parse(state()), AllowFunnel: { [`${host}:${SERVE_PORT}`]: true } }), host).ok, false);
  assert.deepEqual(parseFunnelStatus(`https://${host}:9443 (Funnel on)`, host, 9443), { ok: true, public: true });
  assert.deepEqual(parseFunnelStatus(`https://${host}:443 (Funnel on)`, host, 9443), { ok: true, public: false });
});

test('Funnel parsing defaults to 443 but matches the supplied host and port exactly', () => {
  const cases = [
    [`https://${host}:9443 (Funnel on)`, 9443, true],
    [`https://${host}:443 (Funnel on)`, 9443, false],
    [`https://${host} (Funnel on)`, 9443, false],
    [`https://${host} (Funnel on)`, 443, true],
    [`https://other.tailnet.ts.net:9443 (Funnel on)`, 9443, false],
  ];
  for (const [status, port, expected] of cases) {
    assert.deepEqual(parseFunnelStatus(status, host, port), { ok: true, public: expected });
  }
});
