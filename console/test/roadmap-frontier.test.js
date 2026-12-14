// TASK-CKP-006 (small, pure): the Roadmap's flow line, its "Ready now" line and the "waits for"
// links, built from the roadmap answer. Read-only: the page has no control.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { find, findAll, hasClass, textOf } from './helpers/fake-dom.js';

const { roadmapNodes, flowSection } = await import('../web/views/roadmap.js');
const { flowParts, frontierOf } = await import('../web/ticket-format.js');

const example = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../schemas/console-api/v1/examples/roadmap.json'), 'utf8'));
const clone = (value) => JSON.parse(JSON.stringify(value));
const links = (node) => findAll(node, (n) => n.tag === 'a').map((n) => [textOf(n), n.getAttribute('href')]);

function frontierData() {
  const task = (id, bead, extra) => ({ id, done: false, text: id, tier: 'standard', security: false, size: null, bead_id: bead, bead_status: 'open', ready: false, blockers: [], ...extra });
  return {
    changes: [{ name: 'frontier', summary: '', state: 'open', tasks_done: 0, tasks_total: 3, linked_tickets: [], planned_at: null,
      ready: 2, in_work: 0, blocked: 0, waiting: 1, closed: 0,
      tasks: [task('TASK-F-001', 'SPEC-f1', { ready: true }), task('TASK-F-002', 'SPEC-f2', { ready: true }),
        task('TASK-F-003', 'SPEC-f3', { blockers: ['SPEC-f1', 'SPEC-f2'] })] }],
    archived: [],
    flow: { stages: { 'in-work': 2 }, closed_7d: 5, oldest_in_progress: { id: 'SPEC-f9', age_hours: 30 } },
  };
}

test('The flow line shows the closed Beads, the tickets in work and the oldest work in progress', () => {
  const [flow] = roadmapNodes(frontierData());
  assert.ok(hasClass(flow, 'roadmap-flow'), 'the flow is on top');
  const text = textOf(flow);
  assert.match(text, /5 in den letzten 7 Tagen geschlossen/);
  assert.match(text, /2 Tickets in Arbeit/);
  assert.match(text, /Am längsten in Arbeit: SPEC-f9 \(30 Std\.\)/);
  assert.deepEqual(links(flow), [['SPEC-f9', '#/ticket/SPEC-f9']]);
  assert.match(textOf(flowSection({ stages: {}, closed_7d: 0, oldest_in_progress: null })), /0 in den letzten 7 Tagen geschlossen.*Nichts ist in Arbeit/);
  assert.equal(flowSection(undefined), null, 'an answer without a flow has no line');
  assert.deepEqual(flowParts({ stages: { review: 1, odd: 3 }, closed_7d: 1, oldest_in_progress: { id: 'SPEC-a', age_hours: 100 } }),
    { closed: '1 in den letzten 7 Tagen geschlossen', stages: ['1 Ticket in Prüfung', '3 Tickets at odd'], oldest: { id: 'SPEC-a', text: '4 T' } });
});

test('The "Ready now" line lists the ready Beads and a waiting Bead says what it waits for', () => {
  const section = find(roadmapNodes(frontierData()), (n) => n.tag === 'section' && n.getAttribute('data-change') === 'frontier');
  const ready = find(section, (n) => hasClass(n, 'roadmap-ready'));
  assert.equal(textOf(ready), 'Jetzt bereit: SPEC-f1, SPEC-f2');
  assert.deepEqual(links(ready), [['SPEC-f1', '#/ticket/SPEC-f1'], ['SPEC-f2', '#/ticket/SPEC-f2']]);
  const waiting = find(section, (n) => hasClass(n, 'roadmap-waiting'));
  assert.equal(textOf(waiting), 'SPEC-f3 wartet auf SPEC-f1, SPEC-f2');
  assert.deepEqual(links(waiting).map(([, href]) => href), ['#/ticket/SPEC-f3', '#/ticket/SPEC-f1', '#/ticket/SPEC-f2']);
  assert.match(textOf(find(section, (n) => hasClass(n, 'ticket-counts'))), /2 bereit · 0 in Arbeit · 0 blockiert · 1 wartend · 0 geschlossen/);
});

