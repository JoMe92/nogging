// The design-system reference page, `#/design` (design Decision 9). It shows every shared
// component in every state with invented text, reads nothing from `nogg api`, makes no request and
// is not in the navigation. A reviewer opens it to check a component in both themes and at 360
// CSS pixels. Hover, focus and active are shown through the `is-*` classes components.css defines.
import { registerView } from '../router.js';
import { el } from '../dom.js';
import { chartPanel } from '../chart.js';
import { message, statusMessage } from '../messages.js';
import {
  actionable, badge, button, card, chip, counterText, emptyState, errorState, field, freshness, input, loadingState, nextAction, notice, pageHeading, panel,
  priority, row, select, statusRow, submenu, tab, table, tabs, textarea, time, toolbar,
} from '../components.js';

const specimen = (label, ...nodes) => el('div', { class: 'ds-specimen' }, el('span', { class: 'ds-specimen-label' }, label), ...nodes);
const d = (key, values) => message(`design.${key}`, values);

function buttons() {
  return ['primary', 'secondary', 'quiet', 'danger'].map((variant) => specimen(variant,
    button({ label: d('default'), variant }),
    button({ label: d('hover'), variant, class: 'is-hover' }),
    button({ label: d('focus'), variant, class: 'is-focus' }),
    button({ label: d('active'), variant, class: 'is-active' }),
    button({ label: d('disabled'), variant, disabled: true }),
    button({ label: d('save'), variant, busy: true, busyLabel: d('saving') })));
}

function fields() {
  const options = [{ value: 'a', label: d('firstChoice') }, { value: 'b', label: d('secondChoice') }];
  return el('div', { class: 'ds-specimen' },
    field({ id: 'ds-plain', label: d('plainField'), control: input({ placeholder: d('inventedText') }) }),
    field({ id: 'ds-hint', label: d('withHint'), hint: d('enterShort'), control: input({ value: d('sampleValue') }), counter: counterText(d('sampleValue'), 120) }),
    field({ id: 'ds-problem', label: d('withProblem'), hint: d('lettersOnly'), problem: d('notAccepted'), control: input({ value: '12345' }) }),
    field({ id: 'ds-off', label: d('disabled'), control: input({ value: d('cannotChange'), disabled: true }) }),
    field({ id: 'ds-select', label: d('select'), control: select({ options, value: 'b' }) }),
    field({ id: 'ds-area', label: d('textArea'), hint: d('severalLines'), control: textarea({ value: `${d('firstLine')}\n${d('secondLine')}` }) }));
}

function chips() {
  return [
    specimen(d('status'), ...['open', 'in_progress', 'blocked', 'deferred', 'closed'].map((status) => chip({ kind: 'status', value: status, text: statusMessage(status) }))),
    specimen('agent', ...[['claude', 'Claude Code'], ['codex', 'Codex'], ['pi', 'Pi'], ['agy', 'Antigravity'], ['unknown', 'Other']].map(([value, text]) => chip({ kind: 'agent', value, text }))),
    specimen('CI', chip({ kind: 'ci', value: 'passing', text: message('delivery.ci.passing') }), chip({ kind: 'ci', value: 'failing', text: message('delivery.ci.failing') }), chip({ kind: 'ci', value: 'pending', text: message('delivery.ci.pending') })),
    specimen(d('live'), chip({ kind: 'live', value: 'live', text: d('runningLive') }), chip({ kind: 'live', value: 'ended', text: statusMessage('ended') })),
    specimen(d('badge'), `${d('sessions')} `, badge(3)),
  ];
}

function tabStates(nowMs) {
  const items = [tab({ label: d('current'), href: '#/design', current: true }), tab({ label: d('hover'), href: '#/design', class: 'is-hover' }),
    tab({ label: d('focus'), href: '#/design', class: 'is-focus' }), tab({ label: d('active'), href: '#/design', class: 'is-active' }), tab({ label: d('other'), href: '#/design' })];
  return [tabs(d('tabsExample'), items), submenu(d('submenuExample'), [tab({ label: d('firstPage'), href: '#/design', current: true }), tab({ label: d('secondPage'), href: '#/design' })]),
    specimen(d('time'), time('2026-12-11T09:30:00Z', { nowMs, timeZone: 'UTC' }), ' ', time('2026-12-09T09:30:00Z', { nowMs, timeZone: 'UTC' }))];
}

const NAMES = [['taskLogin', 'high', '2026-12-11T11:58:00Z'], ['taskContrast', 'medium', '2026-12-11T11:20:00Z'], ['taskList', 'low', '2026-12-10T08:00:00Z']];

function densities(nowMs) {
  const list = (density) => el('ul', { class: 'ds-rows', 'data-density': density, 'aria-label': d('densityAria', { density: d(density) }) },
    NAMES.map(([name, level, at], index) => row({ selected: index === 0 }, el('span', null, d(name)), priority(level), freshness(at, { nowMs }))));
  return [specimen(d('comfortable'), list('comfortable')), specimen(d('compact'), list('compact')),
    el('p', { class: 'ds-hint' }, d('densityHint'))];
}

function actionsExample() {
  return [nextAction({ title: d('approveDevelopment'), effect: d('approveEffect'), action: button({ label: d('approve'), variant: 'primary' }) }),
    specimen(d('hierarchy'), button({ label: d('approve'), variant: 'primary' }), button({ label: d('refresh'), variant: 'secondary' }), button({ label: d('later'), variant: 'quiet' }), button({ label: d('drop'), variant: 'danger' })),
    el('p', { class: 'ds-hint' }, d('actionHint'))];
}

