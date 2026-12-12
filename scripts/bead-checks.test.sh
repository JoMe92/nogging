#!/usr/bin/env bash
# `nogg bead checks` (TASK-AWC-004) in a temporary repository with a stub `bd`: a real
# `nogg test commit` run proves its stage on the state it tested, an edit makes it stale and
# names the file, a docs edit does not, a pass on a dirty tree still proves once the same edit
# is committed, the view never writes, and an unreachable tracker still prints the technical
# block with exit 3. Offline. The pure derivation is scripts/lib/bead_checks_test.py.
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
source "$root/scripts/lib/test-env.sh"
python3 "$root/scripts/lib/bead_checks_test.py"
python3 - "$root" <<'PY'
import json, os, pathlib, subprocess, sys, tempfile

source = pathlib.Path(sys.argv[1])
nogg = str(source / "scripts/nogg")
TASKS = """## 1. Demo

- [ ] TASK-DEM-001 [standard] [~100 loc] The demo prints a page count.
  Tests: small: "The count is printed", "A wrong count fails".
  Check: new scripts/demo.test.sh. Branch feat/demo-checks.
"""
STUB = r'''#!/usr/bin/env python3
import json, os, sys
with open(os.environ["CHK_LOG"], "a") as log:
    log.write(json.dumps(sys.argv[1:]) + "\n")
if os.environ.get("CHK_MODE") == "down":
    print("Error: failed to connect to dolt server: connection refused", file=sys.stderr)
    sys.exit(1)
args = [a for a in sys.argv[1:] if a not in ("--readonly", "--sandbox")]
if args[:1] == ["show"]:
    print(json.dumps([json.load(open(os.environ["CHK_FIXTURE"]))]))
elif args[:1] == ["list"]:
    print("[]")
else:
    sys.exit(9)
'''
ENV = dict(os.environ, GIT_AUTHOR_NAME="Fixture", GIT_AUTHOR_EMAIL="fixture@example.invalid",
           GIT_COMMITTER_NAME="Fixture", GIT_COMMITTER_EMAIL="fixture@example.invalid", GIT_OPTIONAL_LOCKS="0")


def git(cwd, *args):
    return subprocess.run(["git", "-C", str(cwd), *args], env=ENV, check=True, text=True, capture_output=True).stdout


