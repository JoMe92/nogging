// TASK-CVS-003: German dictation into the protected Reply composer.
// Small: the capture states, cancellation, an unchanged draft after any failure, the cloud consent
// gate, the gate for a local recognizer, and the cleanup of the temporary audio. Medium: the real
// composer against a real server on 127.0.0.1 port 0 with a stub local recognizer and a temporary
// model fixture: success edits a draft, failures keep it, no request reaches a cloud provider by
// default, and the confirmed send uses the same protected flow. Nothing sleeps.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MAX_AUDIO_BYTES, VOICE_FILE, checkCloud, checkLocal, createConsents, draftText, gatePassed, parseVoiceBody, readVoiceConfig, recognizeLocally, sweepVoiceTemp, voiceStatus,
} from '../server/chat-voice.js';
import { STEP_UP_TTL_MS, createStepUps } from '../server/chat-send.js';
import { createRecognizerRunner } from '../server/nogg-client.js';
import { utimesSync } from 'node:fs';
import { createLoginCode } from '../server/login-codes.js';
import { createConsoleServer } from '../server/server.js';
import { csrfToken } from '../server/csrf.js';
import plannerRoute from '../server/routes/planner.js';
import chatSendRoute from '../server/routes/chat-send.js';
import chatVoiceRoute from '../server/routes/chat-voice.js';
import { ROUTES } from '../server/routes/index.js';
import { createCapture, createDictateControl, mergeDraft, pcmBase64 } from '../web/chat-voice.js';
import { createReplyFlow } from '../web/chat-reply.js';
import { findAll, textOf } from './helpers/fake-dom.js';

