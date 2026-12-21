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
  MAX_AUDIO_BYTES, VOICE_FILE, checkCloud, checkLocal, createConsents, draftText, gatePassed, parseConsentBody, parseVoiceBody, readVoiceConfig, recognizeLocally, sweepVoiceTemp, voiceStatus,
} from '../server/chat-voice.js';
import { createRecognizerRunner } from '../server/nogg-client.js';
import { utimesSync } from 'node:fs';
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
  const body = (over) => Buffer.from(JSON.stringify({ audio: Buffer.alloc(8).toString('base64'), via: 'local', ...over }));
  assert.equal(parseVoiceBody(body({})).ok, true);
  assert.equal(parseVoiceBody(body({ via: 'elsewhere' })).code, 'bad_request');
  assert.equal(parseVoiceBody(body({ consent: 'x' })).code, 'bad_request');
  assert.equal(parseVoiceBody(body({ audio: Buffer.alloc(3).toString('base64') })).code, 'bad_request');
  assert.equal(parseVoiceBody(body({ audio: Buffer.alloc(MAX_AUDIO_BYTES + 2).toString('base64') })).code, 'too_long');
  assert.equal(parseVoiceBody(body({ text: 'x' })).code, 'bad_request');
  assert.equal(parseVoiceBody(body({ via: 'cloud', consent: 'P' })).consent, 'P');
  // TASK-CVD-001: dictation takes no terminal step-up; a step_up key is an unknown key.
  assert.equal(parseVoiceBody(body({ step_up: 's' })).code, 'bad_request');
  assert.equal(parseVoiceBody(body({ via: 'cloud', consent: 'P', step_up: 's' })).code, 'bad_request');
  assert.equal('stepUp' in parseVoiceBody(body({})), false);
  assert.deepEqual(parseConsentBody(Buffer.from(JSON.stringify({ provider: 'P' }))), { ok: true, provider: 'P' });
  assert.equal(parseConsentBody(Buffer.from(JSON.stringify({ step_up: 's', provider: 'P' }))).code, 'bad_request');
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
    getDraft: () => draft, setDraft: (v) => { draft = v; },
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
  assert.deepEqual(posts[0], { path: '/api/v1/planner/chat-voice/consent', provider: 'Example STT' },
    'the consent is first exchanged for a one-time nonce, without audio or step-up');
  assert.deepEqual(Object.keys(posts[1]).sort(), ['audio', 'consent', 'path', 'via']);
  assert.equal(posts[1].via, 'cloud');
  assert.equal(posts[1].consent, 'n'.repeat(64), 'the dictation carries the nonce, not the provider name');
  assert.equal(draft, 'Schon da aus der Cloud');
});

// --- medium: the composer against a real server ------------------------------------------------

async function startConsole({ voice, cloudCalls, recognize = undefined, now = () => NOW }) {
  const localCalls = [];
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
    deps: { stateDir, root, secrets: { current: () => SECRET }, nogg, now,
      recognizeInCloud: async () => { cloudCalls.push(1); return { ok: true, text: 'cloud' }; },
      recognizeLocally: async (...args) => { localCalls.push(1); return (recognize ?? recognizeLocally)(...args); } },
  });
  const { port } = await server.listen();
  cleanups.push(() => server.close());
  const origin = `http://127.0.0.1:${port}`;
  let cookie = null;
  const paths = [];
  const fetchAs = async (path, init = {}) => {
    if (path === '/api/v1/csrf') return { status: 200, json: async () => ({ token: csrfToken(SECRET, 'sess-1') }) };
    if (init.method === 'POST') paths.push(path);
    const answer = await fetch(origin + path, { ...init, headers: { ...(init.headers ?? {}), 'x-test-session': 'sess-1', origin,
      ...(init.method === 'POST' && !init.headers?.['X-Nogg-Csrf'] ? { 'content-type': 'application/json', 'x-nogg-csrf': csrfToken(SECRET, 'sess-1') } : {}),
      ...(cookie ? { cookie } : {}) } });
    const set = answer.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return answer;
  };
  assert.equal((await fetchAs('/api/v1/planner/owner/enrol', { method: 'POST', body: JSON.stringify({ label: 'Phone' }) })).status, 201);
  /** One POST with a chosen session, origin, CSRF token and cookie; null drops that header. */
  const raw = async (path, body, { session = 'sess-1', from = origin, csrf = csrfToken(SECRET, session ?? 'none'), owner = cookie, base = origin } = {}) => {
    const headers = { 'content-type': 'application/json', 'x-test-session': session, origin: from, 'x-nogg-csrf': csrf, cookie: owner };
    for (const [k, v] of Object.entries(headers)) if (v === null) delete headers[k];
    const answer = await fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) });
    return { status: answer.status, body: await answer.json() };
  };
  return { stateDir, sends, fetchAs, raw, port, origin, paths, localCalls, get cookie() { return cookie; } };
}

