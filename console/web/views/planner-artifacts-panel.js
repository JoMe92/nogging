// The Plan pane: owner edits create new revisions; suggestions stay separate until reviewed.
import { el, clear } from '../dom.js';
import { button, field, notice, panel, select, textarea } from '../components.js';
import { diagramNodes, readDiagramPlan } from '../planner-diagrams.js';
const PLAN_SECTIONS = Object.freeze(['goals', 'exclusions', 'users', 'options', 'decisions', 'risks', 'source_ids', 'acceptance_scenarios', 'dependency_proposals', 'diagrams']);

const LABELS = Object.freeze({ goals: 'Goals', exclusions: 'Exclusions', users: 'Users', options: 'Options', decisions: 'Decisions', risks: 'Risks', source_ids: 'Source IDs', acceptance_scenarios: 'Acceptance scenarios', dependency_proposals: 'Dependency proposals', diagrams: 'Interface alternatives' });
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
    placeholder: 'Why is this the best fit for the stated needs?', on: { input: (event) => { state.diagramRationale = event.target.value; } } });
  return panel({ title: 'Architecture diagrams and interface alternatives' },
    el('p', { class: 'planner-note' }, 'Compare local graph or screen layouts. Saving a choice and its rationale creates an immutable plan revision.'),
    field({ id: 'planner-diagrams', label: 'Alternatives (bounded JSON)', hint: 'Use local node IDs, labels, coordinates and connections. Graph and screen layouts use the same keyboard and text controls.', control: alternatives }),
    !parsed.ok ? notice({ kind: 'warning' }, el('p', null, parsed.error)) : null,
    options.length ? el('fieldset', { class: 'planner-diagram-options' }, el('legend', null, 'Choose an alternative'), ...options) : null,
    options.length ? field({ id: 'planner-diagram-rationale', label: 'Selection rationale', control: reason }) : null,
    parsed.ok ? el('div', { class: 'planner-diagram-previews' }, ...model.alternatives.map((alternative) => el('section', { class: 'planner-diagram-preview' },
      el('h4', null, alternative.label, alternative.id === selected ? ' · Selected' : ''),
      ...diagramNodes(alternative)))) : null,
    selected && !rationale.trim() ? el('p', { role: 'status' }, 'Add a rationale before saving the selected alternative.') : null,
    button({ label: 'Save alternatives and selection as a revision', variant: 'primary', disabled: !parsed.ok || Boolean(selected && !rationale.trim()), on: { click: () => on.saveDiagrams() } }));
}

