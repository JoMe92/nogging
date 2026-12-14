// Dictating a message into the Reply composer (console-chat-send-and-voice Decisions 3 and 4,
// TASK-CVS-003).
//
// Local first. The owner's phone captures one utterance only after an explicit Dictate action and
// hands it, as 16 kHz mono 16-bit PCM inside the step-up-protected composer, to this Console. The
// Console runs the operator's configured local German recognizer once per utterance (not a streaming
// recognizer: the whole recorded utterance is recognized after Stop): the audio is
// written to a private temporary directory (0700, the file 0600), the recognizer reads it, and the
// directory is removed in every outcome (completion, failure, timeout). The recognized text goes
// back to the browser as an editable draft; nothing here sends a message.
//
// The gate. A recognizer is offered only when its record in `<state>/voice.json` names a model
// file that already exists on this host (a model is never downloaded on microphone use) and a
// documented gate result on a representative German phrase set that meets VOICE_GATE: a word
// error rate and a real-time factor no worse than the gate. A candidate without such a record —
// Whisper small int8 among them, whose Pi 5 RTF was 1.27–3.06 — leaves voice `unavailable`.
// The gate figures are attested by the operator, not measured here: the Console checks that they
// meet VOICE_GATE and that the named report file exists, nothing more.
//
// Cloud. A cloud provider exists only when the Product Owner's enablement is recorded in the same
// file. Even then it is a per-utterance fallback: after the owner consents in the browser, the
// Console issues a one-time consent nonce (bound to the session, device, origin and provider, short
// lived) and the cloud request must carry it; the nonce is spent by that one request, so a consent
// can never be replayed for another utterance. Without it, no audio leaves this host.
import { randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { createRecognizerRunner } from './nogg-client.js';

export const VOICE_FILE = 'voice.json';
/** The documented acceptance gate: representative German phrases, CPU of the delivery host. */
export const VOICE_GATE = Object.freeze({ maxWer: 0.15, maxRtf: 0.75, minPhrases: 20 });
export const SAMPLE_RATE = 16_000;
export const MAX_SECONDS = 30;
export const MAX_AUDIO_BYTES = SAMPLE_RATE * 2 * MAX_SECONDS;
export const RECOGNIZE_TIMEOUT_MS = 20_000;
export const TEXT_MAX_BYTES = 4096;
export const CONSENT_TTL_MS = 60_000;
const CONSENT_MAX = 64;
const NONCE = /^[0-9a-f]{64}$/;
const NAME = /^[A-Za-z0-9][A-Za-z0-9 ._()+-]{0,63}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/**
 * The voice configuration of this Console: what is offered, and why not when it is not.
 * @param {string | null | undefined} stateDir
 * @returns {{local: null | {name: string, command: string, args: string[], model: string},
 *   localReason: string | null, cloud: null | {provider: string, endpoint: string}}}
 */
export function readVoiceConfig(stateDir) {
  const none = (reason) => ({ local: null, localReason: reason, cloud: null });
  if (typeof stateDir !== 'string' || !stateDir) return none('not_configured');
  let doc;
  try {
    doc = JSON.parse(readFileSync(join(stateDir, VOICE_FILE), 'utf8'));
  } catch (error) {
    return none(error?.code === 'ENOENT' ? 'not_configured' : 'bad_config');
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return none('bad_config');
  const local = checkLocal(doc.local);
  return { local: local.ok ? local.recognizer : null, localReason: local.ok ? null : local.reason, cloud: checkCloud(doc.cloud) };
}

/** A local recognizer record, accepted only with an existing model and a passed gate. */
export function checkLocal(record) {
  if (!record || typeof record !== 'object') return { ok: false, reason: 'not_configured' };
  const { name, command, args = [], model, language, gate } = record;
  if (typeof name !== 'string' || !NAME.test(name)) return { ok: false, reason: 'bad_config' };
  if (typeof command !== 'string' || !isAbsolute(command)) return { ok: false, reason: 'bad_config' };
  if (!Array.isArray(args) || args.some((arg) => typeof arg !== 'string')) return { ok: false, reason: 'bad_config' };
  if (language !== 'de') return { ok: false, reason: 'not_german' };
  if (!gatePassed(gate)) return { ok: false, reason: 'gate_not_passed' };
  if (typeof model !== 'string' || !isAbsolute(model) || !existsSync(model)) return { ok: false, reason: 'model_missing' };
  if (!existsSync(command) || !statSync(command).isFile()) return { ok: false, reason: 'runtime_missing' };
  return { ok: true, recognizer: { name, command, args: [...args], model } };
}

/** True when a recorded gate result meets VOICE_GATE on enough representative phrases. */
export function gatePassed(gate) {
  if (!gate || typeof gate !== 'object') return false;
  const { wer, rtf, phrases, report } = gate;
  return Number.isFinite(wer) && wer >= 0 && wer <= VOICE_GATE.maxWer
    && Number.isFinite(rtf) && rtf > 0 && rtf <= VOICE_GATE.maxRtf
    && Number.isInteger(phrases) && phrases >= VOICE_GATE.minPhrases
    && typeof report === 'string' && isAbsolute(report) && existsSync(report);
}

/** A cloud fallback only with the Product Owner's recorded enablement, a named provider and HTTPS. */
export function checkCloud(record) {
  if (!record || typeof record !== 'object' || record.enabled_by_product_owner !== true) return null;
  if (typeof record.provider !== 'string' || !NAME.test(record.provider)) return null;
  let url;
  try { url = new URL(record.endpoint); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  return { provider: record.provider, endpoint: url.href };
}

/** What the browser may know: whether each path is offered, never a command or a path. */
export function voiceStatus(config) {
  return {
    local: config.local ? { available: true, name: config.local.name } : { available: false, reason: config.localReason },
    cloud: config.cloud ? { available: true, provider: config.cloud.provider } : { available: false },
  };
}

/**
 * The fields of a dictation request, or a refusal.
 * @returns {{ok: true, stepUp: string, audio: Buffer, via: 'local' | 'cloud', consent: string | null}
 *         | {ok: false, status: number, code: string, message: string}}
 */
export function parseVoiceBody(body) {
  let doc;
  try { doc = JSON.parse(body ? body.toString('utf8') : ''); } catch { return bad('dictation takes a JSON object'); }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return bad('dictation takes a JSON object');
  const allowed = ['step_up', 'audio', 'via', 'consent'];
  if (Object.keys(doc).some((key) => !allowed.includes(key))) return bad(`dictation takes only ${allowed.join(', ')}`);
  if (doc.via !== 'local' && doc.via !== 'cloud') return bad('via is local or cloud');
  if (doc.via === 'local' && doc.consent !== undefined) return bad('local dictation takes no consent');
  if (typeof doc.audio !== 'string' || !doc.audio || doc.audio.length % 4 !== 0 || !BASE64.test(doc.audio)) {
    return bad('audio is base64 16 kHz mono 16-bit PCM');
  }
  const audio = Buffer.from(doc.audio, 'base64');
  if (audio.length > MAX_AUDIO_BYTES) return { ok: false, status: 413, code: 'too_long', message: `one utterance lasts at most ${MAX_SECONDS} s` };
  if (audio.length % 2 !== 0) return bad('audio is base64 16 kHz mono 16-bit PCM');
  return { ok: true, stepUp: typeof doc.step_up === 'string' ? doc.step_up : '', audio, via: doc.via,
    consent: typeof doc.consent === 'string' ? doc.consent : null };
}

function bad(message) {
  return { ok: false, status: 400, code: 'bad_request', message };
}

/** A 16 kHz mono 16-bit WAV of raw PCM. */
export function wavOf(pcm) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + pcm.length, 4); header.write('WAVE', 8);
  header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24); header.writeUInt32LE(SAMPLE_RATE * 2, 28); header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** Recognized text made safe for a draft: one bounded line set, no control or invisible characters. */
export function draftText(raw) {
  // eslint-disable-next-line no-control-regex
  let text = String(raw ?? '').replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u2028\u2029]|\p{Cf}/gu, ' ').replace(/[ ]{2,}/g, ' ').trim();
  while (Buffer.byteLength(text, 'utf8') > TEXT_MAX_BYTES) text = text.slice(0, -1);
  return text;
}

