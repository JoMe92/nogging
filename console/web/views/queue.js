// The Queue (console-product-workspace §6): what runs, what may start next and why the rest waits, in
// four groups with one explanation on top. The owner previews and confirms the adoption of a roadmap
// revision, and orders eligible work among the peers of one adopted step: by dragging an item's handle
// onto a peer, through the Move menu (the path without a drag, for a phone), or with Alt+ArrowUp,
// Alt+ArrowDown and Alt+Home on a focused item. A move the browser knows is blocked is explained and
// never sent; an allowed one is shown applied while `ticket.queue` runs, and the page reads the roadmap
// again when it ends. The selection preview only reads. It polls /api/v1/roadmap, which the server
// answers from one refresher, every 60 seconds while the page is open. Every string goes in as text.
import { registerView } from '../router.js';
import { message } from '../messages.js';
import { el, clear } from '../dom.js';
import { button, card, emptyState, notice, pageHeading } from '../components.js';
import { browserDeps, runAction } from '../actions.js';
import { readJson, freshnessText } from '../ticket-read.js';
import { createViewPoller } from '../view-poller.js';
import { ticketHref } from '../ticket-format.js';
import {
  ORDER_NOTE, createQueueWriter, keyboardMove, moveChoices, optimistic, queueModel, revisionLines, selectionPreview,
} from '../queue-model.js';

export const POLL_MS = 60_000;

/** The revision panel: the adopted roadmap version, or the preview of the latest one with its confirmation. */
function revisionPanel(model, { onAdopt, busy }) {
  const { revision } = model;
  if (revision.current) {
    return card({ tag: 'section', class: 'queue-revision', 'aria-label': message('queue.revision') },
      el('p', null, message('queue.latestVersion', { version: revision.adopted.roadmapVersion })));
  }
  const lines = revisionLines(model);
  return card({ tag: 'section', class: 'queue-revision queue-revision-pending', 'aria-label': message('queue.revision') },
    el('p', null, revision.adopted
      ? message('queue.diffVersion', { adopted: revision.adopted.roadmapVersion, latest: revision.roadmapVersion })
      : message('queue.noAdoptedVersion')),
    lines.length ? el('ul', { class: 'queue-diff' }, lines.map((text) => el('li', null, text))) : null,
    onAdopt ? button({ label: message('queue.adopt', { version: revision.roadmapVersion }), variant: 'primary', class: 'queue-adopt',
      disabled: busy, on: { click: () => onAdopt(lines) } }) : null);
}

/** One item: its change, step and priority, and for waiting work the reason and the next action. */
function itemNode(item, group, { onMove, busy, model }) {
  const movable = group === 'eligible' && onMove;
  const facts = [item.step !== null ? message('queue.step', { step: item.step }) : null, item.priority !== null ? `P${item.priority}` : null,
    group === 'eligible' ? message('queue.ready', { count: item.ready }) : null].filter(Boolean).join(' · ');
  const menu = movable ? moveMenu(model, item.change, onMove, busy) : null;
  return el('li', {
    class: `queue-item queue-${group}`, 'data-change': item.change, 'data-step': item.step === null ? '' : String(item.step),
    ...(movable ? { tabindex: '0', 'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown Alt+Home',
      'aria-description': message('queue.keyboardMove') } : {}),
  },
  movable ? el('span', { class: 'queue-handle', 'data-change': item.change, 'aria-hidden': 'true', title: message('queue.drag') }, '⠿') : null,
  el('span', { class: 'queue-name' }, item.ticket ? el('a', { href: ticketHref(item.ticket) }, item.change) : item.change),
  facts ? el('span', { class: 'queue-facts' }, ` (${facts})`) : null,
  item.reason ? el('p', { class: 'queue-reason' }, `${group === 'running' ? '' : message('queue.reason')}${item.reason}.`,
    item.action ? `${message('queue.next')}${item.action}.` : '') : null,
  menu);
}

/** The Move menu: every place among the peers; a blocked one is listed with its reason and cannot be chosen. */
export function moveMenu(model, change, onMove, busy) {
  const choices = moveChoices(model, change);
  if (!choices.length) return null;
  const select = el('select', { class: 'queue-move', 'aria-label': message('queue.moveLabel', { change }), disabled: busy },
    el('option', { value: '' }, message('queue.moveOption')),
    choices.map((choice, index) => el('option', { value: String(index), disabled: !choice.allowed },
      choice.allowed ? choice.label : `${choice.label} (blocked: ${choice.reason})`)));
  select.addEventListener('change', () => {
    const choice = choices[Number(select.value)];
    if (choice?.allowed) onMove(change, choice.position, choice.other);
  });
  return select;
}

/**
 * The nodes of the Queue for one model: the explanation, the revision, the read-only selection preview
 * and the four groups. `ctx` holds the handlers (`onMove`, `onAdopt`), `busy` and the last `note`.
 * @param {ReturnType<typeof queueModel>} model
 */
