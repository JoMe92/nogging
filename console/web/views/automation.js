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
  const days = DAYS.map((day) => box('days', day, (p.window?.days ?? DAYS).includes(day), day, busy));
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
  const node = card({ tag: 'section', class: 'automation-policy', 'aria-label': 'Automation policy' },
    el('h2', null, 'Policy'),
    el('label', { class: 'automation-choice' }, controls.enabled, ' Allow automatic starts for enrolled releases'),
    field({ id: 'automation-timezone', label: 'Time zone', control: controls.timezone, problem: errors.get('timezone'),
      hint: 'The start window follows this zone’s clock, daylight saving included.' }),
    el('div', { class: 'automation-row' },
      field({ id: 'automation-start', label: 'Window opens', control: controls.start, problem: errors.get('window') }),
      field({ id: 'automation-end', label: 'Window closes', control: controls.end })),
    el('fieldset', { class: 'automation-days' }, el('legend', null, 'Days the window opens'), ...days),
    field({ id: 'automation-budget', label: 'Daily token budget', control: controls.budget, problem: errors.get('budget_tokens'),
      hint: 'Counted per UTC day (00:00 UTC), not in the window’s time zone. Unknown metering denies automatic starts; it is never read as zero.' }),
    el('fieldset', { class: 'automation-agents' }, el('legend', null, 'Harnesses automatic Leads may use'), ...agents,
      errors.get('agents') ? el('p', { class: 'ds-problem' }, errors.get('agents')) : null),
    field({ id: 'automation-quota', label: 'Quota ceiling (percent used)', control: controls.quota, problem: errors.get('quota_percent') }),
    field({ id: 'automation-capacity', label: 'Lead capacity for automatic starts', control: controls.capacity,
      problem: errors.get('capacity'), hint: 'Every live Lead counts, manual ones too.' }),
    problem,
    onSave ? button({ label: 'Save the policy', variant: 'primary', class: 'automation-save', disabled: busy, on: { click: save } }) : null);
  return { node, read };
}

function checkList(model) {
  return el('ul', { class: 'automation-checks' }, model.checks.map((check) => el('li', {
    class: `automation-check ${check.ok ? 'automation-ok' : 'automation-held'}`, 'data-check': check.check,
  }, el('span', { class: 'automation-mark', 'aria-hidden': 'true' }, check.ok ? '✓ ' : '✗ '),
  el('strong', null, `${check.label}: `), check.reason,
  check.action ? el('span', { class: 'automation-next' }, ` Next: ${check.action}.`) : null)));
}

function entryNode(entry, actionNode) {
  return el('li', { class: 'automation-entry', 'data-ticket': entry.ticket },
    el('a', { href: ticketHref(entry.ticket) }, entry.ticket), ` · ${entry.change} · plan ${entry.planCommit.slice(0, 12)}`,
    entry.reason ? el('p', { class: 'automation-reason' }, `Why not now: ${entry.reason}.`, entry.action ? ` Next: ${entry.action}.` : '') : null,
    entry.revokedAt ? el('p', { class: 'automation-reason' }, `${entry.revokedReason ?? 'withdrawn'} at ${entry.revokedAt}`) : null,
    actionNode);
}

/**
 * The nodes of the panel for one model. `ctx` holds the writer's handlers (`onPause`, `onResume`,
 * `onEnrol`, `onWithdraw`, `onSave`), `busy` and the last `note`.
 * @param {ReturnType<typeof automationModel>} model
 */
