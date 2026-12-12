"""The hand-off note of `nogg bead handoff` (agent-work-context design Decision 9).

A hand-off lets another runtime continue a Bead without moving a transcript. It is one prose note
appended to the Bead, headed `handoff:` and followed by six lines with fixed openers: the owner
(session, runtime, host), the Git reference (branch, head, pushed or not), the open criteria (from
the check view of Decision 7), the evidence (passing runs with the state they tested), the failed
attempts (failing runs since the claim and blocking discoveries) and the next step. It is prose,
never serialized data, and the brief's section 8 shows the newest one (scripts/lib/bead_context.py
reads it to the next blank line, and takes the next step from its `next step:` line).

Pure: the check view, the run records, the holding session's record and the notes are passed in.
"""
from __future__ import annotations

import datetime as dt
import json
import re

HEAD = "handoff:"
OPENERS = ("owner:", "git reference:", "open criteria:", "evidence:", "failed attempts:", "next step:")
STAGES = ("changed", "commit", "bead", "full")
LINE_LIMIT = 700           # characters after an opener; the note stays readable in `bd show`
NEXT_LIMIT = 400
FAILED_KEPT = 4
DISCOVERIES_KEPT = 3
DISCOVERY_CHARS = 200
NAMES_KEPT = 5
HANDOFF_LINE_RE = re.compile(r"^\s*handoff:\s*(.*)$", re.I)
AT_RE = re.compile(r"\bat (\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})?)")
# A line of the block that another reader would take for a different marker: bead_context's
# `next(?: step)?:` anywhere, and `progress:` or `handoff:` at the start of a line.
FOREIGN_NEXT_RE = re.compile(r"\b(next(?:\s+step)?)\s*:", re.I)
BLOCKING_RE = re.compile(r"(?<!non-)\bblocking\b", re.I)
DISCOVERY_RE = re.compile(r"\bdiscover(?:y|ies)\b", re.I)


class Refused(ValueError):
    """The hand-off cannot be written as asked; the message says why."""


def clean(text: str, limit: int = LINE_LIMIT) -> str:
    """One prose line: whitespace collapsed, no marker another reader would split on, capped."""
    value = re.sub(r"\s+", " ", str(text or "")).strip()
    value = FOREIGN_NEXT_RE.sub(lambda match: match.group(1) + " -", value)
    return value if len(value) <= limit else value[: limit - 1].rstrip() + "…"


def next_text(value: str | None) -> str | None:
    """The `--next` text as one prose line, or None when none was given."""
    if value is None:
        return None
    text = re.sub(r"\s+", " ", value).strip()
    if not text:
        raise Refused("--next is empty; give the next step in words, or leave --next out")
    if len(text) > NEXT_LIMIT:
        raise Refused(f"--next is {len(text)} characters; keep it to {NEXT_LIMIT}")
    try:
        parsed = json.loads(text)
    except ValueError:
        parsed = None
    if isinstance(parsed, (dict, list)):
        raise Refused("--next is serialized data; write the next step as a sentence")
    return text


def _names(items: list[str]) -> str:
    shown = ", ".join(items[:NAMES_KEPT])
    return shown + (f" and {len(items) - NAMES_KEPT} more" if len(items) > NAMES_KEPT else "")


def _parse(value) -> dt.datetime | None:
    try:
        moment = dt.datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return moment if moment.tzinfo else moment.replace(tzinfo=dt.timezone.utc)


# ---- the six lines ------------------------------------------------------------------------

def owner_line(holder: dict | None, by: str) -> str:
    """Who holds the Bead: the holding session's record, or nobody when none is recorded."""
    if not holder:
        return f"no session record holds the Bead; written by {by}"
    name, runtime, host = holder.get("name"), holder.get("agent") or "an unknown runtime", holder.get("host")
    state = holder.get("state")
    where = f" on host {host}" if host else ""
    ended = f" ({state})" if state and state not in ("starting", "running", "idle") else ""
    return f"session {name}{ended}, runtime {runtime}{where}; written by {by}"


