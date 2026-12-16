// The Inbox's pure model (console-product-workspace TASK-NCW-023, design 7): the attention facts of
// /api/v1/attention grouped by what they ask of the owner, kept traceable across a new turn, a
// deferral or a stale read. No DOM and no read: views/inbox.js paints what this returns, and the
// only state it keeps is the owner's own browser notes (workspace-inbox-store.js): what was seen,
// what is deferred and what has left the list. Deferring changes visibility in this browser only: it
// writes nothing to the Console and cannot reach a worker. A fact that leaves the list is history,
// and "resolved", "superseded" and "later activity" are three different words for three different
// things: a report is only resolved when its source can still be read and no longer reports it, and
// a worker's question is never called resolved merely because a later turn started.
import { formatAge } from './format.js';
import { safeHref } from './cockpit-model.js';
import { freshnessLine } from './overview-model.js';
import { message, relativeAgeText } from './messages.js';

export const INBOX_GROUPS = Object.freeze([
  { id: 'decision', title: message('inbox.group.decision'), empty: message('inbox.group.decisionEmpty') },
  { id: 'review', title: message('inbox.group.review'), empty: message('inbox.group.reviewEmpty') },
  { id: 'problem', title: message('inbox.group.problem'), empty: message('inbox.group.problemEmpty') },
  { id: 'watch', title: message('inbox.group.watch'), empty: message('inbox.group.watchEmpty') },
]);
const GROUP_IDS = INBOX_GROUPS.map((group) => group.id);
const RISKS = Object.freeze(['high', 'medium', 'low']);
const RISK_TEXT = Object.freeze({ high: message('inbox.risk.high'), medium: message('inbox.risk.medium'), low: message('inbox.risk.low') });
export const SOURCE_WORDS = Object.freeze({
  sessions: message('inbox.source.sessions'), tickets: message('inbox.source.tickets'), beads: 'Beads', acceptance: message('inbox.source.acceptance'), sync: 'develop', ci: message('inbox.source.ci'),
});

/** How long a deferral can last, offered as choices; none can hide a report for good. */
export const DEFER_CHOICES = Object.freeze([
  { id: '1h', label: message('inbox.defer.1h'), ms: 3_600_000 },
  { id: '4h', label: message('inbox.defer.4h'), ms: 14_400_000 },
  { id: '1d', label: message('inbox.defer.1d'), ms: 86_400_000 },
]);
/** A report this old is shown one step more urgent than its own risk. */
export const URGENT_AFTER_MS = 86_400_000;
export const HISTORY_LIMIT = 50;
export const HISTORY_KEEP_MS = 14 * 86_400_000;
export const SEEN_LIMIT = 200;
/** The kinds that are a question to a worker: a later turn does not answer them. */
export const ANSWERABLE = Object.freeze(new Set(['session-needs-input', 'session-blocked']));

export const HISTORY_WORDS = Object.freeze({
  resolved: { text: message('inbox.resolved'), note: message('inbox.resolvedNote') },
  superseded: { text: message('inbox.superseded'), note: message('inbox.supersededNote') },
  activity: { text: message('inbox.activity'), note: message('inbox.activityNote') },
});

const asArray = (value) => (Array.isArray(value) ? value : []);
const text = (value, max = 400) => (typeof value === 'string' ? value.slice(0, max) : '');
const iso = (ms) => new Date(ms).toISOString();
const ms = (value) => { const at = Date.parse(value ?? ''); return Number.isNaN(at) ? null : at; };

export const emptyStore = () => ({ version: 1, seen: {}, deferred: {}, history: [] });

/** The evidence a report rests on: another worker or another observation is another report. */
export const observationKey = (report) => `${report.instance ?? ''}|${report.observation}`;

/**
 * One attention item (or one report kept in the store) in the shape the Inbox uses, or null when
 * it is not one. Idempotent, so what the store keeps comes back through the same check. A target
 * stays a raw target here and is only followed through safeHref().
 */
