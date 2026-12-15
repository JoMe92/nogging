#!/usr/bin/env bash
# `nogg test report`, `nogg test integrity` and the integrity and budget lines of
# `nogg test bead`, plus the `doctor` trend NOTE. The aggregation and the trend
# rule are small cases in scripts/lib/testing_report_test.py; this file runs the
# commands on temporary repositories. Offline; every runner and `bd` is a stub.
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

if [[ -f "$here/lib/testing_report_test.py" ]]; then
  python3 "$here/lib/testing_report_test.py" >"$work/unit.out" 2>&1 && ok "testing_report_test.py" \
    || { bad "testing_report_test.py"; cat "$work/unit.out"; }
fi

# A repository whose develop holds one test file; <config JSON> is the whole config.
make_repo() { # <dir> <config JSON>
  local dir="$1"
  mkdir -p "$dir/.nogging" "$dir/scripts"
  git -C "$dir" init -q -b develop
  printf '%s' "$2" >"$dir/.nogging/config.json"
  printf '#!/usr/bin/env bash\nexit 0\n' >"$dir/scripts/test"
  chmod +x "$dir/scripts/test"
  printf '.nogging/state/\n.nogging/locks/\n' >"$dir/.gitignore"
  printf 'def test_one():\n    assert 1\n\ndef test_two():\n    assert 2\n' >"$dir/calc_test.py"
  git -C "$dir" add -A && git -C "$dir" commit -qm "chore: start"
}
config() { # <testing block JSON or null> [task_sizing JSON] [bd command]
  python3 - "$1" "${2:-null}" "${3:-bd}" <<'PY'
import json, sys
config = {"name": "fixture", "beads_command": sys.argv[3]}
if json.loads(sys.argv[1]) is not None:
    config["testing"] = json.loads(sys.argv[1])
if json.loads(sys.argv[2]) is not None:
    config["task_sizing"] = json.loads(sys.argv[2])
print(json.dumps(config))
PY
}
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
seed() { # <dir> <stage> <days ago> <seconds> [status]: one run record, written by the real writer
  python3 - "$here/lib" "$1/.nogging/state/testing" "$2" "$3" "$4" "${5:-passed}" <<'PY'
import datetime as dt, sys
sys.path.insert(0, sys.argv[1])
import testing_runs as runs
at = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=float(sys.argv[4]), minutes=1)).isoformat()
record = runs.build_record(stage=sys.argv[3], trigger="stage", status=sys.argv[6], exit_code=0,
                           seconds=float(sys.argv[5]), at=at)
runs.append_record(sys.argv[2], record)
PY
}

# --- nogg test bead: the integrity rule -------------------------------------------
repo="$work/consumer"
make_repo "$repo" "$(config null)"
git -C "$repo" switch -q -c feat/example
git -C "$repo" rm -q calc_test.py
git -C "$repo" commit -qm "test: drop calc tests [SPEC-t1]"
run "$repo" bead --base develop
check "the default in a consumer: the finding prints" has "$out" "FLAGGED"
check "the default in a consumer: the exit code is the stage's own" test "$rc" -eq 0
check "the stage ran its fallback" test "$(last "$repo" 'r["status"]')" = passed

repo="$work/enforced"
make_repo "$repo" "$(config '{"integrity": "enforce"}')"
git -C "$repo" switch -q -c feat/example
git -C "$repo" rm -q calc_test.py
git -C "$repo" commit -qm "test: drop calc tests [SPEC-t1]"
run "$repo" bead --base develop
check "at enforce an uncleared finding fails the stage" test "$rc" -eq 1
check "the record says failed" test "$(last "$repo" 'r["status"], r["exit"]')" = "('failed', 1)"

