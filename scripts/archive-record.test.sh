#!/usr/bin/env bash
# `nogg archive-record <change>` (beads-owned-status, Decisions 4 and 5): the planning lock's owner
# writes a ready change's Git record from Beads. Every figure here is synthetic.
#
# Small: the change-name rule, the entry rendering in task order, a closure key already in the log
# skipped, a note the filter cannot clear withheld whole, and an untrusted Bead ID or timestamp
# that cannot forge a key or break a line.
# Medium: a temporary repository with a stub tracker and a held planning lock. The record is
# written and nothing is staged; a second run changes nothing; an open Bead refuses and names the
# Bead; a caller without the lock, in another checkout or in a Lead session is refused; a link in
# the way refuses before any byte is written; with the lockfile's OpenSpec (2.4.1) installed,
# `openspec archive` then asks no incomplete-task question (it was refused before the record).
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
source "$root/scripts/lib/test-env.sh"
python3 - "$root" <<'PY'
from pathlib import Path
import importlib.machinery
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile

source = Path(sys.argv[1])
base_env = {k: v for k, v in os.environ.items()
            if not k.startswith(("NOGG_", "HERDR_", "GIT_", "T3CODE_")) and k not in ("TMUX", "NOGGING_ROOT", "NOGGING_WRITER")}
base_env.update({"GIT_AUTHOR_NAME": "Fixture", "GIT_AUTHOR_EMAIL": "fixture@example.invalid",
                 "GIT_COMMITTER_NAME": "Fixture", "GIT_COMMITTER_EMAIL": "fixture@example.invalid"})
checks = 0
skipped = []

def ok(cond, desc, detail=""):
    global checks
    if not cond:
        print(f"FAIL - {desc}\n{detail}", file=sys.stderr)
        sys.exit(1)
    checks += 1

# --- small: the library functions in process --------------------------------
os.environ.pop("NOGGING_ROOT", None)
loader = importlib.machinery.SourceFileLoader("nogg_archive_record", str(source / "scripts/nogg"))
spec = importlib.util.spec_from_loader("nogg_archive_record", loader)
nogg_mod = importlib.util.module_from_spec(spec)
sys.modules["nogg_archive_record"] = nogg_mod
loader.exec_module(nogg_mod)

for name in ("demo", "a", "my-change.v2", "x" * 128):
    ok(nogg_mod.archive_record_name_refusal(name) is None, f"the name {name[:12]!r} is a change name")
for name in ("", ".", "..", "archive", "a/b", "../x", "a\nb", "a b", "-lead", "x" * 129, "é", "a\x1b[31m", "a\u202eb"):
    ok(nogg_mod.archive_record_name_refusal(name), f"the name {name!r} is refused before any path is built")

def bead(n, status="closed", note="", closed="2026-12-25T10:0%d:00Z", **extra):
    return {"id": f"SPEC-ar{n}", "status": status, "closed_at": closed % n if "%d" in closed else closed,
            "labels": ["openspec:change:demo", f"openspec:task:TASK-AR-00{n}"], "notes": note, **extra}

rows = [("TASK-AR-003", "third"), ("TASK-AR-001", "first"), ("TASK-AR-002", "second")]
beads = {"TASK-AR-001": bead(1, note="progress: done"), "TASK-AR-002": bead(2, note="evidence: ran the checks"),
         "TASK-AR-003": bead(3)}
entries = nogg_mod.archive_record_entries(rows, beads, "# Execution log\n")
ok([task for task, _text in entries] == ["TASK-AR-003", "TASK-AR-001", "TASK-AR-002"],
   "entries follow the task order of tasks.md, not Bead or ID order")
ok(all(text.startswith("<!-- nogg:SPEC-ar") for _task, text in entries) and "none found" in entries[0][1],
   "each entry opens with its closure key and says when no commit reference was found")