def git_line(handoff: dict) -> str:
    """The branch, the head and whether it is pushed, from the check view's hand-off block."""
    branch, head = handoff.get("branch"), handoff.get("head")
    if not branch:
        return f"no branch is known ({handoff.get('source') or 'no worktree recorded'})"
    pushed = {True: "pushed", False: "not pushed", None: "push state unknown"}[handoff.get("pushed")]
    parts = [f"branch {branch}", f"head {head[:12]}" if head else "head unknown", pushed]
    if handoff.get("committed") is False:
        parts.append("with uncommitted changes")
    pr = handoff.get("pull_request")
    if pr:
        parts.append(f"pull request #{pr['number']} {pr.get('state')}")
    return ", ".join(parts)


def open_criteria(view: dict) -> list[str]:
    """What is not yet done: each required stage that is not proven, then an incomplete hand-off."""
    found = []
    for stage in view["technical"]["stages"]:
        if stage.get("required") and stage.get("status") != "proven":
            found.append(f"nogg test {stage['stage']} {stage['status']} ({stage.get('reason')})")
    handoff = view["handoff"]
    if not handoff.get("complete"):
        found.append(f"hand-off incomplete ({handoff.get('reason')})")
    return found


def _state_text(run: dict) -> str:
    state = run.get("state")
    if not isinstance(state, dict) or "head" not in state:
        head = run.get("head")
        return f"on head {head[:12]}, worktree state not recorded" if head else "worktree state not recorded"
    paths = state.get("paths")
    dirty = (f" with {len(paths)} uncommitted or untracked path(s)" if paths
             else " clean" if isinstance(paths, dict) else " with changes beyond the head")
    return f"on head {state['head'][:12]}{dirty}"


def evidence(runs: list[dict], bead_id: str) -> list[str]:
    """The newest passing run of each stage, with the worktree state it tested."""
    found = []
    for stage in STAGES:
        passed = [run for run in runs if run.get("bead") == bead_id and run.get("stage") == stage
                  and run.get("status") == "passed"]
        if passed:
            run = passed[-1]
            found.append(f"nogg test {stage} passed at {run.get('at')} {_state_text(run)}")
    return found


def failed_attempts(runs: list[dict], bead_id: str, claimed_at, notes: str) -> list[str]:
    """Failing runs since the claim (all of them when the claim time is unknown), newest first,
    then the blocking discoveries recorded in the notes."""
    since = _parse(claimed_at) if claimed_at else None
    failed = []
    for run in reversed(runs):
        if run.get("bead") != bead_id or run.get("status") != "failed":
            continue
        at = _parse(run.get("at"))
        if since and at and at < since:
            continue
        names = run.get("failed_names") or []
        failed.append(f"nogg test {run.get('stage')} failed at {run.get('at')} (exit {run.get('exit')})"
                      + (f" on {_names(names)}" if names else ""))
    found = failed[:FAILED_KEPT]
    if len(failed) > FAILED_KEPT:
        found.append(f"{len(failed) - FAILED_KEPT} earlier failing run(s)")
    blocking = [line.strip() for line in reversed(str(notes or "").splitlines())
                if DISCOVERY_RE.search(line) and BLOCKING_RE.search(line)]
    for line in blocking[:DISCOVERIES_KEPT]:
        text = line if len(line) <= DISCOVERY_CHARS else line[: DISCOVERY_CHARS - 1].rstrip() + "…"
        found.append(f"blocking discovery: {text}")
    return found


def derived_next(view: dict, bead_id: str) -> str:
    """A next step from the check view when the writer gave none."""
    for stage in view["technical"]["stages"]:
        if not stage.get("required") or stage.get("status") == "proven":
            continue
        if stage["status"] == "failed":
            return f"make the failing nogg test {stage['stage']} pass, then run it again on the current state"
        return f"run nogg test {stage['stage']} on the current state"
    if not view["handoff"].get("complete"):
        return f"finish the hand-off: {view['handoff'].get('reason')}"
    return f"nothing is open; go through the reviewer's checklist in nogg bead checks {bead_id} and close the Bead"


