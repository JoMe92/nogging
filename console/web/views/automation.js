// The Automation panel (console-product-workspace TASK-NCW-027), `#/automation` under Queue and Roadmap.
// Off by default. It shows what holds automatic starts back (every check with its reason and next step),
// the releases enrolled for automatic starts with their verdicts, the released tickets an owner may
// enrol at their exact reviewed scope, the policy (time zone and start window, daily token budget,
// allowed harnesses, quota ceiling, capacity), the pause of new starts and the audit. Every write asks
// first, with the exact lines it changes, and runs `ticket.automation` with the version it was read at.
// The panel itself starts, releases, merges and signs nothing. It polls /api/v1/roadmap every 60
// seconds while it is open. Every string goes in as text.
import { registerView } from '../router.js';
import { el, clear } from '../dom.js';
import { button, card, emptyState, field, input, notice, pageHeading } from '../components.js';
import { browserDeps, runAction } from '../actions.js';
import { readJson, freshnessText } from '../ticket-read.js';
import { ticketHref } from '../ticket-format.js';
import {
  AGENTS, DAYS, MANUAL_NOTE, automationModel, createAutomationWriter, enrolLines, headline, policyChanges, policyFromForm,
} from '../automation-model.js';
import { message as t } from '../messages.js';

export const POLL_MS = 60_000;

const box = (name, value, checked, label, busy) => el('label', { class: 'automation-choice' },
  el('input', { type: 'checkbox', name, value, checked, disabled: busy }), ` ${label}`);
const valueOf = (node) => (node.value ?? node.getAttribute('value') ?? '');
const checkedOf = (node) => (typeof node.checked === 'boolean' ? node.checked : node.hasAttribute('checked'));

/**
 * The policy form and a reader of its current values. Empty fields are unset; nothing is defaulted.
 * @param {ReturnType<typeof automationModel>} model
 */
export function policyForm(model, { busy = false, onSave = null } = {}) {
  const p = model.policy;
  const controls = {
    enabled: el('input', { type: 'checkbox', name: 'enabled', checked: p.enabled, disabled: busy }),
    timezone: input({ name: 'timezone', value: p.timezone ?? '', placeholder: 'Europe/Berlin', autocomplete: 'off', disabled: busy }),
    start: input({ type: 'time', name: 'start', value: p.window?.start ?? '', disabled: busy }),
    end: input({ type: 'time', name: 'end', value: p.window?.end ?? '', disabled: busy }),
    budget: input({ type: 'number', name: 'budget', min: '1', inputmode: 'numeric', value: p.budgetTokens ?? '', disabled: busy }),
    quota: input({ type: 'number', name: 'quota', min: '1', max: '100', value: p.quotaPercent ?? '', disabled: busy }),
    capacity: input({ type: 'number', name: 'capacity', min: '1', max: '5', value: p.capacity ?? '', disabled: busy }),
  };
  const days = DAYS.map((day) => box('days', day, (p.window?.days ?? DAYS).includes(day), t(`automation.day.${day}`), busy));
  const agents = AGENTS.map((agent) => box('agents', agent, p.agents.includes(agent), agent, busy));
  const problem = el('p', { class: 'ds-problem', role: 'alert' });
  const read = () => policyFromForm({
    enabled: checkedOf(controls.enabled), timezone: valueOf(controls.timezone), start: valueOf(controls.start),
    end: valueOf(controls.end), budget: valueOf(controls.budget), quota: valueOf(controls.quota),
    capacity: valueOf(controls.capacity),
    days: days.map((label) => label.children[0]).filter(checkedOf).map(valueOf),
    agents: agents.map((label) => label.children[0]).filter(checkedOf).map(valueOf),
  });
  const save = () => {
    const { policy, problems } = read();
    problem.textContent = problems.join('; ');
    if (policy) onSave?.(policy);
  };
  const errors = new Map(model.errors.map((error) => [error.field, error.message]));
  const node = card({ tag: 'section', class: 'automation-policy', 'aria-label': t('automation.policy.aria') },
    el('h2', null, t('automation.policy.title')),
    el('label', { class: 'automation-choice' }, controls.enabled, t('automation.policy.enabled')),
    field({ id: 'automation-timezone', label: t('automation.policy.timezone'), control: controls.timezone, problem: errors.get('timezone'),
      hint: t('automation.policy.timezoneHint') }),
    el('div', { class: 'automation-row' },
      field({ id: 'automation-start', label: t('automation.policy.start'), control: controls.start, problem: errors.get('window') }),
      field({ id: 'automation-end', label: t('automation.policy.end'), control: controls.end })),
    el('fieldset', { class: 'automation-days' }, el('legend', null, t('automation.policy.days')), ...days),
    field({ id: 'automation-budget', label: t('automation.policy.budget'), control: controls.budget, problem: errors.get('budget_tokens'),
      hint: t('automation.policy.budgetHint') }),
    el('fieldset', { class: 'automation-agents' }, el('legend', null, t('automation.policy.agents')), ...agents,
      errors.get('agents') ? el('p', { class: 'ds-problem' }, errors.get('agents')) : null),
    field({ id: 'automation-quota', label: t('automation.policy.quota'), control: controls.quota, problem: errors.get('quota_percent') }),
    field({ id: 'automation-capacity', label: t('automation.policy.capacity'), control: controls.capacity,
      problem: errors.get('capacity'), hint: t('automation.policy.capacityHint') }),
    problem,
    onSave ? button({ label: t('automation.policy.save'), variant: 'primary', class: 'automation-save', disabled: busy, on: { click: save } }) : null);
  return { node, read };
}

