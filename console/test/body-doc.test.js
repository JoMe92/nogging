// TASK-AKD-001: the JSON body rule of the Console's request parsers (architecture-improvements-49),
// pinned literally before it moves to body-doc.js. Each row is a body and the exact result of
// parseSendBody, parseVoiceBody, parseConsentBody and parseActionBody: the non-object bodies are
// refused with the 400 bad_request refusal and the route's noun, and an object goes on into the
// same later checks, with the same codes, limits and messages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSendBody } from '../server/chat-send.js';
import { parseVoiceBody, parseConsentBody } from '../server/chat-voice.js';
import { parseActionBody } from '../server/action-body.js';
import { readFileSync } from 'node:fs';
import { bad, jsonObject, optionalJsonObject } from '../server/body-doc.js';

const KEY = '0123abcd-0123-4abc-8def-0123456789ab';
const buf = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
const refusal = (message, code = 'bad_request', status = 400) => ({ ok: false, status, code, message });
for (const [label, body, expected] of [
  ['missing', undefined, {}],
  ['absent', null, {}],
  ['empty', buf(''), {}],
  ['empty object', buf('{}'), {}],
  ['nested object', buf(' {"name":"ä","items":[null]} '), { name: 'ä', items: [null] }],
  ['blank', buf('  '), null],
  ['malformed', buf('{'), null],
  ['null', buf('null'), null],
  ['number', buf('1'), null],
  ['boolean', buf('false'), null],
  ['string', buf('"text"'), null],
  ['array', buf('[{}]'), null],
]) {
  test(`optional JSON body: ${label}`, () => {
    assert.deepEqual(optionalJsonObject(body), expected);
  });
}

const parsers = {
  send: [parseSendBody, 'a message'],
  voice: [parseVoiceBody, 'dictation'],
  consent: [parseConsentBody, 'a consent'],
  action: [(body) => parseActionBody(body, 'ticket.plan'), 'an action'],
};

for (const [label, body] of [
  ['absent', null], ['empty', buf('')], ['blank', buf('  ')], ['null', buf('null')], ['zero', buf('0')],
  ['number', buf('3')], ['string', buf('"x"')], ['empty string', buf('""')], ['true', buf('true')],
  ['false', buf('false')], ['array', buf('[{"a":1}]')], ['empty array', buf('[]')],
  ['malformed', buf('{"a":')], ['trailing text', buf('{} x')],
]) {
  for (const [route, [parse, noun]] of Object.entries(parsers)) {
    test(`${route}: a ${label} body is refused`, () => {
      assert.deepEqual(parse(body), refusal(`${noun} takes a JSON object`));
    });
  }
}

test('send: an object goes on into the same checks', () => {
  assert.deepEqual(parseSendBody(buf({})), refusal('confirm this message before it is sent', 'confirmation_required'));
  assert.deepEqual(parseSendBody(buf({ x: 1 })), refusal('a message takes only idempotency_key, text, confirmed, agent, conversation, images'));
  assert.deepEqual(parseSendBody(buf({ confirmed: true })), refusal('idempotency_key must be a lower-case UUID'));
  assert.equal(parseSendBody(buf({ confirmed: true, idempotency_key: KEY, agent: 'nobody' })).code, 'unsupported_agent');
});

test('voice: an object goes on into the same checks', () => {
  assert.deepEqual(parseVoiceBody(buf({})), refusal('via is local or cloud'));
  assert.deepEqual(parseVoiceBody(buf({ x: 1 })), refusal('dictation takes only audio, via, consent'));
  assert.deepEqual(parseVoiceBody(buf({ via: 'local', consent: 'x' })), refusal('local dictation takes no consent'));
  assert.deepEqual(parseVoiceBody(buf({ via: 'local', audio: 'AAA' })), refusal('audio is base64 16 kHz mono 16-bit PCM'));
  assert.deepEqual(parseVoiceBody(buf({ via: 'local', audio: 'AAAA' })), refusal('audio is base64 16 kHz mono 16-bit PCM'));
  assert.deepEqual(parseVoiceBody(buf({ via: 'local', audio: 'AAAAAA==' })), { ok: true, audio: Buffer.from('AAAAAA==', 'base64'), via: 'local', consent: null });
});

test('consent: an object goes on into the same checks', () => {
  assert.deepEqual(parseConsentBody(buf({})), refusal('a consent names the provider'));
  assert.deepEqual(parseConsentBody(buf({ x: 1 })), refusal('a consent takes only provider'));
  assert.deepEqual(parseConsentBody(buf({ provider: 'p' })), { ok: true, provider: 'p' });
});

test('action: the name is checked before the body, then the same checks', () => {
  assert.deepEqual(parseActionBody(null, 'Bad'), refusal('an action needs its name'));
  assert.deepEqual(parseActionBody(null, 'no.such'), refusal('there is no action of that name', 'unknown_action', 404));
  assert.deepEqual(parseActionBody(buf({}), 'ticket.plan'), refusal('idempotency_key must be a lower-case UUID'));
  assert.deepEqual(parseActionBody(buf({ x: 1 }), 'ticket.plan'), refusal('ticket.plan takes only idempotency_key, ticket'));
});

test('bad returns the exact 400 bad_request refusal', () => {
  assert.deepEqual(bad('x'), refusal('x'));
});

test('jsonObject passes an object with its document and refuses the rest with the noun', () => {
  assert.deepEqual(jsonObject(buf('{"a":1,"b":[2]}'), 'a thing'), { ok: true, doc: { a: 1, b: [2] } });
  assert.deepEqual(jsonObject(buf('{}'), 'a thing'), { ok: true, doc: {} });
  for (const body of [null, buf(''), buf('null'), buf('3'), buf('"x"'), buf('[]'), buf('{"a":')]) {
    assert.deepEqual(jsonObject(body, 'a thing'), refusal('a thing takes a JSON object'));
  }
});

test('body-doc.js imports nothing and no parser keeps a local bad', () => {
  const source = readFileSync(new URL('../server/body-doc.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /^\s*import\b|require\(|import\(/m);
  for (const name of ['chat-send.js', 'chat-voice.js', 'action-body.js']) {
    const parser = readFileSync(new URL(`../server/${name}`, import.meta.url), 'utf8');
    assert.doesNotMatch(parser, /^function bad\(/m, name);
  }
});
