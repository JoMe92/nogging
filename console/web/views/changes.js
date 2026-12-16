// The changes reader at #/ticket/<id>/changes/<bead> (TASK-CAX-005): one Bead's changed files with
// +N −M and each file's unified diff as plain text in its own scrolling box, from
// GET /api/v1/diffs/<bead>. Every line is an element with a class only and its text as a text
// node, so markup in a diff stays characters. The page reads once on arrival and changes nothing.
import { registerView } from '../router.js';
import { message } from '../messages.js';
import { el, clear } from '../dom.js';
import { emptyState, errorState, loadingState, notice, pageHeading } from '../components.js';
import { readJson } from '../ticket-read.js';
import { changesHref, diffModel } from '../diff-reader.js';

/** A file-list entry: its link to the file's box, status and counts. */
function fileEntry(file, href) {
  const jump = (event) => {
    event.preventDefault();
    globalThis.document?.getElementById?.(file.id)?.scrollIntoView?.({ block: 'start' });
  };
  return el('li', { class: 'diff-file-entry', 'data-diff-status': file.status },
    el('a', { class: 'diff-file-link', href: href ?? '#', 'data-diff-target': file.id, on: { click: jump } }, file.path),
    file.oldPath ? el('span', { class: 'diff-old-path' }, ` ${message('changes.renamedFrom', { path: file.oldPath })}`) : null,
    ' ', el('span', { class: 'diff-status' }, file.statusLabel),
    ' ', el('span', { class: 'diff-counts' }, file.counts));
}

/** A file's section: heading, notes, and its diff in a box that scrolls inside itself. */
function fileSection(file) {
  return el('section', { class: 'diff-file', id: file.id, 'data-diff-file': file.path },
    el('h3', { class: 'diff-file-title' }, file.path,
      ' ', el('span', { class: 'diff-status' }, file.statusLabel), ' ', el('span', { class: 'diff-counts' }, file.counts)),
    file.oldPath ? el('p', { class: 'diff-old-path' }, message('changes.renamedFrom', { path: file.oldPath })) : null,
    file.note ? el('p', { class: 'detail-none diff-note' }, file.note) : null,
    file.truncated ? notice({ kind: 'warning' }, el('p', null, message('changes.fileTruncated'))) : null,
    file.lines.length
      ? el('pre', { class: 'diff-box', tabindex: '0', 'aria-label': file.path },
        file.lines.map((line) => el('span', { class: `diff-line diff-${line.cls}` }, line.text, '\n')))
      : null);
}

/** The page for one answer of /api/v1/diffs/<bead> under ticket `ticketId`. */
export function changesNodes(data, ticketId) {
  const model = diffModel(data);
  const href = changesHref(ticketId, model.bead);
  return [
    pageHeading(message('changes.title', { bead: model.bead })),
    el('p', { class: 'diff-source', 'data-diff-head': model.head ?? '' }, model.source),
    el('p', { class: 'ds-hint diff-hint' }, message('changes.note')),
    model.truncated ? notice({ kind: 'warning' }, el('p', null, message('changes.answerTruncated'))) : null,
    model.files.length
      ? el('nav', { class: 'diff-files', 'aria-label': message('changes.files', { count: model.files.length }) },
        el('h2', null, message('changes.files', { count: model.files.length })),
        el('ul', { class: 'diff-file-list' }, model.files.map((file) => fileEntry(file, href))))
      : emptyState({ title: message('changes.files', { count: 0 }), text: message('changes.none') }),
    ...model.files.map(fileSection),
    el('p', null, el('a', { href: `#/ticket/${encodeURIComponent(ticketId)}` }, message('changes.back'))),
  ].filter(Boolean);
}

registerView('changes', {
  title: 'Änderungen',
  render(container, params) {
    const body = el('div', { class: 'diff-reader' }, loadingState({ text: message('changes.loading') }));
    container.append(body);
    let closed = false;
    this.leave = () => { closed = true; };
    readJson(`/api/v1/diffs/${encodeURIComponent(params.bead)}`).then((answer) => {
      if (closed) return;
      clear(body);
      if (answer.failure) {
        body.append(errorState({ title: message('changes.title', { bead: params.bead }),
          text: answer.status === 404 ? message('changes.noWork') : answer.failure }),
        el('p', null, el('a', { href: `#/ticket/${encodeURIComponent(params.id)}` }, message('changes.back'))));
        return;
      }
      body.append(...changesNodes(answer.body.data, params.id));
    });
  },
});