const NOW = Date.parse('2026-12-14T12:00:00Z');
const SECRET = Buffer.alloc(32, 9);
const TARGET = 'nogg-orchestrator-demo';
const SPOKEN = 'Bitte prüfe den Build';
const GATE = { wer: 0.08, rtf: 0.4, phrases: 40, report: fileURLToPath(import.meta.url) };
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
  for (const gate of [undefined, { ...GATE, wer: 0.3 }, { ...GATE, phrases: 5 }, { ...GATE, report: '' }, { ...GATE, report: 'docs/console.md' },
    { ...GATE, report: join(tmpdir(), 'nogg-no-such-gate-report.md') }, { rtf: 0.2 }]) {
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

function stubMedia({ fail = null } = {}) {
  const log = { opened: 0, cancelled: 0, stopped: 0, samples: [] };
  return {
    log,
    async start() {
      if (fail) throw Object.assign(new Error(fail), { name: fail });
      log.opened += 1;
      return {
        async stop() { log.stopped += 1; const s = new Int16Array([1, 2, 3, 4]); log.samples.push(s); return s; },
        cancel() { log.cancelled += 1; },
      };
    },
  };
}

test('capture moves idle → recording → recognizing → idle, and the audio is zeroed afterwards', async () => {
  const media = stubMedia();
  const states = [];
  const capture = createCapture({ media, recognize: async (s) => ({ ok: true, text: `n=${s.length}` }), onChange: (s, d) => states.push([s, d]) });
  await capture.start();
  assert.equal(capture.state, 'recording');
  assert.equal(await capture.stop(), 'n=4');
  assert.deepEqual(states.map(([s]) => s), ['requesting', 'recording', 'recognizing', 'idle']);
  assert.deepEqual([...media.log.samples[0]], [0, 0, 0, 0], 'the utterance is zeroed after recognition');
  assert.equal(await capture.stop(), null, 'stop without recording does nothing');
});

test('cancel, a refused permission and a failed recognition leave nothing behind and report why', async () => {
  const media = stubMedia();
  let recognized = 0;
  const capture = createCapture({ media, recognize: async () => { recognized += 1; return { ok: true, text: 'x' }; } });
  await capture.start();
  capture.cancel();
  assert.equal(capture.state, 'idle');
  assert.equal(media.log.cancelled, 1);
  assert.equal(recognized, 0, 'a cancelled utterance is never recognized');
  const seen = [];
  const denied = createCapture({ media: stubMedia({ fail: 'NotAllowedError' }), recognize: async () => assert.fail(), onChange: (s, d) => seen.push(d) });
  await denied.start();
  assert.equal(seen.at(-1).failure, 'denied');
  const broken = createCapture({ media: stubMedia(), recognize: async () => { throw new Error('net'); }, onChange: (s, d) => seen.push(d) });
  await broken.start();
  assert.equal(await broken.stop(), null);
  assert.equal(seen.at(-1).failure, 'recognition_failed');
  assert.equal(mergeDraft('Hallo', 'Welt'), 'Hallo Welt');
  assert.equal(mergeDraft('', ' Welt '), 'Welt');
  assert.equal(mergeDraft('Hallo ', ''), 'Hallo ');
  assert.equal(pcmBase64(new Int16Array([1])), 'AQA=');
});

const hasCls = (name) => (node) => String(node.className ?? '').split(/\s+/).includes(name);
const click = async (node) => { for (const listener of node.listeners.click ?? []) await listener({}); };
// TASK-CPX-001: the composer is drawn at once; its dictation slot fills when the status read answers.
async function until(check, what, { required = true } = {}) {
  for (let i = 0; i < 200; i += 1) { if (check()) return true; await new Promise((r) => setTimeout(r, 10)); }
  if (required) assert.fail(`timed out waiting for ${what}`);
  return false;
}

test('the cloud fallback names the provider and asks per utterance; declining sends no audio and keeps the draft', async () => {
  const posts = [];
  const confirms = [];
  let draft = 'Schon da';
  let answerConsent = false;
  const control = createDictateControl({
    stepUp: () => 'g', getDraft: () => draft, setDraft: (v) => { draft = v; },
    status: { local: { available: false, reason: 'gate_not_passed' }, cloud: { available: true, provider: 'Example STT' } },
    post: async (path, body) => { posts.push({ path, ...body });
      return { status: 200, body: path.endsWith('/consent') ? { consent: 'n'.repeat(64) } : { text: 'aus der Cloud' } }; },
    deps: { media: stubMedia(), confirm: (text) => { confirms.push(text); return answerConsent; } },
  });
  await click(findAll(control.node, hasCls('chat-voice-start'))[0]);
  await click(findAll(control.node, hasCls('chat-voice-stop'))[0]);
  assert.match(confirms[0], /Example STT/);
  assert.equal(posts.length, 0, 'no audio without consent');
  assert.equal(draft, 'Schon da');
  assert.match(textOf(control.node), /draft is unchanged|Entwurf ist unverändert/);
  answerConsent = true;
  await click(findAll(control.node, hasCls('chat-voice-start'))[0]);
  await click(findAll(control.node, hasCls('chat-voice-stop'))[0]);
  assert.equal(confirms.length, 2, 'consent is asked again for the next utterance');
  assert.deepEqual(posts[0], { path: '/api/v1/planner/chat-voice/consent', step_up: 'g', provider: 'Example STT' },
    'the consent is first exchanged for a one-time nonce, without audio');
  assert.deepEqual(Object.keys(posts[1]).sort(), ['audio', 'consent', 'path', 'step_up', 'via']);
  assert.equal(posts[1].via, 'cloud');
  assert.equal(posts[1].consent, 'n'.repeat(64), 'the dictation carries the nonce, not the provider name');
  assert.equal(draft, 'Schon da aus der Cloud');
});

// --- medium: the composer against a real server ------------------------------------------------

async function startConsole({ voice, cloudCalls, recognize = undefined }) {
  const root = scratch();
  const stateDir = join(root, '.nogging', 'state', 'console');
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(stateDir, VOICE_FILE), JSON.stringify(voice));
  const sends = [];
  const nogg = { ticket: async (verb) => { sends.push(verb); return { result: 'started', session: TARGET }; } };
  const sessionCheck = { check: (req) => (req.headers['x-test-session'] ? { ok: true, session: { id: String(req.headers['x-test-session']) } }
    : { ok: false, status: 401, code: 'login_required', message: 'log in' }) };
  const server = createConsoleServer({
    address: '127.0.0.1', port: 0, assets: new Map(), sessionCheck, routes: [chatSendRoute, chatVoiceRoute, plannerRoute],
    deps: { stateDir, root, secrets: { current: () => SECRET }, nogg, now: () => NOW,
      recognizeInCloud: async () => { cloudCalls.push(1); return { ok: true, text: 'cloud' }; },
      ...(recognize ? { recognizeLocally: recognize } : {}) },
  });
  const { port } = await server.listen();
  cleanups.push(() => server.close());
  const origin = `http://127.0.0.1:${port}`;
  let cookie = null;
  const fetchAs = async (path, init = {}) => {
    if (path === '/api/v1/csrf') return { status: 200, json: async () => ({ token: csrfToken(SECRET, 'sess-1') }) };
    const answer = await fetch(origin + path, { ...init, headers: { ...(init.headers ?? {}), 'x-test-session': 'sess-1', origin,
      ...(init.method === 'POST' && !init.headers?.['X-Nogg-Csrf'] ? { 'content-type': 'application/json', 'x-nogg-csrf': csrfToken(SECRET, 'sess-1') } : {}),
      ...(cookie ? { cookie } : {}) } });
    const set = answer.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return answer;
  };
  assert.equal((await fetchAs('/api/v1/planner/owner/enrol', { method: 'POST', body: JSON.stringify({ label: 'Phone' }) })).status, 201);
  return { stateDir, sends, fetchAs };
}

