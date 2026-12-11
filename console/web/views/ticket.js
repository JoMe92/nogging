// A ticket's detail view at #/ticket/<id> (design Decision 3): its fields, labels, description
// and notes as pre-wrapped text, its dependencies, dependents, parent and children linked to
// their own detail, and the plan (Decision 7): the planner sessions with their live status, the
// linked change and its tasks, and "Hand to planner" at the stages `none` and `planner-ended`.
// It reads /api/v1/tickets/<id> on arrival, when Refresh is pressed and when an action ends,
// and never again on its own. The one control that changes state is "Hand to planner": it
// confirms first and runs the named action `ticket.plan` (actions.js). Every string goes in
// as text (dom.js), never as markup.
import { registerView } from '../router.js';
import { el, clear, emptyState } from '../dom.js';
import { plainText, statusLabel, ticketFields, ticketHref } from '../ticket-format.js';
import { readJson } from '../ticket-read.js';
import { planConfirmation, planPanel, planProgress } from '../ticket-plan.js';
import { resultsPanel } from '../ticket-results.js';
import { browserDeps, runAction } from '../actions.js';

const asArray = (value) => (Array.isArray(value) ? value : []);

/** One related Bead: its id links to its detail, with its status and title as text. */
export function relatedItem(related) {
  const status = /^[a-z_]+$/.test(String(related?.status)) ? related.status : 'unknown';
  return el('li', { class: 'related' },
    el('a', { href: ticketHref(related.id) }, plainText(String(related.id), 80)), ' ',
    el('span', { class: `chip chip-status chip-status-${status}` }, statusLabel(related.status)), ' ',
    el('span', { class: 'related-title' }, plainText(related.title ?? '(no title)', 300)));
}

function relatedSection(id, title, list, none) {
  const items = asArray(list);
  return el('section', { class: 'detail-section', 'aria-labelledby': id },
    el('h2', { id }, title),
    items.length === 0 ? el('p', { class: 'detail-none' }, none) : el('ul', { class: 'related-list' }, items.map(relatedItem)));
}

function textSection(id, title, text, truncated, none, truncatedNote) {
  const shown = plainText(text);
  return el('section', { class: 'detail-section', 'aria-labelledby': id },
    el('h2', { id }, title),
    shown === ''
      ? el('p', { class: 'detail-none' }, none)
      : el('pre', { class: 'ticket-text', tabindex: '0', 'aria-label': title }, shown),
    truncated ? el('p', { class: 'detail-none' }, truncatedNote) : null);
}

function fieldsList(ticket) {
  const list = el('dl', { class: 'detail-fields' });
  for (const { label, value } of ticketFields(ticket)) list.append(el('dt', null, label), el('dd', null, value));
  return list;
}

function plannerItem(planner) {
  return el('li', { class: 'related' },
    el('span', { class: 'plan-session' }, planner.name), ' ',
    el('span', { class: `chip ${planner.live ? 'chip-live' : 'chip-ended'}` }, planner.live ? `live · ${planner.status}` : planner.status),
    planner.started ? el('span', { class: 'related-title' }, ` started ${planner.started}`) : null);
}

function taskItem(line) {
  return el('li', { class: line.done ? 'task task-done' : 'task' },
    el('p', { class: 'task-head' },
      el('span', { class: 'task-mark', 'aria-hidden': 'true' }, line.done ? '✓' : '○'),
      el('span', { class: 'task-id' }, plainText(String(line.id), 40)),
      line.beadId ? el('a', { class: 'task-bead', href: ticketHref(line.beadId) }, plainText(line.beadId, 80)) : null),
    el('p', { class: 'task-text' }, line.text));
}

/**
 * The plan section of a human ticket. "Hand to planner" is there only at the stages `none` and
 * `planner-ended`; `onHandToPlanner` is what pressing it does.
 */
