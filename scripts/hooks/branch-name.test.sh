#!/usr/bin/env bash
# Focused checks for scripts/check-branch-name (TASK-BRANCH-003).
#
# Self-contained: builds a scratch git repo with its own openspec/changes/ tree
# and runs check-branch-name from inside it, so this test passes in any repo
# Nogging is installed into — it does not depend on this repo's change names
# (SPEC-9s1 / SPEC-kbh: hard-coded names broke scripts/test in every target repo).
set -euo pipefail

script="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/check-branch-name"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

repo="$work/repo"
mkdir -p "$repo"
git -C "$repo" init -q
mkdir -p "$repo/openspec/changes/example-feature"
mkdir -p "$repo/openspec/changes/archive/2026-01-01-old-feature"
: > "$repo/openspec/changes/example-feature/proposal.md"
: > "$repo/openspec/changes/archive/2026-01-01-old-feature/proposal.md"

fail=0

# run <expect: pass|fail> <description> <ref>
run() {
  local expect="$1" desc="$2" ref="$3"
  local rc=0
  ( cd "$repo" && "$script" "$ref" ) >/dev/null 2>&1 || rc=$?
  local got="pass"; [[ $rc -ne 0 ]] && got="fail"
  if [[ "$got" == "$expect" ]]; then
    echo "ok   - $desc"
  else
    echo "FAIL - $desc (expected $expect, got $got, rc=$rc)"
    fail=1
  fi
}

run pass "live change branch accepted"               "feat/example-feature"
run pass "refs/heads/ prefix stripped"               "refs/heads/feat/example-feature"
run pass "archived change branch accepted"           "fix/old-feature"
run pass "planning hierarchy accepted"                "plan/authentication/oauth-login"
run pass "planning hierarchy supports kebab segments" "plan/agent-runtime/parallel-execution"
run pass "chore/<topic> accepted"                    "chore/upgrade-ci"
run fail "unknown type wip/x rejected"               "wip/example-feature"
run fail "change branch with no directory rejected"  "feat/no-such-change-here"
run fail "'archive' is not a change slug"            "feat/archive"
run fail "legacy two-part planning branch rejected"   "plan/multi-change-cleanup"
run fail "planning branch needs description"          "plan/authentication"
run fail "planning ID must be kebab-case"             "plan/Auth/login"
run fail "planning description must be kebab-case"    "plan/authentication/OAuth-Login"
run fail "planning branch has exactly three parts"    "plan/a/b/c"
run pass "main accepted"                             "main"
run pass "develop accepted"                          "develop"
run fail "empty ref fails closed"                    ""
run fail "detached HEAD fails closed"                "HEAD"

# TASK-CSB-003: a rejected claude/* ref gets the cloud-session hint.
out=$(cd "$repo" && "$script" "claude/some-session" 2>&1) || true
if [[ "$out" == *"cloud session branch: push the worktree branch from"*"nogg worktree implement"*"instead."* ]]; then
  echo "ok   - rejected claude/* ref prints the cloud-session hint"
else
  echo "FAIL - rejected claude/* ref prints the cloud-session hint (got: $out)"
  fail=1
fi
out=$(cd "$repo" && "$script" "feat/example-feature" 2>&1) || true
if [[ "$out" != *"cloud session branch"* ]]; then
  echo "ok   - accepted non-claude ref prints no cloud-session hint"
else
  echo "FAIL - accepted non-claude ref prints no cloud-session hint (got: $out)"
  fail=1
fi

# TASK-CER-002 (adaptive-ceremony): "A fast-lane branch needs the switch". The
# rule reads ceremony.mode from .nogging/config.json through `nogg ceremony` and
# needs no `bd`: the fixture's beads_command does not exist.
set_mode() { # <mode or empty for no ceremony block>
  local extra=""
  [[ -n "$1" ]] && extra=", \"ceremony\": {\"mode\": \"$1\"}"
  mkdir -p "$repo/.nogging"
  printf '{"name": "fixture", "beads_command": "/nonexistent/bd"%s}\n' "$extra" > "$repo/.nogging/config.json"
}
run fail "fast-lane branch rejected without a configuration file" "fix/fast-spec-ab12"
set_mode ""
run fail "fast-lane branch rejected with no ceremony block"       "fix/fast-spec-ab12"
set_mode "always-full"
run fail "fast-lane branch rejected under always-full"            "fix/fast-spec-ab12"
out=$(cd "$repo" && "$script" "fix/fast-spec-ab12" 2>&1) || true
if [[ "$out" == *"ceremony.mode"*"the mode in effect is always-full"* ]]; then
  echo "ok   - the always-full refusal names the mode"
else
  echo "FAIL - the always-full refusal names the mode (got: $out)"
  fail=1
fi
set_mode "sometimes"
run fail "an unknown mode falls back to always-full"              "fix/fast-spec-ab12"
set_mode "adaptive"
run pass "fast-lane branch accepted under adaptive"               "fix/fast-spec-ab12"
run pass "fast-lane branch accepts every change type"             "refactor/fast-spec-ab12"
run fail "a bare fast- slug is not a fast-lane branch"            "fix/fast-"
run fail "another missing change stays rejected under adaptive"   "feat/no-such-change-here"
run pass "a live change stays accepted under adaptive"            "feat/example-feature"
set_mode "always-fast"
run pass "fast-lane branch accepted under always-fast"            "fix/fast-spec-ab12"
mkdir -p "$repo/openspec/changes/fast-startup"
set_mode "always-full"
run pass "a change named fast-<x> stays a change branch under always-full" "perf/fast-startup"
rm -rf "$repo/.nogging"

