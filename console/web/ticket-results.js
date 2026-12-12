// The results part of a ticket's detail view (console-tickets Decision 9, TASK-TKT-006), as a
// pure model: per Bead of the linked change, its pull request (number, link, state, CI state),
// the Lead's summary, its screenshots and its checks. No DOM here, so the node tests run it directly; the
// view puts every string in as text and every link through the checks below.
//
// Everything in an answer is untrusted: the URL is passed on only when it is an `https://` link
// to the PR on github.com (or the host `nogg` reports), a screenshot only when its Bead id and
// hash have their exact patterns, so the image address the view builds can only ever be this
// Console's own evidence route.
import { plainText } from './ticket-format.js';

const BEAD_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const IMAGE_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp']);
const PR_STATES = Object.freeze({ open: 'open', merged: 'merged', closed: 'closed', draft: 'draft' });
const CI_LABELS = Object.freeze({
  passing: 'CI passing', failing: 'CI failing', pending: 'CI running', none: 'no CI checks', unknown: 'CI state unknown',
});

const asArray = (value) => (Array.isArray(value) ? value : []);

const HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/**
 * `value` when it is a plain `https://` link to pull request `number` on `host` (github.com, or
 * the host `nogg` reports as `pr_host`): path `/<owner>/<repo>/pull/<number>`, no port, no
 * credentials, no query. Anything else is null, so a link can only ever lead to the PR.
 */
export function safePrUrl(value, host = 'github.com', number = null) {
  if (typeof value !== 'string' || value.length > 300 || !value.startsWith('https://')) return null;
  const allowed = typeof host === 'string' && HOST.test(host) ? host : 'github.com';
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname !== allowed || url.port || url.username || url.password || url.search || url.hash) {
    return null;
  }
  const found = /^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/(\d{1,7})$/.exec(url.pathname);
  if (!found || (number !== null && Number(found[1]) !== number)) return null;
  return url.href;
}

/** The address of one screenshot on this Console, or null for a malformed id or hash. */
export function evidenceSrc(beadId, sha256) {
  if (typeof beadId !== 'string' || !BEAD_ID.test(beadId) || typeof sha256 !== 'string' || !SHA256.test(sha256)) return null;
  return `/api/v1/evidence/${encodeURIComponent(beadId)}/${sha256}`;
}

/** "48 KiB": a size for people. */
export function sizeLabel(bytes) {
  if (!Number.isInteger(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

/** The PR line of one Bead: number, link (or null), state and CI state as labels. */
export function prLine(pr, host = 'github.com') {
  if (!pr || typeof pr !== 'object' || !Number.isInteger(pr.number) || pr.number <= 0) return null;
  const ci = Object.hasOwn(CI_LABELS, pr.ci) ? pr.ci : 'unknown';
  return {
    number: pr.number,
    label: `PR #${pr.number}`,
    url: safePrUrl(pr.url, host, pr.number),
    state: Object.hasOwn(PR_STATES, pr.state) ? PR_STATES[pr.state] : null,
    ci,
    ciLabel: CI_LABELS[ci],
  };
}

// The check view `nogg api` adds per Bead (agent-work-context Decision 7): its statuses, and the
// chip tone each is drawn in. Only a run record proves a stage; the view shows `nogg`'s reasons as
// they are, as text.
const CHECK_TONES = Object.freeze({ proven: 'passing', stale: 'pending', failed: 'failing', missing: 'none', unknown: 'unknown' });
const CHECK_STAGES = Object.freeze(['changed', 'commit', 'bead', 'full']);
const text = (value, max = 2000) => (typeof value === 'string' ? plainText(value, max) : '');
const texts = (value, count, max = 300) => asArray(value).filter((item) => typeof item === 'string').slice(0, count)
  .map((item) => plainText(item, max));

/**
 * The checks of one Bead: per `nogg test` stage its status and the API's reason, the scenario
 * checklist, the hand-off and the human decision, apart. Null when the answer has no view.
 */
export function checksPanel(checks) {
  const technical = checks?.technical;
  if (!technical || typeof technical !== 'object') return null;
  const stages = [];
  for (const item of asArray(technical.stages)) {
    if (!item || !CHECK_STAGES.includes(item.stage)) continue;
    const status = Object.hasOwn(CHECK_TONES, item.status) ? item.status : 'unknown';
    stages.push({ stage: item.stage, label: `nogg test ${item.stage}`, status, tone: CHECK_TONES[status],
      required: item.required === true, reason: text(item.reason), files: texts(item.changed_files, 10) });
  }
  const handoff = checks.handoff && typeof checks.handoff === 'object' ? checks.handoff : {};
  return {
    stages,
    scenarios: texts(technical.scenarios, 40),
    note: text(technical.note),
    handoff: { complete: handoff.complete === true, label: handoff.complete === true ? 'Hand-off complete' : 'Hand-off incomplete',
      reason: text(handoff.reason) },
    decision: text(checks.decision?.reason),
    repeated: texts(checks.diagnostics?.repeated_failures, 4, 20),
  };
}

/**
 * The results panel of a ticket: one row per Bead of its change. `available` is false when the
 * answer has no `results` section (not a human ticket, or a nogg without group B3).
 */
export function resultsPanel(ticket) {
  const results = ticket?.results;
  if (!results || typeof results !== 'object') return { available: false, rows: [] };
  const rows = [];
  for (const item of asArray(results.beads)) {
    if (!item || typeof item.bead_id !== 'string' || !BEAD_ID.test(item.bead_id)) continue;
    const screenshots = [];
    for (const shot of asArray(item.screenshots)) {
      const src = evidenceSrc(item.bead_id, shot?.sha256);
      if (!src || !IMAGE_TYPES.includes(shot.type)) continue;
      screenshots.push({ src, alt: `Screenshot of ${item.bead_id}, ${sizeLabel(shot.size) || 'unknown size'}`, size: sizeLabel(shot.size) });
    }
    const summary = typeof item.summary === 'string' ? plainText(item.summary, 16 * 1024) : '';
    rows.push({ beadId: item.bead_id, pr: prLine(item.pr, results.pr_host), summary, screenshots, checks: checksPanel(item.checks) });
  }
  return { available: true, rows };
}
