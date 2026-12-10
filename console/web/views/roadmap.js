// The Roadmap (design Decision 2, read-only): the open changes of OpenSpec with their progress,
// a task list that expands to each task's Bead and its status, the done changes after them, and
// the recently archived changes. It reads /api/v1/roadmap, which the server answers from one
// refresher, every 60 seconds while the page is open; a browser causes no process. Every string
// from the answer, repository text included, goes in as text (dom.js).
import { registerView } from '../router.js';
import { el, clear, emptyState } from '../dom.js';
import { changeState, plainText, progressOf, statusLabel, taskLine, ticketHref } from '../ticket-format.js';
import { readJson, freshnessText } from '../ticket-read.js';

export const POLL_MS = 60_000;

const asArray = (value) => (Array.isArray(value) ? value : []);

function taskRow(task) {
  const line = taskLine(task);
  return el('li', { class: line.done ? 'task task-done' : 'task' },
    el('p', { class: 'task-head' },
      el('span', { class: 'task-mark', 'aria-hidden': 'true' }, line.done ? '✓' : '○'),
      el('span', { class: 'task-id' }, plainText(String(line.id), 40)),
      line.beadStatus ? el('span', { class: `chip chip-status chip-status-${/^[a-z_]+$/.test(line.beadStatus) ? line.beadStatus : 'unknown'}` }, statusLabel(line.beadStatus)) : null,
      line.beadId ? el('a', { class: 'task-bead', href: ticketHref(line.beadId) }, plainText(line.beadId, 80)) : null),
    el('p', { class: 'task-text' }, line.text),
    line.facts ? el('p', { class: 'ticket-counts' }, line.facts) : null);
}

/** One change: name, state, progress, summary, linked tickets and the expandable task list. */
export function changeSection(change, index) {
  const progress = progressOf(change);
  const tasks = asArray(change.tasks);
  const linked = asArray(change.linked_tickets);
  const heading = `change-${index}`;
  return el('section', { class: 'roadmap-change', 'aria-labelledby': heading, 'data-change': plainText(String(change.name ?? ''), 120) },
    el('h2', { id: heading, class: 'group-title' }, plainText(String(change.name ?? ''), 120),
      el('span', { class: `chip chip-change-${change.state === 'done' ? 'done' : 'open'}` }, changeState(change))),
    el('p', { class: 'roadmap-progress' },
      el('progress', { class: 'progress', max: Math.max(progress.total, 1), value: progress.done, 'aria-label': `${progress.text} tasks done` }),
      el('span', { class: 'progress-text' }, progress.text, ' tasks done')),
    change.summary ? el('p', { class: 'roadmap-summary' }, plainText(change.summary, 400)) : null,
    linked.length
      ? el('p', { class: 'ticket-counts' }, 'Tickets: ', linked.flatMap((id, i) => [i ? ', ' : null, el('a', { href: ticketHref(id) }, plainText(String(id), 80))]))
      : null,
    tasks.length
      ? el('details', { class: 'roadmap-tasks' },
        el('summary', null, `Tasks (${progress.text})`),
        el('ul', { class: 'task-list' }, tasks.map(taskRow)))
      : el('p', { class: 'group-empty' }, 'No task is listed.'));
}

function archivedSection(archived) {
  const list = asArray(archived);
  if (list.length === 0) return null;
  return el('section', { class: 'roadmap-archived', 'aria-labelledby': 'roadmap-archived' },
    el('h2', { id: 'roadmap-archived', class: 'group-title' }, 'Recently archived',
      el('span', { class: 'group-count' }, String(list.length))),
    el('ul', { class: 'archived-list' }, list.map((entry) =>
      el('li', null, el('span', { class: 'archived-name' }, plainText(String(entry.name ?? ''), 120)), ' ',
        el('time', { datetime: plainText(String(entry.date ?? ''), 20) }, plainText(String(entry.date ?? ''), 20))))));
}

/** The whole page for one answer of /api/v1/roadmap. */
export function roadmapNodes(data) {
  const changes = asArray(data?.changes);
  if (changes.length === 0 && asArray(data?.archived).length === 0) {
    return [emptyState({ title: 'The roadmap is empty', text: 'No change is planned yet.', hint: 'nogg api roadmap' })];
  }
  return [...changes.map(changeSection), archivedSection(data?.archived)].filter(Boolean);
}

let stopPolling = null;

registerView('roadmap', {
  title: 'Roadmap',
  render(container) {
    const status = el('p', { class: 'freshness', role: 'status' }, 'Loading…');
    const body = el('div', { class: 'roadmap' });
    container.append(el('h1', { class: 'view-title' }, 'Roadmap'), status, body);
    let closed = false;
    let good = null;
    const load = async () => {
      if (closed || document.hidden) return;
      const result = await readJson('/api/v1/roadmap');
      if (closed) return;
      const reply = result.body;
      if (result.failure || !reply.data) {
        // No data is "not available", never an empty roadmap.
        const message = result.failure ?? `${reply.error?.message ?? 'The Console has no roadmap to show yet'}.`;
        status.className = 'freshness freshness-stale';
        status.textContent = good ? `${freshnessText(good, Date.now(), 'roadmap')} · ${message}` : message;
        if (!good) {
          clear(body);
          body.appendChild(emptyState({ title: 'The roadmap is not available', text: `${message} The Console tries again shortly.`, hint: 'nogg api roadmap' }));
        }
        return;
      }
      good = reply;
      status.className = reply.stale ? 'freshness freshness-stale' : 'freshness';
      status.textContent = freshnessText(reply, Date.now(), 'roadmap');
      // Keep the expanded task lists open across a refresh: note them by change name, then restore.
      const open = new Set([...body.querySelectorAll('.roadmap-change')].filter((n) => n.querySelector('details[open]'))
        .map((n) => n.getAttribute('data-change')));
      clear(body);
      body.append(...roadmapNodes(reply.data));
      for (const section of body.querySelectorAll('.roadmap-change')) {
        if (open.has(section.getAttribute('data-change'))) section.querySelector('details')?.setAttribute('open', '');
      }
    };
    load();
    const timer = setInterval(load, POLL_MS);
    stopPolling = () => {
      closed = true;
      clearInterval(timer);
    };
  },
  leave() {
    stopPolling?.();
    stopPolling = null;
  },
});
