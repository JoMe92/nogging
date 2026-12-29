"""Plan from one advertised origin snapshot. No pruning, inferred ownership or forced removals."""
from __future__ import annotations

from collections import defaultdict
from contextlib import nullcontext
from dataclasses import dataclass
import json
import os
from pathlib import Path
import re

import worktree_adopt
from worktree_cli import reservation_lock


@dataclass(frozen=True)
class Retirement:
    branch: str
    local: str | None
    remote: str | None
    record: Path | None
    data: dict
    directory: Path | None
    host_owned: bool

    def summary(self):
        actions = []
        if self.remote:
            actions.append("origin")
        if self.host_owned:
            actions.append("T3 keeps checkout, local branch and record")
        else:
            if self.directory:
                actions.append(f"worktree {self.directory}")
            if self.local:
                actions.append("local")
            if self.record:
                actions.append("record")
        return ", ".join(actions)


def origin(h):
    fetch = h.run("git", "remote", "get-url", "--all", "origin").stdout.splitlines()
    push = h.run("git", "remote", "get-url", "--push", "--all", "origin").stdout.splitlines()
    if len(fetch) != 1 or fetch != push:
        raise RuntimeError("sweep needs a single matching fetch and push destination on origin")
    advertised = h.run("git", "ls-remote", "--symref", "origin", "HEAD", "refs/heads/*", check=False)
    if advertised.returncode:
        raise RuntimeError("cannot read origin, nothing retired")
    heads, default = {}, None
    for line in advertised.stdout.splitlines():
        value, _, ref = line.partition("\t")
        if ref == "HEAD" and value.startswith("ref: refs/heads/"):
            default = value.removeprefix("ref: refs/heads/")
        elif ref.startswith("refs/heads/"):
            heads[ref.removeprefix("refs/heads/")] = value
    if not default or default not in heads or "develop" not in heads:
        raise RuntimeError("cannot verify origin's default branch and develop")
    base = heads["develop"]
    if h.run("git", "cat-file", "-e", base + "^{commit}", check=False).returncode:
        raise RuntimeError("fetch origin/develop before sweeping: its current tip is missing locally")
    return heads, default


def checkouts(h):
    # The first block is the main checkout. Do not lose paths containing spaces or newlines.
    raw = h.run("git", "worktree", "list", "--porcelain", "-z").stdout
    listing = []
    for block in raw.split("\0\0"):
        if not block:
            continue
        row = dict(field.partition(" ")[::2] for field in block.split("\0"))
        if not row.get("worktree"):
            raise RuntimeError("cannot parse Git's worktree list")
        listing.append(row)
    if not listing or Path(listing[0]["worktree"]).resolve() != h.ROOT.resolve():
        raise RuntimeError("worktree sweep runs only in the main checkout")
    return listing


def records(h):
    by_name, paths = defaultdict(list), set()
    for path, data in h.worktree_records():
        if (path.is_symlink() or not data or not isinstance(data.get("branch"), str)
                or not isinstance(data.get("path"), str) or not Path(data["path"]).is_absolute()):
            raise RuntimeError(f"inspect invalid worktree record {path.name} before sweeping")
        location = Path(data["path"]).resolve()
        if location in paths:
            raise RuntimeError(f"several records claim {location}")
        paths.add(location)
        by_name[data["branch"]].append((path, data))
        alias = data.get("push_branch")
        if alias is not None and not isinstance(alias, str):
            raise RuntimeError(f"inspect invalid published branch in {path.name}")
        if alias and alias != data["branch"]:
            by_name[alias].append((path, data))
    return by_name


def check_record(h, path, data, closed, sessions, tip):
    if data.get("push_branch", data["branch"]) != data["branch"]:
        raise RuntimeError("local and published names differ, inspect both branches")
    if data.get("state") != "allocated" or data.get("origin", "git") not in ("git", "t3"):
        raise RuntimeError("unfinished allocation or unknown host")
    if data.get("kind") == "implementation":
        bead = data.get("bead_id")
        if closed is None and h.is_bead_id(bead):
            issue, _ = h.bead_context_show(bead)
            closed = {bead} if issue and issue.get("status") == "closed" else set()
        if not h.is_bead_id(bead) or bead not in closed:
            raise RuntimeError("task closure not verified")
        safe = re.sub(r"[^a-z0-9-]", "-", bead.lower())
        expected = f"implementation--{safe}.json"
        for _, rec in sessions:
            if rec.get("bead_id") == bead:
                raise RuntimeError("task still has an active session")
    elif data.get("kind") == "planning":
        # A newly allocated planner already points at develop, even before plan-begin.
        history = h.run("git", "reflog", "show", "-2", "--format=%H", "refs/heads/" + data["branch"],
                        check=False)
        if (not tip or data.get("base_ref") == tip or history.returncode
                or len(set(history.stdout.splitlines())) < 2
                or "Nogging-Writer: planning" not in h.run(
                    "git", "--no-replace-objects", "log", "-1", "--format=%B", tip).stdout.splitlines()):
            raise RuntimeError("planning commit not established")
        expected = f"plan--{data.get('planning_id')}--{data.get('description')}.json"
        if data["branch"] != f"plan/{data.get('planning_id')}/{data.get('description')}":
            raise RuntimeError("planning branch does not match record")
    else:
        raise RuntimeError("unknown worktree kind")
    if path.name != expected or path.is_symlink() or json.loads(path.read_text()) != data:
        raise RuntimeError("record changed or has the wrong identity")
    lock = h.ORCHESTRATOR_LOCKS / "planning.lock"
    if lock.exists():
        owner = json.loads(lock.read_text())
        if not isinstance(owner, dict) or not isinstance(owner.get("checkout"), str):
            raise RuntimeError("uncertain planning lock")
        if h.path_is_within(owner["checkout"], data["path"]):
            raise RuntimeError("planning lock held")


