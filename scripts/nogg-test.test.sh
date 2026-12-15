#!/usr/bin/env bash
# `nogg test changed|commit|bead|full`: the pure tables are small cases in
# scripts/lib/testing_*_test.py; this file runs the command on temporary
# repositories, and takes real flock slots across real processes. Offline; every
# runner is a stub script, and a private slot root keeps this suite off the
# host's real slots.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/lib/test-env.sh
source "$here/lib/test-env.sh"
nogg="$here/nogg"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
export TMPDIR="$work/tmp" NOGG_TEST_SLOT_ROOT="$work/slots" NOGG_TEST_SLOT_POLL_SECONDS=0.05
mkdir -p "$TMPDIR"

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }
check() { # <description> <test-expr...>
  local desc="$1"; shift
  if "$@"; then ok "$desc"; else bad "$desc"; fi
}
has() { grep -qF -- "$2" <<<"$1"; }
lacks() { ! grep -qF -- "$2" <<<"$1"; }
count() { if [[ -z "$1" ]]; then echo 0; else wc -l <<<"$1" | tr -d ' '; fi; }

for unit in testing_stages_test.py testing_runs_test.py testing_slots_test.py testing_state_test.py; do
  if [[ -f "$here/lib/$unit" ]]; then
    python3 "$here/lib/$unit" >"$work/unit.out" 2>&1 && ok "$unit" || { bad "$unit"; cat "$work/unit.out"; }
  fi
done

# A repository whose `record` stub logs its argv, one argument per line, to args.log.
make_repo() { # <dir> [testing block as JSON]
  local dir="$1" block="${2:-null}"
  mkdir -p "$dir/.nogging" "$dir/scripts"
  git -C "$dir" init -q -b develop
  python3 - "$dir/.nogging/config.json" "$block" <<'PY'
import json, sys
config = {"name": "fixture", "beads_command": "bd"}
block = json.loads(sys.argv[2])
if block is not None:
    config["testing"] = block
open(sys.argv[1], "w").write(json.dumps(config))
PY
  cat >"$dir/record" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$@" >>args.log
exit "${RECORD_EXIT:-0}"
SH
  chmod +x "$dir/record"
  printf '.nogging/state/\n.nogging/locks/\nargs.log\nrecord\n' >"$dir/.gitignore"
  git -C "$dir" add -A && git -C "$dir" commit -qm "chore: start"
}
stages() { python3 -c 'import json,sys; print(json.dumps({"stages": {sys.argv[1]: sys.argv[2]}}))' "$1" "$2"; }
run() { # <dir> <nogg test args...>: sets rc and out, stdout and stderr merged
  local dir="$1"; shift
  rc=0
  out=$(NOGGING_ROOT="$dir" "$nogg" test "$@" 2>&1) || rc=$?
}
last() { # <dir> <python expression over r>: a field of the newest run record
  python3 - "$1/.nogging/state/testing/runs.jsonl" "$2" <<'PY'
import json, sys
r = json.loads(open(sys.argv[1]).read().splitlines()[-1])
print(eval(sys.argv[2]))
PY
}

# --- a configured stage runs quietly -------------------------------------------
repo="$work/quiet"
make_repo "$repo" "$(stages changed './record {test_files}')"
: >"$repo/a.test.sh"; : >"$repo/plain.py"
run "$repo" changed
check "a configured stage passes" test "$rc" -eq 0
check "the runner receives exactly the changed test" test "$(cat "$repo/args.log")" = "./a.test.sh"
check "a passing run prints one summary line" test "$(count "$out")" -eq 1
check "the line is run-quiet's" has "$out" "ok: ./record ./a.test.sh"
check "the log is kept in the state directory" has "$out" ".nogging/state/testing/logs/changed-"
check "the record says passed" test "$(last "$repo" 'r["status"]')" = passed
check "the record holds no command line" bash -c '! grep -q "record" "$1"' _ "$repo/.nogging/state/testing/runs.jsonl"

# --- a failing stage keeps its code, a list stops at the first failure -------------
repo="$work/list"
make_repo "$repo" '{"stages": {"changed": ["./record first", "./record second"], "commit": ["./record one", "./record two"]}}'
run "$repo" changed
check "a list runs in order" test "$(tr '\n' ' ' <"$repo/args.log")" = "first second "
check "a list prints one line per command" test "$(count "$out")" -eq 2
rm "$repo/args.log"
rc=0; out=$(RECORD_EXIT=9 NOGGING_ROOT="$repo" "$nogg" test commit 2>&1) || rc=$?
check "the exit code is the command's own" test "$rc" -eq 9
check "the list stops at the first failure" test "$(cat "$repo/args.log")" = one
check "the record says failed" test "$(last "$repo" 'r["status"], r["exit"]')" = "('failed', 9)"