async function composer(where, media, confirm = () => true) {
  const flow = createReplyFlow({ target: TARGET, identity: { agent: 'claude', conversation: 'conv-1' },
    deps: { fetch: where.fetchAs, confirm, randomUUID: () => '0B1C2D3E-4F50-4A6B-8C7D-9E0F1A2B3C4D', media } });
  assert.equal(flow.state, 'ready', 'the composer is drawn at once, with no Reply step');
  assert.equal(findAll(flow.node, hasCls('chat-reply-open')).length, 0, 'no Reply button');
  await until(() => findAll(flow.node, hasCls('chat-reply-voice-unlock')).length, 'the dictation slot', { required: false });
  assert.equal(findAll(flow.node, hasCls('chat-voice-start')).length, 0, 'no microphone before the step-up');
  // TASK-CCC-004: a typed send needs no step-up; dictation still does, offered from the composer.
  const unlock = findAll(flow.node, hasCls('chat-reply-voice-unlock'))[0];
  if (unlock) await click(unlock);
  const { code } = createLoginCode(where.stateDir, { now: () => NOW });
  findAll(flow.node, hasCls('chat-reply-code'))[0].value = code;
  await click(findAll(flow.node, hasCls('chat-reply-step-up'))[0]);
  return { flow, text: findAll(flow.node, (n) => n.tag === 'textarea')[0] };
}

test('dictation fills an editable draft and the confirmed send uses the same protected flow', async () => {
  const fx = fixture();
  const cloudCalls = [];
  const where = await startConsole({ voice: { local: fx.local }, cloudCalls });
  const { flow, text } = await composer(where, stubMedia());
  text.value = 'Hallo,';
  await click(findAll(flow.node, hasCls('chat-voice-start'))[0]);
  await click(findAll(flow.node, hasCls('chat-voice-stop'))[0]);
  assert.equal(text.value, `Hallo, ${SPOKEN}`, 'recognized text is appended to the draft');
  assert.equal(where.sends.length, 0, 'dictation never sends');
  assert.equal(existsSync(readFileSync(fx.seen, 'utf8')), false, 'no audio file remains');
  text.value += '.';
  await click(findAll(flow.node, hasCls('chat-reply-send'))[0]);
  assert.equal(where.sends.length, 0, 'Send… only opens the in-app confirmation');
  await click(findAll(flow.node, hasCls('chat-reply-confirm-send'))[0]);
  assert.deepEqual(where.sends, ['chat-send'], 'the edited draft goes through the ordinary confirmed send');
  assert.equal(cloudCalls.length, 0);
  const stored = readdirSync(where.stateDir).map((f) => { try { return readFileSync(join(where.stateDir, f), 'utf8'); } catch { return ''; } }).join('\n');
  assert.ok(!stored.includes(SPOKEN), 'no recognized text in Console state');
});

