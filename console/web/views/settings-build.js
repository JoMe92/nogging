// The diagnostics row of Settings: which page, service, files and CLI are running, with the one
// operator's guidance. The reload button lives only in the update banner (build-refresh.js); this
// row does not repeat it.
// The model is build-model.js; every string goes in as text, and nothing here reloads, restarts or
// asks anything outside the Console by itself.
import { el } from '../dom.js';
import { notice } from '../components.js';
import { message as t } from '../messages.js';

/** The node of one verdict. */
export function buildNodes(verdict) {
  const kind = verdict.tone === 'success' ? 'success' : verdict.tone === 'info' ? 'info' : 'warning';
  return el('section', { class: 'settings-build', 'aria-labelledby': 'settings-build-title' },
    el('h2', { class: 'settings-build-title', id: 'settings-build-title' }, t('bld.heading')),
    notice({ kind, title: verdict.headline },
      ...verdict.guidance.map((line) => el('p', { class: 'card-facts' }, line))),
    el('dl', { class: 'settings-build-rows' },
      verdict.rows.flatMap((row) => [el('dt', null, row.label), el('dd', null, row.value)])));
}
