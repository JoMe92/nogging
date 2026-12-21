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
const { setBusy } = await import('../web/components.js');
const { COMPARISON_LIMIT, missingPrerequisites, planComparison, progressRows, readyUnheld, releaseConfirmation, releaseOffer,
  releaseProgress, scopeChoices } = await import('../web/ticket-release.js');
const releaseMod = await import('../web/ticket-release.js');
const { BODY_RULES, parseActionBody } = await import('../server/actions.js');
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
const SCOPE = { tasks: ['TASK-BF-001'], access: 'default', max_leads: 5 };

test('The controls follow the stage and the remaining ready count', () => {
  const six = [1, 2, 3, 4, 5, 6].map((n) => bead(n));
  assert.equal(releaseOffer(ticket('plan-review', six)).label, 'Plan freigeben');
  assert.equal(buttons(releaseSection(ticket('plan-review', six)))[0].children[0].text, 'Plan freigeben');
  const after = [bead(1, { status: 'in_progress', ready: false, sessions: [lead('lead-1', 'SPEC-e001')] }),
    bead(2, { sessions: [lead('lead-2', 'SPEC-e002')] }), bead(3), bead(4)];
  assert.equal(releaseOffer(ticket('in-work', after, RELEASED)).label, 'Nächste bereite Aufgaben starten (2)');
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
  assert.equal(releaseOffer(extraDependency).label, 'Plan freigeben', 'extra edges do not hide release when required edges are present');
  assert.match(texts(releaseSection({ ...ticket('none', []), plan: { change: null } })), /Eine Freigabe ist erst möglich/);
  // An ended Lead does not hold its Bead.
  const ended = [bead(1, { sessions: [lead('lead-1', 'SPEC-e001', 'ended', 'stopped')] })];
  assert.equal(releaseOffer(ticket('in-work', ended, RELEASED)).label, 'Nächste bereite Aufgaben starten (1)');
});

test('The release dialog shows the cap', () => {
  const six = [1, 2, 3, 4, 5, 6].map((n) => bead(n));
  const board = { settings: { max_leads: 5, lead_access: 'default' }, live_leads: 1 };
  const routing = { routing_file: { status: 'present' }, roles: { lead: [{ agent: 'claude', backend: 'tmux' }, { agent: 'codex' }] } };
  const dialog = releaseConfirmation(ticket('plan-review', six), board, routing);
  assert.equal(dialog.planCommit, PLAN);
  assert.equal(dialog.starting, 4);
  assert.equal(dialog.waiting, 2);
  assert.equal(dialog.title, 'Den Plan von SPEC-ab12 freigeben?');
  const text = dialog.lines.join('\n');
  assert.match(text, /Starten: 4 Leads; warten: 2 Beads\./);
  assert.match(text, /Lead-Grenze: 5, laufen gerade: 1, frei: 4\./);
  assert.match(text, /Routing-Reihenfolge für lead: claude \(tmux\) → codex/);
  assert.match(text, /Zugriff: Standard/);
  assert.match(text, /Plan-Commit: cccccccccccc\./);
  const full = releaseConfirmation(ticket('plan-review', six), { settings: { max_leads: 2, lead_access: 'full-access' }, live_leads: 3 }, null);
  assert.equal(full.starting, 0);
  assert.match(full.lines.join('\n'), /Starten: 0 Leads; warten: 6 Beads/);
  assert.match(full.lines.join('\n'), /VOLLZUGRIFF/);
  // TASK-CS2-005: the same facts in plain words, without the flag or "Beads ohne Lead".
  assert.doesNotMatch(full.lines.join('\n'), /--full-access|Beads ohne Lead/);
  assert.match(full.lines.join('\n'), /Routing-Reihenfolge für lead: nicht bekannt/);
  // After a release, a newer plan on develop is named before it is released.
  const moved = { ...ticket('in-work', six, { at: '2026-12-10T09:00:00Z', plan_commit: 'd'.repeat(40) }) };
  // An older answer without a comparison says it is not known what changed.
  assert.match(releaseConfirmation(moved, board, routing).lines.join('\n'),
    /Der Plan-Commit hat sich seit der Freigabe bei dddddddddddd geändert, und was sich geändert hat, ist nicht bekannt: dieser Console-Server hat keinen Vergleich geschickt/);
  assert.match(releaseConfirmation(moved, board, routing).lines.join('\n'), /den neuen Plan bei cccccccccccc bestätigst\./);
  assert.doesNotMatch(releaseConfirmation(ticket('in-work', six, RELEASED), board, routing).lines.join('\n'), /plan changed/);
  // A later wave says that a Bead whose Lead ended gets a new one; the first release has no earlier Leads.
  assert.match(releaseConfirmation(ticket('in-work', six, RELEASED), board, routing).lines.join('\n'), /früherer Lead beendet ist, zählt als frei/);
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
  assert.equal(releaseProgress({ state: 'running' }), 'Leads werden gestartet… jeder kann eine Minute dauern.');
  assert.equal(releaseProgress({ state: 'refused', code: 'plan_changed', message: 'the plan changed' }),
    'Nichts wurde freigegeben oder gestartet: der Plan-Commit hat sich geändert, nachdem diese Bestätigung gelesen wurde (ein Aufgaben-Häkchen genügt). '
    + 'Das Ticket wird neu gelesen: prüfe den neuen Plan-Commit und bestätige noch einmal.');
  assert.equal(releaseProgress({ state: 'refused', code: 'no_beads', message: 'no Beads' }), 'Nichts wurde freigegeben: Nogging hat es abgelehnt.');
  assert.equal(releaseProgress({ state: 'cancelled' }), '');
  assert.equal(releaseProgress({ state: 'refused', code: 'lead_cap_reached',
    message: 'the plan is released, but 5 Leads already run in this checkout (console.max_leads is 5), so no Lead was started; 2 ready Beads wait' }),
  'Kein Lead gestartet: die Lead-Grenze ist erreicht.');
  assert.match(releaseMessage({ launched: [], skipped: [{ bead: 'SPEC-zz01', reason: 'not_mapped' }] }), /SPEC-zz01 \(it carries the change label but is no task of the plan\)/);
  assert.equal(releaseMessage({ release: { recorded: true }, launched: [{ bead: 'SPEC-e001', session: 'lead-1', kickoff: 'sent' }],
    skipped: [{ bead: 'SPEC-e002', reason: 'no_room' }, { bead: 'SPEC-e003', reason: 'held' }] }),
  'released the plan; started Lead lead-1 for SPEC-e001; waiting: SPEC-e002 (no room under the Lead cap)');
  assert.equal(releaseMessage({ release: { recorded: false }, launched: [], skipped: [] }), 'started no Lead');
  assert.match(releaseMessage({ launched: [{ bead: 'SPEC-e001', session: 'lead-1', kickoff: 'failed' }] }), /kickoff did not arrive at lead-1/);
  assert.equal(releaseMessage({ launched: [{ bead: '<b>', session: 'x y' }] }), 'started no Lead', 'odd names are dropped');
});