def operations(h):
    """A detached checkout can still own a branch during a rebase or bisect."""
    common = Path(h.canonical_repository_state(h.ROOT)["common_dir"])
    held = set()
    for directory in (common, *(common / "worktrees").glob("*")):
        for name in ("rebase-merge/head-name", "rebase-apply/head-name", "BISECT_START"):
            marker = directory / name
            if marker.exists():
                held.add(marker.read_text().strip().removeprefix("refs/heads/"))
    return held


def checkout(h, branch, tip, data, listing, sessions, held):
    if branch in held:
        raise RuntimeError("a rebase or bisect holds this branch")
    ref = "refs/heads/" + branch
    owners = [row for row in listing if row.get("branch") == ref]
    if not data:
        if owners:
            raise RuntimeError("checked out without a matching record")
        return None, False
    target = Path(data["path"])
    if target.is_symlink() or target.resolve() != target or target == h.ROOT.resolve():
        raise RuntimeError("unsafe checkout path")
    exists = [row for row in listing if row["worktree"] == str(target)]
    if not exists and not owners and not target.exists():
        return None, False
    if len(owners) != 1 or owners != exists or not tip or owners[0].get("HEAD") != tip:
        raise RuntimeError("checkout, branch or tip changed")
    if "locked" in owners[0] or "prunable" in owners[0] or not target.is_dir():
        raise RuntimeError("locked or unavailable checkout")
    h.refuse_in_use_worktree(target, sessions)
    git = ("git", "--no-optional-locks", "-C", str(target))
    if (h.run(*git, "symbolic-ref", "-q", "HEAD", check=False).stdout.strip() != ref
            or h.run(*git, "rev-parse", "HEAD").stdout.strip() != tip):
        raise RuntimeError("checkout changed during inspection")
    gitdir = Path(h.run(*git, "rev-parse", "--absolute-git-dir").stdout.strip())
    if any((gitdir / name).exists() for name in ("MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD",
                                                  "sequencer", "rebase-merge", "rebase-apply", "index.lock")):
        raise RuntimeError("Git operation in progress")
    status = h.run(*git, "status", "--porcelain", "-z", "--untracked-files=all", "--ignored",
                   "--ignore-submodules=none", check=False)
    if status.returncode or status.stdout:
        raise RuntimeError("dirty, ignored or unreadable files")
    host_owned = data.get("origin") == "t3" or worktree_adopt.worktree_origin(target) == "t3"
    return target, host_owned


def heads(h):
    rows = h.run("git", "for-each-ref", "--format=%(refname:strip=2) %(objectname) %(symref)", "refs/heads")
    branches = {}
    for row in rows.stdout.splitlines():
        name, oid, symref = row.split(" ", 2)
        if symref:
            raise RuntimeError(f"inspect symbolic local branch {name} before sweeping")
        branches[name] = oid
    return branches


