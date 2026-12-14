// The Graph page's model (console-flow-and-graph Decisions 7 to 10), pure so it is tested without a
// browser: the history at one day of the timeline and the filter, which clusters or Beads are
// visible, their edges and paths, the names a screen reader hears, the side panel of one node, the
// rows of the list view, and the viewBox arithmetic of fit, zoom, pan and pinch. The positions come
// from `nogg api graph`; nothing here lays anything out or changes any state.
import { plainText, statusLabel, ticketHref } from './ticket-format.js';
import { message } from './messages.js';

export const POLL_MS = 60_000;
/** One press of "+" or "−", or one notch of the wheel. */
export const ZOOM_STEP = 1.25;
/** A fit never enlarges a small frame more than this, so one Bead does not fill the screen. */
export const MAX_FIT_SCALE = 1.5;
/** The narrowest and widest viewBox, in map units: the zoom stops there. */
export const MIN_VIEW_WIDTH = 160;
export const MAX_VIEW_WIDTH = 60_000;
/** A pointer that moved less than this many pixels clicked; more, it dragged. */
export const DRAG_SLOP = 4;
/** The default box sizes, should an answer leave them out. */
const NODE_SIZE = Object.freeze({ width: 168, height: 44 });
const CLUSTER_SIZE = Object.freeze({ width: 208, height: 104 });

const asArray = (value) => (Array.isArray(value) ? value : []);
const number = (value, fallback = 0) => (Number.isFinite(value) ? value : fallback);
const round = (value) => Math.round(value * 10) / 10;
const text = (value, max) => plainText(typeof value === 'string' ? value : String(value ?? ''), max);

/** The box sizes of an answer. */
export function sizes(data) {
  const layout = data?.layout ?? {};
  const pick = (value, fallback) => ({ width: number(value?.width, fallback.width), height: number(value?.height, fallback.height) });
  return { node: pick(layout.node, NODE_SIZE), cluster: pick(layout.cluster, CLUSTER_SIZE) };
}

// ---- history and filters -----------------------------------------------------------------

export const DAY_MS = 86_400_000;
/** One press of "A week back" or "A week forward". */
export const WEEK_DAYS = 7;
/** Below this many CSS pixels the page is on a phone and opens on "Open only". */
export const PHONE_WIDTH = 768;
export const FILTER_OPEN = 'open';
export const FILTER_ALL = 'all';

const dayOf = (ms) => Math.floor(ms / DAY_MS);
const parseTime = (value) => {
  const ms = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isFinite(ms) ? ms : null;
};

/**
 * The timeline of an answer as UTC day numbers: from the day the first Bead was created to today.
 * A node with no creation time does not move its start.
 * @returns {{first: number, today: number}}
 */
export function timelineOf(data, nowMs) {
  const today = dayOf(nowMs);
  let first = today;
  for (const node of asArray(data?.nodes)) {
    const created = parseTime(node?.created_at);
    if (created !== null) first = Math.min(first, dayOf(created));
  }
  return { first, today };
}

/** A day held inside the timeline; `null` is "Today", and today or a later day becomes it. */
export function clampDay(line, day) {
  if (day === null || day === undefined || !Number.isFinite(day) || day >= line.today) return null;
  return Math.max(line.first, Math.floor(day));
}

/** "A week back" (-1) or "A week forward" (+1) from `day` (`null` is today), held inside the timeline. */
export const stepWeek = (line, day, direction) => clampDay(line, (day ?? line.today) + Math.sign(direction) * WEEK_DAYS);

/** The instant a past day stands for, its last millisecond, so what happened that day is shown. */
export const instantOf = (day) => (day + 1) * DAY_MS - 1;

/** A day as "2026-10-01". */
export const dayText = (day) => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** The filter a page opens on: "Open only" on a phone, "All" on a wider screen. */
export const defaultFilter = (width) => (Number.isFinite(width) && width > 0 && width < PHONE_WIDTH ? FILTER_OPEN : FILTER_ALL);

/** The filter choices: "Open only", "All", then each change by name. */
export function filterChoices(data) {
  const changes = asArray(data?.clusters)
    .filter((cluster) => cluster?.kind === 'change' && typeof cluster.id === 'string')
    .map((cluster) => ({ value: cluster.id, label: message('graph.changeFilter', { change: text(cluster.label, 120) }) }))
    .sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
  return [{ value: FILTER_OPEN, label: message('work.openOnly') }, { value: FILTER_ALL, label: message('work.all') }, ...changes];
}

