"""`nogg api graph`: the whole Beads graph and its layout (console-flow-and-graph Decisions 7, 8
and 11).

The answer has every Bead as a node, every dependency as an edge with its type, one cluster per
change plus "Tickets" for the human tickets and "Other" clusters by issue type, and the x and y of
every node and cluster. The layout is computed here once, so a browser only draws it:

- Clusters are placed in reading order, left to right and then the next row, by the creation time
  of their first node, so reading across the map follows the history.
- Inside a cluster, a Bead sits one layer after the deepest Bead of the same cluster it waits on
  (a `blocks` edge; the longest path), and two barycentre sweeps, one forward and one back, order
  each layer to cut crossings. A layer longer than `LAYER_ROWS` wraps into further columns before
  the next layer starts, so a later layer is always to the right.
- Node coordinates are the centres of their boxes in the frame of their own cluster, which starts
  at 0, 0 and carries its `width` and `height`; cluster coordinates are the centres of their cards
  in the map of all changes. The same Beads give the same coordinates: every order breaks ties by
  creation time and id.

Kinds follow the Board's vocabulary (`console-tickets`): `execution` is a Bead with an
`openspec:task:` or `openspec:followup` label and its change's `openspec:change:` label; `ticket`
is every other Bead, a human ticket; `other` is an execution Bead whose change label is missing or
malformed. The plan record of the order of work (label `nogging:roadmap-plan`) is no node.

Past `MAX_NODES` the open nodes are kept first, then the newest, and `truncated` says so; `total`
is always the number of Beads before the cut. Like the other `console_api_*` modules this one
imports nothing from scripts/nogg and writes nothing.

Privacy: a node carries only the allow-listed fields below, never an owner, assignee, creator,
description or note; the title is cut to 120 characters and passes the same cleaning as the ticket
verbs (controls removed, addresses replaced, redacted, scrubbed).
"""
from __future__ import annotations

import heapq
import re
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Callable

import console_api_tickets as tk

MAX_NODES = 5000
TITLE_LIMIT = 120
PLAN_LABEL = "nogging:roadmap-plan"
STATUSES = tk.STATUSES
EDGE_TYPE = re.compile(r"^[a-z][a-z0-9_-]{0,39}$")
ISSUE_TYPE = re.compile(r"^[a-z][a-z0-9_-]{0,39}$")

# The geometry the coordinates are made with; the browser draws boxes of these sizes.
NODE_WIDTH, NODE_HEIGHT = 168, 44
LAYER_WIDTH, ROW_HEIGHT = 216, 64       # from one layer (column) to the next, one row to the next
LAYER_ROWS = 20                         # a layer with more Beads wraps into another column
FRAME_PAD_X, FRAME_PAD_Y = 112, 52      # a frame's margin around the outermost node centres
CLUSTER_WIDTH, CLUSTER_HEIGHT = 208, 104
CLUSTER_COLUMNS = 6
CLUSTER_GAP_X, CLUSTER_GAP_Y = 256, 152
MAP_PAD_X, MAP_PAD_Y = 136, 84


@dataclass
class GraphSources:
    """The readers of one read; a reader that cannot answer raises, and nothing here writes."""
    beads: Callable[[], list]            # `bd list --status all --limit 0 --json`, read-only
    redact: Callable[[str], str]
    scrub_secrets: Callable[[str], str]


# --- nodes --------------------------------------------------------------------------------

def is_plan_record(bead: dict) -> bool:
    return PLAN_LABEL in tk._labels(bead)


def issue_type(bead: dict) -> str:
    value = bead.get("issue_type")
    return value if isinstance(value, str) and ISSUE_TYPE.fullmatch(value) else "other"


def placement(bead: dict) -> tuple[str, str, str | None]:
    """The Bead's kind, its cluster id and its change (an execution Bead's own, a ticket's link)."""
    if tk.kind_of(bead) == "execution":
        change = tk.change_of(bead)
        if change:
            return "execution", f"change:{change}", change
        return "other", f"other:{issue_type(bead)}", None
    return "ticket", "tickets", tk.link_of(bead)


def _created(bead: dict) -> datetime | None:
    return tk._parse_time(bead.get("created_at"))


def _created_key(bead: dict) -> tuple:
    """Oldest first; a Bead with no creation time last; ties by id."""
    moment = _created(bead)
    return (moment is None, moment.timestamp() if moment else 0.0, bead["id"])


