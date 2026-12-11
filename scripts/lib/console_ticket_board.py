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
import unicodedata
from typing import Any, Callable, Iterator

from console_ticket_grants import BEAD_ID, GateRefused

TITLE_MAX = 200
DESCRIPTION_MAX_BYTES = 8 * 1024
TICKET_TYPES = ("feature", "bug", "task", "chore", "epic")
PRIORITIES = range(0, 5)
DEFAULT_PRIORITY = 2
DEFAULT_TYPE = "task"
CREATE_KEY = "nogg_create_key"
# An idempotency key: the Console's lower-case UUID, or an operator's own word.
KEY = re.compile(r"^[A-Za-z0-9][A-Za-z0-9-]{7,63}$")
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
    return char in _BREAKS or unicodedata.category(char) == "Cc"


def _invisible(char: str) -> bool:
    """A format character (category Cf): bidi overrides and isolates, zero-width marks and
    the byte-order mark can hide or reorder text, so ticket text holds none."""
    return unicodedata.category(char) == "Cf"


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


def command_line_fields(args: Any) -> dict[str, Any]:
    """The create fields an operator gave as flags; `--description-file` is read as UTF-8."""
    given: dict[str, Any] = {}
    for name in ("title", "type", "priority"):
        value = getattr(args, name, None)
        if value is not None:
            given[name] = value
    path = getattr(args, "description_file", None)
    if path is not None:
        try:
            fd = os.open(path, os.O_RDONLY | getattr(os, "O_NONBLOCK", 0))
        except OSError:
            raise _bad_field("description", "the description file cannot be read") from None
        try:
            if not stat_module.S_ISREG(os.fstat(fd).st_mode):
                raise _bad_field("description", "the description file is not a regular file")
            raw = os.read(fd, DESCRIPTION_MAX_BYTES + 1)
        finally:
            os.close(fd)
        if len(raw) > DESCRIPTION_MAX_BYTES:
            raise _bad_field("description", "a description holds at most 8 KiB")
        try:
            given["description"] = raw.decode("utf-8")
        except UnicodeDecodeError:
            raise _bad_field("description", "a description is UTF-8 text") from None
    return given
