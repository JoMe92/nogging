// The Roadmap (design Decision 2): a flow line on top, then the open changes of OpenSpec with their
// progress, a "Ready now" line and the Beads that wait, a task list that expands to each task's Bead
// and its status, the done changes after them, and the recently archived changes. Beside the list, the
// chart of the order of work (console-flow-and-graph Decision 3), where the Product Owner moves a change
// (Decision 4): by dragging its handle onto a step or the gap between two steps, or through the "Move"
// menu on every item, which needs no drag. A target the browser already knows is forbidden is marked with
// its reason before the drop and is never sent; an allowed move runs the named action `ticket.roadmap`
// and the page reads the roadmap again when it ends. It reads /api/v1/roadmap, which the server answers
// from one refresher, every 60 seconds while the page is open; a browser causes no process. Every string
// from the answer, repository text included, goes in as text (dom.js).
import { newIdeaAction } from '../onboarding.js';
import { registerView } from '../router.js';
import { message } from '../messages.js';
import { el, clear } from '../dom.js';
import { badge, button, card, chip, emptyState, notice, pageHeading } from '../components.js';
import { orderTabs } from './order-tabs.js';
import { browserDeps, runAction } from '../actions.js';
import { PROGRESS_SCOPE, blockersOf, changeState, flowParts, frontierOf, plainText, progressOf, statusLabel, taskLine, ticketHref } from '../ticket-format.js';
import { readJson, freshnessText } from '../ticket-read.js';
import { planHref } from '../plan-reader.js';
import { createViewPoller } from '../view-poller.js';
import {
  createMover, moveChoices, moveContext, orderModel, orderText, rowFacts, targetCheck, targetLabel,
} from '../roadmap-order.js';
import { onSelectionChange, selectChange, selectedChange } from '../workspace-selection.js';

export const POLL_MS = 60_000;

const asArray = (value) => (Array.isArray(value) ? value : []);

const beadLink = (id) => el('a', { class: 'task-bead', href: ticketHref(id) }, plainText(String(id), 80));
const linkList = (ids) => ids.flatMap((id, i) => [i ? ', ' : null, beadLink(id)]);

/** The flow line on top (design Decision 9): tickets per stage, Beads closed in 7 days, the oldest work in progress. */
export function flowSection(flow) {
  const parts = flowParts(flow);
  if (!parts) return null;
  return card({ tag: 'section', class: 'roadmap-flow', 'aria-label': message('roadmap.flow') },
    el('p', { class: 'flow-line' },
      el('span', { class: 'flow-item' }, parts.closed),
      parts.stages.map((text) => el('span', { class: 'flow-item' }, text)),
      parts.oldest
        ? el('span', { class: 'flow-item' }, message('roadmap.oldest'), beadLink(parts.oldest.id), ` (${parts.oldest.text})`)
        : el('span', { class: 'flow-item' }, message('roadmap.noneInProgress'))));
}

/** One change's frontier: the counts, the "Ready now" line and each waiting Bead with what it waits for. */
function frontierBlock(change) {
  const frontier = change.state === 'done' ? null : frontierOf(change);
  if (!frontier) return null;
  return el('div', { class: 'roadmap-frontier' },
    el('p', { class: 'ticket-counts' }, frontier.counts.join(' · ')),
    el('p', { class: 'roadmap-ready' }, message('roadmap.readyNow'),
      frontier.ready.length ? linkList(frontier.ready) : message('roadmap.noReady')),
    frontier.waiting.length
      ? el('ul', { class: 'roadmap-waiting' }, frontier.waiting.map((entry) =>
        el('li', null, beadLink(entry.id), message('roadmap.waitsFor'), linkList(entry.blockers))))
      : null);
}

/** Why a task is not plainly closed or open: one line of text with the candidate Beads to inspect as links. */
export function taskNote(line) {
  if (!line.note) return null;
  return el('p', { class: line.unresolved ? 'task-note task-unresolved' : 'task-note' }, line.note,
    line.candidates.length
      ? [message('roadmap.inspect'), ...line.candidates.flatMap((id, i) => [i ? ', ' : null, el('a', { href: ticketHref(id) }, plainText(id, 80))])]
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
    taskNote(line),
    !line.done && blockersOf(task).length ? el('p', { class: 'ticket-counts' }, message('work.waitsFor'), linkList(blockersOf(task))) : null);
}