test('release plan shows busy then success', () => {
  const attrs = new Map();
  const button = {
    textContent: 'Release plan',
    getAttribute: (name) => attrs.has(name) ? attrs.get(name) : null,
    setAttribute: (name, value) => attrs.set(name, value),
    removeAttribute: (name) => attrs.delete(name),
  };

  setBusy(button, true);
  assert.equal(button.textContent, 'Release plan…');
  assert.equal(attrs.get('aria-busy'), 'true');
  assert.ok(attrs.has('disabled'));
  assert.equal(releaseProgress({ state: 'running' }), 'Leads werden gestartet… jeder kann eine Minute dauern.');
  setBusy(button, false);
  assert.equal(button.textContent, 'Release plan');
  assert.equal(releaseProgress({ state: 'done', message: 'released the plan; started Lead lead-a' }),
    'Freigegeben: Die Leads starten.');
});

test('release plan shows failure without showing the plan as released', () => {
  const status = releaseProgress({ state: 'failed', message: 'release transaction failed' });
  assert.equal(status, 'Nichts wurde freigegeben: Die Aktion ist fehlgeschlagen.');
  assert.doesNotMatch(status, /^(?:Fertig: )?released the plan/);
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
  const outcome = await handler({ ticket: 'SPEC-ab12', planCommit: PLAN, params: SCOPE, actionId: 'a'.repeat(32), sessionHash: 'h'.repeat(16) });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].verb, 'release');
  assert.deepEqual(calls[0].args, ['SPEC-ab12', '--plan-commit', PLAN, '--grant', calls[0].args[4]],
    'the scope never travels on the command line');
  assert.equal(calls[0].doc.action, 'ticket.release');
  assert.equal(calls[0].doc.plan_commit, PLAN);
  assert.deepEqual(calls[0].doc.params, SCOPE, 'the reviewed scope travels only inside the single-use grant');
  assert.deepEqual(outcome.launched, ['lead-1']);
  assert.equal(outcome.message, 'released the plan; started Lead lead-1 for SPEC-e001');
  assert.deepEqual(readdirSync(grantsDir(stateDir)), []);
  // Without the plan commit the confirmation showed, nothing is called.
  const refused = await handler({ ticket: 'SPEC-ab12', planCommit: null, params: SCOPE, actionId: 'b'.repeat(32), sessionHash: 'h'.repeat(16) });
  assert.equal(refused.state, 'refused');
  assert.equal(calls.length, 1);
  // Without the reviewed scope, or with only part of it, nothing is called either.
  for (const params of [{}, { tasks: SCOPE.tasks }, { tasks: SCOPE.tasks, access: 'default' }]) {
    const unscoped = await handler({ ticket: 'SPEC-ab12', planCommit: PLAN, params, actionId: 'b'.repeat(32), sessionHash: 'h'.repeat(16) });
    assert.equal(unscoped.code, 'scope_required');
  }
  assert.equal(calls.length, 1);
  assert.deepEqual(readdirSync(grantsDir(stateDir)), []);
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
  assert.match(text, /Nur ein Fortschritts-Update: seit der Freigabe bei dddddddddddd hat Commit cccccccccccc nur Aufgaben-Häkchen in tasks\.md geändert \(abgehakt TASK-BF-001\)\./);
  assert.match(text, /Bestätigen hält Commit cccccccccccc als freigegebenen Plan fest\./);
  assert.match(text, /Kein Aufgabentext, keine Abnahmeprüfung, kein Abhängigkeitstext und keine andere Datei hat sich geändert\./);
  assert.ok(dialog.lines.includes(COMPARISON_LIMIT), 'the limit of the comparison is said');
  assert.match(text, /Plan-Commit: cccccccccccc\. Ändert sich der Plan, bevor das läuft, startet nichts\./);
  const section = releaseSection(t);
  assert.match(texts(section), /Nur ein Fortschritts-Update/);
  let note = null;
  walk(section, (n) => { if (n.attrs['data-comparison']) note = n; });
  assert.equal(note.attrs['data-comparison'], 'progress_only');
  assert.equal(note.attrs.role, 'note');
  const unticked = planComparison(compared(answer('progress_only', { unticked: ['TASK-BF-002'], ticked: ['bogus<b>'] })));
  assert.match(unticked.headline, /\(Haken entfernt TASK-BF-002\)/);
  assert.doesNotMatch(unticked.headline, /bogus/);
});

