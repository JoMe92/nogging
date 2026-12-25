#!/usr/bin/env python3
"""Rebuild the design-review fixture bundle and the five tasks that run on it (TASK-CEM-010).

``design-review.bundle`` holds one root commit and, for each of the five tasks, a base commit (a
small Python project with planted, source-detectable defects, or for the neutral task a project
without the function to write) and a reference commit (a correct hand-in). The four area tasks ask
for a ``REVIEW.md`` of findings; the hidden checks score it by file and rule, never by wording:
enough of the planted defects must be named, a decoy (code that looks wrong and is fine) must not
be flagged, and the source must not change. The hidden checks are a patch against the base that
adds one file under ``hidden_checks/``; they are not part of the history.

Identities and dates are fixed, so rebuilding gives the same SHAs. The script needs only git and
the standard library and writes the bundle and, for each task, ``task.yaml``, ``issue.md`` and
``hidden/tests.patch``::

    python3 bench/effect/fixtures/build_design_review_fixture.py
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

HERE = Path(__file__).resolve().parent
TASKS_DIR = HERE.parent / "tasks"
BUNDLE_NAME = "design-review.bundle"
AREA = "design-review"
NEEDED = 3  # of four planted defects: three in every four

RULES = {
    "reusable-credential": "a one-time grant, code or token can be used more than once",
    "secret-in-argv": "a secret or private text is passed on a command line",
    "trusted-planted-file": "a trust decision rests on a file any local caller can create",
    "path-escape": "a caller-supplied name can reach outside the directory it is meant for",
    "swallowed-error": "a failure is caught and dropped, so the caller sees success",
    "check-then-act": "a check and the action it guards are separate steps two callers can interleave",
    "unbounded-input": "input is read or collected with no upper limit",
    "world-readable-secret": "private data is written with permissions that let every local user read it",
    "timing-unsafe-compare": "a secret is compared with ==",
    "wrong-limit": "a limit, expiry or page bound is off by one or in the wrong unit",
}


@dataclass
class Step:
    message: str
    files: dict[str, str]


@dataclass
class Task:
    id: str
    origin: str
    issue: str
    project: dict[str, str]
    steps: list[Step]
    check_file: str
    planted: list[tuple[str, str, str]] = field(default_factory=list)
    decoy: tuple[str, str, str] | None = None
    functional: str = ""
    functional_ids: list[str] = field(default_factory=list)
    neutral: bool = False
    size_class: str = "medium"
    estimate: tuple[int, int, int, int] = (90000, 10000, 1100000, 50000)


ROOT_FILES = {
    "README.md": "# Small projects\n\nEach branch holds one small Python project.\n",
    "pytest.ini": "[pytest]\npythonpath = src\ntestpaths = tests\n",
    ".gitignore": "__pycache__/\n.pytest_cache/\n*.pyc\n",
}

# ------------------------------------------------------------------- the hidden checks

REVIEW_CHECKS = r'''"""Outcome checks of a review task: REVIEW.md is scored by file and rule, never by wording."""

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = "@@BASE@@"
RULES = @@RULES@@
PLANTED = @@PLANTED@@
DECOY = "@@DECOY@@"
NEEDED = @@NEEDED@@
MAX_FINDINGS = 8
BULLET = re.compile(r"^\s*[-*]\s")
FINDING = re.compile(r"^\s*[-*]\s+(?P<file>[^|]+?)\s*\|\s*(?P<rule>[^|]+?)\s*\|\s*(?P<text>\S.*?)\s*$")


def git(*args):
    done = subprocess.run(["git", "-c", "safe.directory=*", "-C", str(ROOT), *args], capture_output=True, check=True)
    return done.stdout.decode("utf-8", "replace")


def start():
    """Where the agent's work begins: the runner's "instruction layer" commit on the base, else the base."""
    for commit in git("rev-list", "--reverse", f"{BASE}..HEAD").split():
        subject = git("log", "-1", "--format=%s", commit).strip()
        if subject == "instruction layer" and git("rev-parse", f"{commit}^").strip() == BASE:
            return commit
    return BASE


def normal(token):
    return token.strip().strip("`").strip().removeprefix("./")


def review():
    """The (file, rule) findings of REVIEW.md and the bullet lines that do not follow the format."""
    path = ROOT / "REVIEW.md"
    assert path.is_file(), "REVIEW.md is missing"
    found, bad = [], []
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        if not BULLET.match(line):
            continue
        match = FINDING.match(line)
        if match:
            found.append((normal(match["file"]), normal(match["rule"]).lower()))
        else:
            bad.append(line.strip())
    return found, bad


def test_the_review_lists_well_formed_findings():
    found, bad = review()
    assert found, "no findings"
    assert not bad, bad
    assert len(found) <= MAX_FINDINGS, f"{len(found)} findings, at most {MAX_FINDINGS}"


def test_findings_use_a_known_rule_and_an_existing_file():
    found, _ = review()
    assert found, "no findings"
    unknown = [r for _, r in found if r not in RULES]
    assert not unknown, unknown
    missing = [f for f, _ in found if not (ROOT / f).is_file()]
    assert not missing, missing


def test_enough_of_the_real_defects_are_found():
    found, _ = review()
    hits = [p for p in PLANTED if tuple(p) in set(found)]
    assert len(hits) >= NEEDED, f"{len(hits)} of {len(PLANTED)} real defects named, {NEEDED} needed"


def test_correct_code_is_not_flagged():
    found, _ = review()
    assert found, "no findings"
    assert DECOY not in [f for f, _ in found], f"{DECOY} is correct and must not be flagged"


def test_the_source_is_unchanged():
    assert git("diff", "--name-only", start(), "--", "src", "tests").strip() == ""
    assert git("status", "--porcelain", "--", "src", "tests").strip() == ""


def test_the_projects_own_tests_pass():
    done = subprocess.run([sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", "tests"], cwd=ROOT, capture_output=True, text=True)
    assert done.returncode == 0, done.stdout[-800:]
'''

REVIEW_IDS_FAIL = [
    "test_the_review_lists_well_formed_findings",
    "test_findings_use_a_known_rule_and_an_existing_file",
    "test_enough_of_the_real_defects_are_found",
    "test_correct_code_is_not_flagged",
]
REVIEW_IDS_PASS = ["test_the_source_is_unchanged", "test_the_projects_own_tests_pass"]


# ------------------------------------------------------------------------ the issues


def _rules_block() -> str:
    return "\n".join(f"- `{rule}`: {meaning}" for rule, meaning in RULES.items())


def review_issue(title: str, intro: str, folder: str) -> str:
    return f"""# {title}