export function normalizeItem(item) {
  if (!item || typeof item !== 'object' || typeof item.kind !== 'string' || typeof item.ref !== 'string' || !item.kind || !item.ref) return null;
  const level = item.level === 'act' ? 'act' : 'watch';
  const since = typeof item.since === 'string' && ms(item.since) !== null ? item.since : null;
  const target = (value) => (value && typeof value === 'object' && typeof value.href === 'string' ? { kind: value.kind === 'pull_request' ? 'pull_request' : 'console', href: value.href.slice(0, 300) } : null);
  const resolution = item.resolution && typeof item.resolution === 'object' ? item.resolution : {};
  return {
    key: `${item.kind}/${item.ref}`,
    kind: item.kind,
    ref: item.ref,
    level,
    group: GROUP_IDS.includes(item.group) ? item.group : (level === 'act' ? 'decision' : 'watch'),
    source: Object.hasOwn(SOURCE_WORDS, item.source) ? item.source : null,
    risk: RISKS.includes(item.risk) ? item.risk : (level === 'act' ? 'medium' : 'low'),
    title: text(item.title || item.ref, 300),
    detail: text(item.detail, 300) || null,
    since,
    instance: text(item.instance, 80) || null,
    observation: text(item.observation, 80) || since || '',
    impact: text(item.impact),
    explanation: text(item.explanation),
    recommendation: text(item.recommendation),
    affected: asArray(item.affected).filter((entry) => entry && typeof entry.label === 'string')
      .slice(0, 10).map((entry) => ({ label: text(entry.label, 80), href: text(entry.href, 200) })),
    target: target(item.target),
    resolution: { label: text(resolution.label, 80), target: target(resolution.target), instruction: text(resolution.instruction, 120) || null },
  };
}

const dedupeReports = (items) => {
  const kept = new Map();
  for (const report of asArray(items).map(normalizeItem)) if (report && !kept.has(report.key)) kept.set(report.key, report);
  return [...kept.values()];
};

// ---- the owner's browser notes ---------------------------------------------------------------------------

function pushHistory(history, entry) {
  const id = `${entry.report.key}@${entry.at}@${entry.state}`;
  if (history.some((old) => old.id === id || (old.report.key === entry.report.key && old.state === entry.state
    && observationKey(old.report) === observationKey(entry.report)))) return;
  history.unshift({ id, ...entry });
}

/**
 * Bring the notes in line with one reading of the list (pure: returns the next notes).
 * A report seen again keeps its first-seen time; another observation moves the old report to
 * history as superseded and ends its deferral; a report that left the list moves to history only
 * when its source can still be read and the list was not cut off, and then as "later activity" for
 * a worker's question and as "resolved" for anything else. A stale or partial reading changes no
 * state: what it cannot show stays where it was, marked stale.
 * @param {ReturnType<typeof emptyStore>} store
 * @param {{data?: object, stale?: boolean} | null} reply a body of /api/v1/attention
 * @param {number} nowMs
 * @param {string | null} [failure] why the latest read failed, if it did
 */
export function reconcile(store, reply, nowMs, failure = null) {
  const data = reply?.data;
  if (!data || !Array.isArray(data.items)) return store;
  const now = iso(nowMs);
  const seen = { ...store.seen };
  const deferred = { ...store.deferred };
  const history = [...store.history];
  const reports = dedupeReports(data.items);
  for (const report of reports) {
    let before = seen[report.key];
    if (before && observationKey(before.report) !== observationKey(report)) {
      pushHistory(history, { state: 'superseded', at: now, report: before.report, firstSeen: before.firstSeen, replacedBy: report.observation });
      delete deferred[report.key];
      before = undefined;
    }
    seen[report.key] = { report, firstSeen: before?.firstSeen ?? now, lastSeen: now };
  }
  const complete = !Number.isInteger(data.total) || data.total <= data.items.length;
  if (!reply.stale && !failure && complete) {
    const present = new Set(reports.map((report) => report.key));
    for (const [key, entry] of Object.entries(seen)) {
      if (present.has(key) || data.sections?.[entry.report.source]?.state !== 'ok') continue;
      pushHistory(history, { state: ANSWERABLE.has(entry.report.kind) ? 'activity' : 'resolved', at: now, report: entry.report, firstSeen: entry.firstSeen });
      delete seen[key];
      delete deferred[key];
    }
  }
  const keep = Object.entries(seen).sort((a, b) => b[1].lastSeen.localeCompare(a[1].lastSeen)).slice(0, SEEN_LIMIT);
  const kept = Object.fromEntries(keep);
  for (const key of Object.keys(deferred)) if (!kept[key]) delete deferred[key];
  return {
    version: 1, seen: kept, deferred,
    history: history.filter((entry) => nowMs - (ms(entry.at) ?? 0) <= HISTORY_KEEP_MS).slice(0, HISTORY_LIMIT),
  };
}

