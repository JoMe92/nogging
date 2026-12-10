// Tests of the always-on service (TASK-CON-008). Small: the unit rendering and the record.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  readRecord, renderUnit, ServiceRefused, slugify, UNIT_TEMPLATE, unitDir, unitName, writeRecord,
} from '../server/service.js';
import { makeRoot, REPO_DIR } from './helpers/root.js';

test('the unit restarts the Console whenever it ends, from the canonical checkout', () => {
  const text = renderUnit({ name: 'nogging', workdir: '/home/op/src/nogging' });
  assert.match(text, /^Restart=always$/m);
  assert.match(text, /^RestartPreventExitStatus=78$/m);
  assert.match(text, /^WorkingDirectory=\/home\/op\/src\/nogging$/m);
  assert.match(text, /^ExecStart="\/home\/op\/src\/nogging\/scripts\/nogg" console service run$/m);
  assert.match(text, /^\[Install\]\nWantedBy=default\.target$/m);
  assert.match(text, /^Description=Nogging Console \(nogging\)$/m);
  assert.doesNotMatch(text, /\{\{/);
});

test('the unit escapes % and refuses what a unit file cannot carry', () => {
  assert.match(renderUnit({ name: 'a%b', workdir: '/srv/a%b' }), /^WorkingDirectory=\/srv\/a%%b$/m);
  for (const workdir of ['relative/path', '/srv/a"b', '/srv/a\\b', '/srv/$HOME', '/srv/a\nb', '/srv/a ']) {
    assert.throws(() => renderUnit({ name: 'x', workdir }), ServiceRefused, JSON.stringify(workdir));
  }
});

test('the template file is the unit the Console renders', () => {
  assert.equal(readFileSync(join(REPO_DIR, 'templates', 'systemd', 'nogg-console.service.tmpl'), 'utf8'), UNIT_TEMPLATE);
});

test('unit name and directory', () => {
  assert.equal(slugify('My Repo_2'), 'my-repo-2');
  assert.equal(slugify('---'), 'repo');
  assert.equal(unitName('/home/op/src/Nogging'), 'nogg-console-nogging.service');
  assert.equal(unitDir({ XDG_CONFIG_HOME: '/cfg', HOME: '/home/op' }), '/cfg/systemd/user');
  assert.equal(unitDir({ XDG_CONFIG_HOME: 'relative', HOME: '/home/op' }), '/home/op/.config/systemd/user');
  assert.throws(() => unitDir({}), ServiceRefused);
});

test('a record is read back only as a private 0600 file holding a private address', () => {
  const made = makeRoot();
  try {
    const stateDir = join(made.root, 'state');
    assert.equal(readRecord(stateDir), null);
    const record = { schema: 1, bind: '100.64.0.7', port: 7480, unit: 'nogg-console-x.service', at: '2026-12-10T12:00:00.000Z' };
    writeRecord(stateDir, record);
    assert.equal(statSync(join(stateDir, 'service.json')).mode & 0o777, 0o600);
    assert.equal(statSync(stateDir).mode & 0o777, 0o700);
    assert.deepEqual(readRecord(stateDir), record);
    chmodSync(join(stateDir, 'service.json'), 0o644);
    assert.throws(() => readRecord(stateDir), /readable or writable by others/);
    for (const bad of [{ ...record, bind: '8.8.8.8' }, { ...record, bind: '0.0.0.0' }, { ...record, port: 0 }, { ...record, schema: 2 }]) {
      writeRecord(stateDir, bad);
      assert.throws(() => readRecord(stateDir), /does not hold a private address/);
    }
  } finally {
    made.remove();
  }
});
