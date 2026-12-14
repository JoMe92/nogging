// The execution queue's pure model (console-product-workspace §6): the `queue` of /api/v1/roadmap
// becomes four groups (running, eligible, waiting, not released) with one reason and next action per
// item, the preview of the roadmap revision to adopt, the read-only preview of what nogg would select,
// and the moves an owner may make among the eligible peers of one adopted step: by drag, by the Move
// menu or by the keyboard. A move is checked here before it is sent, applied optimistically while it
// runs, and nogg's own check under the roadmap lock (`nogg ticket queue`) stays the authority. No DOM:
// views/queue.js draws it. Every string is plain text.
import { plainText } from './ticket-format.js';
import { message } from './messages.js';

export const GROUP_LABELS = Object.freeze({
  running: message('queue.groupRunning'), eligible: message('queue.groupEligible'), waiting: message('queue.groupWaiting'), unreleased: message('queue.groupUnreleased'),
});
export const ORDER_NOTE = message('queue.orderNote');

const asArray = (value) => (Array.isArray(value) ? value : []);
const name = (value) => plainText(String(value ?? ''), 120);
const whole = (value) => (Number.isInteger(value) && value >= 0 ? value : null);

/**
 * The model of one `queue`, or null when the answer has none (an older server, or the queue alone
 * could not be read).
 * @param {any} queue
 */
export function queueModel(queue) {
  if (!queue || typeof queue !== 'object' || !Array.isArray(queue.groups)) return null;
  const groups = Object.keys(GROUP_LABELS).map((group) => {
    const found = queue.groups.find((entry) => entry?.group === group);
    return {
      group,
      label: GROUP_LABELS[group],
      items: asArray(found?.items).filter((item) => item && typeof item === 'object').map((item) => ({
        change: name(item.change),
        step: whole(item.step),
        priority: whole(item.priority),
        ticket: item.ticket ? plainText(String(item.ticket), 80) : null,
        ready: whole(item.ready) ?? 0,
        code: item.why ? plainText(String(item.why.code ?? ''), 40) : null,
        reason: item.why ? plainText(String(item.why.reason ?? ''), 400) : '',
        action: item.why ? plainText(String(item.why.action ?? ''), 200) : '',
      })),
    };
  });
  const revision = queue.revision && typeof queue.revision === 'object' ? queue.revision : {};
  return {
    version: whole(queue.version) ?? 0,
    groups,
    next: queue.next ? name(queue.next) : null,
    explanation: plainText(String(queue.explanation ?? ''), 600),
    capacity: { live: whole(queue.capacity?.live_leads) ?? 0, max: whole(queue.capacity?.max_leads) ?? 0 },
    revision: {
      adopted: revision.adopted ? { roadmapVersion: whole(revision.adopted.roadmap_version) ?? 0 } : null,
      roadmapVersion: whole(revision.roadmap_version) ?? 0,
      current: revision.current === true,
      diff: asArray(revision.diff).filter((d) => d && typeof d === 'object')
        .map((d) => ({ change: name(d.change), adopted: whole(d.adopted), proposed: whole(d.proposed) })),
    },
  };
}

/** The eligible changes of one adopted step, in queue order. */
export function peersOf(model, change) {
  const eligible = model?.groups.find((group) => group.group === 'eligible')?.items ?? [];
  const mine = eligible.find((item) => item.change === change);
  return mine ? eligible.filter((item) => item.step === mine.step).map((item) => item.change) : [];
}

/** The lines of the revision preview: what adopting the roadmap's latest order changes, one line each. */
export function revisionLines(model) {
  if (!model) return [];
  return model.revision.diff.map(({ change, adopted, proposed }) => {
    if (adopted === null) return `${change}: joins the queue in step ${proposed}`;
    if (proposed === null) return `${change}: leaves the queue (no longer open)`;
    return `${change}: step ${adopted} becomes step ${proposed}`;
  });
}

/** Whether the owner can adopt a revision now, and the fields that would be sent. */
export function adoption(model) {
  if (!model || model.revision.current) return null;
  return { op: 'adopt', version: model.version, roadmap_version: model.revision.roadmapVersion };
}

/**
 * The read-only selection preview: in which order nogg would start the eligible work, and the launch
 * constraint, as sentences. Nothing here starts anything.
 */
export function selectionPreview(model) {
  if (!model) return [];
  const eligible = model.groups.find((group) => group.group === 'eligible')?.items ?? [];
  const free = Math.max(0, model.capacity.max - model.capacity.live);
  const lines = eligible.slice(0, 5).map((item, index) => `${index + 1}. ${item.change} (${message('queue.step', { step: item.step })}`
    + `${item.priority !== null ? `, P${item.priority}` : ''}${index < free ? message('queue.wouldStart') : message('queue.waitSlot')})`);
  lines.push(free ? message('queue.slotsFree', { free, max: model.capacity.max }) : message('queue.slotsUsed', { max: model.capacity.max }));
  return lines;
}

/**
 * The check of one move before anything is sent: `{allowed: true, fields}` or `{allowed: false, reason}`.
 * The blocked path names why: work that is not eligible, another adopted step or a move that changes nothing.
 * @param {ReturnType<typeof queueModel>} model
 * @param {string} change
 * @param {'top' | 'before' | 'after'} position
 * @param {string | null} other
 */
