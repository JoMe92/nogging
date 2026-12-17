"""The board verbs of `nogg ticket` (console-board-actions design Decisions 2 and 3).

Pure decisions with every fact and effect passed in: the fields of the act, the
idempotency key, how the call was let through (`operator` or `grant`), the clock,
and two Beads callables, `read(args)` for one read-only `bd ... --json` answer and
`write(args)` for one `bd` write returning its standard output. The module has no
dependency on scripts/nogg; `scripts/nogg` holds only the wiring.

Text from the Console reaches `bd` only as one argument-vector element
(`--title=<t>`, so a title that starts with `-` is never read as a flag) or as a
private `0600` file (`--body-file`), never through a shell. Every write passes a
fixed actor, so the Beads event history holds no person's name for these acts.
"""
from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime
import json
import os
from pathlib import Path
import re
import stat as stat_module
import subprocess
import tempfile
from typing import Any, Callable, Iterator

from console_ticket_grants import BEAD_ID, GateRefused

import hidden_chars

TITLE_MAX = 200
DESCRIPTION_MAX_BYTES = 8 * 1024
TICKET_TYPES = ("feature", "bug", "task", "chore", "epic")
PRIORITIES = range(0, 5)
DEFAULT_PRIORITY = 2
DEFAULT_TYPE = "task"
CREATE_KEY = "nogg_create_key"
# An idempotency key: the Console's lower-case UUID, or an operator's own word.
KEY = re.compile(r"^[A-Za-z0-9][A-Za-z0-9-]{7,63}\Z")
ACTORS = {"grant": "nogg-console", "operator": "nogg-operator"}
CREATE_FIELDS = ("title", "description", "type", "priority")
# Line and paragraph separators break a line as a line feed does.
_BREAKS = {"\u2028", "\u2029", "\u0085"}


class Refused(GateRefused):
    """A board verb's refusal with an error code of design Decision 11."""


@dataclass(frozen=True)
class CreateFields:
    title: str
    description: str
    type: str
    priority: int


def _bad_field(name: str, message: str) -> Refused:
    return Refused("bad_field", message, field=name)


def _control(char: str) -> bool:
    return char in _BREAKS or (hidden_chars.is_hidden(char) and not hidden_chars.is_format(char))


def _invisible(char: str) -> bool:
    """A format character (category Cf): bidi overrides and isolates, zero-width marks and
    the byte-order mark can hide or reorder text, so ticket text holds none."""
    return hidden_chars.is_format(char)


def check_title(value: Any) -> str:
    """1 to 200 characters after trimming, one line, no control character."""
    if not isinstance(value, str):
        raise _bad_field("title", "a title is text")
    title = value.strip(" ")
    try:
        title.encode("utf-8")
    except UnicodeEncodeError:
        raise _bad_field("title", "a title is UTF-8 text") from None
    if any(char in "\n\r" or char in _BREAKS for char in title):
        raise _bad_field("title", "a title is one line")
    if any(_control(char) for char in title):
        raise _bad_field("title", "a title holds no control character")
    if any(_invisible(char) for char in title):
        raise _bad_field("title", "a title holds no invisible format character")
    if not title.strip():
        raise _bad_field("title", "a title is 1 to 200 characters")
    if len(title) > TITLE_MAX:
        raise _bad_field("title", "a title is 1 to 200 characters")
    return title


def check_description(value: Any) -> str:
    """Optional UTF-8 text of at most 8 KiB, no control character except line feed and tab."""
    if value is None:
        return ""
    if not isinstance(value, str):
        raise _bad_field("description", "a description is text")
    try:
        size = len(value.encode("utf-8"))
    except UnicodeEncodeError:
        raise _bad_field("description", "a description is UTF-8 text") from None
    if size > DESCRIPTION_MAX_BYTES:
        raise _bad_field("description", "a description holds at most 8 KiB")
    if any(_control(char) and char not in "\n\t" for char in value):
        raise _bad_field("description", "a description holds no control character except line feed and tab")
    if any(_invisible(char) for char in value):
        raise _bad_field("description", "a description holds no invisible format character")
    return value


