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

for unit in testing_stages_test.py testing_runs_test.py; do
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

# --- budgets report and never kill --------------------------------------------------
repo="$work/budget"
make_repo "$repo" '{"stages": {"changed": "true"}, "budgets": {"changed": 0.0001}}'
run "$repo" changed
check "a green run over budget exits 0" test "$rc" -eq 0
check "and prints the budget line" has "$out" "(testing.budgets.changed)"
check "and records it" test "$(last "$repo" 'r["over_budget"]')" = True

if [[ $fail -ne 0 ]]; then
  echo "nogg test checks failed" >&2
  exit 1
fi
echo "all nogg test checks passed"
