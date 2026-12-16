// What the owner attaches to a planning draft (console-product-workspace TASK-NCW-010): files and
// screenshots, and records chosen from the project (a source line range, a change, a Bead, a
// discovery), each shown with its revision, a preview, what the planner cannot read of it, and
// Remove. Everything goes with the next message as quoted evidence, once. A file is checked here
// first (type and size) and again on the host, which also strips image metadata and refuses
// active content.
//
// The builders are pure (state in, nodes out) and take callbacks, so the tests render them on the
// fake document; mountContext() is the controller. Text from a file or a record is only ever a
// text node; an image preview is an <img> of the Console's own sandboxed preview route.
import { el, clear } from '../dom.js';
import { button, field, input, notice, panel, select, textarea } from '../components.js';
import { fileProblem } from '../planner-client.js';
import { sha256Hex } from '../planner-resume.js';
import { message as t } from '../messages.js';

export const KINDS = Object.freeze([
  { value: 'source', label: t('plannerContext.kind.source') }, { value: 'change', label: t('plannerContext.kind.change') },
  { value: 'bead', label: t('plannerContext.kind.bead') }, { value: 'discovery', label: t('plannerContext.kind.discovery') },
]);
export const ACCEPT = '.txt,.md,.markdown,.pdf,.png,.jpg,.jpeg';
export const CONTEXT_NOTE = t('plannerContext.note');

