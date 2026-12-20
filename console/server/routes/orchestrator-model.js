// The orchestrator model switch (console-chat-images-and-model-switch Decision 2, TASK-CIM-004):
//
//   GET  /api/v1/planner/orchestrator-model   the current choice, its model and effort, and the allowed choices
//   POST /api/v1/planner/orchestrator-model   {idempotency_key, choice, confirmed: true}: the `orchestrator.model` action
//
// They live under the planner path so that the enrolled device's owner cookie (Path=/api/v1/planner)
// reaches them. server.js has checked the Host, the Origin (required on a POST), the JSON content type,
// the body size and the login session. A switch then needs, in this order: the CSRF token, the same
// Origin, an enrolled device, and the action's body with `confirmed: true`. A repeated idempotency key of
// the same session returns the first answer and switches nothing; one switch runs at a time. The choice
// reaches nogg only inside the single-use grant. One audit line records the old and the new choice and
// the outcome.
import { randomBytes } from 'node:crypto';
import { CSRF_HEADER, csrfMatches } from '../csrf.js';
import { secretsFor } from './actions.js';
import { identityOf } from './planner.js';
import { PlannerUnavailable, openPlannerState } from '../planner/store.js';
import { createOwners } from '../planner/owner.js';
import { parseActionBody, sessionHash } from '../actions.js';
import { appendModelAudit, orchestratorModelHandler } from '../actions/orchestrator-model.js';
import { deviceHash } from '../chat-send.js';

const PATH = '/api/v1/planner/orchestrator-model';
export const SWITCH_KEEP_MS = 10 * 60_000;
/** At most this many remembered keys; the oldest go first. */
export const SWITCH_KEEP_MAX = 100;
const parts = new WeakMap();

function partsOf(deps) {
  if (!parts.has(deps)) {
    parts.set(deps, {
      handler: deps.nogg && deps.stateDir ? orchestratorModelHandler({ nogg: deps.nogg, stateDir: deps.stateDir, now: deps.now }) : null,
      keys: new Map(),
      running: false,
    });
  }
  return parts.get(deps);
}

/** The status of a finished switch: refusals of nogg are 409, a failure to reach a verdict 502. */
const statusOf = (outcome) => (outcome.state === 'done' ? 200 : outcome.state === 'refused' ? 409 : 502);

