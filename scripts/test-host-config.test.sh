#!/usr/bin/env bash
# TASK-HCP-002 (GitHub #398): the host-local heavy-test capacity file. The bounds, the
# precedence and the refusals are small cases in scripts/lib/testing_stages_test.py; this file
# runs the real command on temporary repositories: two hosts' local files beside one tracked
# config, a linked checkout, competing heavy slots, and the same capacity line in doctor's
# NOTE and in the stage's own output. Offline, a private slot root, nothing tracked changes.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/lib/test-env.sh
source "$here/lib/test-env.sh"
nogg="$here/nogg"
work=$(mktemp -d)
trap 'rm -rf "$work"; [[ -z "${holder:-}" ]] || kill -KILL "$holder" 2>/dev/null || true' EXIT
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
export TMPDIR="$work/tmp" NOGG_TEST_SLOT_ROOT="$work/slots" NOGG_TEST_SLOT_POLL_SECONDS=0.05
mkdir -p "$TMPDIR"

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }
check() { local desc="$1"; shift; if "$@"; then ok "$desc"; else bad "$desc"; fi; }
has() { grep -qF -- "$2" <<<"$1"; }
lacks() { ! grep -qF -- "$2" <<<"$1"; }

make_repo() { # <dir> <testing block as JSON>
  local dir="$1"
  mkdir -p "$dir/.nogging" "$dir/scripts"
  git -C "$dir" init -q -b develop
  python3 - "$dir/.nogging/config.json" "$2" <<'PY'
import json, sys
open(sys.argv[1], "w").write(json.dumps({"name": "fixture", "beads_command": "bd", "testing": json.loads(sys.argv[2])}))
PY
  printf '#!/usr/bin/env bash\nexit 0\n' >"$dir/record"; chmod +x "$dir/record"
  printf '.nogging/state/\n.nogging/locks/\n' >"$dir/.gitignore"
  git -C "$dir" add -A && git -C "$dir" commit -qm "chore: start"
}
host_file() { # <dir> <json> [mode]: the untracked per-host file in <dir>'s state area
  mkdir -p "$1/.nogging/state/testing"
  printf '%s' "$2" >"$1/.nogging/state/testing/host-capacity.json"
  chmod "${3:-600}" "$1/.nogging/state/testing/host-capacity.json"
}
run() { local dir="$1"; shift; rc=0; out=$(NOGGING_ROOT="$dir" "$nogg" test "$@" 2>&1) || rc=$?; }
note() { # <dir>: the capacity NOTE and any capacity WARN of doctor's readers
  NOGGING_ROOT="$1" python3 - "$nogg" <<'PY'
import sys
from importlib.machinery import SourceFileLoader
sys.dont_write_bytecode = True
m = SourceFileLoader("nogg_host", sys.argv[1]).load_module()
d = m.doctor_module_cli()
for line in d.testing_capacity_notes(m.DOCTOR_HOST) + d.testing_config_warnings(m.DOCTOR_HOST):
    print(line)
PY
}
hold_slot() { # <ready file> <count>: one heavy run elsewhere on the host holds a slot
  python3 - "$here/lib" "$NOGG_TEST_SLOT_ROOT" "$1" "$2" <<'PY' &
import sys, time
sys.path.insert(0, sys.argv[1]); sys.dont_write_bytecode = True
import testing_slots as s
s.prepare(sys.argv[2])
fd = s.try_acquire(sys.argv[2], int(sys.argv[4]), "bead")
open(sys.argv[3], "w").write("ready" if fd is not None else "busy")
time.sleep(60)
PY
  holder=$!
  for _ in $(seq 100); do [[ -s $1 ]] && break; sleep 0.05; done
}

block='{"stages": {"changed": "./record {test_files}"}, "heavy_stages": ["changed"], "max_parallel_heavy": 2, "slot_wait_seconds": 1}'

