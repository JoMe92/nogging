// Replying to the recorded orchestrator, Planner or Lead from the chat view (console-chat-send-and-voice Decision 2,
// TASK-CVS-002; console-agent-chat Decision 2, TASK-CAG-002). The transcript stays read-only; this flow sits below it and has these steps:
//
//   compose  one compact row at once (TASK-CPX-001): a text field that grows with its text to a
//            bounded height, a 44 px send control, dictation as an icon when offered, and the byte
//            counter only near the limit; no Reply step, no heading, no visible label or hint
//   dictate  the microphone sits in the row: a logged-in owner on an enrolled device dictates
//            into the draft directly, without a terminal code (TASK-CVD-001); dictation never sends
//   send     the explicit tap on the send icon IS the owner's confirmation (PO decision 2026-12-16):
//            it posts at once with `confirmed: true`; the field stays editable at all times, and a
//            second tap while a send is in flight posts nothing
//   show     TASK-COS-001: the valid tap hands the text to the transcript as the owner's display-only
//            message before any request, clears only that draft and blurs the field (keyboard closes)
//   result   started / queued / unverified (also a response lost after posting) stay quiet: no notice,
//            no resend; so do a 5xx and any reply without a result. A definite failure (a 4xx
//            refusal with an error code, a gone session, a failed token step)
//            removes the display-only message and shows a compact notice that clears itself; the
//            text goes back into an empty field, or behind one tap when the owner typed on meanwhile
//
//   images   TASK-CIM-002: only the orchestrator's composer has an attach control. Up to four photos or
//            screenshots are prepared in the browser (chat-image-prepare.js) and shown as thumbnails
//            with a remove control; nothing is uploaded before Send. On Send each is uploaded, then
//            the message posts once with the returned ids; a failed upload sends nothing and keeps
//            the draft and the thumbnails. With an image the text may be empty.
//
// TASK-CCU-006: the flow lives in the chat dock, which stays at the edge of the chat view while the
// transcript scrolls. `data-reply-state` names the step: `ready` (the composer row, also
// after a send, with its result above the row). Focus follows the step, and the composer stays above an open phone keyboard.
//
// The send tap is the explicit confirmation of this one message. The draft lives only in this
// page's memory: it is never written to storage, and it is cleared after a send. After a definite
// failure while the owner typed on, the exact unsent text is offered back (TASK-AIL-005, TASK-COS-001);
// that kept text lives in this flow's memory only and is dropped with the page or by a later send. Every browser
// facility is passed in, so the flow is testable without a browser.
import { el, clear } from './dom.js';
import { button, notice, textarea } from './components.js';
import { message as msg } from './messages.js';
import { createDictateControl } from './chat-voice.js';
import { chatSendPath } from './chat-routes.js';
import { withReadTimeout } from './ticket-read.js';
import { CHAT_TEXT_MAX_BYTES, COMMAND_PREFIX, textBytes } from './chat-text-rules.js';
import { IMAGES_PER_MESSAGE, prepareImage } from './chat-image-prepare.js';

/** The upload route of one image (TASK-CIM-002). */
export const CHAT_IMAGES_PATH = '/api/v1/planner/chat-images';

export const REPLY_MAX_BYTES = CHAT_TEXT_MAX_BYTES;
/** The byte counter shows only from this many bytes on (TASK-CPX-001). */
export const REPLY_COUNTER_FROM = REPLY_MAX_BYTES - 512;

/**
 * The dock's composer before the first read names the conversation (TASK-CPY-001): the field and the
 * send icon are there from the first paint, but inactive. It sends nothing and holds no draft.
 *
 * TASK-CFT-003 (Decision 5): for a conversation whose session is not running it also names the
 * reason ("Agent läuft nicht") and, given `onFallback`, offers one "Stattdessen den Orchestrator
 * fragen" button. That button only calls `onFallback`; this composer never sends anything.
 * @param {{reason?: string, onFallback?: () => void}} [options]
 */
