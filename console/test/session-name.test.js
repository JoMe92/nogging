// The shared session name rule (TASK-AKG-001): the accepted and refused names,
// the route patterns built from its source text, and that it imports nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SESSION_NAME, SESSION_NAME_SOURCE } from '../web/session-name.js';
import { SESSION_NAME as BODY_NAME } from '../server/action-body.js';

const MAX = 'a'.repeat(128);

test('accepts plain, mixed and 128-character names', () => {
  for (const name of ['a', 'A1._-x', MAX]) assert.ok(SESSION_NAME.test(name), name);
});

test('refuses empty, too long, option-like and foreign names', () => {
  for (const name of ['', 'a'.repeat(129), '-x', '.x', 'a b', 'a/b', 'a:b', 'a\n', 'ä', 'aé']) {
    assert.equal(SESSION_NAME.test(name), false, JSON.stringify(name));
  }
});

test('the source text and regex stay byte for byte, without flags', () => {
  assert.equal(SESSION_NAME_SOURCE, '[A-Za-z0-9][A-Za-z0-9._-]{0,127}');
  assert.equal(SESSION_NAME.flags, '');
  assert.equal(BODY_NAME, SESSION_NAME);
});

test('route patterns built from the source match as the old literals did', () => {
  const pairs = [
    [/^\/api\/v1\/chat\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})(\/events|\/history)?$/,
      new RegExp('^/api/v1/chat/(' + SESSION_NAME_SOURCE + ')(/events|/history)?$'), '/api/v1/chat/', ['', '/events', '/history', '/output']],
    [/^\/api\/v1\/planner\/chat-send\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})$/,
      new RegExp('^/api/v1/planner/chat-send/(' + SESSION_NAME_SOURCE + ')$'), '/api/v1/planner/chat-send/', ['', '/x']],
    [/^\/api\/v1\/sessions\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})(\/output|\/question|\/intervention)?$/,
      new RegExp('^/api/v1/sessions/(' + SESSION_NAME_SOURCE + ')(/output|/question|/intervention)?$'), '/api/v1/sessions/', ['', '/output', '/question', '/intervention', '/events']],
  ];
  for (const [old, now, prefix, suffixes] of pairs) {
    for (const name of ['lead-1', 'a.b_c-d', MAX, 'a'.repeat(129), '-x', 'a:b', '']) {
      for (const suffix of suffixes) {
        const path = prefix + name + suffix;
        assert.deepEqual(now.exec(path)?.slice(), old.exec(path)?.slice(), path);
      }
    }
  }
});

test('the module imports nothing', () => {
  const text = readFileSync(new URL('../web/session-name.js', import.meta.url), 'utf8');
  assert.doesNotMatch(text, /\bimport\b|require\(/);
});

test('the page router and question card use the shared rule, no copy', () => {
  for (const file of ['router.js', 'question-card.js']) {
    const text = readFileSync(new URL(`../web/${file}`, import.meta.url), 'utf8');
    assert.match(text, /import \{ SESSION_NAME \} from '\.\/session-name\.js';/, file);
    assert.doesNotMatch(text, /const SESSION_NAME\b/, file);
  }
});
