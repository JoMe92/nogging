#!/usr/bin/env bash
# TASK-AIV-003 (small): the values `doctor` and `recover` read once per call.
# A caller's change to its copy of a session record or a shared value reaches no
# later caller; a tracker write in the same call makes the next list read again;
# outside a call scope nothing is shared.
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -r "$work"' EXIT
python3 - "$root" "$work" <<'PY'
import json, os, pathlib, sys
from importlib.machinery import SourceFileLoader
source, work = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
m = SourceFileLoader("call_reads_nogg", str(source / "scripts/nogg")).load_module()
fails = 0
def check(cond, msg):
    global fails
    print(("ok   - " if cond else "FAIL - ") + msg)
    if not cond: fails += 1

store = work / "sessions"
store.mkdir()
(store / "s1.json").write_text(json.dumps({"name": "s1", "bead_id": "SPEC-1", "state": "running",
                                           "tags": ["a"]}))
old = 1_000_000_000
os.utime(store / "s1.json", (old, old))   # not racy: kept decoded
with m.call_reads():
    first = m.session_records(store)
    first[0][1]["state"] = "changed"
    first[0][1]["tags"].append("b")
    second = m.session_records(store)
    check(second[0][1]["state"] == "running" and second[0][1]["tags"] == ["a"],
          "A caller's change to its session-record copy does not reach a later caller")
    check(second[0][1] is not first[0][1], "Each caller gets its own record object")
    m.write_session(store / "s1.json", {"name": "s1", "bead_id": "SPEC-1", "state": "stopped"})
    check(m.session_records(store)[0][1]["state"] == "stopped", "A record written in the call is read again")

reads = []
def read():
    reads.append(1)
    return {"list": [1, 2]}
with m.call_reads():
    value = m.shared_read(("demo",), read)
    value["list"].append(3)
    check(m.shared_read(("demo",), read) == {"list": [1, 2]} and len(reads) == 1,
          "A shared value is read once and each caller gets its own copy")
    with m.call_reads():
        m.shared_read(("demo",), read)
    check(len(reads) == 1, "A nested scope shares the outer call's values")
    m.forget_reads("demo")
    m.shared_read(("demo",), read)
    check(len(reads) == 2, "A forgotten value is read again")
def broken():
    reads.append(1)
    raise RuntimeError("pane vanished")
with m.call_reads():
    for keep in (False, False, True, True):
        try: m.shared_read(("broken", keep), broken, keep_errors=keep)
        except RuntimeError: pass
check(len(reads) == 5, "A failed read is read again, unless its failure is shared")
reads[:] = [1, 1]
m.shared_read(("demo",), read); m.shared_read(("demo",), read)
check(len(reads) == 4, "Outside a call nothing is shared")

# The tracker: listed once per call, read again after a write in the same call.
log = work / "bd.log"
bd = work / "bd"
bd.write_text(f"#!/bin/sh\nprintf '%s\\n' \"$1\" >>{log}\necho '[{{\"id\": \"SPEC-1\"}}]'\n")
bd.chmod(0o755)
m.CFG["beads_command"] = str(bd)
with m.call_reads():
    m.beads(); m.beads()
    m.run(str(bd), "update", "SPEC-1", "--status", "closed")
    m.beads()
check(log.read_text().split() == ["list", "update", "list"], "The tracker list is read again only after a tracker write")
# The task map at a reference: one batch read equals the per-change `git show`.
import re, subprocess
repo = work / "repo"
for rel, text in (("openspec/changes/alpha/tasks.md", "- [ ] TASK-A-001 Alpha\n- [x] TASK-A-002 Alpha two\n"),
                  ("openspec/changes/beta/tasks.md", "- [ ] TASK-B-001 B\u00e9ta\n"),
                  ("openspec/changes/archive/2026-01-01-old/tasks.md", "- [x] TASK-O-001 Old\n")):
    (repo / rel).parent.mkdir(parents=True, exist_ok=True)
    (repo / rel).write_text(text)
git = lambda *a: subprocess.run(["git", "-C", str(repo), *a], check=True, capture_output=True, text=True).stdout
git("init", "-q"); git("add", ".")
git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "fixture")
(repo / "openspec/changes/alpha/tasks.md").write_text("- [ ] TASK-A-009 not committed\n")
m.ROOT = repo
expected = {}
for name in git("ls-tree", "-r", "--name-only", "HEAD", "--", "openspec/changes").splitlines():
    if name.endswith("/tasks.md") and "/archive/" not in name:
        for task, title in m.TASK_RE.findall(git("show", f"HEAD:{name}")):
            expected[task] = {"change": pathlib.Path(name).parent.name, "file": None, "title": title, "ref": "HEAD"}
found, duplicates = m.task_map_at_ref("HEAD", include_archived=True)
check(found == expected and set(found) == {"TASK-A-001", "TASK-A-002", "TASK-B-001"} and duplicates == [],
      "The task map read in one batch equals the per-change read (live read, archived left out)")
texts = m.git_blobs_at_ref("HEAD", ["openspec/changes/beta/tasks.md", "openspec/changes/none/tasks.md",
                                    "openspec/changes/alpha"])
check(texts == {"openspec/changes/beta/tasks.md": "- [ ] TASK-B-001 B\u00e9ta\n"},
      "A batch read leaves out a missing name and a directory")
check(m.task_map_at_ref("no-such-ref") == ({}, []), "An unknown reference maps nothing")
sys.exit(1 if fails else 0)
PY
