// TASK-TKT-005: releasing a ticket's plan from the Console. Small and pure: the controls follow
// the stage and the remaining ready count, the release dialog shows the cap, the progress panel
// takes a Lead's change of status from the live stream, and the `ticket.release` handler sends
// the confirmed plan commit in the grant and on the command line. A small fake document records
// what the view creates.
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
  }

  setAttribute(name, value) { this.attrs[name] = value; }
  addEventListener() {}
  appendChild(child) { this.children.push(child); return child; }
  append(...nodes) { this.children.push(...nodes); }
  get firstChild() { return this.children[0] ?? null; }
}
globalThis.document = {
  createElement: (tag) => new FakeNode(tag),
  createTextNode: (text) => new FakeNode('#text', text),
};

const { releaseSection } = await import('../web/views/ticket.js');
const { COMPARISON_LIMIT, planComparison, progressRows, readyUnheld, releaseConfirmation, releaseOffer, releaseProgress } = await import('../web/ticket-release.js');
const { applyChange, fromSnapshot } = await import('../web/live-state.js');
const { releaseHandler, releaseMessage } = await import('../server/actions/release.js');
const { grantsDir } = await import('../server/grants.js');
const { TICKET_LIMITS } = await import('../server/nogg-client.js');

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

const PLAN = 'c'.repeat(40);
const lead = (name, bead, status = 'working', lifecycle = 'running') => ({ name, role: 'lead', bead_id: bead, status, lifecycle_state: lifecycle });
const bead = (n, extra = {}) => ({ bead_id: `SPEC-e00${n}`, task_id: `TASK-BF-00${n}`, title: `Task ${n}`, status: 'open',
  ready: true, sessions: [], signal: null, ...extra });
const ticket = (stage, beads, release = null) => ({
  id: 'SPEC-ab12', title: 'Board filters', status: 'open', kind: 'ticket', stage,
  plan: { change: 'board-filters', on_develop: true, plan_commit: PLAN, tasks: [], planners: [], release,
    integration: { status: 'integrated', task_mapping: { status: 'matches' }, dependency_wiring: { status: 'matches' } } },
  progress: { beads },
});
const RELEASED = { at: '2026-12-11T09:00:00Z', plan_commit: PLAN };

test('The controls follow the stage and the remaining ready count', () => {
  const six = [1, 2, 3, 4, 5, 6].map((n) => bead(n));
  assert.equal(releaseOffer(ticket('plan-review', six)).label, 'Release plan');
  assert.equal(buttons(releaseSection(ticket('plan-review', six)))[0].children[0].text, 'Release plan');
  const after = [bead(1, { status: 'in_progress', ready: false, sessions: [lead('lead-1', 'SPEC-e001')] }),
    bead(2, { sessions: [lead('lead-2', 'SPEC-e002')] }), bead(3), bead(4)];
  assert.equal(releaseOffer(ticket('in-work', after, RELEASED)).label, 'Start next ready tasks (2)');
  assert.deepEqual(readyUnheld(ticket('in-work', after, RELEASED)), ['SPEC-e003', 'SPEC-e004']);
  // Nothing ready and unheld: no control; and none before a change exists or on another stage.
  const busy = [bead(1, { sessions: [lead('lead-1', 'SPEC-e001')] }), bead(2, { ready: false })];
  assert.equal(releaseOffer(ticket('in-work', busy, RELEASED)), null);
  assert.deepEqual(buttons(releaseSection(ticket('in-work', busy, RELEASED))), []);
  assert.equal(releaseOffer(ticket('planning', six)), null);
  assert.equal(releaseOffer({ ...ticket('plan-review', six), status: 'closed' }), null);
  assert.equal(releaseOffer({ ...ticket('plan-review', six), kind: 'execution' }), null);
  assert.equal(releaseOffer({ ...ticket('plan-review', six), plan: { ...ticket('plan-review', six).plan,
    integration: { status: 'missing_base' } } }), null, 'no release without worker-base integration evidence');
  const taskMismatch = { ...ticket('plan-review', six), plan: { ...ticket('plan-review', six).plan,
    integration: { status: 'integrated', task_mapping: { status: 'mismatch' },
      dependency_wiring: { status: 'matches' } } } };
  assert.equal(releaseOffer(taskMismatch), null, 'no release with a mismatched task map');
  assert.deepEqual(buttons(releaseSection(taskMismatch)), []);
  const dependencyMismatch = { ...ticket('plan-review', six), plan: { ...ticket('plan-review', six).plan,
    integration: { status: 'integrated', task_mapping: { status: 'matches' },
      dependency_wiring: { status: 'mismatch' } } } };
  assert.equal(releaseOffer(dependencyMismatch), null, 'no release with mismatched dependencies');
  assert.deepEqual(buttons(releaseSection(dependencyMismatch)), []);
  const extraDependency = { ...ticket('plan-review', six), plan: { ...ticket('plan-review', six).plan,
    integration: { status: 'integrated', task_mapping: { status: 'matches' },
      dependency_wiring: { status: 'matches', expected: ['TASK-BF-002 → TASK-BF-001'],
        unexpected: ['TASK-BF-003 → TASK-BF-001'] } } } };
  assert.equal(releaseOffer(extraDependency).label, 'Release plan', 'extra edges do not hide release when required edges are present');
  assert.match(texts(releaseSection({ ...ticket('none', []), plan: { change: null } })), /Nothing to release/);
  // An ended Lead does not hold its Bead.
  const ended = [bead(1, { sessions: [lead('lead-1', 'SPEC-e001', 'ended', 'stopped')] })];
  assert.equal(releaseOffer(ticket('in-work', ended, RELEASED)).label, 'Start next ready tasks (1)');
});

