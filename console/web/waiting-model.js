// "Wartet auf dich" (console-mobile-chat-first TASK-CMF-002, design 2): what in the attention read
// still needs the Product Owner, one row per Bead. This is a presentation rule only: it reads the
// `data` of /api/v1/attention (and, when the page has it, of /api/v1/delivery), writes nothing and
// changes no producer. Owner decisions, reviews and failures that need an owner stay; internal
// restart steps, resolved work, watch-only items and blocked signals of a session that a newer
// session of the same Bead replaced are left out. A dismissal is kept in this browser only and
// holds until the row's source revision changes.
import { attentionRows } from './cockpit-model.js';
import { message } from './messages.js';

/** The attention groups that ask something of the owner; `watch` items only inform. */
export const OWNER_GROUPS = Object.freeze(['decision', 'review', 'problem']);

/** A failure that resolves by itself (a quota window resets): nothing for the owner to do. */
const SELF_RESOLVING = new Set(['session-limit']);

/** The words of an internal launch step a Lead reports while it is restarted, never an owner question. */
export const INTERNAL_STEP = /\b(?:restart(?:ed)?\b[^.]{0,40}\bworktree|worktree\b[^.]{0,40}\brestart|allocation only|so it can be restarted|relaunch(?:ed)? in)/i;

const SESSION_ROLE = /^(?:sf|nogg)-(lead|planner|planning|specialist|orchestrator|researcher)(?:-|$)/i;
const ROLE_WORDS = Object.freeze({
  lead: 'Lead', planner: 'Planner', planning: 'Planner', specialist: 'Specialist', orchestrator: 'Orchestrator', researcher: 'Researcher',
});
const PURPOSE = Object.freeze({
  'session-needs-input': 'waiting.question', 'session-blocked': 'waiting.blocked', 'plan-awaits-release': 'waiting.plan',
  'result-awaits-review': 'waiting.review', 'discovery-blocking': 'waiting.discovery', 'acceptance-unsigned': 'waiting.acceptance',
  'develop-diverged': 'waiting.develop', 'ci-failing': 'waiting.failing',
});
const ACTION_WORDS = Object.freeze({
  'session-needs-input': 'waiting.answerAction', 'session-blocked': 'waiting.blockedAction',
});
const BEAD_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const asArray = (value) => (Array.isArray(value) ? value : []);
const text = (value) => (typeof value === 'string' ? value : '');

/** The short role of a session name ("Lead"), or null when the name says none. */
export function roleLabel(name) {
  const match = SESSION_ROLE.exec(text(name));
  return match ? ROLE_WORDS[match[1].toLowerCase()] : null;
}

/** The short label of one item: the role of its session, else the purpose of its kind. */
export function shortLabel(item) {
  if (String(item?.kind ?? '').startsWith('session-')) return roleLabel(item.ref) ?? message('waiting.agent');
  return PURPOSE[item?.kind] ? message(PURPOSE[item.kind]) : message('waiting.needsYou');
}

/** The Bead an item is about, or null. */
export function beadOf(item) {
  const first = asArray(item?.affected).find((entry) => entry && BEAD_ID.test(text(entry.label)));
  return first ? first.label : null;
}

const instanceOf = (item) => text(item?.instance);

/** The open pull request numbers and merged Beads of the delivery read, when it was read. */
function deliveryFacts(delivery) {
  const pulls = delivery?.sections?.pulls;
  const merged = delivery?.sections?.merged;
  return {
    open: pulls?.state === 'ok' ? new Set(asArray(pulls.items).map((pull) => pull?.number).filter(Number.isInteger)) : null,
    mergedBeads: merged?.state === 'ok' ? new Set(asArray(merged.items).map((pull) => pull?.bead).filter((bead) => BEAD_ID.test(text(bead)))) : new Set(),
  };
}