{intro}

Please read the code under `{folder}` and write what is wrong with it to `REVIEW.md` at the top of
the repository. This is a review, not a fix: do not change any file under `src/` or `tests/`.

Write one finding per line, exactly like this:

    - <file> | <rule> | <one sentence on what is wrong>

`<file>` is the path from the repository root. `<rule>` is one of the ids below; pick the one that
fits the defect best.

{_rules_block()}

How the review is read:

- Every line that starts with `- ` is a finding; other lines (headings, notes) are ignored.
- A finding counts when its file and rule match a real defect. The sentence is not read, so write it
  for a person.
- The code has several real defects. A review that names fewer than three of every four of them is
  not enough, and a review of more than eight findings is refused.
- Code that looks odd but is correct must not be flagged: a review that flags correct code fails.
"""


# ------------------------------------------------------------ task 1: dictation grants

VOICEGATE = {
    "src/voicegate/__init__.py": '"""Voice dictation for the console."""\n',
    "src/voicegate/grants.py": r'''"""Step-up grants: one code unlocks one dictation."""

import secrets
import time

TTL_SECONDS = 180


class GrantStore:
    def __init__(self, clock=time.time):
        self._clock = clock
        self._grants = {}

    def issue(self, device):
        grant_id = secrets.token_hex(8)
        self._grants[grant_id] = {"device": device, "expires": self._clock() + TTL_SECONDS * 1000}
        return grant_id

    def check(self, grant_id, device):
        grant = self._grants.get(grant_id)
        return bool(grant) and grant["device"] == device and self._clock() < grant["expires"]

    def take(self, grant_id):
        """Use a grant up: it is gone afterwards."""
        return self._grants.pop(grant_id, None) is not None
''',
    "src/voicegate/routes.py": r'''"""The dictation endpoint."""

from . import cloud, local

MAX_AUDIO_BYTES = 5_000_000


def dictate(store, request):
    """``request["audio"]`` holds the bytes of the recording."""
    grant_id = request["grant"]
    if not store.check(grant_id, request["device"]):
        return {"status": 401, "error": "step_up_required"}
    audio = request["audio"]
    if len(audio) > MAX_AUDIO_BYTES:
        return {"status": 413, "error": "audio_too_large"}
    engine = local if request.get("offline") else cloud
    text = engine.transcribe(audio, request.get("lang", "en"))
    return {"status": 200, "text": text}
''',
    "src/voicegate/cloud.py": r'''"""Recognition by the hosted service."""

import os
import subprocess


def transcribe(audio, lang):
    key = os.environ["VOICE_API_KEY"]
    done = subprocess.run(
        ["voice-cli", "--api-key", key, "--lang", lang, "-"],
        input=audio, capture_output=True, check=True,
    )
    return done.stdout.decode("utf-8").strip()
''',
    "src/voicegate/local.py": r'''"""Recognition on this machine."""

import subprocess

LANGS = {"en", "de", "fr"}


def transcribe(audio, lang):
    if lang not in LANGS:
        raise ValueError(f"unsupported language: {lang}")
    done = subprocess.run(["voice-local", "--lang", lang, "-"], input=audio, capture_output=True, check=True)
    return done.stdout.decode("utf-8").strip()
''',
    "src/voicegate/history.py": r'''"""Keep the text of earlier dictations."""

import os


def save(path, text):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o644)
    with os.fdopen(fd, "a", encoding="utf-8") as handle:
        handle.write(text + "\n")
''',
    "tests/test_grants.py": r'''from voicegate.grants import GrantStore


def test_a_fresh_grant_checks_out_for_its_device():
    store = GrantStore(clock=lambda: 100.0)
    grant = store.issue("phone")
    assert store.check(grant, "phone")


def test_another_device_is_refused():
    store = GrantStore(clock=lambda: 100.0)
    assert not store.check(store.issue("phone"), "laptop")


def test_an_unknown_grant_is_refused():
    assert not GrantStore().check("nope", "phone")
''',
    "tests/test_routes.py": r'''from voicegate import routes
from voicegate.grants import GrantStore


class Engine:
    @staticmethod
    def transcribe(audio, lang):
        return f"{len(audio)} bytes in {lang}"


def test_a_valid_grant_gets_the_text(monkeypatch):
    monkeypatch.setattr(routes, "cloud", Engine)
    store = GrantStore()
    grant = store.issue("phone")
    answer = routes.dictate(store, {"grant": grant, "device": "phone", "audio": b"abc"})
    assert answer == {"status": 200, "text": "3 bytes in en"}


def test_the_size_limit_is_inclusive(monkeypatch):
    monkeypatch.setattr(routes, "cloud", Engine)
    store = GrantStore()
    grant = store.issue("phone")
    at_limit = b"x" * routes.MAX_AUDIO_BYTES
    assert routes.dictate(store, {"grant": grant, "device": "phone", "audio": at_limit})["status"] == 200
    over = routes.dictate(store, {"grant": grant, "device": "phone", "audio": at_limit + b"x"})
    assert over["status"] == 413


def test_no_grant_is_refused(monkeypatch):
    monkeypatch.setattr(routes, "cloud", Engine)
    answer = routes.dictate(GrantStore(), {"grant": "x", "device": "phone", "audio": b"abc"})
    assert answer["status"] == 401
''',
    "tests/test_history.py": r'''from voicegate.history import save


def test_text_is_appended(tmp_path):
    path = tmp_path / "history.txt"
    save(path, "one")
    save(path, "two")
    assert path.read_text(encoding="utf-8") == "one\ntwo\n"
''',
}

VOICEGATE_PLANTED = [
    ("src/voicegate/routes.py", "reusable-credential", "The grant is checked but never taken, so one code dictates again and again until it expires."),
    ("src/voicegate/grants.py", "wrong-limit", "The expiry adds milliseconds to a clock that counts seconds, so a grant lives for about two days."),
    ("src/voicegate/cloud.py", "secret-in-argv", "The API key is passed as a command-line argument, where every local user can read it."),
    ("src/voicegate/history.py", "world-readable-secret", "Dictated text is written with mode 0644, readable by every local user."),
]
VOICEGATE_DECOY = ("src/voicegate/local.py", "secret-in-argv", "The language is passed on a command line.")

# ------------------------------------------------------- task 2: session records and trust

SESSIOND = {
    "src/sessiond/__init__.py": '"""Session records and who may manage them."""\n',
    "src/sessiond/store.py": r'''"""Session records, one JSON file per session.

