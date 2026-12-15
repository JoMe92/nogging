// Progress at a glance on a Board card (console-agentic-ux Decision 5), as a pure model: from reads
// the Console already makes, a human ticket's tasks done of total for its linked change (the
// roadmap read), whether a Lead of that change runs now (the sessions read) and the CI state of the
// open pull requests of the change's Beads (the delivery read). A read that is missing or failed
// is null and leaves its badge out: nothing is guessed. No DOM and no read here.

const asArray = (value) => (Array.isArray(value) ? value : []);
const text = (value) => (typeof value === 'string' ? value : '');
const CI_ORDER = Object.freeze(['failing', 'pending', 'passing', 'none']);

/** The change a ticket belongs to: its own `change` or its plan's. */
function changeOf(ticket) {
  return text(ticket?.change) || text(ticket?.plan?.change) || null;
}

/** tasks done/total per change and per linked ticket, or null without a roadmap. */
function roadmapIndex(roadmap) {
  if (!roadmap || !Array.isArray(roadmap.changes)) return null;
  const byChange = new Map();
  const byTicket = new Map();
  for (const change of roadmap.changes) {
    const done = Number(change?.tasks_done);
    const total = Number(change?.tasks_total);
    if (!text(change?.name) || !Number.isInteger(done) || !Number.isInteger(total) || total <= 0) continue;
    const entry = { done, total };
    byChange.set(change.name, entry);
    for (const id of asArray(change.linked_tickets)) if (text(id)) byTicket.set(id, entry);
  }
  return { byChange, byTicket };
}

/** The Bead ids of running Leads, or null without a sessions read. */
function runningLeadBeads(sessions) {
  const groups = sessions?.groups;
  if (!groups || typeof groups !== 'object') return null;
  const beads = new Set();
  for (const list of Object.values(groups)) {
    for (const session of asArray(list)) {
      if (session?.role === 'lead' && session.active === true && text(session.bead_id)) beads.add(session.bead_id);
    }
  }
  return beads;
}

/** CI state per Bead of the open pull requests, or null when the pulls section was not read. */
function openPullCi(delivery) {
  const pulls = delivery?.sections?.pulls;
  if (!pulls || pulls.state !== 'ok') return null;
  const byBead = new Map();
  for (const pull of asArray(pulls.items)) {
    if (!text(pull?.bead)) continue;
    const ci = CI_ORDER.includes(pull.ci) ? pull.ci : 'unknown';
    byBead.set(pull.bead, [...(byBead.get(pull.bead) ?? []), ci]);
  }
  return byBead;
}

/** The worst CI state of a list: failing before pending before passing. */
export function worstCi(states) {
  if (!states.length) return null;
  for (const state of ['failing', 'unknown', 'pending', 'passing']) if (states.includes(state)) return state;
  return 'none';
}

/**
 * The progress of each human ticket on the Board.
 * @param {{tickets?: object[], roadmap?: object|null, sessions?: object|null, delivery?: object|null}} reads
 *   the `data` of each read, null when it is missing or failed
 * @returns {Map<string, {tasks: {done: number, total: number}|null, leadRunning: boolean|null, ci: string|null}>}
 */
export function boardProgress({ tickets = [], roadmap = null, sessions = null, delivery = null } = {}) {
  const road = roadmapIndex(roadmap);
  const leads = runningLeadBeads(sessions);
  const pulls = openPullCi(delivery);
  // The execution Beads of each change, so a Lead or a pull request maps to its change.
  const beadsOf = new Map();
  for (const ticket of asArray(tickets)) {
    const change = changeOf(ticket);
    if (!change || ticket?.kind === 'ticket') continue;
    beadsOf.set(change, [...(beadsOf.get(change) ?? []), ticket.id]);
  }
  const result = new Map();
  for (const ticket of asArray(tickets)) {
    if (ticket?.kind !== 'ticket' || !text(ticket.id)) continue;
    const change = changeOf(ticket);
    const beads = [ticket.id, ...(change ? beadsOf.get(change) ?? [] : [])];
    result.set(ticket.id, {
      tasks: road ? road.byTicket.get(ticket.id) ?? (change ? road.byChange.get(change) ?? null : null) : null,
      leadRunning: leads ? beads.some((id) => leads.has(id)) : null,
      ci: pulls ? worstCi(beads.flatMap((id) => pulls.get(id) ?? [])) : null,
    });
  }
  return result;
}