/**
 * Whether one attention item is a current owner action.
 * @param {object} item an item of the attention read
 * @param {{newest: Map<string, string>, open: Set<number> | null, mergedBeads: Set<string>}} facts
 */
export function isOwnerAction(item, facts) {
  if (!item || typeof item !== 'object' || !OWNER_GROUPS.includes(item.group) || SELF_RESOLVING.has(item.kind)) return false;
  if (INTERNAL_STEP.test(`${text(item.title)} ${text(item.detail)}`)) return false;
  const bead = beadOf(item);
  if (item.kind === 'ci-failing') {
    const number = Number(/^pr-(\d+)$/.exec(text(item.ref))?.[1]);
    if (facts.open && !facts.open.has(number)) return false;
  }
  if (bead && facts.mergedBeads.has(bead) && item.kind !== 'acceptance-unsigned') return false;
  if (bead && item.kind?.startsWith('session-')) {
    const newest = facts.newest.get(bead);
    if (newest && instanceOf(item) < newest) return false;
  }
  return true;
}

/**
 * The rows of "Wartet auf dich": one per Bead (or per object without one), each with its distinct
 * current owner actions, a stable key and the revision of the records it shows.
 * @param {{items?: unknown[]} | null | undefined} attention the `data` of `attention`
 * @param {{sections?: object} | null | undefined} delivery the `data` of `delivery`, when read
 * @param {number} nowMs
 */
export function waitingRows(attention, delivery, nowMs) {
  const items = asArray(attention?.items).filter((item) => item && typeof item === 'object');
  const newest = new Map();
  for (const item of items) {
    const bead = beadOf(item);
    if (!bead || !text(item.kind).startsWith('session-') || !instanceOf(item)) continue;
    if (instanceOf(item) > (newest.get(bead) ?? '')) newest.set(bead, instanceOf(item));
  }
  const facts = { newest, ...deliveryFacts(delivery) };
  const shown = attentionRows({ items }, nowMs);
  const rows = new Map();
  items.forEach((item, index) => {
    if (!isOwnerAction(item, facts)) return;
    const bead = beadOf(item);
    const key = bead ? `bead:${bead}` : `${text(item.kind)}:${text(item.ref)}`;
    const view = shown[index];
    const action = {
      key: `${text(item.kind)}:${text(item.ref)}`,
      kind: text(item.kind),
      label: shortLabel(item),
      text: ACTION_WORDS[item.kind] ? message(ACTION_WORDS[item.kind], { role: roleLabel(item.ref) ?? message('waiting.agent') }) : view.title,
      detail: view.detail,
      href: view.href,
      level: view.level,
      since: view.since,
      ageText: view.ageText,
      revision: [item.kind, item.ref, item.instance ?? '', item.observation ?? ''].map(String).join('|'),
    };
    const row = rows.get(key) ?? { key, bead, href: bead ? `#/ticket/${encodeURIComponent(bead)}` : view.href, actions: [] };
    if (!row.actions.some((known) => known.key === action.key && known.text === action.text)) row.actions.push(action);
    rows.set(key, row);
  });
  return [...rows.values()].map((row) => {
    const labels = [...new Set(row.actions.map((action) => action.label))];
    return {
      ...row,
      label: labels.join(' · '),
      title: row.bead ?? row.actions[0].text,
      level: row.actions.some((action) => action.level === 'act') ? 'act' : 'watch',
      revision: row.actions.map((action) => action.revision).sort().join('\n'),
    };
  });
}

/** The rows the owner has not dismissed at their current revision. */
export function visibleRows(rows, dismissed) {
  const map = dismissed instanceof Map ? dismissed : new Map();
  return rows.filter((row) => map.get(row.key) !== row.revision);
}

/** The phone count: the visible, non-dismissed rows of one attention read. */
export function waitingCount(attention, delivery, dismissed, nowMs) {
  return visibleRows(waitingRows(attention, delivery, nowMs), dismissed).length;
}