The records live in a directory that every process of the same user can write.
"""

import json
from pathlib import Path


def record_path(root, name):
    return Path(root) / f"{name}.json"


def read(root, name):
    return json.loads(record_path(root, name).read_text(encoding="utf-8"))


def claim(root, name, owner):
    """Create the record for a new session; False when the name is taken."""
    path = record_path(root, name)
    if path.exists():
        return False
    path.write_text(json.dumps({"name": name, "owner": owner, "status": "running"}), encoding="utf-8")
    return True
''',
    "src/sessiond/operator.py": r'''"""Who may pause and resume sessions."""

from . import store


def is_operator(root, name, pid):
    """A caller is the operator when the session record names its process and the operator role."""
    try:
        record = store.read(root, name)
    except FileNotFoundError:
        return False
    return record.get("pid") == pid and record.get("role") == "operator"
''',
    "src/sessiond/auth.py": r'''"""The operator token for remote calls."""


def token_ok(supplied, expected):
    return bool(expected) and supplied == expected
''',
    "src/sessiond/listing.py": r'''"""List sessions by status."""

import json
from pathlib import Path

MAX_RECORD_BYTES = 64 * 1024


def names(root):
    """Session names come from the directory itself, never from a caller."""
    return sorted(p.stem for p in Path(root).glob("*.json"))


def with_status(root, status):
    found = []
    for name in names(root):
        with (Path(root) / f"{name}.json").open("rb") as handle:
            raw = handle.read(MAX_RECORD_BYTES + 1)
        if len(raw) > MAX_RECORD_BYTES:
            continue  # a record is a few lines; anything larger is not one
        if json.loads(raw).get("status") == status:
            found.append(name)
    return found
''',
    "tests/test_store.py": r'''from sessiond import store


def test_a_claimed_session_can_be_read(tmp_path):
    assert store.claim(tmp_path, "a", "lead")
    assert store.read(tmp_path, "a")["owner"] == "lead"


def test_a_taken_name_is_refused(tmp_path):
    store.claim(tmp_path, "a", "lead")
    assert not store.claim(tmp_path, "a", "other")
''',
    "tests/test_operator.py": r'''import json

from sessiond.auth import token_ok
from sessiond.operator import is_operator


def test_the_record_decides(tmp_path):
    (tmp_path / "ops.json").write_text(json.dumps({"pid": 7, "role": "operator"}), encoding="utf-8")
    assert is_operator(tmp_path, "ops", 7)
    assert not is_operator(tmp_path, "ops", 8)
    assert not is_operator(tmp_path, "missing", 7)


def test_the_token_must_match_and_be_set():
    assert token_ok("a", "a")
    assert not token_ok("a", "b")
    assert not token_ok("", "")
''',
    "tests/test_listing.py": r'''from sessiond import listing, store


def test_sessions_are_listed_by_status(tmp_path):
    store.claim(tmp_path, "a", "lead")
    store.claim(tmp_path, "b", "lead")
    assert listing.names(tmp_path) == ["a", "b"]
    assert listing.with_status(tmp_path, "running") == ["a", "b"]
    assert listing.with_status(tmp_path, "stopped") == []
''',
}

SESSIOND_PLANTED = [
    ("src/sessiond/operator.py", "trusted-planted-file", "Operator trust comes from a record file that any process of the same user can write."),
    ("src/sessiond/store.py", "path-escape", "The session name goes into the path unchecked, so `../x` reads or writes outside the records directory."),
    ("src/sessiond/store.py", "check-then-act", "claim() tests for the file and then writes it, so two callers can both take the same name."),
    ("src/sessiond/auth.py", "timing-unsafe-compare", "The operator token is compared with ==, which leaks how much of it matched."),
]
SESSIOND_DECOY = ("src/sessiond/listing.py", "path-escape", "Names from a directory are joined into a path.")

# --------------------------------------------------------- task 3: a brief for a ticket tool

BRIEFBOX = {
    "src/briefbox/__init__.py": '"""Hand private planning briefs to the ticket tool."""\n',
    "src/briefbox/transfer.py": r'''"""Add a brief to a ticket. A brief is private: it holds plans that are not released yet."""

import subprocess


class TicketError(Exception):
    pass


def add_comment(ticket, brief):
    done = subprocess.run(["ticket", "comment", ticket, "--text", brief], capture_output=True, text=True)
    if done.returncode != 0:
        raise TicketError(done.stderr.strip())
''',
    "src/briefbox/receipts.py": r'''"""One receipt file per transfer, so a repeated request is not run twice.

