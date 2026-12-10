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

[[ $fail -eq 0 ]] && echo "nogg-test-report: all checks passed" || { echo "nogg-test-report: FAILED"; exit 1; }
