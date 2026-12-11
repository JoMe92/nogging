// The Graph page (console-flow-and-graph Decisions 7, 8, 10 and 11): a 2D map of the whole Beads
// graph, drawn as SVG through dom.js at the positions `nogg api graph` computed, with no library. It
// opens on the changes as clusters with their counts; a cluster opens into its Beads and "Back to all
// changes" closes it. Pan by drag, zoom by wheel, pinch or the "+", "−" and "Fit" buttons. Every
// cluster and Bead is focusable and named; Enter on a Bead opens its panel (a side panel, a sheet on
// a phone) with its fields, its edges as links and its ticket link. `#/graph/<id>` opens on that Bead.
// The page reads /api/v1/graph, which the server answers from one refresher, every 60 seconds while
// it is open, and changes nothing.
import { registerView } from '../router.js';
import { el, svg, clear } from '../dom.js';
import { button, card, chip, emptyState, notice, pageHeading, time } from '../components.js';
import { readJson, freshnessText } from '../ticket-read.js';
import {
  DRAG_SLOP, POLL_MS, ZOOM_STEP, centreOn, clusterOf, countsText, fitBox, mapView, panBox, panelOf,
  graphHref, pinchBox, shortText, toMap, viewBoxText, wheelFactor, zoomBox,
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

/**
 * One Graph page for the answers handed to show(); it reads nothing itself, so a test drives it
 * with the fake document.
 * @param {{viewport?: () => {width: number, height: number}, selected?: string | null}} [options]
 */
export function createGraphPage({ viewport, selected = null } = {}) {
  let data = null;
  let openId = null;
  let selectedId = selected;
  let box = null;
  let view = null;
  let shown = null;     // the answer last drawn, as text: an unchanged refresh redraws nothing
  const elements = new Map();
  const pointers = new Map();
  let gesture = null;   // {kind: 'drag' | 'pinch', start box, start points, moved}
  let suppressClick = false;
  let safariGesture = null;   // the box when a Safari trackpad pinch began
  let panelKey = null;        // the panel last drawn, as text: an unchanged one is not rebuilt
  let panelHeading = null;

  const where = el('p', { class: 'graph-where', 'aria-live': 'polite' });
  const back = button({ label: 'Back to all changes', class: 'graph-back', hidden: true, on: { click: () => api.back() } });
  const controls = el('div', { class: 'graph-controls', role: 'group', 'aria-label': 'Zoom' },
    button({ label: '+', 'aria-label': 'Zoom in', on: { click: () => api.zoom(ZOOM_STEP) } }),
    button({ label: '−', 'aria-label': 'Zoom out', on: { click: () => api.zoom(1 / ZOOM_STEP) } }),
    button({ label: 'Fit', 'aria-label': 'Fit the map', on: { click: () => api.fit() } }));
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
  const root = el('div', { class: 'graph' },
    el('div', { class: 'graph-toolbar' }, back, where, controls), body);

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
      ? ['graph-item', 'graph-group', `graph-kind-${classWord(item.clusterKind)}`]
      : ['graph-item', 'graph-bead', `graph-status-${classWord(item.status)}`, item.id === selectedId && 'graph-selected'];
    const node = svg('g', {
      class: classes.filter(Boolean).join(' '), transform: `translate(${item.x} ${item.y})`, tabindex: '0', role: 'button',
      'aria-label': item.name, 'data-id': item.id,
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

  function draw() {
    view = mapView(data, openId);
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
    map.setAttribute('aria-label', view.mode === 'clusters' ? 'Map of all changes' : `Beads of ${view.cluster.label}`);
    if (view.mode === 'clusters') {
      back.setAttribute('hidden', '');
      where.textContent = `All changes · ${view.items.length} ${view.items.length === 1 ? 'group' : 'groups'}`;
    } else {
      back.removeAttribute('hidden');
      where.textContent = `${view.cluster.label} · ${countsText(view.cluster)}`;
    }
    drawPanel(false);
  }

  /**
   * The panel of the selected Bead. An unchanged panel is left as it is, so a refresh keeps the
   * focus and the scroll inside it; a changed one that held the focus gives it to its heading.
   */
  function drawPanel(focus) {
    const panel = selectedId && data && view?.mode === 'beads' ? panelOf(data, selectedId) : null;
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
        : el('p', { class: 'graph-none' }, 'None.'));
    const fields = el('dl', { class: 'detail-fields' });
    for (const [label, value] of panel.fields) fields.append(el('dt', null, label), el('dd', null, value));
    fields.append(el('dt', null, 'Created'), el('dd', null, panel.created ? time(panel.created) : '—'),
      el('dt', null, 'Closed'), el('dd', null, panel.closed ? time(panel.closed) : '—'));
    const aside = card({ tag: 'aside', class: 'graph-panel', 'aria-labelledby': 'graph-panel-title',
      on: { keydown: (event) => { if (event.key === 'Escape') api.close(); } } },
    el('div', { class: 'graph-panel-head' }, heading,
      button({ label: 'Close', variant: 'quiet', on: { click: () => api.close() } })),
    el('p', { class: 'graph-panel-text' }, panel.title),
    el('p', null, chip({ kind: 'status', value: panel.status, text: panel.statusText })),
    fields,
    edgeList('Depends on', panel.dependsOn),
    edgeList('Needed by', panel.neededBy),
    el('p', null, el('a', { class: 'graph-ticket-link', href: panel.href }, `Open the ticket ${panel.id}`)));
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
      if (first && selectedId) openId = clusterOf(data, selectedId);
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
      openId = id;
      selectedId = null;
      draw();
      setAddress('#/graph');
      setBox(fitBox(view.frame, size()));
      if (view.items[0]) focusOn(elements.get(view.items[0].id));
    },
    /** Back to all changes, the cluster that was open focused. */
    back() {
      const was = openId;
      openId = null;
      selectedId = null;
      draw();
      setAddress('#/graph');
      setBox(fitBox(view.frame, size()));
      if (was && elements.has(was)) focusOn(elements.get(was));
    },
    /** Select one Bead: its panel opens (and takes the focus when asked). */
    select(id, { focusPanel = false } = {}) {
      const cluster = clusterOf(data, id);
      if (!cluster) return;
      const moved = cluster !== openId;
      openId = cluster;
      selectedId = id;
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
    zoom(factor) { if (box) setBox(zoomBox(box, factor)); },
    fit() { if (view) setBox(fitBox(view.frame, size())); },
    state: () => ({ open: openId, selected: selectedId, box, view }),
    element: (id) => elements.get(id) ?? null,
  };
  return api;
}

/** The notes above the map: a cut graph says so, an empty one too. */
export function graphNotes(data) {
  const nodes = Array.isArray(data?.nodes) ? data.nodes : [];
  if (nodes.length === 0) {
    return [emptyState({ title: 'The graph is empty', text: 'Beads holds no Bead yet.', hint: 'nogg api graph' })];
  }
  return data.truncated
    ? [notice({ kind: 'info' }, `Showing ${nodes.length} of ${data.total} Beads: the open ones first, then the newest.`)]
    : [];
}

let stopPolling = null;

registerView('graph', {
  title: 'Graph',
  render(container, params) {
    const status = el('p', { class: 'freshness', role: 'status' }, 'Loading…');
    const notes = el('div', { class: 'graph-notes' });
    const page = createGraphPage({ selected: params?.node ?? null });
    page.root.setAttribute('hidden', '');
    container.append(pageHeading('Graph'), status, notes, page.root);
    let closed = false;
    let good = null;
    const load = async () => {
      if (closed || document.hidden) return;
      const result = await readJson('/api/v1/graph');
      if (closed) return;
      const reply = result.body;
      if (result.failure || !reply.data) {
        // No data is "not available", never an empty graph.
        const message = result.failure ?? `${reply.error?.message ?? 'The Console has no graph to show yet'}.`;
        status.className = 'freshness freshness-stale';
        status.textContent = good ? `${freshnessText(good, Date.now(), 'graph')} · ${message}` : message;
        if (!good) {
          clear(notes);
          notes.appendChild(emptyState({ title: 'The graph is not available', text: `${message} The Console tries again shortly.`, hint: 'nogg api graph' }));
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
    load();
    const timer = setInterval(load, POLL_MS);
    stopPolling = () => {
      closed = true;
      clearInterval(timer);
    };
  },
  leave() {
    stopPolling?.();
    stopPolling = null;
  },
});
