import { message } from './messages.js';
// The settings request on "Models per tier" (console-settings-and-polish Decision 3), as a pure
// model: the form's choices for one harness and tier, the request its choices make, the exact key
// and value the confirmation names, the result sentence, and the pending requests. No DOM and no
// fetch; the view (views/settings.js) puts every string in as text. The rules here only shape the
// form: nogg's own tier_overrides check (`bad_setting`) stays the rule.

/** The harnesses a request may name: Antigravity and Pi are never overridden. */
export const REQUEST_HARNESSES = Object.freeze([
  Object.freeze({ value: 'claude', label: 'Claude' }),
  Object.freeze({ value: 'codex', label: 'Codex' }),
]);
export const REQUEST_TIERS = Object.freeze(['routine', 'standard', 'complex']);
/** Each harness's effort set, as nogg's model table names it. */
export const EFFORTS = Object.freeze({
  claude: Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']),
  codex: Object.freeze(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']),
});
/** The choice values that are not a model or an effort. */
export const KEEP = '';
export const TABLE = 'table';
export const OTHER = 'other';
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,119}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/;

const asObject = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
const asArray = (value) => (Array.isArray(value) ? value : []);
const text = (value) => (typeof value === 'string' && value ? value : null);

/** The table's own model of a cell: the overridden cell names it as `table_model`. */
const tableModel = (cell) => text(cell.model_source === 'project' ? cell.table_model : cell.model);

/**
 * The model choices of one harness: keep, the models the table names for that harness (each tier's
 * table model, once), the table default, and "Other".
 */
export function modelChoices(models, harness) {
  const cells = asObject(asObject(models)[harness]);
  const names = [...new Set(REQUEST_TIERS.map((tier) => tableModel(asObject(cells[tier]))).filter(Boolean))];
  return [
    { value: KEEP, label: message('settings.keep') },
    ...names.map((name) => ({ value: name, label: name })),
    { value: TABLE, label: message('settings.tableDefault') },
    { value: OTHER, label: message('settings.other') },
  ];
}

/** The effort choices of one harness: keep, the table default, and its effort set. */
export function effortChoices(harness) {
  return [
    { value: KEEP, label: message('settings.keep') },
    { value: TABLE, label: message('settings.tableDefault') },
    ...(EFFORTS[harness] ?? []).map((effort) => ({ value: effort, label: effort })),
  ];
}

/** The project's override of one tier and harness now, as the routing answer shows it. */
export function currentOverride(models, harness, tier) {
  const cell = asObject(asObject(asObject(models)[harness])[tier]);
  const entry = {};
  if (cell.model_source === 'project' && text(cell.model)) entry.model = cell.model;
  if (cell.effort_source === 'project' && text(cell.effort)) entry.effort = cell.effort;
  return entry;
}

/**
 * The request the form's choices make, or the problem that keeps it from being sent.
 * @param {{harness: string, tier: string, model: string, other?: string, effort: string, startLead?: boolean}} form
 * @returns {{ok: true, fields: object} | {ok: false, field: string, problem: string}}
 */
export function requestFields(form) {
  const harness = REQUEST_HARNESSES.find((entry) => entry.value === form.harness)?.value;
  if (!harness) return { ok: false, field: 'harness', problem: 'Choose Claude or Codex.' };
  if (!REQUEST_TIERS.includes(form.tier)) return { ok: false, field: 'tier', problem: 'Choose a tier.' };
  const fields = { tier: form.tier, agent: harness, start_lead: form.startLead === true };
  if (form.model === OTHER) {
    const name = String(form.other ?? '').trim();
    if (!MODEL.test(name)) {
      return { ok: false, field: 'model', problem: 'A model name starts with a letter or digit and holds only letters, digits and . _ : / @ + - (at most 120 characters).' };
    }
    fields.model = name;
  } else if (form.model && form.model !== KEEP) {
    fields.model = form.model;
  }
  if (form.effort && form.effort !== KEEP) {
    if (form.effort !== TABLE && !(EFFORTS[harness] ?? []).includes(form.effort)) {
      return { ok: false, field: 'effort', problem: 'Choose an effort of this harness.' };
    }
    fields.effort = form.effort;
  }
  if (!('model' in fields) && !('effort' in fields)) {
    return { ok: false, field: 'model', problem: 'Choose a model, an effort or both to change.' };
  }
  return { ok: true, fields };
}

