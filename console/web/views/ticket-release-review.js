import { message } from '../messages.js';
import { el } from '../dom.js';
import { button, card, chip, field, setField, textarea } from '../components.js';
import { plainText, statusLabel, ticketHref } from '../ticket-format.js';
import { needsNoChange } from '../ticket-plan.js';
import { COMPARISON_LIMIT, planComparison, progressRows, releaseOffer, scopeChoices } from '../ticket-release.js';
import { NOT_SIGNED, noteFacts, reviewPanel } from '../ticket-review.js';
import { quoteComments, storageKey } from '../diff-comments.js';
import { reworkIds, sendBackOffer } from '../ticket-sendback.js';

function leadItem(session) {
  return el('li', { class: 'progress-session' },
    el('span', { class: 'plan-session' }, session.name), ' ',
    chip({ kind: 'live', value: session.live ? 'live' : 'ended', text: session.status }));
}

function progressItem(row, rework = false) {
  // The row keeps its two classes (a test reads them); the shared card inside it draws the box.
  return el('li', { class: rework ? 'task progress-bead progress-rework' : 'task progress-bead', 'data-bead': row.beadId },
    card({ nested: true },
      el('p', { class: 'task-head' },
        el('a', { class: 'task-bead', href: ticketHref(row.beadId) }, row.beadId),
        row.taskId ? el('span', { class: 'task-id' }, row.taskId) : null,
        rework ? chip({ kind: 'status', value: 'blocked', text: 'rework' }) : null,
        chip({ kind: 'status', value: row.status, text: statusLabel(row.status) }),
        row.ready ? chip({ kind: 'status', value: 'ready', text: 'ready' }) : null),
      el('p', { class: 'task-text' }, row.title),
      row.sessions.length === 0
        ? el('p', { class: 'detail-none' }, message('ticket.noLeadYet'))
        : el('ul', { class: 'related-list' }, row.sessions.map(leadItem))));
}

/**
 * The reviewed scope (console-product-workspace TASK-NCW-022): one checkbox per task of the plan,
 * a closed one or one without its Bead disabled. `selected` is the view's current choice (null:
 * the default), `onSelect(id, checked)` follows a change, so a live redraw keeps the choice.
 */
function scopeFieldset(ticket, liveState, selected, onSelect) {
  const choices = scopeChoices(ticket, liveState);
  if (!choices.length) return null;
  return el('fieldset', { class: 'ds-field ds-choices release-scope', 'data-release-scope': '' },
    el('legend', { class: 'ds-label' }, message('ticket.tasksInRelease')),
    choices.map((choice) => el('label', { class: 'ds-choice' },
      el('input', { type: 'checkbox', name: 'release-scope', value: choice.id, 'data-scope-task': choice.id,
        disabled: !choice.selectable,
        checked: choice.selectable && (selected ? selected.has(choice.id) : choice.selected),
        on: onSelect ? { change: (event) => onSelect(choice.id, event?.target?.checked === true) } : null }),
      ` ${choice.id}${choice.title ? ` · ${choice.title}` : ''} (${choice.status}${choice.held ? message('ticket.leadHolds') : ''})`)));
}

/**
 * The release section of a human ticket with a linked change: the release control when it is
 * offered (`onRelease` is what pressing it does), the reviewed scope, and the progress panel, joined with `liveState`.
 */
export function releaseSection(ticket, { onRelease = null, liveState = null, selected = null, onSelect = null } = {}) {
  const section = el('section', { class: 'detail-section ticket-release', 'aria-labelledby': 'ticket-release', 'data-release': '' },
    el('h2', { id: 'ticket-release' }, message('ticket.release')));
  if (ticket?.kind !== 'ticket' || !ticket.plan?.change) {
    section.append(el('p', { class: 'detail-none' }, needsNoChange(ticket)
      ? message('ticket.releaseEmptyRoutine')
      : message('ticket.releaseEmpty')));
    return section;
  }
  const offer = releaseOffer(ticket, liveState);
  if (offer) {
    const scope = scopeFieldset(ticket, liveState, selected, onSelect);
    if (scope) section.append(scope);
    section.append(el('p', { class: 'plan-offer' },
      button({ label: message(offer.first ? 'ticket.releasePlan' : 'ticket.startReady', { count: offer.ready }), variant: 'primary', class: 'release-start', 'data-action': 'ticket.release',
        on: onRelease ? { click: onRelease } : null })));
  }
  const release = ticket.plan.release;
  section.append(el('p', { class: 'detail-none' }, release
    ? message('ticket.released', { at: release.at ? ` am ${plainText(String(release.at), 40)}` : '',
      commit: release.plan_commit ? ` (Plan-Commit ${plainText(String(release.plan_commit), 64).slice(0, 12)})` : '' })
    : message('ticket.notReleased')));
  // Why the plan commit moved since the release (workspace-delivery-trust Decision 2): text only.
  const comparison = planComparison(ticket);
  if (comparison) {
    section.append(el('div', { class: 'plan-comparison', 'data-comparison': comparison.status, role: 'note' },
      el('p', {}, comparison.headline), el('p', {}, comparison.next), el('p', { class: 'detail-none' }, COMPARISON_LIMIT)));
  }
  const rows = progressRows(ticket, liveState);
  const rework = reworkIds(ticket);
  section.append(rows.length === 0
      ? el('p', { class: 'detail-none' }, message('ticket.noTicketBeads'))
    : el('ul', { class: 'task-list progress-list' }, rows.map((row) => progressItem(row, rework.has(row.beadId)))));
  return section;
}

