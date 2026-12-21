// A bounded owner queue for feature reviews (TASK-NCW-029). The queue is built from open
// human tickets at stage review; each row reads its full ticket projection for scoped evidence.
// Actions remain on ticket detail, where the existing grant, confirmation and rework paths live.
// Since console-agentic-ux TASK-CAX-001 this is no page of its own: #/reviews opens "Wartet auf
// dich", whose review rows show evidenceCard() in place.
import { el } from '../dom.js';
import { button, card, emptyState, errorState, loadingState, panel } from '../components.js';
import { readJson, freshnessText } from '../ticket-read.js';
import { evidenceSrc, safePrUrl, sizeLabel } from '../ticket-results.js';
import { reviewCandidates, reviewEvidence } from '../workspace-review.js';
import { changesHref } from '../diff-reader.js';
import { message, relativeAgeText, statusMessage } from '../messages.js';

const MAX_DETAILS = 20;

function evidenceAge(seconds) {
  if (!Number.isInteger(seconds) || seconds < 0) return message('common.unknown');
  if (seconds < 3600) return relativeAgeText(`${Math.max(1, Math.floor(seconds / 60))} min`);
  if (seconds < 86400) return relativeAgeText(`${Math.floor(seconds / 3600)} h`);
  return relativeAgeText(`${Math.floor(seconds / 86400)} d`);
}

/** One ticket's review evidence; without `onDefer` it offers no defer button (the waiting list
 * links to the ticket, whose confirmed move defers it). `linked: false` (a Wartet row, TASK-CS2-006)
 * shows the title as text and no "open" button, since the row's title already links the ticket. */
