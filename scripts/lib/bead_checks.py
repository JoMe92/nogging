"""The check view of `nogg bead checks` (agent-work-context design Decision 7).

Three blocks, kept apart: **technical** (per `nogg test` stage, the newest run for the Bead read
against the Bead's current worktree state: `proven`, `stale`, `failed`, `missing` or `unknown`),
**hand-off** (branch, committed, pushed, pull request, CI) and the **human decision** (the
ticket's accept or reject and the change's acceptance signature, read only). Diagnostics: the time
since the claim, the Bead's tokens and "repeated failure".

Pure: every fact is passed in (`Facts`), the content comparison between two states included
(`differ`, scripts/lib/testing_state.py in production). Only a run record proves a stage; a note's
text is never read for proof. The same reason strings reach `nogg api` and the Console ticket.
"""
from __future__ import annotations

import datetime as dt
import re
from dataclasses import dataclass, field
from typing import Any, Callable

from testing_state import UNKNOWN, doc_only

SCHEMA_VERSION = 1
REQUIRED_STAGES = ("changed", "commit")      # the stages the test policy has a Lead run locally
STAGES = ("changed", "commit", "bead", "full")
STATUSES = ("proven", "stale", "failed", "missing", "unknown")
EVIDENCE = ("passed", "failed")               # a skipped or refused run proves nothing
REPEAT_RUNS = 3
FILES_NAMED = 10
SCENARIOS_KEPT = 40
PR_DONE = ("merged",)
CHECKLIST_NOTE = ("A passing stage proves that its suites ran, not that each scenario below has a test; "
                  "a note in the Bead never proves a criterion.")
QUOTED_RE = re.compile(r"\"([^\"\n]{3,160})\"")
FIELD_RE = re.compile(r"^\s*(Tests|Check):\s*(.*)$")
STAGE_NAMED_RE = re.compile(r"\bnogg test (bead|full)\b")


@dataclass
class Handoff:
    """The Git and pull request facts of the Bead's work. None means not known."""
    branch: str | None = None
    head: str | None = None
    committed: bool | None = None       # no uncommitted change and no untracked file
    pushed: bool | None = None          # the head is on the branch's remote
    pr: dict | None = None              # {number, state, ci} as `nogg api` reports it
    restricted: bool = False            # the holding session cannot push
    source: str = "no worktree recorded"


@dataclass
class Decision:
    """The human decision, as read: the ticket that links the Bead's change and its newest
    verdict, and the change's newest acceptance report."""
    change: str | None = None
    ticket: str | None = None
    verdict: str | None = None          # accepted | rejected | None
    verdict_at: str | None = None
    report: str | None = None
    signed: bool | None = None
    ticket_read: bool = True            # False where the caller did not look the ticket up


@dataclass
class Facts:
    bead_id: str
    runs: list = field(default_factory=list)        # validated `nogg test` records, oldest first
    current: Any = UNKNOWN                           # the Bead's worktree state, or "unknown"
    current_source: str = "no worktree recorded"
    checkout: str | None = None                      # the checkout's path, for the terminal only
    differ: Callable[[Any, Any], list | None] = lambda then, now: None
    task_text: str | None = None                     # the task line with its continuation lines
    issue: dict | None = None                        # the `bd show` record: only its claim time is read
    claimed_at: str | None = None
    tokens: dict | None = None                       # {"total": n, "output": n} or None
    tokens_note: str | None = None
    handoff: Handoff = field(default_factory=Handoff)
    decision: Decision = field(default_factory=Decision)
    now: dt.datetime = field(default_factory=lambda: dt.datetime.now(dt.timezone.utc))


# ---- the task line ------------------------------------------------------------------------

def task_fields(task_text: str | None) -> dict[str, str]:
    """The `Tests:` and `Check:` fields of a task block, as their text."""
    found: dict[str, str] = {}
    for line in (task_text or "").splitlines():
        match = FIELD_RE.match(line)
        if match:
            found[match.group(1)] = match.group(2).strip()
    return found


def scenarios(tests_text: str | None) -> list[str]:
    """The reviewer's checklist: the quoted scenario names of `Tests:`, else its items."""
    if not tests_text:
        return []
    named = list(dict.fromkeys(QUOTED_RE.findall(tests_text)))
    if not named:
        named = [item.strip() for item in re.split(r";\s*", tests_text) if item.strip()]
    return named[:SCENARIOS_KEPT]


