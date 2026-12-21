// The Plan pane: owner edits create new revisions; suggestions stay separate until reviewed.
import { el, clear } from '../dom.js';
import { message } from '../messages.js';
import { button, field, notice, panel, select, textarea } from '../components.js';
import { diagramNodes, readDiagramPlan } from '../planner-diagrams.js';
const PLAN_SECTIONS = Object.freeze(['goals', 'exclusions', 'users', 'options', 'decisions', 'risks', 'source_ids', 'acceptance_scenarios', 'dependency_proposals', 'diagrams']);

const LABELS = Object.freeze({ goals: message('plannerArtifacts.goals'), exclusions: message('plannerArtifacts.exclusions'), users: message('plannerArtifacts.users'), options: message('plannerArtifacts.options'), decisions: message('plannerArtifacts.decisions'), risks: message('plannerArtifacts.risks'), source_ids: message('plannerArtifacts.sourceIds'), acceptance_scenarios: message('plannerArtifacts.acceptance'), dependency_proposals: message('plannerArtifacts.dependencies'), diagrams: message('plannerArtifacts.alternatives') });
const sectionOptions = PLAN_SECTIONS.map((value) => ({ value, label: LABELS[value] }));
const EMPTY_DIAGRAMS = JSON.stringify({ alternatives: [], selected: null, rationale: '' }, null, 2);

function diagramEditor(state, sections, on) {
  const raw = state.sections.diagrams ?? sections.diagrams ?? EMPTY_DIAGRAMS;
  const parsed = readDiagramPlan(raw);
  const model = parsed.ok ? parsed.value : { alternatives: [], selected: null, rationale: '' };
  const selected = state.diagramSelected === undefined ? model.selected : state.diagramSelected;
  const rationale = state.diagramRationale === undefined ? model.rationale : state.diagramRationale;
  const alternatives = textarea({ name: 'planner-diagrams', rows: 8, value: raw,
    on: { input: (event) => { state.sections = { ...sections, ...state.sections, diagrams: event.target.value }; state.diagramSelected = undefined; state.diagramRationale = undefined; } } });
  const options = parsed.ok ? model.alternatives.map((alternative) => {
    const control = el('input', { type: 'radio', name: 'planner-diagram-selected', value: alternative.id,
      checked: selected === alternative.id, on: { change: () => { state.diagramSelected = alternative.id; } } });
    return el('label', { class: 'planner-diagram-choice' }, control, el('span', null, alternative.label),
      el('span', { class: 'planner-chat-meta' }, alternative.description));
  }) : [];
  const reason = textarea({ name: 'planner-diagram-rationale', rows: 2, value: rationale,
    placeholder: message('plannerArtifacts.rationaleHint'), on: { input: (event) => { state.diagramRationale = event.target.value; } } });
  return panel({ title: message('plannerArtifacts.diagrams') },
    el('p', { class: 'planner-note' }, message('plannerArtifacts.compareLocal')),
    field({ id: 'planner-diagrams', label: message('plannerArtifacts.jsonLabel'), hint: message('plannerArtifacts.jsonHint'), control: alternatives }),
    !parsed.ok ? notice({ kind: 'warning' }, el('p', null, parsed.error)) : null,
    options.length ? el('fieldset', { class: 'planner-diagram-options' }, el('legend', null, message('plannerArtifacts.choose')), ...options) : null,
    options.length ? field({ id: 'planner-diagram-rationale', label: message('plannerArtifacts.selectionRationale'), control: reason }) : null,
    parsed.ok ? el('div', { class: 'planner-diagram-previews' }, ...model.alternatives.map((alternative) => el('section', { class: 'planner-diagram-preview' },
      el('h4', null, alternative.label, alternative.id === selected ? ' · Selected' : ''),
      ...diagramNodes(alternative)))) : null,
    selected && !rationale.trim() ? el('p', { role: 'status' }, message('plannerArtifacts.addRationale')) : null,
    button({ label: message('plannerArtifacts.saveAlternatives'), variant: 'primary', disabled: !parsed.ok || Boolean(selected && !rationale.trim()), on: { click: () => on.saveDiagrams() } }));
}

