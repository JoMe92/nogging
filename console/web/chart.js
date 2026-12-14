// Shared accessible chart component (console-dashboard Decision 5): SVG and a table are two
// views of the same rows. Every mark is built with the DOM helper and colours come from CSS tokens.
import { el, svg } from './dom.js';
import { button, emptyState, errorState, loadingState, panel, table } from './components.js';
import { message } from './messages.js';

export const CHART_STATES = Object.freeze(['fresh', 'stale', 'unavailable', 'absent', 'loading']);
let patternNumber = 0;

function safeRows(rows) {
  return Array.isArray(rows) ? rows.filter((row) => row && (typeof row.day === 'string' || typeof row.label === 'string')
    && (row.value === null || (Number.isFinite(row.value) && row.value >= 0))) : [];
}

function bars(rows) {
  const width = 600;
  const height = 180;
  const top = 8;
  const bottom = 28;
  const plot = height - top - bottom;
  const slot = width / Math.max(1, rows.length);
  const barWidth = Math.max(1, slot * 0.68);
  const max = Math.max(1, ...rows.map((row) => row.value ?? 0));
  const id = `chart-gap-${++patternNumber}`;
  const firstValue = rows.find((row) => row.value !== null);
  const gap = firstValue && rows.some((row) => row.value === null)
    ? message('dashboard.noDataBefore', { date: firstValue.day ?? firstValue.label }) : null;
  return {
    gap,
    node: svg('svg', { class: 'ds-chart-svg', viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-hidden': 'true', focusable: 'false' },
      svg('defs', null, svg('pattern', { id, width: 8, height: 8, patternUnits: 'userSpaceOnUse', class: 'ds-chart-pattern' },
        svg('path', { d: 'M-2,2 l4,-4 M0,8 l8,-8 M6,10 l4,-4', class: 'ds-chart-hatch' }))),
      rows.map((row, index) => {
        const x = index * slot + (slot - barWidth) / 2;
        const valueHeight = row.value === null ? plot : plot * row.value / max;
        return svg('g', { class: row.value === null ? 'ds-chart-gap' : 'ds-chart-value' },
          svg('rect', { x: x.toFixed(2), y: (top + plot - valueHeight).toFixed(2), width: barWidth.toFixed(2), height: Math.max(1, valueHeight).toFixed(2), class: row.value === null ? 'ds-chart-gap-mark' : 'ds-chart-bar', ...(row.value === null ? { fill: `url(#${id})` } : {}) }),
          index % Math.max(1, Math.ceil(rows.length / 8)) === 0
            ? svg('text', { x: (index * slot + slot / 2).toFixed(2), y: height - 6, class: 'ds-chart-label', 'text-anchor': 'middle' }, String(row.day ?? row.label)) : null);
      })),
  };
}

/** A titled chart panel with loading, absent, unavailable, stale and fresh states. */
export function chartPanel({ title, rows = [], state = 'fresh', freshnessText = message('dashboard.notUpdated'), caption = `${title} values`, valueLabel = message('dashboard.count'), summary = null, gapLabel = null, tableRows = null }) {
  const values = safeRows(rows);
  const stateName = CHART_STATES.includes(state) ? state : 'unavailable';
  const freshness = el('p', { class: `ds-chart-freshness${stateName === 'stale' ? ' is-stale' : ''}`, role: 'status' }, freshnessText);
  let content;
  let toggle = null;
  if (stateName === 'loading') content = loadingState({ title: message('dashboard.chartLoading'), text: message('dashboard.chartWaiting') });
  else if (stateName === 'unavailable') content = errorState({ title: message('dashboard.chartUnavailable'), text: freshnessText });
  else if (stateName === 'absent' || values.length === 0) content = emptyState({ title: message('dashboard.chartEmpty'), text: message('dashboard.chartEmptyText') });
  else {
    const drawn = bars(values);
    const gap = drawn.gap ? (gapLabel ?? drawn.gap) : null;
    const chart = el('div', { class: 'ds-chart-visual' }, drawn.node);
    const bodyRows = tableRows ?? values.map((row) => [row.day ?? row.label, row.value === null ? gap ?? message('dashboard.chartEmpty') : String(row.value)]);
    const dataTable = table({ caption, head: [message('dashboard.dayOrBucket'), valueLabel], rows: bodyRows });
    dataTable.hidden = true;
    toggle = button({ label: message('dashboard.table'), variant: 'secondary', class: 'ds-chart-toggle', 'aria-expanded': 'false' });
    toggle.addEventListener('click', () => {
      const show = dataTable.hidden;
      dataTable.hidden = !show;
      chart.hidden = show;
      toggle.textContent = show ? message('dashboard.chart') : message('dashboard.table');
      toggle.setAttribute('aria-expanded', String(show));
    });
    content = el('div', { class: 'ds-chart-content' },
      el('p', { class: 'ds-chart-summary' }, summary ?? gap ?? message('dashboard.valuesAvailable', { count: values.length })),
      chart, dataTable);
  }
  return panel({ title, class: `ds-chart-panel ds-chart-${stateName}` }, freshness, toggle, content);
}
