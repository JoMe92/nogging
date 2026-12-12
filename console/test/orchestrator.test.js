// Tests of the caller gate and the Orchestration Agent's Console acts (design Decision 12,
// TASK-CON-011). Small: the gate's reading of `nogg api caller`. Medium: the real entry point against a stub `scripts/nogg` (scripted
// `caller`) and a stub `systemctl` first on PATH. Nothing talks to systemd, no test binds
// beyond loopback, the clock is injected and nothing sleeps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { callerGate, main } from '../bin/nogg-console.js';
import { AUDIT_FILE } from '../server/audit.js';
import { redeemLoginCode } from '../server/login-codes.js';
import { readRecord, unitName } from '../server/service.js';
import { makeRoot } from './helpers/root.js';

const T0 = Date.UTC(2026, 11, 10, 12, 0, 0);
const MINUTE = 60 * 1000;
const ORCH_NAME = 'nogg-orchestrator-repo';
const OPERATOR = { supervised: false, class: 'operator', operator_terminal: { ok: true, reason: 'login terminal' } };
const ORCHESTRATOR = { supervised: true, class: 'orchestrator', name: ORCH_NAME, role: 'orchestrator', operator_terminal: { ok: false, reason: 'inside a supervised session' } };
const LEAD = { supervised: true, class: 'session', name: 'sf-lead-spec-x-1', role: 'lead', operator_terminal: { ok: false, reason: 'inside a supervised session' } };
const CLAIMED = { supervised: false, class: 'unknown', operator_terminal: { ok: false, reason: 'not a login terminal' } };
const LINK = /^Log in once, within (\d+) minutes: http:\/\/([^/]+)\/#login=([A-Za-z0-9_-]{43})$/;

const auditLines = (stateDir) => (existsSync(join(stateDir, AUDIT_FILE))
  ? readFileSync(join(stateDir, AUDIT_FILE), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);

// --- small: the caller gate -----------------------------------------------------------------

const gateFor = (caller) => callerGate({ call: async () => caller });

test('the caller gate admits operator and orchestrator, and refuses everything else by class', async () => {
  assert.deepEqual(await gateFor(OPERATOR), { ok: true, class: 'operator', name: null, reason: 'operator terminal' });
  assert.deepEqual(await gateFor(ORCHESTRATOR), { ok: true, class: 'orchestrator', name: ORCH_NAME, reason: 'the Orchestration Agent' });
  const lead = await gateFor(LEAD);
  assert.equal(lead.ok, false);
  assert.match(lead.reason, /caller class is session \(sf-lead-spec-x-1\)/);
  assert.match((await gateFor(CLAIMED)).reason, /caller class is unknown \(not a login terminal\)/);
});

test('a missing, unrecognised or inconsistent class fails closed', async () => {
  const older = { supervised: false, operator_terminal: { ok: true } }; // an older nogg: no class
  for (const caller of [older, { ...OPERATOR, class: 'admin' }, null, 'operator']) {
    const gate = await gateFor(caller);
    assert.equal(gate.ok, false, JSON.stringify(caller));
    assert.equal(gate.class, 'unknown');
  }
  assert.match((await gateFor(older)).reason, /no recognised caller class/);
  for (const caller of [{ ...ORCHESTRATOR, supervised: false }, { ...ORCHESTRATOR, name: undefined },
    { ...OPERATOR, supervised: true }, { ...OPERATOR, operator_terminal: { ok: false } }]) {
    const gate = await gateFor(caller);
    assert.equal(gate.ok, false, JSON.stringify(caller));
    assert.match(gate.reason, /inconsistently/);
  }
});

// --- medium ---------------------------------------------------------------------------------

const STUB_SYSTEMCTL = `#!/bin/sh
dir="$STUB_SYSTEMCTL_DIR"
printf '%s\\n' "$*" >> "$dir/calls.log"
shift
case "$1" in
  is-enabled) if [ -e "$dir/enabled" ]; then echo enabled; else echo disabled; exit 1; fi ;;
  is-active) if [ -e "$dir/active" ]; then echo active; else echo inactive; exit 3; fi ;;
  enable) touch "$dir/enabled" "$dir/active" ;;
  disable) rm -f "$dir/enabled" "$dir/active" ;;
esac
exit 0
`;

function host(caller) {
  const made = makeRoot({}, { nested: true });
  const stateDir = join(made.root, 'state', 'console');
  const bin = join(made.root, 'bin');
  const systemd = join(made.root, 'systemd-stub');
  mkdirSync(bin);
  mkdirSync(systemd);
  writeFileSync(join(bin, 'systemctl'), STUB_SYSTEMCTL, { mode: 0o755 });
  const envelope = (data) => ({ stdout: JSON.stringify({ api_version: 1, generated_at: '2026-12-10T12:00:00Z', data }) });
  const script = (who) => writeFileSync(join(made.root, 'stub.json'), JSON.stringify({
    version: envelope({ supported: [1], console_state_dir: stateDir }),
    caller: envelope(who),
  }));
  script(caller);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, STUB_SYSTEMCTL_DIR: systemd, XDG_CONFIG_HOME: join(made.base, 'config') };
  const unit = unitName(made.root);
  const systemctlCalls = () => (existsSync(join(systemd, 'calls.log'))
    ? readFileSync(join(systemd, 'calls.log'), 'utf8').split('\n').filter(Boolean) : []);
  const codes = () => (existsSync(join(stateDir, 'login-codes')) ? readdirSync(join(stateDir, 'login-codes')) : []);
  return { ...made, stateDir, env, unit, unitPath: join(made.base, 'config', 'systemd', 'user', unit), script, systemctlCalls, codes };
}