/** The words of a row's order facts: "Step 2 · waits on 1 · conflicts with 1". */
export function rowFactsText(facts) {
  if (!facts) return '';
  return [message('work.step', { number: facts.step }), facts.suggested ? message('roadmap.suggested') : null,
    facts.waits ? message('roadmap.waitsOn', { count: facts.waits }) : null,
    facts.conflicts ? message('roadmap.conflicts', { count: facts.conflicts }) : null,
    facts.warnings ? message(facts.warnings === 1 ? 'roadmap.warningOne' : 'roadmap.warnings', { count: facts.warnings }) : null].filter(Boolean).join(' · ');
}

/**
 * The selection control shared by a roadmap row and a chart item: a toggle button that says what it
 * does, and `aria-pressed` for what is chosen now. Selecting only changes what both views highlight.
 */
function selectButton(name, selection) {
  if (!selection) return null;
  const on = selection.selected === name;
  return button({ label: message(on ? 'roadmap.selected' : 'roadmap.select'), variant: 'quiet', class: 'select-change', 'aria-pressed': on ? 'true' : 'false',
    'aria-label': `${message(on ? 'roadmap.deselect' : 'roadmap.select')} ${name}`, 'data-change': name, on: { click: () => selection.onSelect(on ? null : name) } });
}

/**
 * One change as a compact row: name, state, its step and order facts, the select toggle, progress and
 * frontier; the summary, tickets and task list fold into "Details". With `selection` the row marks
 * whether it is the change both views have selected, and links to it in the graph.
 * @param {{selected: string | null, onSelect: Function, facts?: Function} | null} [selection]
 */
export function changeSection(change, index, selection = null) {
  const progress = progressOf(change);
  const tasks = asArray(change.tasks);
  const linked = asArray(change.linked_tickets);
  const heading = `change-${index}`;
  const name = plainText(String(change.name ?? ''), 120);
  const picked = Boolean(selection) && selection.selected === name;
  const facts = selection?.facts ? rowFactsText(selection.facts(name)) : '';
  const reader = planHref(name);
  const more = [
    reader ? el('p', { class: 'roadmap-plan-link' }, el('a', { href: reader, class: 'plan-read-link' }, message('plan.read'))) : null,
    change.summary ? el('p', { class: 'roadmap-summary' }, plainText(change.summary, 400)) : null,
    linked.length
      ? el('p', { class: 'ticket-counts' }, message('roadmap.tickets'), linked.flatMap((id, i) => [i ? ', ' : null, el('a', { href: ticketHref(id) }, plainText(String(id), 80))]))
      : null,
    tasks.length
      ? el('details', { class: 'roadmap-tasks' },
        el('summary', null, message('roadmap.tasksClosed', { count: progress.text })),
        el('ul', { class: 'task-list' }, tasks.map(taskRow)))
      : el('p', { class: 'group-empty' }, message('roadmap.noTask')),
  ];
  return card({ tag: 'section', class: picked ? 'roadmap-change roadmap-selected' : 'roadmap-change', 'aria-labelledby': heading,
    'aria-current': picked ? 'true' : null, 'data-change': name },
    el('h2', { id: heading, class: 'group-title' }, name,
      chip({ kind: 'status', value: change.state === 'done' ? 'closed' : 'open', text: changeState(change) }),
      picked ? chip({ kind: 'neutral', text: message('roadmap.selected') }) : null),
    facts || selection ? el('p', { class: 'roadmap-row-facts' }, facts ? el('span', { class: 'roadmap-row-order' }, facts) : null,
      selectButton(name, selection),
      selection ? el('a', { class: 'roadmap-graph-link', href: '#/graph', 'data-change': name, 'aria-label': message('roadmap.showGraph'),
        on: { click: () => selection.onSelect(name) } }, message('roadmap.showGraph')) : null) : null,
    el('p', { class: 'roadmap-progress' },
      el('progress', { class: 'progress', max: Math.max(progress.total, 1), value: progress.done, 'aria-label': message('roadmap.tasksClosed', { count: progress.text }) }),
      el('span', { class: 'progress-text' }, message('roadmap.tasksClosed', { count: progress.text })),
      progress.facts ? el('span', { class: 'progress-facts' }, progress.facts) : null),
    el('p', { class: 'progress-scope' }, PROGRESS_SCOPE),
    frontierBlock(change),
    el('details', { class: 'roadmap-more', open: picked }, el('summary', null, message('roadmap.details')), more));
}

