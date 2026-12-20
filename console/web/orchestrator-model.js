// TASK-CIM-004 (console-chat-images-and-model-switch Decision 2): the orchestrator conversation's ⋯
// menu shows "Modell: <name> · <effort>" and opens a small sheet with the allowed choices that
// `nogg orchestrator model` offers. Picking one asks for one confirmation in the sheet, then posts the
// `orchestrator.model` action once. A refusal is a compact notice naming the reason; during the restart
// the chat shows its existing "not running" state. Only the orchestrator conversation gets the entry:
// every other conversation draws nothing and reads nothing, and the orchestrator's is read only when
// the ⋯ menu opens.
import { clear, el } from './dom.js';
import { message as msg } from './messages.js';

/** The fixed refusal reasons the route names; nogg's own text never reaches the page. */
export const REASON_KEYS = Object.freeze(['turn', 'happier', 'resume', 'stop', 'choice', 'busy', 'confirm', 'other', 'failed']);

/** How the PO starts a stopped orchestrator on the host. */
export const START_COMMAND = './scripts/nogg orchestrator run';

export const MODEL_PATH = '/api/v1/planner/orchestrator-model';

/** "<model> · <effort>", or the runtime default's name. */
export function modelText(doc) {
  if (!doc || typeof doc !== 'object') return msg('chat.model.default');
  const model = typeof doc.model === 'string' && doc.model ? doc.model : null;
  if (!model) return msg('chat.model.default');
  return typeof doc.effort === 'string' && doc.effort ? `${model} · ${doc.effort}` : model;
}

/** The name of a choice: its tier word. */
export const choiceName = (choice) => msg('chat.model.choice.' + choice);

/**
 * The ⋯ menu entry and its choice sheet.
 * @param {{fetch: Function, randomUUID: () => string, onDone?: (outcome: string) => void}} deps
 */
export function createModelMenu(deps) {
  const node = el('div', { class: 'chat-model-slot', hidden: '' });
  const entry = el('button', { type: 'button', class: 'chat-model-entry', 'aria-haspopup': 'dialog' }, '');
  const sheet = el('div', { class: 'chat-model-sheet', role: 'dialog', 'aria-label': msg('chat.model.title'), hidden: '' });
  const notice = el('p', { class: 'chat-model-notice', role: 'status' });
  node.append(entry, notice);
  let doc = null;
  let orchestrator = false;
  let posting = false;

  const close = () => { sheet.setAttribute('hidden', ''); clear(sheet); };
  const say = (text) => { notice.textContent = text ?? ''; notice.removeAttribute('data-warning'); };
  /** The orchestrator is stopped: a warning with the host command in the collapsed terminal detail. */
  const warnStopped = () => {
    clear(notice);
    notice.setAttribute('data-warning', 'true');
    notice.append(msg('chat.model.notRunning'), ' ',
      el('details', { class: 'chat-model-terminal' }, el('summary', null, msg('state.terminal')),
        el('code', null, START_COMMAND)));
  };

  async function read() {
    try {
      const answer = await deps.fetch(MODEL_PATH, { headers: { Accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store' });
      const body = answer.status === 200 ? await answer.json() : null;
      doc = body?.model && Array.isArray(body.model.choices) ? body.model : null;
    } catch {
      doc = null;
    }
    entry.textContent = msg('chat.model.entry', { model: doc ? modelText(doc) : '…' });
    if (!doc) say(msg('chat.model.unavailable'));
    return doc;
  }

  async function post(choice) {
    if (posting) return;
    posting = true;
    say(msg('chat.model.working'));
    let result = null;
    try {
      const tokenAnswer = await deps.fetch('/api/v1/csrf', { credentials: 'same-origin', cache: 'no-store' });
      const { token } = tokenAnswer.status === 200 ? await tokenAnswer.json() : {};
      if (typeof token !== 'string') throw new Error(msg('reply.noToken'));
      const answer = await deps.fetch(MODEL_PATH, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-Nogg-Csrf': token },
        body: JSON.stringify({ idempotency_key: deps.randomUUID(), choice, confirmed: true }),
      });
      let body = null;
      try { body = await answer.json(); } catch { /* not JSON */ }
      if (answer.status === 200 && body?.result?.outcome) {
        result = body.result.outcome;
        if (result === 'recorded_not_running') warnStopped();
        else say(msg('chat.model.' + result));
      } else {
        say(msg('chat.model.failed', { reason: msg('chat.model.reason.' + (REASON_KEYS.includes(body?.error?.reason) ? body.error.reason
          : answer.status === 429 ? 'busy' : 'failed')) }));
      }
    } catch (error) {
      say(msg('chat.model.failed', { reason: msg('chat.model.reason.failed') }));
    } finally {
      posting = false;
    }
    close();
    await read();
    if (result) deps.onDone?.(result);
  }

  function confirmRow(choice) {
    clear(sheet);
    const apply = el('button', { type: 'button', class: 'chat-model-apply' }, msg('chat.model.apply'));
    const cancel = el('button', { type: 'button', class: 'chat-model-cancel' }, msg('chat.model.cancel'));
    apply.addEventListener('click', async () => { apply.setAttribute('disabled', ''); await post(choice); });
    cancel.addEventListener('click', () => listChoices());
    sheet.append(el('p', { class: 'chat-model-confirm' }, msg('chat.model.confirm', { choice: choiceName(choice) })), apply, cancel);
  }

  function listChoices() {
    clear(sheet);
    const rows = (doc?.choices ?? []).map((item) => {
      const current = item.choice === doc.current;
      const button = el('button', { type: 'button', class: 'chat-model-choice', 'data-choice': item.choice,
        ...(current ? { 'aria-current': 'true' } : {}) },
      el('span', { class: 'chat-model-choice-name' }, choiceName(item.choice)),
      el('span', { class: 'chat-model-choice-model' }, item.choice === 'default' ? msg('chat.model.default') : modelText(item)),
      current ? el('span', { class: 'chat-model-choice-current' }, msg('chat.model.current')) : null);
      button.addEventListener('click', () => { if (!current) confirmRow(item.choice); });
      return button;
    });
    const cancel = el('button', { type: 'button', class: 'chat-model-cancel' }, msg('chat.model.cancel'));
    cancel.addEventListener('click', close);
    sheet.append(el('h2', { class: 'chat-model-title' }, msg('chat.model.title')), ...rows, cancel);
    sheet.removeAttribute('hidden');
  }

  entry.addEventListener('click', async () => {
    say('');
    if (!doc) await read();
    if (doc) listChoices();
  });

  return {
    node,
    sheet,
    /** Show the entry for the orchestrator conversation only; nothing is read until the menu opens. */
    update(isOrchestrator) {
      orchestrator = isOrchestrator === true;
      if (!orchestrator) {
        node.setAttribute('hidden', '');
        close();
        return;
      }
      node.removeAttribute('hidden');
      if (!doc) entry.textContent = msg('chat.model.entry', { model: '…' });
    },
    /** The ⋯ menu opened: read the current model and the choices again (orchestrator only). */
    async refresh() {
      if (orchestrator) await read();
    },
  };
}
