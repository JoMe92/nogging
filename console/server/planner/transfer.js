// Hand one approved revision to the formal planner exactly once (console-product-workspace
// TASK-NCW-020, design §2 and §5). The owner confirms the Prepare preview they reviewed; this module
// checks that confirmation against a preview the server built again, persists a transfer receipt
// under the owner's private planner state *before* any side effect, and only then runs
// `nogg ticket transfer` with a single-use grant bound to the receipt, the preview digest, the
// project and the target. nogg makes or finds the one human ticket and hands it to the established
// ticket planner; this module starts no process of its own and never takes the planning lock.
//
// Exactly once: a receipt is keyed by owner, draft, digest and target, so a double submission (two
// presses, two tabs, another request id) finds the same receipt, and nogg finds the receipt's
// ticket again. A request id names one receipt; reusing it for another preview is a conflict. A
// lost answer leaves the receipt `unknown` until a retry reconciles it; a held planning lock
// leaves it `waiting_for_lock` with the owner of the lock. Both retry the same receipt. Only a
// refusal that no retry can change (PERMANENT) ends a receipt; any other refusal leaves it
// `not_started`, and a repeat of the confirmation runs it again.
import { DraftRefused, REQUEST_ID, cleanTitle } from './drafts.js';
import {
  OPAQUE_ID, PlannerUnavailable, createDoc, lookupOf, newId, namesIn, readDoc, withFileLock, writeDoc,
} from './store.js';
import { removeGrant, writeGrant } from '../grants.js';
import { cleanHidden } from '../../web/hidden-chars.js';

export const GRANT_ACTION = 'ticket.transfer';
export const DIGEST = /^[0-9a-f]{64}$/;
export const NEW_TARGET = 'new';
import { BEAD_ID as TICKET_TARGET } from '../../web/bead-id.js';
export { TICKET_TARGET };
export const BRIEF_MAX_BYTES = 8 * 1024;
export const LIST_LIMIT = 20;
/** The states of a receipt. Only the last two are final; the others can be retried. */
export const STATES = Object.freeze(['requested', 'unknown', 'waiting_for_lock', 'not_started', 'planning', 'refused']);
const RETRYABLE = new Set(['requested', 'unknown', 'waiting_for_lock', 'not_started']);
/** Client codes without a verdict from nogg: the act may or may not have happened. */
/** Refusals no retry of the same receipt can change: the preview or the target must change first. */
export const PERMANENT = Object.freeze(['digest_mismatch', 'target_mismatch', 'project_mismatch', 'bad_field', 'ticket_linked',
  'ticket_closed', 'not_a_ticket', 'unknown_ticket']);
const NO_VERDICT = new Set(['timeout', 'spawn_failed', 'bad_output', 'output_too_large', 'api_version_mismatch', 'exited',
  'internal', 'grant_unavailable', 'unreachable']);
// One run per receipt in this Console process: a second press while nogg runs joins the first.
const inflight = new Map();

export class TransferRefused extends DraftRefused {}

const refuse = (status, code, message, extra = {}) => { throw new TransferRefused(status, code, message, extra); };
const text = (value, max) => (typeof value === 'string' ? cleanHidden(value, { keepNewline: true, keepTab: true, replace: ' ' }).slice(0, max) : null);

/**
 * The brief that leaves the private chat: the preview's exact shared text, its tasks, dependency
 * edges and public references, nothing else. It is what the owner saw, so it is never rewritten.
 */
export function briefOf(preview) {
  const parts = [preview.shared_text];
  if (preview.tasks?.length) {
    parts.push(`## tasks\n${preview.tasks.map((task) => `- ${task.id}: ${task.title}${task.size ? ` [${task.size}]` : ''}`).join('\n')}`);
  }
  if (preview.dependencies?.length) {
    parts.push(`## dependencies\n${preview.dependencies.map((edge) => `- ${edge.task} after ${edge.prerequisite}`).join('\n')}`);
  }
  if (preview.references?.length) {
    parts.push(`## references\n${preview.references.map((ref) => `- ${ref.title}: ${ref.url}`).join('\n')}`);
  }
  return parts.filter((part) => typeof part === 'string' && part.trim()).join('\n\n');
}

/** The public shape of a receipt: never the brief's grant, never a path. */
export function receiptView(doc) {
  return {
    receipt: doc.id, draft: doc.draft, digest: doc.digest, target: doc.target, state: doc.state,
    ticket: doc.ticket ?? null, ticket_outcome: doc.ticket_outcome ?? null, session: doc.session ?? null,
    lock_owner: doc.lock_owner ?? null, retry: doc.retry ?? null, code: doc.code ?? null, message: doc.message ?? null,
    attempts: doc.attempts, retryable: RETRYABLE.has(doc.state), created_at: doc.created_at, updated_at: doc.updated_at,
  };
}

/**
 * Check a confirmation against the preview the server built. Every refusal names the fresh
 * preview step: nothing the browser sent can widen what is shared or where it goes.
 */