with tempfile.TemporaryDirectory(prefix="nogg bead checks ") as directory:
    scratch = pathlib.Path(directory)
    main, log, fixture, stub = scratch / "main", scratch / "bd.log", scratch / "issue.json", scratch / "bd"
    stub.write_text(STUB)
    stub.chmod(0o755)
    git(scratch, "init", "-q", "-b", "develop", str(main))
    subprocess.run(["bash", str(source / "scripts/lib/test-fixture-config.sh"),
                    str(source / ".nogging/config.json"), str(main / ".nogging/config.json")], check=True)
    config = json.loads((main / ".nogging/config.json").read_text())
    config.update(beads_command=str(stub), testing={"stages": {"commit": "true", "changed": "true"}})
    (main / ".nogging/config.json").write_text(json.dumps(config))
    (main / "openspec/changes/demo").mkdir(parents=True)
    (main / "openspec/changes/demo/tasks.md").write_text(TASKS)
    for name, text in (("src/app.py", "print(1)\n"), ("docs/guide.md", "# Guide\n"),
                       (".gitignore", ".nogging/state/\n.nogging/locks/\n")):
        (main / name).parent.mkdir(parents=True, exist_ok=True)
        (main / name).write_text(text)
    git(main, "add", ".")
    git(main, "commit", "-qm", "chore: start")
    git(main, "checkout", "-q", "-b", "feat/demo-checks")
    state = main / ".nogging/state"
    (state / "worktrees").mkdir(parents=True)
    (state / "worktrees/implementation--spec-chk.json").write_text(json.dumps(
        {"bead_id": "SPEC-chk", "branch": "feat/demo-checks", "kind": "implementation", "path": str(main)}))
    (state / "sessions").mkdir()
    (state / "sessions/lead-chk.json").write_text(json.dumps(
        {"name": "lead-chk", "bead_id": "SPEC-chk", "state": "running", "role": "lead", "profile": "restricted",
         "working_dir": str(main), "started_at": "2026-01-02T00:00:00+00:00"}))
    fixture.write_text(json.dumps({
        "id": "SPEC-chk", "title": "TASK-DEM-001: The demo prints a page count.", "status": "in_progress",
        "created_at": "2026-01-01T00:00:00Z", "started_at": "2026-01-02T00:00:00Z",
        "labels": ["openspec:change:demo", "openspec:task:TASK-DEM-001"],
        "notes": "progress: all green, nogg test changed passed"}))
    env = dict(ENV, NOGGING_ROOT=str(main), CHK_LOG=str(log), CHK_FIXTURE=str(fixture),
               NOGG_TEST_SLOT_ROOT=str(scratch / "slots"), XDG_CACHE_HOME=str(scratch / "cache"))
    env.pop("NOGG_SESSION_NAME", None)

    def nogg_run(*args, mode="ok"):
        return subprocess.run([nogg, *args], env=dict(env, CHK_MODE=mode), text=True, capture_output=True, cwd=main)

    def checks(mode="ok"):
        done = nogg_run("bead", "checks", "SPEC-chk", "--json", mode=mode)
        assert done.returncode == (3 if mode == "down" else 0), done.stderr
        view = json.loads(done.stdout)
        return view, {s["stage"]: s for s in view["technical"]["stages"]}

    def commit_stage():
        done = nogg_run("test", "commit", "--bead", "SPEC-chk")
        assert done.returncode == 0, done.stdout + done.stderr

    # A note claiming green proves nothing: no run yet, both stages missing.
    view, stages = checks()
    assert [stages[s]["status"] for s in ("changed", "commit")] == ["missing", "missing"], stages
    assert view["technical"]["scenarios"] == ["The count is printed", "A wrong count fails"], view["technical"]

    # A pass on the current state proves; the restricted Lead's committed branch is a complete hand-off.
    commit_stage()
    view, stages = checks()
    assert stages["commit"]["status"] == "proven", stages["commit"]
    assert view["handoff"]["complete"] and "committed, not pushed" in view["handoff"]["reason"], view["handoff"]
    assert view["diagnostics"]["since_claim_seconds"] > 0, view["diagnostics"]

    # An edit makes the pass stale and names the file; the text says the same.
    (main / "src/app.py").write_text("print(2)\n")
    view, stages = checks()
    assert stages["commit"]["status"] == "stale" and stages["commit"]["changed_files"] == ["src/app.py"], stages["commit"]
    assert not view["handoff"]["complete"], view["handoff"]
    text = nogg_run("bead", "checks", "SPEC-chk").stdout
    assert "relevant file(s) changed: src/app.py" in text and "Hand-off: incomplete" in text, text

    # A docs-only edit keeps it proven.
    (main / "src/app.py").write_text("print(1)\n")
    (main / "docs/guide.md").write_text("# Guide, revised\n")
    assert checks()[1]["commit"]["status"] == "proven"

    # A pass on a dirty tree still proves once that very edit is committed.
    (main / "src/app.py").write_text("print(3)\n")
    commit_stage()
    git(main, "add", "-A")
    git(main, "commit", "-qm", "feat: three [SPEC-chk]")
    view, stages = checks()
    assert stages["commit"]["status"] == "proven", stages["commit"]
    assert view["handoff"]["committed"] is True, view["handoff"]

    # The view never writes: no file, ref or index changes, and `bd` is only read.
    def snapshot():
        files = sorted((str(p.relative_to(main)), p.stat().st_size, p.stat().st_mtime_ns)
                       for p in main.rglob("*") if p.is_file())
        return files, git(main, "status", "--porcelain", "--ignored", "-uall"), git(main, "for-each-ref")
    log.write_text("")
    before = snapshot()
    checks()
    assert snapshot() == before
    calls = [json.loads(line) for line in log.read_text().splitlines()]
    assert {call[0] if call[0] != "--readonly" else call[2] for call in calls} <= {"show", "list"}, calls

    # Unreachable Beads: exit 3, and the run records still give the technical block.
    view, stages = checks(mode="down")
    assert "connection refused" in view["beads_unreachable"], view
    assert stages["commit"]["status"] == "proven", stages
print("ok - nogg bead checks: proven, stale, docs-only, committed after the run, read-only, Beads unreachable")
PY
