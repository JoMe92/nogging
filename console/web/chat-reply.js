// Replying to the recorded orchestrator, Planner or Lead from the chat view (console-chat-send-and-voice Decision 2,
// TASK-CVS-002; console-agent-chat Decision 2, TASK-CAG-002). The transcript stays read-only; this flow sits below it and has four steps:
//
//   compose  one compact row at once (TASK-CPX-001): a text field that grows with its text to a
//            bounded height, a 44 px send control, dictation as an icon when offered, and the byte
//            counter only near the limit; no Reply step, no heading, no visible label or hint
//   step-up  the owner pastes a fresh code (or link) from `nogg console login`; the Console answers
//            with a short grant bound to this browser session, device and origin
//   confirm  in place (TASK-CPY-001): one line above the read-only field names the recipient, with
//            "Senden" and "Zurück"; the gated reason is the confirmation's accessible description
//   result   started / queued go to the transcript as the pending message, with no notice; unverified
//            and refusals keep a notice; after a send the field is empty and blurred, never refocused
//
// TASK-CCU-006: the flow lives in the chat dock, which stays at the edge of the chat view while the
// transcript scrolls. `data-reply-state` names the step: `ready` (the composer row, also
// after a send, with its result above the row), `step-up` and `confirm`. Focus follows the step, and the composer stays above an open phone keyboard.
//
// Send asks for an explicit confirmation of this one message first. The draft lives only in this
// page's memory: it is never written to storage, and it is cleared after a send. After an unverified
// send the result offers the exact unsent text back (TASK-AIL-005); that kept text lives in this
// flow's memory only and is dropped with the page or by a later started or queued send. Every browser
// facility is passed in, so the flow is testable without a browser.
import { el, clear } from './dom.js';
import { button, field, notice, textarea, input } from './components.js';
import { message as msg } from './messages.js';
import { createDictateControl } from './chat-voice.js';
import { chatAccessState, chatStateNotice } from './chat-access.js';

export const REPLY_MAX_BYTES = 4096;
/** The byte counter shows only from this many bytes on (TASK-CPX-001). */
export const REPLY_COUNTER_FROM = REPLY_MAX_BYTES - 512;
const CODE = /^[A-Za-z0-9_-]{43}$/;

/**
 * The dock's composer before the first read names the conversation (TASK-CPY-001): the field and the
 * send icon are there from the first paint, but inactive. It sends nothing and holds no draft.
 */
export function inactiveComposer() {
  const text = textarea({ rows: 1, class: 'chat-reply-text', disabled: '', 'aria-label': msg('reply.textLabel') });
  const send = button({ label: '\u27A4', variant: 'primary', class: 'chat-reply-send-inactive', 'aria-label': msg('reply.send'), title: msg('reply.send') });
  send.setAttribute('disabled', '');
  return el('div', { class: 'chat-reply-inactive' }, el('div', { class: 'chat-reply-row' }, text, send));
}

/** One short line for a conversation that cannot be answered from here (a Pi orchestrator, a specialist). */
export function noReplyLine() {
  return el('p', { class: 'ds-hint chat-reply-none' }, msg('reply.cannotAnswer'));
}

/** The code in what the owner pasted: a bare code, or a login link with `#login=<code>`. */
export function stepUpCodeFrom(value) {
  const text = String(value ?? '').trim();
  if (CODE.test(text)) return text;
  const at = text.lastIndexOf('#login=');
  const code = at >= 0 ? text.slice(at + '#login='.length) : '';
  return CODE.test(code) ? code : null;
}

export const byteLength = (text) => new TextEncoder().encode(String(text ?? '')).length;

