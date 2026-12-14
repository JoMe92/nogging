// The Inbox (console-product-workspace TASK-NCW-023, design 7): what waits for the owner, grouped
// by what it asks (a decision, a review, an operational problem, something to watch), each report
// with its age, source, impact, explanation, recommendation, affected work and one safe next step.
// A report stays inspectable after a new turn, a deferral or a stale read: it moves to a history
// that says whether it was resolved, superseded or only followed by later activity. A deep link
// (#/inbox/<kind>/<ref>) opens one report on a phone. The page reads the shared attention feed and
// keeps its notes in this browser only: deferring or restoring writes nothing to the Console and
// cannot reach a worker. Every string from an answer goes in as text (dom.js).
import { registerView } from '../router.js';
import { el, clear } from '../dom.js';
import { button, chip, emptyState, errorState, loadingState, notice, pageHeading, panel, select, time } from '../components.js';
import { attentionFeed } from '../attention-feed.js';
import {
  DEFER_CHOICES, buildInbox, defer, dismissHistory, findReport, reconcile, restore,
} from '../workspace-inbox.js';
import { loadStore, saveStore } from '../workspace-inbox-store.js';
import { browserDeps, runAction } from '../actions.js';
import { createAnswerSlots, readQuestion } from '../worker-answer.js';
import { createApprovalPanel } from '../pi-search-approvals.js';
import { message } from '../messages.js';

const URGENCY_STATUS = { high: 'blocked', medium: 'in_progress', low: 'idle' };

const fact = (name, ...value) => (value.every((part) => !part) ? [] : [el('dt', null, name), el('dd', null, ...value)]);
const link = (href, label) => (href ? el('a', { href }, label) : label);

/** One report: its facts, what to do next, the answer panel of a blocked Lead (TASK-NCW-024) and the
 * controls to defer or restore it. `answerFor` gives the panel node of a row, or null. */
export function reportCard(row, { nowMs, onDefer, onRestore, answerFor, deferredNow }) {
  const affected = row.affected.map((entry, index) => [index > 0 ? ', ' : null, link(entry.href, entry.label)]).flat();
  const next = [
    ...row.actions.map((action) => el('a', { class: 'ds-btn ds-btn-secondary', href: action.href }, action.label)),
    row.instruction ? el('span', { class: 'inbox-note' }, message('inbox.onHost'), el('code', { class: 'inbox-instruction' }, row.instruction)) : null,
  ];
  const choices = el('span', { class: 'inbox-defer' });
  const picker = select({ options: DEFER_CHOICES.map((choice) => ({ value: choice.id, label: choice.label })), 'aria-label': `Defer ${row.title} for` });
  if (row.deferredUntil !== null) {
    // The completion of a deferral the owner just made (TASK-CUX-007), on the card it hid.
    if (deferredNow === row.key) {
      choices.append(notice({ kind: 'success', title: message('inbox.deferred') },
        message('inbox.hiddenUntil'), time(row.deferredUntil, { nowMs }), message('inbox.returnsOrRestore')));
    }
    choices.append(el('span', { class: 'inbox-note' }, message('inbox.deferredUntil'), time(row.deferredUntil, { nowMs }), message('inbox.localOnly')),
      button({ label: message('inbox.restore'), on: { click: () => onRestore(row.key) } }));
  } else {
    choices.append(picker, button({ label: message('inbox.defer'), variant: 'quiet', on: { click: () => onDefer(row.key, picker.value) } }));
  }
  return el('li', null, el('article', { class: 'ds-card inbox-report', 'aria-label': row.title, 'data-report': row.key },
    el('div', { class: 'inbox-report-head' },
      chip({ kind: 'status', value: URGENCY_STATUS[row.urgency], text: row.urgencyText }),
      chip({ kind: 'neutral', text: row.sourceText }),
      row.since ? time(row.since, { nowMs, text: row.ageText }) : el('span', { class: 'ds-time' }, row.ageText)),
    el('h3', { class: 'inbox-report-title' }, el('a', { href: row.href }, row.title)),
    row.detail ? el('p', { class: 'inbox-note' }, row.detail) : null,
    row.stale ? notice({ kind: 'warning' }, row.staleText) : null,
    row.reminder ? notice({ kind: 'info' }, row.reminderText) : null,
    el('dl', { class: 'inbox-facts' },
      ...fact(message('inbox.impact'), row.impact), ...fact(message('inbox.why'), row.explanation), ...fact(message('inbox.recommendation'), row.recommendation),
      ...fact(message('inbox.affectedWork'), affected.length ? affected : null)),
    el('div', { class: 'inbox-actions' }, ...next),
    answerFor?.(row) ?? null,
    choices));
}

function historyNode(entry, { onDismiss }) {
  return el('li', { class: 'inbox-history-item' },
    el('span', null, chip({ kind: 'neutral', text: entry.stateText }), ' ', el('a', { href: entry.href }, entry.title)),
    el('span', { class: 'inbox-note' }, `${entry.sourceText} · ${entry.ageText}. ${entry.note}`),
    button({ label: message('inbox.dismiss'), variant: 'quiet', 'aria-label': message('inbox.dismissLabel', { title: entry.title }), on: { click: () => onDismiss(entry.id) } }));
}

const historyList = (entries, handlers) => el('ul', { class: 'inbox-history' }, ...entries.map((entry) => historyNode(entry, handlers)));

