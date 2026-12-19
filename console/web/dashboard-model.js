// Pure view models for the Dashboard's Work page. All day keys are UTC, and a null before the
// source floor stays a gap rather than becoming a zero.
import { message } from './messages.js';
export const DASHBOARD_RANGES = Object.freeze(['30d', '90d', 'all']);
export const DASHBOARD_GROUPS = Object.freeze(['day', 'week']);
export const DASHBOARD_STATUSES = Object.freeze(['open', 'in_progress', 'blocked', 'deferred', 'closed']);

export function dashboardHref(range = '30d', group = 'day', page = 'work') {
  // The history now sits under "Verlauf" on Mehr › Lieferung & Verbrauch (TASK-CFS-002).
  const path = page === 'usage' ? '/more/usage' : '/more/delivery';
  const pickedRange = DASHBOARD_RANGES.includes(range) ? range : '30d';
  const pickedGroup = DASHBOARD_GROUPS.includes(group) ? group : 'day';
  return `#${path}?range=${pickedRange}&group=${pickedGroup}`;
}

export function statusHref(status) {
  return DASHBOARD_STATUSES.includes(status) ? `#/board?status=${encodeURIComponent(status)}&kind=all` : '#/board';
}

function monday(day) {
  const value = new Date(`${day}T00:00:00Z`);
  const offset = (value.getUTCDay() + 6) % 7;
  value.setUTCDate(value.getUTCDate() - offset);
  return value.toISOString().slice(0, 10);
}

export function groupedSeries(days, values, group = 'day') {
  if (!Array.isArray(days) || !Array.isArray(values)) return [];
  const buckets = new Map();
  days.forEach((day, index) => {
    const key = group === 'week' ? monday(day) : day;
    const bucket = buckets.get(key) ?? { day: key, sum: 0, known: false };
    const value = values[index];
    if (Number.isFinite(value)) { bucket.sum += value; bucket.known = true; }
    buckets.set(key, bucket);
  });
  return [...buckets.values()].map(({ day, sum, known }) => ({ day, value: known ? sum : null }));
}

export function freshnessLine(data, fetchedAt, stale = false) {
  const sources = Object.entries(data?.sources ?? {}).map(([name, source]) => `${name}: ${message(`dashboard.sourceState.${source.state}`)}${source.reason ? ` (${source.reason})` : ''}`);
  const prefix = fetchedAt ? message('dashboard.freshnessUpdated', { at: fetchedAt }) : message('dashboard.freshnessMissing');
  return [stale ? `${message('dashboard.stale')} · ${prefix}` : prefix, sources.length ? `${message('dashboard.sources')}: ${sources.join(', ')}` : null].filter(Boolean).join(' · ');
}

export function rangeLabel(range) {
  return ({ '30d': message('dashboard.days', { count: 30 }), '90d': message('dashboard.days', { count: 90 }), all: message('dashboard.allHistory') })[range] ?? message('dashboard.days', { count: 30 });
}

export function projectAgeText(project) {
  if (!project || project.age_days === null) return message('dashboard.projectAgeUnavailable');
  if (project.basis === 'first_bead') return message('dashboard.ageSinceBead', { count: project.age_days });
  if (project.basis === 'root_commit') return message('dashboard.ageSinceCommit', { count: project.age_days });
  return message('dashboard.projectAgeUnavailable');
}

export function durationRows(block) {
  return Array.isArray(block?.bins) ? block.bins.map((bin) => ({ label: bin.label, value: bin.count })) : [];
}

export function changeRows(block) {
  const rows = Array.isArray(block?.rows) ? block.rows.map((row) => ({ label: row.change ?? message('dashboard.noChange'), value: row.closed })) : [];
  if (block?.other) rows.push({ label: message('dashboard.otherChanges', { count: block.other.changes }), value: block.other.closed });
  return rows;
}
