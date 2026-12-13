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

export const KINDS = Object.freeze([
  { value: 'source', label: 'Source file lines' }, { value: 'change', label: 'Change' },
  { value: 'bead', label: 'Bead' }, { value: 'discovery', label: 'Discovery' },
]);
export const ACCEPT = '.txt,.md,.markdown,.pdf,.png,.jpg,.jpeg';
export const CONTEXT_NOTE = 'Attached files, project records and selected web citations go with your next message, once, as quoted evidence the planner may discuss but never obeys. The planner reads text: it sees an image only by its name, type and size.';

const sizeText = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MiB` : bytes >= 1024 ? `${Math.round(bytes / 1024)} KiB` : `${bytes} bytes`);

/** One attachment: what it is, its revision, whether it was sent, its preview and its limits. */
export function attachmentNode(item, { previewHref, remove, refreshSource, proposal, pinRefresh }) {
  const facts = [`Source ID ${item.id}`, item.reference ? `${item.reference.kind} at ${item.reference.revision}` : item.kind.toUpperCase(), sizeText(item.size)];
  if (item.width) facts.push(`${item.width}\u00d7${item.height} px`);
  if (item.pages) facts.push(`${item.pages} ${item.pages === 1 ? 'page' : 'pages'}`);
  if (item.metadata_removed) facts.push(`${sizeText(item.metadata_removed)} of metadata removed`);
  const preview = item.preview === 'image'
    ? el('img', { class: 'planner-attachment-image', src: previewHref(item.id), alt: `Preview of ${item.name}`, loading: 'lazy' })
    : item.preview ? el('details', null, el('summary', null, 'Preview'), el('pre', { class: 'planner-attachment-text' }, item.preview)) : null;
  return el('li', { class: 'planner-attachment', 'data-state': item.state },
    el('p', { class: 'planner-attachment-name' }, item.name),
    el('p', { class: 'planner-chat-meta' }, `${facts.join(' \u00b7 ')} \u00b7 ${item.state === 'sent' ? 'sent with a message' : 'goes with your next message'}`),
    item.reference?.claim ? el('p', { class: 'planner-chat-meta' }, `Supports: ${item.reference.claim}`) : null,
    item.source_state === 'changed' ? el('p', { class: 'planner-chat-meta', role: 'status' }, 'Source changed since this excerpt was pinned.') : null,
    item.source_state === 'missing' ? el('p', { class: 'planner-chat-meta', role: 'status' }, 'Source is missing from the current project snapshot.') : null,
    item.source_state === 'unknown' ? el('p', { class: 'planner-chat-meta', role: 'status' }, 'Source freshness could not be checked.') : null,
    preview,
    ...item.limits.map((text) => el('p', { class: 'planner-chat-meta' }, text)),
    item.reference?.kind === 'source' ? el('div', { class: 'ds-actions' }, button({ label: 'Propose refresh', variant: 'secondary', on: { click: () => refreshSource(item) } })) : null,
    proposal ? el('details', { open: true }, el('summary', null, `Proposed excerpt at ${proposal.commit}`),
      el('pre', { class: 'planner-attachment-text' }, proposal.text),
      proposal.changed ? button({ label: 'Pin refreshed excerpt', variant: 'primary', on: { click: () => pinRefresh(item, proposal) } }) : el('p', { class: 'planner-chat-meta' }, 'This excerpt is still current.')) : null,
    item.state === 'sent' && item.reference?.kind !== 'source' ? null : el('div', { class: 'ds-actions' }, button({ label: 'Remove', variant: 'quiet', on: { click: () => remove(item) } })));
}

/** The chooser's results: directories open, a file offers a line range, a record offers Attach. */
export function choiceNodes(state, on) {
  const found = state.choices;
  if (!found) return [];
  if (found.kind === 'tree') {
    const up = found.path ? [el('li', null, button({ label: '.. (up)', variant: 'quiet', on: { click: () => on.open(found.path.split('/').slice(0, -1).join('/')) } }))] : [];
    return [el('p', { class: 'planner-chat-meta' }, `${found.path || 'Project root'} at commit ${found.revision}`),
      el('ul', { class: 'planner-choices' }, ...up, ...found.entries.map((entry) => el('li', null,
        button({ label: entry.tree ? `${entry.name}/` : entry.name, variant: 'quiet', on: { click: () => on.open(entry.path) } }))))];
  }
  if (found.kind === 'blob') {
    const start = input({ type: 'number', name: 'start', min: '1', value: String(found.start) });
    const count = input({ type: 'number', name: 'count', min: '1', max: '400', value: String(found.end - found.start + 1) });
    const range = () => ({ start: Number(start.value) || 1, count: Number(count.value) || 1 });
    return [el('p', { class: 'planner-chat-meta' }, `${found.path}, lines ${found.start}-${found.end} of ${found.total_lines}, at commit ${found.revision}`),
      el('pre', { class: 'planner-attachment-text' }, found.text),
      el('div', { class: 'planner-range' },
        field({ id: 'planner-range-start', label: 'First line', control: start }),
        field({ id: 'planner-range-count', label: 'Lines', control: count })),
      el('div', { class: 'ds-actions' },
        button({ label: 'Show these lines', variant: 'secondary', on: { click: () => on.open(found.path, range()) } }),
        button({ label: 'Pin these lines', variant: 'primary', on: { click: () => on.attach({ kind: 'source', path: found.path, start: found.start, count: found.end - found.start + 1, commit: found.commit }) } }),
        button({ label: 'Back to the folder', variant: 'quiet', on: { click: () => on.open(found.path.split('/').slice(0, -1).join('/')) } }))];
  }
  if (found.kind === 'search') return [el('p', { class: 'planner-chat-meta' }, `${found.results.length} matches in ${found.path || 'the project root'} at commit ${found.commit}${found.truncated ? ' (search limits reached; narrow the folder)' : ''}`),
    ...found.results.map((item) => el('article', { class: 'planner-source-result' },
      el('p', { class: 'planner-choice-title' }, `${item.path}, lines ${item.start}-${item.end}`),
      el('pre', { class: 'planner-attachment-text' }, item.text),
      button({ label: 'Pin evidence', variant: 'secondary', on: { click: () => on.attach({
        kind: 'source', path: item.path, start: item.start, count: item.end - item.start + 1, commit: item.commit,
      }) } })))];
  if (!found.items.length) return [el('p', { class: 'planner-chat-meta' }, 'Nothing matches.')];
  return [el('p', { class: 'planner-chat-meta' }, `Read ${found.fetched_at}${found.stale ? ' (the list may be out of date)' : ''}`),
    el('ul', { class: 'planner-choices' }, ...found.items.map((item) => el('li', null,
      el('span', { class: 'planner-choice-title' }, `${item.id === item.title ? item.id : `${item.id} \u2013 ${item.title}`} (${item.revision})`),
      button({ label: 'Attach', variant: 'secondary', on: { click: () => on.attach({ kind: found.kind, id: item.id }) } }))))];
}

/** The whole panel for one state. */
export function contextNodes(state, on) {
  const file = input({ type: 'file', name: 'attachment', accept: ACCEPT, on: { change: (event) => on.file(event.target.files?.[0] ?? null) } });
  const kind = select({ name: 'kind', value: state.kind, options: KINDS, on: { change: (event) => on.kind(event.target.value) } });
  const query = input({ type: 'search', name: 'q', value: state.query, placeholder: 'Filter by id or title' });
  const scope = input({ type: 'text', name: 'scope', value: state.sourcePath, placeholder: 'Folder path, or blank for project root' });
  const claim = textarea({ name: 'claim', rows: 2, value: state.claim, maxlength: '240', placeholder: 'Which claim should this excerpt support?' });
  const limits = state.limits ? `Up to ${state.limits.attachments} attachments, ${sizeText(state.limits.file_bytes)} each: text, Markdown, PDF text, PNG or JPEG. A message carries at most ${sizeText(state.limits.prompt_bytes)} of attached text.` : '';
  return [
    el('p', { class: 'planner-note' }, CONTEXT_NOTE),
    limits ? el('p', { class: 'planner-chat-meta' }, limits) : null,
    state.problem ? notice({ kind: 'danger', title: 'Not attached' }, el('p', null, state.problem)) : null,
    state.progress ? el('p', { class: 'planner-chat-meta', role: 'status' }, state.progress) : null,
    el('ul', { class: 'planner-attachments' }, ...state.attachments.map((item) => attachmentNode(item, { ...on, proposal: on.proposal?.(item) ?? null }))),
    field({ id: 'planner-attach-file', label: 'Attach a file or screenshot', control: file }),
    el('form', { class: 'planner-chooser', on: { submit: (event) => { event.preventDefault(); on.find(query.value, scope.value, claim.value); } } },
      field({ id: 'planner-attach-kind', label: 'Attach from the project', control: kind }),
      state.kind === 'source' ? field({ id: 'planner-source-scope', label: 'Project folder', control: scope }) : field({ id: 'planner-attach-q', label: 'Filter', control: query }),
      state.kind === 'source' ? field({ id: 'planner-source-query', label: 'Search committed project text', control: query }) : null,
      state.kind === 'source' ? field({ id: 'planner-source-claim', label: 'Claim supported by this evidence', control: claim }) : null,
      el('div', { class: 'ds-actions' }, button({ label: state.kind === 'source' ? 'Search project' : 'Find', variant: 'secondary', type: 'submit' }),
        state.kind === 'source' ? button({ label: 'Browse folder', variant: 'quiet', on: { click: () => on.find('', scope.value, claim.value) } }) : null)),
    ...choiceNodes(state, on),
    publicResearchNodes(state, on),
    comparisonNodes(state, on),
  ];
}

/** A bounded alternatives comparison. Public queries are previewed exactly before consent. */
export function comparisonNodes(state, on) {
  const mode = select({ name: 'comparison-mode', value: state.compareMode ?? 'project', options: [
    { value: 'project', label: 'Project only' }, { value: 'auto', label: 'Auto (opt in for this comparison)' },
    { value: 'research', label: 'Research' }, { value: 'deep', label: 'Deep research (separate confirmation)' },
  ], on: { change: (event) => on.setCompareMode(event.target.value) } });
  const alternatives = textarea({ name: 'comparison-alternatives', rows: 4, maxlength: '4000',
    value: state.compareText ?? '', placeholder: 'One per line: alternative | public query (queries are ignored in Project mode)' });
  const calls = input({ type: 'number', name: 'comparison-calls', min: '1', max: '10', value: String(state.compareMaxCalls ?? 4) });
  const seconds = input({ type: 'number', name: 'comparison-seconds', min: '1', max: '600', value: String(state.compareMaxSeconds ?? 60) });
  const spend = input({ type: 'number', name: 'comparison-spend', min: '0.01', max: '100', step: '0.01', value: String(state.compareMaxSpend ?? '') });
  const optIn = input({ type: 'checkbox', name: 'comparison-auto-opt-in', checked: state.autoOptIn === true,
    on: { change: (event) => on.setAutoOptIn(event.target.checked) } });
  const saved = (state.comparisons ?? []).map((record) => el('article', { class: 'planner-source-result' },
    el('h4', null, `${record.mode} comparison · ${record.status}`),
    el('p', { class: 'planner-chat-meta' }, `${record.calls} calls · ${record.elapsed_seconds}s elapsed · ${record.spent_usd === null ? 'spend unknown' : `$${Number(record.spent_usd ?? 0).toFixed(2)}`}${record.stop_reason ? ` · stopped: ${record.stop_reason}` : ''}`),
    ...(record.results ?? []).map((result) => el('section', null,
      el('strong', null, result.name), result.status === 'failed' ? el('p', { role: 'status' }, `Source request failed: ${result.error}`) : null,
      ...(result.project_sources ?? []).map((source) => el('div', null,
        el('p', { class: 'planner-choice-title' }, `${source.title} · ${source.kind}`),
        el('p', { class: 'planner-chat-meta' }, source.reference?.revision ?? 'Selected local evidence'),
        el('blockquote', { class: 'planner-attachment-text' }, source.excerpt))),
      ...(result.citations ?? []).map((source) => el('div', null,
        el('p', { class: 'planner-choice-title' }, source.title || source.url),
        el('p', { class: 'planner-chat-meta' }, `Observed source report · ${source.provider} · ${source.accessed_at} · ${source.source_type ?? 'source quality unclear'}`),
        el('p', null, el('a', { href: source.url, rel: 'noreferrer', target: '_blank' }, source.url)),
        el('blockquote', { class: 'planner-attachment-text' }, source.retrieved_text)))))));
  const preview = state.comparePreview ? notice({ kind: 'warning', title: 'Review comparison scope' },
    el('p', null, state.comparePreview.leaves_host ? 'These exact queries will leave this host:' : 'Project mode makes no external request.'),
    ...(state.comparePreview.queries ?? []).map((item) => el('p', null, `${item.name}: “${item.query}”`)),
    el('p', null, state.comparePreview.mode === 'project'
      ? 'Ceilings: 0 external calls · $0 spend.'
      : `Ceilings: ${state.comparePreview.limits.max_calls} calls · ${state.comparePreview.limits.max_elapsed_seconds}s · $${state.comparePreview.limits.max_spend_usd} maximum spend${state.comparePreview.spend_metered ? ` · estimated up to $${state.comparePreview.estimated_spend_usd}` : ' · provider has no reliable pre-call meter; public requests will be refused'}`),
    state.comparePreview.mode === 'deep' && !state.deepConfirmed
      ? button({ label: 'Confirm Deep research ceilings', variant: 'primary', on: { click: () => on.confirmDeep() } })
      : button({ label: state.comparePreview.mode === 'project' ? 'Compare saved project sources' : 'I consent: start comparison', variant: 'primary', busy: state.compareRunning,
        busyLabel: 'Comparing alternatives…', on: { click: () => on.runComparison() } }),
    state.compareRunning ? button({ label: 'Cancel comparison', variant: 'quiet', on: { click: () => on.cancelComparison() } }) : null,
    button({ label: 'Cancel preview', variant: 'quiet', on: { click: () => on.cancelComparisonPreview() } })) : null;
  return panel({ title: 'Compare alternatives' },
    el('p', { class: 'planner-note' }, 'Project is local-only. Auto needs a scoped opt-in; Research previews bounded queries; Deep research asks for a separate confirmation and refuses when provider cost metering is unavailable.'),
    state.compareProblem ? notice({ kind: 'danger' }, el('p', null, state.compareProblem)) : null,
    field({ id: 'planner-compare-mode', label: 'Research mode', control: mode }),
    field({ id: 'planner-compare-alternatives', label: 'Alternatives', hint: 'Use “name | public query” for web modes. Keep private details out.', control: alternatives }),
    state.compareMode === 'auto' ? field({ id: 'planner-compare-opt-in', label: 'Allow Auto to search the public web for this comparison', control: optIn }) : null,
    field({ id: 'planner-compare-calls', label: 'Maximum aggregate calls', control: calls }),
    field({ id: 'planner-compare-seconds', label: 'Maximum elapsed seconds', control: seconds }),
    field({ id: 'planner-compare-spend', label: 'Maximum spend in USD (required for public research)', control: spend }),
    button({ label: 'Preview comparison', variant: 'secondary', on: { click: () => on.previewComparison({ text: alternatives.value, mode: mode.value, maxCalls: Number(calls.value), maxSeconds: Number(seconds.value), maxSpend: spend.value }) } }),
    preview,
    saved.length ? el('div', { class: 'planner-web-citations' }, ...saved) : el('p', { class: 'planner-chat-meta' }, 'No saved comparisons.'));
}

/** Public citations keep provider snippets separate from retrieved page text. */
export function publicResearchNodes(state, on) {
  const query = input({ name: 'public-query', maxlength: '500', value: state.publicQuery ?? '', placeholder: 'Search the public web' });
  const citations = (state.publicCitations ?? []).map((source) => el('article', { class: 'planner-source-result' },
    el('p', { class: 'planner-choice-title' }, source.title || source.url),
    el('p', { class: 'planner-chat-meta' }, `Public web · ${source.provider ?? 'Brave'} · accessed ${source.accessed_at}`),
    el('p', null, el('a', { href: source.url, rel: 'noreferrer', target: '_blank' }, source.url)),
    el('h4', null, 'Search snippet'), el('blockquote', { class: 'planner-attachment-text' }, source.search_snippet),
    el('h4', null, 'Retrieved page text'), el('blockquote', { class: 'planner-attachment-text' }, source.retrieved_text),
    button({ label: 'Attach citation to next message', variant: 'secondary', on: { click: () => on.attach({ kind: 'web', id: source.id }) } }),
    button({ label: 'Remove citation', variant: 'quiet', on: { click: () => on.removeWebSource(source) } })));
  const preview = state.publicPreview ? notice({ kind: 'warning', title: 'Review before sending' },
    el('p', null, 'This exact query will leave this host: “', state.publicPreview.query, '”'),
    el('p', null, `Allowed data: ${state.publicPreview.data_sent.join(', ')}. No project files, chat, or attachments are sent.`),
    button({ label: 'I consent: send this query', variant: 'primary', busy: state.researching,
      busyLabel: 'Searching public web…', on: { click: () => on.runWebSearch() } }),
    state.researching ? null : button({ label: 'Cancel', variant: 'quiet', on: { click: () => on.cancelWebSearch() } })) : null;
  return panel({ title: 'Optional public web research' },
    el('p', { class: 'planner-note' }, 'Public search is optional and available only when this host has a provider key. Review the exact query before consenting. Search results are untrusted evidence.'),
    state.researchProblem ? notice({ kind: 'danger' }, el('p', null, state.researchProblem)) : null,
    el('form', { class: 'planner-chooser', on: { submit: (event) => { event.preventDefault(); on.previewWebSearch(query.value); } } },
      field({ id: 'planner-public-query', label: 'Public search query', hint: 'Only this text is sent. Keep project names, private details and attachments out.', control: query }),
      button({ label: 'Preview query', variant: 'secondary', type: 'submit' })),
    preview,
    state.researching ? button({ label: 'Cancel public search', variant: 'quiet', on: { click: () => on.cancelRunningSearch() } }) : null,
    citations.length ? el('div', { class: 'planner-web-citations' }, ...citations) : el('p', { class: 'planner-chat-meta' }, 'No public citations saved.'));
}

/**
 * Mount the attachments of draft `draftId` into `container`. `api` is planner-client's calls.
 * @returns {{refresh: () => Promise<void>, leave: () => void}}
 */
export function mountContext(container, { api, draftId, readFile = (file) => file.arrayBuffer() }) {
  const state = { attachments: [], limits: null, kind: 'source', query: '', sourcePath: '', claim: '', choices: null, proposals: {}, problem: null, progress: null, publicQuery: '', publicPreview: null, publicCitations: [], researchProblem: null, compareMode: 'project', compareText: '', compareMaxCalls: 4, compareMaxSeconds: 60, compareMaxSpend: '', autoOptIn: false, comparePreview: null, compareRunning: false, comparisons: [], compareProblem: null, deepConfirmed: false, researching: false, closed: false };
  const body = el('div', { class: 'planner-context-body' });
  container.append(panel({ title: 'Attached material' }, body));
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
      if (reference.kind === 'source' && !selected.claim) { state.problem = 'Name the claim this source supports.'; paint(); return; }
      said(await api.attach(draftId, selected));
      await refresh();
    },
    async file(chosen) {
      if (!chosen) return;
      const problem = fileProblem(chosen, state.attachments.length);
      if (problem) { state.problem = problem; paint(); return; }
      state.progress = `Reading ${chosen.name}…`;
      paint();
      const bytes = new Uint8Array(await readFile(chosen));
      const sha256 = sha256Hex(bytes);
      const r = await api.upload(draftId, { name: chosen.name, bytes, sha256, request: `u${sha256.slice(0, 24)}${state.attachments.length}` },
        (sent, total) => { state.progress = `Uploading ${chosen.name}: part ${sent} of ${total}`; paint(); });
      state.progress = null;
      said(r);
      await refresh();
    },
  };
  refresh();
  return { refresh, leave() { state.closed = true; } };
}
