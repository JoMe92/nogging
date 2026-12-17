// TASK-AJA-001: session-status and open-question presentation for the chat view, separate from the
// transcript panel. chat.js re-exports these functions unchanged; this module imports nothing from it.
import { el, clear } from './dom.js';
import { message as msg } from './messages.js';

/** TASK-CX3-003: whether the newest runtime question in `messages` has no answer after it. */
export function openQuestion(messages) {
  for (let at = (messages?.length ?? 0) - 1; at >= 0; at -= 1) {
    if (messages[at]?.kind === 'answer') return false;
    if (messages[at]?.kind === 'question') return true;
  }
  return false;
}

/** TASK-CX3-003: the compact line for an open question while the session waits for input, or null.
 * It names that the answer is given at the terminal and links the session page. */
export function questionLine(messages, session) {
  if (!openQuestion(messages) || session?.status !== 'needs_input' || typeof session?.name !== 'string') return null;
  return el('p', { class: 'chat-question-line', role: 'status' }, msg('chat.questionOpen'), ' ',
    el('a', { href: '#/session/' + encodeURIComponent(session.name) }, msg('chat.questionOpenLink')));
}

/** TASK-CX4-004: the session named `name` in a session-list answer's groups, or null. */
export function findSession(data, name) {
  return Object.values(data?.groups ?? {}).flat().find((item) => item?.name === name) ?? null;
}

/**
 * TASK-CX4-004: one compact status line at the newest end of the conversation: "{agent} arbeitet …"
 * while the session's status is `working`; TASK-CX5-002 adds `limit` and `needs_input` without an open
 * question dialog (that one keeps its own question line), the latter with a link to the session page.
 * It is not a message and not counted as unread; it is announced once when it appears or its status
 * changes (a fresh live region node), never again while the status stays, and is removed for any
 * other, unknown or missing status. `update(session, agent, { questionOpen })` applies one status.
 */
export function createWorkingLine() {
  const node = el('div', { class: 'chat-working-slot' });
  let shown = null;
  const stateOf = (session, questionOpen) => {
    const status = session?.status;
    if (status === 'working' || status === 'limit') return status;
    if (status === 'needs_input' && !questionOpen && typeof session?.name === 'string') return 'needs_input';
    return null;
  };
  return {
    node,
    get working() { return shown?.state === 'working'; },
    get state() { return shown?.state ?? null; },
    update(session, agent, { questionOpen = false } = {}) {
      const state = stateOf(session, questionOpen);
      if (shown && shown.state !== state) { clear(node); shown = null; }
      if (!state) return;
      const key = { working: 'chat.working', limit: 'chat.limit', needs_input: 'chat.terminalWait' }[state];
      const text = msg(key, { agent: agent || session?.name || '' });
      if (shown) {
        // The same status again changes nothing, so it is not announced again.
        if (shown.text.textContent !== text) shown.text.textContent = text;
        return;
      }
      const label = el('span', { class: 'chat-working-text' }, text);
      shown = { state, text: label };
      const line = state === 'working'
        ? el('p', { class: 'chat-working-line', role: 'status' }, el('span', { class: 'chat-working-dots', 'aria-hidden': 'true' }), label)
        : el('p', { class: 'chat-working-line chat-status-' + state.replace('_', '-'), role: 'status' }, label,
          state === 'needs_input' ? el('a', { href: '#/session/' + encodeURIComponent(session.name) }, msg('chat.questionOpenLink')) : null);
      node.appendChild(line);
    },
  };
}