const sizeText = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MiB` : bytes >= 1024 ? `${Math.round(bytes / 1024)} KiB` : t('plannerContext.bytes', { count: bytes }));

/** One attachment: what it is, its revision, whether it was sent, its preview and its limits. */
export function attachmentNode(item, { previewHref, remove, refreshSource, proposal, pinRefresh }) {
  const facts = [t('plannerContext.sourceId', { id: item.id }), item.reference ? t('plannerContext.refAt', { kind: item.reference.kind, revision: item.reference.revision }) : item.kind.toUpperCase(), sizeText(item.size)];
  if (item.width) facts.push(`${item.width}\u00d7${item.height} px`);
  if (item.pages) facts.push(t(item.pages === 1 ? 'plannerContext.page' : 'plannerContext.pages', { count: item.pages }));
  if (item.metadata_removed) facts.push(t('plannerContext.metadata', { size: sizeText(item.metadata_removed) }));
  const preview = item.preview === 'image'
    ? el('img', { class: 'planner-attachment-image', src: previewHref(item.id), alt: t('plannerContext.previewOf', { name: item.name }), loading: 'lazy' })
    : item.preview ? el('details', null, el('summary', null, t('plannerContext.preview')), el('pre', { class: 'planner-attachment-text' }, item.preview)) : null;
  return el('li', { class: 'planner-attachment', 'data-state': item.state },
    el('p', { class: 'planner-attachment-name' }, item.name),
    el('p', { class: 'planner-chat-meta' }, `${facts.join(' \u00b7 ')} \u00b7 ${item.state === 'sent' ? t('plannerContext.sent') : t('plannerContext.goesNext')}`),
    item.reference?.claim ? el('p', { class: 'planner-chat-meta' }, t('plannerContext.supports', { claim: item.reference.claim })) : null,
    item.source_state === 'changed' ? el('p', { class: 'planner-chat-meta', role: 'status' }, t('plannerContext.sourceChanged')) : null,
    item.source_state === 'missing' ? el('p', { class: 'planner-chat-meta', role: 'status' }, t('plannerContext.sourceMissing')) : null,
    item.source_state === 'unknown' ? el('p', { class: 'planner-chat-meta', role: 'status' }, t('plannerContext.sourceUnknown')) : null,
    preview,
    ...item.limits.map((text) => el('p', { class: 'planner-chat-meta' }, text)),
    item.reference?.kind === 'source' ? el('div', { class: 'ds-actions' }, button({ label: t('plannerContext.proposeRefresh'), variant: 'secondary', on: { click: () => refreshSource(item) } })) : null,
    proposal ? el('details', { open: true }, el('summary', null, t('plannerContext.proposed', { commit: proposal.commit })),
      el('pre', { class: 'planner-attachment-text' }, proposal.text),
      proposal.changed ? button({ label: t('plannerContext.pinRefreshed'), variant: 'primary', on: { click: () => pinRefresh(item, proposal) } }) : el('p', { class: 'planner-chat-meta' }, t('plannerContext.current'))) : null,
    item.state === 'sent' && item.reference?.kind !== 'source' ? null : el('div', { class: 'ds-actions' }, button({ label: t('plannerContext.remove'), variant: 'quiet', on: { click: () => remove(item) } })));
}

/** The chooser's results: directories open, a file offers a line range, a record offers Attach. */
export function choiceNodes(state, on) {
  const found = state.choices;
  if (!found) return [];
  if (found.kind === 'tree') {
    const up = found.path ? [el('li', null, button({ label: t('plannerContext.up'), variant: 'quiet', on: { click: () => on.open(found.path.split('/').slice(0, -1).join('/')) } }))] : [];
    return [el('p', { class: 'planner-chat-meta' }, t('plannerContext.atCommit', { path: found.path || t('plannerContext.root'), revision: found.revision })),
      el('ul', { class: 'planner-choices' }, ...up, ...found.entries.map((entry) => el('li', null,
        button({ label: entry.tree ? `${entry.name}/` : entry.name, variant: 'quiet', on: { click: () => on.open(entry.path) } }))))];
  }
  if (found.kind === 'blob') {
    const start = input({ type: 'number', name: 'start', min: '1', value: String(found.start) });
    const count = input({ type: 'number', name: 'count', min: '1', max: '400', value: String(found.end - found.start + 1) });
    const range = () => ({ start: Number(start.value) || 1, count: Number(count.value) || 1 });
    return [el('p', { class: 'planner-chat-meta' }, t('plannerContext.lines', { path: found.path, start: found.start, end: found.end, total: found.total_lines, revision: found.revision })),
      el('pre', { class: 'planner-attachment-text' }, found.text),
      el('div', { class: 'planner-range' },
        field({ id: 'planner-range-start', label: t('plannerContext.firstLine'), control: start }),
        field({ id: 'planner-range-count', label: t('plannerContext.lineCount'), control: count })),
      el('div', { class: 'ds-actions' },
        button({ label: t('plannerContext.showLines'), variant: 'secondary', on: { click: () => on.open(found.path, range()) } }),
        button({ label: t('plannerContext.pinLines'), variant: 'primary', on: { click: () => on.attach({ kind: 'source', path: found.path, start: found.start, count: found.end - found.start + 1, commit: found.commit }) } }),
        button({ label: t('plannerContext.backFolder'), variant: 'quiet', on: { click: () => on.open(found.path.split('/').slice(0, -1).join('/')) } }))];
  }
  if (found.kind === 'search') return [el('p', { class: 'planner-chat-meta' }, `${t('plannerContext.matches', { count: found.results.length, path: found.path || t('plannerContext.rootLower'), commit: found.commit })}${found.truncated ? t('plannerContext.truncated') : ''}`),
    ...found.results.map((item) => el('article', { class: 'planner-source-result' },
      el('p', { class: 'planner-choice-title' }, t('plannerContext.resultLines', { path: item.path, start: item.start, end: item.end })),
      el('pre', { class: 'planner-attachment-text' }, item.text),
      button({ label: t('plannerContext.pinEvidence'), variant: 'secondary', on: { click: () => on.attach({
        kind: 'source', path: item.path, start: item.start, count: item.end - item.start + 1, commit: item.commit,
      }) } })))];
  if (!found.items.length) return [el('p', { class: 'planner-chat-meta' }, t('plannerContext.noMatch'))];
  return [el('p', { class: 'planner-chat-meta' }, `${t('plannerContext.read', { at: found.fetched_at })}${found.stale ? t('plannerContext.stale') : ''}`),
    el('ul', { class: 'planner-choices' }, ...found.items.map((item) => el('li', null,
      el('span', { class: 'planner-choice-title' }, `${item.id === item.title ? item.id : `${item.id} \u2013 ${item.title}`} (${item.revision})`),
      button({ label: t('plannerContext.attach'), variant: 'secondary', on: { click: () => on.attach({ kind: found.kind, id: item.id }) } }))))];
}

/** The whole panel for one state. */
export function contextNodes(state, on) {
  const file = input({ type: 'file', name: 'attachment', accept: ACCEPT, on: { change: (event) => on.file(event.target.files?.[0] ?? null) } });
  const kind = select({ name: 'kind', value: state.kind, options: KINDS, on: { change: (event) => on.kind(event.target.value) } });
  const query = input({ type: 'search', name: 'q', value: state.query, placeholder: t('plannerContext.filterPlaceholder') });
  const scope = input({ type: 'text', name: 'scope', value: state.sourcePath, placeholder: t('plannerContext.scopePlaceholder') });
  const claim = textarea({ name: 'claim', rows: 2, value: state.claim, maxlength: '240', placeholder: t('plannerContext.claimPlaceholder') });
  const limits = state.limits ? t('plannerContext.limits', { count: state.limits.attachments, size: sizeText(state.limits.file_bytes), prompt: sizeText(state.limits.prompt_bytes) }) : '';
  return [
    el('p', { class: 'planner-note' }, CONTEXT_NOTE),
    limits ? el('p', { class: 'planner-chat-meta' }, limits) : null,
    state.problem ? notice({ kind: 'danger', title: t('plannerContext.notAttached') }, el('p', null, state.problem)) : null,
    state.progress ? el('p', { class: 'planner-chat-meta', role: 'status' }, state.progress) : null,
    el('ul', { class: 'planner-attachments' }, ...state.attachments.map((item) => attachmentNode(item, { ...on, proposal: on.proposal?.(item) ?? null }))),
    field({ id: 'planner-attach-file', label: t('plannerContext.attachFile'), control: file }),
    el('form', { class: 'planner-chooser', on: { submit: (event) => { event.preventDefault(); on.find(query.value, scope.value, claim.value); } } },
      field({ id: 'planner-attach-kind', label: t('plannerContext.attachProject'), control: kind }),
      state.kind === 'source' ? field({ id: 'planner-source-scope', label: t('plannerContext.folder'), control: scope }) : field({ id: 'planner-attach-q', label: t('plannerContext.filter'), control: query }),
      state.kind === 'source' ? field({ id: 'planner-source-query', label: t('plannerContext.searchText'), control: query }) : null,
      state.kind === 'source' ? field({ id: 'planner-source-claim', label: t('plannerContext.claim'), control: claim }) : null,
      el('div', { class: 'ds-actions' }, button({ label: state.kind === 'source' ? t('plannerContext.searchProject') : t('plannerContext.find'), variant: 'secondary', type: 'submit' }),
        state.kind === 'source' ? button({ label: t('plannerContext.browse'), variant: 'quiet', on: { click: () => on.find('', scope.value, claim.value) } }) : null)),
    ...choiceNodes(state, on),
    publicResearchNodes(state, on),
    comparisonNodes(state, on),
  ];
}

/** A bounded alternatives comparison. Public queries are previewed exactly before consent. */
export function comparisonNodes(state, on) {
  const mode = select({ name: 'comparison-mode', value: state.compareMode ?? 'project', options: [
    { value: 'project', label: t('plannerContext.mode.project') }, { value: 'auto', label: t('plannerContext.mode.auto') },
    { value: 'research', label: t('plannerContext.mode.research') }, { value: 'deep', label: t('plannerContext.mode.deep') },
  ], on: { change: (event) => on.setCompareMode(event.target.value) } });
  const alternatives = textarea({ name: 'comparison-alternatives', rows: 4, maxlength: '4000',
    value: state.compareText ?? '', placeholder: t('plannerContext.altPlaceholder') });
  const calls = input({ type: 'number', name: 'comparison-calls', min: '1', max: '10', value: String(state.compareMaxCalls ?? 4) });
  const seconds = input({ type: 'number', name: 'comparison-seconds', min: '1', max: '600', value: String(state.compareMaxSeconds ?? 60) });
  const spend = input({ type: 'number', name: 'comparison-spend', min: '0.01', max: '100', step: '0.01', value: String(state.compareMaxSpend ?? '') });
  const optIn = input({ type: 'checkbox', name: 'comparison-auto-opt-in', checked: state.autoOptIn === true,
    on: { change: (event) => on.setAutoOptIn(event.target.checked) } });
  const saved = (state.comparisons ?? []).map((record) => el('article', { class: 'planner-source-result' },
    el('h4', null, t('plannerContext.comparison', { mode: record.mode, status: record.status })),
    el('p', { class: 'planner-chat-meta' }, `${t('plannerContext.calls', { calls: record.calls, seconds: record.elapsed_seconds, spend: record.spent_usd === null ? t('plannerContext.spendUnknown') : `$${Number(record.spent_usd ?? 0).toFixed(2)}` })}${record.stop_reason ? t('plannerContext.stopped', { reason: record.stop_reason }) : ''}`),
    ...(record.results ?? []).map((result) => el('section', null,
      el('strong', null, result.name), result.status === 'failed' ? el('p', { role: 'status' }, t('plannerContext.sourceFailed', { error: result.error })) : null,
      ...(result.project_sources ?? []).map((source) => el('div', null,
        el('p', { class: 'planner-choice-title' }, `${source.title} · ${source.kind}`),
        el('p', { class: 'planner-chat-meta' }, source.reference?.revision ?? t('plannerContext.localEvidence')),
        el('blockquote', { class: 'planner-attachment-text' }, source.excerpt))),
      ...(result.citations ?? []).map((source) => el('div', null,
        el('p', { class: 'planner-choice-title' }, source.title || source.url),
        el('p', { class: 'planner-chat-meta' }, t('plannerContext.observed', { provider: source.provider, at: source.accessed_at, type: source.source_type ?? t('plannerContext.qualityUnclear') })),
        el('p', null, el('a', { href: source.url, rel: 'noreferrer', target: '_blank' }, source.url)),
        el('blockquote', { class: 'planner-attachment-text' }, source.retrieved_text)))))));
  const preview = state.comparePreview ? notice({ kind: 'warning', title: t('plannerContext.reviewScope') },
    el('p', null, state.comparePreview.leaves_host ? t('plannerContext.leaves') : t('plannerContext.noExternal')),
    ...(state.comparePreview.queries ?? []).map((item) => el('p', null, `${item.name}: “${item.query}”`)),
    el('p', null, state.comparePreview.mode === 'project'
      ? t('plannerContext.ceilingsProject')
      : `${t('plannerContext.ceilings', { calls: state.comparePreview.limits.max_calls, seconds: state.comparePreview.limits.max_elapsed_seconds, spend: state.comparePreview.limits.max_spend_usd })}${state.comparePreview.spend_metered ? t('plannerContext.estimated', { spend: state.comparePreview.estimated_spend_usd }) : t('plannerContext.noMeter')}`),
    state.comparePreview.mode === 'deep' && !state.deepConfirmed
      ? button({ label: t('plannerContext.confirmDeep'), variant: 'primary', on: { click: () => on.confirmDeep() } })
      : button({ label: state.comparePreview.mode === 'project' ? t('plannerContext.compareSaved') : t('plannerContext.consentCompare'), variant: 'primary', busy: state.compareRunning,
        busyLabel: t('plannerContext.comparing'), on: { click: () => on.runComparison() } }),
    state.compareRunning ? button({ label: t('plannerContext.cancelComparison'), variant: 'quiet', on: { click: () => on.cancelComparison() } }) : null,
    button({ label: t('plannerContext.cancelPreview'), variant: 'quiet', on: { click: () => on.cancelComparisonPreview() } })) : null;
  return panel({ title: t('plannerContext.compareTitle') },
    el('p', { class: 'planner-note' }, t('plannerContext.compareNote')),
    state.compareProblem ? notice({ kind: 'danger' }, el('p', null, state.compareProblem)) : null,
    field({ id: 'planner-compare-mode', label: t('plannerContext.researchMode'), control: mode }),
    field({ id: 'planner-compare-alternatives', label: t('plannerContext.alternatives'), hint: t('plannerContext.altHint'), control: alternatives }),
    state.compareMode === 'auto' ? field({ id: 'planner-compare-opt-in', label: t('plannerContext.optIn'), control: optIn }) : null,
    field({ id: 'planner-compare-calls', label: t('plannerContext.maxCalls'), control: calls }),
    field({ id: 'planner-compare-seconds', label: t('plannerContext.maxSeconds'), control: seconds }),
    field({ id: 'planner-compare-spend', label: t('plannerContext.maxSpend'), control: spend }),
    button({ label: t('plannerContext.previewComparison'), variant: 'secondary', on: { click: () => on.previewComparison({ text: alternatives.value, mode: mode.value, maxCalls: Number(calls.value), maxSeconds: Number(seconds.value), maxSpend: spend.value }) } }),
    preview,
    saved.length ? el('div', { class: 'planner-web-citations' }, ...saved) : el('p', { class: 'planner-chat-meta' }, t('plannerContext.noComparisons')));
}

/** Public citations keep provider snippets separate from retrieved page text. */
export function publicResearchNodes(state, on) {
  const query = input({ name: 'public-query', maxlength: '500', value: state.publicQuery ?? '', placeholder: t('plannerContext.searchPlaceholder') });
  const citations = (state.publicCitations ?? []).map((source) => el('article', { class: 'planner-source-result' },
    el('p', { class: 'planner-choice-title' }, source.title || source.url),
    el('p', { class: 'planner-chat-meta' }, t('plannerContext.publicWeb', { provider: source.provider ?? 'Brave', at: source.accessed_at })),
    el('p', null, el('a', { href: source.url, rel: 'noreferrer', target: '_blank' }, source.url)),
    el('h4', null, t('plannerContext.snippet')), el('blockquote', { class: 'planner-attachment-text' }, source.search_snippet),
    el('h4', null, t('plannerContext.pageText')), el('blockquote', { class: 'planner-attachment-text' }, source.retrieved_text),
    button({ label: t('plannerContext.attachCitation'), variant: 'secondary', on: { click: () => on.attach({ kind: 'web', id: source.id }) } }),
    button({ label: t('plannerContext.removeCitation'), variant: 'quiet', on: { click: () => on.removeWebSource(source) } })));
  const preview = state.publicPreview ? notice({ kind: 'warning', title: t('plannerContext.reviewSend') },
    el('p', null, t('plannerContext.queryLeaves'), state.publicPreview.query, t('plannerContext.queryClose')),
    el('p', null, t('plannerContext.allowedData', { data: state.publicPreview.data_sent.join(', ') })),
    button({ label: t('plannerContext.consentQuery'), variant: 'primary', busy: state.researching,
      busyLabel: t('plannerContext.searching'), on: { click: () => on.runWebSearch() } }),
    state.researching ? null : button({ label: t('plannerContext.cancel'), variant: 'quiet', on: { click: () => on.cancelWebSearch() } })) : null;
  return panel({ title: t('plannerContext.publicTitle') },
    el('p', { class: 'planner-note' }, t('plannerContext.publicNote')),
    state.researchProblem ? notice({ kind: 'danger' }, el('p', null, state.researchProblem)) : null,
    el('form', { class: 'planner-chooser', on: { submit: (event) => { event.preventDefault(); on.previewWebSearch(query.value); } } },
      field({ id: 'planner-public-query', label: t('plannerContext.publicQuery'), hint: t('plannerContext.publicHint'), control: query }),
      button({ label: t('plannerContext.previewQuery'), variant: 'secondary', type: 'submit' })),
    preview,
    state.researching ? button({ label: t('plannerContext.cancelSearch'), variant: 'quiet', on: { click: () => on.cancelRunningSearch() } }) : null,
    citations.length ? el('div', { class: 'planner-web-citations' }, ...citations) : el('p', { class: 'planner-chat-meta' }, t('plannerContext.noCitations')));
}

/**
 * Mount the attachments of draft `draftId` into `container`. `api` is planner-client's calls.
 * @returns {{refresh: () => Promise<void>, leave: () => void}}
 */
export function mountContext(container, { api, draftId, readFile = (file) => file.arrayBuffer() }) {
  const state = { attachments: [], limits: null, kind: 'source', query: '', sourcePath: '', claim: '', choices: null, proposals: {}, problem: null, progress: null, publicQuery: '', publicPreview: null, publicCitations: [], researchProblem: null, compareMode: 'project', compareText: '', compareMaxCalls: 4, compareMaxSeconds: 60, compareMaxSpend: '', autoOptIn: false, comparePreview: null, compareRunning: false, comparisons: [], compareProblem: null, deepConfirmed: false, researching: false, closed: false };
  const body = el('div', { class: 'planner-context-body' });
  container.append(panel({ title: t('plannerContext.attached') }, body));
  const paint = () => {
    if (state.closed) return;
    clear(body);
    body.append(...contextNodes(state, on).filter(Boolean));
  };
  const said = (result) => { state.problem = result.ok ? null : result.text; return result.ok; };
  async function refresh() {
    const [r, web, comparisons] = await Promise.all([api.context(draftId), api.webSources(draftId), api.comparisons ? api.comparisons(draftId) : Promise.resolve({ ok: false })]);
    if (r.ok) Object.assign(state, { attachments: r.body.attachments, limits: r.body.limits });
    else state.problem = r.text;
    if (web.ok) state.publicCitations = web.body.citations;
    else if (web.code !== 'provider_unconfigured') state.researchProblem = web.text;
    if (comparisons.ok) state.comparisons = comparisons.body.comparisons;
    paint();
  }
  const on = {
    previewHref: (id) => api.previewHref(draftId, id),
    proposal: (item) => state.proposals[item.id] ?? null,
    async previewWebSearch(query) {
      state.publicQuery = query;
      const r = await api.previewWebSearch(draftId, query);
      state.researchProblem = r.ok ? null : r.text;
      state.publicPreview = r.ok ? r.body : null;
      paint();
    },
    cancelWebSearch() { state.publicPreview = null; paint(); },
    async runWebSearch() {
      if (!state.publicPreview) return;
      const controller = new AbortController();
      state.researchController = controller;
      state.researching = true; paint();
      const r = await api.runWebSearch(draftId, state.publicPreview.query, state.publicPreview.token, true, controller.signal);
      state.researchController = null;
      state.researching = false; state.publicPreview = null;
      state.researchProblem = r.ok ? null : r.text;
      if (r.ok) state.publicCitations = [...state.publicCitations, ...r.body.citations];
      paint();
    },
    cancelRunningSearch() { state.researchController?.abort(); },
    setCompareMode(value) { state.compareMode = value; state.deepConfirmed = false; paint(); },
    setAutoOptIn(value) { state.autoOptIn = value; },
    async previewComparison({ text, mode, maxCalls, maxSeconds, maxSpend }) {
      Object.assign(state, { compareText: text, compareMode: mode, compareMaxCalls: maxCalls, compareMaxSeconds: maxSeconds, compareMaxSpend: maxSpend });
      const alternatives = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
        const split = line.indexOf('|');
        return split < 0 ? { name: line, query: mode === 'project' ? '' : line } : { name: line.slice(0, split).trim(), query: line.slice(split + 1).trim() };
      });
      const r = await api.previewComparison(draftId, { mode, alternatives, auto_opt_in: state.autoOptIn,
        limits: { max_calls: maxCalls, max_elapsed_seconds: maxSeconds, max_spend_usd: maxSpend === '' ? null : Number(maxSpend) } });
      state.compareProblem = r.ok ? null : r.text;
      state.comparePreview = r.ok ? r.body : null;
      state.deepConfirmed = false;
      paint();
    },
    confirmDeep() { state.deepConfirmed = true; paint(); },
    cancelComparisonPreview() { state.comparePreview = null; state.deepConfirmed = false; paint(); },
    async runComparison() {
      const preview = state.comparePreview;
      if (!preview) return;
      const controller = new AbortController();
      state.comparisonController = controller;
      state.compareRunning = true; paint();
      const r = await api.runComparison(draftId, { token: preview.token, consent: preview.mode !== 'project',
        auto_opt_in: state.autoOptIn, deep_confirm: preview.mode === 'deep' && state.deepConfirmed }, controller.signal);
      state.comparisonController = null;
      state.compareRunning = false;
      state.comparePreview = null;
      state.deepConfirmed = false;
      state.compareProblem = r.ok ? null : r.text;
      if (r.ok) state.comparisons = [r.body, ...(state.comparisons ?? []).filter((item) => item.id !== r.body.id)];
      await refresh();
    },
    cancelComparison() { state.comparisonController?.abort(); },
    async removeWebSource(source) {
      const r = await api.removeWebSource(draftId, source.id);
      state.researchProblem = r.ok ? null : r.text;
      if (r.ok) state.publicCitations = state.publicCitations.filter((item) => item.id !== source.id);
      paint();
    },
    async refreshSource(item) {
      const r = await api.refreshSource(draftId, item.id);
      if (said(r)) state.proposals[item.id] = r.body;
      paint();
    },
    async pinRefresh(item, proposal) {
      const { changed, proposal: source } = proposal;
      if (!changed) return;
      const r = await api.attach(draftId, { kind: 'source', path: source.path, start: source.start, count: source.count, commit: source.commit, claim: source.claim });
      if (said(r)) delete state.proposals[item.id];
      await refresh();
    },
    async remove(item) { said(await api.detach(draftId, item.id)); await refresh(); },
    kind(value) { Object.assign(state, { kind: value, choices: null, query: '' }); paint(); },
    async find(query, path, supportedClaim) {
      state.query = query;
      if (state.kind === 'source') {
        state.sourcePath = path;
        state.claim = supportedClaim.trim();
        if (!query.trim()) return on.open(path);
        const r = await api.choices(draftId, { kind: 'source', path, q: query });
        state.choices = said(r) ? r.body : null;
        return paint();
      }
      const r = await api.choices(draftId, { kind: state.kind, q: query });
      state.choices = said(r) ? r.body : null;
      return paint();
    },
    async open(path, range = {}) {
      state.sourcePath = path;
      const r = await api.choices(draftId, { kind: 'source', path, ...(range.start ? { start: range.start, count: range.count } : {}) });
      if (said(r)) state.choices = r.body;
      paint();
    },
    async attach(reference) {
      const selected = reference.kind === 'source' ? { ...reference, claim: state.claim.trim() } : reference;
      if (reference.kind === 'source' && !selected.claim) { state.problem = t('plannerContext.nameClaim'); paint(); return; }
      said(await api.attach(draftId, selected));
      await refresh();
    },
    async file(chosen) {
      if (!chosen) return;
      const problem = fileProblem(chosen, state.attachments.length);
      if (problem) { state.problem = problem; paint(); return; }
      state.progress = t('plannerContext.reading', { name: chosen.name });
      paint();
      const bytes = new Uint8Array(await readFile(chosen));
      const sha256 = sha256Hex(bytes);
      const r = await api.upload(draftId, { name: chosen.name, bytes, sha256, request: `u${sha256.slice(0, 24)}${state.attachments.length}` },
        (sent, total) => { state.progress = t('plannerContext.uploading', { name: chosen.name, sent, total }); paint(); });
      state.progress = null;
      said(r);
      await refresh();
    },
  };
  refresh();
  return { refresh, leave() { state.closed = true; } };
}
