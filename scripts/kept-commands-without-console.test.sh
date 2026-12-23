#!/usr/bin/env bash
# TASK-T3R-004 (t3-remove-console Decision 1), medium: a temporary copy of the scripts without any
# scripts/lib/console_*.py, planner_*.py or ticket_cli.py file still runs the kept commands.
# `nogg bead checks` prints the pull request and the acceptance state and no ticket verdict,
# `nogg session launch` refuses a Bead whose task is missing at the base, and
# `nogg worktree implement` does the same before it creates anything. Offline: `bd`, `gh` and
# `codex` are stubs, the remote is a local bare repository.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/.." && pwd)"
source "$here/lib/test-env.sh"
source "$here/lib/test-fixture-config.sh"
work="$(mktemp -d "${TMPDIR:-/tmp}/nogg-kept-without-console.XXXXXX")"
trap 'rm -rf -- "$work"' EXIT

# --- the copy of the scripts, without the Console, ticket and planner modules ----------------
cli="$work/cli"
mkdir -p "$cli"
cp -R "$root/scripts" "$cli/scripts"
find "$cli/scripts" -name '__pycache__' -prune -exec rm -rf {} +
find "$cli/scripts/lib" \( -name 'console_*' -o -name 'planner_*' -o -name 'ticket_cli*' -o -name '*_test.py' \) \
  -exec rm -f {} +
if find "$cli/scripts/lib" \( -name 'console_*.py' -o -name 'planner_*.py' -o -name 'ticket_cli.py' \) | grep -q .; then
  echo "FAIL - the copy still holds a Console, planner or ticket module" >&2
  exit 1
fi
nogg="$cli/scripts/nogg"

# --- the repository: develop maps TASK-DEM-001 of change demo, with a signed acceptance report -----
repo="$work/repo"
git init -q --bare "$work/origin.git"
git init -q -b develop "$repo"
git -C "$repo" config user.name "Nogging Test"
git -C "$repo" config user.email test@example.invalid
git -C "$repo" remote add origin "$work/origin.git"
copy_host_config "$root/.nogging/config.json" "$repo/.nogging/config.json"
cp -R "$root/.nogging/launch-profiles" "$repo/.nogging/launch-profiles"
cp -R "$root/.nogging/launch-prompts" "$repo/.nogging/launch-prompts"
mkdir -p "$repo/openspec/changes/demo" "$repo/docs/acceptance"
cat >"$repo/openspec/changes/demo/tasks.md" <<'MD'
# Tasks

- [ ] TASK-DEM-001 [standard] [~100 loc] The demo prints a page count.
  Tests: small (the count). Check: scripts/demo.test.sh.
MD
printf '# Acceptance: demo\n\nSigned-off-by: Product Owner\n' >"$repo/docs/acceptance/2026-12-20-demo.md"
printf '.nogging/state/\n.nogging/locks/\n' >"$repo/.gitignore"
git -C "$repo" add .gitignore openspec docs
git -C "$repo" commit -qm "chore: fixture base"
git -C "$repo" push -q origin develop
git -C "$repo" fetch -q origin develop

# --- stubs -------------------------------------------------------------------------------------
mkdir -p "$work/bin"
cat >"$work/bin/bd" <<'PY'
#!/usr/bin/env python3
import json, os, sys
board = {
    "SPEC-ok": {"id": "SPEC-ok", "title": "TASK-DEM-001: The demo prints a page count.", "status": "in_progress",
                "created_at": "2026-12-20T00:00:00Z", "started_at": "2026-12-20T01:00:00Z",
                "labels": ["openspec:change:demo", "openspec:task:TASK-DEM-001"],
                "notes": "evidence: commits abc, PR #42 open", "dependencies": []},
    "SPEC-gone": {"id": "SPEC-gone", "title": "TASK-LAT-001: Planned elsewhere.", "status": "in_progress",
                  "created_at": "2026-12-20T00:00:00Z",
                  "labels": ["openspec:change:later", "openspec:task:TASK-LAT-001"], "notes": "", "dependencies": []},
}
with open(os.environ["KEPT_BD_LOG"], "a") as log:
    log.write(json.dumps(sys.argv[1:]) + "\n")
args = [a for a in sys.argv[1:] if a not in ("--readonly", "--sandbox", "--quiet")]
if args[:1] == ["show"]:
    print(json.dumps([board[i] for i in args[1:] if i in board]))
elif args[:1] == ["list"]:
    print(json.dumps(list(board.values())))
elif args[:1] in (["ready"], ["dep"]):
    print("[]")
else:
    sys.exit(9)
