// TASK-NCW-026: the execution queue in the Console. Small (pure): the model of the queue answer, its
// groups and explanation, the revision preview, the read-only selection preview, the blocked paths of a
// move, keyboard moves and the optimistic order. Medium: a stale reorder and a changed roadmap through
// the writer, the Move menu as the phone's path without a drag, a cold read after restart, and the
// `ticket.queue` action from its body rule to the grant.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { find, findAll, hasClass, textOf } from './helpers/fake-dom.js';
import { parseActionBody, createActions, stateAudit } from '../server/actions.js';
import { queueHandler, queueMessage } from '../server/actions/queue.js';
import { grantsDir } from '../server/grants.js';
import { TICKET_VERBS } from '../server/nogg-client.js';
import { parseRoute, sectionOf } from '../web/router.js';

const {
  queueModel, peersOf, revisionLines, adoption, selectionPreview, moveCheck, moveChoices, keyboardMove, optimistic, queueOutcome,
  createQueueWriter,
} = await import('../web/queue-model.js');
const { queueNodes, moveMenu, dropMove } = await import('../web/views/queue.js');

const NOW = Date.parse('2026-12-12T12:00:00Z');
const KEY = '11111111-2222-4333-8444-555555555555';
const evidence = { bead: 'SPEC-a1', task: 'TASK-A-001', waits_on: 'SPEC-g1', waits_on_task: 'TASK-G-001', via: [] };
const item = (change, extra = {}) => ({ change, step: 1, position: null, priority: 2, ticket: `SPEC-t${change[0]}`, released_at: null,
  ready: 1, why: null, ...extra });

/** A queue answer: gamma runs, alpha (P0) waits on it, beta and delta are eligible in step 1, epsilon in step 2. */
const answer = (extra = {}) => ({
  version: 4,
  revision: { adopted: { roadmap_version: 2, at: '2026-12-11T00:00:00Z' }, roadmap_version: 3, current: false,
    diff: [{ change: 'epsilon', adopted: 1, proposed: 2 }, { change: 'zeta', adopted: null, proposed: 1 }] },
  groups: [
    { group: 'running', items: [item('gamma', { why: { code: 'running', reason: 'in work by lead-g', action: 'watch the Lead', sessions: ['lead-g'] } })] },
    { group: 'eligible', items: [item('beta'), item('delta'), item('epsilon', { step: 2 })] },
    { group: 'waiting', items: [item('alpha', { priority: 0, why: { code: 'dependency', reason: 'waits on gamma: SPEC-a1 (TASK-A-001) waits on SPEC-g1 (TASK-G-001)',
      action: 'finish gamma first', depends_on: 'gamma', evidence } })] },
    { group: 'unreleased', items: [item('zeta', { step: null, ticket: null, why: { code: 'unreleased', reason: 'not released for work', action: 'release its ticket' } })] },
  ],
  next: 'beta',
  capacity: { live_leads: 4, max_leads: 5 },
  explanation: 'Next: beta (step 1), because alpha comes earlier but waits on gamma: SPEC-a1 (TASK-A-001) waits on SPEC-g1 (TASK-G-001).',
  ...extra,
});
const names = (model, group) => model.groups.find((g) => g.group === group).items.map((i) => i.change);

// ---- small ----

test('the queue model keeps the four groups in order with one reason and next action per waiting item', () => {
  const model = queueModel(answer());
  assert.deepEqual(model.groups.map((g) => g.label), ['Läuft', 'Startbereit', 'Wartet', 'Nicht freigegeben']);
  assert.deepEqual(names(model, 'eligible'), ['beta', 'delta', 'epsilon']);
  const alpha = model.groups[2].items[0];
  assert.deepEqual([alpha.code, alpha.action], ['dependency', 'finish gamma first']);
  assert.match(alpha.reason, /waits on gamma/);
  assert.equal(model.next, 'beta');
  assert.equal(queueModel(null), null);
  assert.equal(queueModel({ groups: 'x' }), null);
});

test('a high priority item on unfinished work shows the next permitted peer and names the dependency', () => {
  const nodes = queueNodes(queueModel(answer()));
  const explanation = find(nodes, (n) => hasClass(n, 'queue-explanation'));
  assert.match(textOf(explanation), /Next: beta \(step 1\), because alpha comes earlier but waits on gamma/);
  const waiting = find(nodes, (n) => hasClass(n, 'queue-waiting'));
  assert.match(textOf(waiting), /Warum: waits on gamma.*Nächster Schritt: finish gamma first\./);
  assert.equal(find(waiting, (n) => hasClass(n, 'queue-handle')), null, 'waiting work has no handle');
  assert.equal(find(waiting, (n) => n.tag === 'select'), null, 'and no Move menu');
});

