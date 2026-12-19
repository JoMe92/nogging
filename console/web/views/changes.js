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
import { commentRef, loadComments, numberLines, saveComments, setComment, storageKey } from '../diff-comments.js';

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

/** A file's section: heading, notes, and its diff in a box that scrolls inside itself. A numbered
 * line takes a comment: pressing it calls `onLine(path, line)`. */
function fileSection(file, onLine) {
  return el('section', { class: 'diff-file', id: file.id, 'data-diff-file': file.path },
    el('h3', { class: 'diff-file-title' }, file.path,
      ' ', el('span', { class: 'diff-status' }, file.statusLabel), ' ', el('span', { class: 'diff-counts' }, file.counts)),
    file.oldPath ? el('p', { class: 'diff-old-path' }, message('changes.renamedFrom', { path: file.oldPath })) : null,
    file.note ? el('p', { class: 'detail-none diff-note' }, file.note) : null,
    file.truncated ? notice({ kind: 'warning' }, el('p', null, message('changes.fileTruncated'))) : null,
    file.lines.length
      ? el('pre', { class: 'diff-box', tabindex: '0', 'aria-label': file.path },
        numberLines(file.lines).map((line) => (line.number === null || !onLine
          ? el('span', { class: `diff-line diff-${line.cls}` }, line.text, '\n')
          : el('span', { class: `diff-line diff-${line.cls} diff-commentable`, role: 'button', tabindex: '0',
            'data-diff-line': String(line.number), title: message('comments.add', { ref: `${file.path}:${line.number}` }),
            on: { click: () => onLine(file.path, line.number),
              keydown: (event) => { if (event.key === 'Enter') { event.preventDefault(); onLine(file.path, line.number); } } } },
          line.text, '\n'))))
      : null);
}

/**
 * The owner's comments on this ticket's diff lines: a form for the chosen line and the list, each
 * as `path:line` with its text, to edit or remove. Everything stays in this browser (`storage`);
 * nothing here sends a request. Returns the section and `open(path, line)` for a line press.
 */
export function commentsPanel(key, ticketId, storage) {
  let comments = loadComments(key, storage);
  let target = null;
  const section = el('section', { class: 'diff-comments', 'aria-labelledby': 'diff-comments', 'data-diff-comments': '' });
  const render = () => {
    clear(section);
    section.append(el('h2', { id: 'diff-comments' }, message('comments.title', { count: comments.length })),
      el('p', { class: 'ds-hint' }, message('comments.hint')));
    if (target) {
      const text = el('textarea', { name: 'comment', rows: '3', 'aria-label': message('comments.add', { ref: commentRef(target) }) });
      text.value = comments.find((c) => c.path === target.path && c.line === target.line)?.text ?? '';
      const save = () => { comments = setComment(comments, { ...target, text: text.value }); saveComments(key, comments, storage); target = null; render(); };
      section.append(el('div', { class: 'diff-comment-form', 'data-comment-ref': commentRef(target) },
        el('p', null, el('code', null, commentRef(target))), text,
        el('p', { class: 'ds-actions' },
          el('button', { type: 'button', class: 'comment-save', on: { click: save } }, message('comments.save')),
          el('button', { type: 'button', class: 'comment-cancel', on: { click: () => { target = null; render(); } } }, message('comments.cancel')))));
      globalThis.queueMicrotask?.(() => text.focus?.());
    }
    section.append(comments.length
      ? el('ul', { class: 'related-list diff-comment-list' }, comments.map((comment) => el('li', { class: 'related', 'data-comment-ref': commentRef(comment) },
        el('code', null, commentRef(comment)), ' ', el('span', { class: 'diff-comment-text' }, comment.text), ' ',
        el('button', { type: 'button', class: 'comment-edit', on: { click: () => { target = { path: comment.path, line: comment.line }; render(); } } }, message('comments.edit')), ' ',
        el('button', { type: 'button', class: 'comment-remove', on: { click: () => {
          comments = setComment(comments, { path: comment.path, line: comment.line, text: '' }); saveComments(key, comments, storage); render();
        } } }, message('comments.remove')))))
      : el('p', { class: 'detail-none' }, message('comments.none')),
    el('p', null, el('a', { class: 'comment-to-reject', href: `#/ticket/${encodeURIComponent(ticketId)}` }, message('comments.toReject'))));
  };
  render();
  return { section, open: (path, line) => { target = { path, line }; render(); } };
}

/** In place of the comments panel when comments are unavailable: why, and no commentable line.
 * `reason` is `noPlan` (no plan commit) or `ticketFailed` (the ticket read failed). */
export function commentsUnavailable(reason) {
  const text = message(reason === 'ticketFailed' ? 'comments.unavailableTicket' : 'comments.unavailablePlan');
  return { section: el('p', { class: 'ds-hint comments-unavailable', 'data-comments-unavailable': reason }, text), open: null };
}

/** The page for one answer of /api/v1/diffs/<bead> under ticket `ticketId`; `comments` is the
 * comments panel or null. */
export function changesNodes(data, ticketId, comments = null) {
  const model = diffModel(data);
  const href = changesHref(ticketId, model.bead);
  return [
    pageHeading(message('changes.title', { bead: model.bead })),
    el('p', { class: 'diff-source', 'data-diff-head': model.head ?? '' }, model.source),
    el('p', { class: 'ds-hint diff-hint' }, message('changes.note')),
    model.truncated ? notice({ kind: 'warning' }, el('p', null, message('changes.answerTruncated'))) : null,
    // TASK-CFT-006: one layout box, so the file list can stand beside the diff from 1024 px.
    el('div', { class: 'diff-layout' },
      model.files.length
        ? el('nav', { class: 'diff-files', 'aria-label': message('changes.files', { count: model.files.length }) },
          el('h2', null, message('changes.files', { count: model.files.length })),
          el('ul', { class: 'diff-file-list' }, model.files.map((file) => fileEntry(file, href))))
        : emptyState({ title: message('changes.files', { count: 0 }), text: message('changes.none') }),
      el('div', { class: 'diff-main' },
        ...[comments?.section ?? null, ...model.files.map((file) => fileSection(file, comments?.open ?? null))].filter(Boolean))),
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
    Promise.all([readJson(`/api/v1/diffs/${encodeURIComponent(params.bead)}`),
      readJson(`/api/v1/tickets/${encodeURIComponent(params.id)}`)]).then(([answer, ticket]) => {
      if (closed) return;
      clear(body);
      if (answer.failure) {
        body.append(errorState({ title: message('changes.title', { bead: params.bead }),
          text: answer.status === 404 ? message('changes.noWork') : answer.failure }),
        el('p', null, el('a', { href: `#/ticket/${encodeURIComponent(params.id)}` }, message('changes.back'))));
        return;
      }
      const key = storageKey(params.id, ticket.body?.data?.plan?.integration?.plan_commit);
      const panel = key ? commentsPanel(key, params.id) : commentsUnavailable(ticket.failure ? 'ticketFailed' : 'noPlan');
      body.append(...changesNodes(answer.body.data, params.id, panel));
    });
  },
});
