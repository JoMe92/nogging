// TASK-BRD-004: a rejected result goes back to a revision planner or to the Leads. The
// `ticket.rework` action, its body rule, grant and audit; the reject dialog's destination choice and
// confirmation lines; the reject-then-send-back chain; the send-back controls at stage `rejected`;
// and the rework rows of the progress panel. Small (pure): the nogg client is a fake that reads
// the grant it is given, and the view runs on a fake DOM.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { grantsDir } from '../server/grants.js';
import { createConsoleServer } from '../server/server.js';
import { createNoggClient } from '../server/nogg-client.js';
import { loadAssets } from '../server/assets.js';
import { readOrCreateSecret } from '../server/secret.js';
import { CONSOLE_DIR, makeRoot, send, stubEnv } from './helpers/root.js';
import { createActions, parseActionBody, stateAudit } from '../server/actions.js';
import { reworkHandler, reworkMessage } from '../server/actions/rework.js';
import { confirmationText } from '../web/actions.js';
import { readyUnheld, releaseOffer } from '../web/ticket-release.js';
import {
  DESTINATIONS, canSendBack, chainProgress, createSendBackKeys, pendingRework, rejectNow, rejectSendBackConfirmation, rejectThenSendBack, reworkIds,
  sendBackConfirmation, sendBackLines, sendBackOffer, sendBackProgress,
} from '../web/ticket-sendback.js';

class FakeNode {
  constructor(tag, text = null) {
    this.tag = tag;
    this.text = text;
    this.attrs = {};
    this.children = [];
    this.listeners = {};
    this.value = '';
    this.disabled = false;
    this.textContent = text ?? '';
  }

  setAttribute(name, value) { this.attrs[name] = value; }
  addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); }
  appendChild(child) { this.children.push(child); return child; }
  append(...nodes) { this.children.push(...nodes.filter((n) => n !== null && n !== undefined)); }
  fire(type, event = {}) { for (const listener of this.listeners[type] ?? []) listener({ target: this, ...event }); }
}
globalThis.document = {
  createElement: (tag) => new FakeNode(tag),
  createTextNode: (text) => new FakeNode('#text', text),
};
const { releaseSection, reviewSection } = await import('../web/views/ticket.js');

const NOW = Date.parse('2026-12-11T09:30:00Z');
const KEY = '11111111-2222-4333-8444-555555555555';
const cleanups = [];
after(() => {
  for (const fn of cleanups) fn();
});

const body = (doc) => Buffer.from(JSON.stringify(doc));
const walk = (node, visit) => {
  if (!node) return;
  visit(node);
  for (const child of node.children) walk(child, visit);
};
const find = (root, predicate) => {
  const found = [];
  walk(root, (n) => predicate(n) && found.push(n));
  return found;
};
const textOf = (root) => find(root, (n) => n.tag === '#text').map((n) => n.text).join(' ');

const ticket = (stage, extra = {}) => ({ id: 'SPEC-ab12', kind: 'ticket', status: 'open', stage,
  plan: { change: 'board-filters', release: { at: '2026-12-09T10:00:00Z', plan_commit: '3f1c2b7a9d8e' } },
  review: { rounds: [] }, ...extra });
const board = (live = 1, extra = {}) => ({ settings: { max_leads: 2, lead_access: 'default', planning_access: 'default' },
  live_leads: live, planning_lock: { held: false }, ...extra });
const routing = { routing_file: { status: 'present' }, roles: { planning: [{ agent: 'claude' }], lead: [{ agent: 'codex', backend: 'tmux' }] } };

test('a rework takes only its ticket', () => {
  assert.deepEqual(parseActionBody(body({ ticket: 'SPEC-ab12', idempotency_key: KEY }), 'ticket.rework'),
    { ok: true, ticket: 'SPEC-ab12', key: KEY, planCommit: null, params: {} });
  for (const extra of [{ note: 'x' }, { plan_commit: 'abc1234' }]) {
    assert.equal(parseActionBody(body({ ticket: 'SPEC-ab12', idempotency_key: KEY, ...extra }), 'ticket.rework').ok, false);
  }
  assert.equal(parseActionBody(body({ idempotency_key: KEY }), 'ticket.rework').ok, false, 'a rework names its ticket');
});

