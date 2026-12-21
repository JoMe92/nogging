// The Cockpit's "Release" page (console-observability Decision 10, read-only): a checklist of what a
// release depends on, each check with its level in words and "N of M checks pass". It decides
// nothing: it never says a release is ready and has no control that tags, cuts or publishes one;
// cutting a release stays with the operator or the Orchestration Agent (docs/releasing.md). Every
// string from an answer goes in as text (dom.js).
import { el } from '../dom.js';
import { chip, emptyState, readFailedState, loadingState, notice, panel, table } from '../components.js';
import { ACCEPTANCE_WORDS, acceptanceRows, changelogLines, checks, summaryText } from '../release-model.js';
import { formatAge } from '../format.js';
import { message, relativeAgeText } from '../messages.js';

/** The page for one answer of /api/v1/release, or the state of not having one. */
export function releaseNodes(state, nowMs) {
  const reply = state.reply;
  if (!reply?.data) {
    if (!state.loaded) return [loadingState({ title: message('release.loading'), hint: 'nogg api release' })];
    return [readFailedState({
      title: message('release.unavailableTitle'),
      text: `${state.failure ?? message('release.readFailure')}. ${message('release.retry')}`,
      hint: 'nogg api release', loggedOut: state.loggedOut, onRetry: state.retry,
    })];
  }
  const data = reply.data;
  const list = checks(data, nowMs);
  const age = formatAge(reply.fetched_at, nowMs);
  const freshness = [age ? message('release.updated', { age: age === 'now' ? message('common.now') : relativeAgeText(age) }) : message('release.notRead')];
  const stale = reply.stale || state.failure;
  if (stale) freshness.push(message('release.stale'));
  const lines = changelogLines(data);
  const reports = acceptanceRows(data);
  return [
    el('p', { class: stale ? 'freshness freshness-stale' : 'freshness', role: 'status' }, freshness.join(' · ')),
    panel({ title: message('release.checklist'), id: 'release-checks' },
      el('p', { class: 'cockpit-summary' }, summaryText(list)),
      el('p', { class: 'cockpit-detail' }, message('release.factsOnly')),
      table({
        caption: message('release.caption'),
        head: ['release.head.check', 'release.head.level', 'release.head.what'].map((key) => message(key)),
        rowHeader: true,
        rows: list.map((check) => [check.title, chip({ kind: 'status', value: check.status, text: check.levelText }), check.text]),
      })),
    data.sections?.changelog?.state !== 'ok' ? null : panel({ title: message('release.unreleased'), id: 'release-changelog' },
      lines.length === 0
        ? emptyState({ title: message('release.nothingListed'), text: message('release.noChangelog') })
        : el('ul', { class: 'release-changelog' }, ...lines.map((line) => el('li', { class: line.heading ? 'release-changelog-heading' : null }, line.text))),
      data.sections.changelog.truncated ? notice({ kind: 'info' }, message('release.firstLines')) : null),
    data.sections?.acceptance?.state !== 'ok' || reports.length === 0 ? null : panel({ title: message('release.acceptanceReports'), id: 'release-acceptance' },
      table({
        caption: message('release.acceptanceCaption'),
        head: ['release.head.change', 'release.head.report', 'release.head.state'].map((key) => message(key)),
        rows: reports.map((row) => [row.change, row.report ?? ACCEPTANCE_WORDS.none, row.stateText]),
      })),
  ].filter(Boolean);
}