def plan(h, args):
    listing = checkouts(h)
    registered = records(h)
    remote, default = origin(h)
    local = heads(h)
    protected = h.config().get("sync_protected_branches", [])
    if not isinstance(protected, list) or not all(isinstance(b, str) for b in protected):
        raise RuntimeError("invalid sync_protected_branches")
    protected = {"main", "master", "develop", default, *protected}
    names = set(registered)
    if args.include_unrecorded:
        names.update(local)
        if args.remote:
            names.update(remote)
    if args.branch:
        if args.branch not in names and (args.branch in local or args.branch in remote):
            print(f"keep {args.branch}: no selected worktree record, inspect unrecorded branches separately")
        names = {args.branch} if args.branch in names else set()
    sessions, held = h.active_worktree_sessions(), operations(h)
    closed = set()
    if names & registered.keys():
        closed = {h.issue_id(issue) for issue in h.beads() if issue.get("status") == "closed"}
    # Resolve hundreds of tips in one revision walk, including remote tracking refs.
    merged = set(h.run("git", "--no-replace-objects", "for-each-ref", "--merged=" + remote["develop"],
                       "--format=%(objectname)", "refs/heads", "refs/remotes/origin").stdout.splitlines())
    ready = []
    for branch in sorted(names):
        try:
            if branch in protected:
                raise RuntimeError("protected branch")
            if not (h.IMPLEMENT_BRANCH_RE.fullmatch(branch)
                    or re.fullmatch(r"plan/[a-z0-9-]+/[a-z0-9-]+", branch)):
                raise RuntimeError("outside Nogging branch names")
            entries = registered.get(branch, [])
            if len(entries) > 1:
                raise RuntimeError("multiple worktree records")
            path, data = entries[0] if entries else (None, {})
            tip, upstream = local.get(branch), remote.get(branch)
            if path:
                check_record(h, path, data, closed, sessions, tip)
            if tip and upstream and tip != upstream:
                raise RuntimeError("local and origin tips differ")
            oid = tip or upstream
            if oid and oid not in merged and h.run(
                    "git", "--no-replace-objects", "merge-base", "--is-ancestor", oid, remote["develop"],
                    check=False).returncode:
                raise RuntimeError("integration into origin/develop not verified")
            target, managed = checkout(h, branch, tip, data, listing, sessions, held)
            remove_remote = upstream if args.remote else None
            if managed and not remove_remote:
                raise RuntimeError("T3 owns this checkout, retry after T3 removes it")
            if not remove_remote and not tip and not path:
                continue
            ready.append(Retirement(branch, tip, remove_remote, path, data, target, managed))
        except (RuntimeError, ValueError, OSError) as exc:
            print(f"keep {branch}: {exc}")
    return ready, len(names)


def recheck(h, item):
    branch = item.branch
    sessions = h.active_worktree_sessions() if item.record else []
    matches = records(h).get(branch, [])
    if matches != ([(item.record, item.data)] if item.record else []):
        raise RuntimeError("worktree registration changed")
    if item.record:
        check_record(h, item.record, item.data, None, sessions, item.local)
    if heads(h).get(branch) != item.local:
        raise RuntimeError("local tip changed")
    state = checkout(h, branch, item.local, item.data, checkouts(h), sessions, operations(h))
    if state != (item.directory, item.host_owned):
        raise RuntimeError("checkout changed")


def apply(h, item):
    ref = "refs/heads/" + item.branch
    with reservation_lock(h, item.record, wait=False) if item.record else nullcontext():
        recheck(h, item)
        if item.remote:
            # An explicit lease is a compare-and-delete, never a rewrite of a remote branch.
            result = h.run("git", "push", "--no-follow-tags", f"--force-with-lease={ref}:{item.remote}",
                           "origin", ":" + ref, check=False)
            if result.returncode:
                raise RuntimeError("origin refused deletion or its tip changed, local work kept")
        if item.host_owned:
            return
        if item.remote and (item.directory or item.record or item.local):
            recheck(h, item)
        if item.directory:
            h.run("git", "worktree", "remove", str(item.directory))
        if item.local:
            if any(row.get("branch") == ref for row in checkouts(h)):
                raise RuntimeError("branch checked out during cleanup")
            h.run("git", "update-ref", "--no-deref", "-d", ref, item.local)
        if item.record:
            item.record.unlink()


def run(h, args):
    if any(os.environ.get(key) for key in ("GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE")):
        raise RuntimeError("worktree sweep needs an ordinary checkout without Git path overrides")
    if args.apply:
        if not (args.branch or args.all):
            raise RuntimeError("choose --branch NAME or --all before --apply")
        if os.environ.get("NOGG_OPENSPEC_FENCED") == "1":
            raise RuntimeError("only an unfenced operator or orchestrator may sweep")
        h._pause_authority("worktree sweep")
    ready, count = plan(h, args)
    if not ready:
        print("nothing to retire in scope")
    for item in ready:
        if args.apply:
            try:
                apply(h, item)
            except (RuntimeError, ValueError, OSError) as exc:
                raise RuntimeError(f"stopped at {item.branch}: {exc}. Inspect and preview again") from exc
        print(f"{'retired' if args.apply else 'would retire'} {item.branch}: {item.summary()}")
    local = sum(bool(i.local) and not i.host_owned for i in ready)
    remote = sum(bool(i.remote) for i in ready)
    directories = sum(bool(i.directory) and not i.host_owned for i in ready)
    print(f"{'Applied' if args.apply else 'Preview'}: {len(ready)} of {count} selected, "
          f"local branches: {local}, origin branches: {remote}, worktrees: {directories}")
