"""`nogg worktree adopt`: record a linked worktree that T3 or `git worktree add` created
(change t3-foundation, design Decision 2).

An adopted worktree gets the record, commit identity and conventional branch that
`worktree plan` or `worktree implement` would have given it, so `plan-begin`,
`task-done`, `recover` and `worktree cleanup` treat it as one Nogging allocated. Its
record carries `origin` `t3` (a path under `/.t3/worktrees/`) or `git`; cleanup never
removes the directory of an origin `t3` worktree, because T3 removes it with its thread.

The helpers of `nogg` arrive through the host object, as in `worktree_cli`. The record
is written to the main checkout's `.nogging/state/worktrees/`, where `recover`,
`worktree cleanup` and the `task-done` tick check read records, even when `adopt` runs
inside the adopted worktree itself.
"""
from __future__ import annotations

import json
import os
import re
import shlex
from pathlib import Path

T3_PARTS = (".t3", "worktrees")
ORIGINS = ("t3", "git")


def thread_origin():
    """`t3` when `T3CODE_THREAD_ID` is set and not blank, else None."""
    return "t3" if os.environ.get("T3CODE_THREAD_ID", "").strip() else None


def adopt_origin(path):
    """The origin an adoption records: `t3` for a path under `.t3/worktrees/` or when the shell is
    in a T3 thread (a T3 with another base directory keeps worktrees elsewhere; a wrong `t3` only
    keeps a directory, a wrong `git` deletes T3's), else `git`. Only adopt asks this: cleanup and
    recover use the recorded origin or the path, never the caller's environment."""
    return thread_origin() or worktree_origin(path)


def worktree_origin(path):
    """`t3` when `path` lies under a `.t3/worktrees/` directory, else `git`."""
    for candidate in {Path(path), Path(os.path.realpath(path))}:
        parts = candidate.parts
        for at in range(len(parts) - 2):
            if parts[at:at + 2] == T3_PARTS:
                return "t3"
    return "git"


def task_branch(task_id):
    """The task branch `feat/task-<area>-<number>` for an OpenSpec task id."""
    if not re.fullmatch(r"TASK-[A-Z0-9]+(?:-[A-Z0-9]+)*-[0-9]+", task_id or ""):
        raise RuntimeError(f"worktree adopt refused: {task_id!r} is not an OpenSpec task id")
    return "feat/" + task_id.lower()


def planning_branch(h, planning_id, description):
    planning_id = h.require_kebab(planning_id, "planning ID")
    description = h.require_kebab(description, "planning description")
    return f"plan/{planning_id}/{description}"


def mapped_task(h, issue):
    tasks = sorted({label[len("openspec:task:"):] for label in h.labels(issue)
                    if isinstance(label, str) and label.startswith("openspec:task:")})
    if len(tasks) > 1:
        raise RuntimeError(f"worktree adopt refused: the Bead maps to several tasks ({', '.join(tasks)})")
    return tasks[0] if tasks else None


def bead_branch(h, bead_id, issue, current):
    """The Bead's task branch: `current` when it already conforms, else the conventional
    name (the mapped task's `feat/task-…`, a fast-lane `fix/fast-…`, else `chore/<id>`)."""
    if current and h.IMPLEMENT_BRANCH_RE.fullmatch(current) and branch_conforms(h, current):
        try:
            h._worktree_cli().fast_lane_branch_gate(h, bead_id, current, issue)
            h._worktree_cli().task_branch_gate(h, bead_id, current, issue)
            return current
        except RuntimeError:
            pass
    task = mapped_task(h, issue)
    if task:
        return task_branch(task)
    ceremony = h.ceremony_module()
    if ceremony.is_fast_bead(issue) and h.ceremony_mode() != "always-full":
        return "fix/" + ceremony.fast_branch_slug(bead_id)
    return "chore/" + re.sub(r"-+", "-", re.sub(r"[^a-z0-9-]", "-", bead_id.lower())).strip("-")


def branch_conforms(h, branch):
    """True when the one branch-name checker the pre-push hook and CI use accepts it."""
    checker = h.ROOT / "scripts" / "check-branch-name"
    if not checker.is_file():
        return bool(h.IMPLEMENT_BRANCH_RE.fullmatch(branch) or branch.startswith("plan/"))
    return h.run(str(checker), branch, check=False).returncode == 0


def record_dirs(h):
    """The record directories adopt and recover consult: the main checkout's first."""
    try:
        main = Path(h.ORCHESTRATOR_HOME) / Path(h.WORKTREE_STATE).relative_to(h.ROOT)
    except ValueError:   # a state directory outside the checkout: it is the only one
        return [Path(h.WORKTREE_STATE)]
    return [main] if main == h.WORKTREE_STATE else [main, h.WORKTREE_STATE]