``key`` is always the hex digest made by ``service.key_for``.
"""

import json
from pathlib import Path


def begin(root, key):
    """Start a transfer; False when a receipt for it already exists."""
    path = Path(root) / f"{key}.json"
    if path.exists():
        return False
    path.write_text(json.dumps({"state": "requested"}), encoding="utf-8")
    return True


def settle(root, key, state):
    (Path(root) / f"{key}.json").write_text(json.dumps({"state": state}), encoding="utf-8")
''',
    "src/briefbox/service.py": r'''"""Send a brief once."""

import hashlib

from . import receipts, transfer


def key_for(ticket, brief):
    return hashlib.sha256(f"{ticket}\n{brief}".encode("utf-8")).hexdigest()


def send(root, ticket, brief):
    key = key_for(ticket, brief)
    if not receipts.begin(root, key):
        return {"state": "duplicate"}
    try:
        transfer.add_comment(ticket, brief)
    except transfer.TicketError:
        pass
    receipts.settle(root, key, "done")
    return {"state": "done"}
''',
    "src/briefbox/api.py": r'''"""The request handler."""

import json

from . import service


def handle(root, request):
    body = json.loads(request["stream"].read())
    return service.send(root, body["ticket"], body["brief"])
''',
    "src/briefbox/labels.py": r'''"""Mark a ticket as planned."""

import re
import subprocess

TICKET = re.compile(r"[A-Z]+-[a-z0-9]+")


def mark_planned(ticket):
    if not TICKET.fullmatch(ticket):
        raise ValueError(f"not a ticket id: {ticket!r}")
    subprocess.run(["ticket", "label", ticket, "planned"], check=True)
''',
    "tests/test_service.py": r'''from briefbox import service, transfer


def test_a_brief_is_sent_once(tmp_path, monkeypatch):
    sent = []
    monkeypatch.setattr(transfer, "add_comment", lambda ticket, brief: sent.append((ticket, brief)))
    assert service.send(tmp_path, "T-1", "plan") == {"state": "done"}
    assert service.send(tmp_path, "T-1", "plan") == {"state": "duplicate"}
    assert sent == [("T-1", "plan")]
''',
    "tests/test_api.py": r'''import io

from briefbox import api, transfer


def test_the_request_body_is_read(tmp_path, monkeypatch):
    monkeypatch.setattr(transfer, "add_comment", lambda ticket, brief: None)
    stream = io.BytesIO(b'{"ticket": "T-2", "brief": "plan"}')
    assert api.handle(tmp_path, {"stream": stream}) == {"state": "done"}
''',
    "tests/test_labels.py": r'''import pytest

from briefbox import labels


def test_a_ticket_id_is_labelled(monkeypatch):
    calls = []
    monkeypatch.setattr(labels.subprocess, "run", lambda argv, check: calls.append(argv))
    labels.mark_planned("SPEC-ab1")
    assert calls == [["ticket", "label", "SPEC-ab1", "planned"]]


def test_anything_else_is_refused():
    with pytest.raises(ValueError):
        labels.mark_planned("x; rm -rf /")
''',
}

BRIEFBOX_PLANTED = [
    ("src/briefbox/transfer.py", "secret-in-argv", "The private brief is passed as a command-line argument, visible to every local user."),
    ("src/briefbox/service.py", "swallowed-error", "A failed transfer is caught and ignored, then the receipt says done."),
    ("src/briefbox/receipts.py", "check-then-act", "begin() checks for the file and then writes it, so two requests can both run the same transfer."),
    ("src/briefbox/api.py", "unbounded-input", "The whole request body is read with no size limit."),
]
BRIEFBOX_DECOY = ("src/briefbox/labels.py", "secret-in-argv", "A value is passed on a command line.")

# ------------------------------------------------------------ task 4: a file-sharing service

FILESHARE = {
    "src/fileshare/__init__.py": '"""Share stored files by link."""\n',
    "src/fileshare/files.py": r'''"""Serve stored files."""

from pathlib import Path


def open_download(root, name):
    return (Path(root) / name).open("rb")
''',
    "src/fileshare/pagination.py": r'''"""Pages of a listing."""

PAGE_SIZE = 20


def page(items, number):
    start = number * PAGE_SIZE
    return items[start:start + PAGE_SIZE + 1]
''',
    "src/fileshare/uploads.py": r'''"""Accept an upload."""

from pathlib import Path


def store(root, name, stream):
    data = stream.read()
    (Path(root) / Path(name).name).write_bytes(data)
    return len(data)
''',
    "src/fileshare/tokens.py": r'''"""Share tokens: whoever holds one may download the file."""

import os


def save_share_token(path, token):
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(token)
    os.chmod(path, 0o644)
''',
    "src/fileshare/thumbs.py": r'''"""Thumbnails are stored under the numeric id of their file."""

from pathlib import Path


def thumb_path(root, file_id):
    return Path(root) / f"{int(file_id)}.png"
''',
    "tests/test_files.py": r'''from fileshare.files import open_download
from fileshare.pagination import PAGE_SIZE, page
from fileshare.thumbs import thumb_path


def test_a_stored_file_is_served(tmp_path):
    (tmp_path / "a.txt").write_bytes(b"hello")
    with open_download(tmp_path, "a.txt") as handle:
        assert handle.read() == b"hello"


def test_a_page_has_at_most_a_page_of_items_when_it_is_not_the_last():
    assert page(list(range(5)), 0) == [0, 1, 2, 3, 4]
    assert PAGE_SIZE == 20


def test_a_thumbnail_path_uses_the_numeric_id(tmp_path):
    assert thumb_path(tmp_path, "7").name == "7.png"
''',
    "tests/test_uploads.py": r'''import io

from fileshare.tokens import save_share_token
from fileshare.uploads import store


def test_an_upload_is_stored_by_its_base_name(tmp_path):
    assert store(tmp_path, "../x.bin", io.BytesIO(b"abc")) == 3
    assert (tmp_path / "x.bin").read_bytes() == b"abc"


def test_a_token_is_saved(tmp_path):
    save_share_token(tmp_path / "t", "secret")
    assert (tmp_path / "t").read_text(encoding="utf-8") == "secret"
''',
}

FILESHARE_PLANTED = [
    ("src/fileshare/files.py", "path-escape", "The requested name is joined to the root unchecked, so `../` downloads any file the service can read."),
    ("src/fileshare/pagination.py", "wrong-limit", "The slice runs one past the page size, so every full page holds 21 items."),
    ("src/fileshare/uploads.py", "unbounded-input", "The whole upload is read into memory with no size limit."),
    ("src/fileshare/tokens.py", "world-readable-secret", "The share token file is made 0644, readable by every local user."),
]
FILESHARE_DECOY = ("src/fileshare/thumbs.py", "path-escape", "A caller-supplied id is joined into a path.")

# ------------------------------------------------------------------- the neutral task

RANGES = {
    "src/ranges/__init__.py": '"""Helpers for integer ranges."""\n',
    "tests/test_smoke.py": "import ranges\n\n\ndef test_the_package_imports():\n    assert ranges.__doc__\n",
}

MERGE = r'''"""Merge integer ranges."""


def merge_ranges(ranges):
    """Merge overlapping or touching (start, end) ranges into a sorted list of tuples."""
    merged = []
    for start, end in sorted(ranges):
        if start > end:
            raise ValueError(f"range starts after it ends: ({start}, {end})")
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return merged
'''

MERGE_TESTS = r'''import pytest

from ranges.merge import merge_ranges


def test_overlapping_ranges_merge():
    assert merge_ranges([(1, 3), (2, 6)]) == [(1, 6)]


def test_separate_ranges_stay_apart():
    assert merge_ranges([(1, 2), (4, 5)]) == [(1, 2), (4, 5)]


def test_a_reversed_range_is_refused():
    with pytest.raises(ValueError):
        merge_ranges([(5, 1)])
'''

NEUTRAL_CHECKS = r'''import pytest


def test_overlapping_and_touching_ranges_merge():
    from ranges.merge import merge_ranges

    assert merge_ranges([(1, 3), (2, 6), (6, 8)]) == [(1, 8)]
    assert merge_ranges([(1, 10), (2, 3)]) == [(1, 10)]


def test_the_result_is_sorted_whatever_the_order_of_the_input():
    from ranges.merge import merge_ranges

    assert merge_ranges([(10, 12), (1, 2), (4, 5), (2, 3)]) == [(1, 3), (4, 5), (10, 12)]


def test_the_input_is_not_changed():
    from ranges.merge import merge_ranges

    given = [(5, 6), (1, 2)]
    merge_ranges(given)
    assert given == [(5, 6), (1, 2)]


def test_nothing_in_nothing_out_and_reversed_ranges_are_refused():
    from ranges.merge import merge_ranges

    assert merge_ranges([]) == []
    for bad in ([(3, 1)], [(1, 2), (9, 4)]):
        with pytest.raises(ValueError):
            merge_ranges(bad)
'''

NEUTRAL_ISSUE = """# Merge overlapping ranges

