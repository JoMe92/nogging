#!/usr/bin/env bash
# `doctor` and the CI reality check (TASK-TPC-004, design Decision 11): a stubbed `gh` on
# PATH, a throwaway repository, and the same exit code in every case.
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
python3 - "$root" <<'PY'
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

source = Path(sys.argv[1]).resolve()

with tempfile.TemporaryDirectory(prefix="doctor-ci-") as temp:
    temp_dir = Path(temp).resolve()
    repo = temp_dir / "repo"
    repo.mkdir()
    git = lambda *a: subprocess.run(["git", "-C", str(repo), *a], check=True, capture_output=True)
    subprocess.run(["git", "init", "-q", str(repo)], check=True)
    git("config", "user.name", "Test")
    git("config", "user.email", "test@test.local")
    git("commit", "--allow-empty", "-qm", "init")
    (repo / "scripts").mkdir()
    shutil.copy2(source / "scripts/nogg", repo / "scripts/nogg")
    (repo / "scripts/nogg").chmod(0o755)
    shutil.copytree(source / "scripts/lib", repo / "scripts/lib")
    for name in ("session-launch", "session-log-writer", "openspec-sandbox", "session-pty-recorder"):
        shutil.copy2(source / "scripts" / name, repo / "scripts" / name)
    (repo / ".nogging").mkdir()
    (repo / ".nogging/config.json").write_text(json.dumps(
        {"beads_command": "bd", "session_state_dir": ".nogging/state/sessions"}))

    stubs = temp_dir / "stubs"
    stubs.mkdir()
    for tool in ("dolt", "bd"):
        body = "echo '[]'" if tool == "bd" else "true"
        (stubs / tool).write_text(f"#!/usr/bin/env bash\n{body}\nexit 0\n")
        (stubs / tool).chmod(0o755)
    gh_log = temp_dir / "gh.log"
    gh_dir = temp_dir / "gh-data"
    gh_dir.mkdir()
    (stubs / "gh").write_text(
        "#!/usr/bin/env bash\n"
        f'echo "$*" >> "{gh_log}"\n'
        f'[ -e "{gh_dir}/offline" ] && exit 1\n'
        'if [ "$1 $2" = "run list" ]; then cat "' + str(gh_dir) + '/runs.json"; exit 0; fi\n'
        'if [ "$1 $2" = "run view" ]; then cat "' + str(gh_dir) + '/jobs-$3.json"; exit 0; fi\n'
        "exit 1\n")
    (stubs / "gh").chmod(0o755)

    env = os.environ.copy()
    env["NOGGING_ROOT"] = str(repo)
    env["PATH"] = f"{stubs}:{os.environ.get('PATH', '')}"

    def doctor():
        return subprocess.run([str(repo / "scripts/nogg"), "doctor"], cwd=repo, env=env,
                              text=True, capture_output=True, timeout=120)

    def gh_calls():
        return gh_log.read_text().splitlines() if gh_log.exists() else []

    def reset():
        gh_log.unlink(missing_ok=True)
        (gh_dir / "offline").unlink(missing_ok=True)
        cache = repo / ".nogging/state/testing/ci-check.json"
        cache.unlink(missing_ok=True)

    def runs(*items):
        now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - 3600))
        data = [{"databaseId": i, "headBranch": "develop", "event": "push", "createdAt": now}
                for i in items]
        (gh_dir / "runs.json").write_text(json.dumps(data))

    def jobs(run_id, *names_and_conclusions):
        (gh_dir / f"jobs-{run_id}.json").write_text(json.dumps(
            {"jobs": [{"name": n, "conclusion": c} for n, c in names_and_conclusions]}))

    def ci_lines(res):
        return [l for l in (res.stdout + res.stderr).splitlines() if "CI" in l and ("WARN" in l or "NOTE" in l)
                and ("job matching" in l or "none is configured" in l or "no test job" in l)]

    baseline = doctor()
    base_code = baseline.returncode
    assert "NOTE  no workflow runs check-openspec-writes" in baseline.stdout, baseline.stdout
    assert ".nogging/templates/ci/nogging-openspec.yml" in baseline.stdout, baseline.stdout

    # Exercise tracked and untracked changes in separate worktrees, including spaces.
    (repo / "openspec").mkdir()
    (repo / "openspec/tracked.md").write_text("original\n")
    git("add", "openspec/tracked.md")
    git("commit", "-qm", "tracked fixture")
    other = temp_dir / "other worktree"
    third = temp_dir / "third worktree"
    unusual = temp_dir / "worktree\n\x1b[31m"
    git("worktree", "add", "--detach", str(other))
    git("worktree", "add", "--detach", str(third))
    git("worktree", "add", "--detach", str(unusual))
    (repo / "openspec/tracked.md").write_text("planner edit\n")
    (other / "openspec/tracked.md").write_text("stray edit\n")
    (third / "openspec/new file.md").write_text("untracked\n")
    (unusual / "openspec/tracked.md").write_text("stray edit\n")
    locks = repo / ".nogging/locks"
    locks.mkdir(parents=True, exist_ok=True)
    (locks / "planning.lock").write_text(json.dumps({"checkout": str(repo)}))
    res = doctor()
    stray = [line for line in res.stdout.splitlines() if line.startswith("WARN  uncommitted openspec/")]
    assert len(stray) == 3 and any(str(other) in line for line in stray), stray
    assert any(str(third) in line for line in stray), stray
    escaped = str(unusual).replace("\n", r"\n").replace("\x1b", r"\x1b")
    assert any(escaped in line for line in stray), stray
    assert "\x1b" not in res.stdout and str(unusual) not in res.stdout, res.stdout
    assert all(str(repo) not in line for line in stray), stray
    assert res.returncode == base_code
    moved = temp_dir / "temporarily moved"
    unusual.rename(moved)
    res = doctor()
    unavailable = [line for line in res.stdout.splitlines()
                   if line.startswith("NOTE  OpenSpec worktree check unavailable for ")]
    assert len(unavailable) == 1 and escaped in unavailable[0], unavailable
    assert "\x1b" not in res.stdout and str(unusual) not in res.stdout, res.stdout
    moved.rename(unusual)
    (locks / "planning.lock").unlink()
    res = doctor()
    assert any(str(repo) in line for line in res.stdout.splitlines()
               if line.startswith("WARN  uncommitted openspec/")), res.stdout

    # No CI configured: a NOTE naming the nightly fallback, no WARN, no gh at all.
    reset()
    res = doctor()
    lines = ci_lines(res)
    assert len(lines) == 1 and lines[0].startswith("NOTE") and "nightly fallback" in lines[0], res.stdout
    assert gh_calls() == [], gh_calls()
    assert res.returncode == base_code

    # A workflow exists on a GitHub remote.
    (repo / ".github/workflows").mkdir(parents=True)
    (repo / ".github/workflows/ci.yml").write_text("name: ci\non: push\n# check-openspec-writes\n")
    res = doctor()
    assert "no workflow runs check-openspec-writes" not in res.stdout, res.stdout

    git("remote", "add", "origin", "https://github.com/example/example.git")

    # A workflow that never runs tests -> WARN naming the branch and the fallback.
    reset()
    runs(11)
    jobs(11, ("lint", "success"), ("build", "success"))
    res = doctor()
    lines = ci_lines(res)
    assert len(lines) == 1 and lines[0].startswith("WARN"), res.stdout
    assert "develop" in lines[0] and "'test'" in lines[0] and "nightly fallback" in lines[0], lines
    assert res.returncode == base_code, (res.returncode, base_code)
print("doctor-ci-check: ok")
PY
