// The Roadmap (design Decision 2, read-only): a flow line on top, then the open changes of OpenSpec
// with their progress, a "Ready now" line and the Beads that wait, a task list that expands to each
// task's Bead and its status, the done changes after them, and the recently archived changes. It reads /api/v1/roadmap, which the server answers from one
// refresher, every 60 seconds while the page is open; a browser causes no process. Every string
// from the answer, repository text included, goes in as text (dom.js).
import { registerView } from '../router.js';
import { el, clear } from '../dom.js';
import { badge, card, chip, emptyState, pageHeading } from '../components.js';
import { blockersOf, changeState, flowParts, frontierOf, plainText, progressOf, statusLabel, taskLine, ticketHref } from '../ticket-format.js';
import { readJson, freshnessText } from '../ticket-read.js';
import { ORDER_NOTE, orderModel } from '../roadmap-order.js';

export const POLL_MS = 60_000;

const asArray = (value) => (Array.isArray(value) ? value : []);

const beadLink = (id) => el('a', { class: 'task-bead', href: ticketHref(id) }, plainText(String(id), 80));
const linkList = (ids) => ids.flatMap((id, i) => [i ? ', ' : null, beadLink(id)]);

/** The flow line on top (design Decision 9): tickets per stage, Beads closed in 7 days, the oldest work in progress. */
export function flowSection(flow) {
  const parts = flowParts(flow);
  if (!parts) return null;
  return card({ tag: 'section', class: 'roadmap-flow', 'aria-label': 'Flow' },
    el('p', { class: 'flow-line' },
      el('span', { class: 'flow-item' }, parts.closed),
      parts.stages.map((text) => el('span', { class: 'flow-item' }, text)),
      parts.oldest
        ? el('span', { class: 'flow-item' }, 'Oldest in progress: ', beadLink(parts.oldest.id), ` (${parts.oldest.text})`)
        : el('span', { class: 'flow-item' }, 'Nothing is in progress')));
}

/** One change's frontier: the counts, the "Ready now" line and each waiting Bead with what it waits for. */
function frontierBlock(change) {
  const frontier = change.state === 'done' ? null : frontierOf(change);
  if (!frontier) return null;
  return el('div', { class: 'roadmap-frontier' },
    el('p', { class: 'ticket-counts' }, frontier.counts.join(' · ')),
    el('p', { class: 'roadmap-ready' }, 'Ready now: ',
      frontier.ready.length ? linkList(frontier.ready) : 'nothing'),
    frontier.waiting.length
      ? el('ul', { class: 'roadmap-waiting' }, frontier.waiting.map((entry) =>
        el('li', null, beadLink(entry.id), ' waits for ', linkList(entry.blockers))))
      : null);
}

function taskRow(task) {
  const line = taskLine(task);
  return card({ tag: 'li', nested: true, class: line.done ? 'task task-done' : 'task' },
    el('p', { class: 'task-head' },
      el('span', { class: 'task-mark', 'aria-hidden': 'true' }, line.done ? '✓' : '○'),
      el('span', { class: 'task-id' }, plainText(String(line.id), 40)),
      line.beadStatus ? chip({ kind: 'status', value: line.beadStatus, text: statusLabel(line.beadStatus) }) : null,
      line.beadId ? el('a', { class: 'task-bead', href: ticketHref(line.beadId) }, plainText(line.beadId, 80)) : null),
    el('p', { class: 'task-text' }, line.text),
    line.facts ? el('p', { class: 'ticket-counts' }, line.facts) : null,
    !line.done && blockersOf(task).length ? el('p', { class: 'ticket-counts' }, 'Waits for ', linkList(blockersOf(task))) : null);
}

