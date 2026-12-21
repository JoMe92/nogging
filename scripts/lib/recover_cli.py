"""Read-only interrupted-run diagnostics for scripts/nogg."""
import json
import subprocess


def recover_base_branch(host):
    """The branch a run's LIMBO / commits-since-fork scan is measured against.
    `recover_base_branch` config key wins; otherwise the first protected branch
    (`sync_protected_branches[0]`, i.e. `main`), never a hardcoded `develop`."""
    key = host.CFG.get("recover_base_branch")
    if key:
        return key
    protected = host.CFG.get("sync_protected_branches") or []
    return protected[0] if protected else "main"


def commit_tokens_with_subject(host, rev_range=None):
    """`[<id>]` token -> (newest sha, its subject, commit count) over non-merge
    commits, optionally restricted to a `<base>..HEAD` range. Empty when this is
    not a git repo or the range will not resolve."""
    args = ["git", "log", "--no-merges", "--format=%H%x1f%s"]
    if rev_range:
        args.append(rev_range)
    res = host.run(*args, check=False)
    if res.returncode:
        return {}
    out = {}
    for line in res.stdout.splitlines():
        h, _, subject = line.partition("\x1f")
        for token in dict.fromkeys(host.LIMBO_TOKEN_RE.findall(subject)):
            sha, first_subject, count = out.get(token, (h, subject, 0))
            out[token] = (sha, first_subject, count + 1)
    return out


def materialize_journals(host):
    """Every leftover `.nogging/state/materialize-<change>.json` journal
    (written by `materialize()`, deleted on clean completion) as
    `{change: parsed-json}`. A crash between `bd create` calls leaves one; its
    `tasks_planned` minus `tasks_created` is exactly what still needs a Bead."""
    out = {}
    if not host.STATE.is_dir():
        return out
    for p in sorted(host.STATE.glob("materialize-*.json")):
        m = host.MATERIALIZE_JOURNAL_RE.match(p.name)
        if not m:
            continue
        try:
            out[m.group(1)] = json.loads(p.read_text())
        except (ValueError, OSError):
            out[m.group(1)] = {}
    return out


def materialized_change_state(host, names):
    """`(dirty tasks.md paths, changes in the history)` for the live changes `names`,
    with one `git status` and one `git log` for all of them together, not two per
    change (architecture-improvements-5 Decision 3). A path is dirty as `git status
    --porcelain -- <path>` shows it (untracked included); a change is in the history
    when any commit touched its directory."""
    if not names:
        return set(), set()
    rels = [f"openspec/changes/{name}" for name in names]
    status = host.run("git", "status", "--porcelain", "-z", "--untracked-files=all", "--",
                 *(f"{rel}/tasks.md" for rel in rels), check=False).stdout.split("\0")
    dirty, i = set(), 0
    while i < len(status):
        entry = status[i]
        i += 1
        if len(entry) < 4:
            continue
        dirty.add(entry[3:])
        if entry[0] in "RC" or entry[1] in "RC":
            if i < len(status):
                dirty.add(status[i])     # a rename's source path follows its entry
            i += 1
    # A change whose directory `HEAD` holds was committed: one `ls-tree` answers
    # for all of them, and only the rest walk the history (architecture-improvements-8).
    listed = host.run("git", "-c", "core.quotePath=false", "ls-tree", "-d", "--name-only", "HEAD",
                 "openspec/changes/", check=False)
    in_head = {line.rsplit("/", 1)[-1] for line in listed.stdout.splitlines()} if listed.returncode == 0 else set()
    logged = set(names) & in_head
    wanted = set(names) - logged
    if not wanted:
        return dirty, logged
    rels = [f"openspec/changes/{name}" for name in sorted(wanted)]
    # Newest first: the walk stops as soon as every change is found.
    with subprocess.Popen(["git", "-c", "core.quotePath=false", "log", "--format=", "--name-only", "--no-renames", "--full-history", "--cc",
                           "--", *rels], cwd=host.ROOT, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          text=True, errors="replace") as walk:
        for path in walk.stdout:
            parts = path.rstrip("\n").split("/")
            if len(parts) > 3 and parts[:2] == ["openspec", "changes"]:
                logged.add(parts[2])
                if wanted <= logged:
                    walk.kill()
                    break
        walk.stdout.close()
    return dirty, logged
