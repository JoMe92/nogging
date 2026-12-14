// TASK-CVS-003: German dictation into the protected Reply composer.
// Small: the capture states, cancellation, an unchanged draft after any failure, the cloud consent
// gate, the gate for a local recognizer, and the cleanup of the temporary audio. Medium: the real
// composer against a real server on 127.0.0.1 port 0 with a stub local recognizer and a temporary
// model fixture: success edits a draft, failures keep it, no request reaches a cloud provider by
// default, and the confirmed send uses the same protected flow. Nothing sleeps.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MAX_AUDIO_BYTES, VOICE_FILE, checkCloud, checkLocal, draftText, gatePassed, parseVoiceBody, readVoiceConfig, recognizeLocally, voiceStatus,
} from '../server/chat-voice.js';
import { createStepUps } from '../server/chat-send.js';

const NOW = Date.parse('2026-12-14T12:00:00Z');
const SPOKEN = 'Bitte prüfe den Build';
const GATE = { wer: 0.08, rtf: 0.4, phrases: 40, report: 'docs/console.md#dictation' };
const cleanups = [];
after(async () => { for (const fn of cleanups.splice(0).reverse()) await fn(); });

function scratch() {
  const dir = mkdtempSync(join(tmpdir(), 'nogg-chat-voice-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A stub recognizer: it notes the audio path it was given, checks it is a WAV, prints German text. */
function fixture({ say = SPOKEN, exit = 0 } = {}) {
  const dir = scratch();
  const model = join(dir, 'model.onnx');
  writeFileSync(model, 'not a real model');
  const seen = join(dir, 'seen');
  const command = join(dir, 'recognize');
  writeFileSync(command, `#!/bin/sh\nprintf '%s' "$2" > '${seen}'\nhead -c 4 "$2" | grep -q RIFF || exit 3\nprintf '%s\\n' '${say}'\nexit ${exit}\n`);
  chmodSync(command, 0o700);
  return { dir, model, seen, local: { name: 'Moonshine de (stub)', command, args: ['{model}', '{audio}'], model, language: 'de', gate: GATE } };
}

// --- small -------------------------------------------------------------------------------------

test('a local recognizer is offered only in German, with an existing model and a passed gate', () => {
  const { local } = fixture();
  assert.equal(checkLocal(local).ok, true);
  assert.equal(checkLocal({ ...local, language: 'en' }).reason, 'not_german');
  assert.equal(checkLocal({ ...local, model: join(tmpdir(), 'nogg-no-such-model') }).reason, 'model_missing', 'no download on use');
  assert.equal(checkLocal({ ...local, command: 'recognize' }).reason, 'bad_config', 'an absolute command only');
  // The Pi 5 benchmark's Whisper small int8: too slow for live dictation, and no accuracy score.
  assert.equal(checkLocal({ ...local, name: 'Whisper small int8', gate: { ...GATE, rtf: 1.273 } }).reason, 'gate_not_passed');
  for (const gate of [undefined, { ...GATE, wer: 0.3 }, { ...GATE, phrases: 5 }, { ...GATE, report: '' }, { rtf: 0.2 }]) {
    assert.equal(gatePassed(gate), false, JSON.stringify(gate));
  }
  assert.equal(gatePassed(GATE), true);
});

test('cloud recognition exists only with the Product Owner enablement, a named provider and HTTPS', () => {
  const on = { enabled_by_product_owner: true, provider: 'Example STT', endpoint: 'https://stt.example/v1' };
  assert.deepEqual(checkCloud(on), { provider: 'Example STT', endpoint: 'https://stt.example/v1' });
  assert.equal(checkCloud({ ...on, enabled_by_product_owner: 'yes' }), null);
  assert.equal(checkCloud({ ...on, endpoint: 'http://stt.example/v1' }), null);
  assert.equal(checkCloud({ ...on, endpoint: 'https://u:p@stt.example/' }), null);
  assert.equal(checkCloud(undefined), null);
  const dir = scratch();
  assert.deepEqual(voiceStatus(readVoiceConfig(dir)), { local: { available: false, reason: 'not_configured' }, cloud: { available: false } });
  writeFileSync(join(dir, VOICE_FILE), '{');
  assert.equal(readVoiceConfig(dir).localReason, 'bad_config');
  const { local } = fixture();
  writeFileSync(join(dir, VOICE_FILE), JSON.stringify({ local }));
  const status = voiceStatus(readVoiceConfig(dir));
  assert.deepEqual(status, { local: { available: true, name: 'Moonshine de (stub)' }, cloud: { available: false } });
  assert.ok(!JSON.stringify(status).includes(local.command), 'the browser never learns the command or the model path');
});

test('a dictation body is bounded PCM and a local request carries no consent', () => {
  const body = (over) => Buffer.from(JSON.stringify({ step_up: 's', audio: Buffer.alloc(8).toString('base64'), via: 'local', ...over }));
  assert.equal(parseVoiceBody(body({})).ok, true);
  assert.equal(parseVoiceBody(body({ via: 'elsewhere' })).code, 'bad_request');
  assert.equal(parseVoiceBody(body({ consent: 'x' })).code, 'bad_request');
  assert.equal(parseVoiceBody(body({ audio: Buffer.alloc(3).toString('base64') })).code, 'bad_request');
  assert.equal(parseVoiceBody(body({ audio: Buffer.alloc(MAX_AUDIO_BYTES + 2).toString('base64') })).code, 'too_long');
  assert.equal(parseVoiceBody(body({ text: 'x' })).code, 'bad_request');
  assert.equal(parseVoiceBody(body({ via: 'cloud', consent: 'P' })).consent, 'P');
  assert.equal(draftText('Hallo\u202e Welt\u0000!'), 'Hallo Welt !');
});

test('the temporary audio is gone after recognition, after a failure and after a timeout', async () => {
  const ok = fixture();
  const done = await recognizeLocally(checkLocal(ok.local).recognizer, Buffer.alloc(3200));
  assert.deepEqual(done, { ok: true, text: SPOKEN });
  const path = readFileSync(ok.seen, 'utf8');
  assert.match(path, /utterance\.wav$/);
  assert.equal(existsSync(path), false, 'the utterance file is removed');
  const failing = fixture({ exit: 2 });
  assert.deepEqual(await recognizeLocally(checkLocal(failing.local).recognizer, Buffer.alloc(32)), { ok: false, code: 'recognition_failed' });
  assert.equal(existsSync(readFileSync(failing.seen, 'utf8')), false);
  const tmp = scratch();
  const hung = await recognizeLocally({ command: '/bin/true', args: [], model: '/' }, Buffer.alloc(32),
    { tmp, run: async () => { throw new Error('timeout'); } });
  assert.equal(hung.code, 'recognition_failed');
  assert.deepEqual(readdirSync(tmp), [], 'nothing is left in the temporary directory');
  assert.equal((await recognizeLocally({ command: '/bin/true', args: [], model: '/' }, Buffer.alloc(32), { tmp, run: async () => ' \n' })).code,
    'nothing_recognized');
});

test('a step-up check does not spend the grant, and a wrong binding is refused', () => {
  const ups = createStepUps({ now: () => NOW });
  const who = { sessionId: 's1', device: 'd1', origin: 'https://h:8443' };
  const grant = ups.issue(who);
  assert.deepEqual(ups.check(grant.id, who), { ok: true });
  assert.deepEqual(ups.check(grant.id, who), { ok: true }, 'still live for the send');
  assert.equal(ups.check(grant.id, { ...who, device: 'd2' }).reason, 'wrong_binding');
  assert.deepEqual(ups.consume(grant.id, who), { ok: true });
  assert.equal(ups.check(grant.id, who).reason, 'unknown');
});

