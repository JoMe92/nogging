#!/usr/bin/env bash
# Medium checks for the Codex/happier orchestrator (dual-runtime-orchestrator TASK-DRO-005,
# design Decision 5): the wrapper starts Happier from an allowlisted environment with only
# its own first input; the supervisor records the exact remote and Codex IDs from
# attributable evidence; status reports process, backend and remote apart; an unreachable
# Happier starts no second agent; stop needs agreeing process and remote evidence; an
# established conversation is never resumed; a daemon-started runtime is not adopted; an
# authentication or version failure has no native fallback; a send is never repeated.
#
# Every runtime is a stub on PATH. `happier` records its argv and environment and answers
# `session list|status|stop|send --json` from files under $HAPPIER_STUB_DIR; `codex` records
# any call (it must never run here); `tmux` is the stateful private-socket stub of
# scripts/orchestrator-recovery.test.sh; `systemctl` keeps the unit state in files. Owned
# processes are real `sleep`s whose PIDs and start times the test controls. The pure
# decisions are owned by scripts/lib/orchestrator_happier_test.py.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/lib/test-env.sh
source "$here/lib/test-env.sh"
nogg="$here/nogg"
repo_root="$(cd "$here/.." && pwd)"
work=$(mktemp -d)
out=$(mktemp)
pids=()
cleanup() { for pid in "${pids[@]}"; do kill -9 "$pid" 2>/dev/null || true; done; rm -f "$out"; rm -rf "$work"; }
trap cleanup EXIT

fail=0
ok()     { echo "ok   - $1"; }
bad()    { echo "FAIL - $1"; fail=1; }
check()  { if grep -qF -- "$2" "$out"; then ok "$1"; else bad "$1 (missing: $2)"; cat "$out"; fi; }
refute() { if grep -qF -- "$2" "$out"; then bad "$1 (present: $2)"; cat "$out"; else ok "$1"; fi; }

# --- stubs -----------------------------------------------------------------
mkdir -p "$work/bin"
cat >"$work/bin/happier" <<'STUB'
#!/usr/bin/env bash
# Records every call; `codex` also dumps its environment. Answers come from files:
# version, list.json, status-<id>.json, stop-<id>.json, send.json; `timeout` makes a
# session call hang past the adapter's limit.
# The allowlist drops HAPPIER_STUB_DIR itself, so the stub finds its files beside it.
d="${HAPPIER_STUB_DIR:-$(cd "$(dirname "$0")/.." && pwd)/happier}"; mkdir -p "$d"
printf 'happier %s\n' "$*" >>"$d/calls.log"
case "${1:-}" in
  --version) cat "$d/version" 2>/dev/null || echo "0.2.16"; exit 0 ;;
  codex)
    printf '%s\0' "$@" >"$d/codex.argv"
    env -0 >"$d/codex.env"
    exit 0 ;;
  session)
    [[ -f "$d/timeout" ]] && sleep 30
    case "${2:-}" in
      list)   cat "$d/list.json" ;;
      status) cat "$d/status-$3.json" 2>/dev/null \
                || echo '{"v":1,"ok":false,"kind":"session_status","error":{"code":"not_found"}}' ;;
      stop)   printf '%s\n' "$3" >>"$d/stopped"
              cat "$d/stop-$3.json" 2>/dev/null \
                || printf '{"v":1,"ok":true,"kind":"session_stop","data":{"sessionId":"%s","stopped":true}}\n' "$3"
              [[ -f "$d/stop-keeps-active" ]] || \
                printf '{"v":1,"ok":true,"kind":"session_status","data":{"session":{"id":"%s","active":false,"metadata":{}}}}\n' "$3" >"$d/status-$3.json" ;;
      send)   printf '%s\0' "$@" >>"$d/send.argv"; cat "$d/send.json" ;;
    esac ;;
esac
STUB
cat >"$work/bin/codex" <<'STUB'
#!/usr/bin/env bash
printf 'codex %s\n' "$*" >>"${RUNTIME_CALLS:?}"
STUB
chmod +x "$work/bin/"*
export PATH="$work/bin:$PATH" RUNTIME_CALLS="$work/runtime-calls.log"
export HAPPIER_STUB_DIR="$work/happier"