test('a rework runs nogg ticket rework with a grant that holds no text, and is audited', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'nogg-rework-'));
  cleanups.push(() => rmSync(stateDir, { recursive: true, force: true }));
  const calls = [];
  const nogg = { ticket: async (verb, args) => {
    const grant = JSON.parse(readFileSync(join(grantsDir(stateDir), `${args[args.indexOf('--grant') + 1]}.json`), 'utf8'));
    calls.push({ verb, args, grant });
    return { outcome: 'launched', ticket: 'SPEC-ab12', rework: 'SPEC-rw01', created: true, session: 'lead-rw',
      launched: [{ bead: 'SPEC-rw01', session: 'lead-rw', kickoff: 'sent' }] };
  } };
  const runner = createActions({ handlers: new Map([['ticket.rework', reworkHandler({ nogg, stateDir, now: () => NOW })]]),
    audit: stateAudit(stateDir, { now: () => NOW }), now: () => NOW });
  const started = runner.submit({ name: 'ticket.rework', ticket: 'SPEC-ab12', key: KEY, params: { note: 'smuggled' }, sessionHash: 'h1' });
  await runner.settled(started.action.id);
  const ended = runner.get(started.action.id);
  assert.deepEqual([ended.state, ended.message, ended.launched],
    ['done', 'sent the result back to the Leads: made rework Bead SPEC-rw01, started Lead lead-rw', ['lead-rw']]);
  const [{ verb, args, grant }] = calls;
  assert.deepEqual([verb, args.slice(0, -1), grant.action, grant.ticket, grant.params],
    ['rework', ['SPEC-ab12', '--grant'], 'ticket.rework', 'SPEC-ab12', undefined]);
  assert.deepEqual(readdirSync(grantsDir(stateDir)), [], 'the grant is removed after the call');
  const lines = readFileSync(join(stateDir, 'audit.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(lines.map((l) => [l.act, l.action, l.ticket, l.launched]),
    [['action-start', 'ticket.rework', 'SPEC-ab12', []], ['action-result', 'ticket.rework', 'SPEC-ab12', ['lead-rw']]]);
});

test('the rework sentence names the Bead and its Lead', () => {
  assert.equal(reworkMessage({ outcome: 'running', rework: 'SPEC-rw01', session: 'lead-rw' }),
    'Lead lead-rw already works on rework Bead SPEC-rw01; nothing was started');
  assert.equal(reworkMessage({ outcome: 'launched', rework: 'SPEC-rw01', created: false, session: 'lead-rw',
    launched: [{ kickoff: 'failed' }] }),
  'sent the result back to the Leads: rework Bead SPEC-rw01, started Lead lead-rw; the kickoff did not arrive at lead-rw, '
    + 'resend it with nogg session kickoff');
  assert.equal(reworkMessage({ outcome: 'launched', rework: '<b>x</b>', session: 'lead-rw' }), '');
  assert.match(reworkMessage({ outcome: 'busy' }), /nothing was started/);
});

test("the dialog's destination choice and confirmation lines", () => {
  assert.deepEqual(DESTINATIONS.map((d) => [d.value, d.action]), [['planner', 'ticket.plan'], ['leads', 'ticket.rework'], ['later', null]]);
  const leads = rejectSendBackConfirmation(ticket('review'), 'The filter forgets its value', 'leads', board(), routing);
  assert.equal(leads.title, 'Ergebnis von SPEC-ab12 ablehnen und zurück an die Leads schicken?');
  assert.ok(leads.lines.includes('Notiz (28 Bytes): The filter forgets its value'), 'the reject lines come first');
  assert.ok(leads.lines.some((l) => l.startsWith('Danach: zurück an die Leads.') && l.includes('Rolle: Lead')));
  assert.ok(leads.lines.includes('Routing-Reihenfolge für lead: codex (tmux); es startet der erste, den die Nutzungsgrenze zulässt.'));
  assert.ok(leads.lines.some((l) => l.startsWith('Zugriff: Standard')));
  assert.ok(leads.lines.includes('Lead-Obergrenze: 2, laufen gerade: 1, frei: 1.'));
  const full = sendBackLines('leads', ticket('rejected'), board(2, { settings: { max_leads: 2, lead_access: 'full-access' } }), routing);
  assert.ok(full.some((l) => l.includes('kein Platz: Der Nacharbeits-Bead entsteht, aber kein Lead startet')));
  assert.ok(full.some((l) => l.startsWith('Zugriff: VOLLZUGRIFF')));
  const planner = rejectSendBackConfirmation(ticket('review'), 'x', 'planner',
    board(0, { planning_lock: { held: true, session: 'sf-planning-other' } }), routing);
  assert.equal(planner.title, 'Ergebnis von SPEC-ab12 ablehnen und zurück an die Planung schicken?');
  assert.ok(planner.lines.some((l) => l.includes('Rolle: Überarbeitungs-Planer der Änderung board-filters')));
  assert.ok(planner.lines.includes('Routing-Reihenfolge für planning: claude; es startet der erste, den die Nutzungsgrenze zulässt.'));
  assert.ok(planner.lines.some((l) => l.includes('gehalten von sf-planning-other')));
  const later = rejectSendBackConfirmation(ticket('review'), 'x', 'later', null, null);
  assert.equal(later.title, 'Ergebnis von SPEC-ab12 ablehnen?');
  assert.ok(later.lines.at(-1).startsWith('Danach: Noch wird nichts zurückgeschickt.'));
  assert.deepEqual(sendBackConfirmation('leads', ticket('rejected'), board(), routing).name, 'ticket.rework');
  assert.deepEqual(sendBackConfirmation('planner', ticket('rejected'), board(), routing).title,
    'Abgelehntes Ergebnis von SPEC-ab12 zurück an die Planung schicken?');
});

