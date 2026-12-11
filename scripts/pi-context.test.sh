#!/usr/bin/env bash
# The project context of a Pi session (pi-harness-parity TASK-PIH-002):
#
# 1. small (Node): .pi/extensions/nogging-context.ts primes Beads at start, after
#    compaction and after a reload, appends path rules, bounds `bd prime` and is
#    inert where it must be (scripts/pi-context.test.mjs, fake pi and stub bd).
#
# Offline: no real pi, bd, model or network. Like floor-parity.test.sh, the Node
# step prints a SKIP line where node cannot strip types, and fails under CI.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source "$root/scripts/lib/test-env.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }
skip_node() {
  if [[ -n "${CI:-}" ]]; then bad "the context extension tests cannot run under CI: $1"
  else echo "SKIP - the context extension tests did not run: $1"; fi
}

# --- 1. the extension ---------------------------------------------------------
mkdir -p "$work/home" "$work/cache" "$work/pi-agent"
if ! command -v node >/dev/null 2>&1; then
  skip_node "node is not installed"
else
  printf 'const x: number = 1;\nif (x !== 1) process.exit(1);\n' >"$work/probe.ts"
  strip=()
  if node "$work/probe.ts" >/dev/null 2>&1; then :
  elif node --experimental-strip-types "$work/probe.ts" >/dev/null 2>&1; then strip=(--experimental-strip-types)
  else strip=(none); fi
  if [[ ${strip[*]-} == none ]]; then
    skip_node "this node cannot strip TypeScript types"
  elif HOME="$work/home" XDG_CACHE_HOME="$work/cache" PI_CODING_AGENT_DIR="$work/pi-agent" \
      node ${strip[@]+"${strip[@]}"} --no-warnings --test "$root/scripts/pi-context.test.mjs" >"$work/node.out" 2>&1; then
    ok "context extension: $(grep -E '^# pass' "$work/node.out" | sed 's/^# //') Node tests"
  else
    cat "$work/node.out"
    bad "context extension tests failed"
  fi
fi

[[ $fail -eq 0 ]] && echo "all pi-context checks passed"
exit "$fail"