/** A filter the answer knows, else "All". */
export const knownFilter = (data, filter) => (filterChoices(data).some((choice) => choice.value === filter) ? filter : FILTER_ALL);

/** Whether a filter is one change rather than "Open only" or "All". */
export const isChangeFilter = (filter) => filter !== FILTER_OPEN && filter !== FILTER_ALL;

/**
 * The graph at one day of the timeline (`null` is today) under a filter. A node exists once it was
 * created at or before the day and is closed once it was closed at or before it; Beads keeps no
 * other status change, so a past day shows a node as open between its creation and its closing,
 * and only today shows its present status. `status` holds every node that exists then, `shown` the
 * ones the filter keeps: open ones for "Open only", all for "All", one cluster's for a change.
 * @returns {{day: number | null, status: Map<string, string>, shown: Set<string>}}
 */
export function historyOf(data, { day = null, filter = FILTER_ALL } = {}) {
  const at = day === null ? null : instantOf(day);
  const status = new Map();
  const shown = new Set();
  for (const node of asArray(data?.nodes)) {
    if (!node || typeof node.id !== 'string') continue;
    let then = typeof node.status === 'string' ? node.status : 'open';
    if (at !== null) {
      const created = parseTime(node.created_at);
      if (created !== null && created > at) continue;
      const closed = parseTime(node.closed_at);
      then = closed !== null && closed <= at ? 'closed' : 'open';
    }
    status.set(node.id, then);
    const keep = filter === FILTER_OPEN ? then !== 'closed' : filter === FILTER_ALL || node.cluster === filter;
    if (keep) shown.add(node.id);
  }
  return { day, status, shown };
}

/** What the map or the list says when the filter and the day leave nothing to show. */
export function emptyText({ filter, day, cluster = null }) {
  const where = cluster ? ` in ${text(cluster, 120)}` : '';
  const when = day === null ? '' : ` am ${dayText(day)}`;
  if (filter === FILTER_OPEN) return message('graph.emptyOpen', { where, when: when || ' jetzt' });
  return day === null ? message('graph.emptyCluster', { where }) : message('graph.emptyCreated', { where, date: dayText(day) });
}

/** Open (any status but closed) and closed counts of a cluster. */
export function clusterCounts(cluster) {
  const counts = cluster?.counts ?? {};
  const closed = number(counts.closed);
  const total = Object.values(counts).reduce((sum, value) => sum + number(value), 0);
  return { open: total - closed, closed, total };
}

/** "3 open · 5 closed". */
export const countsText = (cluster) => {
  const { open, closed } = clusterCounts(cluster);
  return message('graph.clusterCounts', { open, closed });
};

/** The name a screen reader hears for a cluster: its label and counts. */
export function clusterName(cluster) {
  const { open, closed } = clusterCounts(cluster);
  return message('graph.clusterName', { name: text(cluster?.label, 120), open, closed });
}

/** The name a screen reader hears for a Bead: its id and title. */
export function nodeName(node) {
  return `${text(node?.id, 64)}: ${text(node?.title, 120)}`;
}

/** A label cut to `max` characters for the drawing, with an ellipsis; the full text is the name. */
export function shortText(value, max) {
  const plain = text(value, 400);
  return plain.length > max ? `${plain.slice(0, Math.max(1, max - 1))}…` : plain;
}

function byId(list) {
  const map = new Map();
  for (const item of list) if (item && typeof item.id === 'string') map.set(item.id, item);
  return map;
}

/** The cluster id a Bead belongs to, or null. */
export function clusterOf(data, id) {
  const node = asArray(data?.nodes).find((item) => item?.id === id);
  return typeof node?.cluster === 'string' ? node.cluster : null;
}

/**
 * The edges between clusters: one per ordered pair with the number of Bead edges it stands for.
 * With `shown`, only the edges whose two ends are shown count.
 */
export function clusterEdges(data, shown = null) {
  const nodes = byId(asArray(data?.nodes));
  const known = new Set(asArray(data?.clusters).map((cluster) => cluster?.id));
  const counted = new Map();
  for (const edge of asArray(data?.edges)) {
    if (shown && !(shown.has(edge?.from) && shown.has(edge?.to))) continue;
    const from = nodes.get(edge?.from)?.cluster;
    const to = nodes.get(edge?.to)?.cluster;
    if (!from || !to || from === to || !known.has(from) || !known.has(to)) continue;
    const key = `${from}\u0000${to}`;
    counted.set(key, (counted.get(key) ?? 0) + 1);
  }
  return [...counted].map(([key, count]) => {
    const [from, to] = key.split('\u0000');
    return { from, to, count };
  }).sort((a, b) => (a.from === b.from ? (a.to < b.to ? -1 : 1) : (a.from < b.from ? -1 : 1)));
}

