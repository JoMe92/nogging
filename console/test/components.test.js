// TASK-CSP-006 (small, pure): the shared components build their states from `el`, so values stay
// text, and each interactive component reports its busy, disabled and problem states the same way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { find, findAll, hasClass, textOf } from './helpers/fake-dom.js';
import {
  BUTTON_VARIANTS, CHIP_KINDS, NOTICE_KINDS, badge, button, card, chip, counterText, emptyState, errorState, field, input,
  loadingState, notice, pageHeading, panel, select, setBusy, setField, statusRow, submenu, tab, table, tabs, textarea, time, toolbar,
} from '../web/components.js';
import { emptyState as domEmptyState } from '../web/dom.js';

const HOSTILE = '<img src=x onerror=alert(1)>';

test('The button variants and the disabled state', () => {
  assert.deepEqual([...BUTTON_VARIANTS], ['primary', 'secondary', 'quiet', 'danger']);
  for (const variant of BUTTON_VARIANTS) {
    const node = button({ label: 'Save', variant });
    assert.equal(node.tag, 'button');
    assert.ok(hasClass(node, 'ds-btn') && hasClass(node, `ds-btn-${variant}`), variant);
    assert.equal(node.getAttribute('type'), 'button');
    assert.equal(node.hasAttribute('disabled'), false);
  }
  assert.ok(hasClass(button({ label: 'x', variant: 'nope' }), 'ds-btn-secondary'), 'an unknown variant is secondary');
  const off = button({ label: 'Save', disabled: true, type: 'submit' });
  assert.equal(off.hasAttribute('disabled'), true);
  assert.equal(off.getAttribute('type'), 'submit');
});

test('A busy control says so', () => {
  const node = button({ label: 'Refresh' });
  setBusy(node, true, 'Refreshing…');
  assert.equal(node.getAttribute('aria-busy'), 'true');
  assert.equal(node.hasAttribute('disabled'), true);
  assert.equal(textOf(node), 'Refreshing…');
  setBusy(node, true, 'Refreshing…'); // a second call keeps the first label
  setBusy(node, false);
  assert.equal(node.getAttribute('aria-busy'), null);
  assert.equal(node.hasAttribute('disabled'), false);
  assert.equal(textOf(node), 'Refresh');
  const started = button({ label: 'Release', busy: true, busyLabel: 'Releasing…' });
  assert.equal(started.getAttribute('aria-busy'), 'true');
  assert.equal(textOf(started), 'Releasing…');
  assert.equal(textOf(button({ label: 'Plan', busy: true })), 'Plan…', 'without a busy label the label gets an ellipsis');
});

test('A field explains its problem', () => {
  const control = input({ name: 'title' });
  const node = field({ id: 'new-title', label: 'Title', control, hint: 'A short line.', problem: `Refused: ${HOSTILE}`, counter: counterText('abc', 120) });
  assert.equal(control.getAttribute('id'), 'new-title');
  assert.equal(control.getAttribute('aria-describedby'), 'new-title-hint new-title-problem new-title-counter');
  assert.equal(control.getAttribute('aria-invalid'), 'true');
  assert.equal(find(node, (n) => n.tag === 'label').getAttribute('for'), 'new-title');
  const hint = find(node, (n) => n.getAttribute('id') === 'new-title-hint');
  const problem = find(node, (n) => n.getAttribute('id') === 'new-title-problem');
  assert.equal(textOf(hint), 'A short line.');
  assert.equal(textOf(problem), `Refused: ${HOSTILE}`, 'the problem is text');
  assert.ok(hasClass(problem, 'ds-problem'));
  assert.equal(problem.getAttribute('role'), 'alert');
  assert.equal(textOf(find(node, (n) => n.getAttribute('id') === 'new-title-counter')), '3 / 120');
  assert.equal(findAll(node, (n) => n.tag === 'img').length, 0, 'no element is made from the value');
});

test('A field without a hint or problem links nothing', () => {
  const control = textarea({ rows: 3, value: 'text' });
  field({ id: 'note', label: 'Note', control });
  assert.equal(control.getAttribute('aria-describedby'), null);
  assert.equal(control.getAttribute('aria-invalid'), null);
  assert.equal(control.getAttribute('rows'), '3');
  assert.equal(textOf(control), 'text');
});

