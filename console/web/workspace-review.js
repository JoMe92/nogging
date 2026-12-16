// The evidence-first review queue (TASK-NCW-029). The board list selects human tickets
// in review; detail reads supply their scoped PRs, checks and review history. This model
// keeps evidence, acceptance gaps and the human verdict as separate facts.
import { planComparison } from './ticket-release.js';
import { message } from './messages.js';
import { cleanHidden } from './hidden-chars.js';

const asArray = (value) => (Array.isArray(value) ? value : []);
const safeText = (value, max = 500) => typeof value === 'string' ? cleanHidden(value, { replace: ' ' }).slice(0, max) : '';
const BEAD_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

/** Reviewable board tickets, capped to keep detail reads bounded and stable. */
export function reviewCandidates(tickets, limit = 20) {
  if (!Number.isInteger(limit) || limit < 1) return [];
  return asArray(tickets).filter((ticket) => ticket?.kind === 'ticket' && ticket.status !== 'closed' && ticket.stage === 'review')
    .slice().sort((a, b) => String(a.updated_at ?? '').localeCompare(String(b.updated_at ?? '')) || String(a.id).localeCompare(String(b.id)))
    .slice(-Math.min(limit, 50)).reverse()
    .map(({ id, title, change, updated_at }) => ({ id: safeText(id, 64), title: safeText(title, 300), change: safeText(change, 120), updatedAt: safeText(updated_at, 40) }))
    .filter((ticket) => BEAD_ID.test(ticket.id));
}

/** The existing ticket.move action to defer one review, with a specific confirmation. */
export function deferReviewRequest(ticket) {
  if (!ticket || !BEAD_ID.test(String(ticket.id ?? '')) || ticket.kind !== 'ticket' || ticket.status !== 'open' || ticket.stage !== 'review') return null;
  const id = safeText(ticket.id, 64);
  const change = safeText(ticket.plan?.change ?? ticket.change, 120) || message('review.notLinked');
  return { name: 'ticket.move', ticket: id, fields: { to: 'deferred' }, confirm: true,
    title: message('review.confirmTitle', { ticket: id }),
    lines: [message('review.confirmChange', { change }), message('review.confirmEffect')],
  };
}

const STATUS_WORDS = Object.freeze(Object.fromEntries(['proven', 'stale', 'failed', 'missing', 'unknown'].map((status) => [status, message(`review.proof.${status}`)])));