def check_type(value: Any) -> str:
    if value is None:
        return DEFAULT_TYPE
    if not isinstance(value, str) or value not in TICKET_TYPES:
        raise _bad_field("type", "the type is one of " + ", ".join(TICKET_TYPES))
    return value


def check_priority(value: Any) -> int:
    if value is None:
        return DEFAULT_PRIORITY
    if isinstance(value, str) and re.fullmatch(r"[0-9]", value):
        value = int(value)
    if isinstance(value, bool) or not isinstance(value, int) or value not in PRIORITIES:
        raise _bad_field("priority", "the priority is an integer from 0 to 4")
    return value


def check_create_fields(fields: dict[str, Any]) -> CreateFields:
    """Every field of a create against its fixed limits; the first that breaks one is refused.
    Nothing is cleaned up silently: text that breaks a rule is refused, not rewritten."""
    unknown = sorted(set(fields) - set(CREATE_FIELDS))
    if unknown:
        raise _bad_field(unknown[0], f"a create takes no field {unknown[0]}")
    return CreateFields(title=check_title(fields.get("title")),
                        description=check_description(fields.get("description")),
                        type=check_type(fields.get("type")),
                        priority=check_priority(fields.get("priority")))


def check_key(value: Any) -> str:
    if not isinstance(value, str) or not KEY.match(value):
        raise Refused("usage", "an idempotency key is 8 to 64 letters, digits and dashes")
    return value


def resolve_key(grant: dict[str, Any] | None, params: dict[str, Any], given: str | None,
                make: Callable[[], str]) -> str:
    """The idempotency key of a create: the grant's (a `--key` must equal it), else the
    operator's `--key`, else a fresh one. A grant without a well-formed key is `bad_grant`."""
    if grant is not None:
        key = params.pop("key", None)
        if not isinstance(key, str) or not KEY.match(key):
            raise GateRefused("bad_grant", "the grant holds no valid idempotency key")
        if given is not None and given != key:
            raise GateRefused("bad_grant", "the key on the command line is not the grant's")
        return key
    return given if given is not None else make()


def actor_for(via: str) -> str:
    """The fixed Beads actor of a call: never a person's name."""
    try:
        return ACTORS[via]
    except KeyError:
        raise Refused("not_allowed", f"a board write is not made for {via}") from None


def _metadata(row: dict[str, Any]) -> dict[str, Any]:
    meta = row.get("metadata")
    if isinstance(meta, str):
        try:
            meta = json.loads(meta)
        except ValueError:
            return {}
    return meta if isinstance(meta, dict) else {}


def find_created(rows: Any, key: str) -> str | None:
    """The ticket an earlier create with this idempotency key made, from one board read."""
    for row in rows if isinstance(rows, list) else []:
        if isinstance(row, dict) and _metadata(row).get(CREATE_KEY) == key \
                and isinstance(row.get("id"), str) and BEAD_ID.match(row["id"]):
            return row["id"]
    return None


@contextmanager
def private_body_file(text: str, directory: str | None = None) -> Iterator[str]:
    """A temporary file holding `text`, mode `0600`, deleted when the block ends."""
    fd, path = tempfile.mkstemp(prefix="nogg-ticket-", suffix=".md", dir=directory)
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(text)
        yield path
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass


def create_argv(fields: CreateFields, key: str, actor: str, body_file: str | None) -> list[str]:
    """The argument vector of `bd create`: no label (a new ticket is a human ticket), the
    title as one `--title=<t>` element, the description only through the private file."""
    argv = ["create", f"--title={fields.title}", "--type", fields.type, "--priority", str(fields.priority)]
    if body_file is not None:
        argv += ["--body-file", body_file]
    argv += ["--metadata", json.dumps({CREATE_KEY: key}, separators=(",", ":")), "--actor", actor, "--silent"]
    return argv


def checked_write(run: Callable[[list[str]], Any], argv: list[str]) -> str:
    """One `bd` write through `run(argv)` (a CompletedProcess-like answer). A failure is
    `beads_unavailable` with a fixed message: Beads' own output can quote the ticket's text or
    a path, so none of it reaches the browser."""
    try:
        done = run(argv)
    except (OSError, TimeoutError, subprocess.TimeoutExpired):
        raise Refused("beads_unavailable", "Beads did not answer") from None
    if done.returncode:
        raise Refused("beads_unavailable", "Beads refused the write")
    return done.stdout or ""