export function evidenceCard(ticket, evidence, onDefer, busy, { linked = true } = {}) {
  const beads = evidence.beads.map((bead) => {
    const prUrl = safePrUrl(bead.pr?.url, ticket.results?.pr_host, bead.pr?.number) ?? null;
    const screenshots = bead.screenshots.map((shot) => {
      const src = evidenceSrc(bead.id, shot.sha256);
      return src ? el('li', null, el('img', { src, alt: `Screenshot of ${bead.id}, ${sizeLabel(shot.size) || 'unknown size'}`,
        loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' })) : null;
    }).filter(Boolean);
    return card({ tag: 'li', nested: true, class: 'review-evidence-bead', 'data-bead': bead.id },
      el('h4', null, el('a', { href: `#/ticket/${encodeURIComponent(bead.id)}` }, bead.id),
      bead.pr ? [' · ', prUrl ? el('a', { href: prUrl, target: '_blank', rel: 'noopener noreferrer' }, `PR #${bead.pr.number}`) : `PR #${bead.pr.number}`,
          ` · ${bead.pr.state || message('common.unknown')} · CI ${bead.pr.ci || message('common.unknown')}`] : ` · ${message('review.noPr')}`,
        changesHref(ticket.id, bead.id) ? [' · ', el('a', { class: 'review-changes', href: changesHref(ticket.id, bead.id), 'data-changes-link': '' },
          message('changes.link'))] : null),
      bead.summary ? el('pre', { class: 'ticket-text review-summary', tabindex: '0', 'aria-label': `Summary of ${bead.id}` }, bead.summary)
        : el('p', { class: 'detail-none' }, message('review.noSummary')),
      bead.stages.length ? el('ul', { class: 'related-list review-stages' }, bead.stages.map((stage) =>
        el('li', { 'data-proof': stage.status }, `${stage.stage}: ${stage.status} · ${stage.reason}`
          + (stage.changedFiles.length ? ` · changed: ${stage.changedFiles.join(', ')}` : ''))))
      : el('p', { class: 'detail-none' }, message('review.noProof')),
      bead.scenarios.length ? el('details', {}, el('summary', {}, message('review.acceptanceChecks', { count: bead.scenarios.length })),
        el('ul', {}, bead.scenarios.map((scenario) => el('li', null, scenario)))) : null,
      bead.handoffComplete ? el('p', { class: 'review-proof' }, message('review.gitComplete'))
        : el('p', { class: 'review-gap' }, message('review.gitIncomplete', { reason: bead.handoffReason || message('review.noCompletionEvidence') })),
      screenshots.length ? el('ul', { class: 'result-shots' }, screenshots) : el('p', { class: 'detail-none' }, message('review.noScreenshot')));
  });
  return card({ tag: 'article', class: 'review-card', 'data-review-ticket': ticket.id },
    el('header', { class: 'review-card-head' },
      el('div', null, el('h3', null, linked ? el('a', { href: `#/ticket/${encodeURIComponent(ticket.id)}` }, ticket.title || ticket.id) : ticket.title || ticket.id),
        el('p', { class: 'detail-none' }, `${ticket.id}${evidence.change ? ` · ${evidence.change}` : ''}`)),
      el('div', { class: 'review-card-actions' },
        !linked ? null : button({ label: message('review.openActions'), variant: 'primary', class: 'review-open', on: { click: () => { globalThis.location.hash = `#/ticket/${encodeURIComponent(ticket.id)}`; } } }),
        onDefer ? button({ label: busy ? message('review.deferring') : message('review.defer'), disabled: busy, class: 'review-defer', on: { click: () => onDefer(ticket) } }) : null)),
    panel({ title: message('review.evidence'), id: `review-evidence-${ticket.id}` },
      beads.length ? el('ul', { class: 'task-list review-evidence-list' }, beads) : el('p', { class: 'review-gap' }, message('review.noScopedEvidence'))),
    panel({ title: message('review.criteriaGaps'), id: `review-gaps-${ticket.id}` },
      evidence.gaps.length ? el('ul', { class: 'review-gaps' }, evidence.gaps.map((gap) => el('li', null, gap)))
        : el('p', { class: 'review-proof' }, message('review.noGaps')),
      evidence.comparison ? el('p', { class: 'review-comparison', 'data-comparison': evidence.comparison.status },
        evidence.comparison.headline, ' ', evidence.comparison.next) : null,
      evidence.originalRevision ? el('p', { class: 'detail-none' }, message('review.currentRevision', { revision: evidence.originalRevision }),
        evidence.releasedRevision ? message('review.releasedRevision', { revision: evidence.releasedRevision }) : '') : null),
    panel({ title: message('review.approvedCriteria'), id: `review-criteria-${ticket.id}` },
      evidence.criteriaAvailable
        ? evidence.criteria.length
          ? el('div', null,
            evidence.approvedRevision ? el('p', { class: 'detail-none' }, message('review.approvedRevision', { revision: evidence.approvedRevision })) : null,
            el('ul', { class: 'review-criteria' }, evidence.criteria.map((criterion) =>
              el('li', { 'data-criterion': criterion.status },
                el('strong', null, `${message(`review.criteria.${criterion.status}`)}: `, criterion.title),
                el('p', { class: 'detail-none' }, criterion.requirement, ' · ', criterion.reason),
                el('code', { class: 'review-criterion-id' }, criterion.id),
                criterion.evidence.length
                  ? el('ul', { class: 'related-list' }, criterion.evidence.map((entry) =>
                    el('li', null, el('a', { href: `#/ticket/${encodeURIComponent(entry.beadId)}` }, entry.beadId),
                      ` · ${entry.source} ${entry.result}${message('review.tested', { revision: entry.revision.slice(0, 12), age: evidenceAge(entry.ageSeconds) })}`)))
                  : null))))
          : el('p', { class: 'detail-none' }, message('review.criteriaMissing'))
        : el('p', { class: 'review-gap' }, message('review.checklistUnreadable')),
      el('p', { class: 'detail-none' }, message('review.sourceIndependent'))),
    panel({ title: message('review.history'), id: `review-history-${ticket.id}` },
      evidence.rounds.length ? el('ol', { class: 'review-history' }, evidence.rounds.map((round) => el('li', null,
        `Round ${round.round}: ${round.verdict}${round.at ? ` at ${round.at}` : ''}`,
        ` · return path: ${round.returnPath}`,
        round.reason ? ` · reason: ${round.reason}` : '',
        round.planCommit ? ` · plan ${round.planCommit}` : '', round.rework.length ? ` · rework ${round.rework.join(', ')}` : '')))
        : el('p', { class: 'detail-none' }, message('review.noRounds'))));
}

/** Load the open review queue and at most MAX_DETAILS ticket evidence records. */
export async function readReviews(read = readJson) {
  const board = await read('/api/v1/tickets');
  if (!board.body?.data?.tickets) return { failure: board.failure || message('review.ticketListUnavailable'), fetchedAt: null, tickets: [] };
  const candidates = reviewCandidates(board.body.data.tickets, MAX_DETAILS);
  const total = board.body.data.tickets.filter((ticket) => ticket?.kind === 'ticket' && ticket.status !== 'closed' && ticket.stage === 'review').length;
  const tickets = [];
  const failures = [];
  for (const candidate of candidates) {
    const detail = await read(`/api/v1/tickets/${encodeURIComponent(candidate.id)}`);
    if (detail.body?.data && detail.body.data.stage === 'review' && detail.body.data.status !== 'closed') {
      tickets.push({ ticket: detail.body.data, evidence: reviewEvidence(detail.body.data) });
    } else if (detail.failure) failures.push(candidate.id);
  }
  return { failure: failures.length ? message('review.evidenceCouldNotRead', { tickets: failures.join(', ') }) : null,
    fetchedAt: board.body.fetched_at ?? null, tickets, omitted: Math.max(0, total - candidates.length) };
}

export function reviewsNodes(state) {
  if (state.loading) return [loadingState({ title: message('review.loading'), hint: message('review.loadingHint') })];
  if (state.failure && state.tickets.length === 0) return [errorState({ title: message('review.unavailable'), text: state.failure })];
  if (state.tickets.length === 0) return [
    state.notice ? el('p', { class: 'review-notice', role: 'status' }, state.notice) : null,
    emptyState({ title: message('review.emptyTitle'), text: message('review.emptyText'), action: { label: message('guide.release.link'), href: '#/board' } }),
  ].filter(Boolean);
  return [
    state.notice ? el('p', { class: 'review-notice', role: 'status' }, state.notice) : null,
    state.failure ? el('p', { class: 'detail-none', role: 'status' }, message('review.someUnavailable', { reason: state.failure })) : null,
    state.omitted ? el('p', { class: 'detail-none' }, message('review.omittedCount', { count: state.omitted })) : null,
    state.fetchedAt ? el('p', { class: 'freshness', role: 'status' }, message('review.updated', { age: freshnessText({ fetched_at: state.fetchedAt }, Date.now(), 'reviews') })) : null,
    ...state.tickets.map(({ ticket, evidence }) => evidenceCard(ticket, evidence, state.onDefer, state.busyId === ticket.id)),
  ].filter(Boolean);
}
