// The Release page's pure model (console-observability Decision 10): the checks of the release
// checklist, the level of each and "N of M checks pass". No DOM and no read: the view
// (views/cockpit-release.js) builds nodes from what this returns, and every string from an answer
// stays text there. The model decides nothing about a release: it never says a release is ready,
// and nothing here offers a control that tags, cuts or publishes one.
import { formatAge } from './format.js';
import { message, relativeAgeText } from './messages.js';

/** How often the page asks the Console, the pace of the shared read (Decision 2). */
export const RELEASE_POLL_MS = 120_000;

/** The words and the chip status of a check's level; a chip carries the words, never colour alone. */
export const LEVELS = Object.freeze({
  ok: { text: message('release.level.ok'), status: 'done' },
  watch: { text: message('release.level.watch'), status: 'in_progress' },
  act: { text: message('release.level.act'), status: 'blocked' },
  unknown: { text: message('release.level.unknown'), status: 'unknown' },
});

/** The checks in the order they are shown. */
export const CHECK_ORDER = Object.freeze(['tag', 'changelog', 'archive', 'acceptance', 'develop_ci', 'sync']);

const TITLES = Object.freeze({
  tag: message('release.title.tag'), changelog: message('release.title.changelog'), archive: message('release.title.archive'),
  acceptance: message('release.title.acceptance'), develop_ci: message('release.title.develop_ci'), sync: message('release.title.sync'),
});

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const count = (value) => (Number.isInteger(value) && value > 0 ? value : 0);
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
    ? message('release.unavailable.gh')
    : message('release.unavailable');
}

const CI_WORDS = Object.freeze({
  passing: message('release.ci.pass'), failing: message('release.ci.fail'), pending: message('release.ci.pending'),
  none: message('release.ci.none'), unknown: message('release.ci.unknown'),
});

const build = {
  tag(section) {
    if (section.tag === null || typeof section.tag !== 'string') {
      return { level: 'watch', text: message('release.tag.none') };
    }
    const commits = count(section.commits);
    if (commits === 0) return { level: 'watch', text: message('release.tag.empty', { tag: section.tag }) };
    return {
      level: 'ok',
      text: message('release.tag.summary', { count: commits, tag: section.tag, feat: count(section.feat), fix: count(section.fix), other: count(section.other) }),
    };
  },
  changelog(section) {
    const entries = count(section.entries);
    if (entries === 0) return { level: 'watch', text: message('release.changelog.none') };
    return { level: 'ok', text: message('release.changelog.some', { count: entries }) };
  },
  archive(section) {
    const ready = names(section.ready);
    const total = Math.max(count(section.total), ready.length);
    if (total === 0) return { level: 'ok', text: message('release.archive.none') };
    return { level: 'watch', text: message('release.archive.some', { count: total, names: nameList(ready) }) };
  },
  acceptance(section) {
    const items = Array.isArray(section.items) ? section.items.filter((item) => item && typeof item === 'object') : [];
    const unsigned = items.filter((item) => item.state === 'unsigned' && NAME.test(String(item.change))).map((item) => item.change);
    const total = Math.max(count(section.total), items.length);
    if (unsigned.length > 0) {
      return { level: 'watch', text: message(unsigned.length === 1 ? 'release.acceptance.unsignedOne' : 'release.acceptance.unsigned', { count: unsigned.length, names: nameList(unsigned) }) };
    }
    const signed = items.filter((item) => item.state === 'signed').length;
    return { level: 'ok', text: total === 0 ? message('release.acceptance.none') : message('release.acceptance.signed', { signed, other: total - signed, total }) };
  },
  develop_ci(section, nowMs) {
    const ci = Object.hasOwn(CI_WORDS, section.ci) ? section.ci : 'unknown';
    const level = ci === 'passing' ? 'ok' : ci === 'failing' ? 'act' : 'watch';
    const age = formatAge(section.at, nowMs);
    const commit = typeof section.commit === 'string' ? section.commit : null;
    const where = commit ? message('release.ci.where', { commit, age: age ? `, ${relativeAgeText(age)}` : '' }) : message('release.ci.missing');
    return { level, text: `${where}: ${CI_WORDS[ci]}.` };
  },
  sync(section) {
    if (!Number.isInteger(section.ahead) || !Number.isInteger(section.behind)) return { level: 'unknown', text: message('release.sync.unknown') };
    if (section.ahead === 0 && section.behind === 0) return { level: 'ok', text: message('release.sync.equal') };
    return {
      level: 'watch',
      text: message('release.sync.aheadBehind', { ahead: section.ahead, behind: section.behind }),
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
  return message('release.summary', { pass, total, unknown: unknown > 0 ? message('release.summary.unknown', { count: unknown }) : '' });
}

/** The changelog lines the page lists: headings and entries, as text and nothing else. */
export function changelogLines(data) {
  const section = okSection(data, 'changelog');
  return (Array.isArray(section?.lines) ? section.lines : [])
    .filter((line) => line && typeof line.text === 'string' && (line.kind === 'heading' || line.kind === 'entry'))
    .map((line, index) => ({ key: `line-${index}`, heading: line.kind === 'heading', text: line.kind === 'heading' ? line.text.replace(/^#+\s*/, '') : line.text }));
}

/** The acceptance rows per active change: its state in words and the report file, or none. */
export const ACCEPTANCE_WORDS = Object.freeze({ none: message('release.acceptance.noneWord'), unsigned: message('release.acceptance.unsignedWord'), signed: message('release.acceptance.signedWord') });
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