def _created_id(output: str) -> str:
    lines = [line.strip() for line in (output or "").splitlines() if line.strip()]
    if not lines or not BEAD_ID.match(lines[-1]):
        raise Refused("beads_unavailable", "Beads did not name the created ticket")
    return lines[-1]


def _stamp(now: datetime) -> str:
    return now.isoformat(timespec="seconds").replace("+00:00", "Z")


def create_ticket(fields: dict[str, Any], *, key: str, via: str, now: datetime,
                  read: Callable[[list[str]], Any], write: Callable[[list[str]], str],
                  tmpdir: str | None = None) -> dict[str, Any]:
    """`nogg ticket create` after the gate (design Decision 3).

    Checks the fields, looks for an earlier create with the same key in the board's one
    `bd list` read, and otherwise runs one `bd create` and one note. The answer names the
    ticket and says whether it was `created` or already `existing`.
    """
    checked = check_create_fields(fields)
    key = check_key(key)
    actor = actor_for(via)
    found = find_created(read(["list", "--status", "all", "--limit", "0"]), key)
    if found is not None:
        return {"outcome": "existing", "ticket": found}
    if checked.description:
        with private_body_file(checked.description, tmpdir) as body:
            ticket = _created_id(write(create_argv(checked, key, actor, body)))
    else:
        ticket = _created_id(write(create_argv(checked, key, actor, None)))
    origin = "from the Console" if via == "grant" else "by the operator"
    note = "done"
    try:
        write(["update", ticket, "--append-notes", f"created {origin} at {_stamp(now)}", "--actor", actor])
    except GateRefused:
        note = "failed"
    return {"outcome": "created", "ticket": ticket, "note": note}


def read_text_file(path: str, name: str, limit: int) -> str:
    """An operator's text file for the field `name`: a regular file of at most `limit` bytes of UTF-8."""
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NONBLOCK", 0))
    except OSError:
        raise _bad_field(name, f"the {name} file cannot be read") from None
    try:
        if not stat_module.S_ISREG(os.fstat(fd).st_mode):
            raise _bad_field(name, f"the {name} file is not a regular file")
        raw = os.read(fd, limit + 1)
    finally:
        os.close(fd)
    if len(raw) > limit:
        raise _bad_field(name, f"a {name} holds at most {limit // 1024} KiB" if limit >= 1024 and limit % 1024 == 0
                         else f"a {name} holds at most {limit} bytes")
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        raise _bad_field(name, f"a {name} is UTF-8 text") from None


def command_line_fields(args: Any) -> dict[str, Any]:
    """The create fields an operator gave as flags; `--description-file` is read as UTF-8."""
    given: dict[str, Any] = {}
    for name in ("title", "type", "priority"):
        value = getattr(args, name, None)
        if value is not None:
            given[name] = value
    path = getattr(args, "description_file", None)
    if path is not None:
        given["description"] = read_text_file(path, "description", DESCRIPTION_MAX_BYTES)
    return given


# --- move and order (console-board-actions Decisions 1 and 4) ------------------------------

MOVE_TARGETS = ("open", "deferred", "closed")
MOVE_FIELDS = ("to", "reason")
REASON_MAX_BYTES = 1024
RANK_KEY = "nogg_rank"
RANK_GAP = 1024
# The first rank of a column and of a renumbering: about a million gaps above zero, so "Make
# next" can place a ticket above the top that many times before a renumbering is needed.
RANK_BASE = RANK_GAP * 2 ** 20
RENUMBER_LIMIT = 200
ORDER_FIELDS = ("position", "other", "priority")
POSITIONS = ("top", "bottom", "before", "after")
ORDER_COLUMNS = ("open", "deferred")
# The allow-list of Decision 1: (from, to) -> the stages a ticket may be at, None for any.
TRANSITIONS: dict[tuple[str, str], tuple[str, ...] | None] = {
    ("open", "deferred"): ("none", "planner-ended", "plan-review", "review"),
    ("deferred", "open"): None,
    ("open", "closed"): ("none", "planner-ended"),
    ("deferred", "closed"): ("none", "planner-ended"),
    ("closed", "open"): None,
}
MOVE_WORDS = {"deferred": "set aside for later", "open": "moved back to open", "closed": "dropped"}