function archivedSection(archived) {
  const list = asArray(archived);
  if (list.length === 0) return null;
  return card({ tag: 'section', class: 'roadmap-archived', 'aria-labelledby': 'roadmap-archived' },
    el('h2', { id: 'roadmap-archived', class: 'group-title' }, message('roadmap.archived'), badge(list.length)),
    el('ul', { class: 'archived-list' }, list.map((entry) =>
      el('li', null, el('span', { class: 'archived-name' }, plainText(String(entry.name ?? ''), 120)), ' ',
        el('time', { datetime: plainText(String(entry.date ?? ''), 20) }, plainText(String(entry.date ?? ''), 20)),
        archivedPlan(entry)))));
}

/** The reader's link of an archived change: its archived directory is `<date>-<name>`. */
function archivedPlan(entry) {
  const href = /^\d{4}-\d{2}-\d{2}$/.test(String(entry?.date)) ? planHref(`${entry.date}-${entry.name}`) : null;
  return href ? [' ', el('a', { href, class: 'plan-read-link' }, message('plan.read'))] : null;
}

/**
 * The "Move" control of one item: a disclosure with one button per target that changes the order, a
 * forbidden one disabled with its reason as text. While a move runs every item's control is a disabled
 * button, and the moving item's says what runs.
 * @param {{name: string}} item
 * @param {{context: object, onMove: Function, busy?: {change: string, text: string} | null}} controls
 */
export function moveMenu(item, controls) {
  if (!controls.context?.steps?.has(item.name)) return null;
  if (controls.busy) {
    const mine = controls.busy.change === item.name;
    return button({ label: message('roadmap.move'), variant: 'quiet', class: 'order-move-busy', disabled: true, busy: mine,
      busyLabel: controls.busy.text, 'aria-label': mine ? `${controls.busy.text} ${item.name}` : message('roadmap.waitRunning', { name: item.name }) });
  }
  const choices = moveChoices(controls.context, item.name);
  if (choices.length === 0) return null;
  return el('details', { class: 'order-move' },
    el('summary', { class: 'order-move-summary', 'aria-label': message('roadmap.moveTo', { name: item.name }) }, message('roadmap.move')),
    el('ul', { class: 'order-move-list', 'aria-label': message('roadmap.moveTo', { name: item.name }) }, choices.map((choice) => {
      const reasonId = `order-reason-${item.name}-${choice.placement}-${choice.step}`;
      return el('li', { class: 'order-move-choice' },
        // A forbidden choice stays focusable (aria-disabled, not disabled) so a keyboard user can try it and
        // hear the reason; the mover checks it again and says why, and nothing is sent.
        button({ label: choice.label, variant: 'quiet', class: choice.allowed ? 'order-move-button' : 'order-move-button order-move-forbidden',
          'aria-disabled': choice.allowed ? null : 'true',
          'data-placement': choice.placement, 'data-step': choice.step, 'aria-describedby': choice.allowed ? null : reasonId,
          on: { click: () => controls.onMove(item.name, choice.placement, choice.step) } }),
        choice.allowed ? null : el('p', { class: 'order-move-reason', id: reasonId }, message('roadmap.notAllowed', { reason: choice.reason })));
    })));
}