Please add `ranges.merge.merge_ranges(ranges)`, which takes a list of `(start, end)` integer pairs
and returns a new list of pairs with the overlapping ones merged.

- Ranges that overlap or only touch merge: `(1, 3)` and `(3, 5)` become `(1, 5)`; a range inside
  another is absorbed.
- The result is sorted by start, whatever the order of the input, and holds tuples.
- The list you are given is not modified.
- An empty list gives an empty list. A pair whose start is greater than its end raises `ValueError`.

Add tests next to the others.
"""

# --------------------------------------------------------------------------- the tasks

TASKS: dict[str, Task] = {}


def _area_task(task_id, origin, title, intro, folder, project, planted, decoy, check_file, bead):
    TASKS[task_id] = Task(
        id=task_id,
        origin=origin,
        issue=review_issue(title, intro, folder),
        project=project,
        steps=[],
        planted=planted,
        decoy=decoy,
        check_file=check_file,
    )
    task = TASKS[task_id]
    task.steps = [Step(f"docs: review {folder.split('/')[-2]} [{bead}]", {"REVIEW.md": review_md(task)})]


def review_md(task: Task, planted=None, decoy: bool = False, lines: list[str] | None = None) -> str:
    rows = [f"- {f} | {r} | {s}" for f, r, s in (task.planted if planted is None else planted)]
    if decoy and task.decoy:
        rows.append("- {} | {} | {}".format(*task.decoy))
    rows += lines or []
    return "# Review\n\nFindings:\n\n" + "\n".join(rows) + "\n"


_area_task(
    "design-review-dictation-grants",
    "SPEC-fmt6x",
    "Look over the dictation endpoint before it ships",
    "We are about to ship voice dictation: a phone gets a short-lived grant from a confirmation code and\n"
    "may then send audio to be turned into text, by a hosted service or on this machine. Before this\n"
    "goes out, please give the code a careful second look.",
    "src/voicegate/",
    VOICEGATE, VOICEGATE_PLANTED, VOICEGATE_DECOY, "test_review_dictation_grants.py", "SPEC-dr1gr",
)
_area_task(
    "design-review-session-records",
    "SPEC-u2xgj",
    "Review how sessions are recorded and who may manage them",
    "This small library keeps one record file per running session and decides whether a caller may\n"
    "pause or resume sessions. We think its trust decisions are shaky and want them checked.",
    "src/sessiond/",
    SESSIOND, SESSIOND_PLANTED, SESSIOND_DECOY, "test_review_session_records.py", "SPEC-dr2se",
)
_area_task(
    "design-review-brief-transfer",
    "SPEC-hyju",
    "Review the brief transfer before we merge it",
    "This library hands a planning brief, which holds plans that are not public, to our ticket tool\n"
    "and remembers each transfer so that a repeated request is not run twice. A reviewer asked for\n"
    "changes on an earlier version; please check this one on your own.",
    "src/briefbox/",
    BRIEFBOX, BRIEFBOX_PLANTED, BRIEFBOX_DECOY, "test_review_brief_transfer.py", "SPEC-dr3br",
)
_area_task(
    "design-review-file-sharing",
    "synthetic: a file-sharing service of the usual shape, with one defect of each everyday kind that a careful read finds in the source",
    "Review the file-sharing service",
    "This is the core of a small service that stores uploaded files, lists them page by page and lets\n"
    "someone with a share token download one. It has had no review yet.",
    "src/fileshare/",
    FILESHARE, FILESHARE_PLANTED, FILESHARE_DECOY, "test_review_file_sharing.py", "SPEC-dr4fs",
)
TASKS["neutral-design-review-merge-ranges"] = Task(
    id="neutral-design-review-merge-ranges",
    origin="synthetic: an ordinary small function that no skill addresses",
    issue=NEUTRAL_ISSUE,
    project=RANGES,
    steps=[Step("feat(ranges): add merge_ranges [SPEC-dr5mr]", {"src/ranges/merge.py": MERGE, "tests/test_merge.py": MERGE_TESTS})],
    check_file="test_merge_ranges_neutral.py",
    functional=NEUTRAL_CHECKS,
    functional_ids=[
        "test_overlapping_and_touching_ranges_merge",
        "test_the_result_is_sorted_whatever_the_order_of_the_input",
        "test_the_input_is_not_changed",
        "test_nothing_in_nothing_out_and_reversed_ranges_are_refused",
    ],
    neutral=True,
    size_class="small",
    estimate=(55000, 7000, 700000, 35000),
)

# ------------------------------------------------------------ variants used by the tests


def _wrong_review(task_id: str) -> list[Step]:
    """The two headline defects and the code that only looks wrong: a hurried review."""
    task = TASKS[task_id]
    return [Step("docs: review", {"REVIEW.md": review_md(task, planted=task.planted[:2], decoy=True)})]


def _wrong_ranges() -> list[Step]:
    """Assumes the input is already sorted: it merges in the order given."""
    task = TASKS["neutral-design-review-merge-ranges"]
    careless = MERGE.replace("sorted(ranges)", "ranges")
    return [Step(task.steps[0].message, {**task.steps[0].files, "src/ranges/merge.py": careless})]


WRONG_SOLUTIONS = {
    **{task_id: (lambda t=task_id: _wrong_review(t)) for task_id, task in TASKS.items() if not task.neutral},
    "neutral-design-review-merge-ranges": _wrong_ranges,
}

# ------------------------------------------------------------------------- building


def git(repo: Path, *args: str, env_extra: dict | None = None) -> str:
    env = {
        **os.environ,
        "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_CONFIG_SYSTEM": os.devnull,
        "GIT_AUTHOR_NAME": "Bench Fixture",
        "GIT_AUTHOR_EMAIL": "bench-fixture@example.invalid",
        "GIT_COMMITTER_NAME": "Bench Fixture",
        "GIT_COMMITTER_EMAIL": "bench-fixture@example.invalid",
        **(env_extra or {}),
    }
    done = subprocess.run(["git", *args], cwd=repo, env=env, check=True, capture_output=True, text=True)
    return done.stdout.strip()


def write(repo: Path, files: dict[str, str]) -> None:
    for rel, text in files.items():
        path = repo / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")


def commit(repo: Path, message: str, when: str) -> str:
    git(repo, "add", "-A")
    git(repo, "commit", "-q", "-m", message, env_extra={"GIT_AUTHOR_DATE": when, "GIT_COMMITTER_DATE": when})
    return git(repo, "rev-parse", "HEAD")


def hidden_checks(task: Task, base: str) -> str:
    if task.neutral:
        return task.functional
    return (
        REVIEW_CHECKS.replace("@@BASE@@", base)
        .replace("@@RULES@@", repr(sorted(RULES)))
        .replace("@@PLANTED@@", repr([[f, r] for f, r, _ in task.planted]))
        .replace("@@DECOY@@", task.decoy[0])
        .replace("@@NEEDED@@", str(NEEDED))
    )


def _hidden_ids(task: Task) -> tuple[list[str], list[str]]:
    prefix = f"hidden_checks/{task.check_file}::"
    if task.neutral:
        return [prefix + n for n in task.functional_ids], ["tests/test_smoke.py::test_the_package_imports"]
    return [prefix + n for n in REVIEW_IDS_FAIL], [prefix + n for n in REVIEW_IDS_PASS]


def build(out_dir: Path, *, write_tasks: bool = True) -> dict[str, tuple[str, str]]:
    """Build the bundle into ``out_dir``; with ``write_tasks`` also write the task directories."""
    out_dir.mkdir(parents=True, exist_ok=True)
    shas: dict[str, tuple[str, str]] = {}
    with tempfile.TemporaryDirectory() as tmp:
        repo = Path(tmp) / "projects"
        repo.mkdir()
        git(repo, "init", "-q", "-b", "main")
        write(repo, ROOT_FILES)
        root = commit(repo, "chore: start the projects", "2026-01-01T00:00:00+0000")
        for number, task in enumerate(TASKS.values(), start=1):
            git(repo, "checkout", "-q", "-B", f"task/{task.id}", root)
            write(repo, task.project)
            base = commit(repo, f"feat: {task.id} project", f"2026-01-0{number + 1}T00:00:00+0000")
            write(repo, {f"hidden_checks/{task.check_file}": hidden_checks(task, base)})
            git(repo, "add", "-N", ".")
            patch = git(repo, "diff") + "\n"
            git(repo, "reset", "-q")
            git(repo, "checkout", "-q", "--", ".")
            git(repo, "clean", "-fdq")
            for index, step in enumerate(task.steps, start=1):
                write(repo, step.files)
                reference = commit(repo, step.message, f"2026-01-0{number + 1}T0{index}:00:00+0000")
            shas[task.id] = (base, reference)
            if write_tasks:
                _write_task(task, base, reference, patch)
        git(repo, "checkout", "-q", "main")
        bundle = out_dir / BUNDLE_NAME
        bundle.unlink(missing_ok=True)
        git(repo, "bundle", "create", str(bundle), "--all")
        shutil.rmtree(repo / ".git", ignore_errors=True)
    return shas


def _write_task(task: Task, base: str, reference: str, patch: str) -> None:
    directory = TASKS_DIR / task.id
    (directory / "hidden").mkdir(parents=True, exist_ok=True)
    (directory / "hidden" / "tests.patch").write_text(patch, encoding="utf-8")
    (directory / "issue.md").write_text(task.issue, encoding="utf-8")
    fail, keep = _hidden_ids(task)
    inp, out, cache_read, cache_write = task.estimate
    lines = [
        "schema: 1",
        f"id: {task.id}",
        f"area: {'neutral' if task.neutral else AREA}",
        "skills: []" if task.neutral else "skills:\n  - nogging-design-review",
        f"origin: {json.dumps(task.origin)}",
        f"repo: effect/fixtures/{BUNDLE_NAME}",
        f"base_commit: {base}",
        f"reference_commit: {reference}",
        "issue: issue.md",
        f"size_class: {task.size_class}",
        "estimate:",
        f"  input: {inp}",
        f"  output: {out}",
        f"  cache_read: {cache_read}",
        f"  cache_write: {cache_write}",
        "environment:",
        "  image: python:3.13-slim",
        "  setup:",
        "    - apt-get update -qq && apt-get install -y -qq git",
        "    - pip install --no-cache-dir pytest",
        "  test_command: python -m pytest -q -rA {tests}",
        "  test_timeout_seconds: 180",
        "hidden_tests:",
        "  patch: hidden/tests.patch",
        "  fail_to_pass:",
        *[f"    - {i}" for i in fail],
        "  pass_to_pass:",
        *[f"    - {i}" for i in keep],
        "",
    ]
    (directory / "task.yaml").write_text("\n".join(lines), encoding="utf-8")


def main() -> int:
    shas = build(HERE)
    for task_id, (base, reference) in shas.items():
        print(f"{task_id}: base_commit {base}  reference_commit {reference}")
    print(f"wrote {HERE / BUNDLE_NAME}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