def _human_ticket(ticket: str, bead: dict[str, Any] | None) -> dict[str, Any]:
    """The ticket's Bead, refused when it is unknown or an execution Bead."""
    from console_api_tickets import kind_of
    if not isinstance(bead, dict):
        raise Refused("unknown_ticket", f"no ticket has the id {ticket}")
    if kind_of(bead) != "ticket":
        raise Refused("not_a_ticket", f"{ticket} is an execution Bead; only a human ticket is moved or ordered")
    return bead


def check_reason(value: Any) -> str:
    """A drop's reason: 1 to 1024 bytes of UTF-8, no control character except line feed and tab."""
    if value is None or (isinstance(value, str) and not value.strip()):
        raise _bad_field("reason", "dropping a ticket needs a reason of 1 to 1024 bytes")
    if not isinstance(value, str):
        raise _bad_field("reason", "a reason is text")
    try:
        size = len(value.encode("utf-8"))
    except UnicodeEncodeError:
        raise _bad_field("reason", "a reason is UTF-8 text") from None
    if size > REASON_MAX_BYTES:
        raise _bad_field("reason", "a reason holds at most 1024 bytes")
    if any(_control(char) and char not in "\n\t" for char in value):
        raise _bad_field("reason", "a reason holds no control character except line feed and tab")
    if any(_invisible(char) for char in value):
        raise _bad_field("reason", "a reason holds no invisible format character")
    return value


def accepted(bead: dict[str, Any]) -> bool:
    """True when the ticket's `nogg_review` record (TASK-BRD-003) holds an accepted verdict."""
    raw = _metadata(bead).get("nogg_review")
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except ValueError:
            return False
    records = raw if isinstance(raw, list) else [raw]
    return any(isinstance(item, dict) and item.get("verdict") == "accepted" for item in records)


def check_move(bead: dict[str, Any], target: Any, stage: str | None) -> str:
    """The move's source status, or a refusal: the allow-list of Decision 1 against the stage."""
    from console_api_tickets import link_of
    if target not in MOVE_TARGETS:
        raise _bad_field("to", "a ticket moves to open, deferred or closed")
    current = bead.get("status")
    if current == target:
        raise Refused("unchanged", f"the ticket is already {target}; nothing was written")
    if (current, target) not in TRANSITIONS:
        raise Refused("transition_not_allowed", f"a ticket that is {current} is not moved to {target}")
    if current == "closed":
        if link_of(bead) is not None or accepted(bead):
            raise Refused("transition_not_allowed", "a ticket with a linked change or an accepted result is not reopened")
    elif TRANSITIONS[(current, target)] is not None and stage not in TRANSITIONS[(current, target)]:
        raise Refused("transition_not_allowed", f"a ticket at stage {stage} is not moved to {target}")
    return current


def move_ticket(ticket: str, fields: dict[str, Any], *, bead: dict[str, Any] | None, stage: str | None, via: str,
                now: datetime, write: Callable[[list[str]], str], tmpdir: str | None = None) -> dict[str, Any]:
    """`nogg ticket move` after the gate (design Decision 4). One status write carrying its note;
    a drop closes with the reason through a private file and notes it through another."""
    unknown = sorted(set(fields) - set(MOVE_FIELDS))
    if unknown:
        raise _bad_field(unknown[0], f"a move takes no field {unknown[0]}")
    bead = _human_ticket(ticket, bead)
    target = fields.get("to")
    current = check_move(bead, target, stage)
    actor = actor_for(via)
    origin = "from the Console" if via == "grant" else "by the operator"
    line = f"{MOVE_WORDS[target]} {origin} at {_stamp(now)}"
    if target == "closed":
        reason = check_reason(fields.get("reason"))
        with private_body_file(reason, tmpdir) as reason_file:
            write(["close", ticket, "--reason-file", reason_file, "--actor", actor])
        note = "done"
        with private_body_file(f"{line}; reason: {reason}", tmpdir) as note_file:
            try:
                write(["note", ticket, "--file", note_file, "--actor", actor])
            except GateRefused:
                note = "failed"
        return {"outcome": "moved", "ticket": ticket, "from": current, "to": target, "note": note}
    if fields.get("reason") is not None:
        raise _bad_field("reason", "only a drop takes a reason")
    # A rank places a ticket within one column: a ticket that changes column arrives unranked,
    # so an old rank can never give it the next mark unasked.
    unrank = ["--unset-metadata", RANK_KEY] if RANK_KEY in _metadata(bead) else []
    if current == "closed":
        write(["reopen", ticket, "--reason", f"reopened {origin}", "--actor", actor])
        note = "done"
        try:
            write(["update", ticket, *unrank, "--append-notes", f"reopened {origin} at {_stamp(now)}", "--actor", actor])
        except GateRefused:
            if unrank:
                # An old rank left on a reopened ticket could give it the next mark unasked.
                raise Refused("beads_unavailable", "the ticket was reopened, but its old rank was not cleared; "
                              "move it once more or clear nogg_rank at a terminal") from None
            note = "failed"
        return {"outcome": "moved", "ticket": ticket, "from": current, "to": target, "note": note}
    write(["update", ticket, "--status", target, *unrank, "--append-notes", line, "--actor", actor])
    return {"outcome": "moved", "ticket": ticket, "from": current, "to": target, "note": "done"}