def select(beads: Any) -> tuple[list[dict], int, bool]:
    """The Beads that become nodes, the total before any cut, and whether there was one.

    Past MAX_NODES open Beads come first, then the newest; the kept Beads are in id order."""
    if not isinstance(beads, list):
        raise tk.BeadsUnavailable("beads answered with something other than a list")
    seen: dict[str, dict] = {}
    for bead in beads:
        if (isinstance(bead, dict) and isinstance(bead.get("id"), str) and tk.BEAD_ID.fullmatch(bead["id"])
                and bead["id"] not in seen and not is_plan_record(bead)):
            seen[bead["id"]] = bead
    total = len(seen)
    kept = list(seen.values())
    if total > MAX_NODES:
        def keep_key(bead: dict) -> tuple:
            moment = _created(bead)
            return (bead.get("status") == "closed", -(moment.timestamp()) if moment else float("inf"), bead["id"])
        kept = sorted(kept, key=keep_key)[:MAX_NODES]
    kept.sort(key=lambda bead: bead["id"])
    return kept, total, total > MAX_NODES


def node_entry(bead: dict, src: GraphSources) -> dict[str, Any]:
    """The allow-listed fields of one node; x, y and layer are added by the layout."""
    kind, cluster, change = placement(bead)
    status = tk.column_of(bead)
    return {
        "id": bead["id"],
        "kind": kind,
        "cluster": cluster,
        "change": change,
        "task_id": tk.line(tk.task_id_of(bead), src, 80),
        "status": status,
        "type": issue_type(bead),
        "priority": tk._priority(bead),
        "title": tk.line(bead.get("title"), src, TITLE_LIMIT) or bead["id"],
        "created_at": tk._iso(_created(bead)),
        # A reopened Bead may keep an old close time: only a closed Bead is closed.
        "closed_at": tk._iso(tk._parse_time(bead.get("closed_at"))) if status == "closed" else None,
    }


# --- edges --------------------------------------------------------------------------------

def edge_list(beads: list[dict]) -> list[dict[str, str]]:
    """Every dependency between two kept Beads: `from` is the Bead waited on (or the parent, or
    the origin of a discovery), `to` the Bead that depends on it. Sorted, without duplicates."""
    ids = {bead["id"] for bead in beads}
    found: set[tuple[str, str, str]] = set()
    for bead in beads:
        target = bead["id"]
        for dep in bead.get("dependencies") or ():
            if not isinstance(dep, dict):
                continue
            source = dep.get("depends_on_id")
            kind = dep.get("type", "blocks")
            if isinstance(source, str) and source in ids and source != target and isinstance(kind, str) \
                    and EDGE_TYPE.fullmatch(kind):
                found.add((source, target, kind))
        parent = bead.get("parent")
        if isinstance(parent, str) and parent in ids and parent != target:
            found.add((parent, target, "parent-child"))
    return [{"from": source, "to": target, "type": kind} for source, target, kind in sorted(found)]


# --- layout -------------------------------------------------------------------------------

def layers_of(members: list[str], preds: dict[str, list[str]], order: dict[str, int]) -> dict[str, int]:
    """The longest-path layer of each member: 0 with nothing to wait on, else one after the deepest
    Bead it waits on. Beads on a cycle (Beads should have none) are placed after what is known."""
    indegree = {member: len(preds.get(member, ())) for member in members}
    succs: dict[str, list[str]] = {member: [] for member in members}
    for member in members:
        for pred in preds.get(member, ()):
            succs[pred].append(member)
    layer: dict[str, int] = {}
    ready = [(order[member], member) for member in members if indegree[member] == 0]
    heapq.heapify(ready)
    while ready:
        _, current = heapq.heappop(ready)
        layer[current] = max((layer[pred] + 1 for pred in preds.get(current, ())), default=0)
        for succ in succs[current]:
            indegree[succ] -= 1
            if indegree[succ] == 0:
                heapq.heappush(ready, (order[succ], succ))
    for member in sorted((m for m in members if m not in layer), key=order.__getitem__):
        layer[member] = max((layer[pred] + 1 for pred in preds.get(member, ()) if pred in layer), default=0)
    return layer


def _sweep(rows: list[list[str]], neighbours: dict[str, list[str]], indices: range) -> None:
    """Order each layer in `indices` by the mean position of its neighbours; stable otherwise."""
    position: dict[str, int] = {}
    for row in rows:
        for index, member in enumerate(row):
            position[member] = index
    for layer in indices:
        row = rows[layer]

        def key(item: tuple[int, str]) -> tuple[float, int]:
            index, member = item
            near = [position[other] for other in neighbours.get(member, ()) if other in position]
            return (sum(near) / len(near) if near else float(index), index)
        rows[layer] = [member for _, member in sorted(enumerate(row), key=key)]
        for index, member in enumerate(rows[layer]):
            position[member] = index


