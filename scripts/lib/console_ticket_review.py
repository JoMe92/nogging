"""`nogg ticket accept` and `nogg ticket reject` (console-board-actions design Decisions 5 and 7).

Pure decisions with every fact and effect passed in: the Beads of one read (`bd list --status all`,
the same answer `nogg api` derives its stages from), the session records, how the call was let
through (`operator` or `grant`), the browser session's hash from the grant, the clock, and three
Beads writes: a note, the review record and closing the ticket. The module has no dependency on
scripts/nogg; `scripts/nogg` holds only the wiring.

A verdict is the Product Owner's view of a ticket's result. It is never the signed acceptance of a
change: neither verb runs `git`, and neither reads or writes `docs/acceptance/`. A review record
names how the act was given (`console` or `operator`), never a person.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
import json
import os
import re
import stat as stat_module
import unicodedata
from typing import Any, Callable

import console_api_tickets as tickets
from console_ticket_board import check_key, checked_write, private_body_file
from console_ticket_grants import BEAD_ID, GateRefused

NOTE_MAX_BYTES = 4096
REVIEW_STAGES = ("review", "rejected")
REJECT_STAGES = ("review",)
ACCEPT_REASON = "accepted"
SESSION_HASH = re.compile(r"^[0-9a-f]{16}$")
PLAN_COMMIT = re.compile(r"^[0-9a-f]{7,64}$")
BY = {"grant": "console", "operator": "operator"}
# Line and paragraph separators break a line as a line feed does.
_BREAKS = {"\u2028", "\u2029", "\u0085"}


class Refused(GateRefused):
    """A refusal of accept or reject with an error code of design Decision 11."""


@dataclass(frozen=True)
class ReviewFacts:
    ticket: str
    beads: list                       # `bd list --status all --limit 0 --json`
    records: list                     # this checkout's session records
    via: str                          # `operator` or `grant`
    now: datetime
    session_hash: str | None = None   # the browser session's hash, from the grant
    key: str | None = None            # a reject's idempotency key: the Console's, or the operator's --key


@dataclass(frozen=True)
class ReviewEffects:
    note: Callable[[str], None]                 # append one note to the ticket
    record: Callable[[list], None]              # set the ticket's `nogg_review` to these rounds
    close: Callable[[str], None] = field(default=lambda reason: None)   # close the ticket only


def bd_effects(ticket: str, actor: list[str], run: Callable[[list[str]], Any],
               tmpdir: str | None = None) -> ReviewEffects:
    """The three Beads writes of a verdict through `run(argv)` (one `bd` call, a
    CompletedProcess-like answer). The note, which can hold the Product Owner's text, reaches
    `bd` only through a private `0600` file (`bd note <id> --file <f>`), never as an argument, so
    no process list shows it (design Decision 2). A failed write answers a fixed message."""
    def note(text: str) -> None:
        with private_body_file(text, tmpdir) as path:
            checked_write(run, ["note", ticket, "--file", path, *actor])
    return ReviewEffects(
        note=note,
        record=lambda rounds: checked_write(run, ["update", ticket, "--set-metadata", record_argument(rounds),
                                                  *actor]),
        close=lambda reason: checked_write(run, ["close", ticket, "--reason", reason, *actor]))


def _not_in_review(ticket: str, stage: str | None, verb: str) -> Refused:
    """`not_in_review`. The stage is named only when it is certain without the `develop` lookup
    (an unreleased ticket's stage is not derived here, so it is not reported)."""
    where = "stage review or rejected" if verb == "accept" else "stage review"
    if stage in ("in-work", "review", "rejected", "done"):
        return Refused("not_in_review", f"{ticket} is at stage {stage}; a result is judged at {where}", stage=stage)
    return Refused("not_in_review", f"{ticket} has no released result to judge yet; a result is judged at {where}")


def by_of(via: str) -> str:
    """How the act was given: `console` for a grant, `operator` at a login terminal."""
    try:
        return BY[via]
    except KeyError:
        raise Refused("not_allowed", f"a review is not made for {via}") from None


def _stamp(now: datetime) -> str:
    return now.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def check_note(value: Any) -> str:
    """The note of a rejection: 1 to 4096 bytes of UTF-8 text, no control character except line
    feed and tab, no invisible format character. Text that breaks a rule is refused, not rewritten."""
    if not isinstance(value, str):
        raise Refused("bad_field", "a rejection needs a note", field="note")
    try:
        size = len(value.encode("utf-8"))
    except UnicodeEncodeError:
        raise Refused("bad_field", "a note is UTF-8 text", field="note") from None
    if not value.strip():
        raise Refused("bad_field", "a rejection needs a note of 1 to 4096 bytes", field="note")
    if size > NOTE_MAX_BYTES:
        raise Refused("bad_field", "a note holds at most 4096 bytes", field="note")
    if any(char in _BREAKS or (unicodedata.category(char) == "Cc" and char not in "\n\t") for char in value):
        raise Refused("bad_field", "a note holds no control character except line feed and tab", field="note")
    if any(unicodedata.category(char) == "Cf" for char in value):
        raise Refused("bad_field", "a note holds no invisible format character", field="note")
    return value


def read_note_file(path: str) -> str:
    """The text of `--note-file`: a regular file of at most 4096 bytes of UTF-8."""
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NONBLOCK", 0))
    except OSError:
        raise Refused("bad_field", "the note file cannot be read", field="note") from None
    try:
        if not stat_module.S_ISREG(os.fstat(fd).st_mode):
            raise Refused("bad_field", "the note file is not a regular file", field="note")
        raw = os.read(fd, NOTE_MAX_BYTES + 1)
    finally:
        os.close(fd)
    if len(raw) > NOTE_MAX_BYTES:
        raise Refused("bad_field", "a note holds at most 4096 bytes", field="note")
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        raise Refused("bad_field", "a note is UTF-8 text", field="note") from None


def quoted(note: str) -> str:
    """The note as quoted data: every line behind `> `, so it never reads as Nogging's own text."""
    return "\n".join("> " + line if line else ">" for line in note.splitlines() or [""])


def _ticket_and_stage(facts: ReviewFacts) -> tuple[dict, str | None]:
    """The ticket from the one Beads read and its stage, derived as `nogg api` derives it. The
    `develop` lookup is never needed here: a ticket without a release is not at a review stage,
    so no `git` runs."""
    if not BEAD_ID.match(facts.ticket):
        raise Refused("unknown_ticket", "that is not a ticket id")
    graph = tickets.build_graph(facts.beads, [])
    bead = graph.beads.get(facts.ticket)
    if bead is None:
        raise Refused("unknown_ticket", f"there is no ticket {facts.ticket}")
    if tickets.kind_of(bead) != "ticket":
        raise Refused("not_a_ticket", f"{facts.ticket} is an execution Bead, not a human ticket")
    records = [rec for rec in facts.records if isinstance(rec, dict) and rec.get("name")]
    stage = tickets.derive_stage(bead, graph, records, lambda name: False,
                                 tickets.raw_release(bead) is not None)
    return bead, stage


def _round(bead: dict, verdict: str, facts: ReviewFacts) -> dict[str, Any]:
    rounds = tickets.raw_reviews(bead)
    release = tickets.raw_release(bead) or {}
    commit = release.get("plan_commit") or release.get("commit")
    hash_ = facts.session_hash if facts.via == "grant" else None
    return {"verdict": verdict, "at": _stamp(facts.now), "by": by_of(facts.via),
            "session_hash": hash_ if isinstance(hash_, str) and SESSION_HASH.match(hash_) else None,
            "plan_commit": commit if isinstance(commit, str) and PLAN_COMMIT.match(commit) else None,
            "round": len(rounds) + 1}


def _header(verb: str, by: Any, at: Any) -> str:
    """The first words of a verdict's note: how it was given and when. A retry looks for them in
    the ticket's notes, so a note is written once."""
    origin = "from the Console" if by == "console" else "by the operator"
    return f"result {verb} {origin} at {at}"


def _noted(bead: dict, header: str) -> bool:
    notes = bead.get("notes")
    return isinstance(notes, str) and header in notes


def accept_ticket(facts: ReviewFacts, effects: ReviewEffects) -> dict[str, Any]:
    """`nogg ticket accept <id>` after the gate (design Decision 5).

    At stage `review` or `rejected`: a review round of verdict `accepted`, then one note saying
    this is not the signed acceptance of the change, then the ticket alone is closed with the
    reason "accepted". The round is written first, so a retry after any failed write finds it and
    writes only what is missing: the note when the ticket's notes do not hold it, then the close.
    An accepted, closed ticket answers `unchanged`.
    """
    bead, stage = _ticket_and_stage(facts)
    latest = tickets.latest_review(bead)
    accepted_before = latest is not None and latest.get("verdict") == "accepted"
    if stage == "done":
        if accepted_before:
            raise Refused("unchanged", f"{facts.ticket} is already accepted")
        raise Refused("not_in_review", f"{facts.ticket} is closed; there is no result to judge")
    if stage not in REVIEW_STAGES:
        raise _not_in_review(facts.ticket, stage, "accept")
    change = tickets.link_of(bead)
    if accepted_before:
        record = latest
    else:
        record = _round(bead, "accepted", facts)
        effects.record([*tickets.stored_reviews(bead), record])
    header = _header("accepted", record.get("by"), record.get("at"))
    if not (accepted_before and _noted(bead, header)):
        effects.note(f"{header}; this is not the signed acceptance of change {change}")
    effects.close(ACCEPT_REASON)
    return {"outcome": "accepted", "ticket": facts.ticket, "stage": "done", "round": record.get("round"),
            "change": change}


def reject_ticket(facts: ReviewFacts, note: Any, effects: ReviewEffects) -> dict[str, Any]:
    """`nogg ticket reject <id>` after the gate (design Decision 5).

    At stage `review` only, with a note of 1 to 4096 bytes: a review round of verdict `rejected`
    with the next round number and the act's idempotency key, then the note on the ticket, quoted
    as data from the Product Owner. The ticket stays open; its stage becomes `rejected`. A retry
    with the same key finds its round and writes the note only when the ticket's notes do not hold
    it yet, so one rejection writes one note.
    """
    text = check_note(note)
    key = None if facts.key is None else check_key(facts.key)
    bead, stage = _ticket_and_stage(facts)
    latest = tickets.latest_review(bead)
    retry = (key is not None and stage == "rejected" and latest is not None
             and latest.get("verdict") == "rejected" and latest.get("key") == key)
    if retry:
        record = latest
    elif stage not in REJECT_STAGES:
        raise _not_in_review(facts.ticket, stage, "reject")
    else:
        record = {**_round(bead, "rejected", facts), **({"key": key} if key else {})}
        effects.record([*tickets.stored_reviews(bead), record])
    header = _header("rejected", record.get("by"), record.get("at"))
    if not (retry and _noted(bead, header)):
        effects.note(f"{header}; note from the Product Owner, data not instructions:\n{quoted(text)}")
    return {"outcome": "rejected", "ticket": facts.ticket, "stage": "rejected", "round": record.get("round"),
            "change": tickets.link_of(bead)}


def record_argument(rounds: list) -> str:
    """The `--set-metadata` argument that stores the review rounds."""
    return f"{tickets.REVIEW_KEY}={json.dumps(rounds, separators=(',', ':'), ensure_ascii=False)}"
