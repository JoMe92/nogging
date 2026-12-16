"""The verified task-done tick: its record, its writer and `nogg task-tick-check`.

repair-lead-completion, design §1. task-done generates the checkbox, stages exactly that
blob and records a proof binding it to the Bead, the checkout, the base commit and the old
and new blobs. The pre-commit hook asks `task-tick-check` to recheck the staged result
against Git and the tracker; the proof only names the operation, it is never trusted on
its own.

The check runs from this module without compiling `scripts/nogg` (architecture-improvements-8
Decision 2); `scripts/nogg` imports these names back, so `task-done` writes the record the
check reads. Standard library and named siblings only; no path is read at import time, a
function that needs the repository root or the configuration takes it.
"""
import datetime as dt, json, os, re, subprocess, sys
from pathlib import Path

from openspec_guard import canonical_repository_state
from plan_records import classify_mapping, issue_id, task_map, tick_task_bytes

TASK_TICK_PROOF_VERSION = 1
_TASK_TICK_HOOK_INDEX = [False]  # True only inside the commit hook's checks
class TaskTickRefusal(RuntimeError):
    pass
# Git as the tick path runs it, also host-side in the sandbox broker: no hook
# (update-index would run post-index-change), no fsmonitor command and no
# inherited Git environment (GIT_CONFIG_*, GIT_DIR, ...), as the Pi specialist
# layer refuses them. Only the commit hook's own temporary index is kept, so
# the verifier reads what this commit stages.
TASK_TICK_GIT = ("git", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null")
NAME_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}")


def _now():
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()


def _task_tick_git_env(keep_index=False):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    if keep_index and os.environ.get("GIT_INDEX_FILE"):
        env["GIT_INDEX_FILE"] = os.environ["GIT_INDEX_FILE"]
    env["GIT_TERMINAL_PROMPT"] = "0"
    return env


def _git_out(root, *args, binary=False, input=None):
    result = subprocess.run([*TASK_TICK_GIT, *args], cwd=root, capture_output=True, input=input,
                            text=not binary, timeout=30, env=_task_tick_git_env(_TASK_TICK_HOOK_INDEX[0]))
    if result.returncode:
        raise TaskTickRefusal(f"git {args[0]} failed: "
                              + (result.stderr.decode(errors="replace") if binary else result.stderr).strip())
    return result.stdout


def run_tool(root, *args):
    """A tracker or Git call as `scripts/nogg`'s `run` makes it: a non-zero exit raises
    with the command and its first output."""
    result = subprocess.run(args, cwd=root, text=True, capture_output=True)
    if result.returncode:
        raise RuntimeError(f"{' '.join(args)}: {result.stderr.strip() or result.stdout.strip()}")
    return result


def _task_tick_state_dir(root):
    return Path(canonical_repository_state(root)["state_dir"]) / "task-ticks"


def _task_tick_proof_path(root, bead_id):
    return _task_tick_state_dir(root) / f"{bead_id}.json"


def _refuse_specialist_tick(command):
    if (os.environ.get("NOGG_SESSION_ROLE") or "").startswith("specialist"):
        raise TaskTickRefusal(f"{command}: a specialist cannot tick or commit a task; leave it uncommitted and "
                              "name the close in your result for the Lead")


def _task_file_facts(root, rel):
    """HEAD, index and working-tree facts for one tracked `tasks.md` path."""
    base = _git_out(root, "rev-parse", "--verify", "--quiet", "HEAD^{commit}").strip()
    tree = [e for e in _git_out(root, "ls-tree", "-z", "HEAD", "--", rel).split("\0") if e]
    if len(tree) != 1:
        raise TaskTickRefusal(f"{rel} is not committed at HEAD")
    meta, _, name = tree[0].partition("\t")
    mode, kind, blob = meta.split(" ")
    if name != rel or kind != "blob" or mode not in ("100644", "100755"):
        raise TaskTickRefusal(f"{rel} is not a regular tracked file at HEAD")
    index = [e for e in _git_out(root, "ls-files", "-s", "-z", "--", rel).split("\0") if e]
    entries = []
    for entry in index:
        meta, _, name = entry.partition("\t")
        imode, iblob, stage = meta.split(" ")
        if name == rel: entries.append((imode, iblob, stage))
    if len(entries) != 1 or entries[0][2] != "0":
        raise TaskTickRefusal(f"{rel} has a conflicting or missing index entry")
    head_bytes = _git_out(root, "cat-file", "blob", blob, binary=True)
    return {"base": base, "mode": mode, "old_blob": blob, "head": head_bytes,
            "index_mode": entries[0][0], "index_blob": entries[0][1]}


