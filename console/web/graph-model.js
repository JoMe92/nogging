// The Graph page's model (console-flow-and-graph Decisions 7, 8 and 10), pure so it is tested without
// a browser: which clusters or Beads are visible, their edges and paths, the names a screen reader
// hears, the side panel of one node, and the viewBox arithmetic of fit, zoom, pan and pinch. The
// positions come from `nogg api graph`; nothing here lays anything out or changes any state.
import { plainText, statusLabel, ticketHref } from './ticket-format.js';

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
  return `${open} open · ${closed} closed`;
};

/** The name a screen reader hears for a cluster: its label and counts. */
export function clusterName(cluster) {
  const { open, closed } = clusterCounts(cluster);
  return `${text(cluster?.label, 120)}: ${open} open, ${closed} closed`;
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

/** The edges between clusters: one per ordered pair with the number of Bead edges it stands for. */
export function clusterEdges(data) {
  const nodes = byId(asArray(data?.nodes));
  const known = new Set(asArray(data?.clusters).map((cluster) => cluster?.id));
  const counted = new Map();
  for (const edge of asArray(data?.edges)) {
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
 * What the map shows. With no cluster open (or an unknown one) it is every cluster at its place
 * with its counts and the edges between clusters; with one open it is that cluster's Beads at their
 * layered places and the edges between them. Items come in reading order, which is the tab order.
 * @returns {{mode: 'clusters' | 'beads', cluster: object | null, frame: {width: number, height: number},
 *            size: {width: number, height: number}, items: object[], edges: object[]}}
 */
export function mapView(data, openCluster = null) {
  const clusters = asArray(data?.clusters).filter((cluster) => cluster && typeof cluster.id === 'string');
  const box = sizes(data);
  const cluster = openCluster ? clusters.find((item) => item.id === openCluster) ?? null : null;
  if (!cluster) {
    const places = byId(clusters);
    const items = clusters.map((item) => ({
      id: item.id, kind: 'group', x: number(item.x), y: number(item.y), label: text(item.label, 120),
      counts: countsText(item), name: clusterName(item), clusterKind: item.kind,
    }));
    const edges = clusterEdges(data).map((edge) => ({
      ...edge, type: 'between', path: edgePath(places.get(edge.from), places.get(edge.to), box.cluster),
    }));
    const layout = data?.layout ?? {};
    return { mode: 'clusters', cluster: null, frame: { width: number(layout.width, 1), height: number(layout.height, 1) }, size: box.cluster, items, edges };
  }
  const members = asArray(data?.nodes).filter((node) => node?.cluster === cluster.id && typeof node.id === 'string');
  members.sort((a, b) => number(a.x) - number(b.x) || number(a.y) - number(b.y));
  const places = byId(members);
  const items = members.map((node) => ({
    id: node.id, kind: 'bead', x: number(node.x), y: number(node.y), status: typeof node.status === 'string' ? node.status : 'open',
    label: text(node.id, 64), title: text(node.title, 120), name: nodeName(node),
  }));
  const edges = asArray(data?.edges)
    .filter((edge) => places.has(edge?.from) && places.has(edge?.to))
    .map((edge) => ({ from: edge.from, to: edge.to, type: text(edge.type, 40), path: edgePath(places.get(edge.from), places.get(edge.to), box.node) }));
  return { mode: 'beads', cluster, frame: { width: number(cluster.width, 1), height: number(cluster.height, 1) }, size: box.node, items, edges };
}

/** The fields of one Bead's panel, its edges as links to the other Beads, and its ticket link. */
export function panelOf(data, id) {
  const nodes = byId(asArray(data?.nodes));
  const node = nodes.get(id);
  if (!node) return null;
  const other = (otherId, type) => ({
    id: text(otherId, 64), title: text(nodes.get(otherId)?.title, 120), type: text(type, 40), href: graphHref(otherId),
  });
  const edges = asArray(data?.edges);
  return {
    id: text(node.id, 64),
    title: text(node.title, 120),
    status: typeof node.status === 'string' ? node.status : 'open',
    statusText: statusLabel(node.status),
    fields: [
      ['Kind', text(node.kind, 20)],
      ['Change', node.change ? text(node.change, 120) : '—'],
      ['Task', node.task_id ? text(node.task_id, 80) : '—'],
      ['Type', text(node.type, 40)],
      ['Priority', Number.isInteger(node.priority) ? `P${node.priority}` : '—'],
    ],
    created: typeof node.created_at === 'string' ? node.created_at : null,
    closed: typeof node.closed_at === 'string' ? node.closed_at : null,
    dependsOn: edges.filter((edge) => edge?.to === id && nodes.has(edge.from)).map((edge) => other(edge.from, edge.type)),
    neededBy: edges.filter((edge) => edge?.from === id && nodes.has(edge.to)).map((edge) => other(edge.to, edge.type)),
    href: ticketHref(node.id),
  };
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
