#!/usr/bin/env bash
# `nogg bead context` (TASK-AWC-001) in a temporary repository with a stub `bd`:
# the brief never writes, an unreachable tracker still gives the plan side with
# exit 3, an unknown Bead is an error, and the JSON carries the text's content.
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
source "$root/scripts/lib/test-env.sh"
python3 - "$root" <<'PY'
import json, os, pathlib, subprocess, sys, tempfile

source = pathlib.Path(sys.argv[1])
nogg = str(source / "scripts/nogg")
TASKS = """## 1. Demo

- [ ] TASK-DEM-001 [standard] [~100 loc] The demo prints a page count.
  Per design Decision 2 and the `demo` requirements on the count.
  Tests: small: "The count is printed".
  Check: new scripts/demo.test.sh. Branch feat/demo-brief.
"""
DESIGN = """## Goals / Non-Goals

**Non-Goals:**

- Counting words.

## Decisions

### Decision 2: The count

The count is the number of pages.
"""
SPEC = """## ADDED Requirements

### Requirement: The page count is printed

The demo SHALL print the page count.

#### Scenario: The count is printed

- **WHEN** the demo runs
- **THEN** it prints the count
"""
STUB = r'''#!/usr/bin/env python3
import json, os, sys
with open(os.environ["CTX_LOG"], "a") as log:
    log.write(json.dumps(sys.argv[1:]) + "\n")
mode = os.environ.get("CTX_MODE", "ok")
if mode == "down":
    print("Error: failed to connect to dolt server: dial tcp 127.0.0.1:3307: connect: connection refused",
          file=sys.stderr)
    sys.exit(1)
if sys.argv[1:2] == ["show"]:
    if mode == "missing":
        print(f'Error fetching {sys.argv[2]}: no issue found matching "{sys.argv[2]}"', file=sys.stderr)
        print(json.dumps({"error": "no issues found matching the provided IDs", "schema_version": 1}))
        sys.exit(1)
    print(json.dumps([json.load(open(os.environ["CTX_FIXTURE"]))]))
'''


def git(cwd, *args, date="2026-01-01T00:00:00Z"):
    env = dict(os.environ, GIT_AUTHOR_NAME="Fixture", GIT_AUTHOR_EMAIL="fixture@example.invalid",
               GIT_COMMITTER_NAME="Fixture", GIT_COMMITTER_EMAIL="fixture@example.invalid",
               GIT_AUTHOR_DATE=date, GIT_COMMITTER_DATE=date, GIT_OPTIONAL_LOCKS="0")
    return subprocess.run(["git", "-C", str(cwd), *args], env=env, check=True, text=True,
                          capture_output=True).stdout