# --- nogg test integrity -----------------------------------------------------------
bd="$work/bd"
cat >"$bd" <<'SH'
#!/usr/bin/env bash
[[ "$1 $2" == "show SPEC-t1" ]] || exit 1
printf '[{"id":"SPEC-t1","labels":%s}]\n' "${BD_LABELS:-[]}"
SH
chmod +x "$bd"
weakened() { # <dir> <config>: develop plus a branch that justifies deleting a test with a trailer
  make_repo "$1" "$2"
  git -C "$1" switch -q -c feat/example
  git -C "$1" rm -q calc_test.py
  git -C "$1" commit -q -m "test: drop obsolete tests [SPEC-t1]" -m "Test-Integrity: the module they covered is gone"
}
repo="$work/trailer"
weakened "$repo" "$(config '{"integrity": "enforce"}' null "$bd")"
rc=0; out=$(BD_LABELS='[]' NOGGING_ROOT="$repo" "$nogg" test integrity --base develop 2>&1) || rc=$?
check "a trailer without a discovery note is flagged" has "$out" "Bead SPEC-t1 has no \`discovery\` label"
check "and fails at enforce" test "$rc" -eq 1
rc=0; out=$(BD_LABELS='["discovery"]' NOGGING_ROOT="$repo" "$nogg" test integrity --base develop 2>&1) || rc=$?
check "a trailer with the note passes" test "$rc" -eq 0
check "and prints the finding as justified" has "$out" "justified"

# --- nogg test report: the comparable full-run baseline on two hosts (#399) ----------
repo="$work/baseline"
make_repo "$repo" "$(config null)"
hostrun() { # <host dir> <dir> <nogg test args...>: like run, as another host
  local host="$1" dir="$2"; shift 2
  rc=0
  out=$(XDG_STATE_HOME="$host" NOGGING_ROOT="$dir" "$nogg" test "$@" 2>&1) || rc=$?
}
hostrun "$work/host-a" "$repo" report --json
check "no full run: the baseline is unavailable" has "$out" "no successful full run recorded"
hostrun "$work/host-a" "$repo" full --allow-full "baseline fixture"
check "host A ran the full stage" test "$rc" -eq 0
check "its record carries clean provenance" test "$(last "$repo" 'r["provenance"]["clean"]')" = True
check "and no command" lacks "$(tail -n1 "$repo/.nogging/state/testing/runs.jsonl")" "scripts/test"
records=$(wc -l <"$repo/.nogging/state/testing/runs.jsonl")
hostrun "$work/host-a" "$repo" report
check "host A finds its own run comparable" has "$out" "available: run"
check "the report states the exception route" has "$out" "--allow-full"
hostrun "$work/host-b" "$repo" report
check "host B sees it only as historical" has "$out" "historical: run"
check "naming the differing host" has "$out" "host differs"
check "the report ran no test and wrote no record" test "$(wc -l <"$repo/.nogging/state/testing/runs.jsonl")" -eq "$records"
echo dirty >>"$repo/calc_test.py"
hostrun "$work/host-a" "$repo" report
check "a dirty checkout keeps the checks due" has "$out" "this checkout has uncommitted changes"
git -C "$repo" checkout -q calc_test.py
git -C "$repo" commit -q --allow-empty -m "chore: next"
hostrun "$work/host-a" "$repo" report --json
check "another commit is no baseline" has "$out" '"commit differs"'

# --- nogg test report --candidates: read-only review candidates ---------------------
seed_slow() { # <dir> <bead> <name>=<seconds>...: one bead run with recorded slow cases
  python3 - "$here/lib" "$1/.nogging/state/testing" "$2" "${@:3}" <<'PY'
import datetime as dt, sys
sys.path.insert(0, sys.argv[1])
import testing_runs as runs
cases = [{"name": n, "seconds": float(s)} for n, s in (a.rsplit("=", 1) for a in sys.argv[4:])]
at = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(minutes=1)).isoformat()
runs.append_record(sys.argv[2], runs.build_record(stage="bead", trigger="stage", status="passed", exit_code=0,
                   seconds=30.0, at=at, bead=sys.argv[3], detail={"slowest": cases}))