function chainDeps(answers, confirmed = true) {
  const seen = [];
  const run = async (request, deps) => {
    seen.push(request);
    const action = answers[request.name];
    deps.onProgress?.({ state: 'running' });
    return action;
  };
  const deps = { confirm: (text) => { seen.push(['confirm', text]); return confirmed; } };
  return { seen, run, deps };
}

test('A refused reject sends nothing back', async () => {
  const { seen, run, deps } = chainDeps({ 'ticket.reject': { state: 'refused', code: 'not_in_review', message: 'no' } });
  const confirmation = rejectSendBackConfirmation(ticket('review'), 'x', 'leads', board(), routing);
  const ended = await rejectThenSendBack({ ticket: 'SPEC-ab12', note: 'x', destination: 'leads', key: KEY, confirmation }, deps, run);
  assert.deepEqual(seen.filter((s) => !Array.isArray(s)).map((r) => r.name), ['ticket.reject'], 'no ticket.rework is posted');
  assert.equal(ended.sendBack, null);
  assert.equal(chainProgress(ended), 'Kein Urteil festgehalten: Nogging hat es abgelehnt. Das Ticket wird neu gelesen.');
});

test('a done reject posts the chosen send-back after it, once confirmed', async () => {
  const progress = [];
  const { seen, run, deps } = chainDeps({ 'ticket.reject': { state: 'done', message: 'rejected' },
    'ticket.rework': { state: 'done', message: 'sent the result back to the Leads: made rework Bead SPEC-rw01, started Lead lead-rw' } });
  const confirmation = rejectSendBackConfirmation(ticket('review'), 'x', 'leads', board(), routing);
  const ended = await rejectThenSendBack({ ticket: 'SPEC-ab12', note: 'x', destination: 'leads', key: KEY, confirmation }, deps, run,
    (step, action) => progress.push([step, action.state]));
  assert.deepEqual(seen[0], ['confirm', confirmationText(confirmation.title, confirmation.lines)], 'one confirmation, first');
  assert.deepEqual(seen.slice(1), [
    { name: 'ticket.reject', ticket: 'SPEC-ab12', fields: { note: 'x', return_path: 'leads' }, key: KEY, confirm: false },
    { name: 'ticket.rework', ticket: 'SPEC-ab12', key: null, confirm: false }]);
  assert.deepEqual(progress, [['reject', 'running'], ['sendBack', 'running']]);
  assert.equal(chainProgress(ended),
    'Abgelehnt: Deine Notiz steht im Ticket. Zurückgeschickt.');
  // To the planner the send-back is `ticket.plan`; "decide later" posts only the reject.
  const planner = chainDeps({ 'ticket.reject': { state: 'done' }, 'ticket.plan': { state: 'done' } });
  await rejectThenSendBack({ ticket: 'SPEC-ab12', note: 'x', destination: 'planner', confirmation }, planner.deps, planner.run);
  assert.deepEqual(planner.seen.slice(1).map((r) => r.name), ['ticket.reject', 'ticket.plan']);
  const later = chainDeps({ 'ticket.reject': { state: 'done' } });
  await rejectThenSendBack({ ticket: 'SPEC-ab12', note: 'x', destination: 'later', confirmation }, later.deps, later.run);
  assert.deepEqual(later.seen.slice(1).map((r) => r.name), ['ticket.reject']);
  const cancelled = chainDeps({}, false);
  assert.deepEqual(await rejectThenSendBack({ ticket: 'SPEC-ab12', note: 'x', destination: 'leads', confirmation },
    cancelled.deps, cancelled.run), { reject: { state: 'cancelled' }, sendBack: null });
  assert.equal(cancelled.seen.length, 1, 'a declined dialog posts nothing');
});