function io(h, { isTTY = false, now = () => T0 } = {}) {
  const out = [];
  const err = [];
  return {
    root: h.root, env: h.env, isTTY, now, signals: new EventEmitter(),
    out: (line) => out.push(line), err: (line) => err.push(line), lines: { out, err },
  };
}

async function run(h, argv, options) {
  const ran = io(h, options);
  const status = await main(argv, ran);
  return { status, ...ran.lines, link: ran.lines.out.map((line) => LINK.exec(line)).find(Boolean) ?? null };
}

test('The Orchestration Agent gets one link, without a terminal, refused 6 minutes later', async () => {
  const h = host(ORCHESTRATOR);
  try {
    const got = await run(h, ['login', '--bind', '100.101.102.103', '--port', '7480']);
    assert.equal(got.status, 0, got.err.join('\n'));
    assert.equal(got.out.filter((line) => line.includes('#login=')).length, 1, 'one link');
    assert.equal(got.link[1], '5');
    assert.equal(got.link[2], '100.101.102.103:7480');
    assert.equal(redeemLoginCode(h.stateDir, got.link[3], { now: () => T0 + 6 * MINUTE }), false);
  } finally {
    h.remove();
  }
});

test('A second orchestrator link kills the first', async () => {
  const h = host(ORCHESTRATOR);
  try {
    const first = await run(h, ['login']);
    const second = await run(h, ['login'], { now: () => T0 + MINUTE });
    assert.equal(h.codes().length, 1);
    assert.equal(redeemLoginCode(h.stateDir, first.link[3], { now: () => T0 + MINUTE }), false);
    assert.equal(redeemLoginCode(h.stateDir, second.link[3], { now: () => T0 + MINUTE }), true);
  } finally {
    h.remove();
  }
});

test('A claimed orchestrator name, and every other session, gets no link and rotates nothing', async () => {
  const h = host(CLAIMED);
  try {
    for (const caller of [CLAIMED, LEAD]) {
      h.script(caller);
      for (const argv of [['login'], ['login', '--rotate']]) {
        const got = await run(h, argv, { isTTY: true });
        assert.equal(got.status, 1);
        assert.equal(got.link, null);
        assert.match(got.err.join('\n'), /refusing .*caller class is (unknown|session)/);
      }
    }
    assert.deepEqual(h.codes(), []);
    assert.equal(existsSync(join(h.stateDir, 'secret')), false);
    assert.deepEqual(auditLines(h.stateDir), []);
  } finally {
    h.remove();
  }
});