async function composer(where, media, confirm = () => true) {
  const flow = createReplyFlow({ target: TARGET, identity: { agent: 'claude', conversation: 'conv-1' },
    deps: { fetch: where.fetchAs, confirm, randomUUID: () => '0B1C2D3E-4F50-4A6B-8C7D-9E0F1A2B3C4D', media } });
  assert.equal(flow.state, 'ready', 'the composer is drawn at once, with no Reply step');
  assert.equal(findAll(flow.node, hasCls('chat-reply-open')).length, 0, 'no Reply button');
  // TASK-CVD-001: the microphone is offered directly; no code prompt, no step-up request.
  await until(() => findAll(flow.node, hasCls('chat-voice')).length, 'the dictation slot', { required: false });
  assert.equal(findAll(flow.node, hasCls('chat-reply-voice-unlock')).length, 0, 'no code offer');
  assert.equal(findAll(flow.node, hasCls('chat-reply-code')).length, 0, 'no code prompt');
  assert.equal(flow.state, 'ready', 'no step-up state');
  assert.ok(!where.paths.includes('/api/v1/planner/chat-send/step-up'), 'no step-up request');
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
  assert.doesNotMatch(textOf(flow.node), /unavailable|nicht verfügbar/, 'no persistent explanation');
  const info = findAll(flow.node, hasCls('chat-voice-unavailable'))[0];
  assert.equal(info.getAttribute('aria-disabled'), 'true');
  await click(info);
  assert.match(textOf(flow.node), /unavailable|nicht verfügbar/, 'the explanation is reachable on demand');
  await click(info);
  assert.doesNotMatch(textOf(flow.node), /unavailable|nicht verfügbar/, 'and it clears again');
  const status = await (await where.fetchAs('/api/v1/planner/chat-voice/status')).json();
  assert.deepEqual(status, { local: { available: false, reason: 'gate_not_passed' }, cloud: { available: false } });
  const audio = Buffer.alloc(32).toString('base64');
  const local = await where.fetchAs('/api/v1/planner/chat-voice/dictate', { method: 'POST', body: JSON.stringify({ audio, via: 'local' }) });
  assert.equal((await local.json()).error.code, 'local_unavailable');
  const cloud = await where.fetchAs('/api/v1/planner/chat-voice/dictate', { method: 'POST',
    body: JSON.stringify({ audio, via: 'cloud', consent: 'Example STT' }) });
  assert.equal((await cloud.json()).error.code, 'cloud_disabled', 'cloud is off by default');
  assert.deepEqual(cloudCalls, []);
  assert.equal(where.localCalls.length, 0);
  assert.equal((await (await where.fetchAs('/api/v1/planner/chat-voice/consent', { method: 'POST',
    body: JSON.stringify({ provider: 'Example STT' }) })).json()).error.code, 'cloud_disabled');
  assert.ok(ROUTES.indexOf(chatVoiceRoute) < ROUTES.indexOf(plannerRoute), 'the voice route sits before the planner route');
});

