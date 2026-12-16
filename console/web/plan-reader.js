// The plan reader at #/plan/<change> (TASK-CAX-004, console-agentic-ux Decision 6), as pure rules:
// its four tabs, its addresses, and the text "Kommentar an Planner" carries into the "Neue Idee"
// form. No DOM here, so the node tests run it directly.
//
// Security: a comment only opens `#/planner/new?q=` with the quoted passage; that form never acts
// by itself (new-idea.js), so commenting sends nothing.
import { PREFILL_MAX } from './new-idea.js';
import { message } from './messages.js';

/** A change name as `nogg api plan` takes it: kebab case, like `board-filters`. */
export const CHANGE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The four tabs, in order: the tab id, its label from the message table and the document kinds it shows. */
export const PLAN_TABS = Object.freeze([
  Object.freeze({ id: 'proposal', label: message('plan.tab.proposal'), kinds: Object.freeze(['proposal']) }),
  Object.freeze({ id: 'design', label: message('plan.tab.design'), kinds: Object.freeze(['design']) }),
  Object.freeze({ id: 'tasks', label: message('plan.tab.tasks'), kinds: Object.freeze(['tasks']) }),
  Object.freeze({ id: 'specs', label: message('plan.tab.specs'), kinds: Object.freeze(['spec']) }),
]);

/** The tab a `tab` parameter names, else the first. */
export function planTab(id) {
  return PLAN_TABS.find((tab) => tab.id === id) ?? PLAN_TABS[0];
}

/** The reader's address of a change (and a tab), or null for a name that is no change name. */
export function planHref(change, tab = null) {
  if (typeof change !== 'string' || !CHANGE_NAME.test(change) || change === 'archive') return null;
  const known = tab && PLAN_TABS.some((entry) => entry.id === tab) && tab !== PLAN_TABS[0].id ? tab : null;
  return `#/plan/${change}${known ? `?tab=${known}` : ''}`;
}

/** The document of an answer a tab shows, each with the name it is quoted by. */
export function tabDocuments(data, tab) {
  const documents = Array.isArray(data?.documents) ? data.documents : [];
  return documents
    .filter((doc) => doc && typeof doc.text === 'string' && tab.kinds.includes(doc.kind))
    .map((doc) => ({ ...doc, name: doc.kind === 'spec' && typeof doc.capability === 'string'
      ? `Anforderungen ${doc.capability}` : tab.label }));
}

/** The commit an answer names, shortened to 12 characters, or null. */
export function shortCommit(commit) {
  return typeof commit === 'string' && /^[0-9a-f]{40,64}$/.test(commit) ? commit.slice(0, 12) : null;
}

/** The longest passage quoted, so the change, the document and the owner's own words still fit. */
export const QUOTE_MAX = 1500;

/**
 * The text a comment on one heading puts into the "Neue Idee" field: who it is about (change and
 * document), the heading and its passage quoted line by line, and an empty line for the owner's
 * words. Cut to the prefill's own limit.
 */
export function commentText({ change, document, heading, body }) {
  const whole = `${heading ? `${heading}\n` : ''}${String(body ?? '')}`.trim();
  const passage = [...whole].slice(0, QUOTE_MAX).join('');
  const quoted = passage.split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n');
  const text = `Kommentar zu ${document} von ${change}:\n\n${quoted}${passage.length < whole.length ? '\n> …' : ''}\n\n`;
  return [...text].slice(0, PREFILL_MAX).join('');
}

/** The address "Kommentar an Planner" opens: the "Neue Idee" form, prefilled and nothing sent. */
export function commentHref(parts) {
  return `#/planner/new?q=${encodeURIComponent(commentText(parts))}`;
}
