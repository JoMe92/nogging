// TASK-AKD-001: the shared JSON body rule of the Console's request parsers
// (architecture-improvements-49). Small (pure): an object passes with its document; an empty,
// absent, null, scalar, array or malformed body is refused with the 400 bad_request refusal
// naming the route's noun; the module imports nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bad, jsonObject } from '../server/body-doc.js';
import { parseSendBody } from '../server/chat-send.js';
import { parseVoiceBody, parseConsentBody } from '../server/chat-voice.js';
import { parseActionBody } from '../server/action-body.js';

const refusal = (noun) => ({ ok: false, status: 400, code: 'bad_request', message: `${noun} takes a JSON object` });

test('bad returns the exact 400 bad_request refusal', () => {
  assert.deepEqual(bad('x'), { ok: false, status: 400, code: 'bad_request', message: 'x' });
});

test('an object passes with its document', () => {
  assert.deepEqual(jsonObject(Buffer.from('{"a":1,"b":[2]}'), 'a thing'), { ok: true, doc: { a: 1, b: [2] } });
  assert.deepEqual(jsonObject(Buffer.from('{}'), 'a thing'), { ok: true, doc: {} });
});

for (const [label, body] of [
  ['absent', null], ['empty', Buffer.from('')], ['null', Buffer.from('null')],
  ['number', Buffer.from('3')], ['string', Buffer.from('"x"')], ['true', Buffer.from('true')],
  ['false', Buffer.from('false')], ['array', Buffer.from('[{"a":1}]')], ['malformed', Buffer.from('{"a":')],
]) {
  test(`a ${label} body is refused with the noun`, () => {
    assert.deepEqual(jsonObject(body, 'a thing'), refusal('a thing'));
  });
  test(`the four parsers refuse a ${label} body as before`, () => {
    assert.deepEqual(parseSendBody(body), refusal('a message'));
    assert.deepEqual(parseVoiceBody(body), refusal('dictation'));
    assert.deepEqual(parseConsentBody(body), refusal('a consent'));
    assert.deepEqual(parseActionBody(body, 'ticket.plan'), refusal('an action'));
  });
}

test('body-doc.js imports nothing', () => {
  const source = readFileSync(new URL('../server/body-doc.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /^\s*import\b|require\(|import\(/m);
});

test('no parser module keeps a local bad', () => {
  for (const name of ['chat-send.js', 'chat-voice.js', 'action-body.js']) {
    const source = readFileSync(new URL(`../server/${name}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /^function bad\(/m, name);
  }
});