test('the send-back progress lines', () => {
  assert.match(sendBackProgress({ state: 'running' }), /^Das Ergebnis wird zurückgeschickt/);
  assert.equal(sendBackProgress({ state: 'refused', code: 'lead_cap_reached', message: '2 Leads already run' }),
    'Kein Lead gestartet: die Lead-Obergrenze ist erreicht.');
  assert.equal(sendBackProgress({ state: 'refused', code: 'planning_lock_held', message: 'held' }), 'Nicht zurückgeschickt: Nogging hat es abgelehnt.');
});

test('the reject form asks no destination: a note and one button, the reject posted alone', () => {
  const pressed = [];
  const section = reviewSection(ticket('review'), { onReject: (note, event) => pressed.push([note, event]) });
  assert.equal(find(section, (n) => n.tag === 'input' && n.attrs.type === 'radio').length, 0, 'the old radio is gone');
  assert.equal(find(section, (n) => n.tag === 'fieldset').length, 0);
  assert.ok(!textOf(section).includes('Wohin das Ergebnis'));
  const [note] = find(section, (n) => n.tag === 'textarea');
  const rejects = find(section, (n) => n.tag === 'button' && n.attrs['data-action'] === 'ticket.reject');
  assert.equal(rejects.length, 1, 'one button');
  note.value = 'Wrong colour';
  note.fire('input');
  rejects[0].fire('click', { mark: 1 });
  assert.deepEqual(pressed.map(([n, e]) => [n, e.mark]), [['Wrong colour', 1]]);
  assert.equal(find(section, (n) => n.attrs.class?.includes('review-sendback')).length, 0, 'no send-back control at review');
});

test('a reject without a destination posts the reject first and alone, after one confirmation', async () => {
  const runs = [];
  const asked = [];
  const deps = { confirm: (text) => { asked.push(text); return true; } };
  const run = async (action) => { runs.push(action.name); return { state: 'done' }; };
  const confirmation = rejectSendBackConfirmation(ticket('review'), 'x', 'later', null, null);
  const ended = await rejectThenSendBack({ ticket: 'SPEC-ab12', note: 'x', destination: 'later', confirmation }, deps, run);
  assert.deepEqual(runs, ['ticket.reject']);
  assert.equal(ended.sendBack, null);
  assert.equal(asked.length, 1);
  assert.match(asked[0], /Zurück an den Planer/);
});

test('Back to planner and Back to Leads stay at stage rejected', () => {
  const pressed = [];
  const section = reviewSection(ticket('rejected'), { onSendBack: (destination) => pressed.push(destination) });
  const buttons = find(section, (n) => n.tag === 'button' && /sendback/.test(n.attrs.class));
  assert.deepEqual(buttons.map((b) => [b.attrs['data-action'], textOf(b)]),
    [['ticket.plan', 'Zurück an den Planer'], ['ticket.rework', 'Zurück an die Leads']]);
  buttons.forEach((b) => b.fire('click'));
  assert.deepEqual(pressed, ['planner', 'leads']);
  for (const stage of ['review', 'in-work', 'planning', 'done']) assert.equal(canSendBack(ticket(stage)), false, stage);
  assert.equal(canSendBack(ticket('rejected', { status: 'closed' })), false);
  assert.equal(canSendBack({ ...ticket('rejected'), kind: 'execution' }), false);
});