# --- a denied command stays denied ----------------------------------------------
direct_out=$(NOGGING_ROOT="$work/quiet" "$nogg" run-quiet -- sudo true 2>&1 || true)
repo="$work/floor"
make_repo "$repo" '{"stages": {"changed": ["./record first", "sudo true"]}}'
run "$repo" changed
check "a denied command exits 77" test "$rc" -eq 77
check "and is reported as run-quiet reports it" \
  has "$out" "$(grep -o 'refusing: the wrapped command could run .* a wrapper never lifts them' <<<"$direct_out")"
check "and nothing in the stage ran" test ! -e "$repo/args.log"
check "the refusal is recorded" test "$(last "$repo" 'r["status"]')" = refused

# A session's own deny list applies too, and the session names the record.
repo="$work/session"
make_repo "$repo" '{"stages": {"changed": "git push origin develop", "commit": "true"}}'
mkdir -p "$repo/.nogging/state/sessions"
printf '{"permissions": {"deny": ["Bash(git push:*)"]}}' >"$work/settings.json"
printf '{"name": "lead-x", "role": "lead", "bead_id": "SPEC-session", "state": "running", "effective_settings_path": "%s"}' \
  "$work/settings.json" >"$repo/.nogging/state/sessions/lead-x.json"
rc=0; out=$(NOGG_SESSION_NAME=lead-x NOGGING_ROOT="$repo" "$nogg" test changed 2>&1) || rc=$?
check "a session's deny rule refuses a stage command" test "$rc" -eq 77
check "and names the rule" has "$out" "Bash(git push:*)"
rc=0; out=$(NOGG_SESSION_NAME=lead-x NOGGING_ROOT="$repo" "$nogg" test commit 2>&1) || rc=$?
check "the record names the session, its role and its Bead" \
  test "$(last "$repo" 'r["session"], r["role"], r["bead"]')" = "('lead-x', 'lead', 'SPEC-session')"

# --- the record holds the worktree state it tested (agent-work-context Decision 6) ------
repo="$work/state"
make_repo "$repo" '{"stages": {"changed": "true", "commit": "./record"}}'
run "$repo" changed
clean=$(last "$repo" 'r["state"]["head"], r["state"]["diff"], r["state"]["untracked"]')
check "a clean tree's record holds the head" \
  test "$(last "$repo" 'r["state"]["head"]')" = "$(git -C "$repo" rev-parse HEAD)"
printf 'edit\n' >>"$repo/.gitignore"; printf 'new\n' >"$repo/untracked.txt"
run "$repo" changed
check "a dirty tree is fingerprinted: the same head, another state" \
  test "$(last "$repo" 'r["state"]["head"]')" = "$(git -C "$repo" rev-parse HEAD)" -a \
       "$(last "$repo" 'r["state"]["head"], r["state"]["diff"], r["state"]["untracked"]')" != "$clean"
check "and names the paths that differ from the head" \
  test "$(last "$repo" 'sorted(r["state"]["paths"])')" = "['.gitignore', 'untracked.txt']"
rc=0; out=$(RECORD_EXIT=4 NOGG_TEST_STATE_SECONDS=0 NOGGING_ROOT="$repo" "$nogg" test commit 2>&1) || rc=$?
check "a fingerprint past its bound reads unknown" test "$(last "$repo" 'r["state"]')" = unknown
check "and the run keeps its exit code" test "$rc" -eq 4 -a "$(last "$repo" 'r["exit"]')" = 4

# --- budgets report and never kill --------------------------------------------------
repo="$work/budget"
make_repo "$repo" '{"stages": {"changed": "true"}, "budgets": {"changed": 0.0001}}'
run "$repo" changed
check "a green run over budget exits 0" test "$rc" -eq 0
check "and prints the budget line" has "$out" "(testing.budgets.changed)"
check "and records it" test "$(last "$repo" 'r["over_budget"]')" = True