test('the revision preview lists each step change and adoption sends both versions', () => {
  const model = queueModel(answer());
  assert.deepEqual(revisionLines(model), ['epsilon: step 1 becomes step 2', 'zeta: joins the queue in step 1']);
  assert.deepEqual(adoption(model), { op: 'adopt', version: 4, roadmap_version: 3 });
  const current = queueModel(answer({ revision: { adopted: { roadmap_version: 3, at: null }, roadmap_version: 3, current: true, diff: [] } }));
  assert.equal(adoption(current), null);
  const nodes = queueNodes(current, { onAdopt: () => {} });
  assert.equal(find(nodes, (n) => hasClass(n, 'queue-adopt')), null, 'a current revision offers no adoption');
  assert.match(textOf(find(nodes, (n) => hasClass(n, 'queue-revision'))), /neueste Roadmap-Version 3/);
});

test('the selection preview only reads and names the launch constraint', () => {
  const model = queueModel(answer());
  assert.deepEqual(selectionPreview(model), ['1. beta (Schritt 1, P2, würde auf einem freien Platz starten)', '2. delta (Schritt 1, P2, wartet auf einen Platz)',
    '3. epsilon (Schritt 2, P2, wartet auf einen Platz)', '1 von 5 Lead-Plätzen sind frei.']);
  const preview = find(queueNodes(model, { onMove: () => {}, onAdopt: () => {} }), (n) => hasClass(n, 'queue-preview'));
  assert.equal(findAll(preview, (n) => n.tag === 'button' || n.tag === 'select').length, 0, 'the preview has no control');
});

test('a move is checked before it is sent: blocked paths name why, an allowed one carries the version', () => {
  const model = queueModel(answer());
  assert.deepEqual(peersOf(model, 'delta'), ['beta', 'delta']);
  assert.deepEqual(moveCheck(model, 'delta', 'top'),
    { allowed: true, fields: { op: 'move', change: 'delta', position: 'top', version: 4 }, peers: ['delta', 'beta'] });
  assert.match(moveCheck(model, 'alpha', 'top').reason, /alpha cannot be ordered: waits on gamma/);
  assert.match(moveCheck(model, 'beta', 'before', 'alpha').reason, /alpha cannot be ordered/);
  assert.match(moveCheck(model, 'beta', 'before', 'epsilon').reason, /another adopted step; change the roadmap order/);
  assert.equal(moveCheck(model, 'beta', 'before', 'delta').unchanged, true);
  assert.match(moveCheck(model, 'omega', 'top').reason, /not in the queue shown/);
});

test('ties keep the server order and the keyboard moves within a step only', () => {
  const model = queueModel(answer());
  assert.deepEqual(keyboardMove(model, 'delta', 'ArrowUp'), { position: 'before', other: 'beta' });
  assert.deepEqual(keyboardMove(model, 'beta', 'ArrowDown'), { position: 'after', other: 'delta' });
  assert.deepEqual(keyboardMove(model, 'delta', 'Home'), { position: 'top', other: null });
  assert.equal(keyboardMove(model, 'beta', 'ArrowUp'), null, 'the first of its step goes no higher');
  assert.equal(keyboardMove(model, 'delta', 'ArrowDown'), null, 'and the last does not cross into step 2');
  assert.equal(keyboardMove(model, 'alpha', 'ArrowUp'), null, 'waiting work does not move');
});

test('the optimistic order applies an allowed move to its step and leaves the rest', () => {
  const model = queueModel(answer());
  const moved = optimistic(model, moveCheck(model, 'delta', 'top'));
  assert.deepEqual(names(moved, 'eligible'), ['delta', 'beta', 'epsilon']);
  assert.deepEqual(names(model, 'eligible'), ['beta', 'delta', 'epsilon'], 'the model shown is not changed');
  assert.equal(optimistic(model, moveCheck(model, 'alpha', 'top')), model);
});

test('a drop before or after a peer follows the pointer half, and only eligible items are targets', () => {
  const target = (change, cls) => ({ getAttribute: (k) => ({ 'data-change': change, class: cls })[k], getBoundingClientRect: () => ({ top: 100, height: 40 }) });
  const model = queueModel(answer());
  assert.deepEqual(dropMove(model, 'delta', target('beta', 'queue-item queue-eligible'), 110), { position: 'before', other: 'beta' });
  assert.deepEqual(dropMove(model, 'delta', target('beta', 'queue-item queue-eligible'), 130), { position: 'after', other: 'beta' });
  assert.equal(dropMove(model, 'delta', target('alpha', 'queue-item queue-waiting'), 110), null);
  assert.equal(dropMove(model, 'delta', target('delta', 'queue-item queue-eligible'), 110), null);
});

