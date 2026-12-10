// A ticket's detail view at #/ticket/<id> (design Decision 3, read-only): its fields, labels,
// description and notes as pre-wrapped text, its dependencies, dependents, parent and children
// linked to their own detail, and an empty area for the plan that later tasks fill. It reads
// /api/v1/tickets/<id> on arrival and when Refresh is pressed, and never again on its own. It
// has no input control. Every string goes in as text (dom.js), never as markup.
import { registerView } from '../router.js';
import { el, clear, emptyState } from '../dom.js';
import { plainText, statusLabel, ticketFields, ticketHref } from '../ticket-format.js';
import { readJson } from '../ticket-read.js';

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

/** The detail for one answer of /api/v1/tickets/<id>. */
export function ticketNodes(ticket) {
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
    // The plan and its progress are filled in by the planning and release tasks.
    el('section', { class: 'detail-section ticket-plan', 'aria-labelledby': 'ticket-plan', 'data-plan': '' },
      el('h2', { id: 'ticket-plan' }, 'Plan')),
  ];
}

let leaveView = null;

registerView('ticket', {
  title: 'Ticket',
  render(container, params) {
    const id = params.id;
    const refresh = el('button', { type: 'button', class: 'detail-refresh' }, 'Refresh');
    const status = el('p', { class: 'freshness', role: 'status' }, 'Loading…');
    const body = el('div', { class: 'detail-body' });
    container.append(
      el('p', { class: 'detail-back' }, el('a', { href: '#/board' }, '← Board')),
      el('div', { class: 'detail-head' }, el('h1', { class: 'view-title' }, id), refresh),
      status, body);
    let closed = false;
    let reading = false;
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
        body.append(...ticketNodes(result.body.data));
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