test('A select lists its options and marks the chosen one', () => {
  const node = select({ options: [{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }], value: 'b', name: 'pick' });
  const options = findAll(node, (n) => n.tag === 'option');
  assert.deepEqual(options.map((o) => textOf(o)), ['Alpha', 'Beta']);
  assert.deepEqual(options.map((o) => o.hasAttribute('selected')), [false, true]);
  assert.ok(hasClass(node, 'ds-control') && hasClass(node, 'ds-select'));
});

test('The chip variants per status and agent', () => {
  assert.deepEqual([...CHIP_KINDS], ['status', 'agent', 'ci', 'live', 'neutral']);
  for (const status of ['open', 'in_progress', 'blocked', 'closed']) {
    assert.ok(hasClass(chip({ kind: 'status', value: status, text: status }), `ds-chip-status-${status}`));
  }
  for (const agent of ['claude', 'codex', 'pi', 'agy']) {
    const node = chip({ kind: 'agent', value: agent, text: agent });
    assert.ok(hasClass(node, 'ds-chip') && hasClass(node, 'ds-chip-agent') && hasClass(node, `ds-chip-agent-${agent}`));
  }
  assert.ok(hasClass(chip({ kind: 'ci', value: 'passing', text: 'CI passing' }), 'ds-chip-ci-passing'));
  assert.ok(hasClass(chip({ kind: 'live', value: 'live', text: 'Live' }), 'ds-chip-live-live'));
  assert.equal(textOf(chip({ kind: 'status', value: 'open', text: 'Open' })), 'Open', 'a chip carries its text');
  const hostile = chip({ kind: 'status', value: 'x" onclick="y', text: HOSTILE });
  assert.ok(hasClass(hostile, 'ds-chip-status-unknown'), 'an unsafe value falls back');
  assert.equal(hostile.className.includes('onclick'), false);
  assert.ok(hasClass(chip({ kind: 'nope', text: 'x' }), 'ds-chip-neutral'));
  assert.equal(textOf(badge(3)), '3');
});

test('Card and panel', () => {
  assert.ok(hasClass(card({ nested: true }, 'x'), 'ds-card-nested'));
  const node = panel({ title: 'Running sessions', level: 3 }, 'body');
  assert.equal(find(node, (n) => n.tag === 'h3').getAttribute('id'), node.getAttribute('aria-labelledby'));
  assert.equal(find(panel({ title: 'T', level: 9 }), (n) => /^h\d$/.test(n.tag)).tag, 'h4', 'the level is clamped');
});

test('A table scrolls inside its own region', () => {
  const node = table({ caption: 'Models per tier', head: ['Harness', 'Complex'], rows: [['Claude', HOSTILE]], rowHeader: true });
  assert.equal(node.getAttribute('role'), 'region');
  assert.equal(node.getAttribute('aria-label'), 'Models per tier');
  assert.equal(node.getAttribute('tabindex'), '0');
  assert.equal(textOf(find(node, (n) => n.tag === 'caption')), 'Models per tier');
  assert.deepEqual(findAll(node, (n) => n.tag === 'th').map((n) => n.getAttribute('scope')), ['col', 'col', 'row']);
  assert.equal(textOf(find(node, (n) => n.tag === 'td')), HOSTILE);
});

test('Tabs and the submenu mark the current page', () => {
  const nodes = [tab({ label: 'Models', href: '#/settings/models', current: true }), tab({ label: 'Routing', href: '#/settings/routing', 'data-view': 'routing' })];
  const menu = submenu('Settings', nodes);
  assert.equal(menu.tag, 'nav');
  assert.equal(menu.getAttribute('aria-label'), 'Settings');
  assert.deepEqual(nodes.map((n) => n.getAttribute('aria-current')), ['page', null]);
  assert.equal(nodes[1].getAttribute('data-view'), 'routing');
  assert.ok(hasClass(tabs('Main', nodes, { bar: true }), 'ds-tabs-bar'));
  assert.equal(hasClass(menu, 'ds-tabs-bar'), false);
});

test('A notice has a role and announces itself', () => {
  assert.deepEqual([...NOTICE_KINDS], ['info', 'success', 'warning', 'danger']);
  for (const kind of NOTICE_KINDS) {
    const node = notice({ kind, title: 'Heads up' }, 'Text');
    assert.ok(hasClass(node, `ds-notice-${kind}`));
    assert.equal(node.getAttribute('role'), kind === 'warning' || kind === 'danger' ? 'alert' : 'status');
  }
  assert.equal(notice({ kind: 'info', role: 'note' }).getAttribute('role'), 'note', 'a caller may choose the role');
  assert.ok(hasClass(notice({ kind: 'nope' }), 'ds-notice-info'));
});