export function moveCheck(model, change, position, other = null) {
  const all = model?.groups.flatMap((group) => group.items) ?? [];
  for (const target of [change, other].filter(Boolean)) {
    const item = all.find((entry) => entry.change === target);
    if (!item) return { allowed: false, reason: `${target} is not in the queue shown; read it again.` };
    if (model.groups.find((group) => group.items.includes(item)).group !== 'eligible') {
      return { allowed: false, reason: `${target} cannot be ordered: ${item.reason || 'it is not eligible'}.` };
    }
  }
  const peers = peersOf(model, change);
  if (other && !peers.includes(other)) {
    return { allowed: false, reason: `${other} is in another adopted step; change the roadmap order instead.` };
  }
  const moved = peers.filter((peer) => peer !== change);
  moved.splice(position === 'top' ? 0 : moved.indexOf(other) + (position === 'after' ? 1 : 0), 0, change);
  if (moved.every((peer, index) => peer === peers[index])) return { allowed: false, reason: `${change} already is there.`, unchanged: true };
  return { allowed: true, fields: { op: 'move', change, position, ...(other ? { other } : {}), version: model.version }, peers: moved };
}

/** The Move menu of one change: every place among its peers, each with its check; a place that changes nothing is left out. */
export function moveChoices(model, change) {
  const peers = peersOf(model, change);
  const choices = [{ position: 'top', other: null, label: message('queue.moveTop') },
    ...peers.filter((peer) => peer !== change).flatMap((peer) => [
      { position: 'before', other: peer, label: message('queue.moveBefore', { change: peer }) },
      { position: 'after', other: peer, label: message('queue.moveAfter', { change: peer }) }])];
  return choices.map((choice) => ({ ...choice, ...moveCheck(model, change, choice.position, choice.other) }))
    .filter((choice) => !choice.unchanged);
}

/**
 * The move one key asks for on a focused eligible item, `{position, other}` or null: Alt+ArrowUp before
 * its upper peer, Alt+ArrowDown after its lower one, Alt+Home to the top of its step.
 */
export function keyboardMove(model, change, key) {
  const peers = peersOf(model, change);
  const index = peers.indexOf(change);
  if (index < 0) return null;
  if (key === 'ArrowUp' && index > 0) return { position: 'before', other: peers[index - 1] };
  if (key === 'ArrowDown' && index < peers.length - 1) return { position: 'after', other: peers[index + 1] };
  if (key === 'Home' && index > 0) return { position: 'top', other: null };
  return null;
}

/** The model with one allowed move applied, shown while it runs (an optimistic view of the eligible group). */
export function optimistic(model, verdict) {
  if (!model || !verdict?.allowed) return model;
  const eligible = model.groups.find((group) => group.group === 'eligible');
  const mine = eligible.items.find((item) => item.change === verdict.fields.change);
  const placed = verdict.peers.map((peer) => eligible.items.find((item) => item.change === peer));
  const items = eligible.items.map((item) => (item.step === mine.step ? placed.shift() : item));
  return { ...model, groups: model.groups.map((group) => (group === eligible ? { ...group, items } : group)) };
}

/**
 * The outcome of one ended queue write as a notice: `{kind, text}`, or null when nothing ended. Every
 * ended write reads the roadmap again, so a refusal replaces the optimistic order with the real one.
 * @param {any} action the ended action of runAction(), or its error
 */
export function queueOutcome(action) {
  if (!action || action.state === 'cancelled') return null;
  const sourceMessage = plainText(String(action.message ?? ''), 500);
  if (action.state === 'done') return { kind: 'success', text: sourceMessage ? `${sourceMessage[0].toUpperCase()}${sourceMessage.slice(1)}.` : message('queue.saved') };
  if (action.code === 'queue_changed') return { kind: 'warning', text: message('queue.changed') };
  if (action.code === 'plan_changed') return { kind: 'warning', text: message('queue.planChanged') };
  if (action.code === 'unchanged') return { kind: 'info', text: message('queue.nothingChange') };
  if (action.state === 'refused') return { kind: 'warning', text: sourceMessage ? `${message('queue.notSaved')} ${sourceMessage}` : message('queue.notSaved') };
  return { kind: 'danger', text: `${message('queue.writeFailed')}${sourceMessage ? `: ${sourceMessage}` : ''}.` };
}

/**
 * One queue write at a time, apart from the page so it can be tested. `shown()` is the model on the
 * screen; `run(fields)` runs `ticket.queue`; `show()` repaints; `reread()` reads the roadmap again.
 * A move is checked against the model shown and sent with its version; the page shows it applied
 * while it runs (`state.pending`) and reads again however it ends.
 */
export function createQueueWriter({ shown, run, show, reread, active = () => true }) {
  const state = { busy: false, pending: null, note: null };
  async function send(fields, verdict = null) {
    if (!active() || state.busy) return null;
    state.busy = true;
    state.pending = verdict;
    state.note = null;
    show();
    let ended;
    try {
      ended = await run(fields);
    } catch {
      ended = { state: 'error', code: 'unreachable', message: 'the Console could not be reached' };
    } finally {
      state.busy = false;
      state.pending = null;
    }
    if (!active()) return fields;
    state.note = queueOutcome(ended);
    show();
    await reread();
    return fields;
  }
  return {
    state,
    move(change, position, other = null) {
      const verdict = moveCheck(shown(), change, position, other);
      if (!verdict.allowed) {
        state.note = verdict.unchanged ? null : { kind: 'warning', text: message('queue.notMoved', { reason: verdict.reason }) };
        show();
        return Promise.resolve(null);
      }
      return send(verdict.fields, verdict);
    },
    adopt() {
      const fields = adoption(shown());
      return fields ? send(fields) : Promise.resolve(null);
    },
  };
}