test('The release dialog shows the cap', () => {
  const six = [1, 2, 3, 4, 5, 6].map((n) => bead(n));
  const board = { settings: { max_leads: 5, lead_access: 'default' }, live_leads: 1 };
  const routing = { routing_file: { status: 'present' }, roles: { lead: [{ agent: 'claude', backend: 'tmux' }, { agent: 'codex' }] } };
  const dialog = releaseConfirmation(ticket('plan-review', six), board, routing);
  assert.equal(dialog.planCommit, PLAN);
  assert.equal(dialog.starting, 4);
  assert.equal(dialog.waiting, 2);
  assert.equal(dialog.title, 'Release the plan of SPEC-ab12?');
  const text = dialog.lines.join('\n');
  assert.match(text, /four Leads will start and two Beads will wait\./);
  assert.match(text, /Lead cap: 5, running now: 1, room: 4\./);
  assert.match(text, /Routing order for lead: claude \(tmux\) → codex/);
  assert.match(text, /Access: default/);
  assert.match(text, /Plan commit: cccccccccccc\./);
  const full = releaseConfirmation(ticket('plan-review', six), { settings: { max_leads: 2, lead_access: 'full-access' }, live_leads: 3 }, null);
  assert.equal(full.starting, 0);
  assert.match(full.lines.join('\n'), /no Leads will start and six Beads will wait/);
  assert.match(full.lines.join('\n'), /FULL ACCESS/);
  assert.match(full.lines.join('\n'), /Routing order for lead: not known/);
  // After a release, a newer plan on develop is named before it is released.
  const moved = { ...ticket('in-work', six, { at: '2026-12-10T09:00:00Z', plan_commit: 'd'.repeat(40) }) };
  // An older answer without a comparison says it is not known what changed.
  assert.match(releaseConfirmation(moved, board, routing).lines.join('\n'),
    /The plan commit changed since it was released at dddddddddddd, and what changed is not known: this Console server sent no comparison/);
  assert.match(releaseConfirmation(moved, board, routing).lines.join('\n'), /confirm the new plan at cccccccccccc\./);
  assert.doesNotMatch(releaseConfirmation(ticket('in-work', six, RELEASED), board, routing).lines.join('\n'), /plan changed/);
  // A later wave says that a Bead whose Lead ended gets a new one; the first release has no earlier Leads.
  assert.match(releaseConfirmation(ticket('in-work', six, RELEASED), board, routing).lines.join('\n'), /earlier Lead session has ended counts as free/);
  assert.doesNotMatch(dialog.lines.join('\n'), /earlier Lead/);
});