export function planSection(ticket, { onHandToPlanner = null } = {}) {
  const panel = planPanel(ticket);
  const section = el('section', { class: 'detail-section ticket-plan', 'aria-labelledby': 'ticket-plan', 'data-plan': '' },
    el('h2', { id: 'ticket-plan' }, 'Plan'));
  if (ticket?.kind !== 'ticket') return section;
  if (panel.offer) {
    section.append(el('p', { class: 'plan-offer' },
      el('button', { type: 'button', class: 'detail-refresh plan-hand', 'data-action': 'ticket.plan',
        on: onHandToPlanner ? { click: onHandToPlanner } : null }, 'Hand to planner')));
  }
  section.append(el('h3', null, 'Planner sessions'),
    panel.planners.length === 0
      ? el('p', { class: 'detail-none' }, 'No planner has worked on this ticket yet.')
      : el('ul', { class: 'related-list' }, panel.planners.map(plannerItem)));
  section.append(el('h3', null, 'Change'),
    panel.change
      ? el('p', null, el('span', { class: 'plan-change' }, panel.change), ' ',
        el('span', { class: 'detail-none' }, panel.onDevelop ? 'on develop' : 'not on develop yet'))
      : el('p', { class: 'detail-none' }, 'No change is linked yet.'));
  if (panel.change) {
    section.append(panel.tasks.length === 0
      ? el('p', { class: 'detail-none' }, 'The change has no tasks yet.')
      : el('ul', { class: 'task-list' }, panel.tasks.map(taskItem)));
  }
  return section;
}

function resultRow(row) {
  const pr = row.pr;
  return el('li', { class: 'task result-bead', 'data-bead': row.beadId },
    el('p', { class: 'task-head' },
      el('a', { class: 'task-bead', href: ticketHref(row.beadId) }, row.beadId),
      pr && pr.url
        ? el('a', { class: 'result-pr', href: pr.url, target: '_blank', rel: 'noopener noreferrer' }, pr.label)
        : pr ? el('span', { class: 'result-pr' }, pr.label) : el('span', { class: 'detail-none' }, 'No pull request yet.'),
      pr && pr.state ? el('span', { class: 'chip' }, pr.state) : null,
      pr ? el('span', { class: `chip chip-ci chip-ci-${pr.ci}` }, pr.ciLabel) : null),
    row.summary
      ? el('pre', { class: 'ticket-text result-summary', tabindex: '0', 'aria-label': `Summary of ${row.beadId}` }, row.summary)
      : el('p', { class: 'detail-none' }, 'No summary yet.'),
    row.screenshots.length
      ? el('ul', { class: 'result-shots' }, row.screenshots.map((shot) =>
        el('li', null, el('img', { src: shot.src, alt: shot.alt, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }))))
      : null);
}

/**
 * The results section of a human ticket (Decision 9): per Bead of its change, the PR link and
 * CI state, the Lead's summary as text and its screenshots as images from this Console only.
 */
export function resultsSection(ticket) {
  const panel = resultsPanel(ticket);
  if (!panel.available) return null;
  const section = el('section', { class: 'detail-section ticket-results', 'aria-labelledby': 'ticket-results', 'data-results': '' },
    el('h2', { id: 'ticket-results' }, 'Results'));
  section.append(panel.rows.length === 0
    ? el('p', { class: 'detail-none' }, 'No results until a change is linked and its Leads report back.')
    : el('ul', { class: 'task-list' }, panel.rows.map(resultRow)));
  return section;
}