export function planPaneNodes(state, on) {
  if (!state.plan) return [panel({ title: message('plannerArtifacts.plan') }, el('p', { role: 'status' }, state.problem || message('plannerArtifacts.loading')))];
  const plan = state.plan;
  const sections = plan.current?.sections ?? Object.fromEntries(PLAN_SECTIONS.map((name) => [name, '']));
  const editors = PLAN_SECTIONS.filter((name) => name !== 'diagrams').map((name) => {
    const control = textarea({ name, rows: 3, value: state.sections[name] ?? sections[name], on: { input: (event) => { state.sections = { ...sections, ...state.sections, [name]: event.target.value }; } } });
    return field({ id: `planner-plan-${name}`, label: LABELS[name], hint: name === 'source_ids' ? message('plannerArtifacts.sourceIdsHint') : undefined, control });
  });
  const section = select({ name: 'suggestion-section', options: sectionOptions, value: state.suggestionSection,
    on: { change: (event) => { state.suggestionSection = event.target.value; } } });
  const suggested = textarea({ name: 'suggestion', rows: 3, value: state.suggestionText,
    placeholder: message('plannerArtifacts.suggestion'), on: { input: (event) => { state.suggestionText = event.target.value; } } });
  const proposals = [];
  for (const proposal of plan.proposals ?? []) {
    for (const key of proposal.changes) {
      const columns = el('div', { class: 'planner-plan-diff-columns' },
        el('section', null,
          el('h5', null, message('plannerArtifacts.currentText')),
          el('pre', { class: 'planner-attachment-text' }, sections[key] || message('plannerArtifacts.empty')),
          el('h5', null, message('plannerArtifacts.proposedText')),
          el('pre', { class: 'planner-attachment-text' }, proposal.sections[key] || message('plannerArtifacts.empty'))));
      const actions = el('div', { class: 'ds-actions' },
        button({ label: message('plannerArtifacts.accept', { section: LABELS[key] }), variant: 'primary', on: { click: () => on.accept(proposal.id, key) } }),
        button({ label: message('plannerArtifacts.reject', { section: LABELS[key] }), variant: 'quiet', on: { click: () => on.reject(proposal.id, key) } }));
      proposals.push(el('article', { class: 'planner-plan-diff' },
        el('h4', null, `${message('plannerArtifacts.suggested')} ${LABELS[key]}`),
        el('p', { class: 'planner-chat-meta' }, message('plannerArtifacts.basedOn', { revision: proposal.base_revision ?? message('plannerArtifacts.basedOnEmpty') })),
        columns, actions));
    }
  }
  const revisions = plan.revisions ?? [];
  const from = select({ name: 'compare-from', options: revisions.map((rev) => ({ value: rev.id, label: message('plannerArtifacts.revisionId', { id: rev.id.slice(0, 8) }) })), value: state.compareFrom,
    on: { change: (event) => { state.compareFrom = event.target.value; } } });
  const to = select({ name: 'compare-to', options: revisions.map((rev) => ({ value: rev.id, label: message('plannerArtifacts.revisionId', { id: rev.id.slice(0, 8) }) })), value: state.compareTo,
    on: { change: (event) => { state.compareTo = event.target.value; } } });
  const commentRevision = select({ name: 'comment-revision', options: revisions.map((rev) => ({ value: rev.id, label: message('plannerArtifacts.revisionId', { id: rev.id.slice(0, 8) }) })), value: state.commentRevision,
    on: { change: (event) => { state.commentRevision = event.target.value; } } });
  const commentSection = select({ name: 'comment-section', options: sectionOptions, value: state.commentSection,
    on: { change: (event) => { state.commentSection = event.target.value; } } });
  const quote = textarea({ name: 'comment-quote', rows: 2, value: state.commentQuote,
    placeholder: message('plannerArtifacts.quoteAnchor'), on: { input: (event) => { state.commentQuote = event.target.value; } } });
  const comment = textarea({ name: 'comment', rows: 2, value: state.commentText,
    placeholder: message('plannerArtifacts.commentOn'), on: { input: (event) => { state.commentText = event.target.value; } } });
  const comparison = state.comparison
    ? el('div', { class: 'planner-plan-comparison' }, ...(state.comparison.sections.length
      ? state.comparison.sections.map((change) => el('section', null,
        el('h4', null, LABELS[change.section]),
        el('h5', null, message('plannerArtifacts.before')),
        el('pre', { class: 'planner-attachment-text' }, change.before || message('plannerArtifacts.empty')),
        el('h5', null, message('plannerArtifacts.after')),
        el('pre', { class: 'planner-attachment-text' }, change.after || message('plannerArtifacts.empty'))))
      : [el('p', null, message('plannerArtifacts.same'))])) : null;
  const comparisonPanel = revisions.length > 1 ? panel({ title: message('plannerArtifacts.compare') },
    field({ id: 'planner-compare-from', label: message('plannerArtifacts.from'), control: from }),
    field({ id: 'planner-compare-to', label: message('plannerArtifacts.to'), control: to }),
    button({ label: message('plannerArtifacts.compareButton'), on: { click: () => on.compare() } }), comparison) : null;
  const revisionList = el('ul', { class: 'planner-plan-revisions' }, ...revisions.slice().reverse().map((rev) => el('li', null,
    el('span', null, `${rev.id.slice(0, 8)} · ${rev.reason} · ${rev.created_at}`),
    rev.id === plan.current?.id ? el('span', { class: 'planner-chat-meta' }, message('plannerArtifacts.current')) : button({ label: message('plannerArtifacts.restore'), variant: 'quiet', on: { click: () => on.restore(rev.id) } }))));
  const commentsList = el('ul', { class: 'planner-plan-comments' }, ...(plan.comments ?? []).map((item) => el('li', null,
    el('blockquote', null, item.quote), el('p', null, item.text), el('p', { class: 'planner-chat-meta' }, `${LABELS[item.section]} · revision ${item.revision.slice(0, 8)}`))));
  // The plan is read when its sheet opens; there is no manual reload (TASK-CS2-011).
  return [panel({ title: message('plannerArtifacts.plan') },
    state.problem ? notice({ kind: 'warning' }, el('p', null, state.problem)) : null,
    el('p', { class: 'planner-chat-meta' }, plan.current ? message('plannerArtifacts.revisionCount', { id: plan.current.id.slice(0, 8), count: plan.revisions.length }) : message('plannerArtifacts.noRevision')),
    state.conflict ? notice({ kind: 'warning', title: message('plannerArtifacts.conflict') }, el('p', null, message('plannerArtifacts.conflictHelp'))) : null,
    el('form', { class: 'planner-plan-editor', on: { submit: (event) => { event.preventDefault(); on.save(); } } },
      ...editors, button({ label: message('plannerArtifacts.saveEdits'), type: 'submit', variant: 'primary' })),
    diagramEditor(state, sections, on),
    panel({ title: message('plannerArtifacts.proposeEdit') },
      el('p', { class: 'planner-note' }, message('plannerArtifacts.suggestHelp')),
      field({ id: 'planner-suggest-section', label: message('plannerArtifacts.section'), control: section }),
      field({ id: 'planner-suggest-text', label: message('plannerArtifacts.proposed'), control: suggested }),
      button({ label: message('plannerArtifacts.showDiff'), variant: 'secondary', on: { click: () => on.propose() } })),
    proposals.length ? panel({ title: message('plannerArtifacts.review') }, ...proposals) : null,
    comparisonPanel,
    revisions.length ? panel({ title: message('plannerArtifacts.restoreRevision') }, revisionList) : null,
    revisions.length ? panel({ title: message('plannerArtifacts.comments') },
      field({ id: 'planner-comment-revision', label: message('plannerArtifacts.revision'), control: commentRevision }),
      field({ id: 'planner-comment-section', label: message('plannerArtifacts.section'), control: commentSection }),
      field({ id: 'planner-comment-quote', label: message('plannerArtifacts.exactAnchor'), control: quote }),
      field({ id: 'planner-comment-text', label: message('plannerArtifacts.comment'), control: comment }),
      button({ label: message('plannerArtifacts.addComment'), on: { click: () => on.comment() } }),
      commentsList) : null)];
}