test('a cloud consent is a one-time nonce: the provider name is refused and a spent nonce is not replayed', async () => {
  const fx = fixture();
  const cloudCalls = [];
  const cloud = { enabled_by_product_owner: true, provider: 'Example STT', endpoint: 'https://stt.example/v1' };
  const where = await startConsole({ voice: { local: { ...fx.local, gate: { ...GATE, rtf: 1.273 } }, cloud }, cloudCalls });
  await composer(where, stubMedia());
  const audio = Buffer.alloc(32).toString('base64');
  const post = async (kind, body) => where.fetchAs(`/api/v1/planner/chat-voice/${kind}`, { method: 'POST', body: JSON.stringify(body) });
  const dictate = (consent) => post('dictate', consent === undefined ? { audio, via: 'cloud' } : { audio, via: 'cloud', consent });
  assert.equal((await (await dictate('Example STT')).json()).error.code, 'consent_required', 'the provider name is no consent');
  assert.equal((await (await dictate()).json()).error.code, 'consent_required', 'a missing consent sends no audio');
  assert.equal((await (await post('consent', { step_up: 'x', provider: 'Example STT' })).json()).error.code, 'bad_request', 'a consent takes no step-up');
  assert.equal((await (await post('consent', { provider: 'Other' })).json()).error.code, 'wrong_provider');
  const granted = await post('consent', { provider: 'Example STT' });
  assert.equal(granted.status, 200, 'a cloud consent needs no grant');
  const { consent } = await granted.json();
  assert.match(consent, /^[0-9a-f]{64}$/);
  assert.equal((await (await post('dictate', { audio, via: 'cloud', consent, step_up: 'x' })).json()).error.code, 'bad_request',
    'a step_up key is refused before the consent is spent');
  const ok = await dictate(consent);
  assert.equal(ok.status, 200, 'cloud dictation succeeds without a grant');
  assert.equal((await ok.json()).text, 'cloud');
  const replay = await dictate(consent);
  assert.equal((await replay.json()).error.code, 'consent_required', 'a spent consent is not replayed');
  assert.equal(cloudCalls.length, 1);
  assert.equal(where.localCalls.length, 0, 'no fallback to the local recognizer');
});

// The server refuses a foreign host or origin before the route; the origin binding itself is in the small test above.
test('TASK-CVD-001: a consent from another login session sends no audio and is spent', async () => {
  const fx = fixture();
  const cloudCalls = [];
  const cloud = { enabled_by_product_owner: true, provider: 'Example STT', endpoint: 'https://stt.example/v1' };
  const where = await startConsole({ voice: { local: fx.local, cloud }, cloudCalls });
  const audio = Buffer.alloc(32).toString('base64');
  const issue = async () => (await where.raw('/api/v1/planner/chat-voice/consent', { provider: 'Example STT' })).body.consent;
  const other = await where.raw('/api/v1/planner/chat-voice/dictate', { audio, via: 'cloud', consent: await issue() }, { session: 'sess-2' });
  assert.equal(other.body.error.code, 'consent_required', 'bound to its login session');
  const moved = await issue();
  await where.raw('/api/v1/planner/chat-voice/dictate', { audio, via: 'cloud', consent: moved }, { session: 'sess-2' });
  assert.equal((await where.raw('/api/v1/planner/chat-voice/dictate', { audio, via: 'cloud', consent: moved })).body.error.code,
    'consent_required', 'a refused nonce is spent');
  assert.deepEqual(cloudCalls, [], 'no audio left the host');
  assert.equal(where.localCalls.length, 0);
});

