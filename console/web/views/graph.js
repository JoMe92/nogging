// The Graph page (console-flow-and-graph Decisions 7 to 11): a 2D map of the whole Beads graph, drawn
// as SVG through dom.js at the positions `nogg api graph` computed, with no library. It opens on the
// changes as clusters with their counts; a cluster opens into its Beads and "Back to all changes"
// closes it. Pan by drag, zoom by wheel, pinch or the "+", "−" and "Fit" buttons. Every cluster and
// Bead is focusable and named; Enter on a Bead opens its panel (a side panel, a sheet on a phone)
// with its fields, its edges as links and its ticket link. `#/graph/<id>` opens on that Bead. A
// timeline replays the history from the first Bead's day to today without moving anything, the
// filter shows "Open only" (a phone's default), "All" or one change, and the list view under the map
// lists the same Beads as text. The page reads /api/v1/graph, which the server answers from one
// refresher, every 60 seconds while it is open, and changes nothing.
import { newIdeaAction } from '../onboarding.js';
import { registerView } from '../router.js';
import { message } from '../messages.js';
import { el, svg, clear } from '../dom.js';
import { button, card, chip, emptyState, field, input, notice, pageHeading, select as selectNode, table, time } from '../components.js';
import { readJson, freshnessText } from '../ticket-read.js';
import { createViewPoller } from '../view-poller.js';
import { changeClusterId, changeOfCluster, selectChange, selectedChange } from '../workspace-selection.js';
import {
  DRAG_SLOP, FILTER_ALL, POLL_MS, ZOOM_STEP, centreOn, clampDay, clusterOf, dayText, defaultFilter, emptyText, filterChoices,
  fitBox, graphHref, graphText, historyOf, isChangeFilter, knownFilter, listRows, mapView, panBox, panelOf, pinchBox, shortText,
  stepWeek, timelineOf, toMap, viewBoxText, wheelFactor, zoomBox,
} from '../graph-model.js';

const DEFAULT_VIEWPORT = Object.freeze({ width: 960, height: 600 });
const ACTIVATE = new Set(['Enter', ' ']);
const classWord = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, 40);
/** Move the focus without scrolling the page: the map brings a focused node into view itself. */
const focusOn = (node) => node?.focus?.({ preventScroll: true });
/**
 * Keep the address on what is shown (`#/graph/<id>` with a Bead's panel open, else `#/graph`)
 * without a `hashchange`, so a reload or "back" from a ticket comes back to the same Bead.
 */
function setAddress(hash) {
  if (globalThis.location?.hash !== hash) globalThis.history?.replaceState?.(null, '', hash);
}

/** The arrow head every edge ends in; its colour comes from the stylesheet. */
const arrowDefs = () => svg('defs', null,
  svg('marker', { id: 'graph-arrow', viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '7', markerHeight: '7', orient: 'auto-start-reverse' },
    svg('path', { class: 'graph-arrow', d: 'M 0 0 L 10 5 L 0 10 z' })));

/** The sentence under the timeline: what a past day can and cannot show. */
export const HISTORY_NOTE = message('graph.historyNote');

/** A day as a `<time>` element. */
const dayTime = (day) => el('time', { datetime: dayText(day) }, dayText(day));

/**
 * One Graph page for the answers handed to show(); it reads nothing itself, so a test drives it
 * with the fake document and a fixed clock. `width` is the screen's width in CSS pixels, which picks
 * the first filter.
 * The selected change is shared with the Roadmap (`change`, with `onChange` when this page chooses
 * another): a page without a Bead in its address opens on that change's cluster.
 * @param {{viewport?: () => {width: number, height: number}, selected?: string | null, width?: number,
 *   now?: () => number, change?: string | null, onChange?: (name: string | null) => void}} [options]
 */
