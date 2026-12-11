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
const { progressRows, readyUnheld, releaseConfirmation, releaseOffer, releaseProgress } = await import('../web/ticket-release.js');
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
  plan: { change: 'board-filters', on_develop: true, plan_commit: PLAN, tasks: [], planners: [], release },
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
  assert.match(releaseConfirmation(moved, board, routing).lines.join('\n'),
    /The plan changed since it was released at dddddddddddd: confirming releases the new plan\./);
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
  assert.equal(releaseProgress({ state: 'refused', code: 'plan_changed', message: 'the plan changed' }), 'Refused: the plan changed.');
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