test('A change with nothing ready says so, a done change has no frontier and the page has no control', () => {
  const data = frontierData();
  data.changes[0].tasks.forEach((t) => { t.ready = false; });
  assert.match(textOf(find(roadmapNodes(data), (n) => hasClass(n, 'roadmap-ready'))), /Jetzt bereit: nichts/);
  data.changes[0].state = 'done';
  assert.equal(find(roadmapNodes(data), (n) => hasClass(n, 'roadmap-frontier')), null);
  for (const tag of ['button', 'input', 'select', 'textarea', 'form']) assert.equal(find(roadmapNodes(frontierData()), (n) => n.tag === tag), null, tag);
});

test('An older answer without the new fields still renders as before', () => {
  const older = clone(example.data);
  delete older.flow;
  delete older.order;
  for (const change of older.changes) {
    for (const key of ['ready', 'in_work', 'blocked', 'waiting', 'closed']) delete change[key];
    for (const task of change.tasks) { delete task.ready; delete task.blockers; }
  }
  assert.equal(frontierOf(older.changes[0]), null);
  const nodes = roadmapNodes(older);
  assert.equal(find(nodes, (n) => hasClass(n, 'roadmap-flow') || hasClass(n, 'roadmap-frontier')), null);
  assert.equal(nodes.length, older.changes.length + 1, 'every change and the archive, as before');
});

test('The shipped example shows its flow and the Bead that waits', () => {
  const nodes = roadmapNodes(example.data);
  assert.match(textOf(nodes[0]), /5 in den letzten 7 Tagen geschlossen/);
  assert.match(textOf(find(nodes, (n) => hasClass(n, 'roadmap-waiting'))), /SPEC-e003 wartet auf SPEC-e002/);
});

test('Hostile ids and stage names stay text', () => {
  const data = frontierData();
  data.flow = { stages: { '<img src=x>': 1 }, closed_7d: 1, oldest_in_progress: { id: '<script>', age_hours: 1 } };
  data.changes[0].tasks[2].blockers = ['<b>x</b>'];
  const nodes = roadmapNodes(data);
  const all = findAll(nodes, () => true).map((n) => n.tag);
  assert.ok(!all.includes('img') && !all.includes('script') && !all.includes('b'));
});

// TASK-WDT-001: exact task progress. The partial fixture has one exact closed task, one foreign
// match and one duplicate mapping: the page says one of three closed and two unresolved.
function partialData() {
  const base = { done: false, tier: 'standard', security: false, size: null, ticked: false, mirror: 'unknown', unresolved: null, unresolved_text: null, candidates: [], bead_id: null, bead_status: null };
  return {
    changes: [{ name: 'partial', summary: '', state: 'open', tasks_done: 1, tasks_total: 3, tasks_unresolved: 2, tasks_reopened: 0, tasks_mirror_pending: 0,
      linked_tickets: [], planned_at: null, ready: 0, in_work: 0, blocked: 0, waiting: 0, closed: 1,
      tasks: [
        { ...base, id: 'TASK-P-001', text: 'Exact', done: true, ticked: true, mirror: 'matches', bead_id: 'SPEC-p1', bead_status: 'closed', ready: false, blockers: [] },
        { ...base, id: 'TASK-P-002', text: 'Foreign', ticked: true, unresolved: 'foreign', unresolved_text: 'Only a Bead of another change carries this task id.', candidates: ['SPEC-x9'], ready: false, blockers: [] },
        { ...base, id: 'TASK-P-003', text: 'Duplicate', unresolved: 'duplicate', unresolved_text: 'More than one Bead carries this exact pair; none is picked.', candidates: ['SPEC-p3', 'SPEC-p4'], ready: false, blockers: [] },
      ] }],
    archived: [],
  };
}