/** The point where the line from the centre `a` towards `b` leaves a box of `size` around `a`. */
export function boxExit(a, b, size) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (dx === 0 && dy === 0) return { x: a.x, y: a.y };
  const t = Math.min(dx ? (size.width / 2) / Math.abs(dx) : Infinity, dy ? (size.height / 2) / Math.abs(dy) : Infinity);
  return { x: a.x + dx * Math.min(t, 1), y: a.y + dy * Math.min(t, 1) };
}

/**
 * The path of an edge between two boxes of `size`: a curve from the right side of `a` to the left
 * side of `b` when `b` lies a box or more to the right (a later layer), else a straight line
 * between the box borders.
 */
export function edgePath(a, b, size) {
  const half = size.width / 2;
  if (b.x - a.x >= size.width) {
    const x1 = a.x + half;
    const x2 = b.x - half;
    const mid = (x1 + x2) / 2;
    return `M ${round(x1)} ${round(a.y)} C ${round(mid)} ${round(a.y)} ${round(mid)} ${round(b.y)} ${round(x2)} ${round(b.y)}`;
  }
  const start = boxExit(a, b, size);
  const end = boxExit(b, a, size);
  return `M ${round(start.x)} ${round(start.y)} L ${round(end.x)} ${round(end.y)}`;
}

/**
 * What the map shows of a history (default: today, "All"). With no cluster open (or an unknown one)
 * it is every cluster the filter keeps a node of, at its place, with its counts on that day and the
 * edges between clusters; with one open it is that cluster's shown Beads at their layered places,
 * with their status on that day, and the edges between them. Positions never depend on the day or
 * the filter, so the map does not jump. Items come in reading order, which is the tab order.
 * @returns {{mode: 'clusters' | 'beads', cluster: object | null, counts?: string, frame: {width: number, height: number},
 *            size: {width: number, height: number}, items: object[], edges: object[]}}
 */
export function mapView(data, openCluster = null, history = historyOf(data)) {
  const clusters = asArray(data?.clusters).filter((cluster) => cluster && typeof cluster.id === 'string');
  const box = sizes(data);
  const cluster = openCluster ? clusters.find((item) => item.id === openCluster) ?? null : null;
  const existing = asArray(data?.nodes).filter((node) => typeof node?.id === 'string' && history.status.has(node.id));
  const counts = new Map();
  const kept = new Set();
  for (const node of existing) {
    const tally = counts.get(node.cluster) ?? { open: 0, closed: 0 };
    tally[history.status.get(node.id) === 'closed' ? 'closed' : 'open'] += 1;
    counts.set(node.cluster, tally);
    if (history.shown.has(node.id)) kept.add(node.cluster);
  }
  if (!cluster) {
    const visible = clusters.filter((item) => kept.has(item.id));
    const places = byId(visible);
    const items = visible.map((item) => {
      const then = { ...item, counts: counts.get(item.id) };
      return {
        id: item.id, kind: 'group', x: number(item.x), y: number(item.y), label: text(item.label, 120),
        counts: countsText(then), name: clusterName(then), clusterKind: item.kind,
      };
    });
    const edges = clusterEdges(data, history.shown).map((edge) => ({
      ...edge, type: 'between', path: edgePath(places.get(edge.from), places.get(edge.to), box.cluster),
    }));
    const layout = data?.layout ?? {};
    return { mode: 'clusters', cluster: null, frame: { width: number(layout.width, 1), height: number(layout.height, 1) }, size: box.cluster, items, edges };
  }
  const members = existing.filter((node) => node.cluster === cluster.id && history.shown.has(node.id));
  members.sort((a, b) => number(a.x) - number(b.x) || number(a.y) - number(b.y));
  const places = byId(members);
  const items = members.map((node) => ({
    id: node.id, kind: 'bead', x: number(node.x), y: number(node.y), status: history.status.get(node.id),
    label: text(node.id, 64), title: text(node.title, 120), name: nodeName(node),
  }));
  const edges = asArray(data?.edges)
    .filter((edge) => places.has(edge?.from) && places.has(edge?.to))
    .map((edge) => ({ from: edge.from, to: edge.to, type: text(edge.type, 40), path: edgePath(places.get(edge.from), places.get(edge.to), box.node) }));
  return { mode: 'beads', cluster, counts: countsText({ counts: counts.get(cluster.id) }), frame: { width: number(cluster.width, 1), height: number(cluster.height, 1) }, size: box.node, items, edges };
}

