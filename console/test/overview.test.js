// TASK-CON-003: the overview's model (small, pure): grouping, nesting, ordering, badges,
// status and age text, and that hostile text stays text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  formatAge, groupSessions, harnessBadge, isActive, isEmpty, modelText, sessionHref, statusText, workId,
} from '../web/format.js';
import { CONSOLE_DIR } from './helpers/root.js';

const NOW = Date.parse('2026-12-08T12:00:00Z');

function session(fields) {
  return {
    name: 'sf-lead-a', role: 'lead', parent: null, bead_id: 'SPEC-a', planning_id: null, harness: 'claude',
    backend: 'herdr', requested_model: 'opus', reasoning_effort: 'high', tier: 'complex', profile_label: null,
    lifecycle_state: 'running', status: 'working', status_source: 'herdr', started_at: '2026-12-08T11:00:00Z',
    ended_at: null, exit_reason: null, working_directory: 'nogging', limit_reset_at: null, group: 'execution',
    ...fields,
  };
}

const EXAMPLE = {
  groups: {
    orchestrator: [session({ name: 'orch', role: 'orchestrator', group: 'orchestrator', bead_id: null, backend: 'tmux', status_source: 'event' })],
    planning: [session({ name: 'plan-1', role: 'planning', group: 'planning', bead_id: null, planning_id: 'nogging-console', harness: 'codex' })],
    execution: [
      session({ name: 'spec-old', started_at: '2026-12-08T09:00:00Z', ended_at: '2026-12-08T10:00:00Z', lifecycle_state: 'stopped', status: 'stopped' }),
      session({ name: 'lead-b', started_at: '2026-12-08T10:00:00Z', harness: 'pi' }),
      session({ name: 'spec-b', role: 'specialist:backend-engineer', parent: 'lead-b', started_at: '2026-12-08T11:30:00Z' }),
      session({ name: 'lead-c', started_at: '2026-12-08T11:30:00Z', harness: 'antigravity' }),
      session({ name: 'spec-lost', role: 'specialist:architect', parent: 'lead-gone', started_at: '2026-12-08T11:40:00Z' }),
    ],
    loop: [],
  },
  unmanaged: [{ harness: 'claude', status: 'idle', working_directory: 'nogging', terminal_title: 'hand started' }],
};

test('Roles are grouped', () => {
  const groups = groupSessions(EXAMPLE);
  assert.deepEqual(groups.map((g) => g.title), ['Orchestrator', 'Planning', 'Execution', 'Loops']);
  assert.deepEqual(groups.map((g) => g.count), [1, 1, 5, 0]);
  assert.deepEqual(groups[0].active.map((c) => c.session.name), ['orch']);
  assert.deepEqual(groups[1].active.map((c) => c.session.name), ['plan-1']);
});

test('a specialist nests under its Lead, and stands alone without one', () => {
  const [, , execution] = groupSessions(EXAMPLE);
  const nested = execution.active.find((card) => card.session.name === 'lead-b');
  assert.deepEqual(nested.children.map((s) => s.name), ['spec-b']);
  assert.ok(execution.active.some((card) => card.session.name === 'spec-lost' && card.children.length === 0));
  assert.ok(!execution.active.some((card) => card.session.name === 'spec-b'), 'a nested specialist is not listed twice');
});

test('active cards come newest first, ended ones below', () => {
  const [, , execution] = groupSessions(EXAMPLE);
  assert.deepEqual(execution.active.map((c) => c.session.name), ['spec-lost', 'lead-c', 'lead-b']);
  assert.deepEqual(execution.ended.map((s) => s.name), ['spec-old']);
  assert.equal(isActive(session({ ended_at: '2026-12-08T10:00:00Z' })), false);
  assert.equal(isActive(session({ lifecycle_state: 'failed' })), false);
  assert.equal(isActive(session({ lifecycle_state: 'starting' })), true);
});