test('a refused permission, a cancel and a failing recognizer keep the draft; no cloud request by default', async () => {
  const fx = fixture({ exit: 1 });
  const cloudCalls = [];
  const originalFetch = globalThis.fetch;
  const where = await startConsole({ voice: { local: fx.local }, cloudCalls });
  const outbound = [];
  globalThis.fetch = (url, init) => { if (!String(url).startsWith('http://127.0.0.1:')) outbound.push(url); return originalFetch(url, init); };
  cleanups.push(() => { globalThis.fetch = originalFetch; });
  for (const [media, act] of [[stubMedia({ fail: 'NotAllowedError' }), 'denied'], [stubMedia(), 'cancel'], [stubMedia(), 'fail']]) {
    const { flow, text } = await composer(where, media);
    text.value = 'Mein Entwurf';
    await click(findAll(flow.node, hasCls('chat-voice-start'))[0]);
    if (act === 'cancel') await click(findAll(flow.node, hasCls('chat-voice-cancel'))[0]);
    if (act === 'fail') await click(findAll(flow.node, hasCls('chat-voice-stop'))[0]);
    assert.equal(text.value, 'Mein Entwurf', act);
    assert.ok(findAll(flow.node, hasCls('chat-voice-start')).length === 1, `${act}: the owner can retry`);
  }
  assert.deepEqual(cloudCalls, []);
  assert.deepEqual(outbound, []);
  assert.equal(where.sends.length, 0);
});

test('without an accepted recognizer the composer says so, and the server refuses dictation and cloud alike', async () => {
  const fx = fixture();
  const cloudCalls = [];
  const where = await startConsole({ voice: { local: { ...fx.local, gate: { ...GATE, rtf: 1.273 } } }, cloudCalls });
  const { flow } = await composer(where, stubMedia());
  assert.equal(findAll(flow.node, hasCls('chat-voice-start')).length, 0);
  assert.match(textOf(flow.node), /unavailable|nicht verfügbar/);
  const status = await (await where.fetchAs('/api/v1/planner/chat-voice/status')).json();
  assert.deepEqual(status, { local: { available: false, reason: 'gate_not_passed' }, cloud: { available: false } });
  const audio = Buffer.alloc(32).toString('base64');
  const local = await where.fetchAs('/api/v1/planner/chat-voice/dictate', { method: 'POST', body: JSON.stringify({ step_up: flow.stepUp, audio, via: 'local' }) });
  assert.equal((await local.json()).error.code, 'local_unavailable');
  const cloud = await where.fetchAs('/api/v1/planner/chat-voice/dictate', { method: 'POST',
    body: JSON.stringify({ step_up: flow.stepUp, audio, via: 'cloud', consent: 'Example STT' }) });
  assert.equal((await cloud.json()).error.code, 'cloud_disabled');
  const noGrant = await where.fetchAs('/api/v1/planner/chat-voice/dictate', { method: 'POST', body: JSON.stringify({ audio, via: 'local' }) });
  assert.equal((await noGrant.json()).error.code, 'step_up_required');
  assert.deepEqual(cloudCalls, []);
  assert.equal((await (await where.fetchAs('/api/v1/planner/chat-voice/consent', { method: 'POST',
    body: JSON.stringify({ step_up: flow.stepUp, provider: 'Example STT' }) })).json()).error.code, 'cloud_disabled');
  assert.ok(ROUTES.indexOf(chatVoiceRoute) < ROUTES.indexOf(plannerRoute), 'the voice route sits before the planner route');
});

