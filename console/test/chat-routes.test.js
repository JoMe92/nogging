// TASK-AKE-001: the chat addresses match the encodeURIComponent form each call site built before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONSOLE_DIR } from './helpers/root.js';
import { chatEventsPath, chatHistoryPath, chatPageHash, chatReadPath, chatSendPath } from '../web/chat-routes.js';

const NAMES = ['sf-lead-a', 'a/b', 'a?b', 'a#b', 'a%b', 'a b', 'Ärger', 'x/?#% ü'];

test('every name encodes byte for byte as before', () => {
  for (const name of NAMES) {
    const e = encodeURIComponent(name);
    assert.equal(chatReadPath(name), '/api/v1/chat/' + e);
    assert.equal(chatSendPath(name), '/api/v1/planner/chat-send/' + e);
    assert.equal(chatPageHash(name), '#/chat/' + e);
  }
  assert.equal(chatReadPath('a/b?c'), '/api/v1/chat/a%2Fb%3Fc');
});

test('cursor and before bounds encode with their exact suffixes', () => {
  for (const name of NAMES) {
    for (const cursor of [0, 42, '7', 'a b/#']) {
      const e = encodeURIComponent(name);
      assert.equal(chatEventsPath(name, cursor), '/api/v1/chat/' + e + '/events?cursor=' + encodeURIComponent(String(cursor)));
      assert.equal(chatHistoryPath(name, cursor), '/api/v1/chat/' + e + '/history?before=' + encodeURIComponent(String(cursor)));
    }
  }
  assert.equal(chatEventsPath('s', 12), '/api/v1/chat/s/events?cursor=12');
  assert.equal(chatHistoryPath('s', 3), '/api/v1/chat/s/history?before=3');
});

test('the module imports nothing', () => {
  const src = readFileSync(join(CONSOLE_DIR, 'web', 'chat-routes.js'), 'utf8');
  assert.doesNotMatch(src, /^\s*import\b/m);
});

test('the view and the landing build no chat read address by hand', () => {
  for (const file of ['web/views/chat.js', 'web/chat-landing.js']) {
    const text = readFileSync(join(CONSOLE_DIR, file), 'utf8');
    assert.match(text, /from '\.\.?\/chat-routes\.js'/);
    assert.doesNotMatch(text, /'\/api\/v1\/chat\/' \+/);
  }
});

test('the page address and the send path are built only through chat-routes', () => {
  for (const file of ['web/chat-choices.js', 'web/chat-landing.js', 'web/chat-reply.js']) {
    const text = readFileSync(join(CONSOLE_DIR, file), 'utf8');
    assert.match(text, /from '\.\/chat-routes\.js'/);
    assert.doesNotMatch(text, /'#\/chat\/' \+|'\/api\/v1\/planner\/chat-send\/' \+/);
  }
});
