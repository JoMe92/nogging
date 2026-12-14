// The ticket page's Work record (TASK-CDB-003): one Bead's commits, its sessions on this host, its
// known tokens and its test seconds per stage, from GET /api/v1/tickets/<id>/work-record. The
// ticket view reads it after its fields are shown, on its own, so a slow token store never holds
// the ticket back. Every block carries the state and time of its source, and a block whose source
// gave nothing says why and shows no list: empty never reads as none. The assignee is never shown.
// Every string goes in as text (dom.js), never as markup.
import { el, clear } from './dom.js';
import { chip, notice, table } from './components.js';
import { plainText } from './ticket-format.js';

export const SECTION_ID = 'ticket-work-record';
const asArray = (value) => (Array.isArray(value) ? value : []);
const count = (value) => (Number.isInteger(value) && value >= 0 ? value : 0);
const number = (value) => count(value).toLocaleString('en-US');

/** Why a block shows no list, by its source state. */
export const UNREAD = Object.freeze({
  loading: 'Still loading.',
  unavailable: 'Could not be read.',
  absent: 'Not available here.',
});

/** "1 h 05 min", "42 s": a duration as text. */
export function durationText(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return 'Not recorded';
  const whole = Math.round(seconds);
  if (whole < 60) return `${whole} s`;
  const minutes = Math.floor(whole / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
}

/** The source line of a block: its state and the time of its read. */
function sourceLine(block, what) {
  const state = ['fresh', 'partial', 'stale', 'unavailable', 'absent'].includes(block?.state) ? block.state : 'unavailable';
  const at = typeof block?.as_of === 'string' ? ` at ${plainText(block.as_of, 40)}` : '';
  const stale = state === 'stale' ? '; the data may be stale' : '';
  return el('p', { class: 'work-record-source' }, chip({ text: state }), ` ${what}, read${at}${stale}.`);
}

function block(title, children) {
  return el('div', { class: 'work-record-block' }, el('h3', null, title), ...children);
}

/** A block whose source gave nothing: why, and no list. */
function unread(title, state, extra = null) {
  return block(title, [el('p', { class: 'detail-none' }, extra ?? UNREAD[state] ?? UNREAD.unavailable)]);
}

export function commitsBlock(commits) {
  const title = 'Commits';
  if (!commits || commits.state === 'unavailable' || commits.state === 'absent' || !commits.totals) {
    return unread(title, commits?.state ?? 'unavailable');
  }
  const items = asArray(commits.items);
  const totals = commits.totals;
  const partial = commits.state === 'partial'
    ? el('p', { class: 'detail-none' }, `Counted ${number(commits.counted)} of ${number(commits.total)} commits so far; press Refresh to count on.`)
    : null;
  return block(title, [
    sourceLine(commits, 'Git history'),
    partial,
    items.length === 0
      ? el('p', { class: 'detail-none' }, 'No commit subject carries this ticket\'s id.')
      : table({
        caption: 'Commits, oldest first',
        head: ['SHA', 'Subject', 'Production lines', 'Test lines'],
        rows: [
          ...items.map((item) => [
            el('code', null, plainText(String(item.sha ?? ''), 12).slice(0, 12)),
            plainText(item.subject ?? '', 300),
            number(item.production_lines),
            number(item.test_lines),
          ]),
          [`Total (${number(totals.commits)})`, '', number(totals.production_lines), number(totals.test_lines)],
        ],
      }),
  ]);
}

export function sessionsBlock(sessions) {
  const title = 'Sessions on this host';
  if (!sessions || sessions.state === 'unavailable') return unread(title, 'unavailable');
  const items = asArray(sessions.items);
  if (sessions.state === 'absent' || items.length === 0) {
    return unread(title, 'absent', 'No session record on this host. Session records are local to the host they ran on, so work from another machine is not listed here.');
  }
  return block(title, [
    sourceLine(sessions, 'Session records'),
    table({
      caption: 'Sessions on this host',
      head: ['Session', 'Agent', 'Model', 'Role', 'Started', 'Duration'],
      rows: items.map((item) => [
        plainText(item.name ?? '', 100),
        plainText(item.agent ?? '—', 64),
        plainText(item.requested_model ?? '—', 100),
        plainText(item.role ?? '—', 32),
        plainText(item.started_at ?? 'Not recorded', 40),
        item.duration_word === 'Running' ? `Running (${durationText(item.duration_seconds)})`
          : item.duration_word ? 'Not recorded' : durationText(item.duration_seconds),
      ]),
    }),
  ]);
}

export function tokensBlock(tokens) {
  const title = 'Tokens';
  if (!tokens || tokens.state === 'unavailable') return unread(title, 'unavailable');
  if (tokens.state === 'absent') return unread(title, 'absent', 'Not available here: this host has no token store.');
  if (tokens.state === 'stale') {
    return block(title, [sourceLine(tokens, 'Token store'),
      el('p', { class: 'detail-none' }, 'The token store is busy; the data may be stale. Press Refresh to read again.')]);
  }
  if (tokens.usage !== 'known' || !tokens.tokens) {
    return block(title, [sourceLine(tokens, 'Token store'), el('p', { class: 'detail-none' }, 'No usage event')]);
  }
  const rows = Object.entries(tokens.tokens).map(([name, value]) => [plainText(name.replace(/_/g, ' '), 60), `${number(value)}${tokens.unknown ? ' +?' : ''}`]);
  return block(title, [
    sourceLine(tokens, 'Token store'),
    el('p', null, `Known from ${number(tokens.events)} usage event${count(tokens.events) === 1 ? '' : 's'}${tokens.unknown ? '; some counters are unknown (+?)' : ''}.`),
    table({ caption: 'Known tokens', head: ['Counter', 'Known'], rows, rowHeader: true }),
  ]);
}

export function testsBlock(tests) {
  const title = 'Test time';
  if (!tests || tests.state === 'unavailable') return unread(title, 'unavailable');
  const stages = asArray(tests.stages);
  if (tests.state === 'absent' || stages.length === 0) return unread(title, 'absent', 'No test run is recorded for this ticket here.');
  return block(title, [
    sourceLine(tests, 'Test run records'),
    table({
      caption: 'Test seconds per stage',
      head: ['Stage', 'Seconds', 'Runs'],
      rowHeader: true,
      rows: stages.map((row) => [plainText(String(row.stage ?? ''), 16),
        Number.isFinite(row.seconds) ? row.seconds.toFixed(1) : 'Not recorded', number(row.runs)]),
    }),
  ]);
}

/** The blocks of the Work record for one read state: `{loading: true}`, `{failure}` or `{data}`. */
export function workRecordNodes(read) {
  if (!read || read.loading) {
    return ['Commits', 'Sessions on this host', 'Tokens', 'Test time'].map((title) => unread(title, 'loading'));
  }
  if (read.failure || !read.data) {
    return [notice({ kind: 'warning', title: 'The work record could not be read' },
      el('p', null, plainText(read.failure ?? 'The Console did not send it.', 300)),
      el('p', null, 'The ticket above is complete. Press Refresh to try again.'))];
  }
  const data = read.data;
  return [commitsBlock(data.commits), sessionsBlock(data.sessions), tokensBlock(data.tokens), testsBlock(data.tests)];
}

/**
 * Append the Work record section to `container` in its loading state, then fill it from `read()`
 * (a readJson of the route) once that resolves, unless `isCurrent()` says a newer read took over.
 * The caller has already shown the ticket's fields, so nothing waits for this read.
 */
export function attachWorkRecord(container, read, isCurrent = () => true) {
  const section = el('section', { class: 'detail-section work-record', 'aria-labelledby': SECTION_ID, 'data-work-record': '' });
  const show = (state) => {
    clear(section);
    section.append(el('h2', { id: SECTION_ID }, 'Work record'), ...workRecordNodes(state));
  };
  show({ loading: true });
  container.append(section);
  const done = Promise.resolve().then(read).then((result) => {
    if (!isCurrent()) return;
    show(result?.failure || !result?.body?.data ? { failure: result?.failure } : { data: result.body.data });
  });
  return { section, done };
}