test('a cloud consent is a one-time nonce: the provider name is refused and a spent nonce is not replayed', async () => {
  const fx = fixture();
  const cloudCalls = [];
  const cloud = { enabled_by_product_owner: true, provider: 'Example STT', endpoint: 'https://stt.example/v1' };
  const where = await startConsole({ voice: { local: { ...fx.local, gate: { ...GATE, rtf: 1.273 } }, cloud }, cloudCalls });
  const { flow } = await composer(where, stubMedia());
  const audio = Buffer.alloc(32).toString('base64');
  const post = async (kind, body) => where.fetchAs(`/api/v1/planner/chat-voice/${kind}`, { method: 'POST', body: JSON.stringify(body) });
  const dictate = (consent) => post('dictate', { step_up: flow.stepUp, audio, via: 'cloud', consent });
  assert.equal((await (await dictate('Example STT')).json()).error.code, 'consent_required', 'the provider name is no consent');
  assert.equal((await (await post('consent', { provider: 'Example STT' })).json()).error.code, 'step_up_required');
  assert.equal((await (await post('consent', { step_up: flow.stepUp, provider: 'Other' })).json()).error.code, 'wrong_provider');
  const granted = await post('consent', { step_up: flow.stepUp, provider: 'Example STT' });
  assert.equal(granted.status, 200);
  const { consent } = await granted.json();
  assert.match(consent, /^[0-9a-f]{64}$/);
  assert.equal((await dictate(consent)).status, 200);
  // SPEC-fmt6x: that utterance spent the step-up too; a fresh grant still cannot replay the consent.
  const { code } = createLoginCode(where.stateDir, { now: () => NOW });
  const next = await (await where.fetchAs('/api/v1/planner/chat-send/step-up', { method: 'POST', body: JSON.stringify({ code }) })).json();
  const replay = await post('dictate', { step_up: next.step_up, audio, via: 'cloud', consent });
  assert.equal((await replay.json()).error.code, 'consent_required', 'a spent consent is not replayed');
  assert.equal(cloudCalls.length, 1);
});

test('a consent nonce expires and is bound to its session, device, origin and provider', () => {
  let at = NOW;
  const consents = createConsents({ now: () => at, ttlMs: 1000 });
  const who = { sessionId: 's', device: 'd', origin: 'o', provider: 'P' };
  const id = consents.issue(who);
  assert.equal(consents.consume(id, { ...who, device: 'x' }), false);
  assert.equal(consents.consume(id, who), false, 'a refused nonce is spent too');
  const late = consents.issue(who);
  at += 1000;
  assert.equal(consents.consume(late, who), false, 'expired');
  assert.equal(consents.consume(consents.issue(who), who), true);
  assert.equal(consents.consume('nope', who), false);
});

test('one dictation at a time: a concurrent one is refused while the first is recognized', async () => {
  const fx = fixture();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const where = await startConsole({ voice: { local: fx.local }, cloudCalls: [],
    recognize: async () => { await gate; return { ok: true, text: 'eins' }; } });
  const { flow } = await composer(where, stubMedia());
  const audio = Buffer.alloc(32).toString('base64');
  const dictate = () => where.fetchAs('/api/v1/planner/chat-voice/dictate', { method: 'POST', body: JSON.stringify({ step_up: flow.stepUp, audio, via: 'local' }) });
  const first = dictate();
  await new Promise((resolve) => setTimeout(resolve, 50));
  const second = await dictate();
  assert.equal(second.status, 429);
  assert.equal((await second.json()).error.code, 'voice_busy');
  release();
  assert.equal((await first).status, 200);
  const reused = await dictate();
  assert.equal(reused.status, 401, 'free again afterwards, but the grant was spent by the first utterance');
  assert.equal((await reused.json()).error.code, 'step_up_required');
});