def required_stages(check_text: str | None) -> list[str]:
    """`changed` and `commit` always; `bead` or `full` when the task's `Check:` names them."""
    named = set(STAGE_NAMED_RE.findall(check_text or ""))
    return [stage for stage in STAGES if stage in REQUIRED_STAGES or stage in named]


# ---- technical ----------------------------------------------------------------------------

def _names(files: list[str]) -> str:
    shown = ", ".join(files[:FILES_NAMED])
    return shown + (f" and {len(files) - FILES_NAMED} more" if len(files) > FILES_NAMED else "")


def repeated_failure(runs: list[dict]) -> dict | None:
    """`{runs, tests, exit}` when the last REPEAT_RUNS runs of one stage all failed on the same
    tests, or with the same exit code when they name none; else None."""
    last = runs[-REPEAT_RUNS:]
    if len(last) < REPEAT_RUNS or any(run.get("status") != "failed" for run in last):
        return None
    names = {tuple(sorted(run.get("failed_names") or [])) for run in last}
    if len(names) == 1 and next(iter(names)):
        return {"runs": REPEAT_RUNS, "tests": list(next(iter(names))), "exit": None}
    codes = {run.get("exit") for run in last}
    if names == {()} and len(codes) == 1:
        return {"runs": REPEAT_RUNS, "tests": [], "exit": next(iter(codes))}
    return None


def _repeat_text(repeat: dict) -> str:
    if repeat["tests"]:
        return f"repeated failure: the last {repeat['runs']} runs failed on {_names(repeat['tests'])}"
    return f"repeated failure: the last {repeat['runs']} runs failed with exit {repeat['exit']}"


def stage_check(stage: str, runs: list[dict], facts: Facts, required: bool) -> dict:
    """One stage's check from its runs for the Bead, oldest first."""
    evidence = [run for run in runs if run.get("status") in EVIDENCE]
    entry: dict[str, Any] = {"stage": stage, "required": required, "status": "missing", "reason": "",
                             "run": None, "changed_files": [], "repeated_failure": repeated_failure(evidence)}
    if not evidence:
        entry["reason"] = f"no passing or failing nogg test {stage} run is recorded for {facts.bead_id}"
        if runs:
            entry["reason"] += f"; the newest run was {runs[-1].get('status')}"
        return entry
    run = evidence[-1]
    entry["run"] = {key: run.get(key) for key in ("id", "at", "status", "exit", "head", "branch", "session")}
    when = f"at {run.get('at')}"
    if run["status"] == "failed":
        failing = run.get("failed_names") or []
        entry["status"] = "failed"
        entry["reason"] = f"failed {when} (exit {run.get('exit')})" + (f" on {_names(failing)}" if failing else "")
    else:
        entry.update(_pass_check(run, facts, when))
    if entry["repeated_failure"]:
        entry["reason"] += "; " + _repeat_text(entry["repeated_failure"])
    return entry


def _pass_check(run: dict, facts: Facts, when: str) -> dict:
    state = run.get("state")
    if not isinstance(state, dict):
        return {"status": "unknown", "reason": f"passed {when}, but the run recorded no worktree state to compare"}
    if not isinstance(facts.current, dict):
        return {"status": "unknown", "reason": f"passed {when}, but the Bead's current worktree state cannot be read "
                                               f"({facts.current_source})"}
    changed = facts.differ(state, facts.current)
    if changed is None:
        return {"status": "unknown", "reason": f"passed {when}, but its state cannot be compared with the current one "
                                               "(another repository, or too many changed paths)"}
    relevant = [path for path in changed if not doc_only(path)]
    if not changed:
        return {"status": "proven", "reason": f"passed {when} on the current state"}
    if not relevant:
        return {"status": "proven", "reason": f"passed {when}; since then only docs or Markdown changed ({_names(changed)})"}
    return {"status": "stale", "changed_files": relevant,
            "reason": f"passed {when}, then {len(relevant)} relevant file(s) changed: {_names(relevant)}"}


def technical(facts: Facts, fields: dict[str, str]) -> dict:
    mine = [run for run in facts.runs if isinstance(run, dict) and run.get("bead") == facts.bead_id]
    required = required_stages(fields.get("Check"))
    stages = []
    for stage in STAGES:
        runs = [run for run in mine if run.get("stage") == stage]
        if stage in required or runs:
            stages.append(stage_check(stage, runs, facts, stage in required))
    return {"current": _current_view(facts), "stages": stages, "scenarios": scenarios(fields.get("Tests")),
            "note": CHECKLIST_NOTE}