export function inactiveComposer({ reason = '', onFallback = null } = {}) {
  const text = textarea({ rows: 1, class: 'chat-reply-text', disabled: '', 'aria-label': msg('reply.textLabel') });
  const send = button({ label: '\u27A4', variant: 'primary', class: 'chat-reply-send-inactive', 'aria-label': msg('reply.send'), title: msg('reply.send') });
  send.setAttribute('disabled', '');
  const why = reason ? el('p', { class: 'ds-hint chat-reply-not-running', role: 'status' }, reason) : null;
  const fallback = typeof onFallback === 'function'
    ? button({ label: msg('reply.askOrchestrator'), variant: 'secondary', class: 'chat-reply-fallback', on: { click: () => onFallback() } })
    : null;
  return el('div', { class: 'chat-reply-inactive' + (reason ? ' is-not-running' : '') },
    ...(why ? [why] : []), ...(fallback ? [fallback] : []), el('div', { class: 'chat-reply-row' }, text, send));
}

/** One short line for a conversation that cannot be answered from here (a Pi orchestrator, a specialist). */
export function noReplyLine() {
  return el('p', { class: 'ds-hint chat-reply-none' }, msg('reply.cannotAnswer'));
}

/** TASK-COS-001: a failure notice clears itself after this long. */
export const NOTICE_CLEAR_MS = 8000;

export const byteLength = textBytes;

/** What the owner reads after a send, by its result or refusal code. */
export function resultText(answer) {
  if (answer?.result === 'started') return { kind: 'success', text: msg('reply.started') };
  if (answer?.result === 'queued') return { kind: 'success', text: msg('reply.queued') };
  if (answer?.result === 'unverified') return { kind: 'warning', text: msg('reply.unverified') };
  const code = answer?.error?.code;
  // A device without an owner cookie on this origin (never enrolled here, or revoked) needs enrolment or
  // pairing, not a login: the result carries the same link the Waiting-for-you list offers.
  if (code === 'owner_required') return { kind: 'danger', text: msg('reply.notEnrolled'), action: { href: '#/devices', label: msg('waiting.enrol') } };
  if (code === 'login_required') return { kind: 'danger', text: msg('reply.loginEnded'), action: { href: '#/login', label: msg('chat.loginAction') } };
  return { kind: 'danger', text: msg('reply.refused', { reason: String(answer?.error?.message ?? code ?? '') }) };
}

/**
 * @param {{target: string, identity: {agent: string, conversation: string}, attach?: boolean,
 *   deps: {fetch: Function, confirm: (text: string) => boolean, randomUUID: () => string, media?: object,
 *          images?: {tools: object, base64: (blob: Blob) => Promise<string>, thumb: (blob: Blob) => string, release?: (url: string) => void}}}} options
 * `deps.confirm` is used only by dictation's one-time cloud consent; a send is confirmed by its tap.
 * `attach` (the orchestrator conversation only) with `deps.images` offers the attach control.
 */