test('badges: every harness, and an unknown one stays visible', () => {
  assert.deepEqual(harnessBadge('claude'), { key: 'claude', label: 'Claude Code' });
  assert.deepEqual(harnessBadge('codex'), { key: 'codex', label: 'Codex' });
  assert.deepEqual(harnessBadge('pi'), { key: 'pi', label: 'Pi' });
  assert.deepEqual(harnessBadge('antigravity'), { key: 'agy', label: 'Antigravity' });
  assert.deepEqual(harnessBadge('Mystery-1'), { key: 'unknown', label: 'Mystery-1' });
  assert.deepEqual(harnessBadge(null), { key: 'unknown', label: 'Unknown' });
  assert.equal(harnessBadge('x'.repeat(80)).label.length, 24);
});

test('age formatting', () => {
  const at = (seconds) => new Date(NOW - seconds * 1000).toISOString();
  assert.equal(formatAge(at(2), NOW), 'now');
  assert.equal(formatAge(at(42), NOW), '42 s');
  assert.equal(formatAge(at(5 * 60 + 10), NOW), '5 min');
  assert.equal(formatAge(at(3 * 3600), NOW), '3 h');
  assert.equal(formatAge(at(72 * 3600), NOW), '3 d');
  assert.equal(formatAge(at(-60), NOW), 'now', 'a clock a little ahead is not negative');
  assert.equal(formatAge(null, NOW), '');
  assert.equal(formatAge('not a date', NOW), '');
});

test('the state word comes first and the note follows it', () => {
  assert.equal(statusText(session({ state: 'running' })), 'running · working · herdr');
  assert.match(statusText(session({ state: 'idle', status: 'limit', limit_reset_at: '2026-12-08T14:30:00Z', status_source: 'rollout' })), /^idle · usage limit, resets \d\d:\d\d · rollout$/);
  assert.equal(statusText(session({ state: 'idle', status: 'something-new', status_source: 'pane' })), 'idle · status unknown · pane');
  assert.equal(workId(session({})), 'SPEC-a');
  assert.equal(workId(session({ bead_id: null, planning_id: 'p-1' })), 'p-1');
  assert.equal(modelText(session({})), 'opus · high · tier complex');
});