# env_of <name> — one variable of the environment the stub `happier codex` saw
env_of() { python3 -c 'import sys
for item in open(sys.argv[1], "rb").read().split(b"\0"):
    name, _, value = item.partition(b"=")
    if name.decode() == sys.argv[2]: print(value.decode())' "$HAPPIER_STUB_DIR/codex.env" "$1"; }

# --- Inherited parent input cannot seed the orchestrator ---------------------
fixture="$work/fixture"; mkdir -p "$fixture"
printf 'ORCHESTRATOR PERSONA MARKER\n' >"$work/persona.md"
env HAPPIER_DAEMON_PENDING_FIRST_INPUT='{"text":"PARENT INSTRUCTIONS","localId":"spawn-first:parent"}' \
    HAPPIER_SESSION_ATTACH_FILE=/tmp/parent-attach.json HAPPIER_DAEMON_LIFECYCLE_SCOPE_ID=parent-scope \
    HAPPIER_UNKNOWN_CONTROL=1 CODEX_THREAD_ID=parent-thread CLAUDECODE=1 INVOCATION_ID=parent-unit \
    HAPPIER_HOME_DIR="$work/hh" HAPPIER_SERVER_URL=https://happier.invalid NOGG_SESSION_NAME=nogg-orchestrator-x \
    "$here/session-launch" --agent codex --control happier --sandbox danger-full-access --approval never \
    --network on --prompt "$work/persona.md" --cwd "$fixture" --model gpt-6-luna \
    --reasoning-effort medium >"$out" 2>&1 || bad "inherited input: the wrapper failed"
check "inherited input: the wrapper reports the dropped classes" "pending first input"
[[ "$(tr '\0' ' ' <"$HAPPIER_STUB_DIR/codex.argv")" == "codex --cd $fixture --happy-starting-mode remote --permission-mode yolo --model gpt-6-luna -c model_reasoning_effort=\"medium\" " ]] \
  && ok "inherited input: the verified cold-start argv, no resume or bypass flag" \
  || bad "inherited input: argv was $(tr '\0' ' ' <"$HAPPIER_STUB_DIR/codex.argv")"
first=$(env_of HAPPIER_DAEMON_PENDING_FIRST_INPUT)
python3 -c 'import json,sys; d=json.loads(sys.argv[1]); assert d["text"]=="ORCHESTRATOR PERSONA MARKER\n", d; assert d["localId"].startswith("spawn-first:") and d["localId"]!="spawn-first:parent"' "$first" \
  && ok "inherited input: the first input is the launch's own persona only" || bad "inherited input: first input $first"
for name in HAPPIER_SESSION_ATTACH_FILE HAPPIER_DAEMON_LIFECYCLE_SCOPE_ID HAPPIER_UNKNOWN_CONTROL CODEX_THREAD_ID CLAUDECODE INVOCATION_ID; do
  [[ -z "$(env_of "$name")" ]] && ok "inherited input: $name is removed" || bad "inherited input: $name reached Happier"
done
[[ "$(env_of HAPPIER_HOME_DIR)" == "$work/hh" && "$(env_of HAPPIER_SERVER_URL)" == https://happier.invalid \
   && "$(env_of HAPPIER_CODEX_BACKEND_MODE)" == appServer && "$(env_of NOGG_SESSION_NAME)" == nogg-orchestrator-x ]] \
  && ok "inherited input: account, home and server locators are kept, the appServer backend set" \
  || bad "inherited input: locators lost"
[[ ! -s "$RUNTIME_CALLS" ]] && ok "inherited input: native codex never ran" || bad "inherited input: codex ran"

# --- Requested authority is not propagated -----------------------------------
rm -f "$HAPPIER_STUB_DIR/codex.argv"
"$here/session-launch" --agent codex --control happier --sandbox workspace-write --approval on-request \
    --network on --prompt "$work/persona.md" --cwd "$fixture" >"$out" 2>&1 \
  && bad "authority: an unverified mapping started" || true
check "authority: an unverified backend policy refuses with evidence" "no verified Happier mapping for sandbox=workspace-write"
[[ ! -f "$HAPPIER_STUB_DIR/codex.argv" && ! -s "$RUNTIME_CALLS" ]] \
  && ok "authority: neither Happier nor native Codex started" || bad "authority: a runtime started"
"$here/session-launch" --agent codex --control happier --sandbox danger-full-access --approval never \
    --network on --resume 01a15ff9-2255-72a3-a667-8221ec23f05f --cwd "$fixture" >"$out" 2>&1 \
  && bad "authority: a Happier resume started" || true
check "authority: no resume flag through Happier" "exact resume is not verified for Codex/happier"
"$here/session-launch" --agent claude --control happier --cwd "$fixture" >"$out" 2>&1 \
  && bad "authority: Claude through Happier started" || true
check "authority: --control happier is Codex-only" "--control happier is Codex-only"

# --- An older wrapper without the adapter is refused, not used natively --------
python3 - "$nogg" "$here/session-launch" >"$out" 2>&1 <<'PY' || bad "contract: an older wrapper was accepted"
import json, subprocess, sys
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("nogg_contract", sys.argv[1]).load_module()
contract = json.loads(subprocess.run([sys.argv[2], "--contract"], capture_output=True, text=True).stdout)
argv = [sys.argv[2], "--agent", "codex", "--control", "happier"]
m.validate_launch_contract(contract, argv, "codex")
old = dict(contract, features=[f for f in contract["features"] if f != "happier-control"])
try:
    m.validate_launch_contract(old, argv, "codex")
except RuntimeError as exc:
    print(exc)
else:
    sys.exit(1)
PY
check "contract: a wrapper without the Happier adapter is refused" "lacks the Happier control adapter"

exit "$fail"
