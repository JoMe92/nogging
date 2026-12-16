// The Overview's pure model (console-product-workspace TASK-NCW-003): what is in development and
// what is eligible next, composed from the shared roadmap read, and the recent results, composed
// from the shared delivery read. Decisions come from attention-model rows (cockpit-model.js) and
// health from health-model.js; this file adds no read of its own and starts nothing. Every row
// links to a concrete next step (a ticket, the roadmap or the pull request) and every string from
// an answer stays text in the view.
import { formatAge } from './format.js';
import { ticketHref, mergedRows } from './cockpit-model.js';
import { message as t, relativeAgeText } from './messages.js';

/** How often the Overview asks the Console for the roadmap; the server answers from one refresher. */
export const ROADMAP_POLL_MS = 60_000;

/** How many rows a section shows before it points at the full page. */
export const SECTION_LIMIT = 5;

const asArray = (value) => (Array.isArray(value) ? value : []);
const count = (value) => (Number.isInteger(value) && value >= 0 ? value : 0);
const plural = (n, key) => t(n === 1 ? `${key}.one` : `${key}.many`, { n });

/** "Updated 40 s ago", "Not read yet", or the last good age with the failure marked. */
export function freshnessLine(reply, nowMs, { what, failure } = {}) {
  const age = formatAge(reply?.fetched_at, nowMs);
  const parts = [age ? t('ovm.read', { what, age: relativeAgeText(age) }) : t('ovm.notRead', { what })];
  if (reply?.stale || failure) parts.push(t('ovm.refreshFailed'));
  return { text: parts.join(' · '), stale: Boolean(reply?.stale || failure) };
}

const changesOf = (data) => asArray(data?.changes).filter((change) => change && typeof change === 'object' && typeof change.name === 'string');
const tasksOf = (change) => asArray(change.tasks).filter((task) => task && typeof task === 'object');
const isOpen = (change) => change.state === undefined || change.state === 'open';

/**
 * The changes with work running, most progressed first: its name, how many tasks are done of how
 * many, the running tasks (one link each to its ticket) and the link to the roadmap.
 * @param {{changes?: unknown[]} | null | undefined} data the `data` of `roadmap`
 */
export function developmentRows(data) {
  return changesOf(data).filter(isOpen).map((change) => {
    const running = tasksOf(change).filter((task) => task.bead_status === 'in_progress');
    const total = count(change.tasks_total);
    const done = Math.min(count(change.tasks_done), total || count(change.tasks_done));
    return { change, running, total, done };
  }).filter((entry) => entry.running.length > 0 || count(entry.change.in_work) > 0).map(({ change, running, total, done }) => ({
    key: `change-${change.name}`,
    name: change.name,
    summary: typeof change.summary === 'string' ? change.summary : '',
    progressText: total > 0 ? t('ovm.progress', { done, total }) : t('ovm.noTask'),
    percent: total > 0 ? Math.round((done / total) * 100) : 0,
    known: total > 0,
    running: running.map((task) => ({
      id: String(task.id ?? ''), text: String(task.text ?? ''), bead: typeof task.bead_id === 'string' ? task.bead_id : null,
      href: ticketHref(task.bead_id),
    })),
    runningCount: Math.max(running.length, count(change.in_work)),
    href: '#/roadmap',
  })).sort((a, b) => b.percent - a.percent || a.name.localeCompare(b.name));
}

/**
 * The tasks that can start now, in the order of the roadmap (the change order, then task order):
 * ready, not done and with no open blocker. A link opens the ticket; nothing here starts work.
 */
export function eligibleRows(data) {
  const rows = [];
  for (const change of changesOf(data).filter(isOpen)) {
    for (const task of tasksOf(change)) {
      if (task.ready !== true || task.done === true || asArray(task.blockers).length > 0) continue;
      rows.push({
        key: `task-${change.name}-${String(task.id)}`,
        change: change.name,
        id: String(task.id ?? ''),
        text: String(task.text ?? ''),
        bead: typeof task.bead_id === 'string' ? task.bead_id : null,
        href: ticketHref(task.bead_id) ?? '#/roadmap',
        sizeText: Number.isInteger(task.size) ? t('ovm.size', { size: task.size }) : t('ovm.sizeUnknown'),
        tier: typeof task.tier === 'string' ? task.tier : '',
      });
    }
  }
  return rows;
}

/** The sentence above the in-development rows: also says when nothing is running. */
export function developmentSummary(rows) {
  if (rows.length === 0) return t('ovm.noneRunning');
  const running = rows.reduce((sum, row) => sum + row.runningCount, 0);
  return t('ovm.running', { tasks: plural(running, 'ovm.task'), changes: plural(rows.length, 'ovm.change') });
}

/** Why the next-work list is empty or short: held back by the roadmap, or nothing planned. */
export function eligibleSummary(data, rows) {
  if (rows.length > 0) {
    const cut = rows.length > SECTION_LIMIT ? t('ovm.firstShown', { limit: SECTION_LIMIT }) : '';
    return `${t('ovm.ready', { tasks: plural(rows.length, 'ovm.task') })}${cut}`;
  }
  const open = changesOf(data).filter(isOpen);
  if (open.length === 0) return t('ovm.nonePlanned');
  const waiting = open.reduce((sum, change) => sum + count(change.waiting) + count(change.blocked), 0);
  return waiting > 0
    ? t('ovm.waiting', { tasks: plural(waiting, 'ovm.task') })
    : t('ovm.noneReady');
}

/** The recent results: the last merged pull requests of the delivery read, each with its Bead. */
export function resultRows(data, nowMs) {
  return mergedRows(data, nowMs).slice(0, SECTION_LIMIT);
}

/** The sentence above the results: how many closed in 7 days (roadmap flow), or a plain fallback. */
export function resultsSummary(roadmap, rows) {
  const closed = roadmap?.flow?.closed_7d;
  if (Number.isInteger(closed) && closed >= 0) return t('ovm.closed', { tasks: plural(closed, 'ovm.task') });
  return rows.length === 0 ? t('ovm.noResult') : t('ovm.lastMerged', { prs: plural(rows.length, 'ovm.pr') });
}

/** The deep links the Overview keeps, one per sub-page. */
export const DEEP_LINKS = Object.freeze([
  { label: t('ovm.link.delivery'), href: '#/cockpit/delivery', text: t('ovm.link.deliveryText') },
  { label: t('ovm.link.discoveries'), href: '#/cockpit/discoveries', text: t('ovm.link.discoveriesText') },
  { label: t('ovm.link.usage'), href: '#/cockpit/usage', text: t('ovm.link.usageText') },
  { label: t('ovm.link.release'), href: '#/cockpit/release', text: t('ovm.link.releaseText') },
]);