test('a changed or unknown plan says so and grants nothing', () => {
  const changed = planComparison(compared(answer('changed', { paths: ['specs/board/spec.md', 'tasks.md'], paths_truncated: true })));
  assert.equal(changed.status, 'changed');
  assert.match(changed.headline, /Der Plan hat sich seit der Freigabe bei dddddddddddd geändert: specs\/board\/spec\.md, tasks\.md und mehr\./);
  assert.match(changed.next, /Lies den geänderten Plan auf develop, bevor du bestätigst/);
  for (const [reason, words] of [['missing_object', /nicht mehr im Verlauf dieses Repositorys/], ['limit', /innerhalb der Grenzen/],
    ['ambiguous_tasks', /tasks\.md lässt sich nicht sauber lesen/], ['unsupported_entry', /symbolischen Link/],
    ['release_commit_unknown', /nennt keinen vollständigen Commit/], ['weird', /der Grund ist nicht bekannt/]]) {
    const view = planComparison(compared(answer('unavailable', { reason })));
    assert.equal(view.status, 'unavailable', reason);
    assert.match(view.headline, words, reason);
    assert.match(view.next, /Behandle es als geänderten Plan/, reason);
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
  assert.match(identical.headline, /Der Planinhalt ist seit der Freigabe bei dddddddddddd gleich/);
  assert.match(identical.next, /hält Commit cccccccccccc/);
});

test('a comparison for another plan or release commit is unavailable', () => {
  for (const mismatch of [{ plan_commit: 'e'.repeat(40) }, { released_commit: 'f'.repeat(40) }]) {
    const view = planComparison(compared(answer('changed', { paths: ['secret.md'], ...mismatch })));
    assert.equal(view.status, 'unavailable');
    assert.match(view.headline, /Planvergleich passt nicht zu den gezeigten Commits/);
    assert.doesNotMatch(view.headline, /secret\.md/);
  }
});

test('a comparison matches an abbreviated released commit by prefix', () => {
  const shortRelease = OLD.slice(0, 12);
  const t = compared(answer('changed', { paths: ['specs/board/spec.md'] }));
  t.plan.release.plan_commit = shortRelease;
  const view = planComparison(t);
  assert.equal(view.status, 'changed');
  assert.match(view.headline, /seit der Freigabe bei dddddddddddd/);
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
  const outcome = await handler({ ticket: 'SPEC-ab12', planCommit: dialog.planCommit, params: dialog.fields,
    actionId: 'c'.repeat(32), sessionHash: 'h'.repeat(16) });
  assert.deepEqual(sent, [PLAN]);
  assert.equal(outcome.state, 'refused');
  assert.equal(outcome.code, 'plan_changed');
  assert.equal(outcome.launched, undefined);
  assert.match(releaseProgress(outcome), /^Nichts wurde freigegeben oder gestartet: .*bestätige noch einmal\.$/);
  assert.deepEqual(readdirSync(grantsDir(stateDir)), []);
});

// TASK-NCW-022: release only an explicitly reviewed implementation scope.
const previewed = (beads, { release = null, stage = 'plan-review', tasks = null, groups = null, dependencies = [] } = {}) => {
  const t = ticket(stage, beads, release);
  t.plan.release_scope = {
    version: 1, change: 'board-filters',
    tasks: tasks ?? beads.filter((b) => b.task_id).map((b) => ({ id: b.task_id, bead: b.bead_id, status: b.status, ready: b.ready, title: b.title })),
    groups: groups ?? [beads.filter((b) => b.task_id && b.status !== 'closed').map((b) => b.task_id)],
    dependencies,
    cost: { status: 'unavailable', reason: 'no reliable metering: the cost of these Leads is not known before they run' },
  };
  return t;
};
const DEPENDS = [['TASK-BF-002', 'TASK-BF-001'], ['TASK-BF-003', 'TASK-BF-001']];
const WAVES = [['TASK-BF-001'], ['TASK-BF-002', 'TASK-BF-003']];

test('the scope confirmation shows the plan, tasks, parallel groups, access, cap, likely starts and unknown cost', () => {
  const beads = [bead(1), bead(2, { ready: false }), bead(3, { ready: false }), bead(4, { status: 'closed', ready: false })];
  const t = previewed(beads, { groups: WAVES, dependencies: DEPENDS });
  const board = { settings: { max_leads: 3, lead_access: 'full-access' }, live_leads: 1 };
  const dialog = releaseConfirmation(t, board, null);
  const text = dialog.lines.join('\n');
  assert.deepEqual(dialog.tasks, ['TASK-BF-001', 'TASK-BF-002', 'TASK-BF-003'], 'a closed task is not in the scope');
  assert.deepEqual(dialog.fields, { tasks: ['TASK-BF-001', 'TASK-BF-002', 'TASK-BF-003'], access: 'full-access', max_leads: 3 });
  assert.match(text, /Änderung: board-filters/);
  assert.match(text, /Plan-Commit: cccccccccccc\./);
  assert.match(text, /Umfang: 3 Aufgaben von 3 offenen: TASK-BF-001, TASK-BF-002, TASK-BF-003\./);
  assert.match(text, /Parallele Gruppen: 1\) TASK-BF-001; 2\) TASK-BF-002, TASK-BF-003\./);
  assert.match(text, /Lead-Grenze: 3, laufen gerade: 1, frei: 2\./);
  assert.match(text, /Startet wahrscheinlich jetzt: SPEC-e001\./);
  assert.match(text, /Kosten: nicht bekannt \(no reliable metering/);
  assert.match(text, /VOLLZUGRIFF/);
  assert.match(text, /Für automatische Starts wird nichts angemeldet/);
  assert.doesNotMatch(text, /Kept in the backlog/);
});