test("the progress panel's rework row", () => {
  const shown = ticket('in-work', {
    review: { rounds: [{ round: 1, verdict: 'rejected', rework: ['SPEC-rw01', '<b>'] }] },
    progress: { beads: [
      { bead_id: 'SPEC-e001', task_id: 'TASK-BF-001', title: 'Task', status: 'closed', sessions: [] },
      { bead_id: 'SPEC-rw01', task_id: null, title: 'Rework for SPEC-ab12: Board', status: 'in_progress',
        sessions: [{ name: 'lead-rw', lifecycle_state: 'running', status: 'working' }] }] },
  });
  assert.deepEqual([...reworkIds(shown)], ['SPEC-rw01']);
  const section = releaseSection(shown);
  const rows = find(section, (n) => n.tag === 'li' && n.attrs['data-bead']);
  assert.deepEqual(rows.map((r) => [r.attrs['data-bead'], r.attrs.class]),
    [['SPEC-e001', 'task progress-bead'], ['SPEC-rw01', 'task progress-bead progress-rework']]);
  assert.ok(textOf(rows[1]).includes('rework'));
  assert.ok(textOf(rows[1]).includes('lead-rw'), 'the rework row shows its Lead');
  assert.ok(textOf(rows[1]).includes('running · working'), 'and its live status');
});

test('A release does not launch rework: Start next ready tasks does not count a rework Bead', () => {
  const shown = ticket('in-work', {
    review: { rounds: [{ round: 1, verdict: 'rejected', rework: ['SPEC-rw01'] }] },
    progress: { beads: [
      { bead_id: 'SPEC-e001', task_id: 'TASK-BF-001', title: 'Task', status: 'closed', ready: false, sessions: [] },
      { bead_id: 'SPEC-rw01', task_id: null, title: 'Rework', status: 'open', ready: true, sessions: [] }] },
  });
  assert.deepEqual(readyUnheld(shown), []);
  assert.equal(releaseOffer(shown), null, 'no release control is offered for the rework Bead alone');
});

test('A second press reuses the rework Bead: Back to Leads stays while it waits for a Lead', () => {
  const waiting = (status = 'open', sessions = [], rounds = [{ round: 1, verdict: 'rejected', rework: ['SPEC-rw01'] }]) => ticket('in-work', {
    review: { rounds },
    progress: { beads: [{ bead_id: 'SPEC-rw01', task_id: null, title: 'Rework for SPEC-ab12: Board', status, sessions }] },
  });
  assert.deepEqual(sendBackOffer(waiting()), { planner: false, leads: true,
    rework: { id: 'SPEC-rw01', title: 'Rework for SPEC-ab12: Board' } });
  const pressed = [];
  const section = reviewSection(waiting(), { onSendBack: (destination) => pressed.push(destination) });
  const buttons = find(section, (n) => n.tag === 'button');
  assert.deepEqual(buttons.map((b) => b.attrs['data-action']), ['ticket.rework'], 'only Back to Leads, no verdict control');
  buttons[0].fire('click');
  assert.deepEqual(pressed, ['leads']);
  assert.ok(textOf(section).includes('Der Nacharbeits-Bead SPEC-rw01 wartet auf einen Lead'));
  const dialog = sendBackConfirmation('leads', waiting(), board(), routing);
  assert.ok(dialog.lines[0].startsWith('Danach: zurück an die Leads. Der Nacharbeits-Bead SPEC-rw01 dieser Runde (Rework for SPEC-ab12: Board) bekommt einen Lead'));
  // Held by a live Lead, closed, an older round's Bead or an accepted round: nothing waits.
  const live = [{ name: 'lead-rw', lifecycle_state: 'running', status: 'working' }];
  for (const shown of [waiting('open', live), waiting('closed'),
    waiting('open', [], [{ round: 1, verdict: 'rejected', rework: ['SPEC-rw01'] }, { round: 2, verdict: 'rejected', rework: [] }]),
    waiting('open', [], [{ round: 1, verdict: 'accepted', rework: ['SPEC-rw01'] }])]) {
    assert.equal(pendingRework(shown), null);
    assert.equal(find(reviewSection(shown), (n) => n.tag === 'button').length, 0, 'the rounds show, no control');
  }
});

