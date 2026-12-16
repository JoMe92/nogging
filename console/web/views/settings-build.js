// The diagnostics row of Settings: which page, service, files and CLI are running, with the one
// action that is safe from a browser (reload, by the owner's hand) or the operator's guidance.
// The model is build-model.js; every string goes in as text, and nothing here reloads, restarts or
// asks anything outside the Console by itself.
import { el } from '../dom.js';
import { button, notice } from '../components.js';
import { message as t } from '../messages.js';

/** The node of one verdict. */
export function buildNodes(verdict, { reload = () => globalThis.location?.reload() } = {}) {
  const kind = verdict.tone === 'success' ? 'success' : verdict.tone === 'info' ? 'info' : 'warning';
  return el('section', { class: 'settings-build', 'aria-labelledby': 'settings-build-title' },
    el('h2', { class: 'settings-build-title', id: 'settings-build-title' }, t('bld.heading')),
    notice({ kind, title: verdict.headline },
      ...verdict.guidance.map((line) => el('p', { class: 'card-facts' }, line)),
      verdict.reload ? button({ label: t('bld.reload'), variant: 'primary', on: { click: reload } }) : null),
    el('dl', { class: 'settings-build-rows' },
      verdict.rows.flatMap((row) => [el('dt', null, row.label), el('dd', null, row.value)])));
}
