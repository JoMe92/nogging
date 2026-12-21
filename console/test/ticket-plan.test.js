// TASK-TKT-004: handing a ticket to a planner from the Console. Small and pure: the control
// follows the stage, the confirmation says what will start, the progress line reads each end
// state, and the `ticket.plan` handler writes a grant, calls the write verb once and names the
// planner. A small fake document records what the view creates.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

class FakeNode {
  constructor(tag, text = null) {
    this.tag = tag;
    this.text = text;
    this.attrs = {};
    this.children = [];
    this.listeners = [];
  }

  setAttribute(name, value) { this.attrs[name] = value; }
  addEventListener(type) { this.listeners.push(type); }
  appendChild(child) { this.children.push(child); return child; }
  append(...nodes) { this.children.push(...nodes); }
  get firstChild() { return this.children[0] ?? null; }
}
globalThis.document = {
  createElement: (tag) => new FakeNode(tag),
  createTextNode: (text) => new FakeNode('#text', text),
};

const { planSection } = await import('../web/views/ticket.js');
const { canHandToPlanner, needsNoChange, planConfirmation, planPanel, planProgress, planningRoute } = await import('../web/ticket-plan.js');
const { confirmationText } = await import('../web/actions.js');
const { planHandler, planMessage } = await import('../server/actions/plan.js');
const { grantsDir } = await import('../server/grants.js');

const cleanups = [];
after(() => {
  for (const fn of cleanups) fn();
});

const walk = (node, visit) => {
  visit(node);
  for (const child of node.children) walk(child, visit);
};
const buttons = (node) => {
  const found = [];
  walk(node, (n) => n.tag === 'button' && found.push(n));
  return found;
};
const texts = (node) => {
  const found = [];
  walk(node, (n) => n.tag === '#text' && found.push(n.text));
  return found.join('');
};

const planner = { name: 'sf-planning-ticket-spec-ab12-tmux', role: 'planning', status: 'working', lifecycle_state: 'running',
  started_at: '2026-12-11T09:00:00Z', ended_at: null };
const ticket = (stage, extra = {}) => ({
  id: 'SPEC-ab12', title: 'Board filters', status: 'open', kind: 'ticket', stage,
  plan: { change: null, on_develop: false, tasks: [], planners: [], release: null }, ...extra,
});

test('The button follows the stage', () => {
  for (const stage of ['none', 'planner-ended']) {
    assert.equal(canHandToPlanner(ticket(stage)), true, stage);
    const section = planSection(ticket(stage), { onHandToPlanner: () => {} });
    const [button] = buttons(section);
    assert.equal(button?.attrs['data-action'], 'ticket.plan', stage);
    assert.deepEqual(button.listeners, ['click']);
  }
  for (const stage of ['planning', 'plan-review', 'in-work', 'review', 'done', null]) {
    assert.equal(canHandToPlanner(ticket(stage)), false, String(stage));
    assert.equal(buttons(planSection(ticket(stage))).length, 0, String(stage));
  }
  assert.equal(canHandToPlanner(ticket('none', { status: 'closed' })), false, 'a closed ticket');
  assert.equal(canHandToPlanner(ticket('none', { kind: 'execution' })), false, 'an execution Bead');
  // At `planning` the planner's live status is shown instead.
  const planning = planSection(ticket('planning', { plan: { planners: [planner], tasks: [] } }));
  assert.match(texts(planning), /sf-planning-ticket-spec-ab12-tmux/);
  assert.match(texts(planning), /running · working/);
});

test('only a routine ticket with no change and no planner needs no change', () => {
  for (const type of ['bug', 'chore', 'task']) {
    assert.equal(needsNoChange(ticket('none', { type })), true, type);
    assert.equal(planPanel(ticket('none', { type })).routine, true, type);
  }
  for (const type of ['feature', 'epic', undefined, 'Bug']) assert.equal(needsNoChange(ticket('none', { type })), false, String(type));
  const plan = { change: null, on_develop: false, tasks: [], planners: [], release: null };
  assert.equal(needsNoChange(ticket('plan-review', { type: 'bug', plan: { ...plan, change: 'fix-it' } })), false, 'a linked change');
  assert.equal(needsNoChange(ticket('planning', { type: 'chore', plan: { ...plan, planners: [planner] } })), false, 'a planner');
  assert.equal(needsNoChange(ticket('none', { type: 'bug', kind: 'execution' })), false, 'an execution Bead');
  assert.equal(needsNoChange(ticket('done', { type: 'task', status: 'closed' })), true, 'closed, it still needed none');
  assert.equal(needsNoChange(null), false);
});

