// The design-system reference page, `#/design` (design Decision 9). It shows every shared
// component in every state with invented text, reads nothing from `nogg api`, makes no request and
// is not in the navigation. A reviewer opens it to check a component in both themes and at 360
// CSS pixels. Hover, focus and active are shown through the `is-*` classes components.css defines.
import { registerView } from '../router.js';
import { el } from '../dom.js';
import {
  badge, button, card, chip, counterText, emptyState, errorState, field, input, loadingState, notice, pageHeading, panel,
  select, submenu, tab, table, tabs, textarea, time,
} from '../components.js';

const specimen = (label, ...nodes) => el('div', { class: 'ds-specimen' }, el('span', { class: 'ds-specimen-label' }, label), ...nodes);

function buttons() {
  return ['primary', 'secondary', 'quiet', 'danger'].map((variant) => specimen(variant,
    button({ label: 'Default', variant }),
    button({ label: 'Hover', variant, class: 'is-hover' }),
    button({ label: 'Focus', variant, class: 'is-focus' }),
    button({ label: 'Active', variant, class: 'is-active' }),
    button({ label: 'Disabled', variant, disabled: true }),
    button({ label: 'Save', variant, busy: true, busyLabel: 'Saving…' })));
}

function fields() {
  const options = [{ value: 'a', label: 'First choice' }, { value: 'b', label: 'Second choice' }];
  return el('div', { class: 'ds-specimen' },
    field({ id: 'ds-plain', label: 'A plain field', control: input({ placeholder: 'Invented text' }) }),
    field({ id: 'ds-hint', label: 'With a hint', hint: 'One short line that says what to enter.', control: input({ value: 'Sample value' }), counter: counterText('Sample value', 120) }),
    field({ id: 'ds-problem', label: 'With a problem', hint: 'Letters only.', problem: 'This value is not accepted. Use letters only.', control: input({ value: '12345' }) }),
    field({ id: 'ds-off', label: 'Disabled', control: input({ value: 'Cannot change', disabled: true }) }),
    field({ id: 'ds-select', label: 'A select', control: select({ options, value: 'b' }) }),
    field({ id: 'ds-area', label: 'A text area', hint: 'Several lines.', control: textarea({ value: 'First line\nSecond line' }) }));
}

function chips() {
  return [
    specimen('status', ...['open', 'in_progress', 'blocked', 'deferred', 'closed'].map((status) => chip({ kind: 'status', value: status, text: status.replace('_', ' ') }))),
    specimen('agent', ...[['claude', 'Claude Code'], ['codex', 'Codex'], ['pi', 'Pi'], ['agy', 'Antigravity'], ['unknown', 'Other']].map(([value, text]) => chip({ kind: 'agent', value, text }))),
    specimen('CI', chip({ kind: 'ci', value: 'passing', text: 'CI passing' }), chip({ kind: 'ci', value: 'failing', text: 'CI failing' }), chip({ kind: 'ci', value: 'pending', text: 'CI pending' })),
    specimen('live', chip({ kind: 'live', value: 'live', text: 'Live' }), chip({ kind: 'live', value: 'ended', text: 'Ended' })),
    specimen('badge', 'Sessions ', badge(3)),
  ];
}

function tabStates(nowMs) {
  const items = [tab({ label: 'Current', href: '#/design', current: true }), tab({ label: 'Hover', href: '#/design', class: 'is-hover' }),
    tab({ label: 'Focus', href: '#/design', class: 'is-focus' }), tab({ label: 'Active', href: '#/design', class: 'is-active' }), tab({ label: 'Other', href: '#/design' })];
  return [tabs('Tabs example', items), submenu('Submenu example', [tab({ label: 'First page', href: '#/design', current: true }), tab({ label: 'Second page', href: '#/design' })]),
    specimen('time', time('2026-12-11T09:30:00Z', { nowMs, timeZone: 'UTC' }), ' ', time('2026-12-09T09:30:00Z', { nowMs, timeZone: 'UTC' }))];
}

/** Every section of the reference page, built from invented text and a fixed clock. */
export function designNodes(nowMs = Date.parse('2026-12-11T12:00:00Z')) {
  return [
    pageHeading('Design system'),
    notice({ kind: 'info', title: 'Reference page' }, 'Every component in every state, with invented text. Switch the theme in the header and narrow the window to 360 pixels to check both.'),
    panel({ title: 'Colour roles', id: 'ds-colours' }, el('ul', { class: 'ds-swatches' },
      ['surface', 'accent', 'info', 'success', 'warning', 'danger'].map((role) => el('li', { class: `ds-swatch ds-swatch-${role}` }, role)))),
    panel({ title: 'Buttons', id: 'ds-buttons' }, buttons()),
    panel({ title: 'Form fields', id: 'ds-fields' }, fields()),
    panel({ title: 'Chips and badges', id: 'ds-chips' }, chips()),
    panel({ title: 'Cards and panels', id: 'ds-cards' }, specimen('card', card(null, 'A card holds one thing.'), card({ nested: true }, 'A nested card.'))),
    panel({ title: 'Table', id: 'ds-table' }, table({ caption: 'Models per tier (invented)', head: ['Harness', 'Standard', 'Complex'], rows: [['Alpha', 'model-one', 'model-two'], ['Beta', 'model-three', 'none']], rowHeader: true })),
    panel({ title: 'Tabs and submenu', id: 'ds-tabs' }, tabStates(nowMs)),
    panel({ title: 'Notices', id: 'ds-notices' }, ['info', 'success', 'warning', 'danger'].map((kind) => notice({ kind, title: `A ${kind} notice` }, 'One line that says what happened.'))),
    panel({ title: 'Empty, loading and failed', id: 'ds-states' },
      emptyState({ title: 'Nothing here yet', text: 'Start one with', hint: 'an invented command' }),
      loadingState({ title: 'Loading…', text: 'Waiting for the first answer.' }),
      errorState({ title: 'This is not available', text: 'The page tries again shortly.' })),
  ];
}

registerView('design', {
  title: 'Design system',
  render(container) {
    container.append(...designNodes());
  },
});