test('a bounded scope keeps the rest in the backlog and a partial plan names its missing prerequisite', () => {
  const beads = [bead(1), bead(2, { ready: false }), bead(3, { ready: false })];
  const t = previewed(beads, { groups: WAVES, dependencies: DEPENDS });
  const bounded = releaseConfirmation(t, BOARD, null, null, ['TASK-BF-001', 'TASK-BF-003']);
  assert.deepEqual(bounded.fields.tasks, ['TASK-BF-001', 'TASK-BF-003']);
  assert.match(bounded.lines.join('\n'), /Im Backlog behalten: TASK-BF-002\./);
  assert.match(bounded.lines.join('\n'), /Parallele Gruppen: 1\) TASK-BF-001; 2\) TASK-BF-003\./);
  assert.deepEqual(bounded.missing, []);
  const partial = releaseConfirmation(t, BOARD, null, null, ['TASK-BF-002']);
  assert.deepEqual(partial.missing, [['TASK-BF-002', 'TASK-BF-001']]);
  assert.match(partial.lines.join('\n'), /Fehlende Voraussetzungen: TASK-BF-002 braucht TASK-BF-001\. Nogging lehnt diesen Umfang ab/);
  assert.equal(partial.starting, 0, 'no ready Bead of the scope, so no likely start');
  // A closed prerequisite is done: the same partial scope misses nothing.
  const done = previewed([bead(1, { status: 'closed', ready: false }), bead(2)], { dependencies: DEPENDS.slice(0, 1) });
  assert.deepEqual(missingPrerequisites(done, ['TASK-BF-002']), []);
  // Nothing selected: no scope fields, and the dialog says nothing can be released.
  const none = releaseConfirmation(t, BOARD, null, null, []);
  assert.deepEqual(none.fields, {});
  assert.match(none.lines.join('\n'), /keine Aufgabe ist ausgewählt/);
});

test('the capacity bounds the likely starts of a scope', () => {
  const four = [1, 2, 3, 4].map((n) => bead(n));
  const t = previewed(four);
  const dialog = releaseConfirmation(t, { settings: { max_leads: 2, lead_access: 'default' }, live_leads: 0 }, null, null,
    ['TASK-BF-001', 'TASK-BF-002', 'TASK-BF-003']);
  assert.equal(dialog.starting, 2);
  assert.equal(dialog.waiting, 1);
  assert.match(dialog.lines.join('\n'), /Startet wahrscheinlich jetzt: SPEC-e001, SPEC-e002\./);
  assert.match(dialog.lines.join('\n'), /Aufgaben, die bereit sind und an denen noch kein Lead arbeitet: 3 \(SPEC-e001, SPEC-e002, SPEC-e003\)\./, 'SPEC-e004 is outside the scope');
});

