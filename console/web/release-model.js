// The Release page's pure model (console-observability Decision 10): the checks of the release
// checklist, the level of each and "N of M checks pass". No DOM and no read: the view
// (views/cockpit-release.js) builds nodes from what this returns, and every string from an answer
// stays text there. The model decides nothing about a release: it never says a release is ready,
// and nothing here offers a control that tags, cuts or publishes one.
import { formatAge } from './format.js';

/** How often the page asks the Console, the pace of the shared read (Decision 2). */
export const RELEASE_POLL_MS = 120_000;

/** The words and the chip status of a check's level; a chip carries the words, never colour alone. */
export const LEVELS = Object.freeze({
  ok: { text: 'Passes', status: 'done' },
  watch: { text: 'Needs attention', status: 'in_progress' },
  act: { text: 'Failing', status: 'blocked' },
  unknown: { text: 'Unknown', status: 'unknown' },
});

/** The checks in the order they are shown. */
export const CHECK_ORDER = Object.freeze(['tag', 'changelog', 'archive', 'acceptance', 'develop_ci', 'sync']);

const TITLES = Object.freeze({
  tag: 'Commits since the last tag',
  changelog: 'Unreleased changelog',
  archive: 'Changes ready to archive',
  acceptance: 'Acceptance reports',
  develop_ci: 'CI on develop',
  sync: 'Develop against origin',
});

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const count = (value) => (Number.isInteger(value) && value > 0 ? value : 0);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const okSection = (data, name) => {
  const section = data?.sections?.[name];
  return section && typeof section === 'object' && section.state === 'ok' ? section : null;
};
const names = (list) => (Array.isArray(list) ? list.filter((value) => typeof value === 'string' && NAME.test(value)) : []);
const nameList = (list, shown = 6) => {
  const head = list.slice(0, shown).join(', ');
  return list.length > shown ? `${head} and ${list.length - shown} more` : head;
};

/** What a section that could not be read says, in words. */
export function unavailableWords(section) {
  return section?.error === 'gh_unavailable'
    ? 'GitHub did not answer: `gh` is not installed or not signed in.'
    : 'The source could not be read.';
}

const CI_WORDS = Object.freeze({
  passing: 'the checks pass', failing: 'the checks fail', pending: 'the checks are still running',
  none: 'no checks ran', unknown: 'the check state is unknown',
});

const build = {
  tag(section) {
    if (section.tag === null || typeof section.tag !== 'string') {
      return { level: 'watch', text: 'No version tag exists yet.' };
    }
    const commits = count(section.commits);
    if (commits === 0) return { level: 'watch', text: `Nothing has landed on develop since ${section.tag}.` };
    return {
      level: 'ok',
      text: `${plural(commits, 'commit', 'commits')} on develop since ${section.tag}: ${count(section.feat)} feat, ${count(section.fix)} fix, ${count(section.other)} other.`,
    };
  },
  changelog(section) {
    const entries = count(section.entries);
    if (entries === 0) return { level: 'watch', text: 'Nothing is listed under Unreleased in the changelog.' };
    return { level: 'ok', text: `${plural(entries, 'entry is', 'entries are')} listed under Unreleased in the changelog.` };
  },
  archive(section) {
    const ready = names(section.ready);
    const total = Math.max(count(section.total), ready.length);
    if (total === 0) return { level: 'ok', text: 'No change waits to be archived.' };
    return { level: 'watch', text: `${plural(total, 'change is', 'changes are')} ready to archive: ${nameList(ready)}.` };
  },
  acceptance(section) {
    const items = Array.isArray(section.items) ? section.items.filter((item) => item && typeof item === 'object') : [];
    const unsigned = items.filter((item) => item.state === 'unsigned' && NAME.test(String(item.change))).map((item) => item.change);
    const total = Math.max(count(section.total), items.length);
    if (unsigned.length > 0) {
      return { level: 'watch', text: `${plural(unsigned.length, 'active change has', 'active changes have')} an unsigned acceptance report: ${nameList(unsigned)}.` };
    }
    const signed = items.filter((item) => item.state === 'signed').length;
    return { level: 'ok', text: total === 0 ? 'No change is active.' : `No acceptance report is unsigned (${signed} signed, ${total - signed} of ${total} active changes without one).` };
  },
  develop_ci(section, nowMs) {
    const ci = Object.hasOwn(CI_WORDS, section.ci) ? section.ci : 'unknown';
    const level = ci === 'passing' ? 'ok' : ci === 'failing' ? 'act' : 'watch';
    const age = formatAge(section.at, nowMs);
    const commit = typeof section.commit === 'string' ? section.commit : null;
    const where = commit ? `The latest run on develop is for commit ${commit}${age ? `, ${age === 'now' ? 'just now' : `${age} ago`}` : ''}` : 'No run on develop was found';
    return { level, text: `${where}: ${CI_WORDS[ci]}.` };
  },
  sync(section) {
    if (!Number.isInteger(section.ahead) || !Number.isInteger(section.behind)) return { level: 'unknown', text: 'The sync state could not be read.' };
    if (section.ahead === 0 && section.behind === 0) return { level: 'ok', text: 'Local develop is level with origin/develop.' };
    return {
      level: 'watch',
      text: `Local develop is ${plural(section.ahead, 'commit', 'commits')} ahead of and ${plural(section.behind, 'commit', 'commits')} behind origin/develop (as of the last fetch).`,
    };
  },
};