test('a recognizer timeout kills its whole process group', { skip: process.platform === 'win32' }, async () => {
  const dir = scratch();
  const pidFile = join(dir, 'helper.pid');
  const command = join(dir, 'recognize');
  writeFileSync(command, `#!/bin/sh\nsleep 8 &\necho $! > '${pidFile}'\nwait\n`);
  chmodSync(command, 0o700);
  const started = Date.now();
  await assert.rejects(createRecognizerRunner()(command, [], { timeoutMs: 300 }));
  assert.ok(Date.now() - started < 4000, 'the timeout does not wait for a helper still holding the output');
  const pid = Number(readFileSync(pidFile, 'utf8'));
  await new Promise((resolve) => setTimeout(resolve, 100));
  // gone, or a zombie waiting for its new parent to reap it
  const alive = (() => { try { return !/\) Z /.test(readFileSync(`/proc/${pid}/stat`, 'utf8')); } catch { return false; } })();
  if (!existsSync('/proc/self/stat')) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  else assert.equal(alive, false, 'the helper the recognizer started is gone too');
});

test('stale voice temporary directories are swept at startup; fresh and foreign ones stay', () => {
  const tmp = scratch();
  const stale = join(tmp, 'nogg-voice-old');
  const fresh = join(tmp, 'nogg-voice-new');
  const other = join(tmp, 'something-else');
  for (const d of [stale, fresh, other]) { mkdirSync(d); writeFileSync(join(d, 'utterance.wav'), 'RIFF'); }
  const old = new Date(NOW - 10 * 60_000);
  for (const d of [stale, other]) utimesSync(d, old, old);
  utimesSync(fresh, new Date(NOW), new Date(NOW));
  assert.equal(sweepVoiceTemp({ tmp, now: () => NOW }), 1);
  assert.deepEqual(readdirSync(tmp).sort(), ['nogg-voice-new', 'something-else']);
  assert.equal(sweepVoiceTemp({ tmp: join(tmp, 'missing') }), 0);
});

test('TASK-CCU-006: a dictated draft goes only through the in-app confirmed send route; the dictation grant ends with the message', async () => {
  const fx = fixture();
  const where = await startConsole({ voice: { local: fx.local }, cloudCalls: [] });
  const confirms = [];
  const { flow, text } = await composer(where, stubMedia(), (shown) => { confirms.push(shown); return true; });
  assert.equal(flow.state, 'ready');
  await click(findAll(flow.node, hasCls('chat-voice-start'))[0]);
  await click(findAll(flow.node, hasCls('chat-voice-stop'))[0]);
  assert.equal(text.value, SPOKEN, 'the dictated text is the draft');
  await click(findAll(flow.node, hasCls('chat-reply-send'))[0]);
  assert.equal(where.sends.length, 0, 'no request before the explicit confirmation');
  assert.equal(flow.state, 'confirm');
  assert.equal(findAll(flow.node, hasCls('chat-reply-confirm-text'))[0].textContent, SPOKEN, 'the confirmation shows the dictated message');
  await click(findAll(flow.node, hasCls('chat-reply-confirm-back'))[0]);
  assert.equal(where.sends.length, 0, 'Back sends nothing');
  await click(findAll(flow.node, hasCls('chat-reply-send'))[0]);
  await click(findAll(flow.node, hasCls('chat-reply-confirm-send'))[0]);
  assert.deepEqual(where.sends, ['chat-send'], 'the dictated draft is sent once, by the confirmed route');
  assert.deepEqual(confirms, [], 'no browser dialog for a send');
  assert.equal(flow.state, 'ready', 'after a send the composer row is back');
  assert.equal(findAll(flow.node, hasCls('chat-reply-result')).length, 0, 'TASK-CPY-001: a started send is shown by the pending message, not a notice');
  assert.equal(findAll(flow.node, (n) => n.tag === 'textarea')[0].value, '', 'the sent draft is cleared');
  assert.equal(flow.stepUp, null, 'a dictation grant covers one message: the next dictation needs a fresh code');
  await until(() => findAll(flow.node, hasCls('chat-reply-voice-unlock')).length, 'the dictation slot after a send');
  assert.equal(findAll(flow.node, hasCls('chat-voice-start')).length, 0, 'no microphone after a send without a new step-up');
  assert.equal(findAll(flow.node, hasCls('chat-reply-voice-unlock')).length, 1);
  // A repeated request with the same key returns the first result and sends nothing again.
  const body = JSON.stringify({ idempotency_key: '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', text: SPOKEN, confirmed: true, agent: 'claude', conversation: 'conv-1' });
  const repeat = await where.fetchAs('/api/v1/planner/chat-send/' + TARGET, { method: 'POST', body });
  assert.equal((await repeat.json()).repeat, true);
  assert.equal(where.sends.length, 1, 'the repeat reaches no agent');
});