def _current_view(facts: Facts) -> dict:
    state = facts.current
    if not isinstance(state, dict):
        return {"source": facts.current_source, "checkout": facts.checkout, "head": None, "paths_changed": None}
    paths = state.get("paths")
    return {"source": facts.current_source, "checkout": facts.checkout, "head": state.get("head"),
            "paths_changed": len(paths) if isinstance(paths, dict) else None}


# ---- hand-off and decision ----------------------------------------------------------------

def handoff_block(h: Handoff) -> dict:
    """The hand-off state and whether it is complete, with one reason."""
    pr = h.pr if isinstance(h.pr, dict) and isinstance(h.pr.get("number"), int) else None
    ci = pr.get("ci") if pr else None
    block = {"branch": h.branch, "head": h.head, "committed": h.committed, "pushed": h.pushed,
             "pull_request": {"number": pr["number"], "state": pr.get("state") or UNKNOWN} if pr else None,
             "ci": ci, "restricted": h.restricted, "source": h.source, "complete": False}
    ci_text = {"passing": "CI passing", "none": "no CI checks", "failing": "CI failing", "pending": "CI running"}
    if not h.branch:
        block["reason"] = f"no branch is known for the Bead ({h.source})"
    elif h.committed is None:
        block["reason"] = f"branch {h.branch}: whether everything is committed is not known ({h.source})"
    elif not h.committed:
        block["reason"] = f"branch {h.branch} has uncommitted changes"
    elif pr and h.pushed is not False:   # an unpushed head is in no pull request, whatever the notes name
        state, number = pr.get("state"), pr["number"]
        if state in PR_DONE:
            block.update(complete=True, reason=f"pull request #{number} merged")
        elif state in ("open", "draft"):
            block.update(complete=state == "open" and ci in ("passing", "none"),
                         reason=f"pull request #{number} {state}, {ci_text.get(ci, 'CI state unknown')}")
        elif state == "closed":
            block["reason"] = f"pull request #{number} closed without a merge"
        else:
            block["reason"] = f"pull request #{number}, its state unknown (GitHub did not answer)"
    elif h.restricted and not h.pushed:
        block.update(complete=True, reason="committed, not pushed (a restricted session cannot push: complete)")
    elif h.pushed is None:
        block["reason"] = "committed; whether it is pushed is not known"
    elif not h.pushed:
        block["reason"] = "committed, not pushed" + (f"; pull request #{pr['number']} cannot hold this head" if pr else "")
    else:
        block["reason"] = "committed and pushed, no pull request known"
    return block


def decision_block(d: Decision) -> dict:
    """The human decision as read. Nothing here decides or writes it."""
    if not d.ticket_read:
        ticket = "the ticket's verdict is not read here (nogg bead checks reads it)"
    elif d.ticket is None:
        ticket = f"no ticket links change {d.change}" if d.change else "the Bead maps to no change"
    elif d.verdict in ("accepted", "rejected"):
        ticket = f"ticket {d.ticket}: {d.verdict}" + (f" at {d.verdict_at}" if d.verdict_at else "")
    else:
        ticket = f"ticket {d.ticket}: no verdict yet"
    if d.report is None:
        acceptance = f"no acceptance report for change {d.change}" if d.change else "no acceptance report"
    else:
        acceptance = f"{d.report}: {'signed' if d.signed else 'not signed'}"
    return {"change": d.change, "ticket": d.ticket,
            "verdict": d.verdict if d.verdict in ("accepted", "rejected") else None, "verdict_at": d.verdict_at,
            "acceptance_report": d.report, "acceptance_signed": bool(d.signed) if d.report else None,
            "reason": f"{ticket}; {acceptance}", "read_only": True}


# ---- diagnostics and the whole view -------------------------------------------------------

def _parse(value: Any) -> dt.datetime | None:
    try:
        moment = dt.datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return moment if moment.tzinfo else moment.replace(tzinfo=dt.timezone.utc)


