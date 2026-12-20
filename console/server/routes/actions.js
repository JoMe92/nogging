// The named actions (console-tickets Decision 4):
//   POST /api/v1/actions/<name>  start an action; 202 with the action and its id
//   GET  /api/v1/actions/<id>    the action's state: running, done, refused or failed
// server.js has checked the Host, the Origin (required on a POST), the JSON content type, the
// body size and the session before this handler runs. Here the CSRF token is checked first,
// then the name, then the body; nothing starts on any refusal.
import { createSecretSource } from '../secret.js';
import { CSRF_HEADER, csrfMatches } from '../csrf.js';
import { SWEEP_INTERVAL_MS, sweepGrants } from '../grants.js';
import {
  ACTION_ID, ACTION_NAME, createActions, defaultHandlers, parseActionBody, sessionHash, stateAudit,
} from '../actions.js';
import { planHandler } from '../actions/plan.js';
import { releaseHandler } from '../actions/release.js';
import { createHandler } from '../actions/create.js';
import { moveHandler } from '../actions/move.js';
import { orderHandler } from '../actions/order.js';
import { sourcesOf } from '../tickets-source.js';
import { reviewHandler } from '../actions/review.js';
import { reworkHandler } from '../actions/rework.js';
import { settingsHandler } from '../actions/settings.js';
import { roadmapHandler } from '../actions/roadmap.js';
import { queueHandler } from '../actions/queue.js';
import { automationHandler } from '../actions/automation.js';
import { answerHandler } from '../actions/answer.js';
import { interveneHandler } from '../actions/intervene.js';
import { sessionStartHandler } from '../actions/session-start.js';
import { sessionStopHandler } from '../actions/session-stop.js';

/** The actions only an enrolled device posts, on its planner path (routes/session-control.js). */
export const OWNER_ACTIONS = Object.freeze(['session.start', 'session.stop']);

const PREFIX = '/api/v1/actions/';
const runners = new WeakMap();
const secretSources = new WeakMap();

/** The secret source of a Console's state directory, made once per server. */
export function secretsFor(deps) {
  if (deps.secrets) return deps.secrets;
  if (typeof deps.stateDir !== 'string' || !deps.stateDir) return null;
  if (!secretSources.has(deps)) secretSources.set(deps, createSecretSource(deps.stateDir));
  return secretSources.get(deps);
}

/** The action runner of one server: `deps.actions` when a test hands one in, else the real one. */
export function actionsFor(deps) {
  if (deps.actions) return deps.actions;
  if (typeof deps.stateDir !== 'string' || !deps.stateDir || !deps.nogg) return null;
  if (!runners.has(deps)) {
    const handlers = defaultHandlers({ nogg: deps.nogg, stateDir: deps.stateDir });
    handlers.set('ticket.plan', planHandler({ nogg: deps.nogg, stateDir: deps.stateDir }));
    handlers.set('ticket.release', releaseHandler({ nogg: deps.nogg, stateDir: deps.stateDir }));
    handlers.set('ticket.create', createHandler({ nogg: deps.nogg, stateDir: deps.stateDir }));
    // A move or an order reads the board once when it ends, so the browser sees it at once.
    const refreshBoard = () => sourcesOf(deps).tickets?.refreshNow?.();
    handlers.set('ticket.move', moveHandler({ nogg: deps.nogg, stateDir: deps.stateDir, refreshBoard }));
    handlers.set('ticket.order', orderHandler({ nogg: deps.nogg, stateDir: deps.stateDir, refreshBoard }));
    handlers.set('ticket.accept', reviewHandler('accept', { nogg: deps.nogg, stateDir: deps.stateDir }));
    handlers.set('ticket.reject', reviewHandler('reject', { nogg: deps.nogg, stateDir: deps.stateDir }));
    handlers.set('ticket.rework', reworkHandler({ nogg: deps.nogg, stateDir: deps.stateDir }));
    handlers.set('ticket.settings', settingsHandler({ nogg: deps.nogg, stateDir: deps.stateDir }));
    // A move on the Roadmap reads the roadmap once when it ends, so the browser sees the new order at once.
    const refreshRoadmap = () => sourcesOf(deps).roadmap?.refreshNow?.();
    handlers.set('ticket.roadmap', roadmapHandler({ nogg: deps.nogg, stateDir: deps.stateDir, refreshRoadmap }));
    handlers.set('ticket.queue', queueHandler({ nogg: deps.nogg, stateDir: deps.stateDir, refreshRoadmap }));
    handlers.set('ticket.automation', automationHandler({ nogg: deps.nogg, stateDir: deps.stateDir, refreshRoadmap }));
    handlers.set('ticket.answer', answerHandler({ nogg: deps.nogg, stateDir: deps.stateDir }));
    handlers.set('session.intervene', interveneHandler({ nogg: deps.nogg, stateDir: deps.stateDir }));
    handlers.set('session.start', sessionStartHandler({ nogg: deps.nogg, stateDir: deps.stateDir }));
    handlers.set('session.stop', sessionStopHandler({ nogg: deps.nogg, stateDir: deps.stateDir }));
    runners.set(deps, createActions({
      handlers,
      audit: stateAudit(deps.stateDir),
    }));
  }
  return runners.get(deps);
}

