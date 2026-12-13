#!/usr/bin/env bash
# TASK-NCW-021: prove the planning commit and exact task map are in the worker base before release.
# Small: ancestry, task identity, mismatched mapping and redacted failures in planner_integration_test.py.
# Medium: crash after the planning commit but before materialize, repeat materialize safely, then
# recover the local integration with fast-forward and verify origin/develop sees the same task map.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/.." && pwd)"
work="$(mktemp -d /tmp/nogg-plan-integration.XXXXXX)"
trap 'rm -r -- "$work"' EXIT

PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$here/lib" python3 "$here/lib/planner_integration_test.py"

repo="$work/repo"
remote="$work/origin.git"
plan="$work/planning"
mkdir -p "$repo/.nogging" "$repo/scripts" "$work/bin"
source "$here/lib/test-fixture-config.sh"
copy_host_config "$root/.nogging/config.json" "$repo/.nogging/config.json"
git init -q -b develop "$repo"
git -C "$repo" config user.name "Nogging Test"
git -C "$repo" config user.email test@example.invalid
git init -q --bare "$remote"
git -C "$repo" remote add origin "$remote"
git -C "$repo" commit --allow-empty -qm "chore: planning fixture base"
git -C "$repo" push -q origin develop
git -C "$repo" fetch -q origin develop
git -C "$repo" worktree add -q -b plan/demo "$plan" origin/develop

cat >"$plan/.nogging/config.json" <<JSON
$(cat "$repo/.nogging/config.json")
JSON
mkdir -p "$plan/openspec/changes/demo"
cat >"$plan/openspec/changes/demo/tasks.md" <<'MD'
# Tasks

- [ ] TASK-DEMO-001 Build the first demo slice [~400 loc: integration fixture].
  Tests: small (commit inclusion and recovery). Check: scripts/planner-integration.test.sh.
MD
git -C "$plan" add openspec/changes/demo/tasks.md
git -C "$plan" commit -qm "docs(openspec): approve demo mapping"
plan_commit="$(git -C "$plan" rev-parse HEAD)"

# Simulate a planner crash after its committed plan but before materialize. The actual worker ref
# has no plan file and must report missing_base; no worker can use the planning checkout by mistake.
NOGGING_ROOT="$plan" PYTHONPATH="$here/lib" python3 - "$plan" "$plan_commit" <<'PY'
import sys
import planner_integration as pi
result = pi.release_evidence(sys.argv[1], "demo", sys.argv[2])
assert result["status"] == "missing_base", result
assert result["included"] is False, result
PY

cat >"$work/bin/bd" <<'PY'
#!/usr/bin/env python3
import json, os, sys
path = os.environ["BD_FIXTURE"]
args = sys.argv[1:]
board = json.loads(open(path).read()) if os.path.exists(path) else []
if args and args[0] == "list":
    print(json.dumps(board))
elif args and args[0] == "create":
    title = args[args.index("--title") + 1]
    labels = args[args.index("--labels") + 1].split(",")
    board.append({"id": f"SPEC-t{len(board) + 1}", "title": title, "status": "open", "labels": labels,
                  "dependencies": []})
    with open(path, "w") as f: json.dump(board, f)
    print(board[-1]["id"])
else:
    raise SystemExit(2)
PY
chmod +x "$work/bin/bd"
export PATH="$work/bin:$PATH" BD_FIXTURE="$work/beads.json" NOGGING_ROOT="$plan"
printf '[]\n' >"$BD_FIXTURE"
"$here/nogg" materialize demo >"$work/materialize-1.log"
"$here/nogg" materialize demo >"$work/materialize-2.log"
python3 - "$BD_FIXTURE" "$work/materialize-2.log" <<'PY'
import json, sys
board = json.loads(open(sys.argv[1]).read())
assert len(board) == 1, board
assert "already materialized TASK-DEMO-001" in open(sys.argv[2]).read()
PY

# The planning branch is ahead of local develop by fast-forward, then is published to the remote
# fixture. This is the safe recovery path after the missing-base observation; no force merge.
git -C "$repo" merge --ff-only plan/demo >/dev/null
git -C "$repo" push -q origin develop
git -C "$plan" fetch -q origin develop
PYTHONPATH="$here/lib" python3 - "$plan" "$plan_commit" <<'PY'
import sys
import planner_integration as pi
result = pi.release_evidence(sys.argv[1], "demo", sys.argv[2])
assert result["status"] == "integrated", result
assert result["included"] is True, result
assert result["task_ids"] == ["TASK-DEMO-001"], result
PY
echo "ok   - planner integration survives commit-before-materialize, repeat materialize and fast-forward recovery"