/** What the owner reads after a send, by its result or refusal code. */
export function resultText(answer) {
  if (answer?.result === 'started') return { kind: 'success', text: msg('reply.started') };
  if (answer?.result === 'queued') return { kind: 'success', text: msg('reply.queued') };
  if (answer?.result === 'unverified') return { kind: 'warning', text: msg('reply.unverified') };
  const code = answer?.error?.code;
  if (code === 'step_up_required') return { kind: 'warning', text: msg('reply.stepUpAgain') };
  // A device without an owner cookie on this origin (never enrolled here, or revoked) needs enrolment or
  // pairing, not a login: the result carries the same link the Waiting-for-you list offers.
  if (code === 'owner_required') return { kind: 'danger', text: msg('reply.notEnrolled'), action: { href: '#/devices', label: msg('waiting.enrol') } };
  if (code === 'login_required') return { kind: 'danger', text: msg('reply.loginEnded'), action: { href: '#/login', label: msg('chat.loginAction') } };
  return { kind: 'danger', text: msg('reply.refused', { reason: String(answer?.error?.message ?? code ?? '') }) };
}

/**
 * @param {{target: string, identity: {agent: string, conversation: string},
 *   deps: {fetch: Function, confirm: (text: string) => boolean, randomUUID: () => string, media?: object}}} options
 * `deps.confirm` is used only by dictation's one-time cloud consent; a send is confirmed in the page.
 */