test('The Orchestration Agent enables the service without a terminal, and its acts are visible', async () => {
  const h = host(ORCHESTRATOR);
  try {
    const enabled = await run(h, ['service', 'enable', '--bind', '100.101.102.103']);
    assert.equal(enabled.status, 0, enabled.err.join('\n'));
    assert.equal(readRecord(h.stateDir).bind, '100.101.102.103');
    assert.ok(h.systemctlCalls().includes(`--user enable --now ${h.unit}`));
    const login = await run(h, ['login', '--bind', '100.101.102.103']);
    assert.equal(login.status, 0, login.err.join('\n'));
    const rotated = await run(h, ['login', '--rotate', '--bind', '100.101.102.103']);
    assert.equal(rotated.status, 0, rotated.err.join('\n'));

    h.script(LEAD); // status is open to every caller
    const status = await run(h, ['service', 'status']);
    assert.equal(status.status, 0);
    const text = status.out.join('\n');
    assert.match(text, /Last gated Console acts/);
    for (const act of ['service-enable', 'login-code', 'rotate']) {
      assert.match(text, new RegExp(`${act} class orchestrator session ${ORCH_NAME} address 100\\.101\\.102\\.103 port 7480`), act);
    }
    for (const code of [login.link[3], rotated.link[3]]) {
      assert.ok(!text.includes(code), 'status never shows a code');
      assert.ok(!readFileSync(join(h.stateDir, AUDIT_FILE), 'utf8').includes(code), 'the audit file never holds a code');
    }

    h.script(ORCHESTRATOR);
    const disabled = await run(h, ['service', 'disable']);
    assert.equal(disabled.status, 0, disabled.err.join('\n'));
    assert.deepEqual(auditLines(h.stateDir).map((line) => line.act), ['service-enable', 'login-code', 'rotate', 'login-code', 'service-disable']);
    assert.equal(auditLines(h.stateDir).at(-1).address, '100.101.102.103');
  } finally {
    h.remove();
  }
});

test('The Orchestration Agent cannot bind a wildcard or public address', async () => {
  const h = host(ORCHESTRATOR);
  try {
    for (const argv of [['service', 'enable', '--bind', '0.0.0.0'], ['service', 'enable', '--bind', '8.8.8.8'], ['--bind', '0.0.0.0'], ['login', '--bind', '::']]) {
      const got = await run(h, argv);
      assert.equal(got.status, 1, argv.join(' '));
      assert.match(got.err.join('\n'), /refusing/);
    }
    assert.equal(existsSync(h.unitPath), false);
    assert.deepEqual(h.systemctlCalls(), []);
    assert.deepEqual(h.codes(), []);
    assert.deepEqual(auditLines(h.stateDir), []);
  } finally {
    h.remove();
  }
});

test('the gate admits an orchestrator network bind; a bind that never opens is not recorded', async () => {
  const h = host(ORCHESTRATOR);
  try {
    // A unique-local address this host does not hold: the gate admits it, the socket fails.
    const got = await run(h, ['--bind', 'fd4e:6f67:6769:6e67::7', '--port', '0']);
    assert.equal(got.status, 1);
    assert.match(got.err.join('\n'), /cannot listen on fd4e:6f67:6769:6e67::7/);
    assert.doesNotMatch(got.err.join('\n'), /refusing/);
    assert.match(got.out.join('\n'), /WARNING: this is plain HTTP/);
    assert.deepEqual(auditLines(h.stateDir), []);
  } finally {
    h.remove();
  }
});

