// TASK-AKF-001 (small, pure): the shared chat size limit, command prefix and byte count.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHAT_TEXT_MAX_BYTES, COMMAND_PREFIX, textBytes } from '../web/chat-text-rules.js';
import { TEXT_MAX_BYTES as SEND_MAX, COMMAND_PREFIX as SEND_PREFIX } from '../server/chat-send.js';
import { TEXT_MAX_BYTES as VOICE_MAX } from '../server/chat-voice.js';
import { REPO_DIR } from './helpers/root.js';

test('textBytes equals Buffer.byteLength for every kind of text', () => {
  for (const text of ['hello', 'Grüße é', '👍🏽 ok', '\uD800', 'a\uDC00b', '']) {
    assert.equal(textBytes(text), Buffer.byteLength(text, 'utf8'), JSON.stringify(text));
  }
  assert.equal(textBytes(null), 0);
  assert.equal(textBytes(undefined), 0);
});

test('the limit is 4096 bytes and the sender and dictation share it', () => {
  assert.equal(CHAT_TEXT_MAX_BYTES, 4096);
  assert.equal(SEND_MAX, CHAT_TEXT_MAX_BYTES);
  assert.equal(VOICE_MAX, CHAT_TEXT_MAX_BYTES);
  assert.equal(SEND_PREFIX, COMMAND_PREFIX);
});

test('the command prefix matches a leading ! or / after blanks only', () => {
  for (const text of ['!x', '/x', '  /x', '\n!x']) assert.ok(COMMAND_PREFIX.test(text), text);
  for (const text of ['x/', 'a /b', 'see !this']) assert.ok(!COMMAND_PREFIX.test(text), text);
});

test('the module imports nothing', () => {
  const source = readFileSync(join(REPO_DIR, 'console/web/chat-text-rules.js'), 'utf8');
  assert.doesNotMatch(source, /^\s*import\b|\bimport\(|\brequire\(/m);
});

// TASK-AKF-002: the reply dock uses the shared limit, byte count and prefix, and the page loads the module.
test('the reply dock shares the limit, byte count and prefix', async () => {
  const reply = await import('../web/chat-reply.js');
  assert.equal(reply.REPLY_MAX_BYTES, CHAT_TEXT_MAX_BYTES);
  assert.equal(reply.REPLY_COUNTER_FROM, CHAT_TEXT_MAX_BYTES - 512);
  assert.equal(reply.byteLength, textBytes);
  const source = readFileSync(join(REPO_DIR, 'console', 'web', 'chat-reply.js'), 'utf8');
  assert.match(source, /COMMAND_PREFIX\.test\(draft\)/);
  assert.doesNotMatch(source, /\/\^\\s\*\[!\/\]\//);
  const page = readFileSync(join(REPO_DIR, 'console', 'web', 'index.html'), 'utf8');
  assert.ok(page.indexOf('src="/chat-text-rules.js"') !== -1 && page.indexOf('src="/chat-text-rules.js"') < page.indexOf('src="/chat-reply.js"'));
});