/** The whole page for one reading and the owner's notes (or the state of having neither). */
export function inboxNodes(state, model, nowMs, handlers) {
  if (!model.hasData && model.rows.length === 0 && model.history.length === 0) {
    if (!state.loaded) return [loadingState({ title: message('inbox.loading'), hint: 'nogg api attention' })];
    return [errorState({ title: message('inbox.unavailable'), text: `${state.failure ?? message('inbox.readFailure')}. ${message('inbox.retry')}`, hint: 'nogg api attention' })];
  }
  const sections = model.groups.map((group) => panel({ title: group.title, id: `inbox-${group.id}` },
    group.rows.length === 0
      ? el('p', { class: 'inbox-note' }, group.empty)
      : el('ul', { class: 'inbox-list' }, ...group.rows.map((row) => reportCard(row, { nowMs, ...handlers })))));
  return [
    el('p', { class: model.freshness.stale ? 'freshness freshness-stale' : 'freshness', role: 'status' }, model.freshness.text),
    model.unavailable ? notice({ kind: 'warning' }, model.unavailable) : null,
    el('p', { class: 'inbox-summary' }, model.summary),
    ...sections,
    model.deferred.length === 0 ? null : panel({ title: message('inbox.deferred'), id: 'inbox-deferred' },
      el('ul', { class: 'inbox-list' }, ...model.deferred.map((row) => reportCard(row, { nowMs, ...handlers })))),
    panel({ title: 'History', id: 'inbox-history' },
      model.history.length === 0
        ? el('p', { class: 'inbox-note' }, message('inbox.nothingLeft'))
        : historyList(model.history, handlers)),
  ].filter(Boolean);
}

/** One report for a deep link: where it is now, never an empty page. */
export function reportNodes(model, route, nowMs, handlers) {
  const found = findReport(model, route.kind, route.ref);
  const back = el('p', null, el('a', { href: '#/inbox' }, message('inbox.back')));
  if (found.where === 'open' || found.where === 'deferred') return [back, el('ul', { class: 'inbox-list' }, reportCard(found.row, { nowMs, ...handlers }))];
  if (found.where === 'history') {
    return [back, notice({ kind: 'info', title: message('inbox.leftTitle') }, message('inbox.leftText')),
      historyList(found.history, handlers)];
  }
  return [back, emptyState({ title: message('inbox.unknownTitle'), text: message('inbox.unknownText') })];
}

let unsubscribe = null;
let onStorage = null;
let approvals = null;

registerView('inbox', {
  title: message('nav.inbox'),
  render(container, params) {
    const body = el('div', { class: 'inbox' });
    // A Pi planner's public search waits here for the owner (pi-planner-research TASK-PLR-001).
    approvals = createApprovalPanel({ fetch: (url, init) => globalThis.fetch(url, init) });
    container.append(pageHeading(message('nav.inbox')), approvals.node, body);
    approvals.start();
    let notes = loadStore();
    let deferredNow = null;
    // One answer panel per blocked Lead, kept across repaints so an unsent answer survives a new reading.
    const answers = createAnswerSlots({
      read: (name) => readQuestion(name, (url, init) => globalThis.fetch(url, init)),
      run: (request) => runAction(request, browserDeps()),
      randomUUID: () => globalThis.crypto.randomUUID(),
    });
    const paint = () => {
      const state = attentionFeed.state();
      const nowMs = Date.now();
      const model = buildInbox(state.reply, notes, nowMs, { failure: state.failure, loaded: state.loaded });
      const update = (next) => {
        notes = next;
        saveStore(notes);
        paint();
      };
      const handlers = {
        onDefer: (key, choice) => {
          const next = defer(notes, key, choice, Date.now());
          deferredNow = next !== notes ? key : null;
          update(next);
        },
        onRestore: (key) => {
          if (deferredNow === key) deferredNow = null;
          update(restore(notes, key));
        },
        deferredNow,
        onDismiss: (id) => update(dismissHistory(notes, id)),
        answerFor: (row) => answers.nodeFor(row),
      };
      // A repaint moves the answer panels; whoever was typing in one keeps the caret.
      const typing = globalThis.document?.activeElement;
      const caret = typing?.closest?.('.inbox-answer') ? [typing.selectionStart, typing.selectionEnd] : null;
      clear(body);
      body.append(...(params.kind ? reportNodes(model, params, nowMs, handlers) : inboxNodes(state, model, nowMs, handlers)));
      if (caret && typing.isConnected) {
        typing.focus({ preventScroll: true });
        typing.setSelectionRange?.(caret[0], caret[1]);
      }
    };
    unsubscribe = attentionFeed.subscribe((state) => {
      const next = reconcile(notes, state.reply, Date.now(), state.failure);
      if (next !== notes) {
        notes = next;
        saveStore(notes);
      }
      paint();
    });
    // Another tab of this browser may have deferred or dismissed something: pick its notes up.
    onStorage = () => {
      notes = loadStore();
      paint();
    };
    window.addEventListener('storage', onStorage);
    attentionFeed.start();
  },
  leave() {
    approvals?.stop();
    approvals = null;
    unsubscribe?.();
    unsubscribe = null;
    if (onStorage) window.removeEventListener('storage', onStorage);
    onStorage = null;
  },
});