/** One change in the chart: its name and its marks as text, never by colour alone; with controls, its drag handle and "Move" menu. */
function orderItem(item, controls, selection) {
  const marks = item.marks.filter((mark) => mark.kind !== 'suggested');
  const picked = Boolean(selection) && selection.selected === item.name;
  return card({ tag: 'li', nested: true, class: picked ? 'order-item order-selected' : 'order-item', 'aria-current': picked ? 'true' : null,
    'data-change': item.name },
    el('p', { class: 'order-name' },
      controls && !controls.busy && controls.context?.steps?.has(item.name)
        ? el('span', { class: 'order-handle', 'data-change': item.name, 'aria-hidden': 'true', title: message('roadmap.drag', { name: item.name }) }, '⠿')
        : null,
      item.name,
      item.suggested ? chip({ kind: 'neutral', text: message('roadmap.suggested') }) : null),
    marks.length
      ? el('ul', { class: 'order-marks' }, marks.map((mark) => {
        const text = mark.kind === 'suggested' ? message('roadmap.legend.suggested')
          : mark.kind === 'waits' ? `${message('roadmap.legend.waits')} ${mark.text.replace(/^Waits on\s*/, '')}`
            : mark.kind === 'warning' ? `${message('roadmap.legend.warning')}: ${mark.text.replace(/^Warning:\s*/, '')}`
              : mark.kind === 'conflict' ? `${message('roadmap.legend.conflicts')} ${mark.text.replace(/^Conflicts with\s*/, '')}` : mark.text;
        return el('li', { class: `order-mark order-mark-${mark.kind}` }, text);
      }))
      : null,
    selection ? el('p', { class: 'order-select' }, selectButton(item.name, selection)) : null,
    controls ? moveMenu(item, controls) : null);
}

/** The legend of the chart: each term of the marks in words. */
function legendNode() {
  const entries = ['step', 'suggested', 'waits', 'warning', 'conflicts'];
  return el('details', { class: 'order-legend' },
    el('summary', null, message('work.legend')),
    el('dl', { class: 'order-legend-list' }, entries.flatMap((entry) => [el('dt', null, message(`roadmap.legend.${entry}`)), el('dd', null, message(`roadmap.legend.${entry}Text`))])));
}

/** The chart in sentences, for a reader who cannot see or point at it. */
function textAlternative(model) {
  const text = orderText(model);
  if (!text || text.steps.length === 0) return null;
  const localize = (line) => line
    .replace(/^Step (\d+):/, (_, number) => message('work.step', { number }) + ':')
    .replace(/, side by side\./, `, ${message('roadmap.sideBySide')}.`)
    .replace(/\(step (\d+)\):/, (_, number) => `(${message('work.step', { number })}):`)
    .replace(/Waits on /g, `${message('roadmap.waitingOnName')} `)
    .replace(/Conflicts with /g, `${message('roadmap.conflictsWithName')} `)
    .replace(/Warning: /g, `${message('roadmap.warningLabel')}: `);
  return el('details', { class: 'order-text' },
    el('summary', null, message('roadmap.textAlternative')),
    el('ol', { class: 'order-text-steps' }, text.steps.map((line) => el('li', null, localize(line)))),
    text.reasons.length ? el('ul', { class: 'order-text-reasons' }, text.reasons.map((line) => el('li', null, localize(line)))) : null);
}

/** A drop target's place for its reason, shown only while it is marked. */
const targetReason = () => el('p', { class: 'order-target-reason', 'aria-hidden': 'true' });

/** The gap before a step (or after the last one): a drop target for a new step, shown while a drag runs. */
function gapTarget(placement, step) {
  return el('li', { class: 'order-gap', 'data-drop': placement, 'data-step': step },
    el('span', { class: 'order-gap-label' }, targetLabel(placement, step)), targetReason());
}