PY
}
repo="$work/candidates"
make_repo "$repo" "$(config '{"integrity": "enforce"}' null "$bd")"
run "$repo" report --candidates
check "no history: the missing runtime is stated" has "$out" "runtime is absent"
check "and the exit code is 0" test "$rc" -eq 0
git -C "$repo" switch -q -c feat/example
printf 'def add(a, b):\n    return a + b\n' >"$repo/calc.py"
printf 'def test_three():\n    assert 3\n' >>"$repo/calc_test.py"
git -C "$repo" add -A && git -C "$repo" commit -qm "feat: add [SPEC-c1]"
for i in 1 2 3 4 5 6 7 8 9 10 11 12; do printf 'x = %s\n' "$i" >"$repo/t${i}_test.py"; done
git -C "$repo" add -A && git -C "$repo" commit -qm "test: only tests [SPEC-c2]"
seed_slow "$repo" SPEC-c1 "calc_test.py::test_one=9" "calc_test.py::test_two=4" "pkg.Klass.test_x=2"
seed_slow "$repo" SPEC-c2 "calc_test.py::test_one=3" $(for i in 1 2 3 4 5 6; do echo "gone/t${i}_test.py::c=1"; done)
seed_slow "$repo" SPEC-c2 $(for i in 7 8 9 10 11 12; do echo "gone/t${i}_test.py::c=1"; done)
before=$(git -C "$repo" status --porcelain; git -C "$repo" rev-parse HEAD)
rc=0; verdict1=$(BD_LABELS='[]' NOGGING_ROOT="$repo" "$nogg" test integrity --base develop 2>&1) || rc=$?; rc1=$rc
run "$repo" report --candidates --ratio 0.5
check "the costliest file ranks first, a repeated case counted once" has "$out" "calc_test.py: 13.0 s over 2 recorded slow cases"
check "its source is mapped" has "$out" "source calc.py"
check "a moved source is stated, not inferred" has "$out" "a moved, renamed or deleted source is not inferred"
check "an unsupported name is stated" has "$out" "no supported file form"
check "zero production lines give no ratio" has "$out" "SPEC-c2: 12 test lines and 0 production lines in 1 commit; ratio n/a"
check "the advisory ratio marks a Bead" has "$out" "at or above the advisory ratio"
check "the report never declares redundancy" has "$out" "not a finding of redundancy"
rc=0; json=$(NOGGING_ROOT="$repo" "$nogg" test report --candidates --json 2>&1) || rc=$?
count=$(python3 -c 'import json,sys; c=json.loads(sys.stdin.read())["candidates"]; print(len(c["runtime"]), c["ratio"])' <<<"$json")
check "the JSON view is bounded and the ratio is opt-in" test "$count" = "10 None"
after=$(git -C "$repo" status --porcelain; git -C "$repo" rev-parse HEAD)
check "the report modifies no file" test "$before" = "$after"
rc=0; verdict2=$(BD_LABELS='[]' NOGGING_ROOT="$repo" "$nogg" test integrity --base develop 2>&1) || rc=$?
check "the integrity verdict is unchanged" test "$verdict1/$rc1" = "$verdict2/$rc"
run "$repo" bead --ratio 2
check "--ratio outside the report is refused" test "$rc" -eq 2
run "$repo" report --ratio 2
check "--ratio without --candidates is refused" test "$rc" -eq 2

# --- nogg test report: the most often failing suites -----------------------------------
repo="$work/failing"
make_repo "$repo" "$(config '{"stages": {"changed": "scripts/flaky {timings}"}}')"
cat >"$repo/scripts/flaky" <<'SH'
#!/usr/bin/env bash
printf '1.0\tscripts/flaky.test.sh\tfail\n2.0\tscripts/fine.test.sh\tpass\n' >"$1"
exit 1
SH
chmod +x "$repo/scripts/flaky"
echo 'x = 1' >>"$repo/calc_test.py"
run "$repo" changed
run "$repo" changed
check "a failing stage records its failed suite" test "$(last "$repo" 'r["failed_names"]')" = "['scripts/flaky.test.sh']"
run "$repo" report
check "the report lists the most often failing suites" has "$out" "most often failing suites"
check "with the count and the last failure time" \
  grep -Eq '^ +2 failures  last [0-9T:+-]+  scripts/flaky\.test\.sh$' <<<"$out"
check "a passing suite is not listed" lacks "$(sed -n '/most often failing/,$p' <<<"$out")" "fine.test.sh"
run "$repo" report --json
check "the JSON names it too" test "$(python3 -c 'import json,sys; print([(f["name"], f["failures"]) for f in json.load(sys.stdin)["failing"]])' <<<"$out")" = "[('scripts/flaky.test.sh', 2)]"

[[ $fail -eq 0 ]] && echo "nogg-test-report: all checks passed" || { echo "nogg-test-report: FAILED"; exit 1; }
