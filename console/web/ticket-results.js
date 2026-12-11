// The results part of a ticket's detail view (console-tickets Decision 9, TASK-TKT-006), as a
// pure model: per Bead of the linked change, its pull request (number, link, state, CI state),
// the Lead's summary and its screenshots. No DOM here, so the node tests run it directly; the
// view puts every string in as text and every link through the checks below.
//
// Everything in an answer is untrusted: the URL is passed on only when it is `https://` with a
// host, a screenshot only when its Bead id and hash have their exact patterns, so the image
// address the view builds can only ever be this Console's own evidence route.
import { plainText } from './ticket-format.js';

const BEAD_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const IMAGE_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp']);
const PR_STATES = Object.freeze({ open: 'open', merged: 'merged', closed: 'closed', draft: 'draft' });
const CI_LABELS = Object.freeze({
  passing: 'CI passing', failing: 'CI failing', pending: 'CI running', none: 'no CI checks', unknown: 'CI state unknown',
});

const asArray = (value) => (Array.isArray(value) ? value : []);

/** `value` when it is a plain `https://` URL with a host and no credentials, else null. */
export function safeHttpsUrl(value) {
  if (typeof value !== 'string' || value.length > 300 || !value.startsWith('https://')) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) return null;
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
export function prLine(pr) {
  if (!pr || typeof pr !== 'object' || !Number.isInteger(pr.number) || pr.number <= 0) return null;
  const ci = Object.hasOwn(CI_LABELS, pr.ci) ? pr.ci : 'unknown';
  return {
    number: pr.number,
    label: `PR #${pr.number}`,
    url: safeHttpsUrl(pr.url),
    state: Object.hasOwn(PR_STATES, pr.state) ? PR_STATES[pr.state] : null,
    ci,
    ciLabel: CI_LABELS[ci],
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
    rows.push({ beadId: item.bead_id, pr: prLine(item.pr), summary, screenshots });
  }
  return { available: true, rows };
}