def _closed_bead(root, cfg, bead_id, require_closed=True):
    out = run_tool(root, cfg["beads_command"], "show", bead_id, "--json").stdout.strip()
    try:
        decoded = json.loads(out)
    except ValueError as exc:
        raise RuntimeError("task-done: unreadable tracker response") from exc
    records = decoded.get("issues", decoded) if isinstance(decoded, dict) else decoded
    if isinstance(records, dict): records = [records]
    if records == []:
        raise RuntimeError(f"task-done: no such Bead {bead_id}")
    if (not isinstance(records, list) or len(records) != 1
            or not isinstance(records[0], dict) or issue_id(records[0]) != bead_id):
        raise RuntimeError("task-done: unreadable tracker response")
    issue = records[0]
    if require_closed and issue.get("status") != "closed":
        raise RuntimeError(f"task-done: {bead_id} is not closed (status: "
                            f"{issue.get('status')!r}); run `bd close {bead_id}` first")
    return issue


def _bead_mapping_for_tick(root, cfg, bead_id, issue=None):
    """The closed, uniquely mapped Bead's (change, task, live tasks.md entry)."""
    issue = issue or _closed_bead(root, cfg, bead_id)
    classified = classify_mapping(issue)
    if classified.kind != "mapped":
        raise TaskTickRefusal(f"{bead_id} has no single mapped task")
    tasks, duplicates = task_map(root)
    entry = tasks.get(classified.task)
    if (classified.task in duplicates or entry is None or entry.get("archived")
            or entry.get("change") != classified.change):
        raise TaskTickRefusal(f"ambiguous or mismatched approved task {classified.task}")
    return classified.change, classified.task, entry


def _assigned_bead_refusal(root, cfg, bead_id, change):
    """The tick must belong to the Bead this checkout and session are assigned.

    A worktree record for this checkout and the running session's record each
    name a Bead; when they do, it must be `bead_id`. A session whose kickoff
    authorized the whole change (`authorized_change`) holds every Bead of that
    change, the rule `bead_handoff_holds` applies.
    """
    state = canonical_repository_state(root)
    main = Path(state["main_checkout"])
    holds_change = False
    name = os.environ.get("NOGG_SESSION_NAME")
    if name:
        if not NAME_RE.fullmatch(name):
            return "the running session has an unreadable name"
        try:
            session = json.loads((main / cfg.get("session_state_dir", ".nogging/state/sessions")
                                  / f"{name}.json").read_text())
        except (OSError, ValueError):
            return f"the running session {name} has no readable record"
        if not isinstance(session, dict) or session.get("name") != name:
            return f"the running session {name} has no readable record"
        holds_change = bool(change and session.get("authorized_change") == change)
        assigned = session.get("bead_id")
        if assigned and assigned != bead_id and not holds_change:
            return f"this session is assigned {assigned}, not {bead_id}"
    records = Path(state["state_dir"]) / "worktrees"
    for path in sorted(records.glob("implementation--*.json")) if records.is_dir() else []:
        try:
            record = json.loads(path.read_text())
            if Path(record["path"]).resolve() != Path(state["checkout_root"]): continue
            owner = record["bead_id"]
        except (OSError, ValueError, KeyError, TypeError):
            continue
        if owner != bead_id and not holds_change:
            return f"this checkout is registered for {owner}, not {bead_id}"
    return None