export function automationNodes(model, ctx = {}) {
  if (!model) {
    return [emptyState({ title: 'Automation is not available', text: 'This Console has no automation state to show; every start stays manual.',
      hint: 'nogg api roadmap' })];
  }
  const busy = Boolean(ctx.busy);
  const reason = input({ name: 'pause-reason', maxlength: '200', placeholder: 'Why (optional)', disabled: busy });
  const pauseControl = model.paused
    ? (ctx.onResume ? button({ label: 'Resume automatic starts', class: 'automation-resume', disabled: busy, on: { click: () => ctx.onResume() } }) : null)
    : (ctx.onPause ? el('div', { class: 'automation-row' }, reason,
      button({ label: 'Pause new automatic starts', variant: 'danger', class: 'automation-pause', disabled: busy,
        on: { click: () => ctx.onPause(valueOf(reason)) } })) : null);
  return [
    notice({ kind: model.next ? 'success' : 'info', class: 'automation-headline', title: headline(model) }, el('p', null, model.explanation)),
    ctx.note ? notice({ kind: ctx.note.kind, class: 'automation-note' }, el('p', null, ctx.note.text)) : null,
    card({ tag: 'section', class: 'automation-gate', 'aria-label': 'What holds automatic starts' },
      el('h2', null, 'What holds automatic starts'),
      el('p', { class: 'automation-hint' }, 'A preview only: it starts nothing. Pausing stops the next automatic start; running Leads continue.'),
      checkList(model), pauseControl),
    card({ tag: 'section', class: 'automation-enrolled', 'aria-label': 'Enrolled releases' },
      el('h2', null, `Enrolled for automatic starts (${model.enrolments.length})`),
      model.enrolments.length ? el('ul', null, model.enrolments.map((entry) => entryNode(entry,
        ctx.onWithdraw ? button({ label: `Withdraw ${entry.ticket}`, class: 'automation-withdraw', disabled: busy,
          on: { click: () => ctx.onWithdraw(entry) } }) : null)))
        : el('p', { class: 'automation-hint' }, 'Nothing is enrolled; every start is manual.')),
    card({ tag: 'section', class: 'automation-candidates', 'aria-label': 'Released and not enrolled' },
      el('h2', null, 'Released, not enrolled'),
      model.candidates.length ? el('ul', null, model.candidates.map((entry) => entryNode(entry,
        ctx.onEnrol ? button({ label: `Enrol ${entry.ticket}`, class: 'automation-enrol', disabled: busy,
          on: { click: () => ctx.onEnrol(entry) } }) : null)))
        : el('p', { class: 'automation-hint' }, 'No released ticket with a reviewed scope waits to be enrolled.')),
    policyForm(model, { busy, onSave: ctx.onSave }).node,
    model.withdrawn.length || model.audit.length ? el('details', { class: 'automation-history' },
      el('summary', null, 'History'),
      model.withdrawn.length ? el('ul', null, model.withdrawn.map((entry) => entryNode(entry, null))) : null,
      el('ol', { class: 'automation-audit' }, model.audit.map((entry) => el('li', null, `${entry.at} · ${entry.detail} (via ${entry.via})`)))) : null,
    el('p', { class: 'automation-hint' }, MANUAL_NOTE),
    el('p', { class: 'automation-hint automation-merges' }, model.merges),
  ].filter(Boolean);
}

let stopPolling = null;

registerView('automation', {
  render(container) {
    stopPolling?.();
    const status = el('p', { class: 'freshness', role: 'status' }, 'Loading…');
    const body = el('div', { class: 'automation' });
    container.append(pageHeading('Automation', { actions: el('a', { href: '#/queue', class: 'ds-btn ds-btn-quiet' }, 'Open the queue') }),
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
        onPause: (reason) => confirmed('Pause new automatic starts?', ['Running Leads continue; only the next automatic start is held.',
          reason ? `Reason: ${reason}` : 'No reason given.']) && writer.pause(reason),
        onResume: () => confirmed('Resume automatic starts?', ['Enrolled releases may start again when every check passes.']) && writer.resume(),
        onEnrol: (entry) => confirmed(`Enrol ${entry.ticket} for automatic starts?`, enrolLines(entry)) && writer.enrol(entry),
        onWithdraw: (entry) => confirmed(`Withdraw ${entry.ticket}?`, ['It stays released; only automatic starts of it end.']) && writer.withdraw(entry.ticket),
        onSave: (policy) => {
          const lines = policyChanges(model, policy);
          if (!lines.length) {
            writer.state.note = { kind: 'info', text: 'Nothing to change.' };
            paint();
            return;
          }
          if (confirmed('Save this automation policy?', lines)) writer.savePolicy(policy);
        },
      }));
    };
    const load = async () => {
      if (closed || document.hidden) return;
      const result = await readJson('/api/v1/roadmap');
      if (closed) return;
      if (result.failure || !result.body.data) {
        const message = result.failure ?? `${result.body.error?.message ?? 'The Console has no automation state to show yet'}.`;
        status.className = 'freshness freshness-stale';
        status.textContent = good ? `${freshnessText(good, Date.now(), 'automation')} · ${message}` : message;
        if (!good) {
          clear(body);
          body.appendChild(emptyState({ title: 'Automation is not available', text: `${message} The Console tries again shortly.`, hint: 'nogg api roadmap' }));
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