/**
 * The checks of one answer, in order: each has its key, title, level, the words of the level and a
 * sentence; an unreadable section is a check of level `unknown` that says why.
 * @param {{sections?: object} | null | undefined} data the `data` of `release`
 * @param {number} nowMs
 */
export function checks(data, nowMs) {
  return CHECK_ORDER.map((key) => {
    const section = data?.sections?.[key];
    const ok = okSection(data, key);
    const made = ok ? build[key](ok, nowMs) : { level: 'unknown', text: unavailableWords(section) };
    return { key, title: TITLES[key], level: made.level, levelText: LEVELS[made.level].text, status: LEVELS[made.level].status, text: made.text };
  });
}

/** How many checks pass and how many there are: `{pass, total, unknown}`. */
export function tally(list) {
  return { pass: list.filter((check) => check.level === 'ok').length, total: list.length, unknown: list.filter((check) => check.level === 'unknown').length };
}

/** "N of M checks pass", with how many could not be read; never a statement that a release is ready. */
export function summaryText(list) {
  const { pass, total, unknown } = tally(list);
  const base = `${pass} of ${total} checks pass.`;
  return unknown > 0 ? `${base} ${plural(unknown, 'check could', 'checks could')} not be read.` : base;
}

/** The changelog lines the page lists: headings and entries, as text and nothing else. */
export function changelogLines(data) {
  const section = okSection(data, 'changelog');
  return (Array.isArray(section?.lines) ? section.lines : [])
    .filter((line) => line && typeof line.text === 'string' && (line.kind === 'heading' || line.kind === 'entry'))
    .map((line, index) => ({ key: `line-${index}`, heading: line.kind === 'heading', text: line.kind === 'heading' ? line.text.replace(/^#+\s*/, '') : line.text }));
}

/** The acceptance rows per active change: its state in words and the report file, or none. */
export const ACCEPTANCE_WORDS = Object.freeze({ none: 'No report', unsigned: 'Unsigned', signed: 'Signed' });
export function acceptanceRows(data) {
  const section = okSection(data, 'acceptance');
  return (Array.isArray(section?.items) ? section.items : [])
    .filter((item) => item && typeof item === 'object' && NAME.test(String(item.change)))
    .map((item) => ({
      key: item.change, change: item.change,
      state: Object.hasOwn(ACCEPTANCE_WORDS, item.state) ? item.state : 'none',
      stateText: ACCEPTANCE_WORDS[item.state] ?? ACCEPTANCE_WORDS.none,
      report: typeof item.report === 'string' ? item.report : null,
    }));
}