export function queueNodes(model, ctx = {}) {
  if (!model) {
    return [emptyState({ title: message('work.unavailable', { what: message('work.queue') }), text: message('work.noQueue'), hint: 'nogg api roadmap' })];
  }
  const full = { ...ctx, model };
  return [
    notice({ kind: 'info', class: 'queue-explanation', title: message('queue.nextStep') }, el('p', null, model.explanation)),
    ctx.note ? notice({ kind: ctx.note.kind, class: 'queue-note' }, el('p', null, ctx.note.text)) : null,
    revisionPanel(model, full),
    card({ tag: 'section', class: 'queue-preview', 'aria-label': message('queue.selection') },
      el('h2', null, message('queue.previewTitle')),
      el('p', { class: 'queue-hint' }, message('queue.previewOnly')),
      el('ul', null, selectionPreview(model).map((text) => el('li', null, text)))),
    el('p', { class: 'queue-hint' }, ORDER_NOTE),
    ...model.groups.map((group) => el('section', { class: `queue-group queue-group-${group.group}`, 'aria-label': group.label },
      el('h2', null, `${group.label} (${group.items.length})`),
      group.items.length
        ? el('ol', { class: 'queue-list' }, group.items.map((item) => itemNode(item, group.group, full)))
        : el('p', { class: 'queue-hint' }, message('queue.nothing')))),
  ].filter(Boolean);
}

/**
 * The drop of one drag: the eligible peer under the pointer and whether the pointer is in its upper
 * half, as a move, or null. Pure enough to test with the fake DOM.
 */
export function dropMove(model, change, target, clientY) {
  const other = target?.getAttribute?.('data-change');
  const classes = String(target?.getAttribute?.('class') ?? '').split(/\s+/);
  if (!other || other === change || !classes.includes('queue-eligible')) return null;
  const box = target.getBoundingClientRect?.() ?? { top: 0, height: 0 };
  return { position: clientY < box.top + box.height / 2 ? 'before' : 'after', other };
}

let stopPolling = null;

registerView('queue', {
  render(container) {
    stopPolling?.();
    const status = el('p', { class: 'freshness', role: 'status' }, message('work.loading'));
    const body = el('div', { class: 'queue' });
    container.append(pageHeading(message('work.queue'), { actions: [el('a', { href: '#/roadmap', class: 'ds-btn ds-btn-quiet' }, message('queue.openRoadmap')),
      el('a', { href: '#/automation', class: 'ds-btn ds-btn-quiet' }, message('queue.automation'))] }),
      status, body);
    let closed = false;
    let good = null;
    let dragging = null;
    const shown = () => (good ? queueModel(good.data.queue) : null);
    const paint = () => {
      if (closed || !good) return;
      const focused = document.activeElement?.getAttribute?.('data-change');
      const model = optimistic(shown(), writer.state.pending);
      clear(body);
      body.append(...queueNodes(model, {
        onMove: writer.move, onAdopt: adopt, busy: writer.state.busy, note: writer.state.note,
      }));
      // Keep the keyboard on the item that moved: focus it again by name after the repaint.
      if (focused) [...body.querySelectorAll('.queue-item')].find((node) => node.getAttribute('data-change') === focused)?.focus?.();
    };
    const show = (result) => {
      if (closed) return;
      if (result.failure || !result.body.data) {
        const errorMessage = result.failure ?? `${result.body.error?.message ?? message('work.noQueue')}`;
        status.className = 'freshness freshness-stale';
        status.textContent = good ? `${freshnessText(good, Date.now(), 'queue')} · ${errorMessage}` : errorMessage;
        if (!good) {
          clear(body);
          body.appendChild(emptyState({ title: message('queue.unavailable'), text: `${errorMessage} ${message('work.retry')}`, hint: 'nogg api roadmap' }));
        }
        return;
      }
      good = result.body;
      status.className = good.stale ? 'freshness freshness-stale' : 'freshness';
      status.textContent = freshnessText(good, Date.now(), 'queue');
      paint();
    };
    const writer = createQueueWriter({
      shown,
      run: (fields) => runAction({ name: 'ticket.queue', fields, confirm: false }, browserDeps()),
      show: paint,
      reread: () => poller.load({ fresh: true }),
      active: () => !closed,
    });
    // Adopting changes what may start, so it asks first, with the preview's lines.
    const adopt = (lines) => {
      if (!globalThis.confirm([message('queue.adoptConfirm'), '', ...lines].join('\n'))) return;
      writer.adopt();
    };
    const listeners = {
      keydown: (event) => {
        const item = event.target?.closest?.('.queue-eligible');
        if (!item || !event.altKey || writer.state.busy) return;
        const change = item.getAttribute('data-change');
        const request = keyboardMove(shown(), change, event.key);
        if (!request) return;
        event.preventDefault();
        writer.move(change, request.position, request.other);
      },
      pointerdown: (event) => {
        const handle = event.target?.closest?.('.queue-handle');
        if (!handle || writer.state.busy || (event.pointerType === 'mouse' && event.button !== 0)) return;
        event.preventDefault();
        handle.setPointerCapture?.(event.pointerId);
        dragging = handle.getAttribute('data-change');
      },
      pointerup: (event) => {
        if (!dragging) return;
        const change = dragging;
        dragging = null;
        const target = document.elementFromPoint(event.clientX, event.clientY)?.closest?.('.queue-item');
        const drop = dropMove(shown(), change, target, event.clientY);
        if (drop) writer.move(change, drop.position, drop.other);
      },
      pointercancel: () => {
        dragging = null;
      },
    };
    for (const [type, listener] of Object.entries(listeners)) body.addEventListener(type, listener);
    const poller = createViewPoller({ read: () => readJson('/api/v1/roadmap'), apply: show, intervalMs: POLL_MS });
    poller.start();
    stopPolling = () => {
      closed = true;
      poller.stop();
    };
  },
  leave() {
    stopPolling?.();
    stopPolling = null;
  },
});
