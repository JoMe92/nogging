// The review card of a Wartet row (console-chat-first-stage-2 TASK-CST-002, design Decisions 3 and 5).
// A ticket at stage `review` is judged on its row: each Bead's PR, state, CI and test proof (no line
// counts, the ticket read has none), Prüfen (the ticket's changes), Annehmen and Zurückgeben….
//
// Security: the card posts only `ticket.accept` and `ticket.reject`, with the ticket page's
// accept confirmation (acceptConfirmation) and bodies (acceptFields, rejectFields), so
// the allow-list of console/server/actions.js stays the only rule. Accept keeps its one confirmation
// (it signs nothing); a reject needs no dialog after its required note (TASK-SNC-010) and posts its note only,
// stays disabled until noteFacts passes, and reuses its idempotency key for the same note. There is
// no send-back, release or merge control: those start agents and stay on the ticket page. The merge
// hint only leaves a prefill for the orchestrator's composer (chat-prefill.js), which never sends.
// Every string goes in as text (dom.js).
import { el, clear } from './dom.js';
import { button, field, setBusy, setField, textarea } from './components.js';
import {
  acceptConfirmation, acceptFields, noteFacts, rejectFields, reviewProgress,
} from './ticket-review.js';
import { createKeys } from './ticket-create.js';
import { changesHref } from './diff-reader.js';
import { safePrUrl } from './ticket-results.js';
import { leavePrefill, mergeSuggestion } from './chat-prefill.js';
import { message as t } from './messages.js';

/** The only actions a review card ever posts. */
export const CARD_ACTIONS = Object.freeze(['ticket.accept', 'ticket.reject']);
const CARD_LIMIT = 20;
const PROVEN = t('review.proof.proven');

/** One Bead's evidence line: PR, state and CI, and its test-stage proof as "n of m proven". */
export function beadLine(bead) {
  const proven = bead.stages.filter((stage) => stage.status === PROVEN).length;
  const tests = bead.stages.length ? t('reviewCard.tests', { proven, total: bead.stages.length }) : t('review.noProof');
  const pr = bead.pr
    ? t('reviewCard.pr', { number: bead.pr.number, state: bead.pr.state || t('common.unknown'), ci: bead.pr.ci || t('common.unknown') })
    : t('review.noPr');
  return `${bead.id}: ${pr} · ${tests}`;
}

/** Where Prüfen goes: the first Bead's changes, or the ticket when no Bead is reported. */
export function checkHref(id, evidence) {
  const first = evidence?.beads?.[0]?.id;
  return (first && changesHref(id, first)) || `#/ticket/${encodeURIComponent(id)}`;
}

/**
 * One review card for one ticket. `update(read)` paints a review read `{state, ticket?, evidence?}`.
 * @param {{id: string, run: (request: object) => Promise<object>, randomUUID: () => string,
 *   reload?: () => void, leave?: (text: string) => string, go?: (hash: string) => void}} options
 */