test('Progress updates live', () => {
  const t = ticket('in-work', [bead(1, { status: 'in_progress', sessions: [lead('lead-1', 'SPEC-e001')] }), bead(2)], RELEASED);
  let state = fromSnapshot({ groups: { execution: [lead('lead-1', 'SPEC-e001')] } });
  assert.equal(progressRows(t, state)[0].sessions[0].status, 'running · working');
  state = applyChange(state, { type: 'session.changed', session: { ...lead('lead-1', 'SPEC-e001', 'blocked'), group: 'execution' } });
  assert.deepEqual(progressRows(t, state)[0].sessions, [{ name: 'lead-1', status: 'idle · signalled blocked', live: true }]);
  assert.match(texts(releaseSection(t, { liveState: state })), /idle · signalled blocked/);
  // A Lead the stream shows for a Bead the answer did not know yet joins its row.
  state = applyChange(state, { type: 'session.changed', session: { ...lead('lead-2', 'SPEC-e002'), group: 'execution' } });
  assert.deepEqual(progressRows(t, state)[1].sessions, [{ name: 'lead-2', status: 'running · working', live: true }]);
  assert.deepEqual(readyUnheld(t, state), []);
});

test('the progress line and the result name what started and what waits', () => {
  assert.equal(releaseProgress({ state: 'running' }), 'Starting Leads… each one can take a minute.');
  assert.equal(releaseProgress({ state: 'refused', code: 'plan_changed', message: 'the plan changed' }),
    'Nothing was released or started: the plan commit changed after this confirmation was read (a task tick is enough). '
    + 'The ticket is read again: check the new plan commit and confirm again.');
  assert.equal(releaseProgress({ state: 'refused', code: 'no_beads', message: 'no Beads' }), 'Refused: no Beads.');
  assert.equal(releaseProgress({ state: 'cancelled' }), '');
  assert.equal(releaseProgress({ state: 'refused', code: 'lead_cap_reached',
    message: 'the plan is released, but 5 Leads already run in this checkout (console.max_leads is 5), so no Lead was started; 2 ready Beads wait' }),
  'No Lead started: the plan is released, but 5 Leads already run in this checkout (console.max_leads is 5), so no Lead was started; 2 ready Beads wait.');
  assert.match(releaseMessage({ launched: [], skipped: [{ bead: 'SPEC-zz01', reason: 'not_mapped' }] }), /SPEC-zz01 \(it carries the change label but is no task of the plan\)/);
  assert.equal(releaseMessage({ release: { recorded: true }, launched: [{ bead: 'SPEC-e001', session: 'lead-1', kickoff: 'sent' }],
    skipped: [{ bead: 'SPEC-e002', reason: 'no_room' }, { bead: 'SPEC-e003', reason: 'held' }] }),
  'released the plan; started Lead lead-1 for SPEC-e001; waiting: SPEC-e002 (no room under the Lead cap)');
  assert.equal(releaseMessage({ release: { recorded: false }, launched: [], skipped: [] }), 'started no Lead');
  assert.match(releaseMessage({ launched: [{ bead: 'SPEC-e001', session: 'lead-1', kickoff: 'failed' }] }), /kickoff did not arrive at lead-1/);
  assert.equal(releaseMessage({ launched: [{ bead: '<b>', session: 'x y' }] }), 'started no Lead', 'odd names are dropped');
});

test('the write call outlasts the release budget of nogg', () => {
  // console_ticket.CALL_BUDGET (270 s) is checked against this same 300 s by the Python tests.
  assert.equal(TICKET_LIMITS.timeoutMs, 300_000);
});