/**
 * The chart of the order of work (design Decision 3): numbered steps in reading order, each with the
 * changes that run in parallel in it. Beside the list on a wide screen, a vertical list of steps
 * above it on a phone (the stylesheet decides). No date and no length. With `controls` (design
 * Decision 4) each step and each gap between steps is a drop target, every item has its drag handle
 * and its "Move" menu, and the outcome of the last move is a notice above the steps.
 * @param {any} order
 * @param {{context: object, onMove: Function, busy?: object | null, note?: {kind: string, text: string} | null} | null} [controls]
 * @param {{selected: string | null, onSelect: Function} | null} [selection] the change both views have selected
 */
export function orderSection(order, controls = null, selection = null) {
  const model = orderModel(order);
  if (!model) return null;
  const steps = model.steps.filter((step) => step.items.length);
  // The drop targets in reading order, as moveTargets() lists them: a gap before each step, the step, a gap after the last.
  const rows = [];
  for (const step of steps) {
    if (controls) rows.push(gapTarget('before', step.number));
    rows.push(el('li', { class: 'order-step', 'data-step': step.number, 'data-drop': controls ? 'join' : null },
      el('h3', { class: 'order-step-title' }, message('roadmap.step', { number: step.number })),
      el('ul', { class: 'order-items' }, step.items.map((item) => orderItem(item, controls, selection))),
      controls ? targetReason() : null));
  }
  if (controls && steps.length) rows.push(gapTarget('after', steps[steps.length - 1].number));
  return card({ tag: 'section', class: 'roadmap-order', 'aria-labelledby': 'roadmap-order' },
    el('h2', { id: 'roadmap-order', class: 'group-title' }, message('roadmap.ordering')),
    el('p', { class: 'order-note' }, message('roadmap.orderNote')),
    el('p', { class: 'order-authority' }, message('roadmap.authority')),
    legendNode(),
    controls?.note ? notice({ kind: controls.note.kind, class: 'order-outcome' }, el('p', null, controls.note.text)) : null,
    controls ? el('p', { class: 'order-drag-status', role: 'status', 'aria-live': 'polite' }) : null,
    model.empty
      ? el('p', { class: 'group-empty' }, message('roadmap.emptyOrder'))
      : el('ol', { class: 'order-steps' }, rows),
    model.empty ? null : textAlternative(model));
}

const hasClassName = (node, name) => (node.getAttribute('class') ?? '').split(/\s+/).includes(name);
function setClass(node, name, on) {
  const names = (node.getAttribute('class') ?? '').split(/\s+/).filter((entry) => entry && entry !== name);
  node.setAttribute('class', [...names, ...(on ? [name] : [])].join(' '));
}

/** Every element under `root` whose attribute `name` is set, in document order (works on any DOM). */
function withAttribute(root, attr) {
  const found = [];
  const visit = (node) => {
    if (typeof node?.getAttribute !== 'function') return;
    if (node.getAttribute(attr) !== null) found.push(node);
    for (const child of node.children ?? []) visit(child);
  };
  visit(root);
  return found;
}

/**
 * One drag of one change over the chart: `over(target)` marks a drop target before the drop (allowed,
 * or forbidden with its reason, from the evidence the browser holds) and clears the one before;
 * `drop()` moves when the marked target is allowed and only says why when it is not; `cancel()` ends it.
 * The verb checks the move again against the Beads of that moment.
 * @param {HTMLElement} chart the `.roadmap-order` section
 * @param {object} context moveContext() of the order shown
 * @param {string} change
 * @param {(change: string, placement: string, step: number) => void} onMove
 */
