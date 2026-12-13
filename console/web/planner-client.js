// The browser side of the private planner routes (TASK-NCW-007). Every call goes to
// /api/v1/planner/…; a change first fetches this session's CSRF token and sends a JSON body. The
// owner key never passes through here: it is an HttpOnly cookie the server sets and reads. The
// fetch is passed in, so the client is tested without a browser. A result is
// `{ok: true, body}` or `{ok: false, status, code, text, body}`, with a sentence for the owner.

import { createLineSplitter } from './planner-chat.js';

const BASE = '/api/v1/planner';

/** What a refusal means to the owner, by its code; the server's own message is not shown raw. */
export const REFUSAL_TEXT = Object.freeze({
  owner_required: 'This device is not enrolled. Enrol it, or pair it with a code from a device that is.',
  already_enrolled: 'This device is enrolled already.',
  owner_ambiguous: 'This browser holds the keys of two owners. Clear its cookies for this Console, then pair it again.',
  bad_code: 'That pairing code was used, has expired or was never issued. Make a new one on an enrolled device.',
  too_many_attempts: 'Too many wrong pairing codes. Wait a minute, then try again.',
  device_limit: 'This owner has the most devices it can pair. Revoke one first.',
  owner_limit: 'This project has the most owners it can enrol.',
  stale_version: 'This draft changed on another device. The page now shows the newer version; try again.',
  stale_suggestion: 'This suggestion was prepared from an earlier plan. Review the saved versions before accepting sections.',
  rebase_conflict: 'This section changed while the suggestion was being prepared. Review the owner text and suggestion before editing.',
  comment_anchor_missing: 'That text no longer matches the comment anchor. Select the current text and add the comment again.',
  bad_plan: 'The plan has an unsupported section or is too large.',
  missing_evidence: 'A source ID in the plan is missing from Sources. Attach the evidence again before saving.',
  unknown_revision: 'That plan revision is no longer available.',
  unknown_proposal: 'That plan suggestion is no longer available.',
  unknown_draft: 'There is no such draft for this owner.',
  consent_required: 'Confirm that this exact brief may leave the private chat first.',
  digest_mismatch: 'The plan changed since you reviewed it. Review the fresh preview and confirm again.',
  target_mismatch: 'The preview was made for another ticket. Review it again.',
  project_mismatch: 'This preview was made for another project.',
  scope_blocked: 'The preview still has open issues. Resolve them before handing it over.',
  no_revision: 'Save a plan revision before handing it over.',
  brief_too_large: 'The brief is too large to hand over. Narrow the scope.',
  idempotency_conflict: 'This confirmation was already used for another preview. Confirm the current one again.',
  unknown_receipt: 'That hand-over is no longer available.',
  bad_title: 'A title is 1 to 120 characters of text.',
  draft_limit: 'This owner has the most drafts it can keep.',
  project_mismatch: 'The planner state on the host belongs to another project, so nothing is shown.',
  state_too_new: 'The planner state was written by a newer Console. Update this one to read it.',
  state_unsafe: 'The planner state on the host is not private, so nothing is shown. Ask the operator to check it.',
  login_required: 'Your login has ended. Log in again with a new link from `nogg console login`.',
  unavailable: 'The planning chat is not available on this host right now.',
  turn_running: 'This chat already has an answer running. Stop it or wait for it.',
  too_many_turns: 'Two planning answers are already running for you. Wait for one to finish.',
  planner_busy: 'The planner is busy with other planning answers right now. Try again in a moment.',
  model_unavailable: 'That model is not offered for planning on this host. Pick another one.',
  too_large: 'That message is too long to send.',
  no_turn: 'That answer has already finished.',
  question_open: 'Answer the open question or choose Decide later before the next one.',
  no_answer: 'Pick a suggestion or write your own answer; nothing is answered by default.',
  interview_full: 'The interview record is full. You can still switch the view, leave a question for later or reopen one, but not ask, answer or revise.',
  contradiction: 'This answer contradicts an earlier decision. Revise that one, or confirm that this one replaces it.',
  advice_only: 'A suggestion is advice only; only you can answer.',
  already_answered: 'This question has an answer already; revise it instead.',
  bad_language: 'A language is a tag such as en, de or pt-BR.',
  request_mismatch: 'That message was already sent with other text. Reload the chat and send it again.',
  turn_unknown: 'The last reply was interrupted and may have finished. Resolve it before you send again.',
  nothing_unresolved: 'That reply needs nothing more.',
  model_pinned: 'This chat continues with the client and model it started with. Fork it to use another one.',
  consent_required: 'Confirm the model, the context it carries and the possible charges before forking.',
  chat_full: 'This chat holds the most messages it can. Fork it to continue.',
  preview_stale: 'The chat changed since the preview. Check the new preview before deleting.',
  deleted: 'This chat was deleted permanently.',
  busy: 'This chat is being changed on another device. Try again in a moment.',
  // Attachments (TASK-NCW-010).
  attachment_limit: 'This draft holds the most attachments it can (10). Remove one first.',
  bad_name: 'That file name cannot be used. Rename the file without slashes or special characters.',
  unsupported_type: 'Only text (.txt), Markdown (.md), PDF, PNG and JPEG files can be attached.',
  type_mismatch: 'That file is not what its name says. Check the file and its extension.',
  active_content: 'That PDF contains scripts, actions, forms, embedded files or a password. Print it to a plain PDF or attach its text.',
  image_invalid: 'That image is damaged, uses an unknown feature or is larger than 16384 pixels a side.',
  empty: 'That file is empty.',
  unreadable: 'That file could not be read.',
  digest_mismatch: 'The file changed while it was uploaded. Upload it again.',
  chunk_gap: 'Part of the upload went missing. Upload the file again.',
  chunk_conflict: 'Part of the upload arrived twice with different content. Upload the file again.',
  unknown_upload: 'That upload expired. Upload the file again.',
  upload_incomplete: 'The upload did not finish. Upload the file again.',
  unknown_attachment: 'That attachment was removed already.',
  unknown_record: 'That project record no longer exists. Refresh the list.',
  bad_path: 'Only a plain path inside the project can be attached.',
  private_path: 'That path is private and is never given to the planner.',
  not_found: 'There is no such file at the current commit.',
  not_text: 'That entry is not a text file (a link, a submodule or a binary file).',
  bad_range: 'Those lines are not in the file.',
  metering_missing: 'This provider cannot report reliable spend, so no cost-bounded request was sent.',
  deep_confirmation_required: 'Confirm the Deep research ceilings separately before it starts.',
  spend_ceiling_required: 'Set a maximum spend before choosing Deep research.',
  opt_in_required: 'Opt in to Auto for this comparison before previewing public queries.',
  call_limit: 'The comparison reached its aggregate call ceiling. Saved findings remain available.',
});