export function createReplyFlow({ target, identity, deps, targetLabel = '', attach = false }) {
  const hoverPointer = () => {
    try { return Boolean((deps.hoverPointer ?? (() => globalThis.window?.matchMedia?.('(hover: hover)')?.matches))()); } catch { return false; }
  };
  const node = el('section', { class: 'chat-reply', 'aria-label': msg('reply.label') });
  // TASK-CFT-003: "an <Rolle> · <Titel>" beside the send icon, always as text; it never enters a request.
  const named = el('span', { class: 'chat-reply-target' }, String(targetLabel ?? ''));
  let draft = '';
  let drawn = 0;
  let sending = false;
  let kept = ''; // the text of an unverified send, offered back once; page memory only
  let capture = null; // the drawn composer's dictation, for `busy`
  let attempts = 0; // TASK-COS-001: a local identity per send attempt, never sent anywhere
  let shownNote = null; // the notice above the row, cleared by its timer or the next redraw
  let suggestion = ''; // TASK-CST-002: a prefill that met typed text, offered behind one tap
  const canAttach = Boolean(attach && deps.images);
  let attached = []; // TASK-CIM-002: prepared images {type, blob, thumb}; page memory only
  let imageProblem = ''; // why a picked file was refused, shown in place
  const dropImage = (item) => { attached = attached.filter((x) => x !== item); try { deps.images?.release?.(item.thumb); } catch { /* best effort */ } };
  const later = deps.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
  // TASK-HS6-005: the token read and each POST end after 25 s; a hung one throws, which the
  // callers already treat as "nothing sent" (token) or "unverified" (send), so `sending` clears.
  const bounded = (path, init = {}) => withReadTimeout(async (signal) => {
    const answer = await deps.fetch(path, { ...init, signal });
    const body = await answer.json().catch(() => null);
    return { status: answer.status, json: async () => { if (body === null) throw new Error('not JSON'); return body; } };
  }, { timeoutMs: deps.timeoutMs, timers: deps.timers });
  const hand = (name, ...args) => { try { return deps[name]?.(...args); } catch { return undefined; } };

  /** The form token, or `{failed}` with the status (0 when the request never answered). */
  async function formToken() {
    try {
      const tokenAnswer = await bounded('/api/v1/csrf', { credentials: 'same-origin', cache: 'no-store' });
      if (tokenAnswer.status !== 200) return { failed: tokenAnswer.status };
      const { token } = await tokenAnswer.json();
      return typeof token === 'string' ? { token } : { failed: 0 };
    } catch {
      return { failed: 0 };
    }
  }

  async function post(path, body, given = null) {
    const got = given ?? await formToken();
    if (got.failed !== undefined) return { status: got.failed, body: { error: { code: 'no_token', message: msg('reply.noToken') } } };
    const { token } = got;
    const answer = await bounded(path, {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-Nogg-Csrf': token }, body: JSON.stringify(body),
    });
    let parsed = null;
    try { parsed = await answer.json(); } catch { /* not JSON */ }
    return { status: answer.status, body: parsed ?? {} };
  }

  const focus = (control) => { try { control?.focus?.({ preventScroll: true }); } catch { /* focus is a courtesy */ } };
  /** Keep a focused control in view above the keyboard; the dock itself is sticky. */
  const reveal = (control) => { try { control?.scrollIntoView?.({ block: 'nearest' }); } catch { /* best effort */ } };
  const who = () => (identity.agent === 'codex' ? 'Codex' : identity.agent === 'pi' ? 'Pi' : 'Claude');

  /** The composer row again, with an optional result above it; focus only when asked (not on first draw). */
  function idle(note = null, { refocus = false, blur = false } = {}) {
    return openComposer(note, { refocus, blur });
  }

  // TASK-AIG-003: the composer is drawn at once; the dictation slot fills when its one status read answers.
  function openComposer(note = null, { refocus = true, blur = false } = {}) {
    return showComposer(deps.media ? voiceStatus() : null, note, { refocus, blur });
  }

  /** What dictation offers, or null: then the composer is typed-only. */
  async function voiceStatus() {
    if (!deps.media) return null;
    try {
      const answer = await deps.fetch('/api/v1/planner/chat-voice/status', { credentials: 'same-origin', cache: 'no-store' });
      return answer.status === 200 ? await answer.json() : null;
    } catch {
      return null;
    }
  }

  /** `voice` is the status, null, or a pending status read whose answer fills the dictation slot. */
  function showComposer(voice = null, note = null, { refocus = true, blur = false } = {}) {
    const mine = ++drawn; // a late status answer fills only the composer that asked for it
    capture = null;
    shownNote = note;
    clear(node);
    node.setAttribute('data-reply-state', 'ready');
    // No visible label or hint: the label stays the field's accessible name (TASK-CPX-001).
    const text = textarea({ rows: 1, value: draft, class: 'chat-reply-text', maxlength: String(REPLY_MAX_BYTES),
      'aria-label': msg('reply.textLabel'), placeholder: msg('reply.placeholder', { target }) });
    text.value = draft; // a redraw keeps the draft
    const counter = el('p', { class: 'ds-counter chat-reply-counter', 'aria-live': 'polite' });
    const problem = el('p', { class: 'ds-problem', role: 'alert' });
    const sendButton = button({ label: '\u27A4', variant: 'primary', class: 'chat-reply-send', 'aria-label': msg('reply.send'), title: msg('reply.send') });
    const clearButton = button({ label: '\u00D7', variant: 'quiet', class: 'chat-reply-cancel', 'aria-label': msg('reply.cancel'), title: msg('reply.cancel'),
      on: { click: () => { dictate?.capture.cancel(); draft = ''; idle(null, { refocus: true }); } } });
    // The field grows with its text; CSS bounds the height (field-sizing where supported, else this).
    const grow = () => {
      if (!text.style || typeof text.scrollHeight !== 'number') return;
      text.style.height = 'auto';
      text.style.height = `${text.scrollHeight}px`;
    };
    const count = () => {
      draft = text.value ?? '';
      const bytes = byteLength(draft);
      counter.textContent = `${bytes} / ${REPLY_MAX_BYTES}`;
      if (bytes >= REPLY_COUNTER_FROM) counter.removeAttribute('hidden'); else counter.setAttribute('hidden', '');
      if (draft) clearButton.removeAttribute('hidden'); else clearButton.setAttribute('hidden', '');
      // TASK-CPY-001: a courtesy only; the checks below still run on tap.
      // TASK-CS2-010: while a recording runs, Senden stays tappable: it stops and recognises.
      if (draft.trim() || attached.length || capture?.state === 'recording') sendButton.removeAttribute('disabled'); else sendButton.setAttribute('disabled', '');
      grow();
    };
    text.addEventListener('input', count);
    text.addEventListener('focus', () => reveal(text));
    count();
    const voiceSlot = el('div', { class: 'chat-reply-voice' });
    let dictate = null;
    let known = voice && typeof voice.then === 'function' ? null : voice;
    const fill = (status) => {
      known = status;
      if (!status) { clear(voiceSlot); return; }
      // TASK-CVD-001: the microphone is offered directly; the server checks login, device, CSRF and origin.
      dictate = createDictateControl({ getDraft: () => text.value ?? '', post, status,
        setDraft: (value) => { text.value = value; count(); }, onState: () => count(), deps: { media: deps.media, confirm: deps.confirm } });
      capture = dictate.capture;
      clear(voiceSlot);
      voiceSlot.append(dictate.node);
    };
    // TASK-CIM-002: the attach control, its picker and the thumbnails, orchestrator only.
    let attachNodes = [];
    let thumbs = null;
    if (canAttach) {
      const picker = el('input', { type: 'file', accept: 'image/*', multiple: '', class: 'chat-reply-picker', hidden: '', 'aria-hidden': 'true', tabindex: '-1' });
      const attachButton = button({ label: '\u{1F4CE}', variant: 'quiet', class: 'chat-reply-attach', 'aria-label': msg('reply.attach'), title: msg('reply.attach'),
        on: { click: () => { if (attached.length >= IMAGES_PER_MESSAGE) { problem.textContent = msg('reply.imagesFull', { max: IMAGES_PER_MESSAGE }); return; } picker.click?.(); } } });
      if (attached.length >= IMAGES_PER_MESSAGE) attachButton.setAttribute('aria-disabled', 'true');
      picker.addEventListener('change', async () => {
        const files = [...(picker.files ?? [])];
        picker.value = '';
        imageProblem = '';
        for (const file of files) {
          if (attached.length >= IMAGES_PER_MESSAGE) { imageProblem = msg('reply.imagesFull', { max: IMAGES_PER_MESSAGE }); break; }
          const prepared = await prepareImage(file, deps.images.tools);
          if (!prepared.ok) { imageProblem = msg('reply.imageUnreadable'); continue; }
          attached.push({ type: prepared.type, blob: prepared.blob, thumb: deps.images.thumb(prepared.blob) });
        }
        draft = text.value ?? '';
        showComposer(known, null, { refocus: false });
      });
      thumbs = attached.length ? el('ul', { class: 'chat-reply-thumbs', 'aria-label': msg('reply.attached', { count: attached.length }) },
        ...attached.map((item, index) => el('li', { class: 'chat-reply-thumb' },
          el('img', { src: item.thumb, alt: msg('reply.imageAlt', { n: index + 1 }) }),
          button({ label: '\u00D7', variant: 'quiet', class: 'chat-reply-thumb-remove', 'aria-label': msg('reply.imageRemove', { n: index + 1 }),
            on: { click: () => { draft = text.value ?? ''; dropImage(item); showComposer(known, null, { refocus: false }); } } })))) : null;
      attachNodes = [picker, attachButton];
      if (imageProblem) problem.textContent = imageProblem;
    }
    count();
    const submit = async () => {
      // TASK-CS2-010 (D9): Senden during a dictation stops and recognises it; the words land in the
      // field and nothing is sent from that tap, so the owner can look at them first.
      if (dictate && dictate.capture.state !== 'idle') {
        if (dictate.capture.state === 'recording') await dictate.capture.stop();
        return;
      }
      count();
      if (!draft.trim() && !attached.length) { problem.textContent = msg('reply.empty'); return; }
      if (byteLength(draft) > REPLY_MAX_BYTES) { problem.textContent = msg('reply.tooLong', { max: REPLY_MAX_BYTES }); return; }
      if (COMMAND_PREFIX.test(draft)) { problem.textContent = msg('reply.commandPrefix'); return; }
      if (sending) return; // one send at a time: a second tap while one is in flight posts nothing
      sending = true;
      try {
        dictate?.capture.cancel();
        // TASK-CIM-002: every image is uploaded first; a failed upload sends nothing and keeps draft and thumbnails.
        const images = attached.slice();
        let ids = [];
        if (images.length) {
          const uploaded = await uploadAll(images);
          if (!uploaded.ok) { uploadFailed(uploaded.answer); return; }
          ids = uploaded.ids;
        }
        // With images a blank text is sent as empty: the server takes exactly '' then.
        const shown = images.length && !draft.trim() ? '' : draft;
        // TASK-COS-001: the message is in the transcript at once, before any request or answer.
        const local = `attempt-${++attempts}`;
        // TASK-CIM-003: the pending bubble shows the local thumbnails until the transcript has the message.
        const given = hand('onPending', { id: local, text: shown, result: 'sending', ...(images.length ? { thumbs: images.map((item) => item.thumb) } : {}) });
        const id = typeof given === 'string' ? given : local;
        // Only the sent text leaves the field; the field stays editable and lets go of the focus.
        draft = '';
        kept = '';
        attached = [];
        showComposer(known, null, { refocus: false, blur: true });
        await sendNow(known, shown, id, ids, images);
      } finally { sending = false; } // a throw at the tap never leaves the send icon stuck
    };
    sendButton.addEventListener('click', submit);
    // The recipient and the gated reason are the send icon's accessible description.
    const reason = el('p', { class: 'chat-reply-reason', id: 'chat-reply-reason' },
      msg('reply.confirmTo', { agent: who(), target }), ' ', msg('reply.gatedReason'));
    sendButton.setAttribute('aria-describedby', 'chat-reply-reason');
    text.setAttribute('id', 'chat-reply-text');
    const insert = suggestion ? button({ label: msg('reply.insertSuggestion'), variant: 'quiet', class: 'chat-reply-suggestion',
      on: { click: () => { draft = draft.trim() ? `${draft}\n${suggestion}` : suggestion; suggestion = ''; openComposer(); } } }) : null;
    const restore = kept ? button({ label: msg('reply.restore'), variant: 'quiet', class: 'chat-reply-restore',
      on: { click: () => { draft = kept; kept = ''; openComposer(); } } }) : null;
    node.append(...(note ? [note] : []), ...(restore ? [restore] : []), ...(insert ? [insert] : []), problem, counter, reason, ...(thumbs ? [thumbs] : []),
      el('div', { class: 'chat-reply-row' }, ...attachNodes, text, clearButton, ...(voice ? [voiceSlot] : []), named, sendButton));
    // Enter adds a new line on every width, so a phone's return key never sends. TASK-CS2-009: with a
    // hover pointer, Ctrl or Cmd plus Enter is the Senden tap itself (same body, same key).
    text.addEventListener('keydown', (event) => {
      if (event?.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.isComposing || !hoverPointer()) return;
      event.preventDefault?.();
      return submit();
    });
    if (refocus) focus(text);
    // After a send the field lets go of the focus, so a phone keyboard closes (TASK-CPY-001).
    if (blur) { try { text.blur?.(); } catch { /* best effort */ } }
    if (known) fill(known);
    // The returned promise settles once the slot is filled, for a caller that wants to wait for it.
    else if (voice) return voice.then((status) => { if (drawn === mine) fill(status); });
    return Promise.resolve();
  }

  /**
   * TASK-COS-001: a definite failure. The display-only message goes, the text comes back into an
   * empty field or behind one tap (a later edit is never overwritten), and the notice clears itself.
   */
  function failed(voice, id, shown, note, images = []) {
    hand('onPendingDrop', id);
    if (draft.trim() === '') { draft = shown; kept = ''; } else kept = shown;
    if (images.length && !attached.length) attached = images;
    showComposer(voice, note, { refocus: false });
    later(() => {
      if (shownNote !== note) return;
      shownNote = null;
      try { node.removeChild(note); } catch { /* already gone */ }
    }, NOTICE_CLEAR_MS);
  }

  /** TASK-CIM-002: upload each image in order; the first failure stops and nothing is sent. */
  async function uploadAll(images) {
    const got = await formToken();
    if (got.failed !== undefined) return { ok: false, answer: got.failed === 401 ? { error: { code: 'login_required' } } : null };
    const ids = [];
    for (const item of images) {
      // An image uploaded for an earlier, failed send keeps its id: a retry never uploads it twice.
      if (item.id) { ids.push(item.id); continue; }
      let reply;
      try {
        reply = await post(CHAT_IMAGES_PATH, { type: item.type, data: await deps.images.base64(item.blob) }, got);
      } catch {
        return { ok: false, answer: null };
      }
      if (reply.status !== 201 || typeof reply.body?.id !== 'string') return { ok: false, answer: reply.body?.error ? reply.body : null };
      item.id = reply.body.id;
      ids.push(reply.body.id);
    }
    return { ok: true, ids };
  }

  /** A failed upload: the draft and the thumbnails stay, and a compact notice says why and clears itself. */
  function uploadFailed(answer) {
    const result = answer ? resultText(answer) : { text: msg('reply.uploadFailed') };
    const note = notice({ kind: 'danger', class: 'chat-reply-result' }, el('p', null, result.text));
    showComposer(deps.media ? voiceStatus() : null, note, { refocus: false });
    later(() => {
      if (shownNote !== note) return;
      shownNote = null;
      try { node.removeChild(note); } catch { /* already gone */ }
    }, NOTICE_CLEAR_MS);
  }

  /**
   * TASK-HS3-010: one hand resend of an unverified attempt's exact body (its first key). Returns the
   * result, `unverified` when the answer is ambiguous again; it never throws and never retries.
   */
  async function resendOnce(body) {
    try {
      const reply = await post(chatSendPath(target), body);
      const result = reply.body?.result;
      return typeof result === 'string' ? result : (reply.status >= 400 && reply.status < 500 ? 'refused' : 'unverified');
    } catch {
      return 'unverified';
    } finally {
      hand('onSent');
    }
  }

  /** One confirmed send of `shown`: the tap that called this is the owner's confirmation. */
  async function sendNow(voice, shown, id, ids = [], images = []) {
    sending = true;
    try {
      // A fresh key per confirmed attempt: a refused attempt is not cached, so a retry sends anew.
      const key = deps.randomUUID().toLowerCase();
      // The token step comes first and outside the "may have reached" handling: a failure here sent nothing.
      const got = await formToken();
      if (got.failed !== undefined) {
        const login = got.failed === 401 ? resultText({ error: { code: 'login_required' } }) : null;
        const text = login ? login.text : msg('reply.nothingSent');
        const link = login ? el('a', { class: 'ds-btn ds-btn-secondary chat-reply-result-action', href: login.action.href }, login.action.label) : null;
        failed(voice, id, shown, notice({ kind: 'danger', class: 'chat-reply-result' }, el('p', null, text), ...(link ? [link] : [])), images);
        return;
      }
      let answer;
      try {
        const reply = await post(chatSendPath(target), {
          idempotency_key: key, text: shown, confirmed: true, agent: identity.agent, conversation: identity.conversation,
          ...(ids.length ? { images: ids } : {}),
        }, got);
        answer = reply.body;
        // Only a 4xx refusal with an error code is definite. A 5xx (a gateway 502/503/504 may come
        // after delivery) or any other reply without a result may have reached the session.
        const refused = reply.status >= 400 && reply.status < 500 && typeof answer?.error?.code === 'string';
        if (!answer?.result && !refused) answer = { result: 'unverified' };
      } catch {
        // The request may have reached the session: ambiguous, never a failure, never sent again.
        answer = { result: 'unverified' };
      }
      if (['started', 'queued', 'unverified'].includes(answer?.result)) {
        // Quiet: the display-only message stays until the transcript replaces it; no notice, no resend.
        // TASK-HS3-010: an unverified attempt may be sent again by hand, once per tap, with the same
        // key, so the server answers a delivered one with its first result. Page memory only.
        const resend = answer.result === 'unverified' ? () => resendOnce({
          idempotency_key: key, text: shown, confirmed: true, agent: identity.agent, conversation: identity.conversation,
          ...(ids.length ? { images: ids } : {}),
        }) : null;
        hand('onPendingSettle', id, answer.result, resend);
        for (const item of images) { try { deps.images?.release?.(item.thumb); } catch { /* best effort */ } }
      } else {
        // An image the server no longer knows (aged out, or already used) is uploaded afresh on retry.
        if (answer?.error?.code === 'unknown_image') for (const item of images) delete item.id;
        const result = resultText(answer);
        const action = result.action ? el('a', { class: 'ds-btn ds-btn-secondary chat-reply-result-action', href: result.action.href }, result.action.label) : null;
        failed(voice, id, shown, notice({ kind: 'danger', class: 'chat-reply-result' }, el('p', null, result.text), ...(action ? [action] : [])), images);
      }
      hand('onSent');
    } finally {
      sending = false; // a throw never leaves the send icon stuck
    }
  }

  /**
   * TASK-CST-002: a one-shot prefill becomes the field's value only while the field is empty;
   * typed text is never replaced and gets a "Vorschlag einfügen" tap instead. Nothing is sent.
   */
  function offer(text) {
    if (typeof text !== 'string' || !text.trim()) return;
    if (draft.trim() === '') { draft = text; suggestion = ''; } else suggestion = text;
    openComposer(null, { refocus: false });
  }

  if (typeof deps.prefill === 'string' && deps.prefill.trim()) draft = deps.prefill;
  openComposer(null, { refocus: false });
  // TASK-CERCHAT-002: a reload waits while text is unsent or a send or dictation is in flight.
  const busy = () => sending || draft.trim() !== '' || attached.length > 0 || (capture !== null && capture.state !== 'idle');
  const setTarget = (value) => { named.textContent = String(value ?? ''); };
  return { node, offer, setTarget, get target() { return named.textContent; }, get busy() { return busy(); }, get draft() { return draft; }, get kept() { return kept; }, get state() { return node.getAttribute('data-reply-state'); } };
}
