// Dictation into the Reply composer (console-chat-send-and-voice Decisions 3 and 4, TASK-CVS-003):
//
//   GET  /api/v1/planner/chat-voice/status    what is offered: the local recognizer's name, or why not;
//                                             a cloud provider only if the Product Owner enabled one
//   POST /api/v1/planner/chat-voice/consent   {provider}  -> {consent}  one-time cloud consent
//   POST /api/v1/planner/chat-voice/dictate   {audio, via, consent?}  -> {text}  one utterance
//
// A dictation needs what a send needs except the confirmation (console-chat-voice-direct, TASK-CVD-001):
// the logged-in session, the CSRF token, this Console's own origin and the unambiguous owner cookie
// of an enrolled, non-revoked device; all are checked before any recognizer runs. No terminal
// step-up: an enrolled, logged-in phone dictates directly. The answer is
// draft text only; nothing is sent to an agent, and
// neither audio nor text is logged, audited or kept. A cloud request needs an enabled provider and
// a one-time consent nonce the owner obtained for that provider, spent by this one utterance.
import { createHash } from 'node:crypto';
import { CSRF_HEADER, csrfMatches } from '../csrf.js';
import { secretsFor } from './actions.js';
import { identityOf } from './planner.js';
import { PlannerUnavailable, openPlannerState } from '../planner/store.js';
import { createOwners } from '../planner/owner.js';
import { createFailureLimiter } from '../login-codes.js';
import { MAX_AUDIO_BYTES, createConsents, parseConsentBody, parseVoiceBody, readVoiceConfig, recognizeInCloud, recognizeLocally, voiceStatus } from '../chat-voice.js';

const PATH = /^\/api\/v1\/planner\/chat-voice\/(status|consent|dictate)$/;
const consentsByDeps = new WeakMap();
/** Single flight: one dictation at a time per Console, so recognizers cannot pile up. */
const busyDeps = new WeakSet();
/** TASK-AIP-001: at most 10 dictations and 10 consents per login session, 30 each per Console, in 60 s. */
export const VOICE_RATE = { max: 10, globalMax: 30, windowMs: 60_000 };
const limitersByDeps = new WeakMap();
function limiterFor(deps, kind) {
  if (!limitersByDeps.has(deps)) limitersByDeps.set(deps, new Map());
  const mine = limitersByDeps.get(deps);
  if (!mine.has(kind)) mine.set(kind, deps.voiceLimiters?.[kind] ?? createFailureLimiter({ ...VOICE_RATE, now: deps.now ?? Date.now }));
  return mine.get(kind);
}
function consentsFor(deps) {
  if (!consentsByDeps.has(deps)) consentsByDeps.set(deps, deps.voiceConsents ?? createConsents({ now: deps.now ?? Date.now }));
  return consentsByDeps.get(deps);
}