def duration(seconds: float) -> str:
    minutes = int(seconds // 60)
    if minutes < 60:
        return f"{minutes} min"
    hours, minutes = divmod(minutes, 60)
    return f"{hours} h {minutes} min" if hours < 48 else f"{hours // 24} d {hours % 24} h"


def diagnostics(facts: Facts, stages: list[dict]) -> dict:
    """Time since the claim (the Bead's `started_at`), its tokens, and the repeated failures."""
    raw = facts.claimed_at or (facts.issue.get("started_at") if isinstance(facts.issue, dict) else None)
    claimed = _parse(raw) if raw else None
    since = max(0, int((facts.now - claimed).total_seconds())) if claimed else None
    return {"claimed_at": str(raw) if claimed else None, "since_claim_seconds": since,
            "since_claim": duration(since) if since is not None else None,
            "tokens": facts.tokens, "tokens_note": None if facts.tokens else (facts.tokens_note or "no token record"),
            "repeated_failures": [stage["stage"] for stage in stages if stage["repeated_failure"]]}


def build(facts: Facts) -> dict:
    """The check view of one Bead (schema_version 1)."""
    fields = task_fields(facts.task_text)
    tech = technical(facts, fields)
    return {"schema_version": SCHEMA_VERSION, "bead_id": facts.bead_id, "technical": tech,
            "handoff": handoff_block(facts.handoff), "decision": decision_block(facts.decision),
            "diagnostics": diagnostics(facts, tech["stages"])}


def summary_lines(view: dict) -> list[str]:
    """The short form for the brief's section 9 and the Console: one line per stage, then the
    hand-off and the human decision."""
    lines = [f"nogg test {stage['stage']}: {stage['status']}, {stage['reason']}" for stage in view["technical"]["stages"]]
    lines.append(f"Hand-off: {'complete' if view['handoff']['complete'] else 'incomplete'}, {view['handoff']['reason']}")
    lines.append(f"Human decision (read only): {view['decision']['reason']}")
    return lines


def render_text(view: dict) -> str:
    tech, hand, diag = view["technical"], view["handoff"], view["diagnostics"]
    current = tech["current"]
    out = [f"Checks for {view['bead_id']} (nogg bead checks; read-only)", "",
           "Technical (only a nogg test run proves a stage):"]
    head = f"head {current['head'][:12]}" if current["head"] else "state unknown"
    changed = f", {current['paths_changed']} path(s) differ from the head" if current["paths_changed"] else ""
    where = f" ({current['checkout']})" if current["checkout"] else ""
    out.append(f"  current worktree: {current['source']}{where}, {head}{changed}")
    for stage in tech["stages"]:
        mark = "" if stage["required"] else " (not required locally)"
        out.append(f"  {stage['stage']:<8} {stage['status']:<8} {stage['reason']}{mark}")
    if tech["scenarios"]:
        out.append("  Scenarios for the reviewer:")
        out += [f"    [ ] {name}" for name in tech["scenarios"]]
    out.append(f"  {tech['note']}")
    out += ["", f"Hand-off: {'complete' if hand['complete'] else 'incomplete'}, {hand['reason']}"]
    pr = hand["pull_request"]
    pr_text = f"#{pr['number']} {pr['state']}" if pr else "none"
    yes_no = {True: "yes", False: "no", None: "unknown"}
    out.append(f"  branch {hand['branch'] or '(none)'}, committed {yes_no[hand['committed']]}, "
               f"pushed {yes_no[hand['pushed']]}, pull request {pr_text}, CI {hand['ci'] or '-'}")
    late = view.get("late_commits")   # `nogg bead checks` adds it (Decision 9); the ticket API does not
    if isinstance(late, dict):
        out.append(f"  Late commits: {late.get('reason')}")
        out += [f"    {text}" for text in late.get("flagged") or []]
    out += ["", f"Human decision (read only): {view['decision']['reason']}", ""]
    since = f"claimed {diag['since_claim']} ago ({diag['claimed_at']})" if diag["since_claim"] else "claim time unknown"
    tokens = diag["tokens"]
    spent = (f"{tokens.get('total'):,} tokens" + (f" ({tokens['output']:,} output)" if tokens.get("output") is not None else "")
             if tokens and tokens.get("total") is not None else f"tokens unknown ({diag['tokens_note']})")
    out.append(f"Diagnostics: {since}; {spent}")
    if diag["repeated_failures"]:
        out.append("  repeated failure on: " + ", ".join(diag["repeated_failures"]))
    return "\n".join(out)
