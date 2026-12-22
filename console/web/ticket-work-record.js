// The ticket page's Work record (TASK-CDB-003): one Bead's commits, its sessions on this host, its
// known tokens and its test seconds per stage, from GET /api/v1/tickets/<id>/work-record. The
// ticket view reads it after its fields are shown, on its own, so a slow token store never holds
// the ticket back. Every block carries the state and time of its source, and a block whose source
// gave nothing says why and shows no list: empty never reads as none. The assignee is never shown.
// Every string goes in as text (dom.js), never as markup.
import { el, clear } from './dom.js';
import { chip, notice, table } from './components.js';
import { plainText } from './ticket-format.js';
import { message as t } from './messages.js';

export const SECTION_ID = 'ticket-work-record';
const asArray = (value) => (Array.isArray(value) ? value : []);
const count = (value) => (Number.isInteger(value) && value >= 0 ? value : 0);
const number = (value) => count(value).toLocaleString('en-US');

/** Why a block shows no list, by its source state. */
export const UNREAD = Object.freeze({
  loading: t('record.unread.loading'),
  unavailable: t('record.unread.unavailable'),
  absent: t('record.unread.absent'),
});

/** "1 h 05 min", "42 s": a duration as text. */
export function durationText(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return t('record.notRecorded');
  const whole = Math.round(seconds);
  if (whole < 60) return `${whole} s`;
  const minutes = Math.floor(whole / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
}

/** The source line of a block: its state and the time of its read. */
function sourceLine(block, what) {
  const state = ['fresh', 'partial', 'stale', 'unavailable', 'absent'].includes(block?.state) ? block.state : 'unavailable';
  const at = typeof block?.as_of === 'string' ? t('record.readAt', { at: plainText(block.as_of, 40) }) : '';
  const stale = state === 'stale' ? t('record.mayBeStale') : '';
  return el('p', { class: 'work-record-source' }, chip({ text: state }), t('record.sourceLine', { what, at, stale }));
}

function block(title, children) {
  return el('div', { class: 'work-record-block' }, el('h3', null, title), ...children);
}

/** A block whose source gave nothing: why, and no list. */
function unread(title, state, extra = null) {
  return block(title, [el('p', { class: 'detail-none' }, extra ?? UNREAD[state] ?? UNREAD.unavailable)]);
}

export function commitsBlock(commits) {
  const title = t('record.commits');
  if (!commits || commits.state === 'unavailable' || commits.state === 'absent' || !commits.totals) {
    return unread(title, commits?.state ?? 'unavailable');
  }
  const items = asArray(commits.items);
  const totals = commits.totals;
  const partial = commits.state === 'partial'
    ? el('p', { class: 'detail-none' }, t('record.partial', { counted: number(commits.counted), total: number(commits.total) }))
    : null;
  return block(title, [
    sourceLine(commits, t('record.gitHistory')),
    partial,
    items.length === 0
      ? el('p', { class: 'detail-none' }, t('record.noCommits'))
      : table({
        caption: t('record.commitsCaption'),
        head: ['SHA', t('record.subject'), t('record.productionLines'), t('record.testLines')],
        rows: [
          ...items.map((item) => [
            el('code', null, plainText(String(item.sha ?? ''), 12).slice(0, 12)),
            plainText(item.subject ?? '', 300),
            number(item.production_lines),
            number(item.test_lines),
          ]),
          [t('record.total', { count: number(totals.commits) }), '', number(totals.production_lines), number(totals.test_lines)],
        ],
      }),
  ]);
}

export function sessionsBlock(sessions) {
  const title = t('record.sessions');
  if (!sessions || sessions.state === 'unavailable') return unread(title, 'unavailable');
  const items = asArray(sessions.items);
  if (sessions.state === 'absent' || items.length === 0) {
    return unread(title, 'absent', t('record.noSessions'));
  }
  return block(title, [
    sourceLine(sessions, t('record.sessionRecords')),
    table({
      caption: t('record.sessions'),
      head: [t('record.session'), t('record.agent'), t('record.model'), t('record.role'), t('record.started'), t('record.duration')],
      rows: items.map((item) => [
        plainText(item.name ?? '', 100),
        plainText(item.agent ?? '—', 64),
        plainText(item.requested_model ?? '—', 100),
        plainText(item.role ?? '—', 32),
        plainText(item.started_at ?? t('record.notRecorded'), 40),
        item.duration_word === 'Running' ? t('record.running', { duration: durationText(item.duration_seconds) })
          : item.duration_word ? t('record.notRecorded') : durationText(item.duration_seconds),
      ]),
    }),
  ]);
}

export function tokensBlock(tokens) {
  const title = t('record.tokens');
  if (!tokens || tokens.state === 'unavailable') return unread(title, 'unavailable');
  if (tokens.state === 'absent') return unread(title, 'absent', t('record.noTokenStore'));
  if (tokens.state === 'stale') {
    return block(title, [sourceLine(tokens, t('record.tokenStore')),
      el('p', { class: 'detail-none' }, t('record.tokenBusy'))]);
  }
  if (tokens.usage !== 'known' || !tokens.tokens) {
    return block(title, [sourceLine(tokens, t('record.tokenStore')), el('p', { class: 'detail-none' }, t('record.noUsage'))]);
  }
  const rows = Object.entries(tokens.tokens).map(([name, value]) => [plainText(name.replace(/_/g, ' '), 60), `${number(value)}${tokens.unknown ? ' +?' : ''}`]);
  return block(title, [
    sourceLine(tokens, t('record.tokenStore')),
    el('p', null, t(count(tokens.events) === 1 ? 'record.knownFromOne' : 'record.knownFrom', { count: number(tokens.events), unknown: tokens.unknown ? t('record.someUnknown') : '' })),
    table({ caption: t('record.knownTokens'), head: [t('record.counter'), t('record.known')], rows, rowHeader: true }),
  ]);
}

export function testsBlock(tests) {
  const title = t('record.testTime');
  if (!tests || tests.state === 'unavailable') return unread(title, 'unavailable');
  const stages = asArray(tests.stages);
  if (tests.state === 'absent' || stages.length === 0) return unread(title, 'absent', t('record.noTests'));
  return block(title, [
    sourceLine(tests, t('record.testRecords')),
    table({
      caption: t('record.testCaption'),
      head: [t('record.stage'), t('record.seconds'), t('record.runs')],
      rowHeader: true,
      rows: stages.map((row) => [plainText(String(row.stage ?? ''), 16),
        Number.isFinite(row.seconds) ? row.seconds.toFixed(1) : t('record.notRecorded'), number(row.runs)]),
    }),
  ]);
}

/** The blocks of the Work record for one read state: `{loading: true}`, `{failure}` or `{data}`. */
export function workRecordNodes(read) {
  if (!read || read.loading) {
    return [t('record.commits'), t('record.sessions'), t('record.tokens'), t('record.testTime')].map((title) => unread(title, 'loading'));
  }
  if (read.failure || !read.data) {
    return [notice({ kind: 'warning', title: t('record.failed') },
      el('p', null, plainText(read.failure ?? t('record.notSent'), 300)),
      el('p', null, t('record.failedHint')))];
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
    section.append(el('h2', { id: SECTION_ID }, t('record.heading')), ...workRecordNodes(state));
  };
  show({ loading: true });
  container.append(section);
  const done = Promise.resolve().then(read).then((result) => {
    if (!isCurrent()) return;
    show(result?.failure || !result?.body?.data ? { failure: result?.failure } : { data: result.body.data });
  });
  return { section, done };
}