test('Markup in a title stays text', () => {
  const hostile = '<img src=x onerror=alert(1)>';
  assert.equal(harnessBadge(hostile).key, 'unknown');
  assert.equal(harnessBadge(hostile).label, hostile.slice(0, 24), 'handed on as plain text for textContent');
  assert.equal(sessionHref(hostile), `#/session/${encodeURIComponent(hostile)}`);
  assert.doesNotMatch(sessionHref(hostile), /[<>"]/);
  assert.equal(statusText(session({ state: 'idle', status: hostile })), 'idle · status unknown · herdr');
  const view = readFileSync(join(CONSOLE_DIR, 'web', 'views', 'agents.js'), 'utf8');
  assert.doesNotMatch(view, /innerHTML|insertAdjacentHTML|outerHTML/);
});

test('An empty system says so', () => {
  assert.equal(isEmpty({ groups: { orchestrator: [], planning: [], execution: [], loop: [] }, unmanaged: [] }), true);
  assert.equal(isEmpty(EXAMPLE), false);
  assert.equal(isEmpty({ groups: { orchestrator: [], planning: [], execution: [], loop: [] }, unmanaged: [{ harness: 'codex' }] }), false);
  assert.equal(isEmpty(null), true);
});

test('A live answer says when the data was last confirmed', async () => {
  const { freshness } = await import('../web/views/agents.js');
  const live = { live: true, fetched_at: '2026-12-08T11:59:30Z', stale: false, error: null, data: {} };
  assert.equal(freshness(live, NOW), 'Live · zuletzt bestätigt: vor 30 s');
  assert.equal(freshness({ ...live, fetched_at: '2026-12-08T11:59:58Z' }, NOW), 'Live · zuletzt bestätigt: gerade eben');
  assert.equal(freshness({ ...live, fetched_at: null }, NOW), 'Live · zuletzt bestätigt: gerade eben');
  assert.equal(freshness({ fetched_at: '2026-12-08T11:59:30Z', stale: false }, NOW), 'Aktualisiert: vor 30 s');
});

// ---- TASK-CFG-001: one state, one note, the same words on every page ----

import { countText, noteText, sessionState, stateColour, stateText } from '../web/format.js';

const finishedLead = (extra = {}) => session({ state: 'idle', status: 'done', status_source: 'record', ...extra });

test('The state and note text for each status', () => {
  const cases = [
    [{ state: 'running', status: 'working' }, 'running · working'],
    [{ state: 'idle', status: 'idle' }, 'idle · waiting'],
    [{ state: 'idle', status: 'needs_input' }, 'idle · needs input'],
    [{ state: 'idle', status: 'done' }, 'idle · signalled done'],
    [{ state: 'idle', status: 'blocked' }, 'idle · signalled blocked'],
    [{ state: 'idle', status: 'limit' }, 'idle · usage limit'],
    [{ state: 'idle', status: 'unknown' }, 'idle · status unknown'],
    [{ state: 'ended', status: 'stopped', ended_at: '2026-12-08T11:00:00Z', lifecycle_state: 'stopped' }, 'ended · stopped'],
    [{ state: 'ended', status: 'failed', ended_at: '2026-12-08T11:00:00Z', lifecycle_state: 'failed' }, 'ended · failed'],
    [{ state: 'ended', status: 'done', ended_at: '2026-12-08T11:00:00Z', lifecycle_state: 'done' }, 'ended · finished'],
    [{ state: 'ended', status: 'unknown', lifecycle_state: 'running' }, 'ended · record not closed'],
  ];
  for (const [fields, text] of cases) assert.equal(stateText(session(fields), { nowMs: NOW }), text, text);
  assert.match(stateText(session({ state: 'idle', status: 'limit', limit_reset_at: '2026-12-08T14:30:00Z' })), /^idle · usage limit, resets \d\d:\d\d$/);
  const at = (seconds) => new Date(NOW - seconds * 1000).toISOString();
  assert.equal(noteText(finishedLead(), { nowMs: NOW, signalAt: at(12 * 60) }), 'signalled done 12 min ago');
});

test('A finished Lead that is still up reads the same everywhere', () => {
  const lead = finishedLead({ name: 'lead-done' });
  const data = { groups: { orchestrator: [], planning: [], loop: [], execution: [lead, session({ name: 'lead-busy', state: 'running' }),
    session({ name: 'lead-old', state: 'ended', ended_at: '2026-12-08T10:00:00Z', lifecycle_state: 'stopped', status: 'stopped' })] }, unmanaged: [] };
  const [execution] = groupSessions(data).filter((entry) => entry.key === 'execution');
  assert.deepEqual([execution.running, execution.idle, execution.endedCount], [1, 1, 1]);
  assert.equal(countText(execution), '1 running · 1 idle');
  assert.equal(stateText(lead), 'idle · signalled done');
  assert.equal(isActive(lead), true);
  assert.equal(stateColour(lead), 'idle');
});

test('Counts name the state and ended sessions stay apart', () => {
  assert.equal(countText({ running: 3, idle: 4 }), '3 running · 4 idle');
  assert.equal(countText({ running: 0, idle: 2 }), '2 idle');
  assert.equal(countText({ running: 0, idle: 0 }), 'none running');
  const old = { groups: { execution: [session({ ended_at: '2026-12-08T10:00:00Z', lifecycle_state: 'stopped' })] } };
  assert.equal(sessionState(old.groups.execution[0]), 'ended', 'an answer without `state` is read by the same rule');
  assert.deepEqual(groupSessions(old).find((entry) => entry.key === 'execution').active, []);
});

test('A running row shows its last output line as its last event, as text', async () => {
  const { agentsNodes } = await import('../web/views/agents.js');
  const { find, findAll, hasClass, textOf } = await import('./helpers/fake-dom.js');
  const data = { groups: { orchestrator: [], planning: [], loop: [], execution: [
    session({ name: 'lead-run', state: 'running', last_output: '<img src=x onerror=alert(1)> editing file' }),
    finishedLead({ name: 'lead-idle', last_output: 'stale line' })] }, unmanaged: [] };
  const nodes = agentsNodes({ fetched_at: '2026-12-08T12:00:00Z', stale: false, live: false, data, error: null }, NOW);
  const lines = findAll(nodes, (n) => hasClass(n, 'agent-row-event'));
  assert.match(textOf(lines[0]), /^<img src=x onerror=alert\(1\)> editing file/);
  assert.equal(findAll(nodes, (n) => n.tag === 'img').length, 0);
});

// ---- TASK-NCW-005: current activity is not history, and the freshness sits in one status row ----

test('The Agents page says what is active now and what is history', async () => {
  const { FakeNode, find, findAll, textOf } = await import('./helpers/fake-dom.js');
  FakeNode.prototype.querySelector = function querySelector() { return null; };
  const { agentsNodes } = await import('../web/views/agents.js');
  const data = EXAMPLE;
  const live = agentsNodes({ live: true, fetched_at: '2026-12-08T11:59:30Z', stale: false, error: null, data }, NOW);
  const row = find(live, (node) => node.getAttribute('role') === 'status');
  assert.match(row.className, /ds-status-row/);
  assert.equal(find(row, (node) => node.getAttribute('data-freshness') !== null).textContent, 'Live · zuletzt bestätigt: vor 30 s');
  assert.match(textOf(row), /Folgt dem Livestream/);
  assert.match(textOf(row), /beendete sind Verlauf/);
  const polled = agentsNodes({ fetched_at: '2026-12-08T11:59:30Z', stale: true, error: null, data }, NOW);
  const polledRow = find(polled, (node) => node.getAttribute('role') === 'status');
  assert.match(textOf(polledRow), /Liest die Liste alle 15 s/);
  assert.match(polledRow.className, /ds-status-row-stale/);
  const summaries = findAll(live, (node) => node.tag === 'summary').map(textOf);
  assert.ok(summaries.length > 0 && summaries.every((text) => /^Verlauf: in den letzten 24 Stunden beendet \(\d+\), derzeit nicht aktiv$/.test(text)), summaries.join('|'));
});

// TASK-CAX-009: an empty state offers the Console action that fills it; the command waits folded.
test('the Agents empty state offers Neue Idee and keeps the command in the collapsed detail', async () => {
  const { FakeNode, find, findAll, textOf } = await import('./helpers/fake-dom.js');
  FakeNode.prototype.querySelector = function querySelector() { return null; };
  const { agentsNodes } = await import('../web/views/agents.js');
  const empty = { groups: { orchestrator: [], planning: [], execution: [], loop: [] }, unmanaged: [] };
  const nodes = agentsNodes({ fetched_at: '2026-12-08T11:59:30Z', stale: false, error: null, data: empty }, NOW);
  const state = find(nodes, (node) => /ds-state-empty/.test(node.className));
  const action = find(state, (node) => node.tag === 'a');
  assert.equal(textOf(action), 'Neue Idee');
  assert.equal(action.getAttribute('href'), '#/planner/new', 'a link to the form, never a start');
  const detail = find(state, (node) => node.tag === 'details');
  assert.ok(detail, 'the command sits in a details element');
  assert.equal(detail.getAttribute('open'), null, 'collapsed by default');
  assert.equal(textOf(find(detail, (node) => node.tag === 'summary')), 'Im Terminal');
  const codes = findAll(state, (node) => node.tag === 'code');
  assert.deepEqual(codes.map(textOf), ['nogg session launch']);
  assert.ok(codes.every((code) => findAll(detail, (node) => node === code).length === 1), 'no command outside the detail');
  assert.doesNotMatch(textOf(state), /Starte einen Agenten mit$/);
});

// ---- TASK-CFT-002: Arbeit › Agenten rows, the agent strip and the agent sheet ----

const AT = '2026-12-08T11:48:00Z';
const FIXTURES = [
  session({ name: 'lead-work', role: 'lead', bead_id: 'SPEC-w1', state: 'running', status: 'working', started_at: AT, last_output: 'editing file' }),
  session({ name: 'lead-ask', role: 'lead', bead_id: 'SPEC-q1', state: 'idle', status: 'needs_input', started_at: AT }),
  session({ name: 'plan-fail', role: 'planning', bead_id: null, planning_id: 'idea-x', state: 'ended', status: 'failed', ended_at: AT, exit_reason: 'crashed' }),
  session({ name: 'lead-done', role: 'lead', bead_id: 'SPEC-d1', state: 'ended', status: 'done', ended_at: AT, exit_reason: 'PR #1 open' }),
];

test('fixture sessions show arbeitet, braucht dich, Fehler and fertig', async () => {
  const { agentRow, agentRowModel } = await import('../web/agent-sheet.js');
  const { textOf } = await import('./helpers/fake-dom.js');
  assert.deepEqual(FIXTURES.map((s) => agentRowModel(s, NOW).word), ['arbeitet', 'braucht dich', 'Fehler', 'fertig']);
  const model = agentRowModel(FIXTURES[2], NOW);
  assert.deepEqual([model.role, model.title, model.event], ['Planer', 'idea-x', 'crashed'], 'role, title and the last event');
  assert.match(model.age, /12 min/);
  assert.match(textOf(agentRow(FIXTURES[0], NOW)), /^Lead · SPEC-w1 arbeitet.*editing file/);
});

test('the Agenten page, the strip and the sheet hold no form and no posting button for any fixture', async () => {
  const { agentsNodes } = await import('../web/views/agents.js');
  const { agentStrip, createAgentSheet } = await import('../web/agent-sheet.js');
  const { findAll } = await import('./helpers/fake-dom.js');
  const data = { groups: { orchestrator: [], loop: [], planning: [FIXTURES[2]], execution: [FIXTURES[0], FIXTURES[1], FIXTURES[3]] }, unmanaged: [] };
  const posted = [];
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { posted.push([url, init?.method]); return { ok: false, json: async () => ({}) }; };
  try {
    const page = agentsNodes({ fetched_at: AT, stale: false, live: false, data, error: null }, NOW);
    const sheet = createAgentSheet({ focus: () => {} });
    const strip = agentStrip({ sheet });
    strip.update(data);
    for (const l of strip.node.listeners?.click ?? []) l({});
    for (const [label, nodes] of [['page', page], ['strip', strip.node], ['sheet', sheet.node]]) {
      assert.equal(findAll(nodes, (n) => n.tag === 'form' || n.tag === 'input' || n.tag === 'textarea' || n.tag === 'select').length, 0, `${label}: no form`);
      const buttons = findAll(nodes, (n) => n.tag === 'button').map((n) => n.className);
      assert.ok(buttons.every((c) => /agent-strip|agent-sheet-close/.test(c)), `${label}: only the strip and the close button: ${buttons}`);
    }
    assert.ok(findAll(page, (n) => n.tag === 'a').length >= 8, 'the rows link their conversation and session page');
    assert.deepEqual(posted, [], 'nothing is read or posted');
  } finally { globalThis.fetch = oldFetch; }
});

test('a sheet row opens that agent\'s conversation and Details its session page', async () => {
  const { createAgentSheet } = await import('../web/agent-sheet.js');
  const { findAll, hasClass } = await import('./helpers/fake-dom.js');
  const sheet = createAgentSheet({ focus: () => {} });
  sheet.show({ groups: { execution: [FIXTURES[0], FIXTURES[3]], planning: [FIXTURES[2]], orchestrator: [session({ name: 'nogg-orchestrator-a', role: 'orchestrator', state: 'running' })] } });
  assert.equal(sheet.open, true);
  const rows = findAll(sheet.node, (n) => hasClass(n, 'agent-row'));
  assert.equal(rows.length, 1, 'only the running Planners and Leads');
  assert.equal(findAll(rows[0], (n) => hasClass(n, 'agent-row-chat'))[0].getAttribute('href'), '#/chat/lead-work');
  assert.equal(findAll(rows[0], (n) => hasClass(n, 'agent-row-details'))[0].getAttribute('href'), '#/session/lead-work');
  for (const l of sheet.node.listeners?.click ?? []) l({ target: { closest: () => ({}) } });
  assert.equal(sheet.open, false, 'following a link closes the sheet');
});
