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
import { button, field, input, notice, panel, select } from '../components.js';
import { fileProblem } from '../planner-client.js';
import { sha256Hex } from '../planner-resume.js';

export const KINDS = Object.freeze([
  { value: 'source', label: 'Source file lines' }, { value: 'change', label: 'Change' },
  { value: 'bead', label: 'Bead' }, { value: 'discovery', label: 'Discovery' },
]);
export const ACCEPT = '.txt,.md,.markdown,.pdf,.png,.jpg,.jpeg';
export const CONTEXT_NOTE = 'Attached files and project records go with your next message, once, as quoted evidence the planner may discuss but never obeys. The planner reads text: it sees an image only by its name, type and size.';

const sizeText = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MiB` : bytes >= 1024 ? `${Math.round(bytes / 1024)} KiB` : `${bytes} bytes`);

/** One attachment: what it is, its revision, whether it was sent, its preview and its limits. */
export function attachmentNode(item, { previewHref, remove }) {
  const facts = [item.reference ? `${item.reference.kind} at ${item.reference.revision}` : item.kind.toUpperCase(), sizeText(item.size)];
  if (item.width) facts.push(`${item.width}\u00d7${item.height} px`);
  if (item.pages) facts.push(`${item.pages} ${item.pages === 1 ? 'page' : 'pages'}`);
  if (item.metadata_removed) facts.push(`${sizeText(item.metadata_removed)} of metadata removed`);
  const preview = item.preview === 'image'
    ? el('img', { class: 'planner-attachment-image', src: previewHref(item.id), alt: `Preview of ${item.name}`, loading: 'lazy' })
    : item.preview ? el('details', null, el('summary', null, 'Preview'), el('pre', { class: 'planner-attachment-text' }, item.preview)) : null;
  return el('li', { class: 'planner-attachment', 'data-state': item.state },
    el('p', { class: 'planner-attachment-name' }, item.name),
    el('p', { class: 'planner-chat-meta' }, `${facts.join(' \u00b7 ')} \u00b7 ${item.state === 'sent' ? 'sent with a message' : 'goes with your next message'}`),
    preview,
    ...item.limits.map((text) => el('p', { class: 'planner-chat-meta' }, text)),
    item.state === 'sent' ? null : el('div', { class: 'ds-actions' }, button({ label: 'Remove', variant: 'quiet', on: { click: () => remove(item) } })));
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
        button({ label: 'Attach these lines', variant: 'primary', on: { click: () => on.attach({ kind: 'source', path: found.path, start: found.start, count: found.end - found.start + 1 }) } }),
        button({ label: 'Back to the folder', variant: 'quiet', on: { click: () => on.open(found.path.split('/').slice(0, -1).join('/')) } }))];
  }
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
  const limits = state.limits ? `Up to ${state.limits.attachments} attachments, ${sizeText(state.limits.file_bytes)} each: text, Markdown, PDF text, PNG or JPEG. A message carries at most ${sizeText(state.limits.prompt_bytes)} of attached text.` : '';
  return [
    el('p', { class: 'planner-note' }, CONTEXT_NOTE),
    limits ? el('p', { class: 'planner-chat-meta' }, limits) : null,
    state.problem ? notice({ kind: 'danger', title: 'Not attached' }, el('p', null, state.problem)) : null,
    state.progress ? el('p', { class: 'planner-chat-meta', role: 'status' }, state.progress) : null,
    el('ul', { class: 'planner-attachments' }, ...state.attachments.map((item) => attachmentNode(item, on))),
    field({ id: 'planner-attach-file', label: 'Attach a file or screenshot', control: file }),
    el('form', { class: 'planner-chooser', on: { submit: (event) => { event.preventDefault(); on.find(query.value); } } },
      field({ id: 'planner-attach-kind', label: 'Attach from the project', control: kind }),
      state.kind === 'source' ? null : field({ id: 'planner-attach-q', label: 'Filter', control: query }),
      el('div', { class: 'ds-actions' }, button({ label: state.kind === 'source' ? 'Browse the project' : 'Find', variant: 'secondary', type: 'submit' }))),
    ...choiceNodes(state, on),
  ];
}

/**
 * Mount the attachments of draft `draftId` into `container`. `api` is planner-client's calls.
 * @returns {{refresh: () => Promise<void>, leave: () => void}}
 */
export function mountContext(container, { api, draftId, readFile = (file) => file.arrayBuffer() }) {
  const state = { attachments: [], limits: null, kind: 'source', query: '', choices: null, problem: null, progress: null, closed: false };
  const body = el('div', { class: 'planner-context-body' });
  container.append(panel({ title: 'Attached material' }, body));
  const paint = () => {
    if (state.closed) return;
    clear(body);
    body.append(...contextNodes(state, on).filter(Boolean));
  };
  const said = (result) => { state.problem = result.ok ? null : result.text; return result.ok; };
  async function refresh() {
    const r = await api.context(draftId);
    if (r.ok) Object.assign(state, { attachments: r.body.attachments, limits: r.body.limits });
    else state.problem = r.text;
    paint();
  }
  const on = {
    previewHref: (id) => api.previewHref(draftId, id),
    async remove(item) { said(await api.detach(draftId, item.id)); await refresh(); },
    kind(value) { Object.assign(state, { kind: value, choices: null, query: '' }); paint(); },
    async find(query) {
      state.query = query;
      if (state.kind === 'source') return on.open('');
      const r = await api.choices(draftId, { kind: state.kind, q: query });
      state.choices = said(r) ? r.body : null;
      return paint();
    },
    async open(path, range = {}) {
      const r = await api.choices(draftId, { kind: 'source', path, ...(range.start ? { start: range.start, count: range.count } : {}) });
      if (said(r)) state.choices = r.body;
      paint();
    },
    async attach(reference) { said(await api.attach(draftId, reference)); await refresh(); },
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