test('the plan panel shows the linked change and its tasks', () => {
  const linked = ticket('plan-review', { plan: {
    change: 'board-filters', on_develop: true, release: null,
    integration: { status: 'missing_base', base_ref: 'origin/develop', base_commit: 'd'.repeat(40),
      plan_commit: 'c'.repeat(40), next: 'Continue the formal planner fast-forward integration.',
      validation: { status: 'not_recorded', evidence: 'No durable validation receipt.' },
      task_mapping: { status: 'missing_base', planned: ['TASK-BF-001'], worker_base: [], materialized: ['TASK-BF-001'],
        not_materialized: [], missing: ['TASK-BF-001'], unexpected: [] },
      dependency_wiring: { status: 'matches', expected: [], actual: [], missing: [],
        unexpected: [['TASK-BF-001', 'TASK-BF-004']] } },
    brief_comparison: { status: 'mismatch', preview_digest: 'e'.repeat(64),
      approved_tasks: ['TASK-BF-001', 'TASK-BF-002'], plan_tasks: ['TASK-BF-001'], missing_tasks: ['TASK-BF-002'],
      unexpected_tasks: [], approved_scope: 'Approved board scope.', formal_scope: 'Formal board scope.',
      scope_review_required: true },
    planners: [{ ...planner, status: 'stopped', lifecycle_state: 'stopped', ended_at: '2026-12-11T10:00:00Z' }],
    tasks: [{ id: 'TASK-BF-001', done: false, text: 'Filter by priority', bead_id: 'SPEC-cd34', bead_status: 'open' }],
  } });
  const panel = planPanel(linked);
  assert.equal(panel.change, 'board-filters');
  assert.equal(panel.planners[0].live, false);
  assert.deepEqual(panel.tasks.map((t) => t.id), ['TASK-BF-001']);
  const shown = texts(planSection(linked));
  for (const part of ['board-filters', 'on develop', 'TASK-BF-001', 'Filter by priority', 'stopped',
    'origin/develop does not contain plan commit', 'Prüfung: not recorded.', 'No durable validation receipt.',
    'Materialisierung der Aufgaben: 1 von 1', 'Continue the formal planner fast-forward integration', 'Additional edges: TASK-BF-001 → TASK-BF-004',
    'Vergleich mit freigegebenem Briefing', 'e'.repeat(64), 'Missing from plan: TASK-BF-002', 'Approved board scope.', 'Formal board scope.']) {
    assert.ok(shown.includes(part), part);
  }
  assert.equal(buttons(planSection(linked)).length, 0);
});

test('the confirmation names the role, the routing order, the access level and the lock holder', () => {
  const routing = { routing_file: { status: 'present' }, default_harness: 'claude',
    roles: { planning: [{ agent: 'claude', backend: 'herdr' }, { agent: 'codex', backend: null }] } };
  const board = { settings: { planning_access: 'full-access' }, planning_lock: { held: true, session: 'sf-planning-other' } };
  const { title, lines } = planConfirmation(ticket('none'), board, routing);
  const text = confirmationText(title, lines);
  assert.match(text, /^SPEC-ab12 an einen Planer übergeben\?/);
  assert.match(text, /Rolle: Planer/);
  assert.match(text, /Routing-Reihenfolge für planning: claude \(herdr\) → codex;/);
  assert.match(text, /Zugriff: VOLLZUGRIFF/);
  assert.doesNotMatch(text, /--full-access/, 'TASK-CS2-005: no command flag in the dialog');
  assert.match(text, /wer dieses Ticket geschrieben oder bearbeitet hat, kann ihn steuern/);
  assert.match(text, /gehalten von sf-planning-other/);
  assert.match(text, /Jetzt starten\?$/);
  const plain = confirmationText(...Object.values(planConfirmation(ticket('none'), { settings: {}, planning_lock: { held: false } }, null)));
  assert.match(plain, /Zugriff: Standard/);
  assert.doesNotMatch(plain, /steuern/);
  assert.match(plain, /Die Planungssperre ist frei\./);
  assert.match(plain, /nicht bekannt/);
  assert.match(planningRoute({ routing_file: { status: 'absent' }, default_harness: 'pi', roles: {} }), /keine festgelegt, deshalb läuft der Planer auf pi/);
  assert.match(planningRoute({ routing_file: { status: 'invalid' }, roles: {} }), /ungültig/);
});