test('TASK-CVD-001: dictation and consent are refused before any recognizer without login, CSRF, own origin or one live enrolled device', async () => {
  const fx = fixture();
  const cloudCalls = [];
  const cloud = { enabled_by_product_owner: true, provider: 'Example STT', endpoint: 'https://stt.example/v1' };
  const where = await startConsole({ voice: { local: fx.local, cloud }, cloudCalls });
  const audio = Buffer.alloc(32).toString('base64');
  const local = { audio, via: 'local' };
  const both = async (options, expected, what) => {
    for (const [kind, body] of [['dictate', local], ['consent', { provider: 'Example STT' }]]) {
      const answer = await where.raw(`/api/v1/planner/chat-voice/${kind}`, body, options);
      assert.deepEqual([answer.status, answer.body.error?.code], expected, `${kind}: ${what}`);
    }
  };
  await both({ session: null }, [401, 'login_required'], 'absent or expired login');
  await both({ csrf: null }, [403, 'csrf_required'], 'no CSRF token');
  await both({ csrf: csrfToken(SECRET, 'sess-other') }, [403, 'csrf_required'], 'another session\'s CSRF token');
  await both({ from: 'http://evil.example' }, [403, 'wrong_origin'], 'a foreign origin');
  await both({ from: null }, [403, 'origin_required'], 'no origin');
  await both({ owner: null }, [403, 'owner_required'], 'no owner cookie');
  // Two owners' keys at once are ambiguous, never a choice.
  const stranger = await fetch(`${where.origin}/api/v1/planner/owner/enrol`, { method: 'POST', headers: { 'content-type': 'application/json',
    'x-test-session': 'sess-9', origin: where.origin, 'x-nogg-csrf': csrfToken(SECRET, 'sess-9') }, body: JSON.stringify({ label: 'Other' }) });
  assert.equal(stranger.status, 201);
  const foreignKey = stranger.headers.get('set-cookie').split(';')[0].replace(`nogg-owner-${where.port}`, 'nogg-owner-1');
  await both({ owner: `${where.cookie}; ${foreignKey}` }, [403, 'owner_required'], 'ambiguous owner cookies');
  assert.equal(where.localCalls.length, 0, 'no recognizer ran for any refusal');
  // The same requests succeed for the enrolled, logged-in owner ...
  assert.equal((await where.raw('/api/v1/planner/chat-voice/dictate', local)).status, 200, 'local dictation without a grant');
  assert.equal(where.localCalls.length, 1);
  // ... until the device is revoked: its old cookie dictates nothing.
  const kept = where.cookie;
  const devices = await (await where.fetchAs('/api/v1/planner/owner/devices')).json();
  const [device] = devices.devices;
  assert.equal((await where.raw(`/api/v1/planner/owner/devices/${device.id}/revoke`, {})).status, 200);
  await both({ owner: kept }, [403, 'owner_required'], 'a revoked device');
  assert.equal(where.localCalls.length, 1, 'no recognizer ran for the revoked device');
  assert.deepEqual(cloudCalls, []);
  assert.equal(where.sends.length, 0, 'dictation never sends');
});