def layout_cluster(members: list[str], preds: dict[str, list[str]], order: dict[str, int]) -> tuple[dict, int, int]:
    """Layers, two barycentre sweeps and coordinates for one cluster's Beads.

    Returns {id: (layer, x, y)} and the frame's width and height."""
    layer = layers_of(members, preds, order)
    depth = max(layer.values(), default=0) + 1
    rows: list[list[str]] = [[] for _ in range(depth)]
    for member in sorted(members, key=order.__getitem__):
        rows[layer[member]].append(member)
    succs: dict[str, list[str]] = {}
    for member in members:
        for pred in preds.get(member, ()):
            succs.setdefault(pred, []).append(member)
    _sweep(rows, preds, range(1, depth))            # forward: by what each Bead waits on
    _sweep(rows, succs, range(depth - 2, -1, -1))   # back: by what waits on it
    placed: dict[str, tuple[int, int, int]] = {}
    column = 0
    tallest = 1
    for index, row in enumerate(rows):
        for offset, member in enumerate(row):
            placed[member] = (index, FRAME_PAD_X + (column + offset // LAYER_ROWS) * LAYER_WIDTH,
                              FRAME_PAD_Y + (offset % LAYER_ROWS) * ROW_HEIGHT)
        tallest = max(tallest, min(len(row), LAYER_ROWS))
        column += max(1, -(-len(row) // LAYER_ROWS))
    width = 2 * FRAME_PAD_X + (column - 1) * LAYER_WIDTH
    height = 2 * FRAME_PAD_Y + (tallest - 1) * ROW_HEIGHT
    return placed, width, height


def _cluster_label(cluster_id: str) -> tuple[str, str]:
    if cluster_id == "tickets":
        return "tickets", "Tickets"
    if cluster_id.startswith("other:"):
        return "other", f"Other · {cluster_id[len('other:'):]}"
    return "change", cluster_id[len("change:"):]


# --- the verb -----------------------------------------------------------------------------

def graph_data(src: GraphSources) -> dict[str, Any]:
    """The `data` of `nogg api graph`."""
    beads, total, truncated = select(src.beads())
    nodes = [node_entry(bead, src) for bead in beads]
    edges = edge_list(beads)
    order = {bead["id"]: rank for rank, bead in enumerate(sorted(beads, key=_created_key))}
    by_id = {node["id"]: node for node in nodes}
    members: dict[str, list[str]] = {}
    for node in nodes:
        members.setdefault(node["cluster"], []).append(node["id"])
    preds: dict[str, list[str]] = {}
    for edge in edges:
        if edge["type"] == "blocks" and by_id[edge["from"]]["cluster"] == by_id[edge["to"]]["cluster"]:
            preds.setdefault(edge["to"], []).append(edge["from"])

    source = {bead["id"]: bead for bead in beads}
    created = {identifier: _created(bead) for identifier, bead in source.items()}
    # A cluster's place: the creation of its first Bead, then its id.
    starts = {cluster_id: min(_created_key(source[i]) for i in ids) + (cluster_id,)
              for cluster_id, ids in members.items()}
    clusters = []
    for index, cluster_id in enumerate(sorted(members, key=starts.__getitem__)):
        ids = members[cluster_id]
        placed, width, height = layout_cluster(ids, preds, order)
        for identifier, (layer, x, y) in placed.items():
            by_id[identifier].update(layer=layer, x=x, y=y)
        counts = {status: 0 for status in STATUSES}
        for identifier in ids:
            counts[by_id[identifier]["status"]] += 1
        moments = sorted(moment for moment in (created[i] for i in ids) if moment is not None)
        kind, label = _cluster_label(cluster_id)
        clusters.append({
            "id": cluster_id,
            "kind": kind,
            "label": tk.line(label, src, 120) or cluster_id,
            "change": label if kind == "change" else None,
            "total": len(ids),
            "counts": counts,
            "first_created_at": tk._iso(moments[0]) if moments else None,
            "last_created_at": tk._iso(moments[-1]) if moments else None,
            "x": MAP_PAD_X + (index % CLUSTER_COLUMNS) * CLUSTER_GAP_X,
            "y": MAP_PAD_Y + (index // CLUSTER_COLUMNS) * CLUSTER_GAP_Y,
            "width": width,
            "height": height,
        })
    columns = min(len(clusters), CLUSTER_COLUMNS)
    rows = -(-len(clusters) // CLUSTER_COLUMNS)
    return {
        "nodes": nodes,
        "edges": edges,
        "clusters": clusters,
        "layout": {
            "width": 2 * MAP_PAD_X + max(columns - 1, 0) * CLUSTER_GAP_X,
            "height": 2 * MAP_PAD_Y + max(rows - 1, 0) * CLUSTER_GAP_Y,
            "node": {"width": NODE_WIDTH, "height": NODE_HEIGHT},
            "cluster": {"width": CLUSTER_WIDTH, "height": CLUSTER_HEIGHT},
        },
        "total": total,
        "truncated": truncated,
    }