test('non-task Beads never enter a scope and an approved scope is preselected only for its plan commit', () => {
  const followUp = { bead_id: 'SPEC-f001', task_id: null, title: 'Follow-up', status: 'open', ready: true, sessions: [], signal: null };
  const t = previewed([bead(1), bead(2), followUp]);
  assert.deepEqual(scopeChoices(t).map((c) => c.id), ['TASK-BF-001', 'TASK-BF-002']);
  // An older server sends no preview: the choices come from the progress rows with a task.
  const older = ticket('plan-review', [bead(1), followUp]);
  assert.deepEqual(scopeChoices(older).map((c) => [c.id, c.selected]), [['TASK-BF-001', true]]);
  const scope = { version: 1, plan_commit: PLAN, tasks: ['TASK-BF-002'], access: 'default', max_leads: 5, digest: 'e'.repeat(64) };
  const approved = previewed([bead(1), bead(2)], { stage: 'in-work', release: { ...RELEASED, scope } });
  assert.deepEqual(scopeChoices(approved).map((c) => [c.id, c.selected]), [['TASK-BF-001', false], ['TASK-BF-002', true]]);
  const stale = previewed([bead(1), bead(2)], { stage: 'in-work', release: { ...RELEASED, plan_commit: 'd'.repeat(40), scope: { ...scope, plan_commit: 'd'.repeat(40) } } });
  assert.deepEqual(scopeChoices(stale).map((c) => c.selected), [true, true], 'a scope of an older plan is not carried over');
  // A task without its one Bead cannot be selected.
  const missing = previewed([bead(1)], { tasks: [{ id: 'TASK-BF-001', bead: null, status: 'missing', ready: false, title: null }] });
  assert.deepEqual(scopeChoices(missing).map((c) => c.selectable), [false]);
});

test('the release section offers the scope and one action, with no Keep in backlog control', () => {
  const t = previewed([bead(1), bead(2, { status: 'closed', ready: false })]);
  const section = releaseSection(t, { selected: new Set(['TASK-BF-001']) });
  const boxes = [];
  walk(section, (n) => { if (n.tag === 'input' && n.attrs['data-scope-task']) boxes.push(n); });
  assert.deepEqual(boxes.map((n) => n.attrs['data-scope-task']), ['TASK-BF-001', 'TASK-BF-002']);
  assert.deepEqual(buttons(section).map((n) => n.children[0].text), ['Plan freigeben']);
  const keep = [];
  walk(section, (n) => { if (n.attrs && 'data-keep' in n.attrs) keep.push(n); });
  assert.equal(keep.length, 0, 'no keep control in the release section');
  assert.equal(releaseMod.BACKLOG_TEXT, undefined, 'the status line of a withheld release is gone');
});

test('the action body takes the scope with its bounds', () => {
  const body = (doc) => Buffer.from(JSON.stringify({ idempotency_key: '0b5c2f1a-1111-4222-8333-944455556666', ticket: 'SPEC-ab12',
    plan_commit: PLAN, ...doc }));
  const parsed = parseActionBody(body(SCOPE), 'ticket.release');
  assert.equal(parsed.ok, true);
  assert.equal(parsed.planCommit, PLAN);
  assert.deepEqual(parsed.params, SCOPE);
  for (const bad of [{ tasks: [] }, { tasks: ['TASK-BF-001', 'TASK-BF-001'] }, { tasks: ['rm -rf'] }, { access: 'root' },
    { max_leads: 6 }, { max_leads: 0 }, { tasks: 'TASK-BF-001' }]) {
    assert.equal(parseActionBody(body({ ...SCOPE, ...bad }), 'ticket.release').ok, false, JSON.stringify(bad));
  }
  assert.deepEqual(Object.keys(BODY_RULES['ticket.release'].fields), ['plan_commit', 'tasks', 'access', 'max_leads']);
});