PY
cat >"$work/bin/gh" <<'SH'
#!/usr/bin/env bash
[[ "$1 $2 $3" == "pr view 42" ]] || { echo "unexpected gh call: $*" >&2; exit 9; }
printf '%s\n' '{"url":"https://github.com/example/project/pull/42","state":"OPEN","isDraft":false,"statusCheckRollup":[{"__typename":"CheckRun","status":"COMPLETED","conclusion":"SUCCESS"}]}'
SH
cat >"$work/bin/codex" <<'SH'
#!/usr/bin/env bash
echo "unexpected Codex invocation: the launch must be refused first" >&2
exit 9
SH
chmod +x "$work/bin/bd" "$work/bin/gh" "$work/bin/codex"
export PATH="$work/bin:$PATH" NOGGING_ROOT="$repo" KEPT_BD_LOG="$work/bd.log" \
  XDG_CACHE_HOME="$work/cache" NOGG_TEST_SLOT_ROOT="$work/slots"
unset GH_HOST
cd "$repo"
fail=0

# --- nogg bead checks: the pull request and the acceptance state, no ticket verdict ------------
if ! "$nogg" bead checks SPEC-ok --json >"$work/checks.json" 2>"$work/checks.err"; then
  cat "$work/checks.err" >&2
  echo "FAIL - nogg bead checks failed without the Console modules"; fail=1
else
  python3 - "$work/checks.json" <<'PY' || fail=1
import json, sys
view = json.load(open(sys.argv[1]))
pr, decision = view["handoff"]["pull_request"], view["decision"]
assert pr == {"number": 42, "state": "open"} and view["handoff"]["ci"] == "passing", view["handoff"]
assert decision["acceptance_report"] == "docs/acceptance/2026-12-20-demo.md", decision
assert decision["acceptance_signed"] is True, decision
assert not {"ticket", "verdict", "verdict_at"} & set(decision), decision
print("ok   - nogg bead checks reads the pull request and the acceptance state without the Console")
PY
  text="$("$nogg" bead checks SPEC-ok 2>&1)"
  if [[ "$text" != *"pull request #42 open, CI passing"* || "$text" != *"docs/acceptance/2026-12-20-demo.md: signed"* \
        || "$text" == *"ticket"* || "$text" == *"verdict"* ]]; then
    printf '%s\n' "$text" >&2
    echo "FAIL - the text view names the pull request and the signature and no ticket"; fail=1
  else
    echo "ok   - the text view names the pull request and the signature and no ticket"
  fi
fi

# --- nogg session launch refuses a Bead whose task the base does not contain --------------------
mkdir -p "$repo/.nogging/state/sessions"
set +e
"$nogg" session launch --role lead --bead SPEC-gone --agent codex --cwd "$repo" >"$work/launch.log" 2>&1
status=$?
set -e
if [[ "$status" -eq 0 ]] || ! grep -q "does not contain the approved task mapping" "$work/launch.log" \
     || grep -q "unexpected Codex invocation" "$work/launch.log" \
     || [[ -n "$(find "$repo/.nogging/state/sessions" -name '*.json' -print -quit)" ]]; then
  cat "$work/launch.log" >&2
  echo "FAIL - session launch refuses a task missing at the base"; fail=1
else
  echo "ok   - session launch refuses a task missing at the base, without the planner module"
fi

# --- nogg worktree implement refuses the same Bead before it allocates anything ----------------
set +e
"$nogg" worktree implement SPEC-gone feat/task-lat-001-elsewhere >"$work/implement.log" 2>&1
status=$?
set -e
if [[ "$status" -eq 0 ]] || ! grep -q "does not contain the approved task mapping" "$work/implement.log" \
     || [[ "$(git -C "$repo" worktree list --porcelain | grep -c '^worktree ')" -ne 1 ]] || git -C "$repo" rev-parse --verify --quiet refs/heads/feat/task-lat-001-elsewhere >/dev/null \
     || [[ -n "$(find "$repo/.nogging/state/worktrees" -name '*.json' -print -quit 2>/dev/null)" ]]; then
  cat "$work/implement.log" >&2
  echo "FAIL - worktree implement refuses a task missing at the base"; fail=1
else
  echo "ok   - worktree implement refuses a task missing at the base and creates nothing"
fi

# --- TASK-T3R-008 and -009: the ticket, roadmap, evidence, dashboard and api commands are gone ---
for retired in ticket roadmap evidence dashboard api; do
  set +e
  "$root/scripts/nogg" "$retired" >"$work/retired-$retired.log" 2>&1
  status=$?
  set -e
  if [[ "$status" -ne 2 ]] || ! grep -q "invalid choice: '$retired'" "$work/retired-$retired.log"; then
    cat "$work/retired-$retired.log" >&2
    echo "FAIL - nogg $retired is still a command"; fail=1
  else
    echo "ok   - nogg $retired is an unknown command"
  fi
done

if [[ "$fail" -ne 0 ]]; then
  echo "kept commands without the Console: FAILED"
  exit 1
fi
echo "all kept-commands-without-console checks passed"