test('SPEC-fmt6x: a successful transcription spends the step-up grant; a failed one keeps it; reuse is refused', async () => {
  const fx = fixture();
  const answers = [{ ok: false, code: 'recognition_failed' }, { ok: true, text: 'eins' }, { ok: true, text: 'zwei' }];
  const where = await startConsole({ voice: { local: fx.local }, cloudCalls: [], recognize: async () => answers.shift() });
  const { flow } = await composer(where, stubMedia());
  const audio = Buffer.alloc(32).toString('base64');
  const dictate = () => where.fetchAs('/api/v1/planner/chat-voice/dictate', { method: 'POST', body: JSON.stringify({ step_up: flow.stepUp, audio, via: 'local' }) });
  assert.equal((await dictate()).status, 502, 'a failed recognition');
  const ok = await dictate();
  assert.equal(ok.status, 200, 'the grant survived the failure for a retry');
  assert.equal((await ok.json()).text, 'eins');
  const again = await dictate();
  assert.equal(again.status, 401, 'the same grant cannot dictate a second utterance');
  assert.equal((await again.json()).error.code, 'step_up_required');
  assert.equal(answers.length, 1, 'the recognizer never ran for the reused grant');
  const consent = await where.fetchAs('/api/v1/planner/chat-voice/consent', { method: 'POST', body: JSON.stringify({ step_up: flow.stepUp, provider: 'Example STT' }) });
  assert.equal(consent.status, 401, 'a spent grant unlocks no cloud consent either');
});

test('SPEC-fmt6x: the step-up TTL still bounds an unused grant', () => {
  let at = NOW;
  const ups = createStepUps({ now: () => at });
  const who = { sessionId: 's', device: 'd', origin: 'o' };
  const { id } = ups.issue(who);
  at += STEP_UP_TTL_MS;
  assert.equal(ups.check(id, who).ok, false, 'expired at its TTL');
  assert.equal(ups.consume(id, who).reason, 'expired');
});