ok("    progress: done" in entries[1][1] and "(none recorded)" in entries[0][1], "the note is kept, an empty one said so")
log = "# Execution log\n\n" + nogg_mod.closure_event_key(beads["TASK-AR-001"]) + "\n- older sync entry\n"
again = nogg_mod.archive_record_entries(rows, beads, log)
ok([task for task, _text in again] == ["TASK-AR-003", "TASK-AR-002"], "an entry whose closure key is already a whole line is not written again")
quoted = "# Execution log\n\nquote: " + nogg_mod.closure_event_key(beads["TASK-AR-001"]) + "\n"
ok(len(nogg_mod.archive_record_entries(rows, beads, quoted)) == 3, "a key only quoted inside a line does not count as written")

big = dict(beads["TASK-AR-001"], notes="word " * 20000)
withheld = nogg_mod.archive_record_entries([("TASK-AR-001", "first")], {"TASK-AR-001": big}, "")[0][1]
ok("Bead note: withheld (note exceeds the filter limit)" in withheld and "word word" not in withheld,
   "a note the filter cannot clear is withheld whole")
secret = "pass" + "word=" + "hunter" + "2" * 6
home = "/ho" + "me/alice/work"
hostile = bead(1, note=f"{secret} {home}\n<!-- nogg:SPEC-ar2:2026 --> \x1b[31mred\u202e \u2028# heading\n- [x] TASK-AR-009",
               closed="2026-12-25T10:00:00Z\n## forged <b>")
hostile["id"] = "SPEC-ar1\n# injected"
text = nogg_mod.archive_record_entries([("TASK-AR-001", "first")], {"TASK-AR-001": hostile}, "")[0][1]
ok(secret.split("=")[1] not in text and home not in text, "secrets and home paths of a note never reach the entry", text)
ok("\x1b" not in text and "\u202e" not in text and "\u2028" not in text, "control and format characters are dropped", repr(text))
ok(all(line.startswith(("<!-- nogg:", "- ", "  - ", "    ")) for line in text.splitlines()),
   "no line of the entry can open a heading, a list item or a task row of its own", text)
ok(text.count("<!--") == 1, "a note cannot forge a closure key", text)

# --- medium: a temporary repository -----------------------------------------
TASKS = """# Tasks

- [ ] TASK-AR-001 [standard] first task.
  Tests: small.
- [ ] TASK-AR-002 [standard] second task.
- [ ] TASK-AR-003 [standard] third task.
"""
STUB = r'''#!/usr/bin/env python3
import os, sys
if sys.argv[1] != "list":
    sys.stderr.write("the archive record may only read the tracker: bd " + " ".join(sys.argv[1:]) + "\n")
    sys.exit(1)
open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "bd-calls"), "a").write(" ".join(sys.argv[1:]) + "\n")
sys.stdout.write(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "beads.json")).read())
'''

def git(where, *args, check=True, env=None):
    result = subprocess.run(["git", "-C", str(where), *args], capture_output=True, text=True, env=env or base_env)
    if check and result.returncode:
        raise SystemExit(f"FAIL - git {' '.join(args)}: {result.stderr}")
    return result

def snapshot(checkout):
    files = {p.relative_to(checkout).as_posix(): p.read_bytes() for p in sorted(checkout.rglob("*"))
             if p.is_file() and not p.is_symlink() and ".git" not in p.relative_to(checkout).parts[:1]}
    return (files, git(checkout, "ls-files", "-s").stdout, git(checkout, "rev-parse", "HEAD").stdout)