test('a changed or ineligible scope, a denied grant and a concurrent release start nothing and say so', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'nogg-release-scope-'));
  cleanups.push(() => rmSync(stateDir, { recursive: true, force: true }));
  const answers = [
    ['scope_incomplete', 'the selected tasks need open tasks outside the scope (TASK-BF-002 needs TASK-BF-001)'],
    ['scope_changed', 'the release scope changed after it was confirmed (Lead access confirmed default, now full-access)'],
    ['bad_grant', 'the tasks on the command line is not the grant\'s'],
  ];
  for (const [code, message] of answers) {
    const nogg = { async ticket() { const error = new Error(message); error.code = code; throw error; } };
    const outcome = await releaseHandler({ nogg, stateDir })({ ticket: 'SPEC-ab12', planCommit: PLAN, params: SCOPE,
      actionId: 'd'.repeat(32), sessionHash: 'h'.repeat(16) });
    assert.equal(outcome.state, 'refused', code);
    assert.equal(outcome.launched, undefined, code);
    const line = releaseProgress(outcome);
    if (code === 'bad_grant') assert.equal(line, 'Nichts wurde freigegeben: Nogging hat es abgelehnt.');
    else assert.match(line, /^Nichts wurde freigegeben oder gestartet: .*bestätige noch einmal\.$/);
    assert.ok(!line.includes(message), 'the server sentence is not shown');
  }
  // A manual release holds the release lock: nogg answers busy and the result says nothing started.
  const busy = { async ticket() { return { outcome: 'busy', launched: [], skipped: [] }; } };
  const outcome = await releaseHandler({ nogg: busy, stateDir })({ ticket: 'SPEC-ab12', planCommit: PLAN, params: SCOPE,
    actionId: 'e'.repeat(32), sessionHash: 'h'.repeat(16) });
  assert.equal(outcome.state, 'done');
  assert.equal(outcome.message, 'another release is starting Leads right now; nothing was started');
  assert.deepEqual(readdirSync(grantsDir(stateDir)), []);
  assert.match(releaseMessage({ launched: [], skipped: [{ bead: 'SPEC-e004', reason: 'outside_scope' }, { bead: 'SPEC-e005', reason: 'plan_changed' }] }),
    /SPEC-e004 \(its task is not in the approved scope\), SPEC-e005 \(the plan changed during this release\)/);
});

// TASK-AIC-003: a live update of a ticket page redraws the "Nächster Schritt" card with the
// release section, and a running action keeps the controls of both disabled. The page is rendered
// from the view itself with a fake document that can query and replace nodes, a stubbed fetch for
// the ticket's answer and a stubbed EventSource that pushes the live state.
class LiveNode {
  constructor(tag, text = null) {
    this.tag = tag;
    this.text = text;
    this.attrs = {};
    this.children = [];
    this.listeners = {};
    this.parent = null;
  }

  setAttribute(name, value) { this.attrs[name] = String(value); }
  getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; }
  getAttributeNames() { return Object.keys(this.attrs); }
  removeAttribute(name) { delete this.attrs[name]; }
  addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); }
  appendChild(child) {
    if (child.parent) child.parent.removeChild(child);
    child.parent = this;
    this.children.push(child);
    return child;
  }
  append(...nodes) { for (const node of nodes) this.appendChild(typeof node === 'string' ? new LiveNode('#text', node) : node); }
  removeChild(child) { this.children.splice(this.children.indexOf(child), 1); child.parent = null; return child; }
  replaceWith(node) {
    const at = this.parent.children.indexOf(this);
    if (node.parent) node.parent.removeChild(node);
    node.parent = this.parent;
    this.parent.children[at] = node;
    this.parent = null;
  }
  get firstChild() { return this.children[0] ?? null; }
  get textContent() { return this.tag === '#text' ? this.text : this.children.map((child) => child.textContent).join(''); }
  set textContent(value) { this.children = []; this.appendChild(new LiveNode('#text', String(value))); }
  // Only the selectors the ticket view uses: `[attr]`, `tag[attr]` and `[attr="value"]`.
  matches(selector) {
    const [, tag, attr, value] = /^(\w*)\[([\w-]+)(?:="([^"]*)")?\]$/.exec(selector) ?? [];
    return this.tag !== '#text' && attr !== undefined && (!tag || this.tag === tag) && attr in this.attrs
      && (value === undefined || String(this.attrs[attr]) === value);
  }
  querySelectorAll(selector) {
    const found = [];
    for (const child of this.children) walk(child, (n) => n.matches(selector) && found.push(n));
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
}

class FakeEventSource {
  static last = null;
  constructor(url) {
    this.url = url;
    this.readyState = 1;
    this.listeners = {};
    FakeEventSource.last = this;
  }
  addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); }
  close() { this.readyState = 2; }
  emit(type, payload) { for (const listener of this.listeners[type] ?? []) listener({ data: JSON.stringify(payload) }); }
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
const actionButtons = (node) => node.querySelectorAll('button[data-action]');
const enabledRelease = (node) => node.querySelectorAll('button[data-action]')
  .filter((b) => b.getAttribute('data-action') === 'ticket.release' && b.disabled !== true && b.getAttribute('disabled') === null);

/** Render the ticket view for `answer`; a `pending` path gets a fetch that ends only when the test ends it. */
async function renderLive(answer, { pending = [] } = {}) {
  const { getView } = await import('../web/router.js');
  const saved = { document: globalThis.document, fetch: globalThis.fetch, EventSource: globalThis.EventSource };
  globalThis.document = {
    createElement: (tag) => new LiveNode(tag),
    createElementNS: (namespace, tag) => new LiveNode(tag),
    createTextNode: (text) => new LiveNode('#text', text),
  };
  globalThis.EventSource = FakeEventSource;
  FakeEventSource.last = null;
  const held = [];
  globalThis.fetch = async (url) => {
    if (url === `/api/v1/tickets/${answer.id}`) return { ok: true, status: 200, json: async () => ({ data: answer }) };
    if (pending.includes(url)) return new Promise((resolve, reject) => held.push(() => reject(new TypeError('ended'))));
    return { ok: false, status: 404, json: async () => ({ error: { code: 'not_found' } }) };
  };
  const container = new LiveNode('main');
  getView('ticket').render(container, { id: answer.id });
  for (let i = 0; i < 5; i += 1) await settle();
  const body = container.querySelectorAll('[class]').find((n) => n.getAttribute('class') === 'detail-body');
  return {
    body,
    source: () => FakeEventSource.last,
    endHeld: async () => {
      for (const end of held.splice(0)) end();
      for (let i = 0; i < 5; i += 1) await settle();
    },
    restore: () => {
      getView('ticket').leave();
      Object.assign(globalThis, saved);
    },
  };
}