function checkList(model) {
  return el('ul', { class: 'automation-checks' }, model.checks.map((check) => el('li', {
    class: `automation-check ${check.ok ? 'automation-ok' : 'automation-held'}`, 'data-check': check.check,
  }, el('span', { class: 'automation-mark', 'aria-hidden': 'true' }, check.ok ? '✓ ' : '✗ '),
  el('strong', null, `${check.label}: `), check.reason,
  check.action ? el('span', { class: 'automation-next' }, t('automation.next', { action: check.action })) : null)));
}

function entryNode(entry, actionNode) {
  return el('li', { class: 'automation-entry', 'data-ticket': entry.ticket },
    el('a', { href: ticketHref(entry.ticket) }, entry.ticket), t('automation.planAt', { change: entry.change, commit: entry.planCommit.slice(0, 12) }),
    entry.reason ? el('p', { class: 'automation-reason' }, t('automation.whyNot', { reason: entry.reason }), entry.action ? t('automation.next', { action: entry.action }) : '') : null,
    entry.revokedAt ? el('p', { class: 'automation-reason' }, t('automation.revoked', { reason: entry.revokedReason ?? t('automation.withdrawnDefault'), at: entry.revokedAt })) : null,
    actionNode);
}

/**
 * The nodes of the panel for one model. `ctx` holds the writer's handlers (`onPause`, `onResume`,
 * `onEnrol`, `onWithdraw`, `onSave`), `busy` and the last `note`.
 * @param {ReturnType<typeof automationModel>} model
 */
export function automationNodes(model, ctx = {}) {
  if (!model) {
    return [emptyState({ title: t('automation.headline.unavailable'), text: t('automation.unavailableText'),
      hint: 'nogg api roadmap' })];
  }
  const busy = Boolean(ctx.busy);
  const reason = input({ name: 'pause-reason', maxlength: '200', placeholder: t('automation.pauseReason'), disabled: busy });
  const pauseControl = model.paused
    ? (ctx.onResume ? button({ label: t('automation.resume'), class: 'automation-resume', disabled: busy, on: { click: () => ctx.onResume() } }) : null)
    : (ctx.onPause ? el('div', { class: 'automation-row' }, reason,
      button({ label: t('automation.pause'), variant: 'danger', class: 'automation-pause', disabled: busy,
        on: { click: () => ctx.onPause(valueOf(reason)) } })) : null);
  return [
    notice({ kind: model.next ? 'success' : 'info', class: 'automation-headline', title: headline(model) }, el('p', null, model.explanation)),
    ctx.note ? notice({ kind: ctx.note.kind, class: 'automation-note' }, el('p', null, ctx.note.text)) : null,
    card({ tag: 'section', class: 'automation-gate', 'aria-label': t('automation.gate.title') },
      el('h2', null, t('automation.gate.title')),
      el('p', { class: 'automation-hint' }, t('automation.gate.hint')),
      checkList(model), pauseControl),
    card({ tag: 'section', class: 'automation-enrolled', 'aria-label': t('automation.enrolled.aria') },
      el('h2', null, t('automation.enrolled.title', { count: model.enrolments.length })),
      model.enrolments.length ? el('ul', null, model.enrolments.map((entry) => entryNode(entry,
        ctx.onWithdraw ? button({ label: t('automation.withdraw', { ticket: entry.ticket }), class: 'automation-withdraw', disabled: busy,
          on: { click: () => ctx.onWithdraw(entry) } }) : null)))
        : el('p', { class: 'automation-hint' }, t('automation.enrolled.none'))),
    card({ tag: 'section', class: 'automation-candidates', 'aria-label': t('automation.candidates.aria') },
      el('h2', null, t('automation.candidates.title')),
      model.candidates.length ? el('ul', null, model.candidates.map((entry) => entryNode(entry,
        ctx.onEnrol ? button({ label: t('automation.enrol', { ticket: entry.ticket }), class: 'automation-enrol', disabled: busy,
          on: { click: () => ctx.onEnrol(entry) } }) : null)))
        : el('p', { class: 'automation-hint' }, t('automation.candidates.none'))),
    policyForm(model, { busy, onSave: ctx.onSave }).node,
    model.withdrawn.length || model.audit.length ? el('details', { class: 'automation-history' },
      el('summary', null, t('automation.history')),
      model.withdrawn.length ? el('ul', null, model.withdrawn.map((entry) => entryNode(entry, null))) : null,
      el('ol', { class: 'automation-audit' }, model.audit.map((entry) => el('li', null, t('automation.audit', { at: entry.at, detail: entry.detail, via: entry.via }))))) : null,
    el('p', { class: 'automation-hint' }, MANUAL_NOTE),
    el('p', { class: 'automation-hint automation-merges' }, model.merges),
  ].filter(Boolean);
}