test('a send-back keeps its idempotency key until it reaches a verdict', async () => {
  let n = 0;
  const keys = createSendBackKeys(() => `00000000-0000-4000-8000-00000000000${(n += 1)}`);
  const rejected = ticket('rejected', { review: { rounds: [{ round: 1, verdict: 'rejected' }] } });
  const first = keys.keyFor(rejected, 'leads');
  assert.equal(keys.keyFor(rejected, 'leads'), first, 'a double press posts the same key');
  keys.ended({ state: 'failed' });
  assert.equal(keys.keyFor(rejected, 'leads'), first, 'a call without a verdict is retried with its key');
  keys.ended({ state: 'error' });
  assert.equal(keys.keyFor(rejected, 'leads'), first);
  assert.notEqual(keys.keyFor(rejected, 'planner'), first, 'another destination is another act');
  const leads = keys.keyFor(rejected, 'leads');
  keys.ended({ state: 'refused', code: 'lead_cap_reached' });
  assert.notEqual(keys.keyFor(rejected, 'leads'), leads, 'after a refusal the next press is a new act');
  // The chain posts the send-back with the key it is given, asked only after the reject is done.
  const asked = [];
  const { seen, run, deps } = chainDeps({ 'ticket.reject': { state: 'done' }, 'ticket.rework': { state: 'done' } });
  await rejectThenSendBack({ ticket: 'SPEC-ab12', note: 'x', destination: 'leads', confirmation: { title: 't', lines: [] },
    sendBackKey: () => { asked.push(seen.length); return KEY; } }, deps, run);
  assert.deepEqual(asked, [2], 'the key is made once the reject has run');
  assert.equal(seen.at(-1).key, KEY);
});

// ---- route level: the real server, a stub `scripts/nogg` ----

const assets = loadAssets(join(CONSOLE_DIR, 'web'));
const fixedSession = { check: () => ({ ok: true, session: { id: 'test-session' } }) };
const envelope = (data) => JSON.stringify({ api_version: 1, generated_at: '2026-12-11T09:30:00Z', data });

async function startConsole(stub = {}) {
  const made = makeRoot(stub);
  const stateDir = join(made.root, 'state');
  readOrCreateSecret(stateDir);
  const nogg = createNoggClient({ root: made.root, env: { ...stubEnv(), CONSOLE_TEST_STATE_DIR: stateDir } });
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets, sessionCheck: fixedSession, deps: { nogg, stateDir } });
  const bound = await server.listen();
  cleanups.push(async () => {
    await server.close();
    made.remove();
  });
  const host = `127.0.0.1:${bound.port}`;
  const call = (method, path, { body: text, headers = {} } = {}) => send({ port: bound.port, method, path, body: text,
    headers: { Host: host, ...(text !== undefined ? { Origin: `http://${host}`, 'Content-Type': 'application/json' } : {}), ...headers } });
  const token = async () => JSON.parse((await call('GET', '/api/v1/csrf')).body).token;
  const post = (doc, headers) => call('POST', '/api/v1/actions/ticket.rework', { body: JSON.stringify(doc), headers });
  const ticketCalls = () => made.calls().filter((line) => line.startsWith('ticket '));
  const settle = async (id) => {
    for (let i = 0; i < 400; i += 1) {
      const answer = JSON.parse((await call('GET', `/api/v1/actions/${id}`)).body).action;
      if (answer.state !== 'running') return answer;
      await new Promise((resolve) => setImmediate(resolve));
    }
    throw new Error('the action did not end');
  };
  return { call, token, post, ticketCalls, settle };
}

test('A rework without a CSRF token or from another site is refused', async () => {
  const { token, post, call, ticketCalls } = await startConsole();
  const valid = await token();
  const doc = { ticket: 'SPEC-ab12', idempotency_key: KEY };
  for (const headers of [{}, { 'X-Nogg-Csrf': `${valid}x` }]) {
    const answer = await post(doc, headers);
    assert.equal(answer.status, 403, JSON.stringify(headers));
    assert.equal(JSON.parse(answer.body).error.code, 'csrf_required');
  }
  const crossSite = await call('POST', '/api/v1/actions/ticket.rework', { body: JSON.stringify(doc),
    headers: { Origin: 'https://evil.example', 'X-Nogg-Csrf': valid } });
  assert.equal(crossSite.status, 403);
  assert.deepEqual(ticketCalls(), [], 'no process starts');
});