const READY = () => ticket('in-work', [bead(1), bead(2)], RELEASED);
const RUNNING = { groups: { execution: [lead('lead-1', 'SPEC-e001'), lead('lead-2', 'SPEC-e002')] } };
const controlsOf = (body) => [...actionButtons(body.querySelector('[data-next-card]')), ...actionButtons(body.querySelector('[data-release]'))];

test('A live change from ready to release to running redraws the card with no enabled release button', async () => {
  const page = await renderLive(READY());
  try {
    const card = page.body.querySelector('[data-next-card]');
    assert.ok(card, 'the human ticket shows the card');
    const before = card.textContent;
    assert.match(before, /Nächste bereite Aufgaben starten \(2\)/);
    assert.equal(enabledRelease(page.body).length, 2, 'the card and the section each offer the release');
    page.source().emit('snapshot', { data: RUNNING });
    const redrawn = page.body.querySelector('[data-next-card]');
    assert.notEqual(redrawn, card, 'the card is redrawn');
    assert.notEqual(redrawn.textContent, before, 'the card shows its new summary');
    assert.doesNotMatch(redrawn.textContent, /Nächste bereite Aufgaben starten/);
    assert.deepEqual(enabledRelease(page.body), [], 'no enabled release button in the card or the section');
  } finally {
    page.restore();
  }
});

test('A live change during a running action keeps the card and section controls disabled until it ends', async () => {
  const page = await renderLive(READY(), { pending: ['/api/v1/tickets', '/api/v1/routing'] });
  try {
    const control = page.body.querySelector('[data-next-card]').querySelector('button[data-action]');
    for (const listener of control.listeners.click) listener({ target: control });
    await settle();
    // A Lead starts on one Bead: one task stays ready, so both nodes still carry a release control.
    page.source().emit('snapshot', { data: { groups: { execution: [lead('lead-1', 'SPEC-e001')] } } });
    assert.ok(actionButtons(page.body.querySelector('[data-next-card]')).length > 0);
    assert.ok(actionButtons(page.body.querySelector('[data-release]')).length > 0);
    for (const b of controlsOf(page.body)) assert.equal(b.disabled, true, 'disabled while the action runs');
    page.source().emit('change', { event: { type: 'session.changed', session: { ...lead('lead-1', 'SPEC-e001', 'blocked'), group: 'execution' } } });
    for (const b of controlsOf(page.body)) assert.equal(b.disabled, true, 'still disabled after a second live change');
    await page.endHeld();
    page.source().emit('heartbeat', {});
    const after = controlsOf(page.body);
    assert.ok(after.length > 0);
    for (const b of after) assert.notEqual(b.disabled, true, 'enabled again once the action ended');
  } finally {
    page.restore();
  }
});

test('A live change on a page without a card changes nothing else', async () => {
  const page = await renderLive({ ...READY(), kind: 'execution' });
  try {
    assert.equal(page.body.querySelector('[data-next-card]'), null);
    const others = page.body.children.filter((n) => !n.matches('[data-release]') && n.querySelector('[data-release]') === null);
    const texts = others.map((n) => n.textContent);
    page.source().emit('snapshot', { data: RUNNING });
    assert.equal(page.body.querySelector('[data-next-card]'), null, 'no card appears');
    assert.deepEqual(page.body.children.filter((n) => others.includes(n)), others, 'the other nodes stay in place');
    assert.deepEqual(others.map((n) => n.textContent), texts, 'and unchanged');
  } finally {
    page.restore();
  }
});