test('the ticket.release handler sends the confirmed plan commit in the grant and the arguments', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'nogg-release-'));
  cleanups.push(() => rmSync(stateDir, { recursive: true, force: true }));
  const calls = [];
  const data = { release: { recorded: true }, launched: [{ bead: 'SPEC-e001', session: 'lead-1', kickoff: 'sent' }], skipped: [] };
  const nogg = {
    async ticket(verb, args) {
      const grant = args[args.indexOf('--grant') + 1];
      calls.push({ verb, args, doc: JSON.parse(readFileSync(join(grantsDir(stateDir), `${grant}.json`), 'utf8')) });
      return data;
    },
  };
  const handler = releaseHandler({ nogg, stateDir });
  const outcome = await handler({ ticket: 'SPEC-ab12', planCommit: PLAN, actionId: 'a'.repeat(32), sessionHash: 'h'.repeat(16) });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].verb, 'release');
  assert.deepEqual(calls[0].args.slice(0, 4), ['SPEC-ab12', '--plan-commit', PLAN, '--grant']);
  assert.equal(calls[0].doc.action, 'ticket.release');
  assert.equal(calls[0].doc.plan_commit, PLAN);
  assert.deepEqual(outcome.launched, ['lead-1']);
  assert.equal(outcome.message, 'released the plan; started Lead lead-1 for SPEC-e001');
  assert.deepEqual(readdirSync(grantsDir(stateDir)), []);
  // Without the plan commit the confirmation showed, nothing is called.
  const refused = await handler({ ticket: 'SPEC-ab12', planCommit: null, actionId: 'b'.repeat(32), sessionHash: 'h'.repeat(16) });
  assert.equal(refused.state, 'refused');
  assert.equal(calls.length, 1);
});

// TASK-WDT-002 (workspace-delivery-trust Decision 2): the dialog and the ticket detail say why the
// plan commit moved since the release, and what to do; the comparison grants nothing.
const OLD = 'd'.repeat(40);
const compared = (comparison, extra = {}) => ({
  ...ticket('in-work', [bead(1)], { at: '2026-12-10T09:00:00Z', plan_commit: OLD }),
  ...extra,
  plan: { change: 'board-filters', on_develop: true, plan_commit: PLAN, tasks: [], planners: [],
    release: { at: '2026-12-10T09:00:00Z', plan_commit: OLD }, comparison },
});
const answer = (status, more = {}) => ({ version: 1, status, reason: null, released_commit: OLD, plan_commit: PLAN, paths: [],
  paths_truncated: false, ticked: [], unticked: [], covers: 'plan_files', ...more });
const BOARD = { settings: { max_leads: 5, lead_access: 'default' }, live_leads: 0 };

test('a task tick alone reads as a progress update and names the commit being confirmed', () => {
  const t = compared(answer('progress_only', { paths: ['tasks.md'], ticked: ['TASK-BF-001'] }));
  const dialog = releaseConfirmation(t, BOARD, null);
  const text = dialog.lines.join('\n');
  assert.equal(dialog.planCommit, PLAN, 'the confirmed commit is the current one, never the released one');
  assert.match(text, /Progress update only: since it was released at dddddddddddd, commit cccccccccccc changed only task checkboxes in tasks\.md \(ticked TASK-BF-001\)\./);
  assert.match(text, /Confirming records commit cccccccccccc as the released plan\./);
  assert.match(text, /No task text, acceptance check, dependency text or other file changed\./);
  assert.ok(dialog.lines.includes(COMPARISON_LIMIT), 'the limit of the comparison is said');
  assert.match(text, /Plan commit: cccccccccccc\. If the plan changes before this runs, nothing starts\./);
  const section = releaseSection(t);
  assert.match(texts(section), /Progress update only/);
  let note = null;
  walk(section, (n) => { if (n.attrs['data-comparison']) note = n; });
  assert.equal(note.attrs['data-comparison'], 'progress_only');
  assert.equal(note.attrs.role, 'note');
  const unticked = planComparison(compared(answer('progress_only', { unticked: ['TASK-BF-002'], ticked: ['bogus<b>'] })));
  assert.match(unticked.headline, /\(unticked TASK-BF-002\)/);
  assert.doesNotMatch(unticked.headline, /bogus/);
});