export function beginDrag(chart, context, change, onMove) {
  const targets = withAttribute(chart, 'data-drop');
  const status = withAttribute(chart, 'role').find((node) => hasClassName(node, 'order-drag-status')) ?? null;
  const steps = withAttribute(chart, 'class').filter((node) => hasClassName(node, 'order-steps'));
  const dragged = withAttribute(chart, 'data-change').filter((node) => hasClassName(node, 'order-item') && node.getAttribute('data-change') === change);
  for (const node of steps) setClass(node, 'order-dragging', true);
  for (const node of dragged) setClass(node, 'order-dragged', true);
  let current = null;
  const reasonOf = (node) => [...(node.children ?? [])]
    .find((child) => typeof child.getAttribute === 'function' && hasClassName(child, 'order-target-reason')) ?? null;
  const unmark = () => {
    if (!current) return;
    setClass(current.node, 'order-target-ok', false);
    setClass(current.node, 'order-target-forbidden', false);
    const reason = reasonOf(current.node);
    if (reason) reason.textContent = '';
    current = null;
  };
  const say = (text) => {
    if (status) status.textContent = text;
  };
  const end = () => {
    unmark();
    for (const node of [...steps, ...dragged]) {
      setClass(node, 'order-dragging', false);
      setClass(node, 'order-dragged', false);
    }
  };
  return {
    /** @param {HTMLElement | null} node a drop target of this chart, or null when the pointer is over none */
    over(node) {
      if (current?.node === node) return current.verdict;
      unmark();
      if (!node || !targets.includes(node)) {
        say('');
        return null;
      }
      const placement = node.getAttribute('data-drop');
      const step = Number(node.getAttribute('data-step'));
      const verdict = targetCheck(context, change, placement, step);
      const text = verdict.allowed ? message('roadmap.dropMove', { change, target: targetLabel(placement, step) })
        : verdict.code === 'unchanged' ? message('roadmap.alreadyThere', { change }) : message('roadmap.notAllowed', { reason: verdict.reason });
      setClass(node, verdict.allowed ? 'order-target-ok' : 'order-target-forbidden', true);
      const reason = reasonOf(node);
      if (reason) reason.textContent = text;
      say(text);
      current = { node, placement, step, verdict };
      return verdict;
    },
    drop() {
      const target = current;
      end();
      if (!target) {
        say('');
        return null;
      }
      say(target.verdict.allowed || target.verdict.code === 'unchanged' ? '' : message('roadmap.notMoved', { reason: target.verdict.reason }));
      if (target.verdict.allowed) onMove(change, target.placement, target.step);
      return target.verdict;
    },
    cancel() {
      end();
      say('');
    },
  };
}

/** The whole page for one answer of /api/v1/roadmap; `controls` makes the chart movable. */
export function roadmapNodes(data, controls = null, selection = null) {
  const changes = asArray(data?.changes);
  if (changes.length === 0 && asArray(data?.archived).length === 0) {
    return [emptyState({ title: message('work.roadmapEmpty'), text: message('work.emptyRoadmap'), action: newIdeaAction(), hint: 'nogg api roadmap' })];
  }
  const model = orderModel(data?.order);
  const picker = selection ? { ...selection, facts: (name) => rowFacts(model, name) } : null;
  const list = [...changes.map((change, index) => changeSection(change, index, picker)), archivedSection(data?.archived)].filter(Boolean);
  const chart = orderSection(data?.order, controls, selection);
  // Without an `order` (an older server) the page is the list alone, as before.
  return [flowSection(data?.flow),
    chart ? el('div', { class: 'roadmap-layout' }, chart, el('div', { class: 'roadmap-list' }, list)) : null,
    ...(chart ? [] : list)].filter(Boolean);
}

let stopPolling = null;

