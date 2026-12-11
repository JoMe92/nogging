// The Cockpit's "Release" page (console-observability Decision 10, read-only): a checklist of what a
// release depends on, each check with its level in words and "N of M checks pass". It decides
// nothing: it never says a release is ready and has no control that tags, cuts or publishes one;
// cutting a release stays with the operator or the Orchestration Agent (docs/releasing.md). Every
// string from an answer goes in as text (dom.js).
import { el } from '../dom.js';
import { chip, emptyState, errorState, loadingState, notice, panel, table } from '../components.js';
import { ACCEPTANCE_WORDS, acceptanceRows, changelogLines, checks, summaryText } from '../release-model.js';
import { formatAge } from '../format.js';

/** The page for one answer of /api/v1/release, or the state of not having one. */
export function releaseNodes(state, nowMs) {
  const reply = state.reply;
  if (!reply?.data) {
    if (!state.loaded) return [loadingState({ title: 'Reading the release checks…', hint: 'nogg api release' })];
    return [errorState({
      title: 'The release checks are not available',
      text: `${state.failure ?? 'The Console could not read them'}. The Console tries again shortly.`,
      hint: 'nogg api release',
    })];
  }
  const data = reply.data;
  const list = checks(data, nowMs);
  const age = formatAge(reply.fetched_at, nowMs);
  const freshness = [age ? `Updated ${age === 'now' ? 'just now' : `${age} ago`}` : 'Not read yet'];
  const stale = reply.stale || state.failure;
  if (stale) freshness.push('the last refresh failed; showing the last good answer');
  const lines = changelogLines(data);
  const reports = acceptanceRows(data);
  return [
    el('p', { class: stale ? 'freshness freshness-stale' : 'freshness', role: 'status' }, freshness.join(' · ')),
    panel({ title: 'Release checklist', id: 'release-checks' },
      el('p', { class: 'cockpit-summary' }, summaryText(list)),
      el('p', { class: 'cockpit-detail' }, 'The checklist reports facts and decides nothing. Cutting a release stays with the operator or the Orchestration Agent.'),
      table({
        caption: 'The release checklist',
        head: ['Check', 'Level', 'What was found'],
        rowHeader: true,
        rows: list.map((check) => [check.title, chip({ kind: 'status', value: check.status, text: check.levelText }), check.text]),
      })),
    data.sections?.changelog?.state !== 'ok' ? null : panel({ title: 'Unreleased changelog', id: 'release-changelog' },
      lines.length === 0
        ? emptyState({ title: 'Nothing listed', text: 'The Unreleased section of the changelog has no entries.' })
        : el('ul', { class: 'release-changelog' }, ...lines.map((line) => el('li', { class: line.heading ? 'release-changelog-heading' : null }, line.text))),
      data.sections.changelog.truncated ? notice({ kind: 'info' }, 'Only the first 200 lines are shown.') : null),
    data.sections?.acceptance?.state !== 'ok' || reports.length === 0 ? null : panel({ title: 'Acceptance reports', id: 'release-acceptance' },
      table({
        caption: 'The acceptance report of each active change',
        head: ['Change', 'Report', 'State'],
        rows: reports.map((row) => [row.change, row.report ?? ACCEPTANCE_WORDS.none, row.stateText]),
      })),
  ].filter(Boolean);
}