test('the outcome of a queue write is a notice; stale and changed reads say what to do', () => {
  assert.deepEqual(queueOutcome({ state: 'done', message: 'placed delta at position 1 of 2 among the eligible work of step 1' }),
    { kind: 'success', text: 'Placed delta at position 1 of 2 among the eligible work of step 1.' });
  assert.match(queueOutcome({ state: 'refused', code: 'queue_changed' }).text, /Warteschlange hat sich seit dem Lesen geändert/);
  assert.match(queueOutcome({ state: 'refused', code: 'plan_changed' }).text, /Roadmap hat sich seit der Vorschau geändert/);
  assert.match(queueOutcome({ state: 'refused', code: 'not_eligible', message: 'alpha cannot be ordered' }).text, /^Nicht gespeichert: alpha/);
  assert.equal(queueOutcome({ state: 'cancelled' }), null);
});

test('the queue route is the landing page of Queue and Roadmap and the Roadmap stays in it', () => {
  assert.deepEqual(parseRoute('#/queue'), { view: 'queue', params: {} });
  assert.equal(sectionOf(parseRoute('#/queue')), 'queue');
  assert.equal(sectionOf(parseRoute('#/roadmap')), 'queue');
});

// ---- medium ----

test('a stale reorder is shown applied while it runs, then the newer queue replaces it', async () => {
  let model = queueModel(answer());
  const seen = [];
  const writer = createQueueWriter({
    shown: () => model,
    run: async (fields) => {
      seen.push({ fields, pending: names(optimistic(model, writer.state.pending), 'eligible') });
      return { state: 'refused', code: 'queue_changed', message: 'the queue is at version 5, not 4; read it again' };
    },
    show: () => {},
    reread: async () => { model = queueModel(answer({ version: 5 })); },
  });
  await writer.move('delta', 'top');
  assert.deepEqual(seen, [{ fields: { op: 'move', change: 'delta', position: 'top', version: 4 }, pending: ['delta', 'beta', 'epsilon'] }]);
  assert.deepEqual([writer.state.busy, writer.state.pending, model.version], [false, null, 5]);
  assert.match(writer.state.note.text, /Warteschlange hat sich seit dem Lesen geändert/);
  // A blocked move is explained and never sent.
  await writer.move('alpha', 'top');
  assert.equal(seen.length, 1);
  assert.match(writer.state.note.text, /^Nicht verschoben: alpha cannot be ordered/);
});

test('a changed roadmap refuses an adoption with the preview of the newer revision', async () => {
  let model = queueModel(answer());
  const sent = [];
  const writer = createQueueWriter({
    shown: () => model,
    run: async (fields) => { sent.push(fields); return { state: 'refused', code: 'plan_changed', message: 'the roadmap is at version 4' }; },
    show: () => {},
    reread: async () => {
      model = queueModel(answer({ revision: { ...answer().revision, roadmap_version: 4, diff: [{ change: 'beta', adopted: 1, proposed: 2 }] } }));
    },
  });
  await writer.adopt();
  assert.deepEqual(sent, [{ op: 'adopt', version: 4, roadmap_version: 3 }]);
  assert.match(writer.state.note.text, /Prüfe die neue Version vor der Übernahme/);
  assert.deepEqual(revisionLines(model), ['beta: step 1 becomes step 2']);
  assert.deepEqual(adoption(model), { op: 'adopt', version: 4, roadmap_version: 4 });
});