test('The page heading and the time', () => {
  assert.equal(pageHeading('Agents').tag, 'h1');
  const withActions = pageHeading('Board', { actions: [button({ label: 'New' })] });
  assert.ok(hasClass(withActions, 'ds-page-head'));
  assert.equal(find(withActions, (n) => n.tag === 'h1').className, 'ds-page-heading');
  const now = Date.parse('2026-12-11T12:00:00Z');
  const node = time('2026-12-11T11:55:00Z', { nowMs: now, timeZone: 'UTC' });
  assert.equal(node.tag, 'time');
  assert.equal(node.getAttribute('datetime'), '2026-12-11T11:55:00Z');
  assert.equal(node.getAttribute('title'), '2026-12-11T11:55:00Z');
  assert.equal(textOf(node), '11:55:00 (vor 5 min)');
  assert.equal(textOf(time('2026-12-10T11:55:00Z', { nowMs: now, timeZone: 'UTC', text: 'yesterday' })), 'yesterday');
  assert.equal(time('not a time').tag, 'span', 'an unreadable value shows as is');
});

test('Empty, loading and failed read the same everywhere', () => {
  const states = [
    emptyState({ title: 'Nothing here', text: 'Start one with', hint: 'nogg session launch' }),
    loadingState({ text: 'Reading the list.' }),
    errorState({ title: 'The list is not available', text: 'The Console tries again shortly.' }),
  ];
  assert.deepEqual(states.map((s) => s.className), ['ds-state ds-state-empty', 'ds-state ds-state-loading', 'ds-state ds-state-error']);
  for (const state of states) {
    assert.equal(findAll(state, (n) => n.tag === 'h2').length, 1, 'a heading');
    assert.ok(textOf(find(state, (n) => n.tag === 'p')).length > 0, 'a line of text');
  }
  assert.equal(states[1].getAttribute('aria-busy'), 'true');
  assert.deepEqual(states.map((s) => s.getAttribute('role')), [null, 'status', 'alert']);
  assert.equal(textOf(find(states[0], (n) => n.tag === 'code')), 'nogg session launch');
  assert.equal(domEmptyState, emptyState, 'dom.js hands out the shared empty state, so its callers do not change');
});

const { agentsNodes } = await import('../web/views/agents.js');
const { settingsNodes } = await import('../web/views/settings.js');
const classesOf = (nodes) => new Set(findAll(nodes, () => true).flatMap((n) => n.className.split(/\s+/).filter(Boolean)));

test('The Agents page is built from the shared components', () => {
  const sessions = { groups: { orchestrator: [], planning: [], loop: [], execution: [
    { name: 'lead-a', role: 'lead', bead_id: 'SPEC-a', harness: 'claude', backend: 'tmux', state: 'idle', status: 'limit', limit_reset_at: null, status_source: 'event', lifecycle_state: 'running', started_at: '2026-12-11T11:00:00Z' },
  ] }, unmanaged: [{ harness: 'codex', status: 'idle', working_directory: 'project', terminal_title: HOSTILE }] };
  const nodes = agentsNodes({ fetched_at: '2026-12-11T12:00:00Z', stale: false, live: false, data: sessions, error: null }, Date.parse('2026-12-11T12:00:00Z'));
  const classes = classesOf(nodes);
  for (const name of ['ds-card', 'agent-row', 'ds-chip-agent-codex', 'ds-chip-status-failed', 'ds-chip-status-idle', 'ds-badge']) assert.ok(classes.has(name), name);
  for (const legacy of ['badge', 'card', 'group-count']) assert.ok(!classes.has(legacy), `${legacy} is not used any more`);
  const head = find(nodes, (n) => hasClass(n, 'agent-row-head'));
  assert.equal(textOf(head), 'Lead · SPEC-a Fehler', 'TASK-CFT-002: role, title, then the state word');
  assert.equal(findAll(nodes, (n) => n.tag === 'img').length, 0, 'a terminal title stays text');
});

test('A failed or empty Agents page and a failed login use the shared states', () => {
  const failed = agentsNodes({ fetched_at: null, stale: false, data: null, error: { code: 'network', message: 'The Console did not answer' } }, 0);
  assert.ok(hasClass(failed[0], 'ds-state-error'));
  const empty = agentsNodes({ fetched_at: '2026-12-11T12:00:00Z', stale: false, live: false, data: { groups: { orchestrator: [], planning: [], execution: [], loop: [] }, unmanaged: [] }, error: null }, Date.parse('2026-12-11T12:00:00Z'));
  assert.ok(empty.some((n) => hasClass(n, 'ds-state-empty')));
});

