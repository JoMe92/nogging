// Why a task is not plainly closed or open (workspace-delivery-trust Decision 1): one line of text,
// with the candidate Beads to inspect as links. Shared by the Roadmap and the linked ticket's plan.
import { el } from './dom.js';
import { plainText, ticketHref } from './ticket-format.js';

/** The note of one task line (taskLine); `null` when there is nothing to say. */
export function taskNote(line) {
  if (!line.note) return null;
  return el('p', { class: line.unresolved ? 'task-note task-unresolved' : 'task-note' }, line.note,
    line.candidates.length
      ? [' Inspect: ', ...line.candidates.flatMap((id, i) => [i ? ', ' : null, el('a', { href: ticketHref(id) }, plainText(id, 80))])]
      : null);
}