def all_records(h):
    out = []
    for directory in record_dirs(h):
        for path in sorted(directory.glob("*.json")) if directory.is_dir() else []:
            try:
                record = json.loads(path.read_text())
            except (ValueError, OSError):
                record = None
            out.append((path, record if isinstance(record, dict) else None))
    return out


def recorded_paths(h):
    paths = set()
    for _path, record in all_records(h):
        location = (record or {}).get("path")
        if isinstance(location, str):
            paths.add(os.path.realpath(location))
    return paths


def inspect_checkout(h, path):
    """`(toplevel, branch)` of the linked worktree at `path`, or a RuntimeError naming the
    refusal: not a directory, not a Git checkout, a bare repository, another repository,
    the main checkout, a worktree Git does not list, a detached or protected branch."""
    # One absolute path, so the directory check and Git (which runs in ROOT) see the same one.
    target = Path(os.path.abspath(Path(path).expanduser()))
    if not target.is_dir():
        raise RuntimeError(f"worktree adopt refused: {target} is not a directory")
    probe = h.run("git", "-C", str(target), "rev-parse", "--is-bare-repository", check=False)
    if probe.returncode:
        raise RuntimeError(f"worktree adopt refused: {target} is not a Git checkout")
    if probe.stdout.strip() == "true":
        raise RuntimeError(f"worktree adopt refused: {target} is a bare repository; adopt a linked worktree")
    facts = h.run("git", "-C", str(target), "rev-parse", "--path-format=absolute",
                  "--git-common-dir", "--absolute-git-dir", "--show-toplevel", check=False)
    lines = facts.stdout.splitlines()
    if facts.returncode or len(lines) != 3:
        raise RuntimeError(f"worktree adopt refused: {target} is not inside a Git working tree")
    common, git_dir, toplevel = (os.path.realpath(line) for line in lines)
    ours = os.path.realpath(h.canonical_repository_state(h.ROOT)["common_dir"])
    if common != ours:
        raise RuntimeError(f"worktree adopt refused: {toplevel} is a worktree of another repository "
                           f"({common}); run adopt from that repository's checkout")
    if git_dir == common:
        raise RuntimeError(f"worktree adopt refused: {toplevel} is the main checkout; adopt a linked "
                           "worktree, or allocate one with 'worktree plan' or 'worktree implement'")
    # Record the path as Git lists it, which `worktree cleanup` and `recover` compare against.
    listed = next((entry for entry in h.git_worktree_paths() if os.path.realpath(entry) == toplevel), None)
    if listed is None:
        raise RuntimeError(f"worktree adopt refused: Git does not list {toplevel} as a worktree of this "
                           "repository; run 'git worktree repair' first")
    branch = h.run("git", "-C", listed, "branch", "--show-current", check=False).stdout.strip()
    if not branch:
        raise RuntimeError(f"worktree adopt refused: {listed} has a detached HEAD; check out a branch first")
    if branch in ("main", "develop"):
        raise RuntimeError(f"worktree adopt refused: {listed} has the protected branch {branch} checked out")
    return listed, branch


def checked_out_branches(h):
    out = h.run("git", "worktree", "list", "--porcelain", check=False).stdout
    return {line[len("branch refs/heads/"):] for line in out.splitlines()
            if line.startswith("branch refs/heads/")}


def published(h, toplevel, branch):
    """True when `branch` tracks an upstream or exists on origin: renaming it would orphan
    the published name (a pull request or a T3 thread's remote), so adopt keeps it."""
    upstream = h.run("git", "-C", toplevel, "rev-parse", "--abbrev-ref", f"{branch}@{{upstream}}", check=False)
    remote = h.run("git", "-C", toplevel, "show-ref", "--verify", "--quiet", f"refs/remotes/origin/{branch}",
                   check=False)
    return upstream.returncode == 0 or remote.returncode == 0