/** What the Console accepts as an attachment, checked in the browser before anything is sent. */
export const ATTACH_LIMITS = Object.freeze({ fileBytes: 5 * 1024 * 1024, attachments: 10, extensions: Object.freeze(['txt', 'text', 'md', 'markdown', 'pdf', 'png', 'jpg', 'jpeg']) });

/** Why `file` ({name, size}) cannot be attached, in words, or null. The server checks again. */
export function fileProblem(file, attached = 0) {
  const ext = /\.([A-Za-z0-9]{1,10})$/.exec(file?.name ?? '')?.[1]?.toLowerCase();
  if (attached >= ATTACH_LIMITS.attachments) return REFUSAL_TEXT.attachment_limit;
  if (!ext || !ATTACH_LIMITS.extensions.includes(ext)) return REFUSAL_TEXT.unsupported_type;
  if (!(file.size > 0)) return REFUSAL_TEXT.empty;
  if (file.size > ATTACH_LIMITS.fileBytes) return `That file is ${(file.size / 1048576).toFixed(1)} MiB; a file is at most 5 MiB.`;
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
    return { ok: false, status: response.status, code, body, text: REFUSAL_TEXT[code] ?? `The Console answered ${response.status}.` };
  }
  const unreachable = { ok: false, status: 0, code: 'unreachable', body: null, text: 'The Console did not answer.' };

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
      if (signal?.aborted) return { ok: false, status: 0, code: 'cancelled', body: null, text: 'Public research was cancelled.' };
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
      return { ...unreachable, code: 'interrupted', text: 'The connection to the Console was lost during the answer.' };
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