test('The partial fixture shows one of three closed and two unresolved tasks, without a completion claim', () => {
  const section = find(roadmapNodes(partialData()), (n) => n.tag === 'section' && n.getAttribute('data-change') === 'partial');
  const progress = find(section, (n) => hasClass(n, 'roadmap-progress'));
  assert.match(textOf(progress), /1 von 3 Aufgaben geschlossen.*2 ungeklärt/);
  assert.equal(find(section, (n) => n.tag === 'progress').getAttribute('aria-label'), '1 von 3 Aufgaben geschlossen');
  assert.doesNotMatch(textOf(section), /\bErledigt\b|Alle Aufgaben geschlossen/);
  assert.match(textOf(find(section, (n) => hasClass(n, 'progress-scope'))), /Pull Request, CI, Abnahme und Archivierung sind getrennte Angaben/);
});

test('An unresolved task says why and links its candidates; a picked Bead is never named', () => {
  const rows = findAll(roadmapNodes(partialData()), (n) => hasClass(n, 'task-unresolved'));
  assert.deepEqual(rows.map(textOf), [
    'Only a Bead of another change carries this task id. Prüfen: SPEC-x9',
    'More than one Bead carries this exact pair; none is picked. Prüfen: SPEC-p3, SPEC-p4',
  ]);
  assert.deepEqual(findAll(rows[1], (n) => n.tag === 'a').map((n) => n.getAttribute('href')), ['#/ticket/SPEC-p3', '#/ticket/SPEC-p4']);
});

test('A reopened checked task and a pending tick are told apart and counted', () => {
  const data = partialData();
  const [exact, foreign] = data.changes[0].tasks;
  Object.assign(exact, { done: false, bead_status: 'open', mirror: 'reopened' });
  Object.assign(foreign, { unresolved: null, unresolved_text: null, candidates: [], done: true, bead_id: 'SPEC-p2', bead_status: 'closed', ticked: false, mirror: 'pending' });
  Object.assign(data.changes[0], { tasks_done: 1, tasks_unresolved: 1, tasks_reopened: 1, tasks_mirror_pending: 1 });
  const section = find(roadmapNodes(data), (n) => n.tag === 'section' && n.getAttribute('data-change') === 'partial');
  assert.match(textOf(find(section, (n) => hasClass(n, 'roadmap-progress'))), /1 von 3 Aufgaben geschlossen.*1 ungeklärt · 1 wieder geöffnet · 1 Haken ausstehend/);
  const notes = findAll(section, (n) => hasClass(n, 'task-note')).map(textOf);
  assert.ok(notes.some((t) => /^Wieder geöffnet: .*zählt deshalb als offen/.test(t)));
  assert.ok(notes.some((t) => /^Geschlossen; der Haken in tasks.md steht noch aus/.test(t)));
});

test('A complete change is labelled by its tasks, not as delivered; an older answer has no notes', () => {
  const data = partialData();
  data.changes[0].state = 'done';
  assert.match(textOf(find(roadmapNodes(data), (n) => n.tag === 'h2' && /partial/.test(textOf(n)))), /Alle Aufgaben geschlossen/);
  const older = clone(example.data);
  const nodes = roadmapNodes(older);
  assert.equal(find(nodes, (n) => hasClass(n, 'task-note')), null);
  assert.equal(find(nodes, (n) => hasClass(n, 'progress-facts')), null);
  assert.match(textOf(find(nodes, (n) => hasClass(n, 'roadmap-progress'))), /1 von 3 Aufgaben geschlossen/);
});

test('Hostile reasons and candidate ids in a task stay text', () => {
  const data = partialData();
  data.changes[0].tasks[1].unresolved_text = '<img src=x>';
  data.changes[0].tasks[1].candidates = ['<script>'];
  const tagsFound = findAll(roadmapNodes(data), () => true).map((n) => n.tag);
  assert.ok(!tagsFound.includes('img') && !tagsFound.includes('script'));
});