export function checkConfirmation(body, preview, project) {
  if (!body || typeof body !== 'object') refuse(400, 'bad_request', 'a transfer takes a JSON object');
  const extra = Object.keys(body).filter((key) => !['request', 'digest', 'project', 'target', 'consent'].includes(key));
  if (extra.length) refuse(400, 'bad_request', 'a transfer takes only request, digest, project, target and consent');
  if (body.consent !== true) refuse(400, 'consent_required', 'confirm that this exact brief may leave the private chat');
  if (typeof body.request !== 'string' || !REQUEST_ID.test(body.request)) refuse(400, 'bad_request', 'a transfer names its request id');
  if (typeof body.digest !== 'string' || !DIGEST.test(body.digest)) refuse(400, 'bad_request', 'a transfer names the preview digest');
  const target = body.target;
  if (typeof target !== 'string' || (target !== NEW_TARGET && !TICKET_TARGET.test(target))) {
    refuse(400, 'bad_request', 'a target is `new` or a ticket id');
  }
  if (body.project !== project) refuse(409, 'project_mismatch', 'this preview was made for another project; prepare it here');
  if (preview.blocked) refuse(409, 'scope_blocked', 'the preview has open issues; resolve them before handing it over', { warnings: preview.warnings });
  if (body.digest !== preview.digest) {
    refuse(409, 'digest_mismatch', 'the plan changed since you reviewed it; review the fresh preview', { digest: preview.digest });
  }
  if (target !== (preview.existing_ticket_id ?? NEW_TARGET)) {
    refuse(409, 'target_mismatch', 'the preview was made for another target; review it again');
  }
  return { request: body.request, digest: body.digest, target };
}

/**
 * The transfers of one opened planner state.
 * @param {ReturnType<typeof import('./store.js').openPlannerState>} state
 * @param {{nogg: {ticket: Function}, stateDir: string, now?: () => number, grants?: {write: Function, remove: Function}}} deps
 */