# ---- the note -----------------------------------------------------------------------------

def compose(*, bead_id: str, at: str, by: str, holder: dict | None, view: dict, runs: list[dict],
            claimed_at=None, notes: str = "", next_step: str | None = None) -> str:
    """The hand-off note: a `handoff:` head line and the six lines, as prose."""
    step = next_text(next_step)
    opened = open_criteria(view)
    proofs = evidence(runs, bead_id)
    failures = failed_attempts(runs, bead_id, claimed_at, notes)
    values = (
        owner_line(holder, by),
        git_line(view["handoff"]),
        "; ".join(opened) if opened else "none; every required stage is proven and the hand-off is complete",
        "; ".join(proofs) if proofs else f"no passing nogg test run is recorded for {bead_id}",
        "; ".join(failures) if failures else "none recorded since the claim",
    )
    lines = [f"{HEAD} {bead_id} at {at} by {clean(by, 200)}"]
    lines += [f"{opener} {clean(value)}" for opener, value in zip(OPENERS[:-1], values)]
    lines.append(f"next step: {step or clean(derived_next(view, bead_id), NEXT_LIMIT)}")
    return "\n".join(lines)


def newest_handoff_at(notes: str) -> dt.datetime | None:
    """The time on the newest `handoff:` head line in the notes, or None when there is none or
    it carries no readable time."""
    for line in reversed(str(notes or "").splitlines()):
        match = HANDOFF_LINE_RE.match(line)
        if match:
            found = AT_RE.search(match.group(1))
            return _parse(found.group(1)) if found else None
    return None


# ---- a late commit from an earlier holder -------------------------------------------------

INTEGRATION_BRANCHES = ("develop", "main")
LOG_FORMAT = "%H%x09%S%x09%cI%x09%s"


def late_commit_args(bead_id: str, since: dt.datetime, holder_branch: str) -> list[str]:
    """The read-only `git log` argv that lists the commits carrying the Bead's token made after
    `since` on a local or remote branch the holder's branch does not contain. Stashes, tags and
    other refs are not branches and are never read."""
    return ["log", "--branches", "--remotes", "--source", f"--since={since.isoformat()}",
            "--fixed-strings", f"--grep=[{bead_id}]", f"--format={LOG_FORMAT}",
            "--not", f"--glob=refs/heads/{holder_branch}", f"--glob=refs/remotes/*/{holder_branch}"]


def _branch(source: str, remotes: tuple[str, ...]) -> str:
    name = source
    for prefix in ("refs/heads/", "refs/remotes/"):
        if name.startswith(prefix):
            name = name[len(prefix):]
    for remote in remotes:
        if name.startswith(remote + "/"):
            return name[len(remote) + 1:]
    return name


def late_commits(log_text: str, holder_branch: str, since: dt.datetime,
                 remotes: tuple[str, ...] = ("origin",)) -> list[dict]:
    """The late commits in the output of `late_commit_args`, newest first: each made after the
    newest hand-off on a branch other than the holder's. An integration branch (`develop`,
    `main`) holds merged work, not an earlier holder's late write, and is left out."""
    found, seen = [], set()
    for line in str(log_text or "").splitlines():
        parts = line.split("\t", 3)
        if len(parts) != 4 or parts[0] in seen:
            continue
        sha, source, at, subject = parts
        branch, moment = _branch(source, remotes), _parse(at)
        if branch == holder_branch or branch in INTEGRATION_BRANCHES or not moment or moment <= since:
            continue
        seen.add(sha)
        found.append({"commit": sha, "branch": branch, "at": at, "subject": subject})
    return found


def late_commit_text(commit: dict, since: dt.datetime) -> str:
    """The flag as `nogg bead checks` prints it, both times in one ISO form."""
    moment = _parse(commit["at"])
    at = moment.isoformat() if moment else commit["at"]
    return (f"late commit from an earlier holder: {commit['commit'][:12]} on {commit['branch']} "
            f"at {at}, after the newest hand-off at {since.isoformat()}")