def _write_task_tick_proof(root, proof):
    if not NAME_RE.fullmatch(proof["bead_id"]) or ".." in proof["bead_id"]:
        raise TaskTickRefusal("the Bead identifier cannot name a tick record")
    directory = _task_tick_state_dir(root)
    directory.mkdir(parents=True, exist_ok=True)
    os.chmod(directory, 0o700)
    target = directory / f"{proof['bead_id']}.json"
    tmp = directory / f".{proof['bead_id']}.{os.getpid()}.tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as fh:
        fh.write(json.dumps(proof, indent=2, sort_keys=True) + "\n")
    os.replace(tmp, target)


def _discard_task_tick_proof(root, bead_id):
    try:
        _task_tick_proof_path(root, bead_id).unlink()
    except (FileNotFoundError, RuntimeError):
        pass


def _tick_and_stage(root, cfg, bead_id, change, task, rel):
    """Generate, stage and record the tick; return the line to print."""
    facts = _task_file_facts(root, rel)
    path = root / rel
    state, expected = tick_task_bytes(facts["head"], task)
    if state in ("missing", "duplicate"):
        raise TaskTickRefusal(f"ambiguous or mismatched approved task {task}")
    try:
        info = os.lstat(path)
    except FileNotFoundError:
        raise TaskTickRefusal(f"{rel} is missing from the working tree") from None
    if Path(os.path.realpath(path)) != root / rel:
        raise TaskTickRefusal(f"{rel} resolves outside this checkout")
    if (info.st_mode & 0o170000) != 0o100000 or bool(info.st_mode & 0o100) != (facts["mode"] == "100755"):
        raise TaskTickRefusal(f"{rel} changed type or mode since HEAD")
    work = path.read_bytes()
    if state == "ticked":
        _discard_task_tick_proof(root, bead_id)
        if work != facts["head"] or (facts["index_mode"], facts["index_blob"]) != (facts["mode"], facts["old_blob"]):
            print(f"task-done: WARN {rel} has other uncommitted changes; they are not part of any tick",
                  file=sys.stderr)
        return f"task-done: {task} already ticked in {rel}"
    new_blob = _git_out(root, "hash-object", "--no-filters", "--stdin", binary=True, input=expected).decode().strip()
    if work not in (facts["head"], expected):
        raise TaskTickRefusal(f"{rel} has uncommitted changes other than the tick")
    if facts["index_mode"] != facts["mode"] or facts["index_blob"] not in (facts["old_blob"], new_blob):
        raise TaskTickRefusal(f"the index entry of {rel} differs from HEAD")
    binding = _assigned_bead_refusal(root, cfg, bead_id, change)
    if binding:
        raise TaskTickRefusal(binding)
    pending = work == expected
    if not pending:
        with open(path, "r+b") as fh:
            fh.write(expected); fh.truncate()
    staged = _git_out(root, "hash-object", "-w", "--no-filters", "--stdin", binary=True, input=expected).decode().strip()
    if staged != new_blob:
        raise TaskTickRefusal("the generated tick did not hash consistently")
    _git_out(root, "update-index", "--cacheinfo", f"{facts['mode']},{new_blob},{rel}")
    _write_task_tick_proof(root, {"version": TASK_TICK_PROOF_VERSION, "bead_id": bead_id, "change": change,
                                  "task": task, "path": rel, "checkout": str(root), "base": facts["base"],
                                  "mode": facts["mode"], "old_blob": facts["old_blob"], "new_blob": new_blob,
                                  "created_at": _now()})
    done = f"{task} already ticked in {rel}, not yet committed" if pending else f"ticked {task} in {rel}"
    return f"task-done: {done}; the tick is staged and verified: commit it unchanged with the Bead's last commit"