def adopt_worktree(h, path=None, plan=None, bead_id=None, keep_branch=False):
    """Record the linked worktree at `path` (default: the current directory) as a planning
    (`plan` = (planning id, description)) or implementation (`bead_id`) worktree."""
    if (plan is None) == (bead_id is None):
        raise RuntimeError("worktree adopt needs exactly one of --plan <planning-id> <description> or --bead <id>")
    state_dir = record_dirs(h)[0]
    if plan is not None:
        planning_id, description = plan
        conventional = planning_branch(h, planning_id, description)
        record_path = state_dir / f"plan--{planning_id}--{description}.json"
        record = {"kind": "planning", "planning_id": planning_id, "description": description}
        persona = "planner"
    else:
        if not h.is_bead_id(bead_id):
            raise RuntimeError(f"worktree adopt refused: {bead_id!r} is not a Bead ID")
        safe_id = re.sub(r"[^a-z0-9-]", "-", bead_id.lower())
        record_path = state_dir / f"implementation--{safe_id}.json"
        record = {"kind": "implementation", "bead_id": bead_id}
        persona = "lead"
    h.persona_identity(persona)   # an incomplete roster refuses before anything changes
    cli = h._worktree_cli()
    # One lock for every adoption: the path check, the rename and the record write are one step,
    # so two adoptions of the same directory under different names cannot both pass.
    with cli.reservation_lock(h, state_dir / "adopt.json"):
        toplevel, current = inspect_checkout(h, path or os.getcwd())
        origin = adopt_origin(toplevel)
        if os.path.realpath(toplevel) in recorded_paths(h):
            raise RuntimeError(f"worktree adopt refused: {toplevel} already has a worktree record; "
                               "see './scripts/nogg recover'")
        if record_path.exists():
            raise RuntimeError(f"worktree adopt refused: the record {record_path.name} already exists")
        if bead_id is not None:
            issue = cli.claimed_bead(h, bead_id)
            owner = h.bead_owners(strict=True).get(bead_id)
            if owner:
                raise RuntimeError(f"worktree adopt refused: {bead_id} {owner[0]}")
            conventional = bead_branch(h, bead_id, issue, current)
            cli.fast_lane_branch_gate(h, bead_id, conventional, issue)
            cli.task_branch_gate(h, bead_id, conventional, issue)
        refspec = None
        branch = current
        if current != conventional:
            if h.branch_exists(conventional):
                raise RuntimeError(f"worktree adopt refused: the branch {conventional} already exists; "
                                   "retire it or adopt under another name")
            if keep_branch or published(h, toplevel, current):
                refspec = f"git push origin HEAD:{conventional}"
            else:
                h.run("git", "-C", toplevel, "branch", "-m", current, conventional)
                branch = conventional
        h.set_persona_identity(Path(toplevel), persona)
        develop = h.resolve_ref("develop") or h.resolve_ref("origin/develop")
        base = None
        if develop:
            base = h.run("git", "-C", toplevel, "merge-base", "HEAD", develop, check=False).stdout.strip() or None
        record.update({"adopted_at": h.now(), "base_ref": base, "branch": branch, "created_at": h.now(),
                       "origin": origin, "path": toplevel, "state": "allocated"})
        if branch != conventional:
            record["push_branch"] = conventional
        if current != branch:
            record["adopted_branch"] = current
        h.write_worktree_record(record_path, record)
    print(f"worktree adopted: {toplevel} (origin {origin}, kind {record['kind']})")
    print(f"branch: {branch}" + (f" (renamed from {current})" if current != branch else ""))
    if refspec:
        print(f"branch kept; push it under the conventional name: {refspec}")
    print(f"identity: {persona} persona")
    print(f"record: {record_path}")
    if develop and base and h.run("git", "-C", toplevel, "merge-base", "--is-ancestor", develop, "HEAD",
                                  check=False).returncode:
        print(f"NOTE: {branch} does not contain the current {develop}; bring it up to date before work")
    return record_path


def adoption_lines(h):
    """`recover` lines: each adopted worktree, and a NOTE for each linked worktree of this
    repository without a record, naming the adopt command."""
    lines = []
    for path, record in all_records(h):
        if record and record.get("origin") in ORIGINS:
            lines.append(f"{path.name}: adopted ({record['origin']}) {record.get('branch')} at {record.get('path')}")
    out = h.run("git", "worktree", "list", "--porcelain", check=False)
    if out.returncode:
        return lines
    known = recorded_paths(h)
    blocks = [block.splitlines() for block in out.stdout.strip().split("\n\n") if block.strip()]
    for block in blocks[1:]:   # the first entry is the main checkout
        fields = {line.split(" ", 1)[0]: line.partition(" ")[2] for line in block}
        location = fields.get("worktree")
        if not location or "bare" in fields or "prunable" in fields or os.path.realpath(location) in known:
            continue
        branch = fields.get("branch", "").removeprefix("refs/heads/") or "(detached)"
        quoted = shlex.quote(location)
        lines.append(f"NOTE: unrecorded worktree {location} on {branch} ({worktree_origin(location)}); "
                     f"adopt it with: ./scripts/nogg worktree adopt {quoted} "
                     "(--plan <planning-id> <description> | --bead <id>)")
    return lines