export default {
  name: 'actions',
  auth: true,
  methods: ['GET', 'HEAD', 'POST'],
  match(pathname) {
    if (!pathname.startsWith(PREFIX)) return null;
    const rest = pathname.slice(PREFIX.length);
    if (ACTION_ID.test(rest)) return { id: rest };
    if (rest.length <= 64 && ACTION_NAME.test(rest)) return { name: rest };
    return null;
  },
  /** Sweep expired grants when the server starts and every ten minutes. */
  start(deps) {
    if (typeof deps.stateDir !== 'string' || !deps.stateDir) return () => {};
    const sweep = () => sweepGrants(deps.stateDir);
    sweep();
    const timer = setInterval(sweep, SWEEP_INTERVAL_MS);
    timer.unref();
    return () => clearInterval(timer);
  },
  /** @param {import('../server.js').RouteContext} ctx */
  handle(ctx) {
    const runner = actionsFor(ctx.deps);
    if (!runner) {
      ctx.sendJson(503, { error: { code: 'actions_unavailable', message: 'this Console was started without its state directory' } });
      return;
    }
    const { name, id } = ctx.params;
    if (ctx.req.method !== 'POST') {
      const action = id ? runner.get(id) : null;
      if (!action) {
        ctx.sendJson(404, { error: { code: 'unknown_action', message: 'there is no action with that id' } });
        return;
      }
      ctx.sendJson(200, { action });
      return;
    }
    if (!name) {
      ctx.sendJson(405, { error: { code: 'method_not_allowed', message: 'an action is started by its name' } }, { Allow: 'GET, HEAD' });
      return;
    }
    if (OWNER_ACTIONS.includes(name)) {
      ctx.sendJson(403, { error: { code: 'owner_route', message: 'this action is posted from an enrolled device\'s planner path' } });
      return;
    }
    if (!csrfMatches(secretsFor(ctx.deps)?.current() ?? null, ctx.session?.id, ctx.req.headers[CSRF_HEADER])) {
      ctx.sendJson(403, { error: { code: 'csrf_required', message: 'an action needs this session\'s X-Nogg-Csrf token' } });
      return;
    }
    const request = parseActionBody(ctx.body, name);
    if (!request.ok) {
      ctx.sendJson(request.status ?? 400, { error: { code: request.code, message: request.message } });
      return;
    }
    const outcome = runner.submit({
      name, ticket: request.ticket, key: request.key, planCommit: request.planCommit, params: request.params,
      sessionHash: sessionHash(ctx.session.id),
    });
    if (outcome.error) {
      ctx.sendJson(outcome.status, { error: outcome.error });
      return;
    }
    ctx.sendJson(outcome.status, { action: outcome.action });
  },
};
