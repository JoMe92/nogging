// The plan reader at #/plan/<change> (TASK-CAX-004, console-agentic-ux Decision 6): a change's
// proposal, design, tasks and spec deltas as they are on local `develop`, from
// GET /api/v1/plans/<change>, in the tabs Vorschlag, Design, Aufgaben and Anforderungen. Text goes
// through the chat's text-only Markdown renderer, so markup stays characters. Each heading offers
// "Kommentar an Planner": a link to the "Neue Idee" form with the passage quoted, which sends
// nothing by itself. The page reads once on arrival and has no control that changes state.
import { registerView } from '../router.js';
import { message } from '../messages.js';
import { el, clear } from '../dom.js';
import { emptyState, errorState, loadingState, notice, pageHeading, tab, tabs } from '../components.js';
import { readJson } from '../ticket-read.js';
import { renderChatMarkdown, splitHeadings } from '../chat-markdown.js';
import { PLAN_TABS, commentHref, planHref, planTab, shortCommit, tabDocuments } from '../plan-reader.js';

/** One heading section: the heading as text, its comment link, and the body rendered as text. */
function sectionNodes(section, { change, name, level }) {
  const nodes = [];
  if (section.heading !== null) {
    const tag = `h${Math.min(6, Math.max(level, section.level + level - 1))}`;
    nodes.push(el('div', { class: 'plan-heading-row' },
      el(tag, { class: 'plan-heading' }, section.heading),
      el('a', { class: 'plan-comment', href: commentHref({ change, document: name, heading: section.heading, body: section.body }),
        'aria-label': message('plan.commentLabel', { heading: section.heading }), 'data-plan-comment': '' }, message('plan.comment'))));
  }
  if (section.body) nodes.push(renderChatMarkdown(section.body));
  return nodes;
}

/** One document: its own heading in the Anforderungen tab, a cut-short notice, then its sections. */
function documentNodes(doc, change, many) {
  return el('article', { class: 'plan-document', 'data-plan-document': doc.kind },
    many ? el('h2', { class: 'plan-document-title' }, doc.name) : null,
    doc.truncated ? notice({ kind: 'warning' }, el('p', null, message('plan.truncated'))) : null,
    ...splitHeadings(doc.text).flatMap((section) => sectionNodes(section, { change, name: doc.name, level: many ? 3 : 2 })));
}

/** The page for one answer of /api/v1/plans/<change>, showing the tab `tabId`. */
export function planNodes(data, tabId) {
  const change = String(data?.change ?? '');
  const current = planTab(tabId);
  const commit = shortCommit(data?.commit);
  const documents = tabDocuments(data, current);
  const many = current.id === 'specs';
  return [
    pageHeading(message('plan.title', { change })),
    el('p', { class: 'plan-source', 'data-plan-commit': commit ?? '' },
      commit ? message('plan.commit', { commit }) : '', data?.archived ? ` ${message('plan.archived')}` : ''),
    tabs(message('plan.tabs'), PLAN_TABS.map((entry) =>
      tab({ label: entry.label, href: planHref(change, entry.id), current: entry.id === current.id, 'data-plan-tab': entry.id })), { bar: true }),
    data?.truncated ? notice({ kind: 'warning' }, el('p', null, message('plan.answerTruncated'))) : null,
    el('p', { class: 'ds-hint plan-comment-hint' }, message('plan.commentHint')),
    documents.length
      ? el('div', { class: 'plan-body' }, documents.map((doc) => documentNodes(doc, change, many)))
      : emptyState({ title: current.label, text: message('plan.none') }),
  ].filter(Boolean);
}

registerView('plan', {
  title: 'Plan',
  render(container, params) {
    const body = el('div', { class: 'plan-reader' }, loadingState({ text: message('plan.loading') }));
    container.append(body);
    let closed = false;
    this.leave = () => { closed = true; };
    readJson(`/api/v1/plans/${encodeURIComponent(params.change)}`).then((answer) => {
      if (closed) return;
      clear(body);
      if (answer.failure) {
        body.append(errorState({ title: message('plan.title', { change: params.change }),
          text: answer.status === 404 ? message('plan.unknown') : answer.failure }),
        el('p', null, el('a', { href: '#/roadmap' }, message('plan.back'))));
        return;
      }
      body.append(...planNodes(answer.body.data, params.tab));
    });
  },
});
