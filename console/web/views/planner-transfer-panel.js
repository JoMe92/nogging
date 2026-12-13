// Hand one reviewed brief to the formal planner (console-product-workspace TASK-NCW-020, design §2
// and §5). It sits below the Plan pane: the exact text that will leave the private chat, what
// still blocks it, an explicit consent and one Hand over button. Each hand-over is a receipt
// whose state the owner can follow: the ticket and planner it reached, the owner of a held planning
// lock, or a lost answer, each with the retry that reuses the same receipt. The manual ticket
// flow (Board → Hand to a planner) stays where it is.
import { el, clear } from '../dom.js';
import { button, notice, panel } from '../components.js';

export const CONSENT_TEXT = 'I reviewed this exact brief. It may leave the private chat as one ticket for the formal planner.';

/** One plain sentence for a receipt's state, and whether a retry is offered. */
export function transferStatus(t) {
  const ticket = t.ticket ? `ticket ${t.ticket}` : 'its ticket';
  switch (t.state) {
    case 'planning':
      return { text: t.session ? `Planner ${t.session} is planning ${ticket}.` : `A planner is working on ${ticket}.`, retry: false };
    case 'waiting_for_lock':
      return { text: `${ticket[0].toUpperCase()}${ticket.slice(1)} is recorded. ${t.lock_owner ? `Planner ${t.lock_owner}` : 'Another planner'} holds the planning lock; retry once it is free. Nothing is taken from it.`, retry: true };
    case 'not_started':
      if (!t.ticket) return { text: `The hand-over did not reach the planner yet${t.message ? `: ${t.message}` : ''}. Retry to send it; a retry never makes a second ticket.`, retry: true };
      return { text: `${ticket[0].toUpperCase()}${ticket.slice(1)} is recorded, but no planner started${t.message ? `: ${t.message}` : ''}. Retry to start it.`, retry: true };
    case 'unknown':
      return { text: 'The answer was lost, so it is not known whether the hand-over happened. Retry to reconcile it; a retry never makes a second ticket.', retry: true };
    case 'requested':
      return { text: 'The hand-over is recorded and has not reached the planner yet. Retry to send it.', retry: true };
    default:
      return { text: `The hand-over was refused${t.message ? `: ${t.message}` : ''}. Review a fresh preview before trying again.`, retry: false };
  }
}

/** The panel body for one preview and its receipts. */
export function transferNodes(state, on) {
  const p = state.preview;
  const nodes = [el('p', { class: 'planner-note' }, 'Only the text below leaves this draft. Your chat, attachments and history stay private.')];
  if (state.problem) nodes.push(notice({ kind: 'warning', title: 'Not handed over' }, el('p', null, state.problem)));
  if (p) {
    nodes.push(el('pre', { class: 'planner-text', 'aria-label': 'Brief to share' }, p.shared_text || '(nothing to share yet)'));
    if (p.warnings.length || p.unresolved_questions.length) {
      nodes.push(notice({ kind: 'warning', title: 'Resolve before handing over' },
        el('ul', null, ...[...p.warnings, ...p.unresolved_questions.map((q) => `Open question: ${q}`)].map((item) => el('li', null, item)))));
    }
    const consent = el('input', { type: 'checkbox', id: 'planner-transfer-consent', checked: state.consent === true,
      disabled: p.blocked, on: { change: (event) => on.consent(event.target.checked) } });
    nodes.push(el('label', { class: 'planner-transfer-consent', for: 'planner-transfer-consent' }, consent, el('span', null, CONSENT_TEXT)),
      el('div', { class: 'ds-actions' }, button({ label: 'Hand over to the planner', variant: 'primary',
        disabled: p.blocked || state.consent !== true || state.busy, on: { click: () => on.transfer() } })));
  }
  if (state.transfers.length) {
    nodes.push(el('ul', { class: 'planner-transfer-receipts', 'aria-label': 'Hand-overs' }, ...state.transfers.map((t) => {
      const status = transferStatus(t);
      return el('li', { 'data-state': t.state }, el('p', { role: 'status' }, status.text),
        t.ticket && t.state === 'planning'
          ? el('a', { class: 'planner-transfer-progress', href: `#/ticket/${encodeURIComponent(t.ticket)}` },
            'Review task mapping and worker base') : null,
        status.retry ? button({ label: 'Retry this hand-over', disabled: state.busy, on: { click: () => on.retry(t.receipt) } }) : null);
    })));
  }
  return nodes;
}

/** Mount the panel into `host`; `api` is plannerClient's. */
export function mountTransfer(host, { api, draftId, randomUUID = () => globalThis.crypto.randomUUID() }) {
  const root = el('div', { class: 'planner-transfer' });
  host.appendChild(root);
  const state = { preview: null, project: null, transfers: [], consent: false, busy: false, problem: null, closed: false, request: randomUUID() };
  const paint = () => { if (!state.closed) { clear(root); root.appendChild(panel({ title: 'Hand over to formal planning' }, ...transferNodes(state, on))); } };
  const reload = async () => {
    const result = await api.transferPreview(draftId);
    state.problem = result.ok ? null : result.text;
    if (result.ok) Object.assign(state, { preview: result.body.preview, project: result.body.project, transfers: result.body.transfers });
    paint();
  };
  const settle = async (result) => {
    state.busy = false;
    state.problem = result.ok ? null : result.text;
    // A refusal against a stale preview needs the fresh one, and a fresh confirmation.
    if (!result.ok && ['digest_mismatch', 'target_mismatch', 'scope_blocked'].includes(result.code)) state.consent = false;
    await reload();
  };
  const on = {
    consent(value) { state.consent = value; paint(); },
    async transfer() {
      state.busy = true; paint();
      const result = await api.transfer(draftId, { request: state.request, digest: state.preview.digest, project: state.project,
        target: 'new', consent: state.consent === true });
      // A recorded hand-over spends this request id; a lost one keeps it, so pressing again reconciles.
      if (result.ok) Object.assign(state, { request: randomUUID(), consent: false });
      await settle(result);
    },
    async retry(receipt) { state.busy = true; paint(); await settle(await api.retryTransfer(draftId, receipt)); },
  };
  reload();
  return { refresh: reload, leave() { state.closed = true; } };
}
