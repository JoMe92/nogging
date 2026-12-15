#!/usr/bin/env bash
# `nogg test nightly`: the gates and the record are small cases in
# scripts/lib/testing_nightly_test.py; this file runs real firings on a temporary
# repository with a bare origin, and with a stub suite. Offline, a private slot root,
# no systemd: the units are covered by scripts/cli.test.sh.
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

if [[ -f "$here/lib/testing_nightly_test.py" ]]; then
  python3 "$here/lib/testing_nightly_test.py" >"$work/unit.out" 2>&1 && ok "testing_nightly_test.py" \
    || { bad "testing_nightly_test.py"; cat "$work/unit.out"; }
fi

# One firing with the host's facts injected: nogg stays a real file, its git and its
# inner `test full --nightly` stay real processes.
cat >"$work/fire.py" <<'PY'
import sys
from importlib.machinery import SourceFileLoader
sys.dont_write_bytecode = True
m = SourceFileLoader("nogg_nightly", sys.argv[1]).load_module()
m.testing_module_cli().test_nightly(m.testing_cli_host(), facts=lambda: (float(sys.argv[2]), 4, int(sys.argv[3])))
PY
fire() { # <load> <hour>: sets rc and out
  rc=0
  out=$(cd "$main" && NOGGING_ROOT="$main" SUITE_RUNS="$work/suite-runs" python3 "$work/fire.py" "$nogg" "$1" "$2" 2>&1) || rc=$?
}
suite_runs() { if [[ -f "$work/suite-runs" ]]; then wc -l <"$work/suite-runs" | tr -d ' '; else echo 0; fi; }
state() { echo "$main/.nogging/state/testing"; }
record() { # <python expression over r>: a field of nightly-last.json
  python3 - "$(state)/nightly-last.json" "$1" <<'PY'
import json, sys
r = json.load(open(sys.argv[1]))
print(eval(sys.argv[2]))
PY
}
last_run() { # <python expression over r>: a field of the newest run record
  python3 - "$(state)/runs.jsonl" "$1" <<'PY'
import json, sys
r = json.loads(open(sys.argv[1]).read().splitlines()[-1])
print(eval(sys.argv[2]))
PY
}
make_main() { # <testing block as JSON>
  rm -rf "$work/repo" "$work/origin.git" "$work/suite-runs"
  mkdir -p "$work/repo"
  main="$work/repo/main"
  mkdir -p "$main/.nogging"
  git init -q --bare -b develop "$work/origin.git"
  git -C "$main" init -q -b develop
  git -C "$main" remote add origin "$work/origin.git"
  python3 - "$main/.nogging/config.json" "$1" <<'PY'
import json, sys
config = {"name": "fixture", "beads_command": "bd", "testing": json.loads(sys.argv[2])}
open(sys.argv[1], "w").write(json.dumps(config))
PY
  cat >"$main/suite.sh" <<'SH'
#!/usr/bin/env bash
pwd >>"$SUITE_RUNS"
if [[ -f failing ]]; then
  echo "=== tests/a"
  echo "FAIL - tests/a"
  exit 1
fi
echo "PASS - tests/a"
SH
  chmod +x "$main/suite.sh"
  printf '.nogging/state/\n.nogging/locks/\nnode_modules/\n' >"$main/.gitignore"
  commit_and_push "chore: start"
}
commit_and_push() { # <subject>
  git -C "$main" add -A
  git -C "$main" commit -qm "$1"
  git -C "$main" push -q origin develop
}
new_commit() { date +%N >"$main/changed"; commit_and_push "chore: change $1"; }
head_of() { git -C "$main" rev-parse HEAD; }

block='{"stages": {"full": "./suite.sh"}}'

make_main "$block"

# --- a failure, then a later pass ------------------------------------------------
: >"$main/failing"; commit_and_push "test: fail"
fire 0.1 2
check "a failed run exits with the suite's code" test "$rc" -eq 1
check "the record says failed" test "$(record 'r["status"]')" = failed
check "the record names the failed test" test "$(record 'r["failed"]')" = "['tests/a']"
log="$main/$(record 'r["log"]')"
check "the log holds the whole run, not a tail" grep -qxF "=== tests/a" "$log"
check "the log survives the stage's pruning" test "$(stat -c %i "$log")" != "$(stat -c %i "$(state)"/logs/full-*.0.log | tail -1)"
git -C "$main" rm -q failing; commit_and_push "fix: pass"
fire 0.1 2
check "a later run passes" test "$(record 'r["status"], r["failed"]')" = "('passed', [])"

# --- a host-local capacity applies to the nightly run too (TASK-HCP-002) --------------
hold_slot() { # one heavy run elsewhere holds slot 1 of the host's pool
  python3 - "$here/lib" "$NOGG_TEST_SLOT_ROOT" "$work/held" <<'PY' &
import sys, time
sys.path.insert(0, sys.argv[1]); sys.dont_write_bytecode = True
import testing_slots as s
s.prepare(sys.argv[2])
fd = s.try_acquire(sys.argv[2], 2, "bead")
open(sys.argv[3], "w").write("ready" if fd is not None else "busy")
time.sleep(60)
PY
  holder=$!
  for _ in $(seq 100); do [[ -s "$work/held" ]] && break; sleep 0.05; done
}
rm -f "$work/held"; hold_slot
new_commit shared
fire 0.1 5
check "with the tracked two slots the last firing still takes the free one" test "$(record 'r["status"]')" = passed
new_commit local
mkdir -p "$(state)"; printf '{"max_parallel_heavy": 1, "slot_wait_seconds": 1}' >"$(state)/host-capacity.json"; chmod 600 "$(state)/host-capacity.json"
before=$(wc -l <"$work/suite-runs" | tr -d ' ')
fire 0.1 5
check "a host-local single slot is held, so the run waits out its short wait" has "$out" "deferred: no heavy test slot in time"
check "and the suite did not run" test "$(wc -l <"$work/suite-runs" | tr -d ' ')" = "$before"
kill -KILL "$holder"; wait "$holder" 2>/dev/null || true
rm -f "$(state)/host-capacity.json"

[[ $fail -eq 0 ]] && echo "all nogg test nightly checks passed"
exit "$fail"
