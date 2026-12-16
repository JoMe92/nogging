// The browser side of the private planner routes (TASK-NCW-007). Every call goes to
// /api/v1/planner/…; a change first fetches this session's CSRF token and sends a JSON body. The
// owner key never passes through here: it is an HttpOnly cookie the server sets and reads. The
// fetch is passed in, so the client is tested without a browser. A result is
// `{ok: true, body}` or `{ok: false, status, code, text, body}`, with a sentence for the owner.

import { createLineSplitter } from './planner-chat.js';
import { message } from './messages.js';

const BASE = '/api/v1/planner';

/** What a refusal means to the owner, by its code; the server's own message is not shown raw. */
const REFUSAL_CODES = Object.freeze(['owner_required', 'already_enrolled', 'owner_ambiguous', 'bad_code', 'too_many_attempts', 'device_limit', 'owner_limit', 'stale_version', 'stale_suggestion', 'rebase_conflict', 'comment_anchor_missing', 'bad_plan', 'missing_evidence', 'unknown_revision', 'unknown_proposal', 'unknown_draft', 'consent_required', 'digest_mismatch', 'target_mismatch', 'project_mismatch', 'scope_blocked', 'no_revision', 'brief_too_large', 'idempotency_conflict', 'unknown_receipt', 'bad_title', 'draft_limit', 'state_too_new', 'state_unsafe', 'login_required', 'unavailable', 'turn_running', 'too_many_turns', 'planner_busy', 'model_unavailable', 'too_large', 'no_turn', 'question_open', 'no_answer', 'interview_full', 'contradiction', 'advice_only', 'already_answered', 'bad_language', 'request_mismatch', 'turn_unknown', 'nothing_unresolved', 'model_pinned', 'chat_full', 'preview_stale', 'deleted', 'busy', 'attachment_limit', 'bad_name', 'unsupported_type', 'type_mismatch', 'active_content', 'image_invalid', 'empty', 'unreadable', 'chunk_gap', 'chunk_conflict', 'unknown_upload', 'upload_incomplete', 'unknown_attachment', 'unknown_record', 'bad_path', 'private_path', 'not_found', 'not_text', 'bad_range', 'metering_missing', 'deep_confirmation_required', 'spend_ceiling_required', 'opt_in_required', 'call_limit']);
export const REFUSAL_TEXT = Object.freeze(Object.fromEntries(REFUSAL_CODES.map((code) => [code, message(`refusal.${code}`)])));

/** What the Console accepts as an attachment, checked in the browser before anything is sent. */
export const ATTACH_LIMITS = Object.freeze({ fileBytes: 5 * 1024 * 1024, attachments: 10, extensions: Object.freeze(['txt', 'text', 'md', 'markdown', 'pdf', 'png', 'jpg', 'jpeg']) });

/** Why `file` ({name, size}) cannot be attached, in words, or null. The server checks again. */
export function fileProblem(file, attached = 0) {
  const ext = /\.([A-Za-z0-9]{1,10})$/.exec(file?.name ?? '')?.[1]?.toLowerCase();
  if (attached >= ATTACH_LIMITS.attachments) return REFUSAL_TEXT.attachment_limit;
  if (!ext || !ATTACH_LIMITS.extensions.includes(ext)) return REFUSAL_TEXT.unsupported_type;
  if (!(file.size > 0)) return REFUSAL_TEXT.empty;
  if (file.size > ATTACH_LIMITS.fileBytes) return message('refusal.fileTooLarge', { size: (file.size / 1048576).toFixed(1) });
  return null;
}

/**
 * @param {(url: string, init?: object) => Promise<{status: number, json: () => Promise<any>}>} fetchFn
 */