/** The detail for one answer of /api/v1/tickets/<id>. */
export function ticketNodes(ticket, actions = {}) {
  const labels = asArray(ticket.labels).filter((label) => typeof label === 'string');
  return [
    el('p', { class: 'detail-lead' }, el('span', { class: `chip chip-status chip-status-${/^[a-z_]+$/.test(String(ticket.status)) ? ticket.status : 'unknown'}` }, statusLabel(ticket.status)), ' ',
      el('span', { class: 'ticket-title' }, plainText(ticket.title ?? '(no title)', 300))),
    el('section', { class: 'detail-section', 'aria-labelledby': 'ticket-fields' },
      el('h2', { id: 'ticket-fields' }, 'Fields'), fieldsList(ticket),
      labels.length ? el('p', { class: 'ticket-labels' }, labels.map((label) => el('span', { class: 'chip chip-label' }, plainText(label, 80)))) : null),
    textSection('ticket-description', 'Description', ticket.description, ticket.description_truncated, 'No description.', 'The rest of the description is not shown.'),
    textSection('ticket-notes', 'Notes', ticket.notes, ticket.notes_truncated, 'No notes.', 'Earlier notes are not shown.'),
    relatedSection('ticket-dependencies', 'Dependencies', ticket.dependencies, 'This ticket waits for nothing.'),
    relatedSection('ticket-dependents', 'Dependents', ticket.dependents, 'Nothing waits for this ticket.'),
    relatedSection('ticket-parent', 'Parent', ticket.parent_ticket ? [ticket.parent_ticket] : [], 'No parent.'),
    relatedSection('ticket-children', 'Children', ticket.children, 'No children.'),
    // The release progress is filled in by the release task.
    planSection(ticket, actions),
    resultsSection(ticket),
  ].filter(Boolean);
}

let leaveView = null;

registerView('ticket', {
  title: 'Ticket',
  render(container, params) {
    const id = params.id;
    const refresh = el('button', { type: 'button', class: 'detail-refresh' }, 'Refresh');
    const status = el('p', { class: 'freshness', role: 'status' }, 'Loading…');
    const actionStatus = el('p', { class: 'plan-progress', role: 'status', 'aria-live': 'polite' });
    const body = el('div', { class: 'detail-body' });
    container.append(
      el('p', { class: 'detail-back' }, el('a', { href: '#/board' }, '← Board')),
      el('div', { class: 'detail-head' }, el('h1', { class: 'view-title' }, id), refresh),
      status, actionStatus, body);
    let closed = false;
    let reading = false;
    let acting = false;
    let shown = null;
    // "Hand to planner": read what the confirmation shows (the board answer for the settings and
    // the planning lock, the routing view), confirm, run the action, then read the ticket again.
    const handToPlanner = async (event) => {
      if (acting || closed || !shown) return;
      acting = true;
      if (event?.target) event.target.disabled = true;
      const [board, routing] = await Promise.all([readJson('/api/v1/tickets'), readJson('/api/v1/routing')]);
      const confirmation = planConfirmation(shown, board.body?.data ?? null, routing.body?.data ?? null);
      const ended = await runAction({ name: 'ticket.plan', ticket: id, ...confirmation }, browserDeps((action) => {
        if (!closed) actionStatus.textContent = planProgress(action);
      }));
      acting = false;
      if (closed) return;
      actionStatus.textContent = planProgress(ended);
      if (event?.target) event.target.disabled = false;
      if (ended.state !== 'cancelled') load();
    };
    const load = async () => {
      if (closed || reading) return;
      reading = true;
      refresh.disabled = true;
      status.textContent = 'Reading…';
      const result = await readJson(`/api/v1/tickets/${encodeURIComponent(id)}`);
      if (closed) return;
      clear(body);
      if (result.failure || !result.body?.data) {
        body.appendChild(emptyState({
          title: result.status === 404 ? 'No such ticket' : 'The ticket is not available',
          text: result.failure ?? 'The Console did not send the ticket.',
          hint: `nogg api ticket ${id}`,
        }));
        status.textContent = 'Press Refresh to try again.';
      } else {
        shown = result.body.data;
        body.append(...ticketNodes(shown, { onHandToPlanner: handToPlanner }));
        status.textContent = `Read at ${new Date().toLocaleTimeString()}. Press Refresh to read again.`;
      }
      reading = false;
      refresh.disabled = false;
    };
    refresh.addEventListener('click', load);
    leaveView = () => {
      closed = true;
    };
    load();
  },
  leave() {
    leaveView?.();
    leaveView = null;
  },
});