/** One ticket's review evidence. Missing facts stay missing; none are inferred from a green CI badge. */
export function reviewEvidence(ticket) {
  const results = ticket?.results && typeof ticket.results === 'object' ? ticket.results : null;
  const beads = asArray(results?.beads).slice(0, 100).map((bead) => {
    const checks = bead?.checks && typeof bead.checks === 'object' ? bead.checks : {};
    const stages = asArray(checks.technical?.stages).filter((item) => item && ['changed', 'commit', 'bead', 'full'].includes(item.stage))
      .map((item) => ({ stage: item.stage, status: STATUS_WORDS[item.status] ?? 'unknown', reason: safeText(item.reason, 1000),
        changedFiles: asArray(item.changed_files).filter((path) => typeof path === 'string').slice(0, 20).map((path) => safeText(path, 240)) }));
    const scenarios = asArray(checks.technical?.scenarios).filter((item) => typeof item === 'string').slice(0, 40).map((item) => safeText(item, 400));
    const handoff = checks.handoff && typeof checks.handoff === 'object' ? checks.handoff : {};
    const pr = bead?.pr && typeof bead.pr === 'object' ? bead.pr : null;
    const screenshots = asArray(bead?.screenshots).filter((shot) => shot && typeof shot.sha256 === 'string' && /^[0-9a-f]{64}$/.test(shot.sha256)
      && ['image/png', 'image/jpeg', 'image/webp'].includes(shot.type)).slice(0, 12);
    return {
      id: safeText(bead.bead_id, 64), summary: safeText(bead.summary, 16 * 1024),
      pr: pr && Number.isInteger(pr.number) && pr.number > 0 ? { number: pr.number, url: safeText(pr.url, 300), state: safeText(pr.state, 32), ci: safeText(pr.ci, 32) } : null,
      screenshots, stages, scenarios, handoffComplete: handoff.complete === true,
      handoffReason: safeText(handoff.reason, 1000), decision: safeText(checks.decision?.reason, 1000),
    };
  }).filter((bead) => bead.id);
  const incomplete = beads.flatMap((bead) => bead.stages.filter((stage) => stage.status !== 'proven')
    .map((stage) => `${bead.id}: ${stage.stage} ${stage.status}`));
  const ciUnclear = beads.filter((bead) => !['passing'].includes(bead.pr?.ci)).map((bead) => bead.id);
  const missingScreenshots = beads.filter((bead) => bead.screenshots.length === 0).map((bead) => bead.id);
  const rounds = asArray(ticket?.review?.rounds).slice(0, 50).map((round, index) => ({
    round: Number.isInteger(round?.round) ? round.round : index + 1,
    verdict: ['accepted', 'rejected'].includes(round?.verdict) ? round.verdict : 'unknown',
    at: safeText(round?.at, 40), planCommit: /^[0-9a-f]{7,64}$/.test(round?.plan_commit ?? '') ? round.plan_commit : null,
    reason: safeText(round?.reason, 4096), returnPath: ['later', 'planner', 'leads'].includes(round?.return_path) ? round.return_path : 'unknown',
    rework: asArray(round?.rework).filter((id) => typeof id === 'string').slice(0, 20).map((id) => safeText(id, 64)),
  }));
  const criteria = asArray(results?.criteria).slice(0, 500).map((item) => ({
    id: safeText(item?.id, 400), requirement: safeText(item?.requirement, 200), title: safeText(item?.title, 200),
    status: ['current', 'failed', 'absent', 'conflicting', 'superseded'].includes(item?.status) ? item.status : 'absent',
    reason: safeText(item?.reason, 120),
    evidence: asArray(item?.evidence).slice(0, 20).filter((entry) => BEAD_ID.test(String(entry?.bead_id ?? ''))
      && /^[0-9a-f]{40,64}$/.test(entry?.tested_revision ?? '')
      && ['passed', 'failed'].includes(entry?.result) && ['summary', 'screenshot'].includes(entry?.source))
      .map((entry) => ({ beadId: entry.bead_id, revision: entry.tested_revision, result: entry.result,
        source: entry.source, ageSeconds: Number.isInteger(entry.age_seconds) && entry.age_seconds >= 0 ? entry.age_seconds : null })),
  })).filter((item) => item.id);
  const comparison = ticket?.plan ? planComparison(ticket) : null;
  const gaps = [];
  if (beads.length === 0) gaps.push(message('review.noScopedEvidence'));
  if (criteria.some((item) => item.status !== 'current')) gaps.push(message('review.gap.criteria', { count: criteria.filter((item) => item.status !== 'current').length }));
  if (incomplete.length) gaps.push(message(incomplete.length === 1 ? 'review.gap.stages.one' : 'review.gap.stages.many', { count: incomplete.length }));
  if (ciUnclear.length) gaps.push(message('review.gap.ci', { beads: ciUnclear.join(', ') }));
  if (missingScreenshots.length) gaps.push(message('review.gap.screenshots', { beads: missingScreenshots.join(', ') }));
  if (beads.some((bead) => !bead.handoffComplete)) gaps.push(message('review.gap.handoff'));
  if (comparison && !['identical', 'progress_only'].includes(comparison.status)) gaps.push(message('review.gap.plan'));
  const planCommit = ticket?.plan?.plan_commit;
  const releaseCommit = ticket?.plan?.release?.plan_commit;
  return {
    change: safeText(ticket?.plan?.change ?? ticket?.change, 120),
    criteriaAvailable: Array.isArray(results?.criteria),
    approvedRevision: /^[0-9a-f]{40,64}$/.test(results?.approved_revision ?? '') ? results.approved_revision : null,
    originalRevision: /^[0-9a-f]{7,64}$/.test(planCommit ?? '') ? planCommit : null,
    releasedRevision: /^[0-9a-f]{7,64}$/.test(releaseCommit ?? '') ? releaseCommit : null,
    comparison: comparison ? { status: comparison.status, headline: safeText(comparison.headline), next: safeText(comparison.next) } : null,
    beads, criteria, gaps, rounds,
  };
}