/** One change: name, state, progress, summary, linked tickets and the expandable task list. */
export function changeSection(change, index) {
  const progress = progressOf(change);
  const tasks = asArray(change.tasks);
  const linked = asArray(change.linked_tickets);
  const heading = `change-${index}`;
  return card({ tag: 'section', class: 'roadmap-change', 'aria-labelledby': heading, 'data-change': plainText(String(change.name ?? ''), 120) },
    el('h2', { id: heading, class: 'group-title' }, plainText(String(change.name ?? ''), 120),
      chip({ kind: 'status', value: change.state === 'done' ? 'closed' : 'open', text: changeState(change) })),
    el('p', { class: 'roadmap-progress' },
      el('progress', { class: 'progress', max: Math.max(progress.total, 1), value: progress.done, 'aria-label': `${progress.text} tasks done` }),
      el('span', { class: 'progress-text' }, progress.text, ' tasks done')),
    frontierBlock(change),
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
  return card({ tag: 'section', class: 'roadmap-archived', 'aria-labelledby': 'roadmap-archived' },
    el('h2', { id: 'roadmap-archived', class: 'group-title' }, 'Recently archived', badge(list.length)),
    el('ul', { class: 'archived-list' }, list.map((entry) =>
      el('li', null, el('span', { class: 'archived-name' }, plainText(String(entry.name ?? ''), 120)), ' ',
        el('time', { datetime: plainText(String(entry.date ?? ''), 20) }, plainText(String(entry.date ?? ''), 20))))));
}

/** One change in the chart: its name and its marks as text, never by colour alone. */
function orderItem(item) {
  return card({ tag: 'li', nested: true, class: 'order-item', 'data-change': item.name },
    el('p', { class: 'order-name' }, item.name,
      item.suggested ? chip({ kind: 'neutral', text: 'Suggested' }) : null),
    item.marks.filter((mark) => mark.kind !== 'suggested').length
      ? el('ul', { class: 'order-marks' }, item.marks.filter((mark) => mark.kind !== 'suggested').map((mark) =>
        el('li', { class: `order-mark order-mark-${mark.kind}` }, mark.text)))
      : null);
}

/**
 * The chart of the order of work (design Decision 3): numbered steps in reading order, each with the
 * changes that run in parallel in it. Beside the list on a wide screen, a vertical list of steps
 * above it on a phone (the stylesheet decides). No date, no length, no control.
 */
export function orderSection(order) {
  const model = orderModel(order);
  if (!model) return null;
  return card({ tag: 'section', class: 'roadmap-order', 'aria-labelledby': 'roadmap-order' },
    el('h2', { id: 'roadmap-order', class: 'group-title' }, 'Order of work'),
    el('p', { class: 'order-note' }, ORDER_NOTE),
    model.empty
      ? el('p', { class: 'group-empty' }, 'No change is open.')
      : el('ol', { class: 'order-steps' }, model.steps.filter((step) => step.items.length).map((step) =>
        el('li', { class: 'order-step', 'data-step': step.number },
          el('h3', { class: 'order-step-title' }, `Step ${step.number}`),
          el('ul', { class: 'order-items' }, step.items.map(orderItem))))));
}

/** The whole page for one answer of /api/v1/roadmap. */
export function roadmapNodes(data) {
  const changes = asArray(data?.changes);
  if (changes.length === 0 && asArray(data?.archived).length === 0) {
    return [emptyState({ title: 'The roadmap is empty', text: 'No change is planned yet.', hint: 'nogg api roadmap' })];
  }
  const list = [...changes.map(changeSection), archivedSection(data?.archived)].filter(Boolean);
  const chart = orderSection(data?.order);
  // Without an `order` (an older server) the page is the list alone, as before.
  return [flowSection(data?.flow),
    chart ? el('div', { class: 'roadmap-layout' }, chart, el('div', { class: 'roadmap-list' }, list)) : null,
    ...(chart ? [] : list)].filter(Boolean);
}

let stopPolling = null;

registerView('roadmap', {
  title: 'Roadmap',
  render(container) {
    const status = el('p', { class: 'freshness', role: 'status' }, 'Loading…');
    const body = el('div', { class: 'roadmap' });
    container.append(pageHeading('Roadmap'), status, body);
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