/** The override after the request: a value sets its key, `table` removes it. */
export function requestedValue(current, fields) {
  const entry = { ...current };
  for (const name of ['model', 'effort']) {
    if (fields[name] === TABLE) delete entry[name];
    else if (fields[name] !== undefined) entry[name] = fields[name];
  }
  const out = {};
  for (const name of ['model', 'effort']) if (name in entry) out[name] = entry[name];
  return out;
}

/** The value as nogg writes it into the Bead: `{"model": "m", "effort": "e"}`, or the removal of the key. */
export function valueText(entry) {
  const pairs = Object.entries(entry).map(([name, value]) => `${JSON.stringify(name)}: ${JSON.stringify(value)}`);
  return pairs.length ? `{${pairs.join(', ')}}` : '(remove the key: the table\'s values apply again)';
}

/**
 * The confirmation of a request: the exact key and value, that it lands only through a pull
 * request, and the Lead cap when a Lead starts. `board` is the answer of /api/v1/tickets.
 */
export function requestConfirmation(fields, models, board) {
  const key = `tier_overrides.${fields.tier}.${fields.agent}`;
  const value = requestedValue(currentOverride(models, fields.agent, fields.tier), fields);
  const lines = [
    `Key: ${key}`,
    `Value: ${valueText(value)}`,
    'Nothing changes now: one settings Bead records the request, and the change lands only through a Lead\'s pull request '
      + 'that edits this one key and passes nogg models check.',
  ];
  if (fields.start_lead) {
    const settings = asObject(asObject(board).settings);
    const cap = Number.isInteger(settings.max_leads) ? settings.max_leads : 5;
    const running = Number.isInteger(asObject(board).live_leads) ? board.live_leads : 0;
    lines.push(running < cap
      ? `A Lead starts now. Lead cap: ${cap}, running now: ${running}, room: ${cap - running}.`
      : `Lead cap: ${cap}, running now: ${running}, no room: the settings Bead is made, but no Lead starts.`);
  } else {
    lines.push('No Lead starts now; the Bead waits on the Board.');
  }
  lines.push('This limits only this project. The provider\'s own quota is not checked here; Usage shows it.');
  return { title: `Request a change of ${key}?`, lines, key, value };
}

/**
 * The preview under the form, before anything is asked or sent: the key and value the choices
 * make, or what is still missing. It says nothing happens by itself.
 * @param {{harness: string, tier: string, model: string, other?: string, effort: string, startLead?: boolean}} form
 */
export function requestPreview(form, models) {
  const request = requestFields(form);
  if (!request.ok) return { ready: false, text: `Nothing to preview yet: ${request.problem}` };
  const confirmation = requestConfirmation(request.fields, models, null);
  return { ready: true, text: `Preview: ${confirmation.key} = ${valueText(confirmation.value)}. Nothing is sent until you confirm.` };
}

/** The result of an ended request in words, with the notice kind it is shown in. */
export function requestOutcome(action) {
  if (!action || action.state === 'cancelled') return null;
  const message = text(action.message);
  if (action.state === 'done') return { kind: 'success', text: message ?? 'The settings request is recorded.' };
  if (action.state === 'refused') {
    if (action.code === 'unchanged') return { kind: 'info', text: message ?? 'That value is already in force; nothing was requested.' };
    return { kind: 'warning', text: message ?? `The request was refused (${action.code}).` };
  }
  return { kind: 'danger', text: message ?? 'The request did not finish; try again.' };
}

/** What the request asks for, in words: "model gpt-6-luna, effort table default". */
export function requestedText(item) {
  const parts = [];
  for (const name of ['model', 'effort']) {
    const value = text(item[name]);
    if (value) parts.push(`${name} ${value === TABLE ? 'table default' : value}`);
  }
  return parts.join(', ') || '—';
}

/**
 * The pending requests from the routing answer's `pending_settings`: null when the answer could
 * not read them (said in words, never shown as none).
 */
export function pendingRows(pending) {
  if (!Array.isArray(pending)) return null;
  return asArray(pending).filter((item) => ID.test(asObject(item).id ?? '')).map((item) => ({
    id: item.id,
    harness: text(item.agent) ?? '—',
    tier: text(item.tier) ?? '—',
    requested: requestedText(item),
    status: text(item.status) ?? '—',
    lead: ID.test(item.lead ?? '') ? item.lead : null,
  }));
}
