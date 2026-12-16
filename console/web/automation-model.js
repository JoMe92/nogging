// The Automation panel's pure model (console-product-workspace TASK-NCW-027): the `automation` of
// /api/v1/roadmap becomes a headline, every policy check with its reason, the enrolled releases with
// their verdicts, the released tickets an owner may enrol, and the audit. It also turns the policy form
// into a policy, previews what a save changes and what an enrolment binds, and sends one write at a time
// with the version it was read at. Manual release keeps its own authority and the panel never merges or
// signs anything; nogg's check under the roadmap lock (`nogg ticket automation`) stays the authority.
// No DOM: views/automation.js draws it. Every string is plain text.
import { plainText } from './ticket-format.js';
import { message as t } from './messages.js';

export const DAYS = Object.freeze(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
export const AGENTS = Object.freeze(['claude', 'codex', 'pi', 'antigravity']);
export const CHECK_LABELS = Object.freeze({
  readable: t('automation.check.readable'), enabled: t('automation.check.enabled'), configured: t('automation.check.configured'),
  not_paused: t('automation.check.not_paused'), setup: t('automation.check.setup'), window: t('automation.check.window'),
  budget: t('automation.check.budget'), quota: t('automation.check.quota'), capacity: t('automation.check.capacity'),
});
export const MANUAL_NOTE = t('automation.manualNote');

const asArray = (value) => (Array.isArray(value) ? value : []);
const text = (value, max = 400) => plainText(typeof value === 'string' ? value : '', max);
const whole = (value) => (Number.isInteger(value) && value >= 0 ? value : null);
const short = (sha) => text(sha, 64).slice(0, 12);

function entryOf(raw) {
  return {
    ticket: text(raw?.ticket, 64), change: text(raw?.change, 120), planCommit: text(raw?.plan_commit, 64),
    tasks: asArray(raw?.tasks).map((task) => text(task, 40)).filter(Boolean), digest: text(raw?.digest, 64),
    enrolledAt: text(raw?.enrolled_at, 40) || null, revokedAt: text(raw?.revoked_at, 40) || null,
    revokedReason: text(raw?.revoked_reason, 200) || null, eligible: raw?.eligible === true,
    reason: raw?.why ? text(raw.why.reason) : '', action: raw?.why ? text(raw.why.action, 200) : '',
  };
}

/**
 * The model of one `automation`, or null when the answer has none (an older server, or the section
 * alone could not be read): then the panel says automation is unavailable and offers nothing.
 * @param {any} section
 */
export function automationModel(section) {
  if (!section || typeof section !== 'object' || !Array.isArray(section.checks) || whole(section.version) === null) return null;
  const policy = section.policy && typeof section.policy === 'object' ? section.policy : {};
  const window = policy.window && typeof policy.window === 'object' ? policy.window : null;
  return {
    version: section.version,
    state: text(section.state, 40),
    policy: {
      enabled: policy.enabled === true, timezone: text(policy.timezone, 64) || null,
      window: window ? { start: text(window.start, 5), end: text(window.end, 5),
        days: asArray(window.days).filter((day) => DAYS.includes(day)) } : null,
      budgetTokens: whole(policy.budget_tokens), agents: asArray(policy.agents).filter((agent) => AGENTS.includes(agent)),
      quotaPercent: whole(policy.quota_percent), capacity: whole(policy.capacity),
    },
    errors: asArray(section.errors).map((error) => ({ field: text(error?.field, 40), message: text(error?.message, 200) })),
    paused: section.paused ? { at: text(section.paused.at, 40) || null, reason: text(section.paused.reason, 200) || null } : null,
    checks: section.checks.filter((check) => check && CHECK_LABELS[check.check]).map((check) => ({
      check: check.check, label: CHECK_LABELS[check.check], ok: check.ok === true, reason: text(check.reason),
      action: text(check.action, 200),
    })),
    enrolments: asArray(section.enrolments).map(entryOf),
    withdrawn: asArray(section.withdrawn).map(entryOf),
    candidates: asArray(section.candidates).map(entryOf).filter((entry) => entry.ticket && entry.digest),
    next: text(section.next, 64) || null,
    explanation: text(section.explanation),
    merges: text(section.merges),
    audit: asArray(section.audit).map((entry) => ({ at: text(entry?.at, 40), op: text(entry?.op, 20), via: text(entry?.via, 20),
      detail: text(entry?.detail, 200) })),
  };
}

/** The one-line state on top: off, held by the first failing check, or ready. */
export function headline(model) {
  if (!model) return t('automation.headline.unavailable');
  if (model.state === 'unreadable') return t('automation.headline.unreadable');
  if (!model.policy.enabled) return t('automation.headline.off');
  if (model.paused) return t('automation.headline.paused');
  const failing = model.checks.find((check) => !check.ok);
  if (failing?.check === 'setup') return t('automation.headline.setup');
  if (failing) return t('automation.headline.held', { check: failing.label });
  return t('automation.headline.allowed');
}

const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
const zone = /^(UTC|[A-Za-z]+(?:\/[A-Za-z0-9_+-]+){1,2})$/;
function count(value, low, high, label, problems) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  if (!/^\d+$/.test(raw) || Number(raw) < low || Number(raw) > high) {
    problems.push(t('automation.problem.count', { label, low, high }));
    return null;
  }
  return Number(raw);
}

