#!/usr/bin/env bash
# TASK-PIH-006: messages to a supervised Pi session go through its own inbox and
# are acknowledged (pi-harness-parity design Decisions 7, 14 and 16).
#
# 1. Small (Node): the lifecycle extension's inbox, readiness marker, ledger and
#    reload behaviour, through scripts/pi-inbox.test.mjs with a fake `pi`.
# 2. Small (Python, pure): the wait, withdraw and taken-without-acknowledgement
#    decisions, scripts/lib/session_pi_inbox_test.py.
#
# Offline: no real Pi, model, network, Dolt, bd, shared tmux or herdr server.
# A Node step that cannot strip TypeScript types prints a SKIP line, and fails
# under CI, where it must run.
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
source "$root/scripts/lib/test-env.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/home" "$work/cache" "$work/pi-agent" "$work/pi-sessions" "$work/tmp"
fail=0

# --- small (Node): the extension ---------------------------------------------
extension="$root/.pi/extensions/nogging-lifecycle.ts"
node_skip() {
  if [[ -n "${CI:-}" ]]; then echo "FAIL - the Pi inbox extension tests cannot run under CI: $1"; fail=1
  else echo "SKIP - Pi inbox extension tests: $1"; fi
}
if ! command -v node >/dev/null 2>&1; then
  node_skip "node is not installed"
else
  printf 'const x: number = 1;\nif (x !== 1) process.exit(1);\n' > "$work/probe.ts"
  strip_flag=()
  if node "$work/probe.ts" >/dev/null 2>&1; then :
  elif node --experimental-strip-types "$work/probe.ts" >/dev/null 2>&1; then strip_flag=(--experimental-strip-types)
  else strip_flag=(none); fi
  if [[ ${strip_flag[0]:-} == none ]]; then
    node_skip "node cannot strip TypeScript types"
  elif HOME="$work/home" XDG_CACHE_HOME="$work/cache" PI_CODING_AGENT_DIR="$work/pi-agent" \
      PI_CODING_AGENT_SESSION_DIR="$work/pi-sessions" TMPDIR="$work/tmp" \
      PI_LIFECYCLE_EXTENSION="$extension" NODE_NO_WARNINGS=1 \
      node ${strip_flag[@]+"${strip_flag[@]}"} --test "$root/scripts/pi-inbox.test.mjs" >"$work/node.out" 2>&1; then
    echo "ok   - Pi inbox extension (node --test)"
  else
    cat "$work/node.out"
    echo "FAIL - Pi inbox extension (node --test)"; fail=1
  fi
fi

# --- small (Python): the decisions ------------------------------------------
if python3 "$root/scripts/lib/session_pi_inbox_test.py" >"$work/unit.out" 2>&1; then
  echo "ok   - Pi inbox decisions (session_pi_inbox_test.py)"
else
  cat "$work/unit.out"; echo "FAIL - Pi inbox decisions"; fail=1
fi

[[ $fail -eq 0 ]] && echo "all pi-inbox checks passed"
exit "$fail"