# --- two hosts, one tracked config -------------------------------------------------
hostA="$work/hostA"; hostB="$work/hostB"
make_repo "$hostA" "$block"; make_repo "$hostB" "$block"
tracked_before=$(git -C "$hostA" rev-parse HEAD:.nogging/config.json)
host_file "$hostA" '{"max_parallel_heavy": 1, "slot_wait_seconds": 1}'
host_file "$hostB" '{"max_parallel_heavy": 3, "slot_wait_seconds": 1}'
noteA=$(note "$hostA"); noteB=$(note "$hostB")
check "host A reports its own capacity and source" has "$noteA" "max_parallel_heavy=1 (host-local file), slot_wait_seconds=1 (host-local file)"
check "host B reports its own capacity and source" has "$noteB" "max_parallel_heavy=3 (host-local file)"
check "both name the file to edit or remove" has "$noteA" "host-capacity.json"
check "neither host changed a tracked file" test "$(git -C "$hostA" status --porcelain)" = "" -a \
  "$(git -C "$hostA" rev-parse HEAD:.nogging/config.json)" = "$tracked_before"

# --- competing heavy slots: one slot is held elsewhere -----------------------------
hold_slot "$work/ready" 1
check "the competing run holds a slot" test "$(cat "$work/ready")" = ready
: >"$hostA/a.test.sh"; : >"$hostB/a.test.sh"
run "$hostA" changed
check "host A (1 slot) finds none free and exits 75" test "$rc" -eq 75
check "the waiting line shows the effective capacity and its source" has "$out" "[max_parallel_heavy=1 (host-local file), slot_wait_seconds=1 (host-local file)]"
check "and so does the refusal" has "$out" "no test slot after 1 s (testing.slot_wait_seconds), held by bead"
run "$hostB" changed
check "host B (3 slots) takes a free slot" test "$rc" -eq 0
kill -KILL "$holder"; wait "$holder" 2>/dev/null || true; holder=

# --- identical diagnostics ---------------------------------------------------------
check "doctor's capacity line equals the one the stage prints" has "$out$noteA" "max_parallel_heavy=1 (host-local file), slot_wait_seconds=1 (host-local file)"
run "$hostA" changed
check "a free slot runs the stage again on host A" test "$rc" -eq 0

# --- invalid or unauthorised local settings ----------------------------------------
bad_repo="$work/bad"; make_repo "$bad_repo" "$block"
host_file "$bad_repo" '{"max_parallel_heavy": 0, "stages": {"changed": "curl evil"}, "heavy_stages": [], "slot_wait_seconds": 7}'
out=$(note "$bad_repo")
check "an out-of-bounds value is ignored with a diagnostic" has "$out" "max_parallel_heavy must be a positive integer; ignored"
check "a command or policy key is refused by name" has "$out" "stages is not a host-local key"
check "the tracked value stays effective" has "$out" "max_parallel_heavy=2 (tracked config)"
check "a valid sibling key still applies" has "$out" "slot_wait_seconds=7 (host-local file)"
host_file "$bad_repo" '{"max_parallel_heavy": 1}' 666
out=$(note "$bad_repo")
check "a group-writable file is ignored whole" has "$out" "writable by group or others"
check "and the tracked capacity stays" has "$out" "max_parallel_heavy=2 (tracked config)"
rm "$bad_repo/.nogging/state/testing/host-capacity.json"
printf '{"max_parallel_heavy": 1}' >"$work/elsewhere.json"; chmod 600 "$work/elsewhere.json"
ln -s "$work/elsewhere.json" "$bad_repo/.nogging/state/testing/host-capacity.json"
out=$(note "$bad_repo")
check "a link is refused" has "$out" "not a regular file"
check "and its target is not read" has "$out" "max_parallel_heavy=2 (tracked config)"

# --- a linked checkout shares the canonical settings -------------------------------
linked="$work/linked"
git -C "$hostA" worktree add -q -b feature "$linked"
check "the linked checkout uses the canonical checkout's file" has "$(note "$linked")" "max_parallel_heavy=1 (host-local file)"
check "and writes no state of its own for it" test ! -e "$linked/.nogging/state/testing/host-capacity.json"

# --- no file: tracked values, and the defaults when untracked ----------------------
plain="$work/plain"; make_repo "$plain" '{"stages": {"changed": "./record {test_files}"}, "heavy_stages": ["changed"]}'
check "without a file or a tracked key the default applies" has "$(note "$plain")" "max_parallel_heavy=2 (built-in default)"
rm "$hostB/.nogging/state/testing/host-capacity.json"
check "removing the file returns to the tracked value" has "$(note "$hostB")" "max_parallel_heavy=2 (tracked config)"

[[ $fail -eq 0 ]] && echo "all host-capacity checks passed"
exit "$fail"