# TASK-CCW-003: a branch that names exactly one mapped task. The fixture holds
# live and archived task rows only as files; no `bd`, network or prompt exists.
mkdir -p "$repo/openspec/changes/task-host/" "$repo/openspec/changes/other-host" \
         "$repo/openspec/changes/archive/2026-02-02-done-host" "$repo/openspec/changes/fenced-host" \
         "$repo/openspec/changes/dupe-one" "$repo/openspec/changes/dupe-two" "$repo/openspec/changes/task-collide"
printf '%s\n' '# Tasks' '- [ ] TASK-GAR-003 Request layer' '- [ ] TASK-GAR-0030 Wider number' \
  '- [ ] TASK-GAR-API-004 Compound area' '- [ ] TASK-GAR-005 Number first' '- [ ] TASK-GAR-005-2 Looks like a description' \
  'Prose mentions TASK-PRO-001 only.' '- [ ] TASK-NOSP-001x not a boundary' > "$repo/openspec/changes/task-host/tasks.md"
printf '%s\n' '- [x] TASK-OLD-001 Archived row' > "$repo/openspec/changes/archive/2026-02-02-done-host/tasks.md"
printf '%s\n' '```' '- [ ] TASK-FEN-001 Fenced example' '```' > "$repo/openspec/changes/fenced-host/tasks.md"
printf '%s\n' '- [ ] TASK-DUP-001 first' > "$repo/openspec/changes/dupe-one/tasks.md"
printf '%s\n' '- [ ] TASK-DUP-001 second' > "$repo/openspec/changes/dupe-two/tasks.md"
printf '%s\n' '- [ ] TASK-COL-001 shadowed by the change of the same name' > "$repo/openspec/changes/other-host/tasks.md"
run pass "task branch accepted"                                   "feat/task-gar-003"
run pass "task branch accepts a description"                      "fix/task-gar-003-request-layer"
run pass "task branch with refs/heads/ prefix"                    "refs/heads/feat/task-gar-003-request-layer"
run pass "compound task area accepted"                            "refactor/task-gar-api-004-parser"
run pass "archived task branch accepted"                          "feat/task-old-001-cleanup"
run fail "unknown task ID rejected"                               "feat/task-gar-009-x"
run fail "number width must be exact"                             "feat/task-gar-3"
run fail "a prefix of a wider number is rejected"                 "feat/task-gar-00"
run pass "the wider number is its own task"                       "feat/task-gar-0030"
run fail "an area prefix is rejected"                             "feat/task-gar"
run fail "a bare task slug is rejected"                           "feat/task"
run fail "a duplicated task ID is rejected"                       "feat/task-dup-001"
run fail "a prose mention is not a row"                           "feat/task-pro-001"
run fail "a fenced example is not a row"                          "feat/task-fen-001"
run fail "a row without a token boundary is not a row"            "feat/task-nosp-001"
run fail "a description that reads as another task is ambiguous"  "feat/task-gar-005-2-x"
run pass "a description with letters after a number is unambiguous" "feat/task-gar-005-2fa"
run pass "an existing change slug wins over the task form"        "feat/task-host"
run pass "chore topics stay free"                                 "chore/task-nothing-000"
mkdir -p "$work/outside" && printf '%s\n' '- [ ] TASK-SYM-001 outside' > "$work/outside/tasks.md"
ln -s "$work/outside" "$repo/openspec/changes/linked-change"
run fail "a symlinked change directory is ignored"                "feat/task-sym-001"
rm -f "$repo/openspec/changes/linked-change"
mkdir -p "$repo/openspec/changes/linked-file" && ln -s "$work/outside/tasks.md" "$repo/openspec/changes/linked-file/tasks.md"
run fail "a symlinked tasks file is ignored"                      "feat/task-sym-001"
out=$(cd "$repo" && "$script" "feat/task-gar-009-x" 2>&1) || true
if [[ "$out" == *"no task row"*"feat/task-gar-003-request-layer"* ]]; then
  echo "ok   - a refusal names the safe correction"
else
  echo "FAIL - a refusal names the safe correction (got: $out)"; fail=1
fi
out=$(cd "$repo" && "$script" --resolve-task "feat/task-old-001-x" 2>&1); [[ "$out" == "task=TASK-OLD-001 state=archived" ]] \
  && echo "ok   - resolve-task reports an archived task" || { echo "FAIL - resolve-task archived (got: $out)"; fail=1; }
out=$(cd "$repo" && "$script" --resolve-task "feat/task-gar-003" 2>&1); [[ "$out" == "task=TASK-GAR-003 state=live" ]] \
  && echo "ok   - resolve-task reports a live task" || { echo "FAIL - resolve-task live (got: $out)"; fail=1; }
rc=0; (cd "$repo" && "$script" --resolve-task "feat/example-feature") >/dev/null 2>&1 || rc=$?
[[ $rc -eq 2 ]] && echo "ok   - resolve-task: a non-task branch is not a task" || { echo "FAIL - resolve-task non-task rc=$rc"; fail=1; }
rc=0; (cd "$repo" && "$script" --resolve-task "feat/task-dup-001") >/dev/null 2>&1 || rc=$?
[[ $rc -eq 1 ]] && echo "ok   - resolve-task refuses a duplicate" || { echo "FAIL - resolve-task duplicate rc=$rc"; fail=1; }

if [[ $fail -ne 0 ]]; then
  echo "check-branch-name checks failed" >&2
  exit 1
fi
echo "all check-branch-name checks passed"