test('the Move menu is the path without a drag on a phone: each place among the peers, the unchanged ones left out', () => {
  const model = queueModel(answer({ groups: [...answer().groups.slice(0, 1),
    { group: 'eligible', items: [item('beta'), item('delta'), item('eta')] }, ...answer().groups.slice(2)] }));
  const moves = [];
  const menu = moveMenu(model, 'delta', (...args) => moves.push(args), false);
  const options = findAll(menu, (n) => n.tag === 'option').map((n) => [textOf(n), n.getAttribute('disabled')]);
  assert.deepEqual(options.map(([text]) => text), ['Verschieben …', 'An den Anfang des Schritts verschieben', 'Vor beta verschieben', 'Nach eta verschieben']);
  assert.deepEqual(moveChoices(model, 'delta').map((c) => c.allowed), [true, true, true]);
  menu.value = '2';
  for (const listener of menu.listeners.change) listener();
  assert.deepEqual(moves, [['delta', 'after', 'eta']]);
  // Every eligible item is reachable by keyboard and names its shortcut.
  const nodes = queueNodes(model, { onMove: () => {} });
  const eligible = findAll(nodes, (n) => hasClass(n, 'queue-eligible'));
  assert.ok(eligible.every((n) => n.getAttribute('tabindex') === '0' && n.getAttribute('aria-keyshortcuts')));
  assert.equal(moveMenu(queueModel(answer({ groups: [{ group: 'eligible', items: [item('beta')] }] })), 'beta', () => {}, false), null,
    'a change alone in its step has nothing to choose');
});

test('after a cold restart the same answer gives the same queue and the writer holds no state', () => {
  const first = queueModel(JSON.parse(JSON.stringify(answer())));
  const again = queueModel(JSON.parse(JSON.stringify(answer())));
  assert.deepEqual(again, first);
  const writer = createQueueWriter({ shown: () => again, run: async () => ({}), show: () => {}, reread: async () => {} });
  assert.deepEqual(writer.state, { busy: false, pending: null, note: null });
  const unavailable = queueNodes(null);
  assert.match(textOf(unavailable[0]), /Warteschlange ist nicht verfügbar/);
});

test('ticket.queue takes only its fields, runs nogg ticket queue with them in the grant and reads the roadmap once', async () => {
  const body = (doc) => Buffer.from(JSON.stringify({ ...doc, idempotency_key: KEY }));
  assert.ok(TICKET_VERBS.includes('queue'));
  assert.ok(parseActionBody(body({ op: 'adopt', version: 0, roadmap_version: 3 }), 'ticket.queue').ok);
  assert.ok(parseActionBody(body({ op: 'move', version: 2, change: 'delta', position: 'before', other: 'beta' }), 'ticket.queue').ok);
  for (const bad of [{ op: 'drop', version: 1 }, { op: 'move', version: -1 }, { op: 'move', version: 1, change: 'Bad Name' },
    { op: 'move', version: 1, position: 'bottom' }, { op: 'move', version: 1, rank: 3 }, { op: 'adopt' }]) {
    assert.equal(parseActionBody(body(bad), 'ticket.queue').ok, false, JSON.stringify(bad));
  }
  const stateDir = mkdtempSync(join(tmpdir(), 'nogg-queue-'));
  try {
    const calls = [];
    let refreshed = 0;
    const nogg = { ticket: async (verb, args) => {
      calls.push({ verb, args, grant: JSON.parse(readFileSync(join(grantsDir(stateDir), `${args[1]}.json`), 'utf8')) });
      return { result: 'moved', version: 3, change: 'delta', step: 1, peers: ['delta', 'beta'] };
    } };
    const runner = createActions({ handlers: new Map([['ticket.queue', queueHandler({ nogg, stateDir, now: () => NOW,
      refreshRoadmap: async () => { refreshed += 1; } })]]), audit: stateAudit(stateDir, { now: () => NOW }), now: () => NOW });
    const params = { op: 'move', version: 2, change: 'delta', position: 'top' };
    const started = runner.submit({ name: 'ticket.queue', ticket: 'roadmap', key: KEY, params, sessionHash: 'h1' });
    await runner.settled(started.action.id);
    const ended = runner.get(started.action.id);
    assert.deepEqual([ended.state, ended.message], ['done', 'placed delta at position 1 of 2 among the eligible work of step 1']);
    assert.deepEqual([calls[0].verb, calls[0].args[0], calls[0].grant.action, calls[0].grant.ticket, calls[0].grant.params],
      ['queue', '--grant', 'ticket.queue', null, params]);
    assert.equal(refreshed, 1);
    assert.deepEqual(readdirSync(grantsDir(stateDir)), [], 'the grant is removed after the call');
    const refused = await queueHandler({ nogg: { ticket: async () => { throw Object.assign(new Error('stale'), { code: 'queue_changed' }); } }, stateDir })(
      { params, actionId: 'a', sessionHash: 'h' });
    assert.deepEqual([refused.state, refused.code], ['refused', 'queue_changed']);
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
  assert.equal(queueMessage({ result: 'adopted', roadmap_version: 3, version: 5 }), 'adopted roadmap version 3 for the queue (queue version 5)');
  for (const data of [null, {}, { result: 'moved', change: '<b>' }]) assert.equal(queueMessage(data), '');
});