function freshnessExample(nowMs) {
  return [specimen(d('freshnessSpecimen'), freshness('2026-12-11T11:58:00Z', { nowMs }), freshness('2026-12-11T11:20:00Z', { nowMs }), freshness('2026-12-10T08:00:00Z', { nowMs }), freshness(null, { nowMs })),
    specimen(d('prioritySpecimen'), priority('high'), priority('medium'), priority('low'))];
}

function toolbarExample(nowMs) {
  return [specimen('toolbar', toolbar(d('toolbarTitle'), button({ label: d('pause'), variant: 'quiet' }), button({ label: d('refreshNow'), variant: 'secondary' }))),
    specimen(d('statusRow'), statusRow([freshness('2026-12-11T11:58:00Z', { nowMs }), d('readsEvery'), d('runningHistory')])),
    specimen(d('pausedStale'), statusRow([freshness('2026-12-11T11:20:00Z', { nowMs }), d('pausedContinues')], { stale: true })),
    el('p', { class: 'ds-hint' }, d('pauseHint'))];
}

function focusExample() {
  return [specimen(d('focusRing'), button({ label: d('button'), variant: 'secondary', class: 'is-focus' }), tab({ label: d('tab'), href: '#/design', class: 'is-focus' }),
    input({ class: 'is-focus', 'aria-label': d('focusedField'), value: d('focused') })),
    el('p', { class: 'ds-hint' }, d('focusHint'))];
}

function messagesExample() {
  return [actionable({ kind: 'danger', title: d('saveFailed'), why: d('serverError'), next: d('checkConnection'), command: 'invented-command --retry', actions: [button({ label: d('tryAgain'), variant: 'primary' })] }),
    actionable({ kind: 'warning', title: d('updatesPaused'), why: d('youPaused'), next: d('resumeSee'), actions: [button({ label: d('resume'), variant: 'secondary' })] })];
}

/** Every section of the reference page, built from invented text and a fixed clock. */
export function designNodes(nowMs = Date.parse('2026-12-11T12:00:00Z')) {
  return [
    pageHeading(message('design.title')),
    notice({ kind: 'info', title: message('design.reference') }, message('design.referenceText')),
    panel({ title: message('design.colours'), id: 'ds-colours' }, el('ul', { class: 'ds-swatches' },
      ['canvas', 'raised', 'surface', 'selected', 'emphasis', 'accent', 'info', 'success', 'warning', 'danger'].map((role) => el('li', { class: `ds-swatch ds-swatch-${role}` }, role)))),
    panel({ title: message('design.density'), id: 'ds-density' }, densities(nowMs)),
    panel({ title: message('design.actions'), id: 'ds-actions' }, actionsExample()),
    panel({ title: message('design.freshness'), id: 'ds-freshness' }, freshnessExample(nowMs)),
    panel({ title: message('design.toolbar'), id: 'ds-toolbar' }, toolbarExample(nowMs)),
    panel({ title: message('design.focus'), id: 'ds-focus' }, focusExample()),
    panel({ title: message('design.messages'), id: 'ds-messages' }, messagesExample()),
    panel({ title: message('design.buttons'), id: 'ds-buttons' }, buttons()),
    panel({ title: message('design.fields'), id: 'ds-fields' }, fields()),
    panel({ title: message('design.chips'), id: 'ds-chips' }, chips()),
    panel({ title: message('design.cards'), id: 'ds-cards' }, specimen(d('card'), card(null, d('cardCopy')), card({ nested: true }, d('nestedCard')))),
    panel({ title: message('design.table'), id: 'ds-table' }, table({ caption: d('modelsInvented'), head: [d('harness'), d('standard'), d('complex')], rows: [[d('alpha'), 'model-one', 'model-two'], [d('beta'), 'model-three', d('none')]], rowHeader: true })),
    panel({ title: message('design.tabs'), id: 'ds-tabs' }, tabStates(nowMs)),
    panel({ title: message('design.notices'), id: 'ds-notices' }, ['info', 'success', 'warning', 'danger'].map((kind) => notice({ kind, title: d('focusNotice', { kind: d(`kind.${kind}`) }) }, d('oneLine')))),
    panel({ title: message('design.states'), id: 'ds-states' },
      emptyState({ title: message('design.empty'), text: message('design.startWith'), hint: d('inventedCommand') }),
      loadingState({ title: message('design.loading'), text: message('design.waiting') }),
      errorState({ title: message('design.unavailable'), text: message('design.retry') })),
    panel({ title: message('design.charts'), id: 'ds-charts' },
      chartPanel({ title: d('dailyBars'), rows: [{ day: '2026-12-10', value: 2 }, { day: '2026-12-11', value: 4 }], freshnessText: d('updatedBeads') }),
      chartPanel({ title: d('histogram'), rows: [{ label: '1-4 h', value: 3 }, { label: '4-12 h', value: 1 }], freshnessText: d('updatedBeads') }),
      chartPanel({ title: d('lateSource'), rows: [{ day: '2026-11-01', value: null }, { day: '2026-11-20', value: 1 }], freshnessText: d('updatedTests') }),
      chartPanel({ title: d('staleChart'), state: 'stale', rows: [{ day: '2026-12-10', value: 2 }], freshnessText: d('staleBeads') }),
      chartPanel({ title: d('notAvailable'), state: 'unavailable', freshnessText: d('testsUnavailable') }),
      chartPanel({ title: d('noRecords'), state: 'absent', freshnessText: d('notRecordedHere') }),
      chartPanel({ title: d('loadingChart'), state: 'loading', freshnessText: d('waitingFirstRead') })),
  ];
}

registerView('design', {
  title: message('design.title'),
  render(container) {
    container.append(...designNodes());
  },
});