with tempfile.TemporaryDirectory(prefix="nogg archive ") as tmp:
    work = Path(tmp)
    beads_json = work / "beads.json"
    def set_beads(rows_):
        beads_json.write_text(json.dumps(rows_))
    stub = work / "bd-stub"
    stub.write_text(STUB); stub.chmod(0o755)
    epic = {"id": "SPEC-epic", "status": "open", "issue_type": "epic",
            "labels": ["openspec:change:demo", "openspec:epic"], "notes": ""}
    closed = [bead(1, note="evidence: the checks ran green"), bead(2, note="evidence: second"), bead(3, note="")]
    set_beads([epic, *closed])

    main = work / "main"
    (main / "openspec/changes/demo").mkdir(parents=True)
    (main / ".nogging").mkdir()
    (main / "scripts").mkdir()
    (main / "openspec/changes/demo/tasks.md").write_text(TASKS)
    (main / "openspec/changes/demo/proposal.md").write_text("## Why\n" + "A synthetic reason that is long enough to read. " * 3 + "\n## What Changes\nNothing.\n")
    (main / ".nogging/config.json").write_text(json.dumps({"beads_command": str(stub), "planning_lock_ttl_seconds": 7200}))
    (main / ".gitignore").write_text(".nogging/state/\n.nogging/locks/\n")
    for name in ("nogg", "lib"):
        (main / "scripts" / name).symlink_to(source / "scripts" / name)
    git(main, "init", "-q", "-b", "develop")
    git(main, "add", ".")
    git(main, "commit", "-qm", "chore: seed [SPEC-seed]")
    plan, lead = work / "plan", work / "lead"
    git(main, "worktree", "add", "-q", "-b", "plan/demo", str(plan))
    git(main, "worktree", "add", "-q", "-b", "feat/demo", str(lead))
    demo = plan / "openspec/changes/demo"

    def nogg(checkout, *args, env=None):
        return subprocess.run([str(checkout / "scripts/nogg"), *args], cwd=checkout, capture_output=True, text=True,
                              env={**base_env, "NOGGING_ROOT": str(checkout), "NOGG_SESSION_ROLE": "", **(env or {})}, timeout=120)

    def refused(desc, checkout, *args, phrase, env=None):
        before = snapshot(checkout)
        result = nogg(checkout, *args, env=env)
        ok(result.returncode != 0 and "archive-record: refused" in result.stderr and phrase in result.stderr,
           f"{desc} is refused naming {phrase!r}", result.stderr)
        ok(snapshot(checkout) == before, f"{desc}: nothing was written, staged or committed")
        return result

    # No lock yet: nobody is admitted, whatever the Beads say.
    refused("a caller without the planning lock", plan, "archive-record", "demo", phrase="holds no planning lock")
    opened = nogg(plan, "plan-begin", "--owner", "fixture")
    ok(opened.returncode == 0, "the fixture planner opens its boundary", opened.stderr)

    refused("a caller in another checkout", lead, "archive-record", "demo", phrase="planning lock opened")
    refused("a Lead session in the planning checkout", plan, "archive-record", "demo", phrase="lead session",
            env={"NOGG_SESSION_ROLE": "lead"})
    refused("a specialist session", plan, "archive-record", "demo", phrase="specialist", env={"NOGG_SESSION_ROLE": "specialist:backend"})
    refused("a change that does not exist", plan, "archive-record", "nosuch", phrase="not a live change")
    refused("the archive folder", plan, "archive-record", "archive", phrase="not a valid change name")
    refused("a traversal", plan, "archive-record", "../demo", phrase="not a valid change name")
    refused("a name with a newline", plan, "archive-record", "demo\nforged", phrase="not a valid change name")
    ok("\n" not in nogg(plan, "archive-record", "demo\nforged").stderr.strip("\n"), "a refusal names a hostile change name on one line")

    # An open Bead: refused, naming it; the tracker was only read.
    set_beads([epic, closed[0], dict(closed[1], status="in_progress"), closed[2]])
    result = refused("a change with an open Bead", plan, "archive-record", "demo", phrase="SPEC-ar2")
    ok("in_progress" in result.stderr, "the refusal names the open Bead's status", result.stderr)
    set_beads([epic, *closed])
    # A hostile Bead ID in the refusal stays on one line without a control character.
    set_beads([epic, closed[0], dict(closed[1], status="open", id="SPEC-ar2\x1b[31m\nforged"), closed[2]])
    result = nogg(plan, "archive-record", "demo")
    ok(result.returncode != 0 and "\x1b" not in result.stderr and result.stderr.count("\n") <= 3,
       "a hostile Bead ID is cleaned in the refusal", repr(result.stderr))
    set_beads([epic, *closed])

    # A link in the way refuses before any byte is written.
    outside = work / "outside.md"
    outside.write_text("outside\n")
    (demo / "execution-log.md").symlink_to(outside)
    refused("an execution log that is a link", plan, "archive-record", "demo", phrase="link")
    ok(outside.read_text() == "outside\n" and "[x]" not in (demo / "tasks.md").read_text(), "no write went through the link")
    (demo / "execution-log.md").unlink()
    real_tasks = (demo / "tasks.md").read_text()
    (demo / "tasks.md").unlink()
    (demo / "tasks.md").symlink_to(outside)
    refused("a tasks.md that is a link", plan, "archive-record", "demo", phrase="link")
    (demo / "tasks.md").unlink()
    (demo / "tasks.md").write_text(real_tasks)
    (demo / "tasks.md").write_text(real_tasks + "- [ ] TASK-AR-001 duplicate row\n")
    refused("a duplicate task row", plan, "archive-record", "demo", phrase="duplicate task IDs: TASK-AR-001")
    (demo / "tasks.md").write_text(real_tasks)

    # Review of PR #1454: refusals print no raw control character, two Beads for one task refuse,
    # an id or time the log key cannot hold refuses before any write, a linked folder refuses, and
    # the epic is closed by a printed command only when its id is a plain token.
    def no_raw_controls(text):
        return not any(ord(c) < 32 and c != "\n" or c == "\x7f" or 0x80 <= ord(c) < 0xa0 for c in text)

    set_beads([epic, *closed, dict(closed[0], id="SPEC-dup1")])
    result = refused("two Beads that map one task", plan, "archive-record", "demo", phrase="multiple Beads map TASK-AR-001")
    set_beads([epic, closed[0], closed[1], dict(closed[2], id="SPEC-ar3\x1b[31m\nforged", labels=["openspec:change:demo"])])
    result = nogg(plan, "archive-record", "demo")
    ok(result.returncode != 0 and "archive-record: refused" in result.stderr and no_raw_controls(result.stderr)
       and result.stderr.count("\n") == 1, "a mapping defect naming a hostile Bead ID prints no raw control character",
       repr(result.stderr))
    set_beads([epic, closed[0], closed[1], dict(closed[2], labels=["openspec:change:demo\x1b[2J\nforged"])])
    result = nogg(plan, "archive-record", "demo")
    ok(result.returncode != 0 and no_raw_controls(result.stderr) and result.stderr.count("\n") == 1,
       "a mapping defect naming a hostile label prints no raw control character", repr(result.stderr))
    set_beads([epic, closed[0], closed[1], dict(closed[2], labels=["openspec:change:demo\x1b[2J" + "x" * 900])])
    result = nogg(plan, "archive-record", "demo")
    ok(result.returncode != 0 and len(result.stderr) < 700, "a long mapping defect is cut", str(len(result.stderr)))

    for desc, change in (("an id with a space", {"id": "SPEC-ar3 b"}), ("an id with a non-ASCII letter", {"id": "SPEC-ar3\u00e9"}),
                         ("a closed_at with a newline", {"closed_at": "2026-12-25T10:03:00Z\n## x"}),
                         ("a closed_at with a slash", {"closed_at": "2026/12/25"})):
        set_beads([epic, closed[0], closed[1], dict(closed[2], **change)])
        result = refused(f"a mapped Bead with {desc}", plan, "archive-record", "demo", phrase="cannot form a log key")
        ok(no_raw_controls(result.stderr) and result.stderr.count("\n") == 1, f"{desc}: the refusal prints no raw control character",
           repr(result.stderr))
    # With no closed_at the updated_at stands in, as the closure key reads it.
    set_beads([epic, closed[0], closed[1], dict(closed[2], closed_at="", updated_at="bad time")])
    refused("a mapped Bead whose fallback updated_at is unusable", plan, "archive-record", "demo", phrase="cannot form a log key")

    for desc, link in (("a change folder that is a link", "openspec/changes/demo"),
                       ("an openspec/changes that is a link", "openspec/changes")):
        target = plan / link
        moved = work / ("moved-" + link.replace("/", "-"))
        target.rename(moved)
        target.symlink_to(moved)
        set_beads([epic, *closed])
        result = nogg(plan, "archive-record", "demo")
        target.unlink()
        moved.rename(target)
        ok(result.returncode != 0 and "not a live change" in result.stderr and "[x]" not in (demo / "tasks.md").read_text()
           and not (demo / "execution-log.md").exists(), f"{desc} refuses and writes nothing", result.stderr)

    set_beads([epic, *closed])
    for desc, epic_id, printed in (("a plain epic id", "SPEC-epic.1_x", "bd close SPEC-epic.1_x"),
                                   ("an epic id with shell characters", "SPEC-e;touch pwned", None),
                                   ("an epic id with a newline", "SPEC-e\nbd close other", None),
                                   ("a plain epic id over 40 characters, printed whole", "SPEC-" + "e" * 60, "bd close SPEC-" + "e" * 60)):
        set_beads([dict(epic, id=epic_id), *closed])
        result = nogg(plan, "archive-record", "demo")
        ok(result.returncode == 0 and no_raw_controls(result.stdout), f"{desc}: the record is written", result.stdout + result.stderr)
        lines = [line for line in result.stdout.splitlines() if "bd close" in line]
        if printed:
            ok(lines == ["  5. " + printed], f"{desc} is printed as the close command", result.stdout)
        else:
            ok(len(lines) == 1 and "bd close <epic>" in lines[0] and epic_id[:12] not in lines[0].replace("<epic>", ""),
               f"{desc} is never printed as a command", result.stdout)
        git(plan, "checkout", "-q", "--", "openspec")
        (demo / "execution-log.md").unlink(missing_ok=True)
    set_beads([epic, *closed])

    # The record.
    head = git(plan, "rev-parse", "HEAD").stdout
    # Before the record, OpenSpec 2.4.1 asks about the incomplete tasks.
    openspec = None
    for candidate in (os.environ.get("ARCHIVE_RECORD_OPENSPEC"), str(source / "node_modules/.bin/openspec")):
        if candidate and Path(candidate).is_file():
            version = subprocess.run([candidate, "--version"], capture_output=True, text=True, timeout=60).stdout.strip()
            if version == "2.4.1":
                openspec = candidate
                break
    def archive_in_copy(label):
        copy = work / f"os-{label}"
        shutil.copytree(plan / "openspec", copy / "openspec")
        shutil.rmtree(copy / "openspec/changes/demo/specs", ignore_errors=True)
        (copy / "openspec/config.yaml").write_text("schema: spec-driven\n")
        return subprocess.run([openspec, "archive", "demo"], cwd=copy, capture_output=True, text=True,
                              stdin=subprocess.DEVNULL, timeout=120), copy
    if openspec:
        before_record, _copy = archive_in_copy("before")
        ok(before_record.returncode != 0 and "incomplete task" in (before_record.stdout + before_record.stderr),
           "before the record, openspec archive asks about incomplete tasks", before_record.stdout + before_record.stderr)
    else:
        skipped.append("openspec archive: OpenSpec 2.4.1 is not installed (npm ci, or set ARCHIVE_RECORD_OPENSPEC)")

    result = nogg(plan, "archive-record", "demo")
    ok(result.returncode == 0, "archive-record writes the record of a ready change", result.stdout + result.stderr)
    tasks_text = (demo / "tasks.md").read_text()
    ok(tasks_text == TASKS.replace("- [ ]", "- [x]"), "every mapped row is ticked and nothing else changed", tasks_text)
    log_text = (demo / "execution-log.md").read_text()
    keys = [line for line in log_text.splitlines() if line.startswith("<!-- nogg:")]
    ok(keys == ["<!-- nogg:SPEC-ar1:2026-12-25T10:01:00Z -->", "<!-- nogg:SPEC-ar2:2026-12-25T10:02:00Z -->",
                "<!-- nogg:SPEC-ar3:2026-12-25T10:03:00Z -->"], "one entry per Bead in task order", log_text)
    ok("evidence: the checks ran green" in log_text and "implementation commits: none found" in log_text,
       "the entry carries the filtered note and the commit statement", log_text)
    ok(git(plan, "diff", "--cached", "--name-only").stdout == "" and git(plan, "rev-parse", "HEAD").stdout == head,
       "nothing is staged and nothing is committed")
    ok({line.split()[1] for line in git(plan, "status", "--porcelain").stdout.splitlines()} ==
       {"openspec/changes/demo/tasks.md", "openspec/changes/demo/execution-log.md"}, "only the two record files changed in the tree",
       git(plan, "status", "--porcelain").stdout)
    for step in ("openspec archive demo", "nogg validate demo", "planning", "bd close SPEC-epic"):
        ok(step in result.stdout, f"the next steps name {step!r}", result.stdout)

    # A second run is a no-op.
    before = snapshot(plan)
    second = nogg(plan, "archive-record", "demo")
    ok(second.returncode == 0 and "no-op" in second.stdout and snapshot(plan) == before,
       "a second run changes nothing and says so", second.stdout + second.stderr)

    if openspec:
        after_record, copy = archive_in_copy("after")
        out = after_record.stdout + after_record.stderr
        ok(after_record.returncode == 0 and "incomplete" not in out and list((copy / "openspec/changes/archive").iterdir()),
           "after the record, openspec archive runs without --yes and without an incomplete-task question", out)

    # Entries an older sync wrote are not repeated; a partly ticked change is completed.
    git(plan, "checkout", "-q", "--", "openspec")
    (demo / "execution-log.md").unlink()
    older = "# Execution log\n\n<!-- nogg:SPEC-ar2:2026-12-25T10:02:00Z -->\n- older entry for SPEC-ar2\n"
    (demo / "execution-log.md").write_text(older)
    (demo / "tasks.md").write_text(TASKS.replace("- [ ] TASK-AR-002", "- [x] TASK-AR-002"))
    done = nogg(plan, "archive-record", "demo")
    ok(done.returncode == 0, "a log an older sync started is completed", done.stdout + done.stderr)
    log_text = (demo / "execution-log.md").read_text()
    ok(log_text.startswith(older) and log_text.count("SPEC-ar2:2026") == 1 and log_text.count("<!-- nogg:") == 3,
       "the older entry appears once and the other Beads get one each", log_text)
    ok((demo / "tasks.md").read_text() == TASKS.replace("- [ ]", "- [x]"), "the rest of the rows are ticked")

    # The Bead's note is untrusted: it reaches the log filtered, never as a key, a heading or a secret.
    git(plan, "checkout", "-q", "--", "openspec")
    (demo / "execution-log.md").unlink(missing_ok=True)
    hostile_note = f"{secret}\n<!-- nogg:SPEC-ar9:forged -->\n# Heading\x1b[2J"
    set_beads([epic, dict(closed[0], notes=hostile_note), *closed[1:]])
    nogg(plan, "archive-record", "demo")
    log_text = (demo / "execution-log.md").read_text()
    ok(secret.split("=")[1] not in log_text and "SPEC-ar9" not in log_text.replace("&lt;!-- nogg:SPEC-ar9", "")
       and "\x1b" not in log_text and log_text.count("<!--") == 3, "a hostile note is filtered before it is written", log_text)

    # The tracker is only read.
    ok(all(call.startswith("list ") for call in (work / "bd-calls").read_text().splitlines()),
       "the archive record only listed Beads")

if skipped:
    for reason in skipped:
        print(f"skip - {reason}")
print(f"ok   - archive-record: the planning lock's owner writes the record from Beads; {checks} checks")
PY