with tempfile.TemporaryDirectory(prefix="nogg bead context ") as directory:
    scratch = pathlib.Path(directory)
    main, log, fixture, stub = scratch / "main", scratch / "bd.log", scratch / "issue.json", scratch / "bd"
    stub.write_text(STUB)
    stub.chmod(0o755)
    git(scratch, "init", "-q", "-b", "develop", str(main))
    subprocess.run(["bash", str(source / "scripts/lib/test-fixture-config.sh"),
                    str(source / ".nogging/config.json"), str(main / ".nogging/config.json")], check=True)
    config = json.loads((main / ".nogging/config.json").read_text())
    config["beads_command"] = str(stub)
    (main / ".nogging/config.json").write_text(json.dumps(config))
    change = main / "openspec/changes/demo"
    (change / "specs/demo").mkdir(parents=True)
    (change / "tasks.md").write_text(TASKS)
    (change / "design.md").write_text(DESIGN)
    (change / "specs/demo/spec.md").write_text(SPEC)
    (main / "AGENTS.md").write_text("## Hard rules\n\n1. Never edit `openspec/`.\n")
    (main / ".gitignore").write_text(".nogging/state/\n.nogging/locks/\n")
    git(main, "add", ".")
    git(main, "commit", "-qm", "docs(openspec): plan demo\n\nNogging-Writer: planning")
    worktrees = main / ".nogging/state/worktrees"
    worktrees.mkdir(parents=True)
    (worktrees / "implementation--spec-ctx.json").write_text(json.dumps(
        {"bead_id": "SPEC-ctx", "branch": "feat/demo-brief", "kind": "implementation", "path": str(main)}))
    head = git(main, "rev-parse", "HEAD").strip()
    sys.path.insert(0, str(source / "scripts/lib"))
    import testing_runs, testing_state
    testing_runs.append_record(main / ".nogging/state/testing", testing_runs.build_record(
        stage="commit", trigger="stage", status="passed", exit_code=0, bead="SPEC-ctx", head=head,
        at="2026-01-03T00:00:00+00:00", state=testing_state.fingerprint(main)))
    sessions = main / ".nogging/state/sessions"
    sessions.mkdir(parents=True)
    (sessions / "lead-ctx.json").write_text(json.dumps(
        {"name": "lead-ctx", "bead_id": "SPEC-ctx", "state": "running", "agent": "codex", "role": "lead"}))
    fixture.write_text(json.dumps({
        "id": "SPEC-ctx", "title": "TASK-DEM-001: The demo prints a page count.", "status": "in_progress",
        "assignee": "Fixture Lead", "created_at": "2026-01-02T00:00:00Z",
        "labels": ["openspec:change:demo", "openspec:task:TASK-DEM-001"],
        "notes": "progress: parser done; next: the renderer\nDiscovery: the stub knows one Bead only."}))

    def brief(*args, mode="ok"):
        env = dict(os.environ, NOGGING_ROOT=str(main), CTX_LOG=str(log), CTX_FIXTURE=str(fixture), CTX_MODE=mode)
        return subprocess.run([nogg, "bead", "context", "SPEC-ctx", *args], env=env, text=True,
                              capture_output=True, cwd=main)

    def snapshot():
        files = sorted((str(p.relative_to(main)), p.stat().st_size, p.stat().st_mtime_ns)
                       for p in main.rglob("*") if p.is_file())
        return (files, git(main, "status", "--porcelain", "--ignored", "-uall"), git(main, "for-each-ref"),
                git(main, "rev-parse", "HEAD"))

    # The brief never writes: one `bd show`, no file, ref or index touched.
    before = snapshot()
    text = brief()
    assert text.returncode == 0, text.stderr
    after = snapshot()
    assert after == before, [entry for entry in after[0] if entry not in before[0]] or after[1:]
    calls = [json.loads(line) for line in log.read_text().splitlines()]
    assert calls == [["show", "SPEC-ctx", "--json"]], calls
    out = text.stdout
    for expected in ("Task brief for SPEC-ctx (nogg bead context; read-only)",
                     "## 1. Bead — source: bd show SPEC-ctx",
                     "## 2. Task — source: openspec/changes/demo/tasks.md:3-6 (found by label openspec:task:TASK-DEM-001)",
                     "### Decision 2: The count (openspec/changes/demo/design.md:9-11)",
                     "### Requirement: The page count is printed (openspec/changes/demo/specs/demo/spec.md:3-10)",
                     "## 4. Non-goals — source: openspec/changes/demo/design.md:5",
                     "SPEC-ctx: Discovery: the stub knows one Bead only.",
                     "Hard rule 1 (AGENTS.md:3): Never edit `openspec/`.",
                     "Newest progress: parser done; next: the renderer",
                     "Holding session: lead-ctx (running, codex, role lead) per .nogging/state/sessions/lead-ctx.json",
                     "## 9. Checks — source: nogg bead checks SPEC-ctx (run records against the current worktree state)",
                     "nogg test commit: proven, passed at 2026-01-03T00:00:00+00:00 on the current state",
                     "nogg test changed: missing, no passing or failing nogg test changed run is recorded for SPEC-ctx",
                     "## 10. Next step — source: the newest progress: line\nthe renderer"):
        assert expected in out, (expected, out)
    assert "Gap:" not in out, out

    # The child hand-off is read-only and carries the mapped slice and requirements.
    env = dict(os.environ, NOGGING_ROOT=str(main), CTX_LOG=str(log), CTX_FIXTURE=str(fixture), CTX_MODE="ok")
    env.pop("NOGG_SESSION_NAME", None)
    def command(*args, input=None):
        return subprocess.run([nogg, "bead", *args], env=env, text=True, input=input,
                              capture_output=True, cwd=main)
    handoff = command("delegate", "SPEC-ctx")
    assert handoff.returncode == 0, handoff.stderr
    for expected in ("SPEC-ctx", "TASK-DEM-001", "The demo SHALL print the page count.", "Commits: the commit SHAs only, nothing else on this line", "PR:",
                     "from the main checkout or the Bead's worktree, not from a planning worktree",
                     "A message the Product Owner writes into this chat is an instruction for this task",
                     "`progress: owner: <what was asked>`", "name it under `Open points:` in your return"):
        assert expected in " ".join(handoff.stdout.split()), (expected, handoff.stdout)
    issue = json.loads(fixture.read_text())
    issue["status"] = "closed"
    fixture.write_text(json.dumps(issue))
    closed = command("delegate", "SPEC-ctx")
    assert closed.returncode != 0 and not closed.stdout and "closed" in closed.stderr, closed
    issue["status"] = "in_progress"
    fixture.write_text(json.dumps(issue))
    tree = git(main, "rev-parse", "HEAD^{tree}").strip()
    first = git(main, "commit-tree", tree, "-m", "feat: first [SPEC-ctx]").strip()
    second = git(main, "commit-tree", tree, "-p", first, "-m", "feat: second [SPEC-ctx]").strip()
    wrong = git(main, "commit-tree", tree, "-m", "feat: wrong [SPEC-other]").strip()
    result = f"Commits: {first} {second}\nTests: commit passed\nOpen points: none\nPR: #12\n"
    log.write_text("")
    saved = command("return", "SPEC-ctx", "--file", "-", input=result)
    assert saved.returncode == 0, saved.stderr
    updates = [json.loads(line) for line in log.read_text().splitlines() if json.loads(line)[:1] == ["update"]]
    assert len(updates) == 1 and "return:\n" + result.strip() in updates[0], updates
    original = fixture.read_text()
    issue["notes"] += "\nreturn:\n" + result.strip() + "\nprogress: CI started"
    fixture.write_text(json.dumps(issue))
    log.write_text("")
    replay = command("return", "SPEC-ctx", "--file", "-", input=result)
    assert replay.returncode == 0 and "already recorded" in replay.stdout, replay
    assert not any(json.loads(line)[:1] == ["update"] for line in log.read_text().splitlines())
    fixture.write_text(original)
    for bad in ("deadbeef1234567890", wrong):
        log.write_text("")
        refused = command("return", "SPEC-ctx", "--file", "-", input=result.replace(second, bad))
        assert refused.returncode != 0 and bad in refused.stderr, refused
        assert not any(json.loads(line)[:1] == ["update"] for line in log.read_text().splitlines())

    # JSON matches the text.
    doc = brief("--json")
    assert doc.returncode == 0, doc.stderr
    data = json.loads(doc.stdout)
    assert data["schema_version"] == 1 and data["bead"] == "SPEC-ctx" and data["exit_code"] == 0, data
    assert [s["name"] for s in data["sections"]] == ["bead", "task", "requirements", "non-goals", "dependencies",
                                                     "discoveries", "rules", "progress", "checks", "next-step"]
    for s in data["sections"]:
        block = "\n".join([f"## {s['number']}. {s['title']} — source: {s['source']}", *s["lines"]])
        assert block in out, (block, out)

    # One section alone.
    task = brief("--section", "task")
    assert task.returncode == 0 and "## 2. Task" in task.stdout and "## 1. Bead" not in task.stdout, task.stdout

    # Unreachable Beads still gives the plan side, found by the recorded branch, and exits 3.
    log.write_text("")
    down = brief(mode="down")
    assert down.returncode == 3, (down.returncode, down.stderr)
    for expected in ("Gap: Beads unreachable: Error: failed to connect to dolt server: dial tcp 127.0.0.1:3307",
                     "## 2. Task — source: openspec/changes/demo/tasks.md:3-6 (found by branch feat/demo-brief "
                     "named in its Branch field)",
                     "- [ ] TASK-DEM-001 [standard] [~100 loc] The demo prints a page count.",
                     "### Decision 2: The count (openspec/changes/demo/design.md:9-11)",
                     "### Requirement: The page count is printed",
                     "Beads unreachable: the dependencies come from Beads."):
        assert expected in down.stdout, (expected, down.stdout)
    down_json = brief("--json", mode="down")
    assert down_json.returncode == 3 and json.loads(down_json.stdout)["exit_code"] == 3, down_json.stdout
    assert all(json.loads(line)[:1] == ["show"] for line in log.read_text().splitlines())

    # `--section` offers exactly the module's sections.
    import bead_context
    bogus = brief("--section", "bogus")
    offered = bogus.stderr.split("choose from", 1)[1].strip().rstrip(")")
    assert bogus.returncode == 2 and [name.strip(" '") for name in offered.split(",")] == list(
        bead_context.SECTION_NAMES), bogus.stderr

    # A checkout with scripts/nogg and no brief module still runs every other command
    # (`task-sizing` is defined by scripts/lib/ceremony_cli.py, which comes along).
    bare = scratch / "bare"
    (bare / "scripts/lib").mkdir(parents=True)
    (bare / "scripts/nogg").write_bytes(pathlib.Path(nogg).read_bytes())
    (bare / "scripts/lib/ceremony_cli.py").write_bytes((source / "scripts/lib/ceremony_cli.py").read_bytes())
    sizing = subprocess.run([sys.executable, str(bare / "scripts/nogg"), "task-sizing"], text=True,
                            capture_output=True, env=dict(os.environ, NOGGING_ROOT=str(main)))
    assert sizing.returncode == 0 and "commit_lines" in sizing.stdout, sizing.stderr

    # A Bead the tracker does not know is an error, not an unreachable tracker.
    missing = brief(mode="missing")
    assert missing.returncode == 1 and "bead context: no such Bead SPEC-ctx" in missing.stderr, missing
    assert missing.stdout == "", missing.stdout

    # The brief still lists every hard rule of this repository's AGENTS.md (lean-instruction-set
    # TASK-LIS-002): one line per numbered rule, each with its first sentence and its line.
    agents = (source / "AGENTS.md").read_text()
    (main / "AGENTS.md").write_text(agents)
    numbered = [(index + 1, line) for index, line in enumerate(agents.splitlines())
                if line[:1].isdigit() and ". " in line[:4]]
    assert len(numbered) >= 6, numbered
    out = brief().stdout
    for at, line in numbered:
        number = line.split(".", 1)[0]
        assert f"Hard rule {number} (AGENTS.md:{at}): " in out, (number, at, out)
    assert ("Hard rule 1 (AGENTS.md:%d): Execution agents (Main Worker and specialists) must not edit "
            "`openspec/`; only rule 3's `task-done` ticks a box." % numbered[0][0]) in out, out
    assert "Hard rule 2 (AGENTS.md:%d): Work only on a Bead that has been claimed by the Main Worker." % (
        numbered[1][0]) in out, out

print("bead context: the brief names its sources and never writes; JSON matches the text; an unreachable "
      "tracker still gives the plan side with exit 3; an unknown Bead is an error")
PY
