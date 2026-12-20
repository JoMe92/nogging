// The PO's orchestrator model switch (console-chat-images-and-model-switch Decision 2, TASK-CIM-004).
// The `orchestrator.model` action's body rule lives in action-body.js; this module holds its handler
// and its audit line. The choice travels to `nogg ticket orchestrator-model --grant <id>` only inside
// the single-use grant, never as an argument. nogg records it, applies it through the orchestrator's
// restart and exact resume, or refuses and changes nothing.
import { runGranted } from '../actions.js';
import { appendAuditLine } from '../audit.js';
import { MODEL_CHOICES } from '../action-body.js';

export const MODEL_OUTCOMES = Object.freeze(['already', 'recorded', 'recorded_not_running', 'applied']);
export const MODEL_AUDIT_ACT = 'orchestrator-model';

const TEXT = {
  already: 'Das Modell ist bereits gewählt; nichts wurde neu gestartet.',
  recorded: 'Die Wahl ist gespeichert und gilt beim nächsten Start des Orchestrators.',
  applied: 'Der Orchestrator startet mit dem neuen Modell in derselben Unterhaltung neu.',
  recorded_not_running: 'Gespeichert, aber der Orchestrator ist gestoppt; starte ihn auf dem Host mit ./scripts/nogg orchestrator run.',
};

/** The fixed notice of a restart that failed after the choice was recorded; nogg's own text never passes. */
export const RESTART_FAILED_TEXT = 'Der Neustart ist fehlgeschlagen; die Wahl ist gespeichert und gilt beim nächsten Start des Orchestrators.';

/** The result fields that reach the browser; `restart_error` (free text) becomes `restart_failed`. */
const RESULT_FIELDS = ['schema_version', 'from', 'to', 'agent', 'model', 'effort', 'outcome'];

/**
 * The fixed reason word of a refusal or failure: the browser never sees nogg's own text, which can
 * name host paths or session ids.
 */
export const REASONS = Object.freeze({
  turn: 'Der Orchestrator arbeitet gerade; versuche es, wenn er frei ist.',
  happier: 'Unter Happier-Steuerung wird nicht umgestellt.',
  resume: 'Die Unterhaltung lässt sich nicht sicher fortsetzen.',
  stop: 'Ein Stopp des Orchestrators ist nicht abgeschlossen.',
  choice: 'Diese Wahl ist nicht erlaubt.',
  busy: 'Eine andere Umstellung läuft gerade.',
  confirm: 'Die Umstellung braucht deine Bestätigung.',
  self: 'Aus der eigenen Sitzung des Orchestrators wird nicht umgestellt.',
  other: 'Die Umstellung wurde abgelehnt; nichts wurde geändert.',
  failed: 'Die Umstellung kam zu keinem Ergebnis.',
});

/** The reason key of a refusal from its code and nogg's text (read, never passed on). */
export function reasonOf(code, text) {
  const t = String(text ?? '');
  if (code === 'not_confirmed') return 'confirm';
  if (code !== 'model_refused') return 'failed';
  if (/from within the orchestrator's own session/.test(t)) return 'self';
  if (/middle of a turn/.test(t)) return 'turn';
  if (/Happier/.test(t)) return 'happier';
  if (/exact resume|stopped during this switch/.test(t)) return 'resume';
  if (/unreconciled/.test(t)) return 'stop';
  if (/not an allowed orchestrator model choice/.test(t)) return 'choice';
  if (/another `orchestrator start`|changed during this switch/.test(t)) return 'busy';
  return 'other';
}

/**
 * The handler of `orchestrator.model`: run the granted nogg verb and name its outcome.
 * @param {{nogg: {ticket: Function}, stateDir: string, now?: () => number}} deps
 */
export function orchestratorModelHandler(deps) {
  return async ({ params, actionId, sessionHash }) => {
    const outcome = await runGranted(deps, 'orchestrator-model', {
      ticket: null, params: { choice: params.choice, confirmed: params.confirmed === true }, actionId, sessionHash,
    }, []);
    if (outcome.state !== 'done') {
      const reason = outcome.state === 'refused' ? reasonOf(outcome.code, outcome.message) : 'failed';
      return { ...outcome, message: REASONS[reason], reason };
    }
    const result = outcome.result ?? {};
    if (!MODEL_OUTCOMES.includes(result.outcome)) {
      return { state: 'failed', code: 'bad_output', message: 'nogg named no outcome for the model switch' };
    }
    const safe = Object.fromEntries(RESULT_FIELDS.filter((k) => k in result).map((k) => [k, result[k]]));
    safe.restart_failed = typeof result.restart_error === 'string' && result.restart_error !== '';
    const message = safe.restart_failed && result.outcome === 'recorded' ? RESTART_FAILED_TEXT : TEXT[result.outcome];
    return { ...outcome, result: safe, message };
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