export function mountPlanPane(container, { api, draftId }) {
  const state = { plan: null, sections: {}, problem: null, conflict: false, suggestionSection: 'goals', suggestionText: '', compareFrom: '', compareTo: '', commentRevision: '', commentSection: 'goals', commentQuote: '', commentText: '', comparison: null, closed: false };
  const paint = () => { if (!state.closed) { clear(container); container.append(...planPaneNodes(state, on)); } };
  const update = (result) => {
    state.problem = result.ok ? null : result.text;
    if (!result.ok && result.code === 'stale_version') { state.conflict = true; if (result.body?.plan) state.plan = result.body.plan; }
    else if (result.ok) { state.plan = result.body.plan; state.conflict = false; state.sections = { ...(state.plan.current?.sections ?? {}) }; }
    if (result.ok && state.plan?.current) {
      if (!state.compareFrom) state.compareFrom = state.plan.revisions[0]?.id ?? '';
      state.compareTo = state.plan.current.id;
      state.commentRevision = state.plan.current.id;
    }
    paint();
    return result.ok;
  };
  // Reading the plan again keeps what the owner typed but has not saved yet.
  const reload = async () => {
    const before = JSON.stringify(state.plan?.current?.sections ?? {});
    const result = await api.plan(draftId);
    if (result.ok && (!state.plan || JSON.stringify(state.sections) === before)) state.sections = { ...(result.body.plan.current?.sections ?? {}) };
    return update(result);
  };
  const on = {
    async save() { update(await api.planAction(draftId, 'edit', { version: state.plan.version, sections: state.sections })); },
    async saveDiagrams() {
      const parsed = readDiagramPlan(state.sections.diagrams ?? state.plan.current?.sections.diagrams ?? EMPTY_DIAGRAMS);
      if (!parsed.ok) { state.problem = parsed.error; paint(); return; }
      const sections = { ...(state.plan.current?.sections ?? Object.fromEntries(PLAN_SECTIONS.map((key) => [key, '']))), ...state.sections,
        diagrams: JSON.stringify({ ...parsed.value, selected: state.diagramSelected === undefined ? parsed.value.selected : state.diagramSelected,
          rationale: state.diagramRationale === undefined ? parsed.value.rationale : state.diagramRationale }) };
      update(await api.planAction(draftId, 'edit', { version: state.plan.version, sections }));
    },
    async propose() {
      const current = state.plan.current?.sections ?? Object.fromEntries(PLAN_SECTIONS.map((key) => [key, '']));
      update(await api.planAction(draftId, 'suggest', { version: state.plan.version, base_revision: state.plan.current?.id ?? null,
        sections: { ...current, [state.suggestionSection]: state.suggestionText } }));
    },
    async accept(proposal, section) { update(await api.planAction(draftId, 'accept', { version: state.plan.version, proposal, section })); },
    async reject(proposal, section) { update(await api.planAction(draftId, 'reject', { version: state.plan.version, proposal, section })); },
    async restore(revision) { update(await api.planAction(draftId, 'restore', { version: state.plan.version, revision })); },
    async compare() {
      const result = await api.comparePlan(draftId, state.compareFrom, state.compareTo);
      state.problem = result.ok ? null : result.text;
      state.comparison = result.ok ? result.body.comparison : null;
      paint();
    },
    async comment() {
      const rev = state.plan.revisions.find((item) => item.id === state.commentRevision);
      const text = rev?.sections[state.commentSection];
      const start = text?.indexOf(state.commentQuote) ?? -1;
      if (start < 0 || !state.commentQuote) { state.problem = message('plannerArtifacts.exactMustAppear'); paint(); return; }
      const result = await api.planAction(draftId, 'comment', { version: state.plan.version, revision: rev.id, section: state.commentSection,
        start, end: start + state.commentQuote.length, quote: state.commentQuote, text: state.commentText });
      if (update(result)) { state.commentQuote = ''; state.commentText = ''; paint(); }
    },
  };
  reload();
  return {
    /** The plan sheet opened: read the plan again. */
    open: () => reload(),
    suggest(text) { state.suggestionText = text; state.suggestionSection = 'goals'; paint(); },
    leave() { state.closed = true; },
  };
}
