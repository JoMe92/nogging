// The changes reader at #/ticket/<id>/changes/<bead> (TASK-CAX-005), as pure rules: its address,
// the safe fields of each changed file and the class of each diff line. No DOM here, so the node
// tests run it directly. Every value stays a string the view sets as a text node; a line carries
// a class only, never markup.
import { message } from './messages.js';

/** A Bead id as the router and `nogg api diff` take it. */
export const BEAD_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const STATUSES = new Set(['added', 'modified', 'deleted', 'renamed']);
const META = /^(?:diff --git |index |--- |\+\+\+ |new file mode|deleted file mode|old mode|new mode|similarity index|dissimilarity index|rename from|rename to|copy from|copy to|Binary files |\\ )/;

/** The reader's address of one Bead's changes under a ticket, or null for a malformed id. */
export function changesHref(ticketId, beadId) {
  if (typeof ticketId !== 'string' || typeof beadId !== 'string' || !BEAD_ID.test(ticketId) || !BEAD_ID.test(beadId)) return null;
  return `#/ticket/${ticketId}/changes/${beadId}`;
}

/** A commit shortened to seven characters, or null. */
export function shortCommit(commit) {
  return typeof commit === 'string' && /^[0-9a-f]{7,64}$/.test(commit) ? commit.slice(0, 7) : null;
}

/** The class of one diff line: add, del, hunk, meta or ctx. */
export function lineClass(line) {
  if (META.test(line)) return 'meta';
  if (line.startsWith('@@')) return 'hunk';
  if (line.startsWith('+')) return 'add';
  if (line.startsWith('-')) return 'del';
  return 'ctx';
}

// Invisible and bidi formatting characters a diff line or file name must not carry into the page.
export const INVISIBLE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2028\u2029\u2060-\u2064\u2066-\u2069\ufeff\ufff9-\ufffb]/g;
/** A string without those characters. */
export const stripInvisible = (value) => value.replace(INVISIBLE, '');

/** A file name as one line: a tab or line break becomes "?". */
export const oneLine = (value) => value.replace(/[\t\n\r\v\f\u0085\u2028\u2029]/g, '?');

const count = (value) => (Number.isInteger(value) && value >= 0 ? value : null);
const text = (value, max = 4096) => (typeof value === 'string' ? stripInvisible(value).slice(0, max) : '');

/** The source line: which work was read, and its head commit. */
export function sourceLabel(data) {
  const source = data?.source && typeof data.source === 'object' ? data.source : {};
  const head = shortCommit(source.head) ?? '?';
  if (source.kind === 'branch') return message('changes.sourceBranch', { branch: text(source.branch, 200) || '?', head });
  if (source.kind === 'commits') return message('changes.sourceCommits', { bead: text(data?.bead, 64), head });
  return '';
}

/** One changed file as the view shows it. */
function fileModel(file, index) {
  const added = count(file?.added);
  const removed = count(file?.removed);
  const binary = file?.binary === true;
  const hidden = file?.hidden === true;
  const status = STATUSES.has(file?.status) ? file.status : 'modified';
  const counts = binary ? message('changes.binaryCount') : `+${added ?? 0} −${removed ?? 0}`;
  const body = binary || hidden ? '' : text(file?.text, 1024 * 1024);
  const lines = body ? body.replace(/\n$/, '').split('\n').map((line) => ({ cls: lineClass(line), text: line })) : [];
  return {
    id: `diff-file-${index}`,
    path: oneLine(text(file?.path, 1024)),
    oldPath: status === 'renamed' && typeof file?.old_path === 'string' ? oneLine(text(file.old_path, 1024)) : null,
    status, statusLabel: message(`changes.status.${status}`), counts,
    binary, hidden, truncated: file?.truncated === true,
    note: binary ? message('changes.binary') : hidden ? message('changes.hidden') : null,
    lines,
  };
}

/** The page model of one answer of /api/v1/diffs/<bead>. */
export function diffModel(data) {
  const files = (Array.isArray(data?.files) ? data.files : []).slice(0, 300).map(fileModel);
  return {
    bead: text(data?.bead, 64),
    source: sourceLabel(data),
    head: shortCommit(data?.source?.head),
    truncated: data?.truncated === true,
    files,
  };
}