/**
 * Run the local recognizer once on one utterance. The temporary directory is gone when this returns.
 * @param {{command: string, args: string[], model: string}} recognizer
 * @param {Buffer} pcm
 * @param {{run?: Function, tmp?: string, timeoutMs?: number}} [options]
 * @returns {Promise<{ok: true, text: string} | {ok: false, code: string}>}
 */
export async function recognizeLocally(recognizer, pcm, { run = createRecognizerRunner(), tmp = tmpdir(), timeoutMs = RECOGNIZE_TIMEOUT_MS } = {}) {
  const dir = mkdtempSync(join(tmp, 'nogg-voice-'));
  try {
    const file = join(dir, 'utterance.wav');
    writeFileSync(file, wavOf(pcm), { mode: 0o600, flag: 'wx' });
    const args = recognizer.args.map((arg) => arg.replaceAll('{model}', recognizer.model).replaceAll('{audio}', file));
    if (!recognizer.args.some((arg) => arg.includes('{audio}'))) args.push(file);
    let out;
    try {
      out = await run(recognizer.command, args, { timeoutMs });
    } catch {
      return { ok: false, code: 'recognition_failed' };
    }
    const text = draftText(out);
    return text ? { ok: true, text } : { ok: false, code: 'nothing_recognized' };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Send one consented utterance to the enabled cloud provider. The caller has checked the consent.
 * @returns {Promise<{ok: true, text: string} | {ok: false, code: string}>}
 */
export async function recognizeInCloud(cloud, pcm, { fetch = globalThis.fetch, timeoutMs = RECOGNIZE_TIMEOUT_MS } = {}) {
  try {
    const answer = await fetch(cloud.endpoint, { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wavOf(pcm),
      redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    if (answer.status !== 200) return { ok: false, code: 'recognition_failed' };
    const doc = await answer.json();
    const text = draftText(doc?.text);
    return text ? { ok: true, text } : { ok: false, code: 'nothing_recognized' };
  } catch {
    return { ok: false, code: 'recognition_failed' };
  }
}

/**
 * One-time cloud consents of one Console process: one nonce per consented utterance.
 * @param {{now?: () => number, ttlMs?: number}} [options]
 */
export function createConsents({ now = Date.now, ttlMs = CONSENT_TTL_MS } = {}) {
  /** @type {Map<string, {binding: string, expiresAt: number}>} */
  const nonces = new Map();
  const key = ({ sessionId, device, origin, provider }) => JSON.stringify([String(sessionId ?? ''), String(device ?? ''),
    String(origin ?? ''), String(provider ?? '')]);
  return {
    issue(who) {
      const at = now();
      for (const [id, entry] of nonces) if (entry.expiresAt <= at) nonces.delete(id);
      while (nonces.size >= CONSENT_MAX) nonces.delete(nonces.keys().next().value);
      const id = randomBytes(32).toString('hex');
      nonces.set(id, { binding: key(who), expiresAt: at + ttlMs });
      return id;
    },
    /** Spend a nonce: a presented, known nonce is gone afterwards, whatever the outcome. */
    consume(id, who) {
      if (typeof id !== 'string' || !NONCE.test(id)) return false;
      const entry = nonces.get(id);
      nonces.delete(id);
      return Boolean(entry) && entry.expiresAt > now() && entry.binding === key(who);
    },
    get size() { return nonces.size; },
  };
}

/** The fields of a consent request, or a refusal. */
export function parseConsentBody(body) {
  let doc;
  try { doc = JSON.parse(body ? body.toString('utf8') : ''); } catch { return bad('a consent takes a JSON object'); }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return bad('a consent takes a JSON object');
  if (Object.keys(doc).some((k) => !['step_up', 'provider'].includes(k))) return bad('a consent takes only step_up, provider');
  if (typeof doc.provider !== 'string' || !doc.provider) return bad('a consent names the provider');
  return { ok: true, stepUp: typeof doc.step_up === 'string' ? doc.step_up : '', provider: doc.provider };
}

/**
 * Remove the voice temporary directories a crashed Console left behind (raw audio must not
 * outlive its utterance). Only this user's `nogg-voice-*` directories older than `minAgeMs` go, so
 * a dictation of another Console process running right now is left alone.
 * @returns {number} how many directories were removed
 */
export function sweepVoiceTemp({ tmp = tmpdir(), now = Date.now, minAgeMs = 2 * RECOGNIZE_TIMEOUT_MS } = {}) {
  let removed = 0;
  let names;
  try { names = readdirSync(tmp); } catch { return 0; }
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  for (const name of names) {
    if (!name.startsWith('nogg-voice-')) continue;
    const path = join(tmp, name);
    try {
      const info = lstatSync(path);
      if (!info.isDirectory() || (uid !== null && info.uid !== uid) || now() - info.mtimeMs < minAgeMs) continue;
      rmSync(path, { recursive: true, force: true });
      removed += 1;
    } catch { /* gone meanwhile or not ours */ }
  }
  return removed;
}