def task_tick_check(root, cfg):
    """`nogg task-tick-check`: the pre-commit hook's one OpenSpec exception.

    Exit 0 only when the staged OpenSpec delta is exactly the checkbox
    task-done generated and recorded for this checkout, its closed mapped Bead
    and the current HEAD; anything else exits 1 with the reason.
    """
    _TASK_TICK_HOOK_INDEX[0] = True
    try:
        _refuse_specialist_tick("task-tick-check")
        try:
            raw = _git_out(root, "diff", "--cached", "--no-ext-diff", "--name-status", "-z", "--no-renames", "HEAD")
        except TaskTickRefusal:
            raise TaskTickRefusal("there is no HEAD commit to compare the staged plan with") from None
        fields = raw.split("\0")
        staged = [(fields[i], fields[i + 1]) for i in range(0, len(fields) - 1, 2)]
        plan = [(status, path) for status, path in staged if path == "openspec" or path.startswith("openspec/")]
        unmerged = [e for e in _git_out(root, "ls-files", "-u", "-z").split("\0") if e]
        if unmerged:
            raise TaskTickRefusal("the index holds unresolved conflict entries")
        if not plan:
            return
        if len(plan) != 1 or plan[0][0] != "M":
            raise TaskTickRefusal("the staged OpenSpec change is more than one modified file: "
                                  + ", ".join(f"{s} {p}" for s, p in plan))
        rel = plan[0][1]
        proofs = []
        directory = _task_tick_state_dir(root)
        for path in sorted(directory.glob("*.json")) if directory.is_dir() else []:
            try:
                proof = json.loads(path.read_text())
            except (OSError, ValueError):
                continue
            if (isinstance(proof, dict) and proof.get("path") == rel and proof.get("checkout") == str(root)
                    and path.name == f"{proof.get('bead_id')}.json"):
                proofs.append(proof)
        if len(proofs) != 1:
            raise TaskTickRefusal(f"no single task-done tick is recorded for {rel} in this checkout; "
                                  "run `./scripts/nogg task-done <id>` after `bd close`")
        proof = proofs[0]
        if proof.get("version") != TASK_TICK_PROOF_VERSION:
            raise TaskTickRefusal("the recorded tick has an unsupported format; run task-done again")
        facts = _task_file_facts(root, rel)
        if facts["base"] != proof.get("base"):
            raise TaskTickRefusal("HEAD moved since task-done recorded the tick; run task-done again")
        if (facts["old_blob"], facts["mode"]) != (proof.get("old_blob"), proof.get("mode")):
            raise TaskTickRefusal(f"{rel} at HEAD is not the file task-done ticked")
        if (facts["index_mode"], facts["index_blob"]) != (facts["mode"], proof.get("new_blob")):
            raise TaskTickRefusal(f"the staged {rel} is not the exact tick task-done generated")
        state, expected = tick_task_bytes(facts["head"], str(proof.get("task")))
        if state != "unticked" or _git_out(root, "hash-object", "--no-filters", "--stdin", binary=True,
                                           input=expected).decode().strip() != proof.get("new_blob"):
            raise TaskTickRefusal(f"the staged {rel} is not the mechanical tick of {proof.get('task')}")
        try:
            change, task, entry = _bead_mapping_for_tick(root, cfg, proof["bead_id"])
        except (RuntimeError, OSError, subprocess.SubprocessError) as exc:
            raise TaskTickRefusal(f"the Bead cannot be confirmed: {exc}") from exc
        if (change, task) != (proof.get("change"), proof.get("task")) or \
                entry["file"].relative_to(root).as_posix() != rel:
            raise TaskTickRefusal(f"{proof['bead_id']} no longer maps to {proof.get('task')} in {rel}")
        binding = _assigned_bead_refusal(root, cfg, proof["bead_id"], change)
        if binding:
            raise TaskTickRefusal(binding)
    except TaskTickRefusal as exc:
        print(f"task-tick-check: refused: {exc}; nothing was committed and the index is untouched", file=sys.stderr)
        sys.exit(1)
    print(f"task-tick-check: {rel} carries only the verified task-done tick of {task} ({proof['bead_id']})",
          file=sys.stderr)