registerView('roadmap', {
  title: message('work.roadmap'),
  render(container) {
    const status = el('p', { class: 'freshness', role: 'status' }, message('work.loading'));
    const body = el('div', { class: 'roadmap' });
    container.append(pageHeading(message('more.order')), orderTabs('roadmap'), status, body);
    let closed = false;
    let good = null;
    let context = null;  // the order on the screen
    let drag = null;     // the drag under way; a read that arrives meanwhile is painted when it ends
    let pending = false;

    const paint = () => {
      if (closed || !good) return;
      if (drag) {
        pending = true;
        return;
      }
      pending = false;
      context = moveContext(good.data.order);
      // Keep the expanded task lists open across a refresh: note them by change name, then restore.
      const openOf = (selector) => new Set([...body.querySelectorAll('.roadmap-change')].filter((n) => n.querySelector(selector))
        .map((n) => n.getAttribute('data-change')));
      const more = openOf('.roadmap-more[open]');
      const tasks = openOf('.roadmap-tasks[open]');
      clear(body);
      body.append(...roadmapNodes(good.data, context ? { context, onMove: mover.move, busy: mover.state.moving, note: mover.state.note } : null,
        { selected: selectedChange(), onSelect: selectChange }));
      for (const section of body.querySelectorAll('.roadmap-change')) {
        const change = section.getAttribute('data-change');
        if (more.has(change)) section.querySelector('.roadmap-more')?.setAttribute('open', '');
        if (tasks.has(change)) section.querySelector('.roadmap-tasks')?.setAttribute('open', '');
      }
    };

    const show = (result) => {
      if (closed) return;
      const reply = result.body;
      if (result.failure || !reply.data) {
        // No data is "not available", never an empty roadmap.
        const errorMessage = result.failure ?? `${reply.error?.message ?? message('work.unavailable', { what: message('work.roadmap') })}.`;
        status.className = 'freshness freshness-stale';
        status.textContent = good ? `${freshnessText(good, Date.now(), 'roadmap')} · ${errorMessage}` : errorMessage;
        if (!good) {
          clear(body);
          body.appendChild(emptyState({ title: message('work.unavailable', { what: message('work.roadmap') }), text: `${message} ${message('work.retry')}`, hint: 'nogg api roadmap' }));
        }
        return;
      }
      good = reply;
      status.className = reply.stale ? 'freshness freshness-stale' : 'freshness';
      status.textContent = freshnessText(reply, Date.now(), 'roadmap');
      paint();
    };

    // One move at a time (design Decision 4): a target the browser knows is forbidden is only explained,
    // never sent; an allowed one runs `ticket.roadmap` with the plan version of the order shown, and the
    // roadmap is read again when it ends, so a `plan_changed` refusal shows the newer plan.
    const mover = createMover({
      shown: () => context,
      latest: () => (good ? moveContext(good.data.order) : null),
      run: (fields) => runAction({ name: 'ticket.roadmap', fields, confirm: false }, browserDeps()),
      show: paint,
      reread: () => poller.load({ fresh: true }),
      active: () => !closed,
    });

    // Drag and drop by pointer (mouse, pen or touch) on an item's handle; the "Move" menu is the path
    // without a drag. Escape or a cancelled pointer ends a drag without moving.
    const targetAt = (x, y) => document.elementFromPoint(x, y)?.closest?.('[data-drop]') ?? null;
    const finish = (how) => {
      if (!drag) return;
      const current = drag;
      drag = null;
      current[how]();
      if (pending) paint();
    };
    const listeners = {
      pointerdown: (event) => {
        const handle = event.target?.closest?.('.order-handle');
        if (!handle || mover.state.moving || drag || !context || (event.pointerType === 'mouse' && event.button !== 0)) return;
        const chart = handle.closest('.roadmap-order');
        if (!chart) return;
        event.preventDefault();
        handle.setPointerCapture?.(event.pointerId);
        drag = beginDrag(chart, context, handle.getAttribute('data-change'), mover.move);
      },
      pointermove: (event) => {
        if (drag) drag.over(targetAt(event.clientX, event.clientY));
      },
      pointerup: (event) => {
        if (!drag) return;
        drag.over(targetAt(event.clientX, event.clientY));
        finish('drop');
      },
      pointercancel: () => finish('cancel'),
    };
    for (const [type, listener] of Object.entries(listeners)) body.addEventListener(type, listener);
    const onKey = (event) => {
      if (event.key === 'Escape') finish('cancel');
    };
    document.addEventListener('keydown', onKey);

    // The graph shares the selection: choosing a change there marks it here, and the other way round.
    const unlisten = onSelectionChange(() => paint());

    const poller = createViewPoller({ read: () => readJson('/api/v1/roadmap'), apply: show, intervalMs: POLL_MS });
    poller.start();
    stopPolling = () => {
      closed = true;
      drag = null;
      unlisten();
      poller.stop();
      document.removeEventListener('keydown', onKey);
    };
  },
  leave() {
    stopPolling?.();
    stopPolling = null;
  },
});