test('a changed or unknown plan says so and grants nothing', () => {
  const changed = planComparison(compared(answer('changed', { paths: ['specs/board/spec.md', 'tasks.md'], paths_truncated: true })));
  assert.equal(changed.status, 'changed');
  assert.match(changed.headline, /The plan changed since it was released at dddddddddddd: specs\/board\/spec\.md, tasks\.md and more\./);
  assert.match(changed.next, /Read the changed plan on develop before you confirm/);
  for (const [reason, words] of [['missing_object', /no longer in this repository's history/], ['limit', /within the limits/],
    ['ambiguous_tasks', /tasks\.md does not parse cleanly/], ['unsupported_entry', /symbolic link/],
    ['release_commit_unknown', /names no full commit/], ['weird', /the reason is not known/]]) {
    const view = planComparison(compared(answer('unavailable', { reason })));
    assert.equal(view.status, 'unavailable', reason);
    assert.match(view.headline, words, reason);
    assert.match(view.next, /Treat it as a changed plan/, reason);
  }
  // A status the Console does not know is unavailable, never a pass.
  assert.equal(planComparison(compared(answer('permitted'))).status, 'unavailable');
  assert.equal(planComparison(compared(answer('first_release'))).status, 'unavailable');
  // Every line is text: a path with markup stays a string in a text node.
  const markup = releaseSection(compared(answer('changed', { paths: ['<img src=x onerror=alert(1)>.md'] })));
  let elements = 0;
  walk(markup, (n) => { if (n.tag === 'img') elements += 1; });
  assert.equal(elements, 0);
  assert.match(texts(markup), /<img src=x onerror=alert\(1\)>\.md/);
});

test('no comparison is shown for a first release or an unchanged commit', () => {
  const first = { ...compared(answer('first_release')), stage: 'plan-review' };
  assert.equal(planComparison(first), null);
  assert.doesNotMatch(releaseConfirmation(first, BOARD, null).lines.join('\n'), /plan files only|Progress update/);
  const same = compared(answer('identical'));
  same.plan.release.plan_commit = PLAN;
  assert.equal(planComparison(same), null);
  assert.equal(planComparison({ ...same, plan: { ...same.plan, release: null } }), null);
  let notes = 0;
  walk(releaseSection(same), (n) => { if (n.attrs['data-comparison']) notes += 1; });
  assert.equal(notes, 0);
  // The same content under a new commit says so, and that the new commit is what gets recorded.
  const identical = planComparison(compared(answer('identical')));
  assert.match(identical.headline, /The plan content is the same since it was released at dddddddddddd/);
  assert.match(identical.next, /records commit cccccccccccc/);
});

test('a comparison for another plan or release commit is unavailable', () => {
  for (const mismatch of [{ plan_commit: 'e'.repeat(40) }, { released_commit: 'f'.repeat(40) }]) {
    const view = planComparison(compared(answer('changed', { paths: ['secret.md'], ...mismatch })));
    assert.equal(view.status, 'unavailable');
    assert.match(view.headline, /comparison does not match the commits shown/);
    assert.doesNotMatch(view.headline, /secret\.md/);
  }
});

test('a comparison matches an abbreviated released commit by prefix', () => {
  const shortRelease = OLD.slice(0, 12);
  const t = compared(answer('changed', { paths: ['specs/board/spec.md'] }));
  t.plan.release.plan_commit = shortRelease;
  const view = planComparison(t);
  assert.equal(view.status, 'changed');
  assert.match(view.headline, /since it was released at dddddddddddd/);
  assert.match(view.headline, /specs\/board\/spec\.md/);
});

test('a stale confirmation is refused by nogg and the dialog sends the commit it showed', async () => {
  // The dialog was read with the progress-only answer; a later tick moves develop. The handler
  // sends the commit the dialog showed, and the refusal from nogg starts nothing.
  const stateDir = mkdtempSync(join(tmpdir(), 'nogg-release-stale-'));
  cleanups.push(() => rmSync(stateDir, { recursive: true, force: true }));
  const dialog = releaseConfirmation(compared(answer('progress_only', { ticked: ['TASK-BF-001'] })), BOARD, null);
  const sent = [];
  const nogg = {
    async ticket(verb, args) {
      sent.push(args[args.indexOf('--plan-commit') + 1]);
      const error = new Error('the plan of change board-filters changed after it was confirmed');
      error.code = 'plan_changed';
      throw error;
    },
  };
  const handler = releaseHandler({ nogg, stateDir });
  const outcome = await handler({ ticket: 'SPEC-ab12', planCommit: dialog.planCommit, actionId: 'c'.repeat(32), sessionHash: 'h'.repeat(16) });
  assert.deepEqual(sent, [PLAN]);
  assert.equal(outcome.state, 'refused');
  assert.equal(outcome.code, 'plan_changed');
  assert.equal(outcome.launched, undefined);
  assert.match(releaseProgress(outcome), /^Nothing was released or started: .*confirm again\.$/);
  assert.deepEqual(readdirSync(grantsDir(stateDir)), []);
});