export function planPaneNodes(state, on) {
  if (!state.plan) return [panel({ title: 'Plan' }, el('p', { role: 'status' }, state.problem || 'Loading the current plan…'))];
  const plan = state.plan;
  const sections = plan.current?.sections ?? Object.fromEntries(PLAN_SECTIONS.map((name) => [name, '']));
  const editors = PLAN_SECTIONS.filter((name) => name !== 'diagrams').map((name) => {
    const control = textarea({ name, rows: 3, value: state.sections[name] ?? sections[name], on: { input: (event) => { state.sections = { ...sections, ...state.sections, [name]: event.target.value }; } } });
    return field({ id: `planner-plan-${name}`, label: LABELS[name], hint: name === 'source_ids' ? 'Use IDs from Sources; this does not attach or share them.' : undefined, control });
  });
  const section = select({ name: 'suggestion-section', options: sectionOptions, value: state.suggestionSection,
    on: { change: (event) => { state.suggestionSection = event.target.value; } } });
  const suggested = textarea({ name: 'suggestion', rows: 3, value: state.suggestionText,
    placeholder: 'Paste or write one proposed section edit from the chat.', on: { input: (event) => { state.suggestionText = event.target.value; } } });
  const proposals = [];
  for (const proposal of plan.proposals ?? []) {
    for (const key of proposal.changes) {
      proposals.push(el('article', { class: 'planner-plan-diff' },
        el('h4', null, `Suggested ${LABELS[key]}`),
        el('p', { class: 'planner-chat-meta' }, `Based on ${proposal.base_revision ?? 'the empty plan'}`),
        el('div', { class: 'planner-plan-diff-columns' },
          el('section', null, el('h5', null, 'Current text'), el('pre', { class: 'planner-attachment-text' }, sections[key] || '(empty)'),
            el('h5', null, 'Proposed text'), el('pre', { class: 'planner-attachment-text' }, proposal.sections[key] || '(empty)'))),
        el('div', { class: 'ds-actions' },
          button({ label: `Accept ${LABELS[key]}`, variant: 'primary', on: { click: () => on.accept(proposal.id, key) } }),
          button({ label: `Reject ${LABELS[key]}`, variant: 'quiet', on: { click: () => on.reject(proposal.id, key) } }))));
    }
  }
  const revisions = plan.revisions ?? [];
  const from = select({ name: 'compare-from', options: revisions.map((rev) => ({ value: rev.id, label: `Revision ${rev.id.slice(0, 8)}` })), value: state.compareFrom,
    on: { change: (event) => { state.compareFrom = event.target.value; } } });
  const to = select({ name: 'compare-to', options: revisions.map((rev) => ({ value: rev.id, label: `Revision ${rev.id.slice(0, 8)}` })), value: state.compareTo,
    on: { change: (event) => { state.compareTo = event.target.value; } } });
  const commentRevision = select({ name: 'comment-revision', options: revisions.map((rev) => ({ value: rev.id, label: `Revision ${rev.id.slice(0, 8)}` })), value: state.commentRevision,
    on: { change: (event) => { state.commentRevision = event.target.value; } } });
  const commentSection = select({ name: 'comment-section', options: sectionOptions, value: state.commentSection,
    on: { change: (event) => { state.commentSection = event.target.value; } } });
  const quote = textarea({ name: 'comment-quote', rows: 2, value: state.commentQuote,
    placeholder: 'Select the exact text to anchor this comment.', on: { input: (event) => { state.commentQuote = event.target.value; } } });
  const comment = textarea({ name: 'comment', rows: 2, value: state.commentText,
    placeholder: 'Comment on this text.', on: { input: (event) => { state.commentText = event.target.value; } } });
  const comparisonPanel = revisions.length > 1 ? panel({ title: 'Compare revisions' },
    field({ id: 'planner-compare-from', label: 'From', control: from }), field({ id: 'planner-compare-to', label: 'To', control: to }),
    button({ label: 'Compare', on: { click: () => on.compare() } }),
    state.comparison ? el('div', { class: 'planner-plan-comparison' }, ...(state.comparison.sections.length
      ? state.comparison.sections.map((change) => el('section', null, el('h4', null, LABELS[change.section]),
        el('h5', null, 'Before'), el('pre', { class: 'planner-attachment-text' }, change.before || '(empty)'),
        el('h5', null, 'After'), el('pre', { class: 'planner-attachment-text' }, change.after || '(empty)')))
      : [el('p', null, 'These revisions have the same section text.')])) : null) : null;
  const revisionList = el('ul', { class: 'planner-plan-revisions' }, ...revisions.slice().reverse().map((rev) => el('li', null,
    el('span', null, `${rev.id.slice(0, 8)} · ${rev.reason} · ${rev.created_at}`),
    rev.id === plan.current?.id ? el('span', { class: 'planner-chat-meta' }, 'Current') : button({ label: 'Restore as new revision', variant: 'quiet', on: { click: () => on.restore(rev.id) } }))));
  const commentsList = el('ul', { class: 'planner-plan-comments' }, ...(plan.comments ?? []).map((item) => el('li', null,
    el('blockquote', null, item.quote), el('p', null, item.text), el('p', { class: 'planner-chat-meta' }, `${LABELS[item.section]} · revision ${item.revision.slice(0, 8)}`))));
  return [panel({ title: 'Plan', actions: [button({ label: 'Reload plan', variant: 'quiet', on: { click: () => on.reload() } })] },
    state.problem ? notice({ kind: 'warning' }, el('p', null, state.problem)) : null,
    el('p', { class: 'planner-chat-meta' }, plan.current ? `Revision ${plan.current.id.slice(0, 8)} · ${plan.revisions.length} saved` : 'No plan revision yet. Chat and Sources remain private to this draft.'),
    state.conflict ? notice({ kind: 'warning', title: 'The plan changed in another tab' }, el('p', null, 'Your unsaved text stays here. Reload to review the saved revision before saving.')) : null,
    el('form', { class: 'planner-plan-editor', on: { submit: (event) => { event.preventDefault(); on.save(); } } },
      ...editors, button({ label: 'Save manual edits as a revision', type: 'submit', variant: 'primary' })),
    diagramEditor(state, sections, on),
    panel({ title: 'Propose a section edit' },
      el('p', { class: 'planner-note' }, 'Use a suggestion from chat or edit it here. It stays separate until you accept or reject each changed section.'),
      field({ id: 'planner-suggest-section', label: 'Section', control: section }),
      field({ id: 'planner-suggest-text', label: 'Proposed text', control: suggested }),
      button({ label: 'Show proposed diff', variant: 'secondary', on: { click: () => on.propose() } })),
    proposals.length ? panel({ title: 'Review proposed changes' }, ...proposals) : null,
    comparisonPanel,
    revisions.length ? panel({ title: 'Restore a revision' }, revisionList) : null,
    revisions.length ? panel({ title: 'Comments' },
      field({ id: 'planner-comment-revision', label: 'Revision', control: commentRevision }),
      field({ id: 'planner-comment-section', label: 'Section', control: commentSection }),
      field({ id: 'planner-comment-quote', label: 'Exact text anchor', control: quote }),
      field({ id: 'planner-comment-text', label: 'Comment', control: comment }),
      button({ label: 'Add comment', on: { click: () => on.comment() } }),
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
  const reload = async () => {
    const result = await api.plan(draftId);
    if (result.ok) state.sections = { ...(result.body.plan.current?.sections ?? {}) };
    return update(result);
  };
  const on = {
    reload,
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
      if (start < 0 || !state.commentQuote) { state.problem = 'The exact text must appear in the selected revision and section.'; paint(); return; }
      const result = await api.planAction(draftId, 'comment', { version: state.plan.version, revision: rev.id, section: state.commentSection,
        start, end: start + state.commentQuote.length, quote: state.commentQuote, text: state.commentText });
      if (update(result)) { state.commentQuote = ''; state.commentText = ''; paint(); }
    },
  };
  reload();
  return {
    suggest(text) { state.suggestionText = text; state.suggestionSection = 'goals'; paint(); },
    leave() { state.closed = true; },
  };
}