export default {
  name: 'orchestrator-model',
  auth: true,
  methods: ['GET', 'HEAD', 'POST'],
  match(pathname) {
    return pathname === PATH ? {} : null;
  },
  /** @param {import('../server.js').RouteContext} ctx */
  async handle(ctx) {
    const send = (status, body) => ctx.sendJson(status, body, { 'Cache-Control': 'no-store' });
    const refuse = (status, code, message) => send(status, { error: { code, message } });
    if (ctx.req.method !== 'POST') {
      if (!ctx.deps.nogg) return refuse(503, 'model_unavailable', 'this Console cannot read the orchestrator model');
      try {
        const model = await ctx.deps.nogg.call('orchestrator-model');
        // nogg's table error is free text that can name host paths: only whether it failed passes on.
        if (model && typeof model === 'object' && !Array.isArray(model) && 'rows_error' in model) {
          const { rows_error: rowsError, ...rest } = model;
          return send(200, { model: { ...rest, rows_failed: typeof rowsError === 'string' && rowsError !== '' } });
        }
        return send(200, { model });
      } catch (error) {
        return refuse(502, typeof error?.code === 'string' ? error.code : 'source_error', 'the orchestrator model cannot be read');
      }
    }
    if (typeof ctx.deps.stateDir !== 'string' || !ctx.deps.stateDir) {
      return refuse(503, 'model_unavailable', 'this Console was started without its state directory');
    }
    if (!csrfMatches(secretsFor(ctx.deps)?.current() ?? null, ctx.session?.id, ctx.req.headers[CSRF_HEADER])) {
      return refuse(403, 'csrf_required', 'a model switch needs this session\'s X-Nogg-Csrf token');
    }
    const origin = ctx.req.headers.origin;
    const own = `${ctx.secureCookie ? 'https:' : 'http:'}//${ctx.req.headers.host}`;
    if (typeof origin !== 'string' || origin !== own) return refuse(403, 'wrong_origin', 'a model switch needs a request from this Console\'s own origin');
    let identity;
    try {
      const owners = createOwners(openPlannerState({ stateDir: ctx.deps.stateDir, root: ctx.deps.root }), { now: ctx.deps.now ?? Date.now });
      const found = identityOf(owners, ctx.req.headers.cookie);
      identity = found.ambiguous ? null : found.identity;
    } catch (error) {
      if (error instanceof PlannerUnavailable) return refuse(503, error.code, error.message);
      return refuse(503, 'model_unavailable', 'the enrolled devices cannot be read');
    }
    if (!identity) return refuse(403, 'owner_required', 'only an enrolled device switches the orchestrator model');
    const request = parseActionBody(ctx.body, 'orchestrator.model');
    if (!request.ok) return refuse(request.status ?? 400, request.code, request.message);
    const state = partsOf(ctx.deps);
    if (!state.handler) return refuse(503, 'model_unavailable', 'this Console cannot switch the orchestrator model');
    const now = (ctx.deps.now ?? Date.now)();
    for (const [key, entry] of state.keys) if (now - entry.at >= SWITCH_KEEP_MS) state.keys.delete(key);
    while (state.keys.size >= SWITCH_KEEP_MAX) state.keys.delete(state.keys.keys().next().value);
    const hash = sessionHash(ctx.session.id);
    const scope = `${hash}\0${request.key}`;
    const prior = state.keys.get(scope);
    if (prior) {
      if (prior.choice !== request.params.choice) return refuse(409, 'idempotency_conflict', 'this idempotency key was used for another choice');
      const answer = await prior.done;
      return send(answer.status, answer.status === 200 ? { ...answer.body, repeat: true } : answer.body);
    }
    if (state.running) return refuse(429, 'busy', 'a model switch is still running; wait for it to end');
    // The attempt is on record before anything runs: without it, nogg is not called.
    try {
      appendModelAudit(ctx.deps.stateDir, { sessionHash: hash, device: deviceHash(identity.device), from: null,
        to: request.params.choice, outcome: 'attempt' }, { now: ctx.deps.now ?? Date.now });
    } catch {
      return refuse(503, 'audit_unavailable', 'the audit file cannot be written, so nothing was switched');
    }
    state.running = true;
    const done = (async () => {
      const outcome = await state.handler({ params: request.params, actionId: randomBytes(16).toString('hex'), sessionHash: hash });
      const result = outcome.state === 'done' ? outcome.result : null;
      // nogg names the choice it compared against; a refusal leaves it unknown here.
      const from = typeof result?.from === 'string' ? result.from : null;
      try {
        appendModelAudit(ctx.deps.stateDir, { sessionHash: hash, device: deviceHash(identity.device), from,
          to: request.params.choice, outcome: result?.outcome ?? outcome.code }, { now: ctx.deps.now ?? Date.now });
      } catch {
        // the act is done or refused either way; a lost line is reported, never hidden
        return { status: 500, body: { error: { code: 'audit_unavailable', message: 'the switch ran, but its audit line could not be written' } } };
      }
      if (outcome.state === 'done') return { status: 200, body: { result, message: outcome.message, repeat: false } };
      return { status: statusOf(outcome), body: { error: { code: outcome.code, message: outcome.message, reason: outcome.reason ?? 'failed' } } };
    })().finally(() => { state.running = false; });
    state.keys.set(scope, { at: now, choice: request.params.choice, done });
    const answer = await done;
    return send(answer.status, answer.body);
  },
};