export function createReplyFlow({ target, identity, deps }) {
  const node = el('section', { class: 'chat-reply', 'aria-label': msg('reply.label') });
  let stepUp = null;
  let draft = '';
  let drawn = 0;
  let kept = ''; // the text of an unverified send, offered back once; page memory only

  /** The form token, or `{failed}` with the status (0 when the request never answered). */
  async function formToken() {
    try {
      const tokenAnswer = await deps.fetch('/api/v1/csrf', { credentials: 'same-origin', cache: 'no-store' });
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
    const answer = await deps.fetch(path, {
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
    // A dictation grant covers one recognized utterance; a send or cancel drops it too.
    stepUp = null;
    return openComposer(note, { refocus, blur });
  }

  // TASK-AIG-003: the composer is drawn at once; the dictation slot fills when its one status read answers.
  function openComposer(note = null, { refocus = true, blur = false } = {}) {
    return showComposer(deps.media ? voiceStatus() : null, note, { refocus, blur });
  }

  /** Dictation's step-up; on success it returns to the composer with the draft and the microphone. */
  function showStepUp() {
    clear(node);
    node.setAttribute('data-reply-state', 'step-up');
    const code = input({ autocomplete: 'one-time-code', spellcheck: 'false', class: 'chat-reply-code' });
    const problem = el('p', { class: 'ds-problem', role: 'alert' });
    const access = el('div', { class: 'chat-reply-access' });
    const confirmButton = button({ label: msg('reply.stepUp'), variant: 'primary', class: 'chat-reply-step-up' });
    confirmButton.addEventListener('click', async () => {
      const value = stepUpCodeFrom(code.value);
      if (!value) { problem.textContent = msg('reply.badCode'); return; }
      confirmButton.setAttribute('disabled', '');
      try {
        const answer = await post('/api/v1/planner/chat-send/step-up', { code: value });
        code.value = '';
        if (answer.status !== 200 || typeof answer.body.step_up !== 'string') {
          const state = chatAccessState({ status: answer.status, code: answer.body?.error?.code });
          // An unenrolled device or an ended login needs the owner elsewhere, not another code.
          if (state === 'enroll' || state === 'login') {
            problem.textContent = '';
            clear(access);
            access.appendChild(chatStateNotice(state));
          } else problem.textContent = answer.body?.error?.message ?? msg('reply.stepUpFailed');
          return;
        }
        stepUp = answer.body.step_up;
        await openComposer();
      } catch {
        problem.textContent = msg('reply.stepUpFailed');
      } finally {
        confirmButton.removeAttribute('disabled');
      }
    });
    node.append(el('h2', null, msg('reply.stepUpTitle')), el('p', { class: 'ds-hint' }, msg('reply.stepUpHint')),
      field({ id: 'chat-reply-code', label: msg('reply.codeLabel'), control: code }), problem, access,
      el('div', { class: 'chat-reply-actions' }, confirmButton,
        button({ label: msg('reply.cancel'), variant: 'quiet', on: { click: () => openComposer() } })));
    code.addEventListener('focus', () => reveal(code));
    focus(code);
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
    clear(node);
    node.setAttribute('data-reply-state', 'ready');
    // No visible label or hint: the label stays the field's accessible name (TASK-CPX-001).
    const text = textarea({ rows: 1, value: draft, class: 'chat-reply-text', maxlength: String(REPLY_MAX_BYTES),
      'aria-label': msg('reply.textLabel'), placeholder: msg('reply.placeholder', { target }) });
    text.value = draft; // Back from the confirmation returns to the same draft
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
      if (draft.trim()) sendButton.removeAttribute('disabled'); else sendButton.setAttribute('disabled', '');
      grow();
    };
    text.addEventListener('input', count);
    text.addEventListener('focus', () => reveal(text));
    count();
    // Dictation keeps its step-up: without a grant the composer offers a way to get one, not a microphone.
    const unlockButton = () => button({ label: '\u{1F3A4}', variant: 'quiet', class: 'chat-reply-voice-unlock',
      'aria-label': msg('reply.voiceUnlock'), title: msg('reply.voiceUnlock'),
      on: { click: () => { count(); showStepUp(); } } });
    // Once the server spent the grant, swap the microphone for the step-up in place; the draft stays.
    const voiceSlot = el('div', { class: 'chat-reply-voice' });
    const spent = () => { stepUp = null; clear(voiceSlot); voiceSlot.append(unlockButton(), dictate.live); };
    let dictate = null;
    let known = voice && typeof voice.then === 'function' ? null : voice;
    const fill = (status) => {
      known = status;
      if (!status) { clear(voiceSlot); return; }
      dictate = stepUp ? createDictateControl({ stepUp: () => stepUp, getDraft: () => text.value ?? '', post, status,
        setDraft: (value) => { text.value = value; count(); }, deps: { media: deps.media, confirm: deps.confirm }, onSpent: spent }) : null;
      clear(voiceSlot);
      voiceSlot.append(dictate ? dictate.node : unlockButton());
    };
    sendButton.addEventListener('click', () => {
      count();
      if (!draft.trim()) { problem.textContent = msg('reply.empty'); return; }
      if (byteLength(draft) > REPLY_MAX_BYTES) { problem.textContent = msg('reply.tooLong', { max: REPLY_MAX_BYTES }); return; }
      if (/^\s*[!/]/.test(draft)) { problem.textContent = msg('reply.commandPrefix'); return; }
      dictate?.capture.cancel();
      showConfirm(known);
    });
    text.setAttribute('id', 'chat-reply-text');
    node.append(...(note ? [note] : []), problem, counter,
      el('div', { class: 'chat-reply-row' }, text, clearButton, ...(voice ? [voiceSlot] : []), sendButton));
    // Enter adds a new line on every width: no key handler sends, so a phone's return key never does.
    if (refocus) focus(text);
    // After a send the field lets go of the focus, so a phone keyboard closes (TASK-CPY-001).
    if (blur) { try { text.blur?.(); } catch { /* best effort */ } }
    if (known) fill(known);
    // The returned promise settles once the slot is filled, for a caller that wants to wait for it.
    else if (voice) return voice.then((status) => { if (drawn === mine) fill(status); });
    return Promise.resolve();
  }

  /** The in-app confirmation of this one message, in place: Back sends nothing and keeps the draft. */
  function showConfirm(voice) {
    clear(node);
    node.setAttribute('data-reply-state', 'confirm');
    const shown = draft;
    const sendNow = button({ label: msg('reply.confirmSend'), variant: 'primary', class: 'chat-reply-confirm-send' });
    const back = button({ label: msg('reply.confirmBack'), variant: 'quiet', class: 'chat-reply-confirm-back',
      on: { click: () => showComposer(voice, null) } });
    let sent = false;
    sendNow.addEventListener('click', async () => {
      if (sent) return; // one tap sends once; a second tap posts nothing more
      sent = true;
      sendNow.setAttribute('disabled', '');
      back.setAttribute('disabled', '');
      // A fresh key per confirmed attempt: a refused attempt is not cached, so a retry sends anew.
      const key = deps.randomUUID().toLowerCase();
      // The token step comes first and outside the "may have reached" handling: a failure here sent nothing.
      const got = await formToken();
      if (got.failed !== undefined) {
        const login = got.failed === 401 ? resultText({ error: { code: 'login_required' } }) : null;
        const text = login ? login.text : msg('reply.nothingSent');
        const link = login ? el('a', { class: 'ds-btn ds-btn-secondary chat-reply-result-action', href: login.action.href }, login.action.label) : null;
        showComposer(voice, notice({ kind: login ? 'danger' : 'warning', class: 'chat-reply-result' }, el('p', null, text), ...(link ? [link] : [])),
          { refocus: false });
        return;
      }
      let answer;
      try {
        answer = (await post('/api/v1/planner/chat-send/' + encodeURIComponent(target), {
          idempotency_key: key, text: shown, confirmed: true, agent: identity.agent, conversation: identity.conversation,
        }, got)).body;
      } catch {
        answer = { result: 'unverified' };
      }
      const result = resultText(answer);
      // TASK-CPX-007: a started, queued or unverified send hands its text to the transcript as a
      // pending owner message (page memory only); a refusal hands nothing.
      if (['started', 'queued', 'unverified'].includes(answer?.result)) {
        try { deps.onPending?.({ text: shown, result: answer.result }); } catch { /* the transcript is a courtesy */ }
      }
      if (answer?.result) draft = '';
      kept = answer?.result === 'unverified' ? shown : answer?.result ? '' : kept;
      const restore = kept ? button({ label: msg('reply.restore'), variant: 'quiet', class: 'chat-reply-restore',
        on: { click: () => { draft = kept; kept = ''; openComposer(); } } }) : null;
      const action = result.action ? el('a', { class: 'ds-btn ds-btn-secondary chat-reply-result-action', href: result.action.href }, result.action.label) : null;
      // TASK-CPY-001: started or queued is shown by the pending message alone; unverified and refusals keep their notice.
      const quiet = answer?.result === 'started' || answer?.result === 'queued';
      idle(quiet ? null : notice({ kind: result.kind, class: 'chat-reply-result' }, el('p', null, result.text), ...(action ? [action] : []), ...(restore ? [restore] : [])),
        { refocus: false, blur: Boolean(answer?.result) });
      try { deps.onSent?.(); } catch { /* the next read still comes on its own pace */ }
    });
    // The field keeps the exact text, read-only; textContent and value only, never markup.
    const exact = textarea({ rows: 1, class: 'chat-reply-text chat-reply-confirm-text', readonly: '', 'aria-label': msg('reply.textLabel') });
    exact.textContent = shown;
    exact.value = shown;
    const reason = el('p', { class: 'chat-reply-reason', id: 'chat-reply-reason' }, msg('reply.gatedReason'));
    const to = el('p', { class: 'chat-reply-confirm-to', id: 'chat-reply-confirm-to' }, msg('reply.confirmTo', { agent: who(), target }));
    node.append(el('div', { class: 'chat-reply-confirm', role: 'group', 'aria-labelledby': 'chat-reply-confirm-to', 'aria-describedby': 'chat-reply-reason' },
      to, sendNow, back), reason, el('div', { class: 'chat-reply-row' }, exact));
    focus(sendNow);
  }

  openComposer(null, { refocus: false });
  return { node, get draft() { return draft; }, get kept() { return kept; }, get stepUp() { return stepUp; }, get state() { return node.getAttribute('data-reply-state'); } };
}
