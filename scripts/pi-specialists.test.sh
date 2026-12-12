#!/usr/bin/env bash
# In-process and out-of-process Pi specialists (pi-harness-parity TASK-PIH-007):
#
# 1. small (Node): .pi/extensions/nogging-specialists.ts parses the roster, maps
#    its tools, builds the child's argv and environment, bounds the `specialist`
#    tool and names the Git state a child started from
#    (scripts/pi-specialists.test.mjs, fake pi, ctx and spawner).
#
# 2. small (Node, the guard from a launch snapshot): a specialist child, which
#    has no session name, reaches the CLI helper of the launching checkout, so
#    it writes outside openspec/ and is refused inside it and at `git commit`.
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
  if [[ -n "${CI:-}" ]]; then bad "the specialists extension tests cannot run under CI: $1"
  else echo "SKIP - the specialists extension tests did not run: $1"; fi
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
      node ${strip[@]+"${strip[@]}"} --no-warnings --test "$root/scripts/pi-specialists.test.mjs" >"$work/node.out" 2>&1; then
    ok "specialists extension: $(grep -E '^# pass' "$work/node.out" | sed 's/^# //') Node tests"
  else
    cat "$work/node.out"
    bad "specialists extension tests failed"
  fi
fi

# --- 2. the guard a child loads from the launch snapshot ------------------------
if [[ ${strip[*]-} != none ]] && command -v node >/dev/null 2>&1; then
  snap="$work/state/sessions/sf-lead-x.pi-extensions"
  mkdir -p "$snap" "$work/repo/src"
  cp "$root/.pi/extensions/nogging-guard.ts" "$snap/"
  git -C "$work/repo" init -q
  if out=$(cd "$work/repo" && NOGG_SESSION_ROOT="$root" NOGG_SESSION_ROLE=specialist:backend-engineer \
      NOGG_SPECIALIST_OF=sf-lead-x NOGG_SESSION_AUTHORITY=trusted \
      node ${strip[@]+"${strip[@]}"} --no-warnings --input-type=module - "$snap/nogging-guard.ts" "$work/repo" <<'NODE' 2>&1
import { pathToFileURL } from "node:url";
const mod = await import(pathToFileURL(process.argv[2]).href);
let handler;
mod.default({ on(_event, fn) { handler = fn; } });
const ctx = { cwd: process.argv[3], hasUI: false };
const write = await handler({ toolName: "write", input: { path: "src/x.ts", content: "x" } }, ctx);
const spec = await handler({ toolName: "write", input: { path: "openspec/x.md", content: "x" } }, ctx);
const commit = await handler({ toolName: "bash", input: { command: "git commit -am x" } }, ctx);
const problems = [];
if (write !== undefined) problems.push(`src/x.ts was refused: ${write.reason}`);
if (!spec?.block) problems.push("openspec/x.md was allowed");
if (!commit?.reason?.includes("the Lead owns commits")) problems.push(`git commit: ${JSON.stringify(commit)}`);
console.log(problems.join("; "));
process.exit(problems.length ? 1 : 0);
NODE
  ); then
    ok "a specialist child's snapshot guard writes outside openspec/, refuses openspec/ and git commit"
  else
    bad "the snapshot guard in a specialist child: $out"
  fi
fi

[[ $fail -eq 0 ]] && echo "all pi-specialists checks passed"
exit "$fail"