test('A live field changes its problem and counter in place', () => {
  const control = input({ name: 'x' });
  const node = field({ id: 'f', label: 'F', control, live: true, class: 'filter' });
  assert.ok(hasClass(node, 'filter') && hasClass(node, 'ds-field'));
  assert.equal(textOf(find(node, (n) => n.getAttribute('id') === 'f-problem')), '');
  setField(node, { problem: 'Too long', counter: '9 / 3' });
  assert.ok(hasClass(node, 'ds-field-invalid') && hasClass(node, 'filter'));
  assert.equal(textOf(find(node, (n) => n.getAttribute('id') === 'f-problem')), 'Too long');
  assert.equal(textOf(find(node, (n) => n.getAttribute('id') === 'f-counter')), '9 / 3');
  setField(node, { problem: '' });
  assert.ok(!hasClass(node, 'ds-field-invalid') && hasClass(node, 'filter'));
  assert.equal(textOf(find(node, (n) => n.getAttribute('id') === 'f-counter')), '9 / 3', 'a counter left out stays');
});

test('Settings lists no session', () => {
  const answer = { fetched_at: '2026-12-11T12:00:00Z', stale: false, data: { routing_file: { status: 'absent' }, default_harness: 'claude',
    default_backend: 'tmux', roles: {}, models: {}, sessions: [{ name: 'lead-secret-name', harness: 'claude' }], pending_settings: [] }, error: null };
  const nodes = settingsNodes('routing', answer, Date.parse('2026-12-11T12:00:00Z'));
  const text = findAll(nodes, () => true).map((n) => textOf(n)).join(' ');
  assert.doesNotMatch(text, /lead-secret-name|running session/i);
  assert.equal(findAll(nodes, (n) => n.tag === 'table').length, 0, 'no session table');
});

test('A toolbar groups the controls under one label, and a status row lists the facts as text', () => {
  const bar = toolbar('Display of this page', button({ label: 'One' }), button({ label: 'Two' }));
  assert.deepEqual([bar.getAttribute('role'), bar.getAttribute('aria-label')], ['toolbar', 'Display of this page']);
  assert.equal(findAll(bar, (n) => n.tag === 'button').length, 2);
  const row = statusRow(['Updated 2 min ago', null, '', HOSTILE]);
  assert.equal(row.getAttribute('role'), 'status');
  assert.deepEqual(findAll(row, (n) => hasClass(n, 'ds-status-item')).map(textOf), ['Updated 2 min ago', HOSTILE], 'empty items are left out; markup stays text');
  assert.ok(!hasClass(row, 'ds-status-row-stale'));
  assert.ok(hasClass(statusRow(['x'], { stale: true }), 'ds-status-row-stale'));
});

test('A refused login shows the way to the login, the command only in the detail (TASK-CS2-014)', async () => {
  const { readFailedState, LOGIN_COMMAND } = await import('../web/components.js');
  let retried = 0;
  const login = readFailedState({ title: 'X', text: 'Die Console versucht es gleich erneut.', hint: 'nogg api attention', loggedOut: true, onRetry: () => { retried += 1; } });
  const link = find(login, (n) => n.tag === 'a');
  assert.equal(textOf(link), 'Zur Anmeldung');
  assert.equal(link.getAttribute('href'), '#/login');
  assert.equal(find(login, (n) => n.tag === 'button'), null, 'no retry button after a 401');
  assert.doesNotMatch(textOf(login), /erneut/i, 'no retry promise');
  const detail = find(login, (n) => n.tag === 'details');
  assert.equal(textOf(find(detail, (n) => n.tag === 'code')), LOGIN_COMMAND);
  detail.children = [];
  assert.doesNotMatch(textOf(login), /nogg/, 'no command outside the detail');
  const other = readFailedState({ title: 'X', text: 'Fehler', hint: 'nogg api attention', onRetry: () => { retried += 1; } });
  const retry = find(other, (n) => n.tag === 'button');
  assert.equal(textOf(retry), 'Erneut versuchen');
  retry.listeners.click.forEach((fn) => fn());
  assert.equal(retried, 1, 'any other failure retries');
});