test('a consent nonce expires and is bound to its session, device, origin and provider', () => {
  let at = NOW;
  const consents = createConsents({ now: () => at, ttlMs: 1000 });
  const who = { sessionId: 's', device: 'd', origin: 'o', provider: 'P' };
  const id = consents.issue(who);
  assert.equal(consents.consume(id, { ...who, device: 'x' }), false);
  assert.equal(consents.consume(id, who), false, 'a refused nonce is spent too');
  for (const other of [{ sessionId: 'x' }, { origin: 'x' }, { provider: 'x' }]) {
    const nonce = consents.issue(who);
    assert.equal(consents.consume(nonce, { ...who, ...other }), false, JSON.stringify(other));
    assert.equal(consents.consume(nonce, who), false, `${JSON.stringify(other)}: spent`);
  }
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
  await composer(where, stubMedia());
  const audio = Buffer.alloc(32).toString('base64');
  const dictate = () => where.fetchAs('/api/v1/planner/chat-voice/dictate', { method: 'POST', body: JSON.stringify({ audio, via: 'local' }) });
  const first = dictate();
  await new Promise((resolve) => setTimeout(resolve, 50));
  const second = await dictate();
  assert.equal(second.status, 429);
  assert.equal((await second.json()).error.code, 'voice_busy');
  release();
  assert.equal((await first).status, 200);
  const next = await dictate();
  assert.equal(next.status, 200, 'free again afterwards, and no grant to spend');
  assert.equal((await next.json()).text, 'eins');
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

test('TASK-CCU-006, TASK-CVD-001: a dictated draft goes only through the in-app confirmed send route; the microphone stays offered', async () => {
  const fx = fixture();
  const where = await startConsole({ voice: { local: fx.local }, cloudCalls: [] });
  const confirms = [];
  const { flow, text } = await composer(where, stubMedia(), (shown) => { confirms.push(shown); return true; });
  assert.equal(flow.state, 'ready');
  await click(findAll(flow.node, hasCls('chat-voice-start'))[0]);
  await click(findAll(flow.node, hasCls('chat-voice-stop'))[0]);
  assert.equal(text.value, SPOKEN, 'the dictated text is the draft');
  assert.equal(where.sends.length, 0, 'dictation alone sends nothing');
  // PO decision 2026-12-16: the explicit send tap is the confirmation.
  await click(findAll(flow.node, hasCls('chat-reply-send'))[0]);
  assert.deepEqual(where.sends, ['chat-send'], 'the dictated draft is sent once, by the confirmed route');
  assert.deepEqual(confirms, [], 'no browser dialog for a send');
  assert.equal(flow.state, 'ready', 'after a send the composer row is back');
  assert.equal(findAll(flow.node, hasCls('chat-reply-result')).length, 0, 'TASK-CPY-001: a started send is shown by the pending message, not a notice');
  assert.equal(findAll(flow.node, (n) => n.tag === 'textarea')[0].value, '', 'the sent draft is cleared');
  await until(() => findAll(flow.node, hasCls('chat-voice-start')).length, 'the microphone after a send');
  assert.equal(findAll(flow.node, hasCls('chat-reply-voice-unlock')).length, 0, 'no code offer after a send');
  await click(findAll(flow.node, hasCls('chat-voice-start'))[0]);
  await click(findAll(flow.node, hasCls('chat-voice-stop'))[0]);
  assert.equal(findAll(flow.node, (n) => n.tag === 'textarea')[0].value, SPOKEN, 'the next dictation needs no code');
  assert.equal(where.sends.length, 1, 'and sends nothing');
  assert.ok(!where.paths.includes('/api/v1/planner/chat-send/step-up'));
  // A repeated request with the same key returns the first result and sends nothing again.
  const body = JSON.stringify({ idempotency_key: '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', text: SPOKEN, confirmed: true, agent: 'claude', conversation: 'conv-1' });
  const repeat = await where.fetchAs('/api/v1/planner/chat-send/' + TARGET, { method: 'POST', body });
  assert.equal((await repeat.json()).repeat, true);
  assert.equal(where.sends.length, 1, 'the repeat reaches no agent');
});

// TASK-CVD-001 replaces the SPEC-fmt6x grant spending: there is no dictation grant left to spend.
test('TASK-CVD-001: repeated dictations work without any grant; a step_up key is refused as bad_request before recognition', async () => {
  const fx = fixture();
  const answers = [{ ok: false, code: 'recognition_failed' }, { ok: true, text: 'eins' }, { ok: true, text: 'zwei' }];
  const where = await startConsole({ voice: { local: fx.local }, cloudCalls: [], recognize: async () => answers.shift() });
  const audio = Buffer.alloc(32).toString('base64');
  const dictate = (over = {}) => where.raw('/api/v1/planner/chat-voice/dictate', { audio, via: 'local', ...over });
  const stale = await dictate({ step_up: 'f'.repeat(64) });
  assert.deepEqual([stale.status, stale.body.error.code], [400, 'bad_request'], 'an old client\'s step_up is refused');
  assert.equal(answers.length, 3, 'the recognizer never ran for it');
  assert.equal((await dictate()).status, 502, 'a failed recognition');
  const first = await dictate();
  assert.deepEqual([first.status, first.body.text], [200, 'eins'], 'a retry needs no grant');
  const second = await dictate();
  assert.deepEqual([second.status, second.body.text], [200, 'zwei'], 'nor does the next utterance');
  assert.equal(where.localCalls.length, 3);
  assert.equal(where.sends.length, 0, 'dictation never sends');
});

test('TASK-CVD-001: while a dictation is in flight a consent and a typed send still work; afterwards dictation is free again', async () => {
  const fx = fixture();
  let release;
  const results = [];
  const cloud = { enabled_by_product_owner: true, provider: 'Example STT', endpoint: 'https://stt.example/v1' };
  const cloudCalls = [];
  const where = await startConsole({ voice: { local: fx.local, cloud }, cloudCalls,
    recognize: async () => { await new Promise((resolve) => { release = resolve; }); return results.shift(); } });
  await composer(where, stubMedia());
  const audio = Buffer.alloc(32).toString('base64');
  const post = (kind, body) => where.fetchAs(`/api/v1/planner/chat-voice/${kind}`, { method: 'POST', body: JSON.stringify(body) });
  const pause = () => new Promise((resolve) => setTimeout(resolve, 50));

  // A failing dictation: a consent asked meanwhile is issued, but no cloud request follows by itself.
  results.push({ ok: false, code: 'recognition_failed' });
  const failing = post('dictate', { audio, via: 'local' });
  await pause();
  const during = await post('consent', { provider: 'Example STT' });
  assert.equal(during.status, 200, 'a consent needs no grant');
  const send = await where.fetchAs(`/api/v1/planner/chat-send/${encodeURIComponent(TARGET)}`, { method: 'POST',
    body: JSON.stringify({ idempotency_key: '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', text: 'hallo', confirmed: true, agent: 'claude', conversation: 'conv-1' }) });
  assert.equal(send.status, 200, 'a typed send needs no grant');
  assert.equal(where.sends.length, 1, 'only the explicit send reached an agent');
  release();
  assert.equal((await failing).status, 502);
  assert.equal(cloudCalls.length, 0, 'a failed local recognition never falls back to the cloud');

  // A succeeding dictation, then another: nothing was spent.
  for (const text of ['eins', 'zwei']) {
    results.push({ ok: true, text });
    const winning = post('dictate', { audio, via: 'local' });
    await pause();
    release();
    const answer = await winning;
    assert.equal(answer.status, 200);
    assert.equal((await answer.json()).text, text);
  }
  assert.equal(cloudCalls.length, 0);
  assert.equal(where.sends.length, 1, 'dictation never sends');
});

test('TASK-CVD-001: in the composer a failed local dictation asks before any cloud request; declining keeps the draft and sends nothing', async () => {
  const fx = fixture({ exit: 1 });
  const cloudCalls = [];
  const cloud = { enabled_by_product_owner: true, provider: 'Example STT', endpoint: 'https://stt.example/v1' };
  const where = await startConsole({ voice: { local: fx.local, cloud }, cloudCalls });
  const asked = [];
  let accept = false;
  const { flow, text } = await composer(where, stubMedia(), (shown) => { asked.push(shown); return accept; });
  text.value = 'Entwurf';
  await click(findAll(flow.node, hasCls('chat-voice-start'))[0]);
  await click(findAll(flow.node, hasCls('chat-voice-stop'))[0]);
  assert.equal(asked.length, 1, 'the owner is asked in the app');
  assert.match(asked[0], /Example STT/);
  assert.equal(text.value, 'Entwurf', 'declined: the draft is unchanged');
  assert.deepEqual(cloudCalls, [], 'declined: no audio left the host');
  assert.ok(!where.paths.includes('/api/v1/planner/chat-voice/consent'), 'declined: no consent was asked of the server');
  accept = true;
  await click(findAll(flow.node, hasCls('chat-voice-start'))[0]);
  await click(findAll(flow.node, hasCls('chat-voice-stop'))[0]);
  assert.equal(text.value, 'Entwurf cloud', 'accepted: the cloud text is appended');
  assert.equal(cloudCalls.length, 1);
  assert.equal(where.sends.length, 0, 'dictation never sends');
  assert.ok(!where.paths.some((p) => p.includes('/chat-send/')), 'no send and no step-up request');
});

test('TASK-AIP-001: ten dictations per login session in 60 s, the eleventh is 429 too_many_dictations and runs no recognizer', async () => {
  const fx = fixture();
  let at = NOW;
  const where = await startConsole({ voice: { local: fx.local }, cloudCalls: [], now: () => at,
    recognize: async () => ({ ok: true, text: 'eins' }) });
  const audio = Buffer.alloc(32).toString('base64');
  const dictate = (session = 'sess-1') => where.raw('/api/v1/planner/chat-voice/dictate', { audio, via: 'local' }, { session });
  for (let i = 0; i < 10; i += 1) assert.equal((await dictate()).status, 200, `dictation ${i + 1}`);
  at += 1000;
  const over = await fetch(`${where.origin}/api/v1/planner/chat-voice/dictate`, { method: 'POST', body: JSON.stringify({ audio, via: 'local' }),
    headers: { 'content-type': 'application/json', 'x-test-session': 'sess-1', origin: where.origin, 'x-nogg-csrf': csrfToken(SECRET, 'sess-1'), cookie: where.cookie } });
  assert.equal(over.status, 429);
  assert.equal(over.headers.get('retry-after'), '59', 'a whole-second Retry-After');
  assert.equal((await over.json()).error.code, 'too_many_dictations');
  assert.equal(where.localCalls.length, 10, 'the recognizer was not called');
  // refused before the limiter: they do not count and are refused as before
  assert.equal((await where.raw('/api/v1/planner/chat-voice/dictate', { audio, via: 'local' }, { session: 'sess-2', csrf: null })).body.error.code, 'csrf_required');
  assert.equal((await where.raw('/api/v1/planner/chat-voice/dictate', { audio, via: 'local' }, { session: 'sess-2', from: 'http://evil.example' })).body.error.code, 'wrong_origin');
  assert.equal((await where.raw('/api/v1/planner/chat-voice/dictate', { audio, via: 'local' }, { session: 'sess-2', owner: null })).body.error.code, 'owner_required');
  // other sessions of the enrolled device still dictate until the Console has 30 in the window
  for (let i = 0; i < 10; i += 1) assert.equal((await dictate('sess-2')).status, 200, `sess-2 dictation ${i + 1}`);
  for (let i = 0; i < 10; i += 1) assert.equal((await dictate('sess-3')).status, 200, `sess-3 dictation ${i + 1}`);
  assert.equal((await dictate('sess-4')).body.error.code, 'too_many_dictations', 'the Console-wide total is reached');
  assert.equal((await where.fetchAs('/api/v1/planner/chat-voice/status')).status, 200, 'the status read is never limited');
  at = NOW + 60_000;
  assert.equal((await dictate()).status, 200, 'after 60 s the session dictates again');
  assert.equal(where.localCalls.length, 31);
});

test('TASK-AIP-001: an eleventh consent from one session is 429 and issues no consent; a voice_busy refusal counts', async () => {
  const fx = fixture();
  const cloud = { enabled_by_product_owner: true, provider: 'Example STT', endpoint: 'https://stt.example/v1' };
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const where = await startConsole({ voice: { local: fx.local, cloud }, cloudCalls: [], recognize: async () => { await gate; return { ok: true, text: 'x' }; } });
  for (let i = 0; i < 10; i += 1) assert.equal((await where.raw('/api/v1/planner/chat-voice/consent', { provider: 'Example STT' })).status, 200);
  const over = await where.raw('/api/v1/planner/chat-voice/consent', { provider: 'Example STT' });
  assert.deepEqual([over.status, over.body.error.code, over.body.consent], [429, 'too_many_dictations', undefined]);
  const audio = Buffer.alloc(32).toString('base64');
  const first = where.raw('/api/v1/planner/chat-voice/dictate', { audio, via: 'local' });
  await new Promise((resolve) => setTimeout(resolve, 50));
  for (let i = 0; i < 9; i += 1) assert.equal((await where.raw('/api/v1/planner/chat-voice/dictate', { audio, via: 'local' })).body.error.code, 'voice_busy');
  release();
  assert.equal((await first).status, 200);
  assert.equal((await where.raw('/api/v1/planner/chat-voice/dictate', { audio, via: 'local' })).body.error.code, 'too_many_dictations', 'busy refusals counted');
});

test('TASK-AIP-001: the composer names the wait in one line and keeps the draft', async () => {
  const media = stubMedia();
  const control = createDictateControl({ getDraft: () => 'Entwurf', setDraft: () => assert.fail('draft changed'),
    post: async () => ({ status: 429, body: { error: { code: 'too_many_dictations', retry_after: 42 } } }),
    status: { local: { available: true }, cloud: { available: false } }, deps: { media, confirm: () => assert.fail('no cloud offer') } });
  await click(findAll(control.node, hasCls('chat-voice-start'))[0]);
  await click(findAll(control.node, hasCls('chat-voice-stop'))[0]);
  assert.match(control.live.textContent, /42 s/);
  assert.ok(!control.live.textContent.includes('\n'));
});

test('TASK-CX5-005: the phone reply field dominates and voice notices stay one compact line', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../web/views/chat.css', import.meta.url), 'utf8');
  assert.match(css, /\.chat-reply-text \{[^}]*min-height: max\(var\(--target\), calc\(3lh/, 'starts at about three lines');
  assert.match(css, /\.chat-reply-text \{[^}]*max-height: 40dvh[^}]*overflow-y: auto/, 'grows to a viewport cap, then scrolls');
  assert.match(css, /\.chat-reply-row \.chat-reply-text \{ width: 100%; \}/, 'uses the row width');
  assert.match(css, /\.chat-voice-status \{[^}]*white-space: nowrap[^}]*text-overflow: ellipsis/, 'one short line');
  assert.match(css, /\.chat-reply-row \.chat-voice-status \{ position: absolute/, 'never takes a row from the field');
});

test('TASK-CS2-010: a recording that reaches its limit stops itself and is recognised; consent stays per utterance', async () => {
  let onLimit = null;
  const media = { async start(options) { onLimit = options.onLimit; return { async stop() { return new Int16Array([5, 6]); }, cancel() {} }; } };
  const states = [];
  const capture = createCapture({ media, recognize: async (s) => ({ ok: true, text: `n=${s.length}` }), onChange: (s, d) => states.push([s, d]) });
  await capture.start();
  assert.equal(typeof onLimit, 'function', 'the media is told how to stop at its limit');
  onLimit();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(states.map(([s]) => s), ['requesting', 'recording', 'recognizing', 'idle']);
  assert.equal(states.at(-1)[1].text, 'n=2', 'the bounded recording is recognised, not dropped');
  onLimit();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(states.length, 4, 'a late limit signal after the stop does nothing');
});

test('TASK-CS2-010: the browser media signals its length limit once the bound is reached', async () => {
  const { browserMedia, MAX_SECONDS, SAMPLE_RATE } = await import('../web/chat-voice.js');
  let node = null;
  class Context {
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createScriptProcessor() { node = { connect() {}, disconnect() {} }; return node; }
    get destination() { return {}; }
    async close() {}
  }
  const mediaDevices = { async getUserMedia() { return { getTracks: () => [] }; } };
  let limited = 0;
  const open = await browserMedia({ mediaDevices, AudioContext: Context }).start({ onLimit: () => { limited += 1; } });
  const chunk = new Float32Array(SAMPLE_RATE);
  for (let i = 0; i < MAX_SECONDS - 1; i += 1) node.onaudioprocess({ inputBuffer: { getChannelData: () => chunk } });
  assert.equal(limited, 0, 'below the limit nothing stops');
  node.onaudioprocess({ inputBuffer: { getChannelData: () => chunk } });
  assert.equal(limited, 1, 'the limit is signalled');
  node.onaudioprocess({ inputBuffer: { getChannelData: () => chunk } });
  assert.equal(limited, 1, 'past the limit nothing more is taken or signalled');
  assert.equal((await open.stop()).length, SAMPLE_RATE * MAX_SECONDS);
});
