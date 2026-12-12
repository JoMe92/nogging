// Medium tests of the network bind (design Decision 4): the real entry point against a stub
// `scripts/nogg` whose `caller` is scripted. A refused bind asks `nogg api caller` from the
// command's own process and binds nothing; no test opens a non-loopback socket.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from '../bin/nogg-console.js';
import { makeRoot } from './helpers/root.js';

const SUPERVISED = { supervised: true, class: 'session', name: 'sf-lead-spec-x-1', role: 'lead', operator_terminal: { ok: false, reason: 'inside a supervised session' } };
const NOT_A_TERMINAL = { supervised: false, class: 'unknown', operator_terminal: { ok: false, reason: 'not a login terminal' } };

function rootWith(caller) {
  const made = makeRoot({});
  const stateDir = join(made.root, 'state', 'console');
  const envelope = (data) => ({ stdout: JSON.stringify({ api_version: 1, generated_at: '2026-12-10T12:00:00Z', data }) });
  const script = (who) => writeFileSync(join(made.root, 'stub.json'), JSON.stringify({
    version: envelope({ supported: [1], console_state_dir: stateDir }),
    caller: envelope(who),
  }));
  script(caller);
  return { ...made, stateDir, script };
}

function io(root) {
  const out = [];
  const err = [];
  return { root, isTTY: true, signals: new EventEmitter(), out: (l) => out.push(l), err: (l) => err.push(l), lines: { out, err } };
}

test('An agent cannot open the network', async () => {
  const made = rootWith(SUPERVISED);
  try {
    for (const argv of [['--bind', '192.168.1.10'], ['serve', '--bind', '100.64.0.7'], ['--bind', 'fd00::1']]) {
      const run = io(made.root);
      assert.equal(await main([...argv, '--port', '0'], run), 1, argv.join(' '));
      assert.match(run.lines.err.join('\n'), /refusing --bind .*: the caller class is session/);
      assert.deepEqual(run.lines.out, [], 'nothing listens');
    }
    assert.equal(existsSync(made.stateDir), false, 'no secret is created');
    assert.equal(made.calls().filter((call) => call === 'api caller').length, 3, 'each refusal asked nogg api caller');
  } finally {
    made.remove();
  }
});

test('a non-loopback bind outside an operator terminal is refused', async () => {
  const made = rootWith(NOT_A_TERMINAL);
  try {
    const run = io(made.root);
    assert.equal(await main(['--bind', '192.168.1.10', '--port', '0'], run), 1);
    assert.match(run.lines.err.join('\n'), /refusing --bind 192\.168\.1\.10: the caller class is unknown \(not a login terminal\)/);
    assert.deepEqual(run.lines.out, []);
    assert.equal(existsSync(made.stateDir), false);
  } finally {
    made.remove();
  }
});

test('a loopback bind never asks nogg api caller for the gate', async () => {
  const made = rootWith(SUPERVISED);
  try {
    const run = { ...io(made.root), isTTY: false };
    let listening;
    const first = new Promise((resolve) => { listening = resolve; });
    run.out = (line) => { run.lines.out.push(line); listening(line); };
    const serving = main(['--bind', '127.0.0.2', '--port', '0'], run);
    assert.match(await first, /^Nogging Console listening on http:\/\/127\.0\.0\.2:\d+\/$/);
    run.signals.emit('SIGTERM');
    assert.equal(await serving, 0);
    assert.doesNotMatch(run.lines.out.join('\n'), /WARNING: this is plain HTTP/);
    assert.deepEqual(made.calls(), ['api version']);
  } finally {
    made.remove();
  }
});