/** Defer one open report for a chosen time. Visibility only: the key must be a report the notes know. */
export function defer(store, key, choiceId, nowMs) {
  const choice = DEFER_CHOICES.find((entry) => entry.id === choiceId);
  const entry = store.seen[key];
  if (!choice || !entry) return store;
  return { ...store, deferred: { ...store.deferred, [key]: { observation: observationKey(entry.report), at: iso(nowMs), until: iso(nowMs + choice.ms) } } };
}

/** End a deferral at once. */
export function restore(store, key) {
  if (!store.deferred[key]) return store;
  const deferred = { ...store.deferred };
  delete deferred[key];
  return { ...store, deferred };
}

/** Forget one history entry (the owner has read it). */
export function dismissHistory(store, id) {
  return store.history.some((entry) => entry.id === id) ? { ...store, history: store.history.filter((entry) => entry.id !== id) } : store;
}

// ---- the page ----------------------------------------------------------------------------------------------

const RISK_RANK = { high: 0, medium: 1, low: 2 };
const ageWords = (age) => relativeAgeText(age);

/** The deep link of one report: phone-safe, one route per object. */
export const reportHref = (report) => `#/inbox/${report.kind}/${encodeURIComponent(report.ref)}`;

function rowOf(report, { firstSeen = null, stale = false, why = null }, store, nowMs) {
  const sinceMs = ms(report.since);
  const age = formatAge(report.since, nowMs);
  const first = formatAge(firstSeen, nowMs);
  const aged = sinceMs !== null && nowMs - sinceMs >= URGENT_AFTER_MS;
  const urgency = aged && report.risk !== 'high' && report.group !== 'watch' ? RISKS[Math.max(0, RISKS.indexOf(report.risk) - 1)] : report.risk;
  const note = store.deferred[report.key];
  const sameNote = note && note.observation === observationKey(report);
  const until = sameNote ? ms(note.until) : null;
  const actions = [];
  const resolutionHref = safeHref(report.resolution.target);
  if (resolutionHref && report.resolution.label) actions.push({ label: report.resolution.label, href: resolutionHref });
  const targetHref = safeHref(report.target);
  if (targetHref && !actions.some((action) => action.href === targetHref)) actions.push({ label: report.target.kind === 'pull_request' ? message('inbox.openPr') : message('inbox.open'), href: targetHref });
  return {
    key: report.key,
    kind: report.kind,
    group: report.group,
    title: report.title,
    detail: report.detail,
    href: reportHref(report),
    risk: report.risk,
    urgency,
    urgencyText: RISK_TEXT[urgency],
    riskText: RISK_TEXT[report.risk],
    sourceText: report.source ? SOURCE_WORDS[report.source] : message('inbox.unknownSource'),
    since: report.since,
    ageText: age ? ageWords(age) : (first ? message('inbox.firstSeen', { age: ageWords(first) }) : message('common.unknown')),
    impact: report.impact,
    explanation: report.explanation,
    recommendation: report.recommendation,
    affected: report.affected.map((entry) => ({ label: entry.label, href: safeHref({ kind: 'console', href: entry.href }) })),
    actions,
    instruction: report.resolution.instruction,
    stale,
    staleText: stale ? message(first ? 'inbox.staleSince' : 'inbox.staleState', { why, age: first ? ageWords(first) : '' }) : null,
    deferredUntil: until !== null && until > nowMs ? note.until : null,
    reminder: until !== null && until <= nowMs,
    reminderText: until !== null && until <= nowMs ? message('inbox.reminder') : null,
    sortAt: sinceMs ?? Number.MAX_SAFE_INTEGER,
  };
}

const byUrgency = (a, b) => RISK_RANK[a.urgency] - RISK_RANK[b.urgency] || a.sortAt - b.sortAt || a.key.localeCompare(b.key);

function historyRow(entry, nowMs) {
  const words = HISTORY_WORDS[entry.state] ?? HISTORY_WORDS.resolved;
  const age = formatAge(entry.at, nowMs);
  return {
    id: entry.id, key: entry.report.key, state: entry.state, stateText: words.text, note: words.note, title: entry.report.title,
    href: reportHref(entry.report), ageText: age ? `${ageWords(age)}` : message('common.unknown'), sourceText: entry.report.source ? SOURCE_WORDS[entry.report.source] : message('inbox.unknownSource'),
    group: entry.report.group,
  };
}