/** The browser key of a ticket's diff comments: per ticket and plan commit. */
export const commentsKey = (ticket) => storageKey(String(ticket?.id ?? ''), ticket?.plan?.integration?.plan_commit);

/**
 * The review section of a human ticket (console-board-actions Decisions 5 and 6): "Accept" with
 * the line that it signs nothing, "Reject" with a note field, its byte counter and one button and
 * no destination choice (console-simple-new-chat task 12), "Back to planner" and "Back to Leads"
 * at stage `rejected`, and the review rounds as text. `onAccept(event)`, `onReject(note, event)`
 * and `onSendBack(destination, event)`
 * are what pressing them does; each confirms first. Null when there is nothing to offer and
 * nothing recorded.
 */
export function reviewSection(ticket, { onAccept = null, onReject = null, onSendBack = null, liveState = null, comments = [] } = {}) {
  const panel = reviewPanel(ticket);
  const offer = sendBackOffer(ticket, liveState);
  if (!panel.shown && !offer.leads) return null;
  const section = el('section', { class: 'detail-section ticket-review', 'aria-labelledby': 'ticket-review', 'data-review': '' },
    el('h2', { id: 'ticket-review' }, message('ticket.review')));
  if (panel.accept) {
    section.append(
      el('p', { class: 'plan-offer' },
        button({ label: message('ticket.accept'), variant: 'primary', class: 'review-accept', 'data-action': 'ticket.accept',
          on: onAccept ? { click: onAccept } : null })),
      el('p', { class: 'detail-none review-unsigned' }, NOT_SIGNED));
  }
  if (panel.reject) {
    // The counter keeps its own class (a test reads it); the field's problem slot is the shared one.
    const count = el('p', { id: 'review-note-count', class: 'field-count' });
    const note = textarea({ name: 'note', rows: '4' });
    const noteField = field({ id: 'review-note', label: message('ticket.reviewNote'), control: note, live: true });
    note.setAttribute('aria-describedby', 'review-note-problem review-note-count');
    noteField.append(count);
    const reject = button({ label: message('ticket.reject'), variant: 'danger', class: 'review-reject', 'data-action': 'ticket.reject' });
    const check = () => {
      const facts = noteFacts(note.value);
      count.textContent = facts.count;
      setField(noteField, { problem: note.value ? facts.problem : '' });
      reject.disabled = !facts.ready;
      return facts;
    };
    note.addEventListener('input', check);
    reject.addEventListener('click', (event) => {
      if (check().ready && onReject) onReject(note.value, event);
    });
    // The owner's diff comments (TASK-CAX-006): pressing quotes them under the owner's own text.
    // It only fills the field; the reject below, its confirmation and limits stay as they are.
    const quote = comments.length
      ? el('p', { class: 'plan-offer' }, button({ label: message('ticket.quoteComments', { count: comments.length }), class: 'review-quote-comments',
        on: { click: () => { note.value = quoteComments(note.value, comments); check(); note.focus?.(); } } }))
      : null;
    if (quote) section.append(quote);
    section.append(
      noteField,
      el('p', { class: 'plan-offer' }, reject));
    check();
  }
  if (offer.planner || offer.leads) {
    const press = (destination) => (onSendBack ? { click: (event) => onSendBack(destination, event) } : null);
    section.append(...[el('p', { class: 'ds-actions plan-offer review-sendback' },
      offer.planner
        ? button({ label: message('ticket.backPlanner'), class: 'sendback-planner', 'data-action': 'ticket.plan', on: press('planner') })
        : null,
      button({ label: message('ticket.backLeads'), class: 'sendback-leads', 'data-action': 'ticket.rework', on: press('leads') })),
    offer.rework
      ? el('p', { class: 'detail-none' }, message('ticket.reworkWaits', { id: offer.rework.id }))
      : null].filter(Boolean));
  }
  section.append(el('h3', null, message('ticket.reviewRounds')),
    panel.rounds.length === 0
      ? el('p', { class: 'detail-none' }, message('ticket.noVerdict'))
      : el('ul', { class: 'related-list review-rounds' }, panel.rounds.map((line) => el('li', { class: 'related' }, line))));
  return section;
}