test('the progress line reads every end of the action', () => {
  assert.equal(planProgress({ state: 'cancelled' }), '');
  assert.match(planProgress({ state: 'running' }), /Der Planer wird gestartet/);
  assert.equal(planProgress({ state: 'done', message: 'started planner sf-p' }), 'Der Planer ist gestartet.');
  assert.equal(planProgress({ state: 'refused', code: 'planning_lock_held', message: 'the planning lock is held by sf-x' }),
    'Kein Planer gestartet: Nogging hat es abgelehnt.');
  assert.equal(planProgress({ state: 'failed', code: 'timeout', message: 'timed out' }), 'Kein Planer gestartet: Die Aktion ist fehlgeschlagen.');
  assert.equal(planProgress({ state: 'error', code: 'csrf_required', message: 'csrf token required' }), 'Nicht gesendet: Die Console hat die Aktion abgelehnt.');
});

test('the result names the planner that started or the one already running', () => {
  assert.equal(planMessage({ outcome: 'launched', session: 'sf-p', kickoff: 'sent' }), 'started planner sf-p');
  assert.match(planMessage({ outcome: 'launched', session: 'sf-p', kickoff: 'failed' }),
    /kickoff did not arrive; resend it at a terminal with nogg session kickoff sf-p --message/);
  assert.match(planMessage({ outcome: 'starting', session: null, launched: [] }), /starting a planner.*nothing was started$/);
  assert.match(planMessage({ outcome: 'running', session: 'sf-p' }), /^planner sf-p is already working.*nothing was started$/);
  assert.equal(planMessage(null), '');
});

test('the ticket.plan handler writes a grant, calls nogg ticket plan once and names the planner', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'nogg-plan-'));
  cleanups.push(() => rmSync(stateDir, { recursive: true, force: true }));
  const calls = [];
  const nogg = {
    async ticket(verb, args) {
      const grant = args[args.indexOf('--grant') + 1];
      const doc = JSON.parse(readFileSync(join(grantsDir(stateDir), `${grant}.json`), 'utf8'));
      calls.push({ verb, args, doc });
      return { ticket: 'SPEC-ab12', outcome: 'launched', session: 'sf-p', launched: ['sf-p'], kickoff: 'sent' };
    },
  };
  const outcome = await planHandler({ nogg, stateDir, now: () => Date.parse('2026-12-11T09:00:00Z') })({
    ticket: 'SPEC-ab12', planCommit: 'abc1234', actionId: 'a'.repeat(32), sessionHash: 'h'.repeat(16) });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].verb, 'plan');
  assert.deepEqual(calls[0].args.slice(0, 2), ['SPEC-ab12', '--grant'], 'a plan carries no plan commit');
  assert.equal(calls[0].doc.action, 'ticket.plan');
  assert.equal(calls[0].doc.plan_commit, undefined);
  assert.deepEqual(outcome, { state: 'done', code: 'ok', message: 'started planner sf-p',
    result: { ticket: 'SPEC-ab12', outcome: 'launched', session: 'sf-p', launched: ['sf-p'], kickoff: 'sent' }, launched: ['sf-p'] });
  assert.deepEqual(readdirSync(grantsDir(stateDir)), [], 'the grant is gone after the call');
  // A refusal of nogg stays a refusal with its own message.
  const refusing = { ticket: async () => { throw Object.assign(new Error('the planning lock is held by sf-x'), { code: 'planning_lock_held' }); } };
  const refused = await planHandler({ nogg: refusing, stateDir })({ ticket: 'SPEC-ab12', actionId: 'b'.repeat(32), sessionHash: 'h'.repeat(16) });
  assert.deepEqual(refused, { state: 'refused', code: 'planning_lock_held', message: 'the planning lock is held by sf-x' });
});