test('A double press of Back to Leads runs nogg ticket rework once', async () => {
  const { token, post, ticketCalls, settle } = await startConsole({
    'ticket rework': { stdout: envelope({ outcome: 'launched', ticket: 'SPEC-ab12', rework: 'SPEC-rw01', created: true,
      session: 'lead-rw', launched: [{ bead: 'SPEC-rw01', session: 'lead-rw', kickoff: 'sent' }] }) } });
  const headers = { 'X-Nogg-Csrf': await token() };
  const doc = { ticket: 'SPEC-ab12', idempotency_key: KEY };
  const [first, second] = await Promise.all([post(doc, headers), post(doc, headers)]);
  const id = JSON.parse(first.body).action.id;
  assert.equal(JSON.parse(second.body).action.id, id, 'the second press is the same action');
  const ended = await settle(id);
  assert.deepEqual([ended.state, ended.launched], ['done', ['lead-rw']]);
  const calls = ticketCalls();
  assert.equal(calls.length, 1, 'one nogg ticket rework, so one Lead at most');
  assert.match(calls[0], /^ticket rework SPEC-ab12 --grant [0-9a-f]{32}$/);
});

// TASK-AIC-005: the send-back confirmation asks in the page's language.
test('the send-back confirmation asks in German on a German page and in English on an English one', async () => {
  const { rejectThenSendBack } = await import('../web/ticket-sendback.js');
  for (const [locale, ask] of [[undefined, 'Jetzt starten?'], ['en', 'Start it now?']]) {
    const asked = [];
    const deps = { confirm: (text) => { asked.push(text); return false; } };
    const result = await rejectThenSendBack({ ticket: 'T-1', note: 'n', destination: 'plan',
      confirmation: { title: 'Send back', lines: ['T-1'], locale } }, deps, async () => assert.fail('nothing is sent'));
    assert.deepEqual(result, { reject: { state: 'cancelled' }, sendBack: null });
    assert.equal(asked[0], `Send back\n\nT-1\n\n${ask}`);
  }
});

// TASK-CS2-001: the ticket page's reject asks no browser dialog; the send-backs and accept still ask.
test('the page reject posts one ticket.reject with the note and no confirm call', async () => {
  const { seen, run } = chainDeps({ 'ticket.reject': { state: 'done' } });
  const deps = { confirm: () => { throw new Error('no confirm expected'); } };
  const progress = [];
  const ended = await rejectNow({ ticket: 'SPEC-ab12', fields: { note: 'Wrong colour' }, key: KEY }, deps, run, (a) => progress.push(a.state));
  assert.deepEqual(seen, [{ name: 'ticket.reject', ticket: 'SPEC-ab12', fields: { note: 'Wrong colour' }, key: KEY, confirm: false }]);
  assert.deepEqual(ended, { state: 'done' });
  assert.deepEqual(progress, ['running']);
});

test('the same reject note reuses its idempotency key; an empty note posts nothing', async () => {
  const { createKeys } = await import('../web/ticket-create.js');
  let n = 0;
  const keys = createKeys(() => `k${++n}`);
  assert.equal(keys.keyFor({ note: 'x' }), keys.keyFor({ note: 'x' }), 'an unchanged note keeps its key');
  assert.notEqual(keys.keyFor({ note: 'y' }), 'k1');
  const pressed = [];
  const section = reviewSection(ticket('review'), { onReject: (note) => pressed.push(note) });
  const [reject] = find(section, (node) => node.tag === 'button' && node.attrs['data-action'] === 'ticket.reject');
  assert.equal(reject.disabled, true, 'an empty note disables the button');
  reject.fire('click', {});
  assert.deepEqual(pressed, [], 'nothing is posted');
});

test('a send-back still asks and posts nothing before the answer', async () => {
  for (const destination of ['planner', 'leads']) {
    const { seen, run, deps } = chainDeps({}, false);
    const asked = sendBackConfirmation(destination, ticket('rejected'), board(), routing);
    const { runAction } = await import('../web/actions.js');
    const posted = [];
    const ended = await runAction({ name: asked.name, ticket: 'SPEC-ab12', key: KEY, title: asked.title, lines: asked.lines },
      { ...deps, post: async (...a) => { posted.push(a); return {}; }, fetch: async (...a) => { posted.push(a); return {}; } });
    assert.equal(ended.state, 'cancelled', destination);
    assert.equal(seen.filter(Array.isArray).length, 1, 'one confirmation');
    assert.deepEqual(posted, [], 'nothing posted');
    void run;
  }
});
