// The first steps of a new owner (TASK-CAX-009, console-agentic-ux): the five-step guide on Chat
// and Ideen, the three starter ideas of Ideen and the actions that fill an empty state. Pure rules
// plus small builders; a guide link or a starter only opens a page or fills a field and never
// sends, creates or starts anything.
import { el } from './dom.js';
import { button, panel } from './components.js';
import { message } from './messages.js';
import { SECTIONS, WORK_SEGMENTS } from './router.js';

// Each step's page is named and opened as the rail (`section`) or Arbeit's segment row (`segment`)
// names and opens it (TASK-AIL-005, console-chat-first-stage-1); the idea step opens the "Neue
// Idee" form, which has no entry.
const SECTION_MESSAGES = Object.freeze({ attention: 'nav.attention', work: 'nav.work', chat: 'nav.chat', more: 'nav.more' });
const SEGMENT_MESSAGES = Object.freeze({ tasks: 'nav.tasks', agents: 'nav.agents' });
const step = (id, { section, segment }) => {
  const entry = segment ? WORK_SEGMENTS.find((item) => item.id === segment) : SECTIONS.find((item) => item.id === section);
  return Object.freeze({ id, href: entry.href, page: segment ? SEGMENT_MESSAGES[segment] : SECTION_MESSAGES[section] });
};

/** The guide's steps, in order: Idee → Plan → Freigabe → Umsetzung → Abnahme. */
export const GUIDE_STEPS = Object.freeze([
  Object.freeze({ id: 'idea', href: '#/planner/new', page: null }),
  // Ideen left the segment row (console-chat-first-stage-3); its page `#/planner` stays.
  Object.freeze({ id: 'plan', href: '#/planner', page: 'nav.planner' }),
  step('release', { segment: 'tasks' }),
  step('work', { segment: 'agents' }),
  step('accept', { section: 'attention' }),
]);

/** The three starter ideas; each text ends with the check that proves it done. */
export const STARTER_IDEAS = Object.freeze(['one', 'two', 'three']);

/** The key under which this browser remembers that the owner hid the guide. */
export const GUIDE_HIDDEN_KEY = 'nogging.console.guideHidden';

/** The action that fills an empty state where new work begins: the "Neue Idee" form. */
export const newIdeaAction = () => ({ label: message('idea.title'), href: '#/planner/new' });

/** True when the project holds a human ticket: one entry of /api/v1/tickets of kind `ticket`. */
export function hasHumanTicket(ticketsData) {
  const tickets = Array.isArray(ticketsData?.tickets) ? ticketsData.tickets : [];
  return tickets.some((ticket) => ticket?.kind === 'ticket');
}

/**
 * Whether the guide shows: only while the project has no human ticket and the owner no draft, and
 * only until the owner hides it in this browser. An unknown count (a failed read) shows nothing.
 * @param {{tickets: boolean | null, drafts: boolean | null, hidden: boolean}} facts
 */
export function guideVisible({ tickets, drafts, hidden }) {
  return tickets === false && drafts === false && !hidden;
}

/** The browser's memory of a hidden guide; a storage that fails keeps the guide shown. */
export function guideMemory(storage) {
  return {
    hidden() {
      try { return storage?.getItem(GUIDE_HIDDEN_KEY) === '1'; } catch { return false; }
    },
    hide() {
      try { storage?.setItem(GUIDE_HIDDEN_KEY, '1'); } catch { /* the guide hides for this page only */ }
    },
  };
}

/** A step's link text: "<page> öffnen" with the page's rail or segment-row name. */
export const guideLinkText = (step) => (step.page ? message('guide.open', { page: message(step.page) }) : message(`guide.${step.id}.link`));

/** The guide: five steps, one sentence and one link each, and a control that hides it (none on Mehr, where it always shows). */
export function guideNodes({ onHide = () => {}, hidable = true } = {}) {
  const node = panel({ title: message('guide.title'), class: 'owner-guide' },
    el('p', null, message('guide.intro')),
    el('ol', { class: 'owner-guide-steps' }, ...GUIDE_STEPS.map((step) => el('li', { 'data-step': step.id },
      el('strong', null, message(`guide.${step.id}`)), ' ',
      el('span', null, message(`guide.${step.id}.text`)), ' ',
      el('a', { href: step.href }, guideLinkText(step))))),
    hidable ? button({ label: message('guide.hide'), variant: 'quiet', class: 'owner-guide-hide', on: { click: () => { node.remove?.(); onHide(); } } }) : null);
  return node;
}

/** The starter ideas: a press puts the idea in the field (`onPick`), nothing is sent. */
export function starterNodes({ onPick }) {
  return el('div', { class: 'starter-ideas' },
    el('p', { class: 'ds-hint' }, message('starter.intro')),
    el('ul', { class: 'starter-list' }, ...STARTER_IDEAS.map((id) => el('li', { 'data-starter': id },
      button({ label: message(`starter.${id}.title`), class: 'starter-pick', on: { click: () => onPick(starterText(id)) } }),
      el('span', { class: 'ds-hint' }, ` ${message('starter.check', { check: message(`starter.${id}.check`) })}`)))));
}

/** The text a starter idea puts into the field: the idea, then its acceptance check. */
export function starterText(id) {
  return `${message(`starter.${id}.title`)}\n\n${message(`starter.${id}.body`)}\n${message('starter.check', { check: message(`starter.${id}.check`) })}`;
}

/** What a draft-list answer of the planner client says: drafts exist, none, or unknown (null). */
export function draftsKnown(result) {
  if (result?.ok) return (result.body?.drafts?.length ?? 0) > 0;
  return result?.code === 'owner_required' ? false : null;
}

/**
 * The guide node for this browser, or null: reads the tickets and the drafts only while the guide
 * is not hidden. `readTickets` answers the data of /api/v1/tickets or null, `readDrafts` a planner
 * client list result; a read that fails keeps the guide away.
 */
export async function loadGuide({ readTickets, readDrafts, storage }) {
  const memory = guideMemory(storage);
  if (memory.hidden()) return null;
  const [tickets, drafts] = await Promise.all([
    Promise.resolve().then(readTickets).then((data) => (data ? hasHumanTicket(data) : null), () => null),
    Promise.resolve().then(readDrafts).then(draftsKnown, () => null),
  ]);
  return guideVisible({ tickets, drafts, hidden: memory.hidden() }) ? guideNodes({ onHide: () => memory.hide() }) : null;
}

/** The browser's local storage, or null where it is refused. */
export function localStore() {
  try { return globalThis.window?.localStorage ?? null; } catch { return null; }
}
