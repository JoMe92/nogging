// The PO's orchestrator model switch (console-chat-images-and-model-switch Decision 2, TASK-CIM-004).
// The `orchestrator.model` action's body rule lives in action-body.js; this module holds its handler
// and its audit line. The choice travels to `nogg ticket orchestrator-model --grant <id>` only inside
// the single-use grant, never as an argument. nogg records it, applies it through the orchestrator's
// restart and exact resume, or refuses and changes nothing.
import { runGranted } from '../actions.js';
import { appendAuditLine } from '../audit.js';
import { MODEL_CHOICES } from '../action-body.js';

export const MODEL_OUTCOMES = Object.freeze(['already', 'recorded', 'applied']);
export const MODEL_AUDIT_ACT = 'orchestrator-model';

const TEXT = {
  already: 'Das Modell ist bereits gewählt; nichts wurde neu gestartet.',
  recorded: 'Die Wahl ist gespeichert und gilt beim nächsten Start des Orchestrators.',
  applied: 'Der Orchestrator startet mit dem neuen Modell in derselben Unterhaltung neu.',
};

/**
 * The handler of `orchestrator.model`: run the granted nogg verb and name its outcome.
 * @param {{nogg: {ticket: Function}, stateDir: string, now?: () => number}} deps
 */
export function orchestratorModelHandler(deps) {
  return async ({ params, actionId, sessionHash }) => {
    const outcome = await runGranted(deps, 'orchestrator-model', {
      ticket: null, params: { choice: params.choice, confirmed: params.confirmed === true }, actionId, sessionHash,
    }, []);
    if (outcome.state !== 'done') return outcome;
    const result = outcome.result ?? {};
    if (!MODEL_OUTCOMES.includes(result.outcome)) {
      return { state: 'failed', code: 'bad_output', message: 'nogg named no outcome for the model switch' };
    }
    return { ...outcome, message: TEXT[result.outcome] };
  };
}

const choice = (value) => (MODEL_CHOICES.includes(value) ? value : null);

/**
 * Append the one audit line of a Console model switch: time, session hash, a short device id, the
 * old and the new choice and the outcome (or the refusal code). Its fields are an allow-list.
 * Throws when the line cannot be written safely.
 * @param {string} stateDir
 * @param {{sessionHash: string, device: string | null, from: string | null, to: string, outcome: string}} entry
 * @param {{now?: () => number}} [options]
 */
export function appendModelAudit(stateDir, entry, { now = Date.now } = {}) {
  const word = (value, limit) => (typeof value === 'string' && /^[a-z0-9_]+$/.test(value) ? value.slice(0, limit) : null);
  return appendAuditLine(stateDir, {
    at: new Date(now()).toISOString(),
    act: MODEL_AUDIT_ACT,
    class: 'browser',
    session_hash: typeof entry.sessionHash === 'string' ? entry.sessionHash.slice(0, 16) : null,
    device: typeof entry.device === 'string' ? entry.device.slice(0, 16) : null,
    from: choice(entry.from),
    to: choice(entry.to),
    outcome: word(entry.outcome, 40),
  });
}