export function createReviewCard({ id, run, randomUUID, reload = () => {}, leave = (text) => leavePrefill(text),
  go = (hash) => { globalThis.location.hash = hash; } }) {
  const node = el('section', { class: 'review-wait-card', 'data-review-card': id, 'aria-label': t('reviewCard.label', { id }) });
  const note = textarea({ rows: 3, name: 'note' });
  const noteField = field({ id: `review-card-note-${id.replace(/[^A-Za-z0-9_-]/g, '-')}`, label: t('ticket.reviewNote'), control: note, live: true });
  const counter = el('p', { class: 'field-count' });
  noteField.append(counter);
  const status = el('p', { class: 'inbox-note', role: 'status' });
  const keys = createKeys(randomUUID);
  let read = { state: 'loading' };
  let open = false;
  let busy = false;
  let rejected = false;

  const reject = button({ label: t('ticket.reject'), variant: 'danger', class: 'review-card-reject', 'data-action': 'ticket.reject' });
  const check = () => {
    const facts = noteFacts(note.value);
    counter.textContent = facts.count;
    setField(noteField, { problem: note.value ? facts.problem : '' });
    const off = busy || !facts.ready;
    reject.disabled = off;
    if (off) reject.setAttribute('disabled', ''); else reject.removeAttribute('disabled');
    return facts;
  };
  note.addEventListener('input', check);

  const act = async (target, request) => {
    if (busy || read.state !== 'ok') return null;
    busy = true;
    setBusy(target, true);
    let ended = null;
    try {
      ended = await run({ ...request, ticket: id });
    } catch {
      ended = { state: 'error', code: 'network' };
    } finally {
      busy = false;
      setBusy(target, false);
    }
    status.textContent = reviewProgress(ended, request?.name);
    return ended;
  };
  const accept = button({ label: t('ticket.accept'), variant: 'primary', class: 'review-card-accept', 'data-action': 'ticket.accept' });
  accept.addEventListener('click', async () => {
    const shown = read.ticket;
    const confirmation = acceptConfirmation(shown);
    const ended = await act(accept, { name: 'ticket.accept', fields: acceptFields(), title: confirmation.title, lines: confirmation.lines });
    if (ended && ended.state !== 'cancelled') reload();
  });
  reject.addEventListener('click', async () => {
    if (!check().ready) return;
    const fields = rejectFields(note.value);
    // TASK-SNC-010: the required note is the deliberate step; no native confirmation follows.
    const ended = await act(reject, { name: 'ticket.reject', fields, key: keys.keyFor(fields), confirm: false });
    if (ended?.state === 'done') {
      keys.done();
      rejected = true;
      note.value = '';
      open = false;
      paint();
    } else check();
    if (ended && ended.state !== 'cancelled') reload();
  });
  const opener = button({ label: t('reviewCard.giveBack'), variant: 'secondary', class: 'review-card-open',
    on: { click: () => { open = !open; paint(); if (open) note.focus?.(); } } });

  function paint() {
    clear(node);
    const ticket = read.ticket;
    node.append(el('h3', { class: 'review-wait-title' }, ticket?.title ? String(ticket.title).slice(0, 300) : id));
    if (read.state !== 'ok') {
      node.append(el('p', { class: 'detail-none' }, t(read.state === 'failed' ? 'waiting.evidenceFailed' : 'waiting.evidenceLoading')));
      return;
    }
    const beads = read.evidence.beads;
    node.append(beads.length
      ? el('ul', { class: 'review-wait-beads' }, ...beads.map((bead) => el('li', { 'data-bead': bead.id }, beadLine(bead))))
      : el('p', { class: 'review-gap' }, t('review.noScopedEvidence')));
    node.append(el('div', { class: 'review-wait-actions' },
      el('a', { class: 'ds-btn ds-btn-secondary review-card-check', href: checkHref(id, read.evidence) }, t('reviewCard.check')),
      rejected ? null : accept, rejected ? null : opener));
    if (open && !rejected) {
      node.append(noteField, el('p', { class: 'plan-offer' }, reject));
      check();
    }
    node.append(status);
    if (rejected) node.append(el('p', null, el('a', { class: 'review-card-ticket', href: `#/ticket/${encodeURIComponent(id)}` }, t('reviewCard.onTicket'))));
    const withPr = beads.find((bead) => bead.pr);
    if (withPr && !rejected) {
      const number = withPr.pr.number;
      const url = safePrUrl(withPr.pr.url, ticket?.results?.pr_host, number);
      const ask = button({ label: t('reviewCard.askOrchestrator'), variant: 'quiet', class: 'review-card-ask',
        on: { click: () => { leave(mergeSuggestion(number, id)); go('#/chat'); } } });
      node.append(el('p', { class: 'ds-hint review-wait-merge' }, t('reviewCard.mergePrefix'), ' ',
        url ? el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, t('reviewCard.mergeOnGithub', { number }))
          : t('reviewCard.mergeOnGithub', { number }),
        t('reviewCard.mergeOr'), ' ', ask));
    }
  }

  paint();
  return {
    node,
    update(next) {
      read = next && typeof next === 'object' ? next : { state: 'failed' };
      if (read.state === 'ok' && read.ticket?.stage === 'review') rejected = false;
      paint();
    },
  };
}

/** The cards of this page, one per ticket, kept across repaints so a typed note survives. */
export function createReviewSlots({ run, randomUUID, reload = () => {}, leave, go }) {
  const slots = new Map();
  return {
    nodeFor(id, read) {
      let card = slots.get(id);
      if (!card) {
        if (slots.size >= CARD_LIMIT) slots.delete(slots.keys().next().value);
        card = createReviewCard({ id, run, randomUUID, reload: () => reload(id), leave, go });
        slots.set(id, card);
      }
      card.update(read);
      return card.node;
    },
    size: () => slots.size,
  };
}
