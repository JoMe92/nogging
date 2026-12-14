// TASK-TKT-002, browser side (small, pure): the board's columns and filters, card and stage
// text, the roadmap's progress and the text handling, all on the shared examples of the API.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  COLUMNS, DEFAULT_FILTERS, boardColumns, cardFacts, countLabels, filterOptions, matches, plainText, priorityLabel,
  progressOf, pruneFilters, stageLabel, statusLabel, taskLine, ticketFields, ticketHref,
} from '../web/ticket-format.js';
import { REPO_DIR } from './helpers/root.js';

const example = (verb) => JSON.parse(readFileSync(join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples', `${verb}.json`), 'utf8')).data;
const TICKETS = example('tickets').tickets;
const ids = (column) => column.tickets.map((t) => t.id);

test('the five status columns are in order and hold their Beads', () => {
  const columns = boardColumns(TICKETS, { ...DEFAULT_FILTERS, kind: 'all' });
  assert.deepEqual(columns.map((c) => c.title), ['Offen', 'In Arbeit', 'Blockiert', 'Zurückgestellt', 'Geschlossen']);
  assert.deepEqual(columns.map((c) => c.status), COLUMNS.map((c) => c.status));
  assert.deepEqual(ids(columns[0]), ['SPEC-ab12', 'SPEC-ef56', 'SPEC-kl12']);
  assert.deepEqual(ids(columns[1]), ['SPEC-e002']);
  assert.deepEqual(ids(columns[2]), []);
  assert.deepEqual(ids(columns[4]), ['SPEC-mn34'], 'the closed Bead the API sent is in the Closed column');
});

test('the closed column keeps the window and the order the API chose; an unknown status is not hidden', () => {
  const closed = ['SPEC-z', 'SPEC-a', 'SPEC-m'].map((id) => ({ ...TICKETS[4], id }));
  assert.deepEqual(ids(boardColumns(closed, { kind: 'all' })[4]), ['SPEC-z', 'SPEC-a', 'SPEC-m']);
  const columns = boardColumns([{ ...TICKETS[0], id: 'SPEC-p', status: 'pinned' }], { kind: 'all' });
  assert.equal(columns.length, 6);
  assert.deepEqual([columns[5].title, ids(columns[5])], ['Other', ['SPEC-p']]);
  assert.deepEqual(boardColumns(null).map((c) => c.tickets.length), [0, 0, 0, 0, 0]);
});

test('a column lists the most urgent first, then by id', () => {
  const open = [{ id: 'SPEC-b', priority: 2 }, { id: 'SPEC-a', priority: 2 }, { id: 'SPEC-c', priority: 0 }, { id: 'SPEC-d' }]
    .map((t) => ({ ...TICKETS[0], rank: null, next: false, ...t }));
  assert.deepEqual(ids(boardColumns(open, { kind: 'all' })[0]), ['SPEC-c', 'SPEC-a', 'SPEC-b', 'SPEC-d']);
});

test('the board opens on human tickets and hides execution Beads', () => {
  assert.equal(DEFAULT_FILTERS.kind, 'ticket');
  const shown = boardColumns(TICKETS).flatMap(ids);
  assert.deepEqual(shown.sort(), ['SPEC-ab12', 'SPEC-ef56', 'SPEC-kl12', 'SPEC-mn34']);
  assert.ok(!shown.includes('SPEC-e002'));
  assert.deepEqual(boardColumns(TICKETS, { kind: 'execution' }).flatMap(ids), ['SPEC-e002']);
  assert.equal(boardColumns(TICKETS, { kind: 'all' }).flatMap(ids).length, 5);
});

test('every filter narrows the board', () => {
  const all = { kind: 'all' };
  const pick = (filters) => boardColumns(TICKETS, { ...all, ...filters }).flatMap(ids).sort();
  assert.deepEqual(pick({ change: 'board-filters' }), ['SPEC-ab12', 'SPEC-e002']);
  assert.deepEqual(pick({ label: 'nogg:change:released-two' }), ['SPEC-kl12']);
  assert.deepEqual(pick({ priority: '2' }).length, 5);
  assert.deepEqual(pick({ priority: '1' }), []);
  assert.deepEqual(pick({ priority: 2, type: 'bug' }), []);
  assert.deepEqual(pick({ type: 'task' }).length, 5);
  assert.deepEqual(pick({ text: 'ef56' }), ['SPEC-ef56']);
  assert.deepEqual(pick({ text: '  TITLE of SPEC-MN34 ' }), ['SPEC-mn34'], 'text is case-insensitive and trimmed');
  assert.deepEqual(pick({ text: 'task-bf-002' }), ['SPEC-e002'], 'text also finds the task id');
  assert.deepEqual(pick({ change: 'board-filters', text: 'e002', type: 'task' }), ['SPEC-e002'], 'filters combine');
  assert.equal(matches(TICKETS[0]), true);
  assert.equal(matches(TICKETS.find((t) => t.id === 'SPEC-e002')), false, 'an execution Bead fails the default kind');
});

test('the filter options are the distinct values on the board, sorted', () => {
  assert.deepEqual(filterOptions(TICKETS), {
    changes: ['board-filters', 'released-two'],
    labels: ['nogg:change:board-filters', 'nogg:change:released-two', 'openspec:change:board-filters', 'openspec:task:TASK-BF-002'],
    priorities: [2],
    types: ['task'],
  });
  assert.deepEqual(filterOptions(undefined), { changes: [], labels: [], priorities: [], types: [] });
});

test('a card shows priority, type, labels, counts, ready mark, change and stage', () => {
  const facts = cardFacts({ ...TICKETS[0], priority: 1, ready: true, blocker_count: 1, dependent_count: 3 });
  assert.deepEqual(facts, {
    priority: 'P1', type: 'task', labels: ['nogg:change:board-filters'], counts: ['1 blocker', '3 dependents'],
    ready: true, change: 'board-filters', stage: 'Planprüfung', execution: false, next: true,
  });
  const execution = cardFacts(TICKETS.find((t) => t.id === 'SPEC-e002'));
  assert.equal(execution.stage, '', 'an execution Bead has no ticket stage');
  assert.equal(execution.execution, true);
  assert.deepEqual(countLabels({ blocker_count: 0, dependent_count: 1 }), ['1 dependent']);
  assert.deepEqual(countLabels({}), []);
  assert.equal(priorityLabel(0), 'P0');
  assert.equal(priorityLabel(null), '');
});

test('stages and statuses read as words, and an unknown one shows its own name', () => {
  assert.deepEqual(['none', 'planning', 'planner-ended', 'plan-review', 'in-work', 'review', 'done'].map(stageLabel),
    ['Noch kein Plan', 'Planung', 'Planung beendet', 'Planprüfung', 'In Arbeit', 'Prüfung', 'Erledigt']);
  assert.equal(stageLabel('shiny-new-stage'), 'shiny-new-stage');
  assert.equal(stageLabel(null), '');
  assert.equal(statusLabel('in_progress'), 'In Arbeit');
  assert.equal(statusLabel('hooked_up'), 'hooked up');
  assert.equal(statusLabel(undefined), 'Unbekannt');
});

test('a ticket link and the detail fields', () => {
  assert.equal(ticketHref('SPEC-ab12'), '#/ticket/SPEC-ab12');
  assert.equal(ticketHref('a/b'), '#/ticket/a%2Fb');
  const fields = ticketFields(example('ticket'));
  assert.deepEqual(fields.map((f) => f.label), ['Status', 'Priorität', 'Typ', 'Art', 'Phase', 'Änderung', 'Bereit', 'Erstellt', 'Aktualisiert']);
  assert.deepEqual(fields.find((f) => f.label === 'Phase'), { label: 'Phase', value: 'Planprüfung' });
  assert.ok(!fields.some((f) => f.label === 'Geschlossen'), 'an empty value is skipped');
});

test('the roadmap counts tasks done of total', () => {
  const { changes } = example('roadmap');
  const head = ({ done, total, text, percent }) => ({ done, total, text, percent });
  assert.deepEqual(head(progressOf(changes[0])), { done: 1, total: 3, text: '1 von 3', percent: 33 });
  assert.equal(progressOf(changes[0]).facts, '', 'an older answer carries no counters and no facts');
  assert.deepEqual(progressOf({ tasks_done: 9, tasks_total: 5 }).text, '5 von 5', 'done never exceeds the total');
  assert.deepEqual(head(progressOf({ tasks_done: 0, tasks_total: 0 })), { done: 0, total: 0, text: '0 von 0', percent: 0 });
  const line = taskLine(changes[0].tasks[0]);
  assert.deepEqual(line, { id: 'TASK-BF-001', done: true, text: 'Filters narrow the board.', facts: 'standard · security · ~750 loc', beadId: 'SPEC-e001', beadStatus: 'closed',
    unresolved: '', candidates: [], mirror: '', note: '' });
  assert.equal(taskLine({ id: 'TASK-X-001', size: null }).facts, '');
});

test('Markup in a description stays text', () => {
  const hostile = '<img src=x onerror=alert(1)>\n<script>alert(1)</script> &amp;';
  assert.equal(plainText(hostile), hostile, 'markup is neither escaped nor interpreted: it is kept as the characters it is');
  assert.equal(plainText('a\r\nb\rc'), 'a\nb\nc', 'line breaks are kept and normalised');
  assert.equal(plainText('x\ty\u0000\u001b[2Jz\u0085'), 'x\ty[2Jz', 'control characters never reach the page');
  assert.equal(plainText(null), '');
  assert.equal(plainText('abcdef', 3), 'abc');
});

test('a filter pick that left the menu is cleared, the operator\'s own kind and text stay', () => {
  const picked = { kind: 'execution', change: 'board-filters', label: 'nogg:change:board-filters', priority: '2', type: 'task', text: 'abc' };
  assert.deepEqual(pruneFilters(picked, TICKETS), { ...picked, status: '' }, 'picks still on offer stay');
  const after = TICKETS.filter((t) => t.change !== 'board-filters').map((t) => ({ ...t, priority: 1, type: 'bug' }));
  const gone = pruneFilters({ ...picked, kind: 'all', text: '' }, after);
  assert.deepEqual(gone, { kind: 'all', change: '', label: '', priority: '', type: '', text: '', status: '' });
  assert.equal(boardColumns(after, gone).flatMap(ids).length, after.length, 'cards are no longer hidden by a filter nobody can see');
  assert.deepEqual(pruneFilters(picked, after), { kind: 'execution', change: '', label: '', priority: '', type: '', text: 'abc', status: '' });
  assert.deepEqual(pruneFilters(DEFAULT_FILTERS, []), DEFAULT_FILTERS);
});

test('direction overrides and zero-width characters never reach a title, id or label', () => {
  const spoof = 'invoice\u202Etxt.exe\u2066x\u2069\u200b\u200d\u200e\u200f\u2060\ufeff\u00ad\u061c ok';
  assert.equal(plainText(spoof), 'invoicetxt.exex ok');
  assert.equal(plainText('naïve — "ok" 日本語\ttab\nline'), 'naïve — "ok" 日本語\ttab\nline', 'ordinary text is untouched');
  const facts = cardFacts({ ...TICKETS[0], labels: ['a\u202Eb'], type: 'ta\u200bsk', change: 'c\u2067h' });
  assert.deepEqual([facts.labels, facts.type, facts.change], [['ab'], 'task', 'ch']);
  assert.equal(ticketFields({ status: 'open', type: 'x\u202Ey' }).find((f) => f.label === 'Typ').value, 'xy');
});
