"""The fast lane's commit check: `nogg fast-lane-check <bead>` with the ceremony mode, the
Bead read and the branch measurement it needs (adaptive-ceremony, design Decisions 3 and 4).

A Bead with the label `ceremony:fast` and no `openspec:` label, which the mapping layer
already treats as unmapped, is a fast-lane Bead. Every helper is inactive under
`always-full`, which decides from the configuration alone and starts no `bd`.

The check runs from this module without compiling `scripts/nogg` (architecture-improvements-8
Decision 2); `scripts/nogg` imports these names back. Standard library and named siblings
only; no path is read at import time, a function that needs the repository root or the
configuration takes it.
"""
import json, os, subprocess, sys

import ceremony
from plan_records import classify_mapping, issue_id


def ceremony_mode(cfg):
    """The ceremony mode in effect: `always-full`, `adaptive` or `always-fast`."""
    return ceremony.parse(cfg)[0]["mode"]


def fast_lane_bead(cfg, issue):
    """True for a valid unmapped `ceremony:fast` Bead while the fast lane is on."""
    return (ceremony_mode(cfg) != "always-full" and ceremony.is_fast_bead(issue)
            and classify_mapping(issue).kind == "unmapped")


def bead_record(root, cfg, bead_id):
    """The one `bd show --json` record of `bead_id`, or None. Read-only."""
    result = subprocess.run([cfg["beads_command"], "show", bead_id, "--json"], cwd=root, text=True,
                            capture_output=True)
    if result.returncode:
        return None
    try:
        decoded = json.loads(result.stdout.strip() or "[]")
    except ValueError:
        return None
    records = decoded.get("issues", decoded) if isinstance(decoded, dict) else decoded
    if isinstance(records, dict): records = [records]
    if not isinstance(records, list):
        return None
    records = [row for row in records if isinstance(row, dict) and str(issue_id(row)) == bead_id]
    return records[0] if len(records) == 1 else None


def _git(root, *args):
    """The stdout of a read-only Git call in `root`, or None. Bytes first: a path in a
    change set need not be valid UTF-8."""
    try:
        result = subprocess.run(["git", *args], cwd=root, capture_output=True, timeout=60)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return os.fsdecode(result.stdout) if result.returncode == 0 else None


def fast_lane_merge_point(root):
    """The branch's merge point with `develop`: the newer of the merge points with
    `origin/develop` and `develop`, or None when neither resolves."""
    points = []
    for ref in ("origin/develop", "develop"):
        point = _git(root, "merge-base", ref, "HEAD")
        if point and point.strip() not in points:
            points.append(point.strip())
    if len(points) == 2 and _git(root, "merge-base", "--is-ancestor", points[0], points[1]) is not None:
        return points[1]
    return points[0] if points else None


def fast_lane_finding(root, cfg, bead_id, settings=None):
    """(finding, note) for a fast-lane Bead's branch (adaptive-ceremony, design
    Decision 4): the `needs-spec` refusal text when it is over a limit, else None,
    and a note when the measurement could not be made. Counts production files and
    lines from the merge point with develop plus what is staged; reads Git only."""
    settings = settings or ceremony.parse(cfg)[0]
    point = fast_lane_merge_point(root)
    numstat = _git(root, "diff", "--cached", "--numstat", "-z", "--no-renames", point) if point else None
    if numstat is None:
        return None, "no merge point with develop; the fast-lane limits were not measured"
    previous, sys.dont_write_bytecode = sys.dont_write_bytecode, True
    try:
        import testing_diff
    finally:
        sys.dont_write_bytecode = previous
    paths, lines = ceremony.measure(numstat, testing_diff.is_test_source)
    return ceremony.escalation(bead_id, paths, lines, settings["fast_lane.max_files"],
                               settings["fast_lane.max_lines"]), None


def fast_lane_check(root, cfg, bead_id):
    """`nogg fast-lane-check <bead>`: exit 1 with the `needs-spec` refusal when `bead`
    is a fast-lane Bead over a limit. Silent under `always-full` and for any other Bead;
    where `bd` cannot be reached it warns and exits 0 (the commit hook's rule)."""
    if ceremony_mode(cfg) == "always-full":
        return
    try:
        issue = bead_record(root, cfg, bead_id)
    except (OSError, subprocess.SubprocessError):
        issue = None
    if issue is None:
        print(f"WARN  fast-lane check: cannot read Bead {bead_id} from the tracker; "
              "the fast-lane limits were not checked", file=sys.stderr)
        return
    if not fast_lane_bead(cfg, issue):
        return
    finding, note = fast_lane_finding(root, cfg, bead_id)
    if note:
        print(f"WARN  fast-lane check: {note}", file=sys.stderr)
    if finding:
        print(finding, file=sys.stderr)
        sys.exit(1)
