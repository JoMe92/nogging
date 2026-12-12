// The Overview sections of "Today" (console-product-workspace TASK-NCW-003): running work, the
// next eligible work and the recent results, each built from one shared read and painted on its
// own, so a source that fails leaves the others usable. Every section shows how fresh its read is,
// says in words what it could not read, and links each row to the object it names; a link opens
// a page and never starts work. Strings from an answer go in as text (dom.js).
import { el } from '../dom.js';
import { emptyState, errorState, loadingState, panel, table, time } from '../components.js';
import {
  DEEP_LINKS, SECTION_LIMIT, developmentRows, developmentSummary, eligibleRows, eligibleSummary, freshnessLine, resultRows, resultsSummary,
} from '../overview-model.js';
import { unavailableWords } from '../cockpit-model.js';

const link = (href, text) => (href ? el('a', { href }, text) : text);

/** The state of a section with no answer: loading, or failed with the command to read it by hand. */
function noAnswer(state, { loading, title, hint }) {
  if (!state.loaded) return [loadingState({ title: loading, hint })];
  return [errorState({ title, text: `${state.failure ?? 'The Console could not read it'}. The Console tries again shortly.`, hint })];
}

const freshnessNode = (line) => el('p', { class: line.stale ? 'freshness freshness-stale' : 'freshness', role: 'status' }, line.text);

/** "In development": one row per change with work running, its progress and the running tasks. */
export function developmentNodes(state, nowMs) {
  const reply = state.reply;
  if (!reply?.data) return noAnswer(state, { loading: 'Reading what is in development…', title: 'Running work is not available', hint: 'nogg api roadmap' });
  const rows = developmentRows(reply.data);
  return [
    panel({ title: 'In development', id: 'overview-development' },
      freshnessNode(freshnessLine(reply, nowMs, { what: 'Roadmap', failure: state.failure })),
      el('p', { class: 'cockpit-summary' }, developmentSummary(rows)),
      rows.length === 0
        ? emptyState({ title: 'Nothing is running', text: 'No change has a task in progress. Ready work is listed under “Next up”.' })
        : table({
          caption: 'Changes with work running',
          head: ['Change', 'Progress', 'Running now'],
          rows: rows.slice(0, SECTION_LIMIT).map((row) => [
            el('span', { class: 'cockpit-what' }, link(row.href, row.name), row.summary ? el('span', { class: 'cockpit-detail' }, row.summary) : null),
            el('span', { class: 'cockpit-what' },
              row.known ? el('progress', { class: 'usage-bar', max: 100, value: row.percent, 'aria-label': `${row.name}: ${row.progressText}` }, row.progressText) : null,
              el('span', { class: 'cockpit-detail' }, row.progressText)),
            row.running.length === 0
              ? `${row.runningCount} running`
              : el('span', { class: 'cockpit-what' }, ...row.running.map((task) => el('span', null, link(task.href, task.bead ?? task.id), ` ${task.text}`))),
          ]),
        })),
  ];
}

/** "Next up": the tasks that are ready, in roadmap order; the empty text says why nothing is. */
export function eligibleNodes(state, nowMs) {
  const reply = state.reply;
  if (!reply?.data) return noAnswer(state, { loading: 'Reading the next work…', title: 'The next work is not available', hint: 'nogg api roadmap' });
  const rows = eligibleRows(reply.data);
  return [
    panel({ title: 'Next up', id: 'overview-next' },
      freshnessNode(freshnessLine(reply, nowMs, { what: 'Roadmap', failure: state.failure })),
      el('p', { class: 'cockpit-summary' }, eligibleSummary(reply.data, rows)),
      rows.length === 0
        ? emptyState({ title: 'Nothing is ready', text: 'Open the roadmap (#/roadmap) to see what each waiting task waits for.' })
        : table({
          caption: 'Tasks ready to start, in roadmap order',
          head: ['Task', 'Change', 'Size'],
          rows: rows.slice(0, SECTION_LIMIT).map((row) => [
            el('span', { class: 'cockpit-what' }, link(row.href, row.bead ?? row.id), el('span', { class: 'cockpit-detail' }, row.text)),
            row.change,
            row.sizeText,
          ]),
        })),
  ];
}

/** "Recent results": the last merged pull requests of the delivery read, with the roadmap's count. */
export function resultNodes(delivery, roadmap, nowMs) {
  const reply = delivery.reply;
  if (!reply?.data) return noAnswer(delivery, { loading: 'Reading the recent results…', title: 'Recent results are not available', hint: 'nogg api delivery' });
  const section = reply.data.sections?.merged;
  const line = freshnessLine({ ...reply, fetched_at: reply.data.github_read_at ?? reply.fetched_at }, nowMs, { what: 'GitHub', failure: delivery.failure });
  if (section?.state !== 'ok') {
    return [panel({ title: 'Recent results', id: 'overview-results' }, freshnessNode(line),
      emptyState({ title: 'Results are unknown', text: unavailableWords(section) }))];
  }
  const rows = resultRows(reply.data, nowMs);
  return [
    panel({ title: 'Recent results', id: 'overview-results' },
      freshnessNode(line),
      el('p', { class: 'cockpit-summary' }, resultsSummary(roadmap?.reply?.data, rows)),
      rows.length === 0
        ? emptyState({ title: 'Nothing merged', text: 'No pull request was merged into develop recently.' })
        : table({
          caption: 'The last pull requests merged into develop',
          head: ['Pull request', 'Ticket', 'Merged'],
          rows: rows.map((row) => [
            el('span', { class: 'cockpit-what' }, row.url ? el('a', { href: row.url, rel: 'noopener noreferrer' }, `${row.numberText} ${row.title}`) : `${row.numberText} ${row.title}`),
            row.beadHref ? el('a', { href: row.beadHref }, row.bead) : 'none',
            row.since ? time(row.since, { nowMs, text: row.ageText }) : row.ageText,
          ]),
        })),
  ];
}

/** The deep links to the sub-pages, so every detail stays one step away. */
export function deepLinkNodes() {
  return [panel({ title: 'More detail', id: 'overview-links' },
    el('ul', { class: 'overview-links' }, ...DEEP_LINKS.map((entry) =>
      el('li', null, el('a', { href: entry.href }, entry.label), el('span', { class: 'cockpit-detail' }, ` ${entry.text}`)))))];
}
