// The lifetime of a planning draft on the Planner page (TASK-NCW-009): export it, delete it for good
// after a preview that names what goes and what stays, and the owner's retention for archived
// drafts. Pure builders, like views/planner.js: they take a state and callbacks, so the tests
// render them on the fake document.
import { el } from '../dom.js';
import { message } from '../messages.js';
import { button, field, notice, panel } from '../components.js';

/** The retention choices the page offers; the server takes any whole number of days up to 3650. */
export const RETENTION_CHOICES = Object.freeze([
  { days: null, label: message('plannerLifetime.keepArchived') },
  { days: 30, label: message('plannerLifetime.delete30') },
  { days: 90, label: message('plannerLifetime.delete90') },
  { days: 365, label: message('plannerLifetime.deleteYear') },
]);

/** What a deletion removes and keeps, in words, from the server's preview. */
export function previewLines(preview) {
  const goes = [message(preview.turns === 1 ? 'plannerLifetime.message' : 'plannerLifetime.messages', { count: preview.turns }),
    message(preview.attachments === 1 ? 'plannerLifetime.attachment' : 'plannerLifetime.attachments', { count: preview.attachments })];
  if (preview.provider_session) goes.push(message('plannerLifetime.session', { runtime: preview.provider_session === 'pi' ? 'Pi' : preview.provider_session }));
  const stays = [message('plannerLifetime.ticketsAndPlans')];
  // The project records it refers to (TASK-NCW-010) live in Git or Beads and stay.
  const records = preview.formal_records_kept ?? [];
  if (records.length) stays.unshift(`${message(records.length === 1 ? 'plannerLifetime.projectRecord' : 'plannerLifetime.projectRecords', { count: records.length })} (${records.slice(0, 3).map((r) => r.id).join(', ')}${records.length > 3 ? ', …' : ''})`);
  if (preview.forks_kept.length) stays.unshift(message(preview.forks_kept.length === 1 ? 'plannerLifetime.fork' : 'plannerLifetime.forks', { count: preview.forks_kept.length }));
  return { goes: message('plannerLifetime.deletes', { items: goes.join(', ') }), stays: message('plannerLifetime.keeps', { items: stays.join(' und ') }) };
}

/** Export and permanent deletion of one draft; with `preview`, the confirmation step. */
export function lifetimeNodes({ draft, exportHref, preview = null }, on) {
  const body = [
    el('p', null, message('plannerLifetime.exportNote')),
    el('div', { class: 'ds-actions' },
      el('a', { href: exportHref, download: `planner-chat-${draft.id.slice(0, 8)}.json`, class: 'ds-btn ds-btn-secondary' }, message('plannerLifetime.export')),
      preview ? null : button({ label: message('plannerLifetime.deleteNow'), variant: 'danger', on: { click: () => on.preview() } })),
  ];
  if (preview) {
    const { goes, stays } = previewLines(preview);
    body.push(notice({ kind: 'warning', title: message('plannerLifetime.confirmDelete', { title: preview.title }) },
      el('p', null, goes),
      el('p', null, stays),
      el('div', { class: 'ds-actions' },
        button({ label: message('plannerLifetime.delete'), variant: 'danger', on: { click: () => on.remove(preview.confirm) } }),
        button({ label: message('plannerLifetime.cancel'), variant: 'quiet', on: { click: () => on.cancel() } }))));
  }
  return panel({ title: message('plannerLifetime.panel') }, ...body);
}

/** The owner's retention for archived drafts. */
export function retentionNodes({ retention }, on) {
  const current = retention?.archived_days ?? null;
  const choices = RETENTION_CHOICES.some((c) => c.days === current) ? RETENTION_CHOICES
    : [...RETENTION_CHOICES, { days: current, label: message('plannerLifetime.deleteDays', { days: current }) }];
  const select = el('select', { name: 'archived_days', id: 'planner-retention' },
    choices.map((c) => el('option', { value: c.days === null ? '' : String(c.days), selected: c.days === current }, c.label)));
  const form = el('form', { class: 'planner-retention', on: { submit: (event) => {
    event.preventDefault();
    on.retention(select.value === '' ? null : Number(select.value));
  } } },
  field({ id: 'planner-retention', label: message('plannerLifetime.archived'), hint: message('plannerLifetime.retentionHint'), control: select }),
  button({ label: message('plannerLifetime.save'), type: 'submit' }));
  return panel({ title: message('plannerLifetime.retentionPanel') }, form);
}