test('SPEC-fmt6x: the grant is taken while a dictation is in flight: a consent or a send meanwhile cannot use it', async () => {
  const fx = fixture();
  let release;
  const results = [];
  const cloud = { enabled_by_product_owner: true, provider: 'Example STT', endpoint: 'https://stt.example/v1' };
  const cloudCalls = [];
  const where = await startConsole({ voice: { local: fx.local, cloud }, cloudCalls,
    recognize: async () => { await new Promise((resolve) => { release = resolve; }); return results.shift(); } });
  const { flow } = await composer(where, stubMedia());
  const audio = Buffer.alloc(32).toString('base64');
  const post = (kind, body) => where.fetchAs(`/api/v1/planner/chat-voice/${kind}`, { method: 'POST', body: JSON.stringify(body) });
  const pause = () => new Promise((resolve) => setTimeout(resolve, 50));

  // A failing dictation: while it runs the grant unlocks no consent; afterwards it is back.
  results.push({ ok: false, code: 'recognition_failed' });
  const failing = post('dictate', { step_up: flow.stepUp, audio, via: 'local' });
  await pause();
  const during = await post('consent', { step_up: flow.stepUp, provider: 'Example STT' });
  assert.equal(during.status, 401, 'no consent on a grant that is in flight');
  const send = await where.fetchAs(`/api/v1/planner/chat-send/${encodeURIComponent(TARGET)}`, { method: 'POST',
    body: JSON.stringify({ idempotency_key: '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', text: 'hallo', confirmed: true, agent: 'claude', conversation: 'conv-1' }) });
  assert.equal(send.status, 200, 'a send needs no grant and leaves the in-flight one alone');
  release();
  assert.equal((await failing).status, 502);
  assert.equal((await post('consent', { step_up: flow.stepUp, provider: 'Example STT' })).status, 200, 'restored after the failure');

  // A succeeding dictation: the consent asked meanwhile is refused and the grant stays spent.
  results.push({ ok: true, text: 'eins' });
  const winning = post('dictate', { step_up: flow.stepUp, audio, via: 'local' });
  await pause();
  assert.equal((await post('consent', { step_up: flow.stepUp, provider: 'Example STT' })).status, 401);
  release();
  assert.equal((await winning).status, 200);
  assert.equal((await post('consent', { step_up: flow.stepUp, provider: 'Example STT' })).status, 401, 'spent');
  assert.equal(cloudCalls.length, 0);
});

test('SPEC-fmt6x: a cloud utterance on a grant spent elsewhere sends no audio', async () => {
  const fx = fixture();
  const cloudCalls = [];
  const cloud = { enabled_by_product_owner: true, provider: 'Example STT', endpoint: 'https://stt.example/v1' };
  const where = await startConsole({ voice: { local: fx.local, cloud }, cloudCalls, recognize: async () => ({ ok: true, text: 'eins' }) });
  const { flow } = await composer(where, stubMedia());
  const audio = Buffer.alloc(32).toString('base64');
  const post = (kind, body) => where.fetchAs(`/api/v1/planner/chat-voice/${kind}`, { method: 'POST', body: JSON.stringify(body) });
  const { consent } = await (await post('consent', { step_up: flow.stepUp, provider: 'Example STT' })).json();
  assert.equal((await post('dictate', { step_up: flow.stepUp, audio, via: 'local' })).status, 200, 'the grant is spent by a local utterance');
  const late = await post('dictate', { step_up: flow.stepUp, audio, via: 'cloud', consent });
  assert.equal(late.status, 401);
  assert.equal((await late.json()).error.code, 'step_up_required');
  assert.deepEqual(cloudCalls, [], 'no audio left the host');
});

test('SPEC-fmt6x: a taken grant is restored with its TTL, never past it or beside a newer grant', () => {
  let at = NOW;
  const ups = createStepUps({ now: () => at });
  const who = { sessionId: 's', device: 'd', origin: 'o' };
  const first = ups.issue(who);
  const taken = ups.take(first.id, who);
  assert.equal(taken.ok, true);
  assert.equal(ups.check(first.id, who).ok, false, 'gone while taken');
  assert.equal(ups.take(first.id, who).ok, false, 'cannot be taken twice');
  assert.equal(ups.restore(taken.ticket), true);
  assert.equal(ups.check(first.id, who).ok, true);
  const again = ups.take(first.id, who);
  ups.issue(who);
  assert.equal(ups.restore(again.ticket), false, 'a newer grant of the session wins');
  const third = ups.issue(who);
  const late = ups.take(third.id, who);
  at += STEP_UP_TTL_MS;
  assert.equal(ups.restore(late.ticket), false, 'no restore past the TTL');
});