let stopPolling = null;

registerView('automation', {
  render(container) {
    stopPolling?.();
    const status = el('p', { class: 'freshness', role: 'status' }, t('automation.loading'));
    const body = el('div', { class: 'automation' });
    container.append(pageHeading(t('automation.title'), { actions: el('a', { href: '#/queue', class: 'ds-btn ds-btn-quiet' }, t('automation.openQueue')) }),
      status, body);
    let closed = false;
    let good = null;
    const shown = () => (good ? automationModel(good.data.automation) : null);
    const confirmed = (title, lines) => globalThis.confirm([title, '', ...lines].join('\n'));
    const paint = () => {
      if (closed || !good) return;
      const model = shown();
      clear(body);
      body.append(...automationNodes(model, {
        busy: writer.state.busy, note: writer.state.note,
        onPause: (reason) => confirmed(t('automation.confirm.pause'), [t('automation.confirm.pauseText'),
          reason ? t('automation.confirm.reason', { reason }) : t('automation.confirm.noReason')]) && writer.pause(reason),
        onResume: () => confirmed(t('automation.confirm.resume'), [t('automation.confirm.resumeText')]) && writer.resume(),
        onEnrol: (entry) => confirmed(t('automation.confirm.enrol', { ticket: entry.ticket }), enrolLines(entry)) && writer.enrol(entry),
        onWithdraw: (entry) => confirmed(t('automation.confirm.withdraw', { ticket: entry.ticket }), [t('automation.confirm.withdrawText')]) && writer.withdraw(entry.ticket),
        onSave: (policy) => {
          const lines = policyChanges(model, policy);
          if (!lines.length) {
            writer.state.note = { kind: 'info', text: t('automation.outcome.nothing') };
            paint();
            return;
          }
          if (confirmed(t('automation.confirm.save'), lines)) writer.savePolicy(policy);
        },
      }));
    };
    const load = async () => {
      if (closed || document.hidden) return;
      const result = await readJson('/api/v1/roadmap');
      if (closed) return;
      if (result.failure || !result.body.data) {
        const message = result.failure ?? `${result.body.error?.message ?? t('automation.noState')}.`;
        status.className = 'freshness freshness-stale';
        status.textContent = good ? `${freshnessText(good, Date.now(), 'automation')} · ${message}` : message;
        if (!good) {
          clear(body);
          body.appendChild(emptyState({ title: t('automation.headline.unavailable'), text: t('automation.retry', { message }), hint: 'nogg api roadmap' }));
        }
        return;
      }
      good = result.body;
      status.className = good.stale ? 'freshness freshness-stale' : 'freshness';
      status.textContent = freshnessText(good, Date.now(), 'automation');
      paint();
    };
    const writer = createAutomationWriter({
      shown,
      run: (fields) => runAction({ name: 'ticket.automation', fields, confirm: false }, browserDeps()),
      show: paint,
      reread: load,
      active: () => !closed,
    });
    load();
    const timer = setInterval(load, POLL_MS);
    stopPolling = () => {
      closed = true;
      clearInterval(timer);
    };
  },
  leave() {
    stopPolling?.();
    stopPolling = null;
  },
});
