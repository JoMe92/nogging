#!/usr/bin/env bash
# TASK-NCW-021: prove the planning commit and exact task map are in the worker base before release.
# Small: ancestry, task identity, mismatched mapping and redacted failures in planner_integration_test.py.
# Medium: crash after the planning commit, recover a failed materialize from its journal, repeat it
# safely, refuse a divergent integration without moving its branch, then fast-forward and verify
# origin/develop sees the approved map.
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

mkdir -p "$plan/.nogging"
cat >"$plan/.nogging/config.json" <<JSON
$(cat "$repo/.nogging/config.json")
JSON
cp -R "$root/.nogging/launch-profiles" "$plan/.nogging/launch-profiles"
cp -R "$root/.nogging/launch-prompts" "$plan/.nogging/launch-prompts"
mkdir -p "$plan/openspec/changes/demo"
cat >"$plan/openspec/changes/demo/tasks.md" <<'MD'
# Tasks

- [ ] TASK-DEMO-001 Build the first demo slice [~400 loc: integration fixture].
  Tests: small (commit inclusion and recovery). Check: scripts/planner-integration.test.sh.
- [ ] TASK-DEMO-002 Build the second demo slice [~100 loc: integration fixture].
  Tests: small (commit inclusion and recovery). Check: scripts/planner-integration.test.sh.
MD
git -C "$plan" add openspec/changes/demo/tasks.md
cat >"$plan/openspec/changes/demo/design.md" <<'MD'
## Implementation dependencies
| Task | Requires |
| --- | --- |
| TASK-DEMO-001 | None |
| TASK-DEMO-002 | TASK-DEMO-001 |
MD
git -C "$plan" add openspec/changes/demo/design.md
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
    failure = os.environ.get("BD_FAIL_CREATE")
    if title.startswith("TASK-DEMO-002:") and failure and os.path.exists(failure):
        os.unlink(failure)
        print("simulated Beads create interruption", file=sys.stderr)
        raise SystemExit(29)
    board.append({"id": f"SPEC-t{len(board) + 1}", "title": title, "status": "open", "labels": labels,
                  "dependencies": []})
    with open(path, "w") as f: json.dump(board, f)
    print(board[-1]["id"])
elif args and args[0] == "show":
    board_id = args[1]
    matches = [item for item in board if item.get("id") == board_id]
    print(json.dumps(matches))
elif args and args[0] == "dep":
    print("[]")
else:
    raise SystemExit(2)
PY
chmod +x "$work/bin/bd"
cat >"$work/bin/codex" <<'SH'
#!/usr/bin/env bash
echo "unexpected Codex invocation in task-mapping refusal test" >&2
exit 9
SH
chmod +x "$work/bin/codex"
export PATH="$work/bin:$PATH" BD_FIXTURE="$work/beads.json" BD_FAIL_CREATE="$work/fail-second-create" NOGGING_ROOT="$plan"
printf '[]\n' >"$BD_FIXTURE"
touch "$BD_FAIL_CREATE"
set +e
"$here/nogg" materialize demo >"$work/materialize-failed.log" 2>&1
materialize_status=$?
set -e
[[ "$materialize_status" -ne 0 ]]
set +e
"$here/nogg" recover >"$work/recovery.log" 2>&1
recover_status=$?
set -e
[[ "$recover_status" -ne 0 ]]
grep -q "resume safely with './scripts/nogg materialize demo'" "$work/recovery.log"
"$here/nogg" materialize demo >"$work/materialize-1.log"
"$here/nogg" materialize demo >"$work/materialize-2.log"
python3 - "$BD_FIXTURE" "$work/materialize-1.log" "$work/materialize-2.log" <<'PY'
import json, sys
board = json.loads(open(sys.argv[1]).read())
assert len(board) == 2, board
assert "already materialized TASK-DEMO-001" in open(sys.argv[2]).read()
assert "already materialized TASK-DEMO-001" in open(sys.argv[3]).read()
assert "already materialized TASK-DEMO-002" in open(sys.argv[3]).read()
PY

# A worker started on the fetched base cannot use a task that only exists in the
# planning worktree. A mismatched Bead task label is also refused at a mapped HEAD.
worker="$work/worker"
git -C "$repo" worktree add -q --detach "$worker" origin/develop
mkdir -p "$worker/.nogging/state/sessions"
cp "$repo/.nogging/config.json" "$worker/.nogging/config.json"
cp -R "$root/.nogging/launch-profiles" "$worker/.nogging/launch-profiles"
cp -R "$root/.nogging/launch-prompts" "$worker/.nogging/launch-prompts"
set +e
NOGGING_ROOT="$worker" "$here/nogg" session launch --role lead --bead SPEC-t1 --agent codex \
  --cwd "$worker" >"$work/missing-launch.log" 2>&1
launch_status=$?
set -e
if [[ "$launch_status" -eq 0 ]] || ! grep -q "does not contain the approved task mapping" "$work/missing-launch.log"; then
  cat "$work/missing-launch.log" >&2
  exit 1
fi
[[ -z "$(find "$worker/.nogging/state/sessions" -name '*.json' -print -quit)" ]]
python3 - "$BD_FIXTURE" "$work/mismatch-beads.json" <<'PY'
import json, sys
board = json.loads(open(sys.argv[1]).read())
board[0]["labels"][-1] = "openspec:task:TASK-OTHER-001"
json.dump(board, open(sys.argv[2], "w"))
PY
set +e
NOGGING_ROOT="$plan" BD_FIXTURE="$work/mismatch-beads.json" "$here/nogg" session launch \
  --role lead --bead SPEC-t1 --agent codex --cwd "$plan" >"$work/mismatch-launch.log" 2>&1
launch_status=$?
set -e
if [[ "$launch_status" -eq 0 ]] || ! grep -q "task identity does not match" "$work/mismatch-launch.log"; then
  cat "$work/mismatch-launch.log" >&2
  exit 1
fi

# Nogging's release evidence must identify diverged develop without attempting a merge.
diverged="$work/diverged"
git -C "$repo" worktree add -q -b develop-diverged "$diverged" origin/develop
printf 'local branch\n' >"$diverged/local-only.txt"
git -C "$diverged" add local-only.txt
git -C "$diverged" commit -qm "chore: diverge local integration fixture"
diverged_head="$(git -C "$diverged" rev-parse HEAD)"
PYTHONPATH="$here/lib" python3 - "$repo" "$plan_commit" <<'PY'
import sys
import planner_integration as pi
result = pi.release_evidence(sys.argv[1], "demo", sys.argv[2], "develop-diverged")
assert result["status"] == "diverged", result
assert result["reason"] == "develop_diverged", result
assert result["included"] is False, result
PY
[[ "$(git -C "$diverged" rev-parse HEAD)" == "$diverged_head" ]]

# The canonical develop ref remains eligible for fast-forward recovery and is published to the
# remote fixture. No force merge is used.
git -C "$repo" merge --ff-only plan/demo >/dev/null
git -C "$repo" push -q origin develop
git -C "$plan" fetch -q origin develop
PYTHONPATH="$here/lib" python3 - "$plan" "$plan_commit" <<'PY'
import sys
import planner_integration as pi
result = pi.release_evidence(sys.argv[1], "demo", sys.argv[2])
assert result["status"] == "integrated", result
assert result["included"] is True, result
assert result["task_ids"] == ["TASK-DEMO-001", "TASK-DEMO-002"], result
PY
echo "ok   - planner integration survives commit-before-materialize, repeat materialize and fast-forward recovery"
