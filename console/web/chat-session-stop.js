// "Sitzung beenden" in a conversation's ⋯ menu (console-chat-images-and-model-switch Decision 3,
// TASK-CIM-005). Only a Planner session the Console started (planning id `console-<8 hex>`) that
// has not ended offers it; never the orchestrator or a Lead. One confirmation, then `session.stop`
// on the owner's planner path with the launch (`started_at`) the owner saw; nogg refuses a session
// without a start receipt, a changed launch and a planning-lock holder, and keeps the worktree.
import { el } from './dom.js';
import { message as t } from './messages.js';
import { plainText } from './ticket-format.js';

export const STOP_PATH = '/api/v1/planner/actions/session.stop';
const CONSOLE_PLANNING_ID = /^console-[0-9a-f]{8}$/;

/** Whether a session row is a Console-started Planner session that may still be stopped. */
export function consoleStarted(row) {
  return Boolean(row) && typeof row === 'object' && row.role === 'planning'
    && typeof row.planning_id === 'string' && CONSOLE_PLANNING_ID.test(row.planning_id)
    && row.state !== 'ended' && typeof row.started_at === 'string' && row.started_at !== '';
}

/** The outcome of a stop, in words. */
export function stopOutcome(ended) {
  if (!ended || ended.state === 'cancelled') return '';
  if (ended.state === 'done') return t('chat.stopSession.done');
  const reason = (typeof ended.message === 'string' ? plainText(ended.message, 300) : '') || ended.code || t('chat.stopSession.failed');
  return t('chat.stopSession.refused', { reason });
}

/**
 * The ⋯ menu entry for one session row, or null when the row is not Console-started.
 * @param {{name: string, row: object, run: (request: object) => Promise<object>, onOutcome: (text: string) => void}} options
 */
export function stopSessionButton({ name, row, run, onOutcome }) {
  if (!consoleStarted(row)) return null;
  const button = el('button', { type: 'button', class: 'chat-stop-session' }, t('chat.stopSession'));
  let busy = false;
  button.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    button.setAttribute('disabled', '');
    try {
      const ended = await run({ name: 'session.stop', path: STOP_PATH, confirm: true,
        fields: { session: name, instance: row.started_at, confirmed: true },
        title: t('chat.stopSession.title'), lines: [t('chat.stopSession.confirm', { title: row.planning_id })],
        ask: t('chat.stopSession.ask') });
      const text = stopOutcome(ended);
      if (text) onOutcome(text);
    } finally {
      busy = false;
      button.removeAttribute('disabled');
    }
  });
  return button;
}
