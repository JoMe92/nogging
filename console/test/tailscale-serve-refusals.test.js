// Exercise the real service record and Serve gate without contacting the host daemon.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  readRecord, RECORD_SCHEMA, ServiceRefused, unitName, writeRecord,
} from '../server/service.js';
import { serveMapping, tailscaleEnable } from '../server/tailscale-serve.js';

const host = 'console.tailnet.ts.net';
const authority = `${host}:8443`;
const local = { schema: RECORD_SCHEMA, bind: '127.0.0.1', port: 7480, servePort: 8443 };
const target = `http://${local.bind}:${local.port}`;
const TCP = { 8443: { HTTPS: true } };
const Web = { [authority]: { Handlers: { '/': { Proxy: target } } } };

// Keep HTTPS available so an unrelated port failure cannot satisfy a shape check.
for (const [description, document, reason] of [
  [
    'missing Web section',
    { TCP },
    'Tailscale Serve status has an unrecognized format',
  ],
  [
    'string instead of a boolean Funnel flag',
    { TCP, Web, AllowFunnel: { [authority]: 'false' } },
    'Tailscale Serve AllowFunnel status has an unrecognized format',
  ],
  [
    'Web entry without Handlers',
    { TCP, Web: { [authority]: {} } },
    'Tailscale Serve status has an unrecognized handler format',
  ],
  [
    'root handler without a string Proxy',
    { TCP, Web: { [authority]: { Handlers: { '/': { Proxy: 7480 } } } } },
    'Tailscale Serve root mapping has an unrecognized format',
  ],
]) {
  test(`Serve rejects ${description}`, () => {
    assert.deepEqual(serveMapping(JSON.stringify(document), host), { ok: false, reason });
  });
}

function fixture(t, record) {
  const root = mkdtempSync(join(tmpdir(), 'serve-refusal-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const stateDir = join(root, 'state');
  if (record) writeRecord(stateDir, record);
  const calls = [];
  const output = [];
  const ctx = {
    root,
    stateDir,
    gate: async () => ({ ok: true, class: 'operator' }),
    isTTY: true,
    now: () => Date.UTC(2026, 0, 1),
    out: line => output.push(line),
    systemctl: async args => {
      calls.push(['systemctl', ...args]);
      return { status: 0, stdout: 'active\n', stderr: '' };
    },
    tailscale: async args => {
      calls.push(['tailscale', ...args]);
      throw new Error('daemon unreachable');
    },
  };
  return { ctx, calls, output };
}

for (const [description, record, isTTY, message] of [
  ['operator without a terminal', local, false, /standard output is not a terminal/],
  ['missing service record', null, true, /first enable the Console service on 127\.0\.0\.1/],
  ['private LAN listener', { ...local, bind: '192.168.1.10' }, true, /listener stays on loopback/],
]) {
  test(`enable refuses ${description} before invoking either CLI`, async t => {
    const { ctx, calls, output } = fixture(t, record);
    ctx.isTTY = isTTY;
    await assert.rejects(tailscaleEnable({}, ctx), {
      constructor: ServiceRefused,
      message,
    });
    assert.deepEqual(calls, []);
    assert.deepEqual(output, []);
    assert.deepEqual(readRecord(ctx.stateDir), record);
  });
}

test('enable translates a thrown CLI error into an unavailable refusal before setup', async t => {
  const { ctx, calls, output } = fixture(t, local);
  await assert.rejects(tailscaleEnable({}, ctx), {
    constructor: ServiceRefused,
    message: /cannot run tailscale status: the CLI is unavailable/,
  });
  assert.deepEqual(calls, [
    ['systemctl', 'is-active', unitName(ctx.root)],
    ['tailscale', 'status', '--json'],
  ]);
  assert.deepEqual(output, []);
  assert.deepEqual(readRecord(ctx.stateDir), local);
});
