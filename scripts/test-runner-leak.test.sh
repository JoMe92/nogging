#!/usr/bin/env bash
# Verifies scripts/test stops and names what a test leaves running, and gives
# each run its own tmux socket directory with TMUX unset.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }
[[ -d /proc/self ]] || { echo "SKIP: no /proc, leftovers cannot be found here"; exit 0; }

scratch=$(mktemp -d)
tmux_name="nogg-leak-$$-$RANDOM"
cleanup() {
  command -v tmux >/dev/null 2>&1 && tmux -L "$tmux_name" kill-server 2>/dev/null || true
  rm -rf "$scratch"
}
trap cleanup EXIT

mkdir -p "$scratch/scripts/lib"
cp "$root/scripts/lib/test-env.sh" "$scratch/scripts/lib/"
cp "$root/scripts/test" "$scratch/scripts/test"
token="nogg-leak-token-$$-$RANDOM"
# A test that detaches a sleeping process into its own session, then passes.
cat >"$scratch/scripts/leaky.test.sh" <<EOF
setsid bash -c 'exec -a $token sleep 300' </dev/null >/dev/null 2>&1 &
exit 0
EOF
echo 'exit 0' >"$scratch/scripts/clean.test.sh"
# Inside a run: TMUX unset, TMUX_TMPDIR under the run's root, no outside server.
cat >"$scratch/scripts/tmux.test.sh" <<EOF
[[ -z \${TMUX+x} ]] || { echo "TMUX is set"; exit 1; }
[[ \$TMUX_TMPDIR == "\$NOGGING_TEST_RUN_MARK"/* ]] || { echo "TMUX_TMPDIR outside the run"; exit 1; }
if command -v tmux >/dev/null 2>&1; then
  if tmux -L $tmux_name has-session 2>/dev/null; then echo "reached outside server"; exit 1; fi
fi
TMUX_TMPDIR=/own/dir bash -c '[[ \$TMUX_TMPDIR == /own/dir ]]' || { echo "own TMUX_TMPDIR lost"; exit 1; }
EOF

if command -v tmux >/dev/null 2>&1; then
  (unset TMUX; tmux -L "$tmux_name" new-session -d 'sleep 300') || fail "cannot start outside tmux server"
else
  echo "SKIP: tmux missing, the outside-server check only checks TMUX and TMUX_TMPDIR"
fi

rc=0
out=$(cd "$scratch" && NOGG_TEST_JOBS=1 bash scripts/test 2>&1) || rc=$?
printf '%s\n' "$out"
[[ $rc -eq 0 ]] || fail "run exit code changed: $rc"
grep -qx 'PASS - scripts/leaky.test.sh' <<<"$out" || fail "leaky test lost its PASS line"
grep -qx 'PASS - scripts/clean.test.sh' <<<"$out" || fail "clean test lost its PASS line"
grep -qx 'PASS - scripts/tmux.test.sh' <<<"$out" || fail "tmux isolation failed"
leak=$(grep '^LEAK - ' <<<"$out" || true)
[[ $(grep -c . <<<"$leak") -eq 1 ]] || fail "expected exactly one leak line"
[[ $leak =~ ^LEAK\ -\ scripts/leaky\.test\.sh:\ stopped\ 1\ process\(es\)\ it\ left\ running:\ [0-9]+\ sleep$ ]] \
  || fail "leak line wrong: $leak"
pid=${leak##*: }; pid=${pid%% *}
# Gone, or a zombie its new parent has not reaped yet.
alive() { [[ -r /proc/$1/stat ]] && [[ $(awk '{print $3}' "/proc/$1/stat" 2>/dev/null) != Z ]]; }
! alive "$pid" || fail "leftover $pid still running"
echo "ok"