// TASK-AID-004: the live redraw keeps the release section inside its disclosure.
test('A live update keeps a collapsed release section a closed disclosure with its summary and id', async () => {
  const page = await renderLive(READY(), { pending: ['/api/v1/tickets', '/api/v1/routing'] });
  try {
    const before = page.body.querySelector('[data-release]');
    assert.equal(before.tag, 'details');
    const id = before.getAttribute('id');
    const summary = before.children[0].textContent;
    before.open = false;
    page.source().emit('snapshot', { data: RUNNING });
    const after = page.body.querySelector('[data-release]');
    assert.notEqual(after, before, 'the section is redrawn');
    assert.equal(after.tag, 'details');
    assert.equal(after.open, false, 'still closed');
    assert.equal(after.getAttribute('id'), id);
    assert.equal(after.children[0].tag, 'summary');
    assert.equal(after.children[0].textContent, summary);
    assert.deepEqual(enabledRelease(after), [], 'the content follows the live state');
    after.open = true;
    page.source().emit('snapshot', { data: { groups: { execution: [lead('lead-1', 'SPEC-e001')] } } });
    const reopened = page.body.querySelector('[data-release]');
    assert.equal(reopened.open, true, 'an open section stays open');
    // While in work the release progress sits in Überblick, and its tab still shows it after a redraw.
    const tab = page.body.querySelector('[data-segment-tab="overview"]');
    for (const listener of tab.listeners.click) listener({ preventDefault() {} });
    const panel = page.body.querySelector('[data-segment-panel="overview"]');
    assert.equal(panel.hidden, false, 'the Überblick tab shows its segment');
    assert.ok(panel.querySelector('[data-release]') === reopened, 'the redrawn section sits in Überblick');
    // A redraw during a running action keeps its controls disabled.
    const control = page.body.querySelector('[data-next-card]').querySelector('button[data-action]');
    for (const listener of control.listeners.click) listener({ target: control });
    await settle();
    page.source().emit('snapshot', { data: { groups: { execution: [lead('lead-1', 'SPEC-e001')] } } });
    const during = page.body.querySelector('[data-release]');
    assert.equal(during.tag, 'details');
    assert.ok(actionButtons(during).length > 0);
    for (const b of actionButtons(during)) assert.equal(b.disabled, true);
  } finally {
    page.restore();
  }
});

// TASK-CFT-004: the buttons of the segmented page post the exact former request descriptors. The
// page is rendered, its button pressed in its segment, and the network request captured.
test('each button of the segmented ticket page posts the former request bytes after its confirmation', async () => {
  const KEY = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
  const saved = { confirm: globalThis.confirm, uuid: globalThis.crypto.randomUUID };
  globalThis.crypto.randomUUID = () => KEY;
  const press = async (answer, segment, action) => {
    const page = await renderLive(answer);
    const posts = [];
    const asked = [];
    globalThis.confirm = (text) => { asked.push(text); return true; };
    globalThis.fetch = async (url, init = {}) => {
      if (init.method === 'POST') {
        posts.push([url, init.method, init.body]);
        return { ok: true, status: 202, json: async () => ({ action: { id: 'a'.repeat(32), state: 'done' } }) };
      }
      if (url === `/api/v1/tickets/${answer.id}`) return { ok: true, status: 200, json: async () => ({ data: answer }) };
      if (url === '/api/v1/csrf') return { ok: true, status: 200, json: async () => ({ token: 't' }) };
      return { ok: false, status: 404, json: async () => ({ error: { code: 'not_found' } }) };
    };
    try {
      const panel = page.body.querySelector(`[data-segment-panel="${segment}"]`);
      const control = panel.querySelectorAll('button[data-action]').find((b) => b.getAttribute('data-action') === action);
      assert.ok(control, `${action} is in ${segment}`);
      for (const listener of control.listeners.click) listener({ target: control });
      for (let i = 0; i < 10; i += 1) await settle();
      return { posts, asked };
    } finally {
      page.restore();
    }
  };
  try {
    const body = (extra = '') => `{${extra}"ticket":"SPEC-ab12","idempotency_key":"${KEY}"`;
    const release = await press(ticket('plan-review', [bead(1)]), 'plan', 'ticket.release');
    assert.deepEqual(release.posts, [['/api/v1/actions/ticket.release', 'POST', `${body('"tasks":["TASK-BF-001"],"access":"default","max_leads":5,')},"plan_commit":"${PLAN}"}`]]);
    assert.equal(release.asked.length, 1, 'one confirmation');
    assert.match(release.asked[0], /Lead/, 'the release confirmation names the Leads it starts');
    const handoff = await press({ ...ticket('none', []), plan: { ...ticket('none', []).plan, change: null } }, 'plan', 'ticket.plan');
    assert.deepEqual(handoff.posts, [['/api/v1/actions/ticket.plan', 'POST', `${body()}}`]]);
    assert.equal(handoff.asked.length, 1);
    const review = { ...ticket('review', [bead(1, { status: 'closed' })], RELEASED), review: { rounds: [] } };
    const accept = await press(review, 'overview', 'ticket.accept');
    assert.deepEqual(accept.posts, [['/api/v1/actions/ticket.accept', 'POST', `${body()}}`]]);
    const rejected = { ...ticket('rejected', [bead(1, { status: 'closed' })], RELEASED), review: { rounds: [{ verdict: 'rejected' }] } };
    const back = await press(rejected, 'overview', 'ticket.rework');
    assert.deepEqual(back.posts, [['/api/v1/actions/ticket.rework', 'POST', `${body()}}`]]);
    assert.equal(back.asked.length, 1);
  } finally {
    globalThis.confirm = saved.confirm;
    globalThis.crypto.randomUUID = saved.uuid;
  }
});