export function plannerClient(fetchFn) {
  async function answer(response) {
    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (response.status >= 200 && response.status < 300 && body && typeof body === 'object') return { ok: true, body };
    const code = typeof body?.error?.code === 'string' ? body.error.code : 'failed';
    return { ok: false, status: response.status, code, body, text: REFUSAL_TEXT[code] ?? message('refusal.answered', { status: response.status }) };
  }
  const unreachable = { ok: false, status: 0, code: 'unreachable', body: null, text: message('refusal.unreachable') };

  async function get(path) {
    try {
      return await answer(await fetchFn(`${BASE}${path}`, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } }));
    } catch {
      return unreachable;
    }
  }

  async function post(path, body = {}, { signal } = {}) {
    try {
      const token = await fetchFn('/api/v1/csrf', { credentials: 'same-origin', cache: 'no-store' });
      if (token.status !== 200) return answer(token);
      const { token: csrf } = await token.json();
      return await answer(await fetchFn(`${BASE}${path}`, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', signal,
        headers: { 'Content-Type': 'application/json', 'X-Nogg-Csrf': csrf },
        body: JSON.stringify(body),
      }));
    } catch {
      if (signal?.aborted) return { ok: false, status: 0, code: 'cancelled', body: null, text: message('refusal.cancelled') };
      return unreachable;
    }
  }

  const draft = (id) => `/drafts/${encodeURIComponent(id)}`;

  /**
   * Upload `bytes` as `name` to draft `id`: begin with its length and digest, send the chunks in
   * order (a lost answer is sent again, which the Console takes as a no-op), then finish. One
   * CSRF token serves the whole upload. `onProgress(sent, total)` follows the chunks.
   */
  async function upload(id, { name, bytes, sha256, request }, onProgress = () => {}) {
    try {
      const token = await fetchFn('/api/v1/csrf', { credentials: 'same-origin', cache: 'no-store' });
      if (token.status !== 200) return answer(token);
      const { token: csrf } = await token.json();
      const send = (path, body) => fetchFn(`${BASE}${draft(id)}/context${path}`, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-Nogg-Csrf': csrf }, body: JSON.stringify(body),
      }).then(answer);
      const begun = await send('/upload', { request, name, size: bytes.length, sha256 });
      if (!begun.ok) return begun;
      const size = begun.body.chunk_bytes;
      const total = Math.ceil(bytes.length / size);
      for (let index = begun.body.next; index < total; index += 1) {
        const data = base64(bytes.subarray(index * size, (index + 1) * size));
        let sent = await send(`/upload/${begun.body.upload}`, { index, data }).catch(() => null);
        if (!sent || sent.code === 'failed') sent = await send(`/upload/${begun.body.upload}`, { index, data });
        if (!sent.ok) return sent;
        onProgress(index + 1, total);
      }
      return await send(`/upload/${begun.body.upload}/finish`, {});
    } catch {
      return unreachable;
    }
  }

  /**
   * One streamed turn of draft `id`: POST the turn, then read its NDJSON events until `done`.
   * Resolves with `{ok: true}` once the stream ends (the last event says how), or the refusal.
   * `signal` aborts the read only; stopping the turn is `cancel`.
   */
  async function turn(id, fields, onEvent, { signal } = {}) {
    try {
      const token = await fetchFn('/api/v1/csrf', { credentials: 'same-origin', cache: 'no-store' });
      if (token.status !== 200) return answer(token);
      const { token: csrf } = await token.json();
      const response = await fetchFn(`${BASE}${draft(id)}/turn`, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', signal,
        headers: { 'Content-Type': 'application/json', 'X-Nogg-Csrf': csrf, Accept: 'application/x-ndjson' },
        body: JSON.stringify(fields),
      });
      // A request the chat recorded already (TASK-NCW-009): its turns as JSON, nothing streams.
      if (response.status === 200 && /^application\/json/.test(response.headers?.get?.('content-type') ?? '')) {
        return { ok: true, repeat: true, body: await response.json() };
      }
      if (response.status !== 200 || !response.body) return answer(response);
      const splitter = createLineSplitter();
      const reader = response.body.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        for (const event of splitter.feed(value)) onEvent(event);
      }
      return { ok: true };
    } catch {
      return { ...unreachable, code: 'interrupted', text: message('refusal.interrupted') };
    }
  }

  return {
    owner: () => get('/owner'),
    enrol: (label) => post('/owner/enrol', { label }),
    pairCode: () => post('/owner/pair-code'),
    pair: (code, label) => post('/owner/pair', { code, label }),
    devices: () => get('/owner/devices'),
    revoke: (id) => post(`/owner/devices/${encodeURIComponent(id)}/revoke`),
    list: ({ q = '', archived = false } = {}) => {
      const query = new URLSearchParams();
      if (q) query.set('q', q);
      if (archived) query.set('archived', '1');
      const text = query.toString();
      return get(`/drafts${text ? `?${text}` : ''}`);
    },
    /** `requestId` makes a retry of the same New chat return the draft it made, not a second one. */
    create: (title, requestId) => post('/drafts', { ...(title ? { title } : {}), ...(requestId ? { request_id: requestId } : {}) }),
    get: (id) => get(draft(id)),
    rename: (id, title, version) => post(`${draft(id)}/rename`, { title, version }),
    archive: (id, archived, version) => post(`${draft(id)}/archive`, { archived, version }),
    /** The planning chat (TASK-NCW-008): what it offers, one streamed turn, and stopping it. */
    chat: () => get('/chat'),
    turn,
    cancel: (id, request) => post(`${draft(id)}/turn/cancel`, { request }),
    /** The guided interview (TASK-NCW-011): read it, or one owner action (mode, language, ask, answer, skip, revise). */
    interview: (id) => get(`${draft(id)}/interview`),
    interviewAction: (id, action, fields) => post(`${draft(id)}/interview/${encodeURIComponent(action)}`, fields),
    // The versioned plan artifact (TASK-NCW-017) is private to the draft owner.
    plan: (id) => get(`${draft(id)}/plan`),
    planAction: (id, action, fields) => post(`${draft(id)}/plan/${encodeURIComponent(action)}`, fields),
    // The hand-over to formal planning (TASK-NCW-020): the server's own preview, one confirmation, a retry.
    transferPreview: (id) => get(`${draft(id)}/transfer`),
    transfer: (id, fields) => post(`${draft(id)}/transfer`, fields),
    retryTransfer: (id, receipt) => post(`${draft(id)}/transfer/${encodeURIComponent(receipt)}/retry`, {}),
    comparePlan: (id, from, to) => get(`${draft(id)}/plan/compare?${new URLSearchParams({ from, to }).toString()}`),
    // The conversation and its lifetime (TASK-NCW-009).
    conversation: (id, { since = null, before = null } = {}) => {
      const query = since !== null ? `?since=${Number(since)}` : before !== null ? `?before=${Number(before)}` : '';
      return get(`${draft(id)}/conversation${query}`);
    },
    resolve: (id, request, revision) => post(`${draft(id)}/resolve`, { request, revision }),
    /** `requestId` makes a retry of the same fork return the draft it made, not a second one. */
    /** With `client` it forks into another client or model: first a preview, then with its `consent`. */
    fork: (id, seq, revision, requestId, { client, consent } = {}) => post(`${draft(id)}/fork`, {
      seq, revision, request_id: requestId, ...(client ? { client } : {}), ...(consent ? { consent } : {}),
    }),
    exportHref: (id) => `${BASE}${draft(id)}/export`,
    deletion: (id) => get(`${draft(id)}/deletion`),
    remove: (id, confirm) => post(`${draft(id)}/delete`, { confirm }),
    // Attached files and project records (TASK-NCW-010).
    context: (id) => get(`${draft(id)}/context`),
    webSources: (id) => get(`${draft(id)}/research`),
    previewWebSearch: (id, query) => post(`${draft(id)}/research/preview`, { query }),
    runWebSearch: (id, query, token, consent, signal) => post(`${draft(id)}/research/run`, { query, token, consent }, { signal }),
    removeWebSource: (id, source) => post(`${draft(id)}/research/${encodeURIComponent(source)}/remove`),
    // Bounded alternative comparison (TASK-NCW-016); saved partials are owner scoped.
    comparisons: (id) => get(`${draft(id)}/research/compare`),
    comparison: (id, comparison) => get(`${draft(id)}/research/compare/${encodeURIComponent(comparison)}`),
    previewComparison: (id, payload) => post(`${draft(id)}/research/compare/preview`, payload),
    runComparison: (id, payload, signal) => post(`${draft(id)}/research/compare/run`, payload, { signal }),
    // Bounded alternative comparison (TASK-NCW-016); saved partials are owner scoped.
    comparisons: (id) => get(`${draft(id)}/research/compare`),
    comparison: (id, comparison) => get(`${draft(id)}/research/compare/${encodeURIComponent(comparison)}`),
    previewComparison: (id, payload) => post(`${draft(id)}/research/compare/preview`, payload),
    runComparison: (id, payload, signal) => post(`${draft(id)}/research/compare/run`, payload, { signal }),
    choices: (id, query) => get(`${draft(id)}/context/choices?${new URLSearchParams(query).toString()}`),
    attach: (id, reference) => post(`${draft(id)}/context/reference`, reference),
    refreshSource: (id, attachment) => post(`${draft(id)}/context/${encodeURIComponent(attachment)}/refresh`),
    upload,
    detach: (id, attachment) => post(`${draft(id)}/context/${encodeURIComponent(attachment)}/remove`),
    previewHref: (id, attachment) => `${BASE}${draft(id)}/context/${encodeURIComponent(attachment)}/preview`,
    retention: () => get('/retention'),
    setRetention: (days) => post('/retention', { archived_days: days }),
  };
}

/** Bytes as base64, in pieces so a large chunk never overflows the argument list. */
export function base64(bytes) {
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return globalThis.btoa(text);
}

/** The label a device gives itself when it enrols or pairs: the browser's platform, kept short. */
export function deviceLabel(nav = globalThis.navigator) {
  const platform = nav?.userAgentData?.platform || nav?.platform || '';
  const mobile = nav?.userAgentData?.mobile ? 'phone' : 'browser';
  return platform ? `${platform} ${mobile}` : 'Browser';
}
