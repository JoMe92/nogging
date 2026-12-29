"""Local chat preference and a fail-closed decision for one host-owned worker.

The orchestrator supplies facts from the active host and performs the native
action. Nogging never signs into a host or controls a process here.
"""
import hashlib
import json
import os
from pathlib import Path
import sys


MODES = {
    "ask": "On the first suitable task offer automatic coordination, on request, or later. Save only an explicit choice.",
    "auto": "Briefly explain why and coordinate suitable work without asking again.",
    "manual": "Coordinate only on request. Do not propose the workflow again.",
}


def preference(directory, action, write):
    path = directory / "preference.json"
    if action == "reset":
        path.unlink(missing_ok=True)
        return "ask"
    if action in ("auto", "manual"):
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        write(path, action)
        return action
    try:
        mode = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return "ask"
    except ValueError:
        mode = None
    if mode not in ("auto", "manual"):
        raise RuntimeError("workflow: invalid local choice. Ask before using 'workflow reset'.")
    return mode


# Every positive fact must have been checked. Missing observations, including
# facts unavailable in an older host, keep the target reachable.
REQUIRED = ("owned", "permitted", "recorded", "idle", "unblocked", "queue_empty",
            "children_done", "background_done", "unscheduled", "unpinned", "untouched", "safe_effects")
IDENTITY = ("project", "delegation", "target", "run")


def worker_action(facts):
    if not isinstance(facts, dict):
        return "keep", "missing worker facts"
    roles = ("lead", "worker", "reviewer", "specialist")
    if facts.get("host") == "t3":
        roles += ("implementation", "review")
    if facts.get("role") not in roles:
        return "keep", "only temporary workers qualify"
    for field in IDENTITY:
        if not isinstance(facts.get(field), str) or not facts[field].strip():
            return "keep", f"missing {field}"
    observed = facts.get("observed")
    if not isinstance(observed, dict) or any(observed.get(k) != facts[k] for k in (*IDENTITY, "role")):
        return "keep", "current host identity differs from the original assignment"
    for field in REQUIRED:
        if facts.get(field) is not True:
            return "keep", f"unconfirmed {field}"
    host, state, result = (facts.get(k) for k in ("host", "state", "result"))
    if result == "integrated":
        if not all(facts.get(k) is True for k in ("reviewed", "green", "merged")):
            return "keep", "integration unverified"
    elif result == "review":
        if (host == "t3" and state == "active" and facts.get("resumable") is True
                and facts.get("open_pr") is True and facts.get("merged") is False):
            return "settle", "return recorded, review or CI pending"
        return "keep", "keep available for follow-up"
    elif result != "no-code" or facts.get("code_free") is not True or facts.get("findings_recorded") is not True:
        return "keep", "no final hand-off"
    if host == "t3" and state in ("active", "settled"):
        return "archive", "final hand-off"
    if host == "herdr" and state == "exited" and facts.get("dedicated") is True and facts.get("empty") is True:
        return "close", "dedicated pane empty after exit"
    return "keep", "host or target state does not support safe cleanup"


def worker_decision(directory, facts):
    action, reason = worker_action(facts)
    if action == "keep":
        return {"action": action, "reason": reason}
    # Claim once across concurrent deliveries and linked worktrees. Never store
    # thread contents or handles. A failed native call needs human reconciliation.
    key = [facts[k] for k in ("host", *IDENTITY)] + [action]
    receipt = hashlib.sha256(json.dumps(key).encode()).hexdigest()
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    try:
        (directory / receipt).touch(mode=0o600, exist_ok=False)
    except FileExistsError:
        return {"action": "keep", "reason": "action already issued for this run"}
    return {"action": action, "target": facts["target"], "reason": reason}


def command(args, state, write):
    # The Git common dir is shared by worktrees but never populated by checkout.
    directory = Path(state["common_dir"]) / "nogging-workflow" / str(os.getuid())
    if args.action == "worker":
        try:
            facts = json.load(sys.stdin)
        except ValueError:
            raise RuntimeError("workflow worker: expected one JSON object on stdin. Leave the worker visible.") from None
        print(json.dumps(worker_decision(directory, facts)))
        return
    mode = preference(directory, args.action, write)
    installed = Path(state["checkout_root"]) / "docs/nogging/project-chat.md"
    guide = "docs/nogging/project-chat.md" if installed.is_file() else "docs/project-chat.md"
    if args.json:
        print(json.dumps({"mode": mode, "guide": guide}))
    else:
        print(f"{mode} — {MODES[mode]}\nSkills are optional. Implementation needs its own authorization. See {guide}.")