/**
 * The policy a form describes, or its problems. An empty field is unset, which an enabled policy then
 * reports as a configuration error rather than guessing a default.
 * @param {{enabled?: boolean, timezone?: string, start?: string, end?: string, days?: string[], budget?: string,
 *   agents?: string[], quota?: string, capacity?: string}} values
 */
export function policyFromForm(values) {
  const problems = [];
  const timezone = String(values.timezone ?? '').trim() || null;
  if (timezone && (timezone.length > 64 || !zone.test(timezone))) problems.push(t('automation.problem.zone'));
  const start = String(values.start ?? '').trim();
  const end = String(values.end ?? '').trim();
  const days = DAYS.filter((day) => asArray(values.days).includes(day));
  let window = null;
  if (start || end) {
    if (!hhmm.test(start) || !hhmm.test(end) || start === end) problems.push(t('automation.problem.window'));
    else if (!days.length) problems.push(t('automation.problem.days'));
    else window = { start, end, days };
  }
  const policy = {
    enabled: values.enabled === true, timezone, window,
    budget_tokens: count(values.budget, 1, 10 ** 12, t('automation.problem.budget'), problems),
    agents: AGENTS.filter((agent) => asArray(values.agents).includes(agent)),
    quota_percent: count(values.quota, 1, 100, t('automation.problem.quota'), problems),
    capacity: count(values.capacity, 1, 5, t('automation.problem.capacity'), problems),
  };
  return problems.length ? { policy: null, problems } : { policy, problems: [] };
}

const unset = () => t('automation.unset');
const windowText = (w) => (w ? t('automation.windowText', { start: w.start, end: w.end, days: w.days.join(', ') }) : unset());
const shownPolicy = (p) => ({
  [t('automation.field.enabled')]: p.enabled ? t('automation.on') : t('automation.off'), [t('automation.field.timezone')]: p.timezone ?? unset(),
  [t('automation.field.window')]: windowText(p.window),
  [t('automation.field.budget')]: p.budget_tokens ?? p.budgetTokens ?? unset(), [t('automation.field.agents')]: (p.agents ?? []).join(', ') || t('automation.none'),
  [t('automation.field.quota')]: (p.quota_percent ?? p.quotaPercent) != null ? `${p.quota_percent ?? p.quotaPercent}%` : unset(),
  [t('automation.field.capacity')]: p.capacity != null ? t('automation.leads', { count: p.capacity }) : unset(),
});

/** The lines of a policy save's confirmation: each field that changes, from and to. */
export function policyChanges(model, policy) {
  const before = shownPolicy(model.policy);
  const after = shownPolicy(policy);
  return Object.keys(after).filter((key) => String(before[key]) !== String(after[key]))
    .map((key) => t('automation.change', { field: key, before: before[key], after: after[key] }));
}

/** The lines of an enrolment's confirmation: exactly what it binds and what it does not do. */
export function enrolLines(entry) {
  return [
    t('automation.enrol.target', { ticket: entry.ticket, change: entry.change, commit: short(entry.planCommit) }),
    t('automation.enrol.tasks', { tasks: entry.tasks.join(', ') || t('automation.none') }),
    t('automation.enrol.exact'),
    t('automation.enrol.nothingNew'),
  ];
}

/** The note an ended write leaves. */
export function automationOutcome(action) {
  if (!action || action.state === 'cancelled') return null;
  const message = text(action.message, 500);
  if (action.state === 'done') return { kind: 'success', text: message ? `${message[0].toUpperCase()}${message.slice(1)}.` : t('automation.outcome.saved') };
  if (action.code === 'automation_changed') {
    return { kind: 'warning', text: t('automation.outcome.changed') };
  }
  if (action.code === 'scope_changed' || action.code === 'plan_changed') {
    return { kind: 'warning', text: t('automation.outcome.scope') };
  }
  if (action.code === 'unchanged') return { kind: 'info', text: t('automation.outcome.nothing') };
  if (action.state === 'refused') return { kind: 'warning', text: message ? t('automation.outcome.notSavedReason', { reason: message }) : t('automation.outcome.notSaved') };
  return { kind: 'danger', text: message ? t('automation.outcome.failedReason', { reason: message }) : t('automation.outcome.failed') };
}

/**
 * One automation write at a time, apart from the page so it can be tested. `shown()` is the model on
 * the screen; `run(fields)` runs `ticket.automation`; `show()` repaints; `reread()` reads again.
 */
export function createAutomationWriter({ shown, run, show, reread, active = () => true }) {
  const state = { busy: false, note: null };
  async function send(fields) {
    const model = shown();
    if (!model || !active() || state.busy) return null;
    const sent = { ...fields, version: model.version };
    state.busy = true;
    state.note = null;
    show();
    let ended;
    try {
      ended = await run(sent);
    } catch {
      ended = { state: 'error', code: 'unreachable', message: t('automation.unreachable') };
    } finally {
      state.busy = false;
    }
    if (!active()) return sent;
    state.note = automationOutcome(ended);
    show();
    await reread();
    return sent;
  }
  return {
    state,
    savePolicy: (policy) => send({ op: 'policy', policy }),
    pause: (reason) => send({ op: 'pause', ...(reason ? { reason: String(reason).slice(0, 200) } : {}) }),
    resume: () => send({ op: 'resume' }),
    enrol: (entry) => send({ op: 'enrol', target: entry.ticket, digest: entry.digest }),
    withdraw: (ticket) => send({ op: 'withdraw', target: ticket }),
  };
}