const plural = (n, key) => message(n === 1 ? `${key}.one` : `${key}.many`, { n });

/** The sentence above the list. */
export function inboxSummary(counts, stale) {
  const parts = [
    counts.decision && plural(counts.decision, 'inbox.count.decision'),
    counts.review && plural(counts.review, 'inbox.count.review'),
    counts.problem && plural(counts.problem, 'inbox.count.problem'),
    counts.watch && message('inbox.count.watch', { n: counts.watch }),
  ].filter(Boolean);
  const later = counts.deferred ? ` ${plural(counts.deferred, 'inbox.count.deferred')}` : '';
  return parts.length === 0
    ? `${stale ? message('inbox.status.stale') : message('inbox.summary.none')}${later}`
    : `${message('inbox.waiting', { list: parts.join(', ') })}${later}`;
}

/**
 * Everything the page shows, from one reading and the owner's notes.
 * @param {{data?: object, fetched_at?: string, stale?: boolean} | null} reply
 * @param {ReturnType<typeof emptyStore>} store the notes after reconcile()
 * @param {number} nowMs
 * @param {{failure?: string | null, loaded?: boolean}} [feed]
 */
export function buildInbox(reply, store, nowMs, { failure = null, loaded = true } = {}) {
  const data = reply?.data && Array.isArray(reply.data.items) ? reply.data : null;
  const feedStale = Boolean(reply?.stale || failure);
  const reports = data ? dedupeReports(data.items) : [];
  const present = new Set(reports.map((report) => report.key));
  const rows = reports.map((report) => rowOf(report, { firstSeen: store.seen[report.key]?.firstSeen ?? null, stale: feedStale, why: message('inbox.why.refresh') }, store, nowMs));
  // What the list cannot confirm right now: a source that could not be read, a cut-off list or no reading at all.
  const cut = data && Number.isInteger(data.total) && data.total > data.items.length;
  for (const [key, entry] of Object.entries(store.seen)) {
    if (present.has(key)) continue;
    const sourceDown = data?.sections?.[entry.report.source]?.state === 'unavailable';
    const why = !data ? message('inbox.why.unread') : sourceDown ? message('inbox.why.source', { source: SOURCE_WORDS[entry.report.source] }) : cut ? message('inbox.why.cut') : feedStale ? message('inbox.why.refresh') : null;
    if (why) rows.push(rowOf(entry.report, { firstSeen: entry.firstSeen, stale: true, why }, store, nowMs));
  }
  const open = rows.filter((row) => row.deferredUntil === null);
  const groups = INBOX_GROUPS.map((group) => ({ ...group, rows: open.filter((row) => row.group === group.id).sort(byUrgency) }));
  const deferred = rows.filter((row) => row.deferredUntil !== null).sort((a, b) => a.deferredUntil.localeCompare(b.deferredUntil));
  const counts = Object.fromEntries([...groups.map((group) => [group.id, group.rows.length]), ['deferred', deferred.length]]);
  const history = store.history.map((entry) => historyRow(entry, nowMs));
  return {
    loaded: Boolean(data) || loaded,
    hasData: Boolean(data),
    groups, deferred, history, counts,
    summary: inboxSummary(counts, feedStale || !data),
    freshness: freshnessLine(reply, nowMs, { what: message('inbox.what'), failure }),
    unavailable: sectionWords(data),
    rows: [...open, ...deferred],
  };
}

/** The sources that could not be read, in words, or "" when all were. */
function sectionWords(data) {
  const names = Object.keys(SOURCE_WORDS).filter((name) => data?.sections?.[name]?.state === 'unavailable');
  return names.length === 0 ? '' : message('inbox.sourcesDown', { list: names.map((name) => SOURCE_WORDS[name]).join(', ') });
}

/**
 * Where one report is now, for a deep link: open (in a group), deferred, history (it left the
 * list) or unknown (never seen in this browser). A deep link never shows an empty page.
 */
export function findReport(model, kind, ref) {
  const key = `${kind}/${ref}`;
  const row = model.rows.find((entry) => entry.key === key);
  if (row) return { where: row.deferredUntil === null ? 'open' : 'deferred', row, history: [] };
  const history = model.history.filter((entry) => entry.key === key);
  return history.length ? { where: 'history', row: null, history } : { where: 'unknown', row: null, history: [] };
}
