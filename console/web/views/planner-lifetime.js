// The lifetime of a planning draft on the Planner page (TASK-NCW-009): export it, delete it for good
// after a preview that names what goes and what stays, and the owner's retention for archived
// drafts. Pure builders, like views/planner.js: they take a state and callbacks, so the tests
// render them on the fake document.
import { el } from '../dom.js';
import { button, field, notice, panel } from '../components.js';

/** The retention choices the page offers; the server takes any whole number of days up to 3650. */
export const RETENTION_CHOICES = Object.freeze([
  { days: null, label: 'Keep archived drafts' },
  { days: 30, label: 'Delete archived drafts after 30 days' },
  { days: 90, label: 'Delete archived drafts after 90 days' },
  { days: 365, label: 'Delete archived drafts after a year' },
]);

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** What a deletion removes and keeps, in words, from the server's preview. */
export function previewLines(preview) {
  const goes = [plural(preview.turns, 'message', 'messages'), plural(preview.attachments, 'attachment', 'attachments')];
  if (preview.provider_session) goes.push(`the ${preview.provider_session === 'pi' ? 'Pi' : preview.provider_session} session of this chat`);
  const stays = ['tickets, plans and audit records made from it'];
  // The project records it refers to (TASK-NCW-010) live in Git or Beads and stay.
  const records = preview.formal_records_kept ?? [];
  if (records.length) stays.unshift(`the ${plural(records.length, 'project record', 'project records')} it refers to (${records.slice(0, 3).map((r) => r.id).join(', ')}${records.length > 3 ? ', …' : ''})`);
  if (preview.forks_kept.length) stays.unshift(plural(preview.forks_kept.length, 'fork', 'forks'));
  return { goes: `Deletes ${goes.join(', ')}.`, stays: `Keeps ${stays.join(' and ')}.` };
}

/** Export and permanent deletion of one draft; with `preview`, the confirmation step. */
export function lifetimeNodes({ draft, exportHref, preview = null }, on) {
  const body = [
    el('p', null, 'Export saves this chat, versioned plan, interface alternatives and selection rationale as a JSON file. Deleting it removes it from every paired device and cannot be undone.'),
    el('div', { class: 'ds-actions' },
      el('a', { href: exportHref, download: `planner-chat-${draft.id.slice(0, 8)}.json`, class: 'ds-btn ds-btn-secondary' }, 'Export as JSON'),
      preview ? null : button({ label: 'Delete permanently…', variant: 'danger', on: { click: () => on.preview() } })),
  ];
  if (preview) {
    const { goes, stays } = previewLines(preview);
    body.push(notice({ kind: 'warning', title: `Delete “${preview.title}” permanently?` },
      el('p', null, goes),
      el('p', null, stays),
      el('div', { class: 'ds-actions' },
        button({ label: 'Delete permanently', variant: 'danger', on: { click: () => on.remove(preview.confirm) } }),
        button({ label: 'Cancel', variant: 'quiet', on: { click: () => on.cancel() } }))));
  }
  return panel({ title: 'Keep, export or delete' }, ...body);
}

/** The owner's retention for archived drafts. */
export function retentionNodes({ retention }, on) {
  const current = retention?.archived_days ?? null;
  const choices = RETENTION_CHOICES.some((c) => c.days === current) ? RETENTION_CHOICES
    : [...RETENTION_CHOICES, { days: current, label: `Delete archived drafts after ${current} days` }];
  const select = el('select', { name: 'archived_days', id: 'planner-retention' },
    choices.map((c) => el('option', { value: c.days === null ? '' : String(c.days), selected: c.days === current }, c.label)));
  const form = el('form', { class: 'planner-retention', on: { submit: (event) => {
    event.preventDefault();
    on.retention(select.value === '' ? null : Number(select.value));
  } } },
  field({ id: 'planner-retention', label: 'Archived drafts', hint: 'Applies to drafts archived and unchanged for that long, on every paired device. Tickets and plans made from a draft are never deleted.', control: select }),
  button({ label: 'Save', type: 'submit' }));
  return panel({ title: 'Retention' }, form);
}