/**
 * The fields of one Bead's panel on a day of its history (default: today), its edges to the Beads
 * that exist that day as links to them, and its ticket link. A Bead not created yet has no panel.
 */
export function panelOf(data, id, history = historyOf(data)) {
  const nodes = byId(asArray(data?.nodes).filter((node) => history.status.has(node?.id)));
  const node = nodes.get(id);
  if (!node) return null;
  const status = history.status.get(id);
  const other = (otherId, type) => ({
    id: text(otherId, 64), title: text(nodes.get(otherId)?.title, 120), type: text(type, 40), href: graphHref(otherId),
  });
  const edges = asArray(data?.edges);
  return {
    id: text(node.id, 64),
    title: text(node.title, 120),
    status,
    statusText: statusLabel(status),
    fields: [
      [message('field.kind'), text(node.kind === 'execution' ? message('work.executionBead') : node.kind === 'ticket' ? message('work.humanTicket') : node.kind, 30)],
      [message('field.change'), node.change ? text(node.change, 120) : '—'],
      [message('field.task'), node.task_id ? text(node.task_id, 80) : '—'],
      [message('field.type'), text(node.type, 40)],
      [message('field.priority'), Number.isInteger(node.priority) ? `P${node.priority}` : '—'],
    ],
    created: typeof node.created_at === 'string' ? node.created_at : null,
    closed: status === 'closed' && typeof node.closed_at === 'string' ? node.closed_at : null,
    dependsOn: edges.filter((edge) => edge?.to === id && nodes.has(edge.from)).map((edge) => other(edge.from, edge.type)),
    neededBy: edges.filter((edge) => edge?.from === id && nodes.has(edge.to)).map((edge) => other(edge.to, edge.type)),
    href: ticketHref(node.id),
  };
}

/**
 * The rows of the list view: exactly the Beads the map shows (of the open cluster, or of every
 * shown cluster) in the map's reading order, with their status on the history's day, and a closing
 * time only once they are closed that day.
 */
export function listRows(data, history = historyOf(data), openCluster = null) {
  const order = new Map(asArray(data?.clusters).filter((cluster) => typeof cluster?.id === 'string').map((cluster, index) => [cluster.id, index]));
  const open = openCluster && order.has(openCluster) ? openCluster : null;
  return asArray(data?.nodes)
    .filter((node) => typeof node?.id === 'string' && history.shown.has(node.id) && order.has(node.cluster) && (!open || node.cluster === open))
    .sort((a, b) => order.get(a.cluster) - order.get(b.cluster) || number(a.x) - number(b.x) || number(a.y) - number(b.y))
    .map((node) => {
      const status = history.status.get(node.id);
      return {
        id: text(node.id, 64),
        title: text(node.title, 120),
        change: node.change ? text(node.change, 120) : '—',
        status,
        statusText: statusLabel(status),
        created: typeof node.created_at === 'string' ? node.created_at : null,
        closed: status === 'closed' && typeof node.closed_at === 'string' ? node.closed_at : null,
        href: ticketHref(node.id),
      };
    });
}

/**
 * The map as plain sentences for a reader who cannot see or point at it: what the map shows, then one
 * line per drawn group or Bead, with what it waits for. `view` is mapView() of the same history.
 * `{summary: string, lines: string[]}`.
 */
export function graphText(view) {
  const items = asArray(view?.items);
  const labels = new Map(items.map((item) => [item.id, item.label]));
  const waits = new Map();
  for (const edge of asArray(view?.edges)) {
    if (!labels.has(edge.from) || !labels.has(edge.to)) continue;
    const list = waits.get(edge.to) ?? [];
    list.push(edge.count > 1 ? `${labels.get(edge.from)} (${message('graph.linksCount', { count: edge.count })})` : labels.get(edge.from));
    waits.set(edge.to, list);
  }
  const group = view?.mode !== 'beads';
  const lines = items.map((item) => {
    const needs = waits.get(item.id);
    const own = group ? message('graph.groupLine', { name: item.label, counts: item.counts })
      : message('graph.beadLine', { name: item.label, title: item.title, status: statusLabel(item.status).toLowerCase() });
    return `${own}${needs ? message('graph.waitsOn', { items: needs.join(', ') }) : message('graph.waitsNone')}.`;
  });
  const summary = group ? message('graph.changeSummary', { count: items.length })
    : message('graph.beadSummary', { count: items.length, change: text(view?.cluster?.label, 120) });
  return { summary, lines };
}

