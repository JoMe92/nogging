"""`nogg discoveries` and the acknowledgement ledger (architecture-improvement-verb-groups
TASK-AVG-004). scripts/nogg loads this module only when a discovery command or a ledger read
runs; every function that needs scripts/nogg takes its host object first and reaches STATE,
ROOT, CFG, BEAD_STATUSES, now, data_dir, canonical_repository_state, run, labels and issue_id
through it. The ledger rules are unchanged: one shared lock, the earliest timestamp wins, a
malformed or damaged file refuses, every replaced file is backed up under its content hash and
the write is an atomic replace followed by a directory sync. This is the durable review history
that plan-end and worktree cleanup preserve."""
import datetime as dt
import fcntl
import hashlib
import json
import os
import sys
import tempfile
from pathlib import Path

DISCOVERY_LABEL = "discovery"
def acknowledgement_ledger(h):
    return Path(h.canonical_repository_state(h.ROOT)["state_dir"]) / "acknowledged-discoveries.json"
def read_acknowledgements(path):
    try:
        raw = path.read_bytes()
    except FileNotFoundError:
        return {}, None
    try:
        data = json.loads(raw)
        if (not isinstance(data, dict)
                or any(not isinstance(k, str) or not k or not isinstance(v, str)
                       for k, v in data.items())):
            raise ValueError("expected Bead IDs mapped to timestamp strings")
    except (ValueError, UnicodeError) as exc:
        raise RuntimeError(f"acknowledgement ledger {path} is malformed; restore or repair it before acknowledging") from exc
    return data, raw

def atomic_acknowledgements_write(path, raw):
    """Replace only after a complete, flushed write in the same directory."""
    fd, temporary = tempfile.mkstemp(prefix=path.name + ".tmp-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
        directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)

def acknowledgement_backup(h, path, raw, shared_state):
    if raw is None:
        return
    backups = h.data_dir(shared_state / "acknowledged-discoveries.backups")
    name = hashlib.sha256(str(path).encode() + b"\0" + raw).hexdigest() + ".json"
    backup = backups / name
    if backup.exists():
        if backup.read_bytes() != raw:
            raise RuntimeError(f"acknowledgement backup {backup} is damaged; repair before continuing")
    else:
        atomic_acknowledgements_write(backup, raw)

def acknowledgement_transaction(h, ids=()):
    path = acknowledgement_ledger(h)
    local = h.STATE / "acknowledged-discoveries.json"
    sources = [path] if local == path else [path, local]
    if not ids and not any(p.exists() for p in sources):
        return {}
    h.data_dir(path.parent)
    with path.with_suffix(".lock").open("a") as lockfile:
        fcntl.flock(lockfile, fcntl.LOCK_EX)
        snapshots = [(source, *read_acknowledgements(source)) for source in sources]
        canonical = snapshots[0][1]
        merged = dict(canonical)
        for _source, existing, _raw in snapshots[1:]:
            for bid, timestamp in existing.items():
                if bid not in merged:
                    merged[bid] = timestamp
                else:
                    # Retain the earliest known acknowledgement when both
                    # timestamps can be interpreted; never infer review from status.
                    try:
                        if dt.datetime.fromisoformat(timestamp) < dt.datetime.fromisoformat(merged[bid]):
                            merged[bid] = timestamp
                    except (ValueError, TypeError):
                        pass
        for bid in ids:
            if not isinstance(bid, str) or not bid:
                raise RuntimeError("acknowledgement requires a non-empty Bead ID")
            merged.setdefault(bid, h.now())
        if merged != canonical or (ids and snapshots[0][2] is None):
            for source, _data, raw in snapshots:
                acknowledgement_backup(h, source, raw, path.parent)
            atomic_acknowledgements_write(path, (json.dumps(merged, indent=2, sort_keys=True) + "\n").encode())
        return merged

def load_ack(h):
    """Merge this checkout's legacy ledger into durable shared review state."""
    return acknowledgement_transaction(h)
def ack_discoveries(h, ids):
    acknowledgement_transaction(h, ids)
    print(f"acknowledged {len(ids)} discovery Bead(s): {', '.join(ids)}")
def discovery_is_closed(issue): return issue.get("status") == "closed"
def discovery_list(h):
    """Every Bead carrying the native `discovery` label, in any status, from one `bd list`."""
    out = h.run(h.CFG["beads_command"], "list", "--label", DISCOVERY_LABEL,
              "--status", h.BEAD_STATUSES, "--limit", "0", "--json").stdout.strip()
    decoded = json.loads(out or "[]")
    issues = decoded.get("issues", decoded) if isinstance(decoded, dict) else decoded
    return [i for i in issues if DISCOVERY_LABEL in h.labels(i)]
