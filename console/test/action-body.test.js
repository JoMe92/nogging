// TASK-AJS-001: the action body rules and their parser live in console/server/action-body.js;
// actions.js re-exports them unchanged. Small (pure): the same table and parser through both
// paths, each action's refusal of an unknown key, a missing required key and a field over its
// limit, the unknown action, the session.intervene steer/stop cross-check, and the module's
// imports (no actions.js, no file system, crypto or process).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as body from '../server/action-body.js';
import * as actions from '../server/actions.js';

const KEY = '0123abcd-0123-4abc-8def-0123456789ab';
const send = (name, doc) => body.parseActionBody(Buffer.from(JSON.stringify({ idempotency_key: KEY, ...doc })), name);
const base = (rule) => (rule.ticket ? { ticket: 'SPEC-abc' } : {});
const isBad = (result, pattern) => {
  assert.equal(result.ok, false);
  assert.equal(result.status, 400);
  assert.equal(result.code, 'bad_request');
  assert.match(result.message, pattern);
};

test('actions.js re-exports the identical rules, parser and constants', () => {
  for (const [name, value] of Object.entries(body)) assert.equal(actions[name], value, name);
  assert.equal(actions.BODY_RULES, body.BODY_RULES);
  assert.equal(actions.parseActionBody, body.parseActionBody);
  assert.equal(Object.keys(body.BODY_RULES).length, 14);
});

test('every action refuses an unknown key, a missing required key and a field over its limit', () => {
  const long = 'x'.repeat(20_000);
  for (const [name, rule] of Object.entries(body.BODY_RULES)) {
    isBad(send(name, { ...base(rule), bogus: 1 }), new RegExp(`^${name.replace('.', '\\.')} takes only`));
    if (rule.required?.length) isBad(send(name, base(rule)), /needs /);
    for (const field of Object.keys(rule.fields)) {
      const doc = { ...base(rule) };
      for (const key of [...(rule.required ?? []), ...(rule.anyOf ?? []), field]) doc[key] = long;
      isBad(send(name, doc), /breaks the limit of/);
    }
  }
});

test('an unknown action is a 404 and a bad name or body a 400', () => {
  assert.deepEqual(send('ticket.nothing', {}), { ok: false, status: 404, code: 'unknown_action', message: 'there is no action of that name' });
  isBad(body.parseActionBody(Buffer.from('{}'), 'Bad Name'), /needs its name/);
  isBad(body.parseActionBody(Buffer.from('[1]'), 'ticket.plan'), /JSON object/);
  isBad(body.parseActionBody(Buffer.from('{"idempotency_key":"x","ticket":"A"}'), 'ticket.plan'), /idempotency_key/);
});

test('session.intervene takes only the fields of its confirmed action', () => {
  const target = { session: 'sf-lead-x', instance: '0123456789abcdef', bead: 'SPEC-abc', task: 'TASK-AJS-001', confirmed: true };
  const worktree = 'a'.repeat(64);
  const steer = send('session.intervene', { ...target, action: 'steer', text: 'go on' });
  assert.equal(steer.ok, true);
  assert.equal(steer.ticket, 'SPEC-abc');
  assert.equal(steer.params.text, 'go on');
  const stop = send('session.intervene', { ...target, action: 'stop', worktree });
  assert.equal(stop.ok, true);
  assert.equal(stop.params.worktree, worktree);
  for (const doc of [{ action: 'steer' }, { action: 'steer', text: 'a', worktree }, { action: 'stop' }, { action: 'stop', worktree, text: 'a' }]) {
    isBad(send('session.intervene', { ...target, ...doc }), /only the fields for its confirmed action/);
  }
  isBad(send('session.intervene', { ...target, action: 'steer', text: 'a', confirmed: false }), /confirmed breaks the limit/);
});

test('action-body.js imports only the automation table and the hidden-character check', () => {
  const source = readFileSync(new URL('../server/action-body.js', import.meta.url), 'utf8');
  const imports = [...source.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]).sort();
  assert.deepEqual(imports, ['../web/hidden-chars.js', './automation-rules.js']);
  assert.doesNotMatch(source, /actions\.js'|node:|process\./);
});
