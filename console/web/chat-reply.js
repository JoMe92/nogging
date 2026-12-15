// Replying to the recorded orchestrator, Planner or Lead from the chat view (console-chat-send-and-voice Decision 2,
// TASK-CVS-002; console-agent-chat Decision 2, TASK-CAG-002). The transcript stays read-only; this flow sits below it and has four steps:
//
//   idle     a Reply button only
//   step-up  the owner pastes a fresh code (or link) from `nogg console login`; the Console answers
//            with a short grant bound to this browser session, device and origin
//   compose  the separate message composer: bounded text, a byte counter, Send
//   result   started / queued / unverified, or the refusal; the grant is used up either way
//
// TASK-CCU-006: the flow lives in the chat dock, which stays at the edge of the chat view while the
// transcript scrolls. `data-reply-state` names the step: `gated` (Reply and the reason, no composer),
// `step-up`, `ready` (the composer) and `consumed` (a send spent the grant: gated again until the
// next step-up). Focus follows the step, and the composer stays above an open phone keyboard.
//
// Send asks for an explicit confirmation of this one message first. The draft lives only in this
// page's memory: it is never written to storage, and it is cleared after a send. Every browser
// facility is passed in, so the flow is testable without a browser.
import { el, clear } from './dom.js';
import { button, field, notice, textarea, input } from './components.js';
import { message as msg } from './messages.js';
import { createDictateControl } from './chat-voice.js';
import { chatAccessState, chatStateNotice } from './chat-access.js';

export const REPLY_MAX_BYTES = 4096;
const CODE = /^[A-Za-z0-9_-]{43}$/;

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
  return { kind: 'danger', text: msg('reply.refused', { reason: String(answer?.error?.message ?? code ?? '') }) };
}

/**
 * @param {{target: string, identity: {agent: string, conversation: string},
 *   deps: {fetch: Function, confirm: (text: string) => boolean, randomUUID: () => string}}} options
 */
export function createReplyFlow({ target, identity, deps }) {
  const node = el('section', { class: 'chat-reply', 'aria-label': msg('reply.label') });
  let stepUp = null;
  let draft = '';

  async function post(path, body) {
    const tokenAnswer = await deps.fetch('/api/v1/csrf', { credentials: 'same-origin', cache: 'no-store' });
    if (tokenAnswer.status !== 200) return { status: tokenAnswer.status, body: { error: { code: 'no_token', message: msg('reply.noToken') } } };
    const { token } = await tokenAnswer.json();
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

  function idle(note = null, { consumed = false, refocus = false } = {}) {
    stepUp = null;
    clear(node);
    node.setAttribute('data-reply-state', consumed ? 'consumed' : 'gated');
    const open = button({ label: msg('reply.open'), variant: 'primary', class: 'chat-reply-open', on: { click: showStepUp } });
    node.append(...(note ? [note] : []),
      el('p', { class: 'ds-hint chat-reply-reason' }, msg(consumed ? 'reply.consumedReason' : 'reply.gatedReason')), open);
    if (refocus) focus(open);
  }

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
        showComposer(await voiceStatus());
      } catch {
        problem.textContent = msg('reply.stepUpFailed');
      } finally {
        confirmButton.removeAttribute('disabled');
      }
    });
    node.append(el('h2', null, msg('reply.stepUpTitle')), el('p', { class: 'ds-hint' }, msg('reply.stepUpHint')),
      field({ id: 'chat-reply-code', label: msg('reply.codeLabel'), control: code }), problem, access,
      el('div', { class: 'chat-reply-actions' }, confirmButton,
        button({ label: msg('reply.cancel'), variant: 'quiet', on: { click: () => idle(null, { refocus: true }) } })));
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

  function showComposer(voice = null) {
    clear(node);
    node.setAttribute('data-reply-state', 'ready');
    const text = textarea({ rows: 5, value: draft, class: 'chat-reply-text', maxlength: String(REPLY_MAX_BYTES) });
    const counter = el('p', { class: 'ds-counter' });
    const problem = el('p', { class: 'ds-problem', role: 'alert' });
    const sendButton = button({ label: msg('reply.send'), variant: 'primary', class: 'chat-reply-send' });
    const count = () => {
      draft = text.value ?? '';
      counter.textContent = `${byteLength(draft)} / ${REPLY_MAX_BYTES}`;
    };
    text.addEventListener('input', count);
    text.addEventListener('focus', () => reveal(text));
    count();
    const dictate = voice ? createDictateControl({ stepUp: () => stepUp, getDraft: () => text.value ?? '', post, status: voice,
      setDraft: (value) => { text.value = value; count(); }, deps: { media: deps.media, confirm: deps.confirm } }) : null;
    sendButton.addEventListener('click', async () => {
      count();
      if (!draft.trim()) { problem.textContent = msg('reply.empty'); return; }
      if (byteLength(draft) > REPLY_MAX_BYTES) { problem.textContent = msg('reply.tooLong', { max: REPLY_MAX_BYTES }); return; }
      if (/^\s*[!/]/.test(draft)) { problem.textContent = msg('reply.commandPrefix'); return; }
      const who = identity.agent === 'codex' ? 'Codex' : identity.agent === 'pi' ? 'Pi' : 'Claude';
      if (!deps.confirm(msg('reply.confirm', { agent: who, target, bytes: byteLength(draft) }) + '\n\n' + draft)) return;
      dictate?.capture.cancel();
      sendButton.setAttribute('disabled', '');
      // A fresh key per confirmed attempt: a refused attempt is not cached, so a retry sends anew.
      const key = deps.randomUUID().toLowerCase();
      let answer;
      try {
        answer = (await post('/api/v1/planner/chat-send/' + encodeURIComponent(target), {
          step_up: stepUp, idempotency_key: key, text: draft, confirmed: true, agent: identity.agent, conversation: identity.conversation,
        })).body;
      } catch {
        answer = { result: 'unverified' };
      }
      // The grant is used up by any answer; a new message needs a new step-up.
      const shown = resultText(answer);
      if (answer?.result) draft = '';
      idle(notice({ kind: shown.kind, class: 'chat-reply-result' }, el('p', null, shown.text)), { consumed: true, refocus: true });
    });
    node.append(el('h2', null, msg('reply.composeTitle', { target })),
      field({ id: 'chat-reply-text', label: msg('reply.textLabel'), control: text, hint: msg('reply.textHint') }), counter,
      ...(dictate ? [dictate.node] : []), problem,
      el('div', { class: 'chat-reply-actions' }, sendButton,
        button({ label: msg('reply.cancel'), variant: 'quiet', on: { click: () => { dictate?.capture.cancel(); draft = ''; idle(null, { refocus: true }); } } })));
    focus(text);
  }

  idle();
  return { node, get draft() { return draft; }, get stepUp() { return stepUp; }, get state() { return node.getAttribute('data-reply-state'); } };
}
