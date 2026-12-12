#!/usr/bin/env bash
# The Beads tools of a Pi session (agent-work-context TASK-AWC-002):
#
# 1. small (Node): .pi/extensions/nogging-beads.ts offers bead_context,
#    bead_progress and bead_discovery by role, calls `nogg bead` with argument
#    arrays, cuts results at 16 KiB, registers once per load and is inert
#    outside a supervised session (scripts/pi-beads-tools.test.mjs, fake pi).
#
# Offline: no real pi, bd, model or network. Like pi-context.test.sh, the Node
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
  if [[ -n "${CI:-}" ]]; then bad "the Beads tools tests cannot run under CI: $1"
  else echo "SKIP - the Beads tools tests did not run: $1"; fi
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
      node ${strip[@]+"${strip[@]}"} --no-warnings --test "$root/scripts/pi-beads-tools.test.mjs" >"$work/node.out" 2>&1; then
    ok "Beads tools extension: $(grep -E '^# pass' "$work/node.out" | sed 's/^# //') Node tests"
  else
    cat "$work/node.out"
    bad "Beads tools extension tests failed"
  fi
fi

[[ $fail -eq 0 ]] && echo "all pi-beads-tools checks passed"
exit "$fail"