test('an orchestrator start on loopback prints no first link, even on a terminal', async () => {
  const h = host(ORCHESTRATOR);
  const ran = io(h, { isTTY: true });
  const listening = new Promise((resolve) => {
    const out = ran.out;
    ran.out = (line) => { out(line); if (/^No login link here|^Log in/.test(line)) resolve(line); };
  });
  const finished = main(['--port', '0'], ran);
  try {
    assert.match(await listening, /^No login link here \(only the operator at a terminal gets a first link\)/);
    assert.deepEqual(h.codes(), []);
  } finally {
    ran.signals.emit('SIGTERM');
    assert.equal(await finished, 0);
    h.remove();
  }
});

test('the operator keeps the terminal rule for a link and for enable', async () => {
  const h = host(OPERATOR);
  try {
    assert.match((await run(h, ['login'])).err.join('\n'), /only to a terminal/);
    assert.match((await run(h, ['service', 'enable', '--bind', '100.64.0.7'])).err.join('\n'), /standard output is not a terminal/);
    assert.deepEqual(h.codes(), []);
    assert.deepEqual(auditLines(h.stateDir), []);
    const got = await run(h, ['login'], { isTTY: true });
    assert.equal(got.link[1], '10');
    assert.deepEqual(auditLines(h.stateDir).map((line) => [line.act, line.class, line.session]), [['login-code', 'operator', null]]);
  } finally {
    h.remove();
  }
});

/** An audit file Nogging refuses to append to: readable by others. */
function breakAudit(h) {
  mkdirSync(h.stateDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(h.stateDir, AUDIT_FILE), '', { mode: 0o644 });
  chmodSync(join(h.stateDir, AUDIT_FILE), 0o644);
}

test('an act that opens access and cannot be recorded does not happen', async () => {
  const h = host(ORCHESTRATOR);
  try {
    breakAudit(h);
    const enabled = await run(h, ['service', 'enable', '--bind', '100.101.102.103']);
    assert.equal(enabled.status, 1);
    assert.match(enabled.err.join('\n'), /readable or writable by others/);
    assert.equal(existsSync(h.unitPath), false, 'no unit is rendered');
    assert.equal(existsSync(join(h.stateDir, 'service.json')), false, 'no address is recorded');
    assert.deepEqual(h.systemctlCalls().filter((call) => !/is-(enabled|active)/.test(call)), [], 'nothing is enabled');
    const login = await run(h, ['login']);
    assert.equal(login.status, 1);
    assert.equal(login.link, null);
    assert.deepEqual(h.codes(), [], 'no code is created');
  } finally {
    h.remove();
  }
});

test('disable and rotate close access even when the audit file is broken, and still fail', async () => {
  const h = host(ORCHESTRATOR);
  try {
    assert.equal((await run(h, ['service', 'enable', '--bind', '100.101.102.103'])).status, 0);
    assert.equal((await run(h, ['login', '--rotate'])).status, 0); // creates the secret
    const before = readFileSync(join(h.stateDir, 'secret'), 'hex');
    chmodSync(join(h.stateDir, AUDIT_FILE), 0o644);

    const disabled = await run(h, ['service', 'disable']);
    assert.equal(disabled.status, 1);
    assert.match(disabled.err.join('\n'), /the service is disabled, but the act cannot be recorded/);
    assert.equal(existsSync(h.unitPath), false, 'the unit is gone');
    assert.equal(existsSync(join(h.stateDir, 'service.json')), false, 'the record is gone');
    assert.ok(h.systemctlCalls().includes(`--user disable --now ${h.unit}`));

    const codesBefore = h.codes();
    const rotated = await run(h, ['login', '--rotate']);
    assert.equal(rotated.status, 1);
    assert.match(rotated.err.join('\n'), /the secret is rotated, but the act cannot be recorded/);
    assert.notEqual(readFileSync(join(h.stateDir, 'secret'), 'hex'), before, 'the secret is rotated');
    assert.equal(rotated.link, null, 'no new link');
    assert.deepEqual(h.codes(), codesBefore, 'no new code');
  } finally {
    h.remove();
  }
});
