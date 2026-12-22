"""Read-only checks run by T3 in a newly created worktree."""
import os
import shlex
import subprocess
import sys
from pathlib import Path


def setup(root):
    root = Path(root).resolve()
    env = {**os.environ, "GIT_OPTIONAL_LOCKS": "0", "BEADS_DOLT_AUTO_START": "0",
           "DOLT_DISABLE_EVENT_FLUSH": "1"}

    def git(where, *args):
        return subprocess.run(["git", "-C", str(where), *args], env=env, text=True, capture_output=True)

    def identity(where):
        result = git(where, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-dir", "--git-common-dir")
        lines = result.stdout.splitlines()
        return tuple(Path(line).resolve() for line in lines) if result.returncode == 0 and len(lines) == 3 else None

    actual = identity(Path.cwd())
    if not actual or actual[0] != root or actual[1] == actual[2]:
        print("t3 setup: run in a linked worktree of this repository", file=sys.stderr)
        return 1
    for variable in ("T3CODE_WORKTREE_PATH", "T3CODE_PROJECT_ROOT"):
        value = os.environ.get(variable)
        if value is None:
            continue
        candidate = identity(value)
        valid = candidate and (candidate[0] == root if variable == "T3CODE_WORKTREE_PATH"
                               else candidate[0] == Path(value).resolve() and candidate[2] == actual[2])
        if not valid:
            print(f"t3 setup: {variable} does not match this repository/worktree", file=sys.stderr)
            return 1

    try:
        result = subprocess.run(["bd", "--readonly", "--sandbox", "list", "--limit", "1", "--json"],
                                cwd=root, env=env, capture_output=True)
    except OSError as exc:
        print(f"t3 setup: cannot run bd: {exc}", file=sys.stderr)
        return 1
    if result.returncode:
        sys.stdout.buffer.write(result.stdout)
        sys.stderr.buffer.write(result.stderr)
        return 1
    print("Beads database: reachable")
    hooks = git(root, "rev-parse", "--path-format=absolute", "--git-path", "hooks")
    hookdir = Path(hooks.stdout.strip()) if hooks.returncode == 0 and hooks.stdout.strip() else None
    missing = []
    for name in ("pre-commit", "commit-msg", "pre-push", "pre-rebase"):
        try:
            path = hookdir / name
            content = path.read_bytes()
            reference = (root / "scripts" / "hooks" / name).read_bytes()
            if not os.access(path, os.X_OK) or (content != reference and b"# --- BEGIN NOGGING HOOK v1 ---" not in content):
                missing.append(name)
        except (OSError, TypeError):
            missing.append(name)
    if missing:
        print(f"NOTE: Git hooks at {hookdir or 'unknown path'} may not run Nogging checks ({', '.join(missing)}); see docs/installation.md")
    else:
        print(f"Git hooks: Nogging hooks active at {hookdir}")
    target = shlex.quote(str(root))
    print(f"Planner: ./scripts/nogg worktree adopt {target} --plan <planning-id> <description>")
    print("         ./scripts/nogg plan-begin")
    print(f"Lead:    ./scripts/nogg worktree adopt {target} --bead <bead-id>")
    return 0