# --- the test slots ----------------------------------------------------------------
# A holder process takes both slots, as two `bead` runs elsewhere on the host would.
hold_slots() { # <ready file>: in the background; sets holder
  python3 - "$here/lib" "$NOGG_TEST_SLOT_ROOT" "$1" <<'PY' &
import os, sys, time
sys.path.insert(0, sys.argv[1]); sys.dont_write_bytecode = True
import testing_slots as s
s.prepare(sys.argv[2])
fds = [s.try_acquire(sys.argv[2], 2, "bead") for _ in range(2)]
open(sys.argv[3], "w").write("ready" if all(f is not None for f in fds) else "busy")
time.sleep(60)
PY
  holder=$!
  for _ in $(seq 100); do [[ -s $1 ]] && break; sleep 0.05; done
}
repo="$work/slots-repo"
make_repo "$repo" '{"stages": {"changed": "./record {test_files}"}, "heavy_stages": ["changed"], "slot_wait_seconds": 1}'
cat >"$repo/record" <<'SH'
#!/usr/bin/env bash
printf 'jobs=%s held=%s\n' "${NOGG_TEST_JOBS-}" "${NOGG_TEST_SLOT_HELD-}" >>args.log
SH
mkdir -p "$repo/scripts" && cp "$repo/record" "$repo/scripts/test"
: >"$repo/a.test.sh"
cores=$(python3 -c 'import os; print(max(1, (os.cpu_count() or 1) // 2))')
run "$repo" changed
check "a gated stage passes when a slot is free" test "$rc" -eq 0
check "its tests run with NOGG_TEST_JOBS = cores / slots, marked as holding a slot" \
  test "$(cat "$repo/args.log")" = "jobs=$cores held=1"
rm "$repo/args.log"
rc=0; out=$(NOGG_TEST_JOBS=3 NOGGING_ROOT="$repo" "$nogg" test changed 2>&1) || rc=$?
check "a width the caller set is kept" test "$(cat "$repo/args.log")" = "jobs=3 held=1"
rm "$repo/args.log"

hold_slots "$work/ready"
check "the holder took both slots" test "$(cat "$work/ready")" = ready
run "$repo" changed
check "with no free slot the stage exits 75 once the wait runs out" test "$rc" -eq 75
check "it prints one waiting line with its place in the queue" \
  test "$(grep -c 'waiting for a test slot (position 1), held by bead, bead; up to 1 s' <<<"$out")" -eq 1
check "and says why it gave up" has "$out" "no test slot after 1 s (testing.slot_wait_seconds), held by bead, bead"
check "and nothing ran" test ! -e "$repo/args.log"
check "the refusal is recorded" test "$(last "$repo" 'r["status"], r["exit"]')" = "('refused', 75)"
rc=0; out=$(NOGGING_ROOT="$repo" "$nogg" run-quiet -- ./scripts/test 2>&1) || rc=$?
check "run-quiet of a suite waits for a slot too" test "$rc" -eq 75
check "and says so" has "$out" "waiting for a test slot (position 1)"
rc=0; out=$(NOGGING_ROOT="$repo" "$nogg" run-quiet -- true 2>&1) || rc=$?
check "run-quiet of anything else is never gated" test "$rc" -eq 0
kill -KILL "$holder"; wait "$holder" 2>/dev/null || true
run "$repo" changed
check "a killed holder's slots are free again with no cleanup" test "$rc" -eq 0
rm "$repo/args.log"
rc=0; out=$(cd "$repo" && NOGGING_ROOT="$repo" "$nogg" run-quiet -- ./scripts/test 2>&1) || rc=$?
check "run-quiet of a suite takes a slot and sets the width" test "$(cat "$repo/args.log")" = "jobs=$cores held=1"
check "a waiter's queue ticket does not outlive it" test -z "$(ls -A "$NOGG_TEST_SLOT_ROOT/queue")"

# --- the real scripts/test names its failed suites in the run record -----------
# Once on the shipped defaults (no testing block) and once on this repository's
# configured `changed` stage: both must record the failed name and both timings.
for variant in default configured; do
  repo="$work/suites-$variant"
  if [[ $variant == default ]]; then
    make_repo "$repo"
  else
    make_repo "$repo" "$(stages changed 'scripts/test --only {test_files} --timings {timings}')"
  fi
  mkdir -p "$repo/scripts/lib"
  cp "$here/test" "$repo/scripts/test" && cp "$here/lib/test-env.sh" "$repo/scripts/lib/test-env.sh"
  printf 'exit 0\n' >"$repo/good.test.sh"; printf 'exit 1\n' >"$repo/bad.test.sh"
  run "$repo" changed
  check "$variant: a failing suite fails the stage" test "$rc" -ne 0
  check "$variant: the record names the failed suite" test "$(last "$repo" 'r["failed_names"]')" = "['bad.test.sh']"
  check "$variant: the record counts one failure" test "$(last "$repo" 'r["failed_tests"]')" = 1
  check "$variant: the record times both suites" \
    test "$(last "$repo" 'sorted(t["name"] for t in r["slowest"])')" = "['bad.test.sh', 'good.test.sh']"
done

if [[ $fail -ne 0 ]]; then
  echo "nogg test checks failed" >&2
  exit 1
fi
echo "all nogg test checks passed"