export function createTransfers(state, { nogg, stateDir, now = Date.now, grants = { write: writeGrant, remove: removeGrant } }) {
  const stamp = () => new Date(now()).toISOString();
  const dir = (owner, ...rest) => state.path('owners', owner, 'transfers', ...rest);
  const receiptPath = (owner, id) => dir(owner, `${id}.json`);
  const keyPath = (owner, draft, digest, target) => dir(owner, 'keys', `${lookupOf(state.project, `${owner}\0${draft}\0${digest}\0${target}`)}.json`);
  const requestPath = (owner, request) => dir(owner, 'requests', `${lookupOf(state.project, `${owner}\0${request}`)}.json`);
  const lockPath = (owner) => state.path('owners', owner, 'transfers.lock');

  function load(owner, id) {
    if (typeof id !== 'string' || !OPAQUE_ID.test(id)) refuse(400, 'bad_receipt', 'not a transfer receipt');
    const doc = readDoc(receiptPath(owner, id));
    if (!doc || doc.id !== id || doc.owner !== owner || doc.project !== state.project) refuse(404, 'unknown_receipt', 'there is no such transfer');
    return doc;
  }

  async function locked(owner, fn) {
    state.ensure('owners', owner, 'transfers', 'keys');
    state.ensure('owners', owner, 'transfers', 'requests');
    try {
      return await withFileLock(lockPath(owner), fn);
    } catch (error) {
      if (error instanceof PlannerUnavailable && error.code === 'busy') refuse(409, 'busy', 'another transfer is being recorded; try again');
      throw error;
    }
  }

  /** Find or persist the receipt of one confirmation; true in `made` only for a new one. */
  async function receiptFor(owner, draft, title, confirmed, brief) {
    return locked(owner, () => {
      const byRequest = readDoc(requestPath(owner, confirmed.request));
      if (byRequest) {
        const doc = load(owner, byRequest.receipt);
        if (doc.draft !== draft || doc.digest !== confirmed.digest || doc.target !== confirmed.target) {
          refuse(409, 'idempotency_conflict', 'this request id was used for another preview');
        }
        return { doc, made: false };
      }
      const byKey = readDoc(keyPath(owner, draft, confirmed.digest, confirmed.target));
      if (byKey) {
        createDoc(requestPath(owner, confirmed.request), { receipt: byKey.receipt });
        return { doc: load(owner, byKey.receipt), made: false };
      }
      const at = stamp();
      const doc = { id: newId(), owner, project: state.project, draft, title, digest: confirmed.digest, target: confirmed.target,
        brief, state: 'requested', attempts: 0, ticket: null, created_at: at, updated_at: at };
      // The receipt is on disk before its key and its request, and all three before nogg runs.
      writeDoc(receiptPath(owner, doc.id), doc);
      if (!createDoc(keyPath(owner, draft, confirmed.digest, confirmed.target), { receipt: doc.id })) {
        refuse(409, 'busy', 'another transfer of this preview is being recorded; try again');
      }
      createDoc(requestPath(owner, confirmed.request), { receipt: doc.id });
      return { doc, made: true };
    });
  }

  async function settle(owner, id, outcome) {
    return locked(owner, () => {
      const doc = load(owner, id);
      // Every outcome field is replaced, so a lock owner, a retry hint or a ticket of an earlier
      // attempt never lingers beside a later answer that does not name them.
      Object.assign(doc, { ticket: null, ticket_outcome: null, session: null, lock_owner: null, retry: null, code: null, message: null },
        outcome, { attempts: doc.attempts + 1, updated_at: stamp() });
      writeDoc(receiptPath(owner, id), doc);
      return doc;
    });
  }

  async function call(doc) {
    let grant;
    try {
      grant = grants.write(stateDir, { action: GRANT_ACTION, ticket: null, actionId: newId(), sessionHash: doc.owner.slice(0, 16),
        params: { receipt: doc.id, digest: doc.digest, project: doc.project, target: doc.target, title: doc.title, brief: doc.brief } }, { now });
    } catch {
      return { state: 'unknown', code: 'grant_unavailable', message: 'the Console could not write a grant; retry this transfer' };
    }
    try {
      const data = await nogg.ticket('transfer', ['--receipt', doc.id, '--digest', doc.digest, '--project', doc.project,
        '--target', doc.target, '--grant', grant]);
      const outcome = data?.outcome === 'starting' ? 'unknown' : data?.outcome;
      if (!STATES.includes(outcome) || outcome === 'requested' || outcome === 'refused') {
        return { state: 'unknown', code: 'bad_output', message: 'nogg answered without a transfer outcome; retry to reconcile' };
      }
      return { state: outcome, code: null, message: text(data.plan?.message, 300), ticket: text(data.ticket, 64),
        ticket_outcome: text(data.ticket_outcome, 20), session: text(data.session, 128), lock_owner: text(data.lock_owner, 128),
        retry: text(data.retry, 200) };
    } catch (error) {
      const code = typeof error?.code === 'string' ? error.code : 'internal';
      if (NO_VERDICT.has(code)) {
        return { state: 'unknown', code, message: 'the answer was lost; the transfer may have happened. Retry to reconcile it' };
      }
      const message = text(String(error?.message ?? ''), 300);
      // A refusal of the moment (Beads did not answer, a busy lock, an expired grant) is retried.
      return PERMANENT.includes(code) ? { state: 'refused', code, message } : { state: 'not_started', code, message };
    } finally {
      grants.remove(stateDir, grant);
    }
  }

  const slotOf = (doc) => `${stateDir}\0${doc.owner}\0${doc.id}`;
  function run(doc) {
    const slot = slotOf(doc);
    if (!inflight.has(slot)) {
      inflight.set(slot, call(doc)
        .then((outcome) => settle(doc.owner, doc.id, outcome))
        .finally(() => inflight.delete(slot)));
    }
    return inflight.get(slot);
  }

  return {
    /**
     * Confirm one preview: persist its receipt, then hand it over. A repeat of the same request or
     * preview returns the recorded receipt; one that is still unsettled (a crash left it
     * `requested`, an answer was lost, a refusal was transient) is run again, unless a run of it is
     * already in flight in this process, which the repeat does not wait for.
     */
    async request(owner, draft, { title, preview, body }) {
      const confirmed = checkConfirmation(body, preview, state.project);
      const brief = briefOf(preview);
      if (!brief.trim()) refuse(409, 'scope_blocked', 'the preview shares nothing yet');
      if (Buffer.byteLength(brief, 'utf8') > BRIEF_MAX_BYTES) refuse(409, 'brief_too_large', `a brief holds at most ${BRIEF_MAX_BYTES / 1024} KiB; narrow the scope`);
      const { doc, made } = await receiptFor(owner, draft, cleanTitle(title) ?? 'Planner transfer', confirmed, brief);
      if (!made) {
        if (!RETRYABLE.has(doc.state) || inflight.has(slotOf(doc))) return { ...receiptView(doc), duplicate: true };
        return { ...receiptView(await run(doc)), duplicate: true };
      }
      return { ...receiptView(await run(doc)), duplicate: false };
    },
    /** Retry an unsettled receipt with its own recorded fields; a settled one is returned as it is. */
    async retry(owner, id) {
      const doc = load(owner, id);
      if (!RETRYABLE.has(doc.state)) return receiptView(doc);
      return receiptView(await run(doc));
    },
    get: (owner, id) => receiptView(load(owner, id)),
    /** The newest receipts of one draft; a receipt that cannot be read safely is left out, not fatal. */
    list(owner, draft) {
      const names = namesIn(dir(owner)).filter((name) => /^[0-9a-f]{32}\.json$/.test(name));
      const docs = names.flatMap((name) => {
        try {
          return [load(owner, name.slice(0, 32))];
        } catch (error) {
          if (error instanceof TransferRefused || error instanceof PlannerUnavailable) return [];
          throw error;
        }
      });
      return docs.filter((doc) => doc.draft === draft)
        .sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, LIST_LIMIT).map(receiptView);
    },
  };
}