def check_position(fields: dict[str, Any]) -> tuple[str | None, str | None, int | None]:
    """The position (`top`, `bottom`, `before`, `after` or none), the other ticket and the priority."""
    unknown = sorted(set(fields) - set(ORDER_FIELDS))
    if unknown:
        raise _bad_field(unknown[0], f"an order takes no field {unknown[0]}")
    position, other, priority = fields.get("position"), fields.get("other"), fields.get("priority")
    if position is not None and position not in POSITIONS:
        raise Refused("bad_position", "a position is top, bottom, before or after")
    if position in ("before", "after"):
        if not isinstance(other, str) or not BEAD_ID.match(other):
            raise Refused("bad_position", f"{position} names another ticket of the same column")
    elif other is not None:
        raise Refused("bad_position", "only before and after name another ticket")
    if priority is not None:
        priority = check_priority(priority)
    if position is None and priority is None:
        raise Refused("usage", "an order names a position, a priority or both")
    return position, other, priority


def _rank_between(low: int | None, high: int | None) -> int | None:
    """A rank strictly between two neighbours (None is open-ended), or None when no gap is left."""
    if low is None and high is None:
        return RANK_BASE
    if low is None:
        return high - RANK_GAP if high > RANK_GAP else (high // 2 if high >= 1 else None)
    if high is None:
        return low + RANK_GAP
    return (low + high) // 2 if high - low >= 2 else None


def plan_order(ticket: str, column: list[dict[str, Any]], position: str,
               other: str | None) -> tuple[dict[str, int], str | None]:
    """The ranks to write so that `ticket` sits at `position` in its column, as ({id: rank}, the
    ticket now just before it or None when it is first).

    `column` is the column's human tickets, the ticket included, in any order; they are put in
    the Board's order (ranked tickets by rank, then the others by priority and id), so the
    ranked ones always come first. The ticket is taken out and put back where asked. Every
    ticket before it must then hold a rank, so unranked ones there are ranked after the last
    rank. Normally only the ticket is written; with no gap left the column's ranked tickets are
    renumbered 1024 apart from a high base. More than 200 to write is `too_many`. No ranks mean the ticket
    already is where it was asked to be."""
    from console_api_tickets import board_key, rank_of
    beads = sorted(column, key=board_key)
    order = [bead["id"] for bead in beads]
    ranks = {bead["id"]: rank_of(bead) for bead in beads}
    rest = [identifier for identifier in order if identifier != ticket]
    if position in ("before", "after"):
        if other == ticket or other not in rest:
            raise Refused("bad_position", f"{other} is not another human ticket in this ticket's column")
        index = rest.index(other) + (1 if position == "after" else 0)
    else:
        index = 0 if position == "top" else len(rest)
    wanted = rest[:index] + [ticket] + rest[index:]
    previous = wanted[index - 1] if index else None
    if wanted == order and ranks[ticket] is not None:
        return {}, previous
    writes: dict[str, int] = {}
    last = None
    for identifier in wanted[:index]:
        if ranks[identifier] is None:
            last = last + RANK_GAP if last is not None else RANK_BASE
            writes[identifier] = last
        else:
            last = ranks[identifier]
    after = wanted[index + 1] if index + 1 < len(wanted) else None
    following = ranks[after] if after is not None and not writes else None
    rank = _rank_between(last, following)
    if rank is not None:
        writes[ticket] = rank
    else:
        # No gap left: renumber the column's ranked tickets in the wanted order.
        ranked = wanted[:index + 1] + [i for i in wanted[index + 1:] if ranks[i] is not None]
        renumbered = {identifier: RANK_BASE + RANK_GAP * place for place, identifier in enumerate(ranked)}
        writes = {identifier: value for identifier, value in renumbered.items()
                  if ranks[identifier] != value or identifier == ticket}
    if len(writes) > RENUMBER_LIMIT:
        raise Refused("too_many", f"placing this ticket would write more than {RENUMBER_LIMIT} tickets")
    return writes, previous


def order_ticket(ticket: str, fields: dict[str, Any], *, bead: dict[str, Any] | None, rows: list[dict[str, Any]],
                 via: str, write: Callable[[list[str]], str]) -> dict[str, Any]:
    """`nogg ticket order` after the gate (design Decision 4): the ranks of `plan_order` and an
    optional priority, written as `nogg_rank` metadata, other tickets first, then the ticket
    itself with one short note ("ranked first", "ranked after <id>", "priority set to <n>")."""
    from console_api_tickets import kind_of
    position, other, priority = check_position(fields)
    bead = _human_ticket(ticket, bead)
    status = bead.get("status")
    if status not in ORDER_COLUMNS:
        raise Refused("bad_position", "only a ticket in the Open or Deferred column is ordered")
    actor = actor_for(via)
    column = [row for row in rows if isinstance(row, dict) and row.get("status") == status
              and kind_of(row) == "ticket" and isinstance(row.get("id"), str) and row["id"] != ticket]
    column.append(bead)
    ranks, previous = plan_order(ticket, column, position, other) if position is not None else ({}, None)
    current = bead.get("priority")
    new_priority = priority if priority is not None and priority != current else None
    if not ranks and new_priority is None:
        raise Refused("unchanged", "the ticket already is where it was asked to be; nothing was written")
    words = []
    if ranks:
        words.append(f"ranked after {previous}" if previous else "ranked first")
    if new_priority is not None:
        words.append(f"priority set to {new_priority}")
    for identifier, rank in sorted(ranks.items(), key=lambda item: item[1]):
        if identifier != ticket:
            write(["update", identifier, "--set-metadata", f"{RANK_KEY}={rank}", "--actor", actor])
    argv = ["update", ticket]
    if ticket in ranks:
        argv += ["--set-metadata", f"{RANK_KEY}={ranks[ticket]}"]
    if new_priority is not None:
        argv += ["--priority", str(new_priority)]
    write(argv + ["--append-notes", "; ".join(words), "--actor", actor])
    return {"outcome": "ordered", "ticket": ticket, "ranks": ranks, "priority": new_priority}


def move_command_fields(args: Any) -> dict[str, Any]:
    """The move fields an operator gave as flags; `--reason-file` is read as UTF-8."""
    given: dict[str, Any] = {}
    if getattr(args, "to", None) is not None:
        given["to"] = args.to
    path = getattr(args, "reason_file", None)
    if path is not None:
        given["reason"] = read_text_file(path, "reason", REASON_MAX_BYTES)
    return given


def order_command_fields(args: Any) -> dict[str, Any]:
    """The order fields an operator gave as flags."""
    given: dict[str, Any] = {}
    chosen = [(name, getattr(args, name, None)) for name in POSITIONS]
    chosen = [(name, value) for name, value in chosen if value not in (None, False)]
    if len(chosen) > 1:
        raise Refused("usage", "name one of --top, --bottom, --before and --after")
    if chosen:
        name, value = chosen[0]
        given["position"] = name
        if name in ("before", "after"):
            given["other"] = value
    if getattr(args, "priority", None) is not None:
        given["priority"] = args.priority
    return given
