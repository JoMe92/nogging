// Dictation into the Reply composer (console-chat-send-and-voice Decisions 3 and 4, TASK-CVS-003):
//
//   GET  /api/v1/planner/chat-voice/status    what is offered: the local recognizer's name, or why not;
//                                             a cloud provider only if the Product Owner enabled one
//   POST /api/v1/planner/chat-voice/consent   {step_up, provider}  -> {consent}  one-time cloud consent
//   POST /api/v1/planner/chat-voice/dictate   {step_up, audio, via, consent?}  -> {text}  one utterance
//
// A dictation needs what a send needs except the confirmation: the CSRF token, this Console's own
// origin, the enrolled device and the live step-up grant of this session (checked first, and the
// grant is taken before recognition and stays spent on success: one step-up, one dictated
// utterance; a failed recognition puts it back, within its TTL, for a retry). The answer is
// draft text only; nothing is sent to an agent, and
// neither audio nor text is logged, audited or kept. A cloud request needs an enabled provider and
// a one-time consent nonce the owner obtained for that provider, spent by this one utterance.
import { CSRF_HEADER, csrfMatches } from '../csrf.js';
import { secretsFor } from './actions.js';
import { identityOf } from './planner.js';
import { PlannerUnavailable, openPlannerState } from '../planner/store.js';
import { createOwners } from '../planner/owner.js';
import { chatSendFor } from './chat-send.js';
import { MAX_AUDIO_BYTES, createConsents, parseConsentBody, parseVoiceBody, readVoiceConfig, recognizeInCloud, recognizeLocally, voiceStatus } from '../chat-voice.js';

const PATH = /^\/api\/v1\/planner\/chat-voice\/(status|consent|dictate)$/;
const consentsByDeps = new WeakMap();
/** Single flight: one dictation at a time per Console, so recognizers cannot pile up. */
const busyDeps = new WeakSet();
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
    if (ctx.params.kind === 'consent') {
      const asked = parseConsentBody(ctx.body);
      if (!asked.ok) return refuse(asked.status, asked.code, asked.message);
      if (!chatSendFor(ctx.deps).stepUps.check(asked.stepUp, who).ok) return refuse(401, 'step_up_required', 'consent works only in the composer after a fresh step-up');
      if (!config.cloud) return refuse(403, 'cloud_disabled', 'cloud speech recognition is not enabled');
      if (asked.provider !== config.cloud.provider) return refuse(409, 'wrong_provider', 'the consent names another provider than the enabled one');
      return ctx.sendJson(200, { consent: consentsFor(ctx.deps).issue({ ...who, provider: config.cloud.provider }) }, { 'Cache-Control': 'no-store' });
    }
    const request = parseVoiceBody(ctx.body);
    if (!request.ok) return refuse(request.status, request.code, request.message);
    // The grant is checked and taken in one step below, after the single-flight guard.

    if (busyDeps.has(ctx.deps)) {
      request.audio.fill(0);
      return refuse(429, 'voice_busy', 'another dictation is being recognized; try again in a moment');
    }
    busyDeps.add(ctx.deps);
    // No check/consume gap (SPEC-fmt6x): the grant is taken out before any recognition or cloud
    // request, so neither a /consent nor a second request can use it while this utterance is in
    // flight, and no audio leaves the host on a grant already spent. A failure puts it back.
    const stepUps = chatSendFor(ctx.deps).stepUps;
    const taken = stepUps.take(request.stepUp, who);
    if (!taken.ok) {
      busyDeps.delete(ctx.deps);
      request.audio.fill(0);
      return refuse(401, 'step_up_required', 'dictation works only in the composer after a fresh step-up');
    }
    let succeeded = false;
    try {
      const answer = await dictate(ctx, config, request, who, refuse);
      succeeded = answer?.ok === true;
      return answer?.sent;
    } finally {
      if (!succeeded) stepUps.restore(taken.ticket);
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
  // Single use: the taken grant stays spent after this one successful utterance (SPEC-fmt6x).
  return { ok: true, sent: ctx.sendJson(200, { text: result.text }, { 'Cache-Control': 'no-store' }) };
}