export default {
  name: 'chat-voice',
  auth: true,
  methods: ['GET', 'POST'],
  // base64 of the longest utterance, with room for the JSON around it
  maxBodyBytes: Math.ceil(MAX_AUDIO_BYTES / 3) * 4 + 1024,
  match(pathname) {
    const found = PATH.exec(pathname);
    return found ? { kind: found[1] } : null;
  },
  /** @param {import('../server.js').RouteContext} ctx */
  async handle(ctx) {
    const refuse = (status, code, message) => ctx.sendJson(status, { error: { code, message } }, { 'Cache-Control': 'no-store' });
    const method = ctx.req.method;
    if ((ctx.params.kind === 'status') !== (method === 'GET' || method === 'HEAD')) {
      return refuse(405, 'method_not_allowed', `${method} is not allowed here`);
    }
    const config = (ctx.deps.voiceConfig ?? readVoiceConfig)(ctx.deps.stateDir);
    if (ctx.params.kind === 'status') return ctx.sendJson(200, voiceStatus(config), { 'Cache-Control': 'no-store' });

    if (typeof ctx.deps.stateDir !== 'string' || !ctx.deps.stateDir) return refuse(503, 'voice_unavailable', 'this Console was started without its state directory');
    if (!csrfMatches(secretsFor(ctx.deps)?.current() ?? null, ctx.session?.id, ctx.req.headers[CSRF_HEADER])) {
      return refuse(403, 'csrf_required', 'dictation needs this session\'s X-Nogg-Csrf token');
    }
    const origin = ctx.req.headers.origin;
    if (typeof origin !== 'string' || origin !== `${ctx.secureCookie ? 'https:' : 'http:'}//${ctx.req.headers.host}`) {
      return refuse(403, 'wrong_origin', 'dictation needs a request from this Console\'s own origin');
    }
    let identity;
    try {
      const owners = createOwners(openPlannerState({ stateDir: ctx.deps.stateDir, root: ctx.deps.root }), { now: ctx.deps.now ?? Date.now });
      const found = identityOf(owners, ctx.req.headers.cookie);
      identity = found.ambiguous ? null : found.identity;
    } catch (error) {
      if (error instanceof PlannerUnavailable) return refuse(503, error.code, error.message);
      return refuse(503, 'voice_unavailable', 'the enrolled devices cannot be read');
    }
    if (!identity) return refuse(403, 'owner_required', 'only an enrolled device dictates; enrol or pair this device first');
    const who = { sessionId: ctx.session.id, device: identity.device, origin };
    // Counted only once login, CSRF, origin and device passed; a refused request is not counted.
    const limiter = limiterFor(ctx.deps, ctx.params.kind);
    const key = createHash('sha256').update(String(ctx.session.id)).digest('hex');
    const wait = limiter.retryAfter(key);
    if (wait > 0) {
      const seconds = Math.max(1, Math.ceil(wait / 1000));
      return ctx.sendJson(429, { error: { code: 'too_many_dictations', message: `too many dictation requests; try again in ${seconds} s`, retry_after: seconds } },
        { 'Cache-Control': 'no-store', 'Retry-After': String(seconds) });
    }
    limiter.fail(key);
    if (ctx.params.kind === 'consent') {
      const asked = parseConsentBody(ctx.body);
      if (!asked.ok) return refuse(asked.status, asked.code, asked.message);
      if (!config.cloud) return refuse(403, 'cloud_disabled', 'cloud speech recognition is not enabled');
      if (asked.provider !== config.cloud.provider) return refuse(409, 'wrong_provider', 'the consent names another provider than the enabled one');
      return ctx.sendJson(200, { consent: consentsFor(ctx.deps).issue({ ...who, provider: config.cloud.provider }) }, { 'Cache-Control': 'no-store' });
    }
    const request = parseVoiceBody(ctx.body);
    if (!request.ok) return refuse(request.status, request.code, request.message);
    if (busyDeps.has(ctx.deps)) {
      request.audio.fill(0);
      return refuse(429, 'voice_busy', 'another dictation is being recognized; try again in a moment');
    }
    busyDeps.add(ctx.deps);
    try {
      return (await dictate(ctx, config, request, who, refuse))?.sent;
    } finally {
      busyDeps.delete(ctx.deps);
      request.audio.fill(0);
    }
  },
};

async function dictate(ctx, config, request, who, refuse0) {
  const refuse = (...args) => ({ ok: false, sent: refuse0(...args) });
  let result;
  if (request.via === 'local') {
    if (!config.local) return refuse(503, 'local_unavailable', `no accepted local German recognizer is configured (${config.localReason})`);
    result = await (ctx.deps.recognizeLocally ?? recognizeLocally)(config.local, request.audio);
  } else {
    if (!config.cloud) return refuse(403, 'cloud_disabled', 'cloud speech recognition is not enabled; no audio was sent');
    if (!consentsFor(ctx.deps).consume(request.consent, { ...who, provider: config.cloud.provider })) {
      return refuse(403, 'consent_required', `consent to send this utterance to ${config.cloud.provider} first; no audio was sent`);
    }
    result = await (ctx.deps.recognizeInCloud ?? recognizeInCloud)(config.cloud, request.audio);
  }
  request.audio.fill(0);
  if (!result.ok) {
    return refuse(result.code === 'nothing_recognized' ? 422 : 502, result.code,
      result.code === 'nothing_recognized' ? 'no words were recognized; try again or type' : 'recognition failed; try again or type');
  }
  return { ok: true, sent: ctx.sendJson(200, { text: result.text }, { 'Cache-Control': 'no-store' }) };
}