/** The Graph's address of one Bead: its cluster opened and its panel shown. */
export const graphHref = (id) => `#/graph/${encodeURIComponent(String(id))}`;

// ---- the viewBox ------------------------------------------------------------------------

/** How a viewBox meets a viewport (`preserveAspectRatio="xMidYMid meet"`): scale and offsets. */
function meet(box, viewport) {
  const width = Math.max(1, viewport.width);
  const height = Math.max(1, viewport.height);
  const scale = Math.min(width / box.width, height / box.height);
  return { scale, left: (width - box.width * scale) / 2, top: (height - box.height * scale) / 2 };
}

/** The viewBox that shows the whole frame in the viewport, centred, never enlarged past MAX_FIT_SCALE. */
export function fitBox(frame, viewport) {
  const width = Math.max(1, viewport.width);
  const height = Math.max(1, viewport.height);
  const scale = Math.min(width / Math.max(1, frame.width), height / Math.max(1, frame.height), MAX_FIT_SCALE);
  const boxWidth = width / scale;
  const boxHeight = height / scale;
  return { x: (frame.width - boxWidth) / 2, y: (frame.height - boxHeight) / 2, width: boxWidth, height: boxHeight };
}

/** The map point under a viewport pixel. */
export function toMap(box, viewport, px, py) {
  const { scale, left, top } = meet(box, viewport);
  return { x: box.x + (px - left) / scale, y: box.y + (py - top) / scale };
}

/**
 * Zoom by `factor` (above 1 is closer) keeping `point` (map units, default the centre) in place. The
 * zoom stops at MIN_VIEW_WIDTH and MAX_VIEW_WIDTH, or where the box already is past them, so a step
 * never turns round.
 */
export function zoomBox(box, factor, point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }) {
  const widest = Math.max(MAX_VIEW_WIDTH, box.width);
  const narrowest = Math.min(MIN_VIEW_WIDTH, box.width);
  const width = Math.min(widest, Math.max(narrowest, box.width / factor));
  const applied = box.width / width;
  return {
    x: point.x - (point.x - box.x) / applied,
    y: point.y - (point.y - box.y) / applied,
    width,
    height: box.height / applied,
  };
}

/**
 * The zoom factor of one wheel event: a mouse notch (about 100 pixels, or 3 lines) is one ZOOM_STEP,
 * a trackpad's small deltas are a little of one, and one event never zooms more than three steps.
 */
export function wheelFactor(deltaY, deltaMode = 0) {
  const pixels = deltaMode === 1 ? (deltaY * 100) / 3 : deltaMode === 2 ? deltaY * 800 : deltaY;
  if (!Number.isFinite(pixels)) return 1;
  return ZOOM_STEP ** Math.max(-3, Math.min(3, -pixels / 100));
}

/** Move the map with a drag of `dx`, `dy` viewport pixels. */
export function panBox(box, viewport, dx, dy) {
  const { scale } = meet(box, viewport);
  return { ...box, x: box.x - dx / scale, y: box.y - dy / scale };
}

/** A two-finger pinch from the start pair of pixels to the current pair: zoom and follow the middle. */
export function pinchBox(start, viewport, [a0, b0], [a1, b1]) {
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const middle = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const before = distance(a0, b0);
  if (before < 1) return start;
  const m0 = middle(a0, b0);
  const m1 = middle(a1, b1);
  const anchor = toMap(start, viewport, m0.x, m0.y);
  const zoomed = zoomBox(start, distance(a1, b1) / before, anchor);
  const under = toMap(zoomed, viewport, m1.x, m1.y);
  return { ...zoomed, x: zoomed.x + anchor.x - under.x, y: zoomed.y + anchor.y - under.y };
}

/** The same box, its centre moved to `point`. */
export const centreOn = (box, point) => ({ ...box, x: point.x - box.width / 2, y: point.y - box.height / 2 });

/** The `viewBox` attribute of a box. */
export const viewBoxText = (box) => [box.x, box.y, box.width, box.height].map(round).join(' ');