export function createGraphPage({ viewport, selected = null, width, now = () => Date.now(), change = null, onChange = () => {} } = {}) {
  let data = null;
  let openId = null;
  let selectedId = selected;
  let chosen = change;  // the change both views have selected, by name
  let box = null;
  let view = null;
  let line = null;      // the timeline of the answer: its first day and today
  let day = null;       // the day shown, a UTC day number; null is today
  let filter = defaultFilter(width);
  let broad = filter;   // the last "Open only" or "All", where "Back to all changes" returns from a change
  let phoneView = 'map';
  let history = null;
  let choicesKey = null;
  let listKey = null;
  let textKey = null;
  let filterControl = null;
  let shown = null;     // the answer last drawn, as text: an unchanged refresh redraws nothing
  const elements = new Map();
  const pointers = new Map();
  let gesture = null;   // {kind: 'drag' | 'pinch', start box, start points, moved}
  let suppressClick = false;
  let safariGesture = null;   // the box when a Safari trackpad pinch began
  let panelKey = null;        // the panel last drawn, as text: an unchanged one is not rebuilt
  let panelHeading = null;

  const where = el('p', { class: 'graph-where', 'aria-live': 'polite' });
  const back = button({ label: message('work.backChanges'), class: 'graph-back', hidden: true, on: { click: () => api.back() } });
  const controls = el('div', { class: 'graph-controls', role: 'group', 'aria-label': message('work.zoom') },
    button({ label: '+', 'aria-label': message('work.zoomIn'), on: { click: () => api.zoom(ZOOM_STEP) } }),
    button({ label: '−', 'aria-label': message('work.zoomOut'), on: { click: () => api.zoom(1 / ZOOM_STEP) } }),
    button({ label: message('work.fit'), 'aria-label': message('work.fit'), on: { click: () => api.fit() } }));
  const viewSwitch = el('div', { class: 'graph-phone-view', role: 'group', 'aria-label': message('work.graphView') },
    button({ label: message('work.mapView'), 'aria-pressed': 'true', on: { click: () => api.setPhoneView('map') } }),
    button({ label: message('work.listView'), 'aria-pressed': 'false', on: { click: () => api.setPhoneView('list') } }));
  const edgeLayer = svg('g', { class: 'graph-edges', 'aria-hidden': 'true' });
  const itemLayer = svg('g', { class: 'graph-items' });
  const map = svg('svg', {
    class: 'graph-svg', role: 'group', preserveAspectRatio: 'xMidYMid meet', focusable: 'false',
    on: {
      wheel: onWheel, pointerdown: onPointerDown, pointermove: onPointerMove, pointerup: onPointerUp,
      pointercancel: onPointerUp, lostpointercapture: onPointerUp,
      gesturestart: onGestureStart, gesturechange: onGestureChange, gestureend: () => { safariGesture = null; },
    },
  }, arrowDefs(), edgeLayer, itemLayer);
  const panelSlot = el('div', { class: 'graph-panel-slot' });
  const body = el('div', { class: 'graph-body' }, el('div', { class: 'graph-map' }, map), panelSlot);
  const roadmapLink = el('a', { class: 'graph-roadmap-link', href: '#/roadmap', hidden: true });
  const textSummary = el('p', { class: 'graph-text-summary' });
  const textList = el('ul', { class: 'graph-text-list' });
  const textAlternative = el('details', { class: 'graph-text' },
    el('summary', null, message('work.textAlternative')), textSummary, textList);

  const slider = input({
    type: 'range', class: 'graph-timeline', min: '0', max: '0', step: '1', value: '0',
    on: { input: () => api.setDay(line.first + Number(slider.value)) },
  });
  const date = el('p', { class: 'graph-date' });
  const steps = el('div', { class: 'graph-steps', role: 'group', 'aria-label': message('graph.timelineSteps') },
    button({ label: message('graph.weekBack'), on: { click: () => api.setDay(stepWeek(line, day, -1)) } }),
    button({ label: message('graph.weekForward'), on: { click: () => api.setDay(stepWeek(line, day, 1)) } }),
    button({ label: message('work.today'), on: { click: () => api.setDay(null) } }));
  const filterSlot = el('div', { class: 'graph-filter' });
  const historyBar = el('div', { class: 'graph-history', role: 'group', 'aria-label': message('graph.historyFilter') },
    field({ id: 'graph-timeline', label: message('work.timeline'), control: slider, hint: HISTORY_NOTE, class: 'graph-timeline-field' }),
    el('div', { class: 'graph-when' }, date, steps),
    filterSlot);
  const empty = el('p', { class: 'graph-empty', role: 'status', hidden: true });
  const listCount = el('p', { class: 'graph-list-count' });
  const listSlot = el('div', { class: 'graph-list-slot' });
  const list = el('section', { class: 'graph-list', 'aria-labelledby': 'graph-list-title' },
    el('h2', { id: 'graph-list-title', class: 'graph-list-title' }, message('work.listView')), listCount, listSlot);
  const root = el('div', { class: 'graph' },
    historyBar, el('div', { class: 'graph-toolbar' }, back, where, roadmapLink, viewSwitch, controls), empty, textAlternative, body, list);
  root.setAttribute('data-phone-view', phoneView);

  function setPhoneView(next) {
    if (next !== 'map' && next !== 'list') return;
    phoneView = next;
    root.setAttribute('data-phone-view', phoneView);
    viewSwitch.children[0].setAttribute('aria-pressed', String(phoneView === 'map'));
    viewSwitch.children[1].setAttribute('aria-pressed', String(phoneView === 'list'));
  }

  const size = () => {
    const measured = viewport?.() ?? map.getBoundingClientRect?.();
    return measured && measured.width > 0 && measured.height > 0 ? { width: measured.width, height: measured.height } : DEFAULT_VIEWPORT;
  };
  const point = (event) => {
    const rect = map.getBoundingClientRect?.() ?? { left: 0, top: 0 };
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const setBox = (next) => {
    box = next;
    map.setAttribute('viewBox', viewBoxText(box));
  };

  function itemNode(item) {
    const { width, height } = view.size;
    const activate = () => (item.kind === 'group' ? api.open(item.id) : api.select(item.id, { focusPanel: true }));
    const classes = item.kind === 'group'
      ? ['graph-item', 'graph-group', `graph-kind-${classWord(item.clusterKind)}`, chosen && changeOfCluster(item.id) === chosen && 'graph-selected']
      : ['graph-item', 'graph-bead', `graph-status-${classWord(item.status)}`, item.id === selectedId && 'graph-selected'];
    const node = svg('g', {
      class: classes.filter(Boolean).join(' '), transform: `translate(${item.x} ${item.y})`, tabindex: '0', role: 'button',
      'aria-label': item.kind === 'group' && chosen && changeOfCluster(item.id) === chosen ? `${item.name} (selected)` : item.name, 'data-id': item.id,
      on: {
        click: () => {
          if (suppressClick) {
            suppressClick = false;
            return;
          }
          activate();
        },
        keydown: (event) => {
          if (!ACTIVATE.has(event.key)) return;
          event.preventDefault?.();
          activate();
        },
        focus: () => reveal(item),
      },
    },
    svg('rect', { x: -width / 2, y: -height / 2, width, height, rx: '6' }),
    item.kind === 'group'
      ? [svg('text', { class: 'graph-item-title', y: '-10' }, shortText(item.label, 24)),
        svg('text', { class: 'graph-item-sub', y: '14' }, item.counts)]
      : [svg('text', { class: 'graph-item-title', y: '-7' }, item.label),
        svg('text', { class: 'graph-item-sub', y: '12' }, shortText(item.title, 24))]);
    elements.set(item.id, node);
    return node;
  }

  /** A node the keyboard reaches outside the shown part of the map is brought to its middle. */
  function reveal(item) {
    if (!box) return;
    const outside = item.x < box.x || item.x > box.x + box.width || item.y < box.y || item.y > box.y + box.height;
    if (outside) setBox(centreOn(box, item));
  }

  /** The day and the filter held to what the answer knows; one change is always its cluster, opened. */
  function settle() {
    line = timelineOf(data, now());
    day = clampDay(line, day);
    if (knownFilter(data, filter) !== filter) filter = broad;
    if (isChangeFilter(filter)) openId = filter;
    history = historyOf(data, { day, filter });
  }

  /**
   * Show a Bead the day or the filter hides: one change becomes the Bead's change (or the last broad
   * filter), a Bead not yet created brings the timeline to today, and a closed one under "Open only"
   * turns the filter to "All".
   */
  function widen(id) {
    const cluster = clusterOf(data, id);
    if (isChangeFilter(filter) && cluster !== filter) filter = knownFilter(data, cluster) === cluster ? cluster : broad;
    settle();
    if (!history.status.has(id)) day = null;
    settle();
    if (!history.shown.has(id)) {
      filter = FILTER_ALL;
      broad = FILTER_ALL;
      settle();
    }
  }

  function drawHistory() {
    const today = day === null;
    const shown = day ?? line.today;
    slider.setAttribute('max', String(line.today - line.first));
    slider.setAttribute('value', String(shown - line.first));
    slider.value = String(shown - line.first);
    slider.setAttribute('aria-valuetext', today ? message('graph.todayDate', { date: dayText(shown) }) : dayText(shown));
    clear(date);
    date.append(today ? message('graph.showingToday') : message('graph.showing'), dayTime(shown));
    const choices = filterChoices(data);
    const key = JSON.stringify(choices);
    if (key !== choicesKey) {
      choicesKey = key;
      filterControl = selectNode({ options: choices, value: filter, on: { change: () => api.setFilter(filterControl.value) } });
      clear(filterSlot);
      filterSlot.appendChild(field({ id: 'graph-filter', label: message('work.show'), control: filterControl }));
    }
    filterControl.value = filter;
  }

  function drawList() {
    const rows = listRows(data, history, openId);
    const key = JSON.stringify([rows, day, filter, openId, selectedId]);
    if (key === listKey) return;
    listKey = key;
    clear(listSlot);
    const when = day === null ? message('work.today').toLowerCase() : `am ${dayText(day)}`;
    listCount.textContent = message('graph.listCount', { count: rows.length, when });
    if (rows.length === 0) {
      listSlot.appendChild(el('p', { class: 'graph-none' }, empty.textContent));
      return;
    }
    const at = now();
    listSlot.appendChild(table({
      caption: message('graph.listCaption', { when }),
      head: ['graph.id', 'graph.title', 'graph.change', 'graph.status', 'graph.created', 'graph.closed'].map((key) => message(key)),
      rowHeader: true,
      rows: rows.map((row) => [
        [el('a', { href: row.href }, row.id), row.id === selectedId ? el('span', { class: 'graph-list-selected' }, message('graph.selected')) : null],
        row.title,
        row.change,
        chip({ kind: 'status', value: row.status, text: row.statusText }),
        row.created ? time(row.created, { nowMs: at }) : '—',
        row.closed ? time(row.closed, { nowMs: at }) : '—',
      ]),
    }));
  }

  /** Choose the change of a cluster (or none) for both views; a cluster that is no change leaves the choice as it is. */
  function choose(cluster) {
    const name = changeOfCluster(cluster);
    if (!name || name === chosen) return;
    chosen = name;
    onChange(name);
  }

  function drawText() {
    const { summary, lines } = graphText(view);
    const key = JSON.stringify([summary, lines]);
    if (key === textKey) return;
    textKey = key;
    textSummary.textContent = summary;
    clear(textList);
    textList.append(...lines.map((line) => el('li', null, line)));
  }

  function draw() {
    settle();
    view = mapView(data, openId, history);
    openId = view.cluster?.id ?? null;
    elements.clear();
    clear(edgeLayer);
    clear(itemLayer);
    for (const edge of view.edges) {
      const near = selectedId && (edge.from === selectedId || edge.to === selectedId);
      edgeLayer.appendChild(svg('path', {
        class: ['graph-edge', `graph-edge-${classWord(edge.type)}`, near && 'graph-edge-near'].filter(Boolean).join(' '),
        d: edge.path, 'marker-end': 'url(#graph-arrow)',
      }));
    }
    for (const item of view.items) itemLayer.appendChild(itemNode(item));
    map.setAttribute('aria-label', view.mode === 'clusters' ? message('graph.mapAll') : message('graph.beadsOf', { change: view.cluster.label }));
    if (view.mode === 'clusters') {
      back.setAttribute('hidden', '');
      where.textContent = message('graph.allChanges', { count: view.items.length, groups: message(view.items.length === 1 ? 'graph.group' : 'graph.groups') });
    } else {
      back.removeAttribute('hidden');
      where.textContent = `${view.cluster.label} · ${view.counts}`;
    }
    if (view.items.length) {
      empty.textContent = '';
      empty.setAttribute('hidden', '');
    } else {
      empty.textContent = emptyText({ filter, day, cluster: view.cluster?.label ?? null });
      empty.removeAttribute('hidden');
    }
    drawHistory();
    drawList();
    drawText();
    if (chosen && clusterIdsHas(chosen)) {
      roadmapLink.textContent = message('graph.showRoadmap', { change: chosen });
      roadmapLink.removeAttribute('hidden');
    } else {
      roadmapLink.setAttribute('hidden', '');
    }
    drawPanel(false);
  }

  const clusterIdsHas = (name) => (Array.isArray(data?.clusters) ? data.clusters : []).some((cluster) => cluster?.id === changeClusterId(name));

  /**
   * The panel of the selected Bead. An unchanged panel is left as it is, so a refresh keeps the
   * focus and the scroll inside it; a changed one that held the focus gives it to its heading.
   */
  function drawPanel(focus) {
    const panel = selectedId && data && view?.mode === 'beads' && history.shown.has(selectedId) ? panelOf(data, selectedId, history) : null;
    const key = panel ? JSON.stringify(panel) : null;
    if (key !== null && key === panelKey) {
      if (focus) focusOn(panelHeading);
      return;
    }
    const active = globalThis.document?.activeElement;
    const heldFocus = Boolean(active && panelSlot.contains?.(active));
    panelKey = key;
    panelHeading = null;
    clear(panelSlot);
    if (!panel) {
      body.setAttribute('class', 'graph-body');
      return;
    }
    body.setAttribute('class', 'graph-body graph-has-panel');
    const heading = el('h2', { id: 'graph-panel-title', class: 'graph-panel-title', tabindex: '-1' }, panel.id);
    panelHeading = heading;
    // An edge is a link to the other Bead: within the page it selects that Bead in place (no
    // reload of the view); its address still opens it in a new tab.
    const follow = (id) => (event) => {
      event.preventDefault?.();
      api.select(id, { focusPanel: true });
    };
    const edgeList = (title, entries) => el('section', { class: 'graph-panel-edges', 'aria-label': title },
      el('h3', { class: 'graph-panel-subtitle' }, title),
      entries.length
        ? el('ul', { class: 'graph-edge-list' }, entries.map((entry) =>
          el('li', null, el('a', { href: entry.href, on: { click: follow(entry.id) } }, entry.id), ` ${entry.title}`,
            el('span', { class: 'graph-edge-type' }, ` (${entry.type})`))))
        : el('p', { class: 'graph-none' }, message('graph.none')));
    const fields = el('dl', { class: 'detail-fields' });
    for (const [label, value] of panel.fields) fields.append(el('dt', null, label), el('dd', null, value));
    fields.append(el('dt', null, message('graph.created')), el('dd', null, panel.created ? time(panel.created) : '—'),
      el('dt', null, message('graph.closed')), el('dd', null, panel.closed ? time(panel.closed) : '—'));
    const aside = card({ tag: 'aside', class: 'graph-panel', 'aria-labelledby': 'graph-panel-title',
      on: { keydown: (event) => { if (event.key === 'Escape') api.close(); } } },
    el('div', { class: 'graph-panel-head' }, heading,
      button({ label: message('graph.close'), variant: 'quiet', on: { click: () => api.close() } })),
    el('p', { class: 'graph-panel-text' }, panel.title),
    el('p', null, chip({ kind: 'status', value: panel.status, text: panel.statusText })),
    fields,
    edgeList(message('graph.dependsOn'), panel.dependsOn),
    edgeList(message('graph.neededBy'), panel.neededBy),
    el('p', null, el('a', { class: 'graph-ticket-link', href: panel.href }, message('graph.ticketLink', { id: panel.id }))));
    panelSlot.appendChild(aside);
    if (focus || heldFocus) focusOn(heading);
  }

  function onWheel(event) {
    if (!box) return;
    event.preventDefault?.();
    const at = point(event);
    setBox(zoomBox(box, wheelFactor(event.deltaY, event.deltaMode), toMap(box, size(), at.x, at.y)));
  }

  function onPointerDown(event) {
    if (!box || (event.button !== undefined && event.button !== 0)) return;
    pointers.set(event.pointerId, point(event));
    suppressClick = false;
    const [a, b] = [...pointers.values()];
    gesture = pointers.size >= 2
      ? { kind: 'pinch', start: box, points: [a, b], moved: true }
      : { kind: 'drag', start: box, points: [a], moved: false };
  }

  function onPointerMove(event) {
    if (!gesture || !pointers.has(event.pointerId)) return;
    // A mouse whose button is up lost its release (let go outside the map): the drag is over.
    if (event.pointerType === 'mouse' && (event.buttons & 1) === 0) {
      onPointerUp(event);
      return;
    }
    pointers.set(event.pointerId, point(event));
    if (gesture.kind === 'pinch' && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      setBox(pinchBox(gesture.start, size(), gesture.points, [a, b]));
      return;
    }
    const now = pointers.get(event.pointerId);
    const dx = now.x - gesture.points[0].x;
    const dy = now.y - gesture.points[0].y;
    if (!gesture.moved && Math.hypot(dx, dy) < DRAG_SLOP) return;
    if (!gesture.moved) map.setPointerCapture?.(event.pointerId);
    gesture.moved = true;
    setBox(panBox(gesture.start, size(), dx, dy));
  }

  function onPointerUp(event) {
    if (!pointers.has(event.pointerId)) return;
    if (gesture?.moved) {
      // The click that ends a drag is not a press on a node; any later click is.
      suppressClick = true;
      globalThis.setTimeout?.(() => { suppressClick = false; }, 0);
    }
    pointers.delete(event.pointerId);
    map.releasePointerCapture?.(event.pointerId);
    const left = [...pointers.values()];
    // The fingers still down carry on: two or more pinch on, one drags on, from where the map is.
    gesture = left.length >= 2 ? { kind: 'pinch', start: box, points: left.slice(0, 2), moved: true }
      : left.length === 1 ? { kind: 'drag', start: box, points: left, moved: true } : null;
  }

  // Safari on a Mac pinches a trackpad with its own gesture events, not with the wheel.
  function onGestureStart(event) {
    if (!box) return;
    event.preventDefault?.();
    safariGesture = { start: box, at: point(event) };
  }

  function onGestureChange(event) {
    if (!safariGesture || !Number.isFinite(event.scale) || event.scale <= 0) return;
    event.preventDefault?.();
    const { start, at } = safariGesture;
    setBox(zoomBox(start, event.scale, toMap(start, size(), at.x, at.y)));
  }

  const api = {
    root,
    /**
     * Draw an answer, keeping the open cluster, the selection, the view and a focused Bead where
     * they still exist. An answer equal to the one drawn changes nothing, so a refresh never moves
     * the focus.
     */
    show(next) {
      const text = JSON.stringify(next);
      if (text === shown) return;
      shown = text;
      const active = globalThis.document?.activeElement;
      const focusedId = active && elements.get(active.getAttribute?.('data-id')) === active ? active.getAttribute('data-id') : null;
      const first = data === null;
      data = next;
      if (selectedId && !clusterOf(data, selectedId)) selectedId = null;
      if (first && selectedId) {
        widen(selectedId);
        openId = clusterOf(data, selectedId);
        choose(openId);
      } else if (first && chosen && clusterIdsHas(chosen)) {
        // Opened from the roadmap with a change selected: its cluster, when the filter leaves any of its Beads.
        settle();
        const id = changeClusterId(chosen);
        if (data.nodes.some((node) => node?.cluster === id && history.shown.has(node.id))) openId = id;
      }
      const before = openId;
      draw();
      if (first || openId !== before || !box) {
        setBox(fitBox(view.frame, size()));
        const target = selectedId ? view.items.find((item) => item.id === selectedId) : null;
        if (first && target) setBox(centreOn(box, target));
      }
      if (focusedId && elements.has(focusedId)) focusOn(elements.get(focusedId));
    },
    /** Open one cluster into its Beads. */
    open(id) {
      if (isChangeFilter(filter) && id !== filter) filter = broad;
      openId = id;
      selectedId = null;
      choose(id);
      draw();
      setAddress('#/graph');
      setBox(fitBox(view.frame, size()));
      if (view.items[0]) focusOn(elements.get(view.items[0].id));
    },
    /** Back to all changes, the cluster that was open focused. */
    back() {
      const was = openId;
      if (isChangeFilter(filter)) filter = broad;
      openId = null;
      selectedId = null;
      draw();
      setAddress('#/graph');
      setBox(fitBox(view.frame, size()));
      if (was && elements.has(was)) focusOn(elements.get(was));
    },
    /** Select one Bead: its panel opens (and takes the focus when asked). */
    select(id, { focusPanel = false } = {}) {
      if (!data || !clusterOf(data, id)) return;
      widen(id);
      const cluster = clusterOf(data, id);
      const moved = cluster !== openId;
      openId = cluster;
      selectedId = id;
      choose(cluster);
      draw();
      setAddress(graphHref(id));
      if (moved) setBox(fitBox(view.frame, size()));
      if (focusPanel) drawPanel(true);
    },
    /** Close the panel and give the focus back to its Bead. */
    close() {
      const was = selectedId;
      selectedId = null;
      draw();
      setAddress('#/graph');
      if (was && elements.has(was)) focusOn(elements.get(was));
    },
    /** Show one day of the history (null is today); nothing moves. */
    setDay(next) {
      if (!data) return;
      day = clampDay(line, next);
      draw();
    },
    /**
     * Filter by "Open only", "All" or one change. One change opens its cluster; leaving it for a
     * broad filter goes back to all changes; between the broad ones the open cluster stays.
     */
    setFilter(next) {
      if (!data) return;
      const was = filter;
      const before = openId;
      filter = knownFilter(data, next);
      if (!isChangeFilter(filter)) broad = filter;
      if (isChangeFilter(filter)) openId = filter;
      else if (isChangeFilter(was)) openId = null;
      if (isChangeFilter(filter)) choose(filter);
      if (openId !== before && selectedId && clusterOf(data, selectedId) !== openId) selectedId = null;
      draw();
      if (openId !== before) {
        setAddress(selectedId ? graphHref(selectedId) : '#/graph');
        setBox(fitBox(view.frame, size()));
      }
    },
    /** Switch the phone presentation without changing the map, filter, history or selected Bead. */
    setPhoneView,
    zoom(factor) { if (box) setBox(zoomBox(box, factor)); },
    fit() { if (view) setBox(fitBox(view.frame, size())); },
    state: () => ({ open: openId, selected: selectedId, box, view, day, filter, history, phoneView }),
    element: (id) => elements.get(id) ?? null,
  };
  return api;
}

/** The notes above the map: a cut graph says so, an empty one too. */
export function graphNotes(data) {
  const nodes = Array.isArray(data?.nodes) ? data.nodes : [];
  if (nodes.length === 0) {
    return [emptyState({ title: message('work.graphEmpty'), text: message('work.emptyGraph'), action: newIdeaAction(), hint: 'nogg api graph' })];
  }
  return data.truncated
    ? [notice({ kind: 'info' }, message('graph.partial', { shown: nodes.length, total: data.total }))]
    : [];
}

let stopPolling = null;

registerView('graph', {
  title: message('work.graph'),
  render(container, params) {
    const status = el('p', { class: 'freshness', role: 'status' }, message('work.loading'));
    const notes = el('div', { class: 'graph-notes' });
    const page = createGraphPage({ selected: params?.node ?? null, width: globalThis.innerWidth, change: selectedChange(), onChange: selectChange });
    page.root.setAttribute('hidden', '');
    container.append(pageHeading(message('work.graph')), status, notes, page.root);
    let closed = false;
    let good = null;
    const show = (result) => {
      if (closed) return;
      const reply = result.body;
      if (result.failure || !reply.data) {
        // No data is "not available", never an empty graph.
        const failureText = result.failure ?? `${reply.error?.message ?? message('work.graphUnavailable')}.`;
        status.className = 'freshness freshness-stale';
        status.textContent = good ? `${freshnessText(good, Date.now(), message('work.graph'))} · ${failureText}` : failureText;
        if (!good) {
          clear(notes);
          notes.appendChild(emptyState({ title: message('work.unavailable', { what: message('work.graph') }), text: `${failureText} ${message('work.retry')}`, hint: 'nogg api graph' }));
        }
        return;
      }
      good = reply;
      status.className = reply.stale ? 'freshness freshness-stale' : 'freshness';
      status.textContent = freshnessText(reply, Date.now(), 'graph');
      clear(notes);
      notes.append(...graphNotes(reply.data));
      if ((reply.data.nodes ?? []).length === 0) {
        page.root.setAttribute('hidden', '');
        return;
      }
      page.root.removeAttribute('hidden');
      page.show(reply.data);
    };
    const poller = createViewPoller({ read: () => readJson('/api/v1/graph'), apply: show, intervalMs: POLL_MS });
    poller.start();
    stopPolling = () => {
      closed = true;
      poller.stop();
    };
  },
  leave() {
    stopPolling?.();
    stopPolling = null;
  },
});