def pending_discoveries(h, change=None):
    """Discovery Beads not yet acknowledged, regardless of status.

    The label alone marks a discovery; the note is human-readable prose and is
    never parsed here. A discovery closed before a planning session reviews it
    (exactly what happened to SPEC-1cu) must still surface, so this reads the
    full status set rather than the non-closed default. Ordering: blocked
    first, then open discoveries, then closed-but-unreviewed ones. `change`
    keeps the discoveries labelled `openspec:change:<change>`.
    """
    issues = discovery_list(h)
    acknowledged = load_ack(h)
    issues = [i for i in issues if h.issue_id(i) not in acknowledged
              and (change is None or f"openspec:change:{change}" in h.labels(i))]
    return sorted(issues, key=lambda i: (i.get("status") != "blocked",
                                         discovery_is_closed(i),
                                         str(h.issue_id(i) or "")))
def issue_note(h, identifier):
    out = h.run(h.CFG["beads_command"], "show", identifier, "--json").stdout.strip()
    decoded = json.loads(out or "[]")
    records = decoded.get("issues", decoded) if isinstance(decoded, dict) else decoded
    if isinstance(records, dict): records = [records]
    return (records[0].get("notes") or "").strip() if records else ""
def discovery_notes(h, issues):
    """Each note from the list itself: `bd` omits `notes` when a note is empty. Only a list in
    which no entry carries the field (an older `bd`) costs one `bd show` per Bead."""
    if issues and not any("notes" in i for i in issues):
        return {h.issue_id(i): issue_note(h, h.issue_id(i)) for i in issues}
    return {h.issue_id(i): (i.get("notes") or "").strip() for i in issues}
DISCOVERY_TITLE_LIMIT = 100
def discovery_heading(h, issue):
    marker = "  (closed — awaiting review)" if discovery_is_closed(issue) else ""
    return f"[{issue.get('status') or 'unknown'}] {h.issue_id(issue)}  {(issue.get('title') or '').strip()}{marker}".rstrip()
def discovery_index_line(h, issue, note):
    title = (issue.get("title") or "").strip()
    if len(title) > DISCOVERY_TITLE_LIMIT:
        title = title[:DISCOVERY_TITLE_LIMIT - 1].rstrip() + "…"
    marker = "  (closed — awaiting review)" if discovery_is_closed(issue) else ""
    count = len(note.splitlines()) if note else 0
    return (f"[{issue.get('status') or 'unknown'}] {h.issue_id(issue)}  {title}{marker}"
            f"  ({count} note line{'' if count == 1 else 's'})")
def print_discovery_block(h, issue, note):
    print(discovery_heading(h, issue))
    for line in (note.splitlines() if note else ["(no human-readable note recorded)"]):
        print(f"    {line}")
def discoveries(h, full=False, change=None):
    """`nogg discoveries`: the count lines, then one index line per pending discovery (`--full`:
    every whole note, the output before TASK-AIV-001), from one `bd list`."""
    issues = pending_discoveries(h, change)
    if not issues:
        print("no pending discoveries" + (f" in change {change}" if change else ""))
        return
    blocking = sum(1 for i in issues if i.get("status") == "blocked")
    closed = sum(1 for i in issues if discovery_is_closed(i))
    noun = "discovery" if len(issues) == 1 else "discoveries"
    print(f"{len(issues)} pending {noun} ({blocking} blocking)" + (f" in change {change}" if change else ""))
    if closed:
        print(f"  ({closed} already closed, still awaiting planning review)")
    notes = discovery_notes(h, issues)
    if full:
        for issue in issues:
            print()
            print_discovery_block(h, issue, notes[h.issue_id(issue)])
        return
    print()
    for issue in issues:
        print(discovery_index_line(h, issue, notes[h.issue_id(issue)]))
    print()
    print("whole notes: nogg discoveries --show <id> [<id>...]; everything: nogg discoveries --full")
def show_discoveries(h, ids):
    """`nogg discoveries --show`: each named discovery's whole block in the given order, an
    acknowledged one too. An ID without the label is named on stderr; the exit code is then 1."""
    known = {h.issue_id(i): i for i in discovery_list(h)}
    found = [known[i] for i in ids if i in known]
    notes = discovery_notes(h, found)
    missing = 0
    for position, identifier in enumerate(ids):
        if identifier not in known:
            print(f"nogg discoveries: {identifier} is not a discovery-labelled Bead", file=sys.stderr)
            missing += 1
            continue
        if position:
            print()
        print_discovery_block(h, known[identifier], notes[identifier])
    return 1 if missing else 0
