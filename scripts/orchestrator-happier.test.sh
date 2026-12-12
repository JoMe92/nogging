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
      send)   # appends the message to the rollout in rollout-target, as the Codex
              # conversation does once it received it
              printf '%s\0' "$@" >>"$d/send.argv"
              [[ -f "$d/send-timeout" ]] && sleep 30
              if [[ -f "$d/rollout-target" ]]; then
                python3 -c 'import json, sys
open(sys.argv[1], "a").write(json.dumps({"type": "response_item", "payload": {"type": "message", "role": "user",
    "content": [{"type": "input_text", "text": sys.argv[2]}]}}) + "\n")' "$(cat "$d/rollout-target")" "${@: -1}"
              fi
              cat "$d/send.json" ;;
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


# --- the supervisor: stubs and a fixture checkout -------------------------------
# tmux: a new session starts a real pane process with one child standing in for the
# Happier runtime (a TERM-ignoring loop under TMUX_STUB_STUBBORN), so the process tree,
# PIDs and start times are real; display-message answers the pane PID; kill-session and
# Ctrl-C end the pane and its child.
cat >"$work/bin/tmux" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
sock=default; [[ "${1:-}" == "-L" ]] && { sock="$2"; shift 2; }
cmd="${1:-}"; shift || true
d="${TMUX_STUB_DIR:?}"; mkdir -p "$d"
printf '%s %s\n' "$cmd" "$*" >>"$d/calls.log"
[[ "$sock" == "nogging" ]] || { echo "unexpected tmux socket $sock" >&2; exit 1; }
arg_after(){ local f="$1"; shift; while [[ $# -gt 0 ]]; do [[ "$1" == "$f" ]] && { printf '%s' "$2"; return; }; shift; done; }
end_pane() {
  local n="${1:?}"
  if [[ -f "$d/child-$n" && -z "${TMUX_STUB_STUBBORN:-}" ]]; then kill "$(cat "$d/child-$n")" 2>/dev/null || true; fi
  if [[ -f "$d/pid-$n" ]]; then kill "$(cat "$d/pid-$n")" 2>/dev/null || true; fi
  rm -f "$d/sess-$n"
}
case "$cmd" in
  new-session)
    n="$(arg_after -s "$@")"; touch "$d/sess-$n"; : >"$d/child-$n"
    if [[ -n "${TMUX_STUB_STUBBORN:-}" ]]; then child='bash -c "trap \"\" TERM; while :; do sleep 0.2; done"'; else child='sleep 600'; fi
    bash -c "$child & echo \$! >'$d/child-$n'; wait" </dev/null >/dev/null 2>&1 &
    echo "$!" >"$d/pid-$n"
    for _ in $(seq 1 50); do [[ -s "$d/child-$n" ]] && break; sleep 0.05; done
    cat "$d/pid-$n" "$d/child-$n" >>"$d/all-pids" ;;
  has-session)   n="$(arg_after -t "$@")"; [[ -f "$d/sess-$n" ]] || { echo "can't find session: $n" >&2; exit 1; } ;;
  list-sessions) for f in "$d"/sess-*; do [[ -e "$f" ]] || continue; echo "${f##*/sess-}"; done ;;
  display-message) n="$(arg_after -t "$@")"; if [[ -f "$d/sess-$n" ]]; then cat "$d/pid-$n"; fi ;;
  kill-session)  end_pane "$(arg_after -t "$@")" ;;
  send-keys)     end_pane "$(arg_after -t "$@")" ;;
  *) : ;;
esac
STUB
cat >"$work/bin/codex" <<'STUB'
#!/usr/bin/env python3
import json, os, re, sys
args = sys.argv[1:]
if args[:2] == ["execpolicy", "check"]:
    rest, files = args[2:], []
    while rest and rest[0] == "--rules":
        files.append(rest[1]); rest = rest[2:]
    tokens = rest[1:] if rest[:1] == ["--"] else rest
    rules = []
    for path in files:
        for line in open(path).read().splitlines():
            found = re.fullmatch(r'prefix_rule\(pattern=(\[.*\]), decision="(\w+)"(?:, justification="[^"]*")?\)\s*', line)
            if found:
                rules.append((json.loads(found.group(1)), found.group(2)))
    hit = lambda p: len(tokens) >= len(p) and all(t in (q if isinstance(q, list) else [q]) for q, t in zip(p, tokens))
    print(json.dumps({"decision": "forbidden"} if any(d == "forbidden" for p, d in rules if hit(p)) else {"matchedRules": []}))
    sys.exit(0)
open(os.environ["RUNTIME_CALLS"], "a").write("codex " + " ".join(args) + "\n")
STUB
cat >"$work/bin/systemctl" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
d="${SYSTEMCTL_STATE_DIR:?}"; mkdir -p "$d"
printf '%s\n' "$*" >>"$d/calls.log"
[[ "${1:-}" == "--user" ]] && shift
case "${1:-}" in
  is-enabled) cat "$d/enabled" 2>/dev/null || { echo "not-found"; exit 1; } ;;
  is-active)  cat "$d/active" 2>/dev/null || { echo "inactive"; exit 3; } ;;
  stop|disable) echo disabled >"$d/enabled"; echo inactive >"$d/active" ;;
  enable) echo enabled >"$d/enabled" ;;
  start|restart) echo enabled >"$d/enabled"; echo active >"$d/active" ;;
esac
STUB
printf '#!/usr/bin/env bash\nexit 1\n' >"$work/bin/bd"
printf '#!/usr/bin/env bash\necho Linger=no\n' >"$work/bin/loginctl"
chmod +x "$work/bin/"*

home="$work/home"; mkdir -p "$home"
export HOME="$home" CODEX_HOME="$home/.codex"
unset HAPPIER_HOME_DIR XDG_CONFIG_HOME
mkdir -p "$CODEX_HOME" "$home/.happier/servers/local"; : >"$CODEX_HOME/auth.json"
printf '{"activeServerId": "local"}\n' >"$home/.happier/settings.json"
printf 'redacted\n' >"$home/.happier/servers/local/access.key"
root="$work/flow"
mkdir -p "$root/.nogging/state" "$root/scripts" "$root/.codex/rules" "$root/systemd"
cp -r "$repo_root/.nogging/launch-profiles" "$repo_root/.nogging/launch-prompts" "$root/.nogging/"
for helper in session-launch session-log-writer openspec-sandbox; do ln -sf "$repo_root/scripts/$helper" "$root/scripts/$helper"; done
cp "$repo_root/.codex/rules/nogging.rules" "$root/.codex/rules/"
copy_host_config "$repo_root/.nogging/config.json" "$root/.nogging/config.json"
python3 - "$root/.nogging/config.json" <<'PY'
import json, sys
cfg = json.load(open(sys.argv[1]))
cfg.update(orchestrator_poll_seconds=0.2, orchestrator_lock_ttl_seconds=3600, session_stop_grace_seconds=0.5,
           orchestrator_happier_timeout_seconds=1, orchestrator_happier_stop_checks=2,
           orchestrator_happier_stop_check_seconds=0.1, session_delivery_timeout_seconds=1,
           session_submit_verify_delay_seconds=0.1)
json.dump(cfg, open(sys.argv[1], "w"), indent=2)
PY
git -C "$root" init -q
git -C "$root" config user.email operator@example.invalid && git -C "$root" config user.name Operator
git -C "$root" add -A && git -C "$root" commit -q -m 'chore: seed happier fixture [SPEC-000]'
root="$(cd "$root" && pwd -P)"
name="nogg-orchestrator-flow"; unit="$name.service"
printf '[Service]\nExecStart=%s/scripts/nogg orchestrator run\n' "$root" >"$root/systemd/$unit"
printf '[projects."%s"]\ntrust_level = "trusted"\n' "$root" >"$CODEX_HOME/config.toml"
# The operator's prepared user-global files (Codex trust, Happier account); no flow may change them.
global_hashes() { (cd "$home" && find . -type f -not -path './.codex/sessions/*' -print0 | sort -z | xargs -0 sha256sum); }
globals_before="$(global_hashes)"
export NOGGING_ROOT="$root" TMUX_STUB_DIR="$work/tmux" SYSTEMCTL_STATE_DIR="$work/sysd"
mkdir -p "$TMUX_STUB_DIR" "$SYSTEMCTL_STATE_DIR" "$HAPPIER_STUB_DIR"
stub="${HAPPIER_STUB_DIR:?}"
state="$root/.nogging/state/orchestrator.json"
rec="$root/.nogging/state/sessions/$name.json"
evidence="$root/.nogging/state/orchestrator-stop.json"
host="$(python3 -c 'import socket; print(socket.gethostname())')"
THREAD=01a15ff9-2255-72a3-a667-8221ec23f05f
OTHER_THREAD=01a15ff7-1068-7302-ac69-be2937725c00
cleanup_panes() { if [[ -f "$TMUX_STUB_DIR/all-pids" ]]; then while read -r pid; do kill -9 "$pid" 2>/dev/null || true; done <"$TMUX_STUB_DIR/all-pids"; fi; return 0; }
trap 'cleanup_panes; cleanup' EXIT

field() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get(sys.argv[2]))' "$1" "$2"; }
checkpoint() { python3 -c '
import json, sys
cp = json.load(open(sys.argv[1]))["checkpoints"][sys.argv[2]]
print(None if cp is None else cp.get(sys.argv[3]))' "$state" "$1" "$2"; }
launches() { cat "$TMUX_STUB_DIR/calls.log" 2>/dev/null | grep -c '^new-session' || true; }
happier_calls() { cat "$stub/calls.log" 2>/dev/null | grep -c '' || true; }
supervise() {
  local label="${1:?}"
  rm -f "${work:?}/$label.rc" "${work:?}/$label.out"
  ( set +e; "$nogg" orchestrator run >"$work/$label.out" 2>&1; echo "$?" >"$work/$label.rc" ) 2>/dev/null &
  pids+=("$!")
}
wait_for() { local n=$(($1 * 10)); shift; for _ in $(seq 1 "$n"); do "$@" && return 0; sleep 0.1; done; return 1; }
running() { [[ -f "$rec" ]] && [[ "$(field "$rec" state)" == running ]]; }
ended() { [[ -f "$work/$1.rc" ]]; }
established() { [[ -f "$state" && "$(checkpoint codex/happier established)" == True ]]; }
write_rollout() {
  local dir="$CODEX_HOME/sessions/2026/12/12"; mkdir -p "$dir"
  rollout="$dir/rollout-2026-12-12T00-00-00-$1.jsonl"
  printf '{"type":"session_meta","payload":{"id":"%s","cwd":"%s","timestamp":"%s"}}\n' \
    "$1" "$root" "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" >"$rollout"
}
# remote <id> <host pid> <thread> [startedBy] [active] — one session object
remote() { printf '{"id":"%s","active":%s,"metadata":{"hostPid":%s,"path":"%s","host":"%s","codexSessionId":"%s","startedBy":"%s","startedFromDaemon":%s}}' \
  "$1" "${5:-true}" "$2" "$root" "$host" "$3" "${4:-terminal}" "$([[ "${4:-terminal}" == daemon ]] && echo true || echo false)"; }
# remotes <session object>... — the active list, and each session's own status
remotes() {
  local joined; joined="$(IFS=,; echo "$*")"
  printf '{"v":1,"ok":true,"kind":"session_list","data":{"sessions":[%s],"nextCursor":null,"hasNext":false}}\n' "$joined" >"$stub/list.json"
  local item sid
  for item in "$@"; do
    sid="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["id"])' "$item")"
    printf '{"v":1,"ok":true,"kind":"session_status","data":{"session":%s}}\n' "$item" >"$stub/status-$sid.json"
  done
}
remotes

# --- An authentication or version failure has no native fallback ----------------
before="$(launches)"; : >"$RUNTIME_CALLS"
echo "0.3.1" >"$stub/version"
"$nogg" orchestrator start --agent codex --control happier >"$out" 2>&1 && bad "version: started" || true
check "version: an unverified Happier version refuses" "version 0.3.1 is outside the range"
rm -f "$stub/version"
printf '{"v":1,"ok":false,"kind":"session_list","error":{"code":"not_authenticated"}}\n' >"$stub/list.json"
"$nogg" orchestrator start --agent codex --control happier >"$out" 2>&1 && bad "auth: started" || true
check "auth: a signed-out server refuses with the operator's remedy" "Run \`happier auth login\` yourself"
check "auth: no native fallback" "never logs in, switches account or falls back to native control"
[[ "$(launches)" == "$before" && ! -s "$RUNTIME_CALLS" ]] \
  && ok "auth/version: neither a Happier nor a native Codex runtime started" \
  || { bad "auth/version: a runtime started"; cat "$RUNTIME_CALLS"; echo "launches $(launches) before $before"; }
remotes
[[ ! -e "$state" ]] && ok "auth/version: no selection was recorded" || bad "auth/version: state written"

# --- Happier unreachable at attribution and at stop ---------------------------
# Never learned is not never registered: the stop is not verified, and the remote
# session the launch registered meanwhile is still recognised by its host process.
"$nogg" orchestrator start --agent codex --control happier >"$out" 2>&1 || { bad "lookup: start refused"; cat "$out"; }
supervise lookup
wait_for 10 running || bad "lookup: never running"
wait_for 10 bash -c '[[ "$(python3 -c "import json,sys; print(json.load(open(sys.argv[1])).get(\"happier_lookup\"))" "$1")" == none-registered ]]' _ "$rec" \
  || bad "lookup: the first answered lookup was not recorded"
touch "$stub/timeout"
lost="$(cat "$TMUX_STUB_DIR/child-$name")"
remotes "$(remote lost-session "$lost" "$OTHER_THREAD")"     # registered, but unseen
wait_for 10 bash -c '[[ "$(python3 -c "import json,sys; print(json.load(open(sys.argv[1])).get(\"happier_lookup\"))" "$1")" == failed ]]' _ "$rec" \
  && ok "lookup: an unanswered lookup is recorded as failed, apart from none registered" || bad "lookup: $(cat "$rec")"
"$nogg" orchestrator status >"$out" 2>&1
check "lookup: status does not claim that nothing was registered" "remote lookup-failed (not ready)"
"$nogg" orchestrator stop >"$out" 2>&1 && bad "lookup: the stop was reported complete" || true
check "lookup: the stop is unknown, not complete" "the orchestrator stop is unknown, not verified"
check "lookup: it says why" "Happier could not be asked whether this launch registered a remote session"
python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); assert d["remote_stop"]=="lookup-failed" and int(sys.argv[2]) in [i["pid"] for i in d["identities"]], d' \
  "$evidence" "$lost" && ok "lookup: the evidence keeps the captured host process" || bad "lookup: evidence $(cat "$evidence")"
wait_for 10 ended lookup || bad "lookup: the supervisor never exited"
rm -f "$stub/timeout"
"$nogg" orchestrator start --agent codex --control happier >"$out" 2>&1 && bad "lookup: a start went ahead" || true
check "lookup: the unverified stop blocks a start" "the last orchestrator stop was unknown"
rm -f "$evidence"           # an operator who skips the reconciliation
"$nogg" orchestrator start --agent codex --control happier >"$out" 2>&1 && bad "lookup: a start ignored the lost session" || true
check "lookup: the next start finds the lost session by its captured host process" "with unknown ownership: lost-session (host process $lost"
before="$(launches)"
"$nogg" orchestrator stop >"$out" 2>&1 || { bad "lookup: the reconciling stop refused"; cat "$out"; }
grep -qxF lost-session "$stub/stopped" && [[ ! -f "$evidence" && "$(field "$rec" happier_session_id)" == lost-session ]] \
  && ok "lookup: once Happier answers, the stop finds, stops and verifies the lost session" || bad "lookup: $(cat "$out")"
[[ "$(launches)" == "$before" ]] && ok "lookup: no second agent at any point" || bad "lookup: a launch happened"
remotes

# --- The operator opens the correct Happier session --------------------------
: >"$RUNTIME_CALLS"
"$nogg" orchestrator start --agent codex --control happier >"$out" 2>&1 || bad "happier start: refused"
check "happier start: the selection starts" "started codex/happier ($unit)"
supervise cold
wait_for 10 running || { bad "happier cold: never running"; cat "$work/cold.out"; }
grep '^new-session' "$TMUX_STUB_DIR/calls.log" | tail -1 | grep -qF -- "--control happier" \
  && ok "happier cold: the wrapper is asked for the Happier control" || bad "happier cold: $(tail -1 "$TMUX_STUB_DIR/calls.log")"
child="$(cat "$TMUX_STUB_DIR/child-$name")"
write_rollout "$THREAD"
remotes "$(remote operator-session 1 "$OTHER_THREAD")" "$(remote owned-session "$child" "$THREAD")"
wait_for 10 established || { bad "happier cold: the conversation was never established"; cat "$state"; }
[[ "$(field "$rec" happier_session_id)" == owned-session && "$(field "$rec" codex_thread_id)" == "$THREAD" \
   && "$(checkpoint codex/happier remote_session_id)" == owned-session \
   && "$(checkpoint codex/happier conversation_id)" == "$THREAD" ]] \
  && ok "happier cold: the exact remote and Codex IDs come from the owned host process" \
  || bad "happier cold: record $(cat "$rec")"
"$nogg" orchestrator status >"$out" 2>&1
check "happier status: the exact remote session" "remote:  owned-session (open exactly this session in Happier)"
check "happier status: its Codex conversation" "codex conversation: $THREAD"
check "happier status: process, backend and remote apart" "readiness: process alive, backend ready, remote reachable (ready)"
check "happier status: exact resume is not verified" "exact resume: not verified for codex/happier"
refute "happier status: the operator's own session stays distinct" "operator-session"

# --- Happier is temporarily unreachable ----------------------------------------
before="$(launches)"
touch "$stub/timeout"
"$nogg" orchestrator status >"$out" 2>&1
check "unreachable: status reports the remote as unknown, the process apart" "readiness: process alive, backend ready, remote unknown (not ready)"
"$nogg" session send "$name" "hello while unreachable" >"$out" 2>&1 && bad "unreachable: a send went out" || true
check "unreachable: nothing is sent to a remote it cannot see" "is unknown; nothing was sent"
rm -f "$stub/timeout"
if [[ "$(launches)" == "$before" ]] && running && ! ended cold; then
  ok "unreachable: no second agent, the supervisor keeps supervising"; else bad "unreachable: launches changed"; fi

# --- An operator message: verified receipt, or unverified and never resent ------
printf '{"v":1,"ok":true,"kind":"session_send","data":{"sessionId":"owned-session","localId":"x","waited":false}}\n' >"$stub/send.json"
printf '%s\n' "$rollout" >"$stub/rollout-target"
"$nogg" session send "$name" "MESSAGE ONE" >"$out" 2>&1 || bad "send: refused"
check "send: a received message is verified from the Codex conversation" "received by its Codex conversation"
rm -f "$stub/rollout-target"
"$nogg" session send "$name" "MESSAGE TWO" >"$out" 2>&1 || bad "send: refused"
check "send: an accepted send without receipt is reported unverified" "receipt unverified, and it is not sent again"
touch "$stub/send-timeout"
"$nogg" session send "$name" "MESSAGE THREE" >"$out" 2>&1 || bad "send: a lost answer failed"
rm -f "$stub/send-timeout"
check "send: a send whose answer never came is unverified, not repeated" "receipt unverified, and it is not sent again"
for message in "MESSAGE ONE" "MESSAGE TWO" "MESSAGE THREE"; do
  count="$(tr '\0' '\n' <"$stub/send.argv" | grep -cxF -- "$message" || true)"
  [[ "$count" == 1 ]] && ok "send: '$message' went out exactly once" || bad "send: '$message' went out $count times"
done
grep -q -- "--local-id" "$stub/send.argv" && ok "send: each send carries its own local ID" || bad "send: no local ID"
printf '%s\n' "$rollout" >"$stub/rollout-target"
"$nogg" session send "$name" "-x leading dash, not an option" >"$out" 2>&1 || { bad "dash: refused"; cat "$out"; }
check "dash: a dash-leading message is delivered and received" "received by its Codex conversation"
python3 - "$stub/send.argv" <<'PY' && ok "dash: every option precedes --, the session and message follow it" || bad "dash: argv"
import sys
sends = [s.split("\0") for s in open(sys.argv[1], "rb").read().decode().split("session\0send\0") if s]
argv = sends[-1][:-1] if sends[-1][-1] == "" else sends[-1]
assert argv[argv.index("--") + 1:] == ["owned-session", "-x leading dash, not an option"], argv
assert "--json" in argv[:argv.index("--")] and "--local-id" in argv[:argv.index("--")], argv
PY
count="$(grep -c '^happier session send' "$stub/calls.log")"
"$nogg" session send "$name" -- "--wait" >"$out" 2>&1 && bad "dash: a flag-shaped message was sent" || true
check "dash: a message that is a Happier flag is refused" "is one of Happier's own flags"
[[ "$(grep -c '^happier session send' "$stub/calls.log")" == "$count" ]] && ok "dash: nothing was sent for it" || bad "dash: it was sent"
rm -f "$stub/rollout-target"
sends="$(grep -c '^happier session send' "$stub/calls.log")"

# --- Stop cannot verify a detached remote process -------------------------------
touch "$stub/stop-keeps-active"
"$nogg" orchestrator stop >"$out" 2>&1 && bad "partial stop: reported success" || true
check "partial stop: a remote still flagged active is not verified" "a stale flag, not a surviving agent"
grep -qxF owned-session "$stub/stopped" && ok "partial stop: the owned remote session was asked to stop" \
  || bad "partial stop: no remote stop"
if ! grep -qxF operator-session "$stub/stopped"; then ok "partial stop: the operator's session is untouched"
else bad "partial stop: the operator's session was stopped"; fi
[[ -f "$evidence" && "$(field "$evidence" outcome)" == unknown && "$(field "$rec" happier_session_id)" == owned-session ]] \
  && ok "partial stop: the ownership evidence is kept" || bad "partial stop: evidence lost"
"$nogg" orchestrator start --agent codex --control native >"$out" 2>&1 && bad "partial stop: a replacement started" || true
check "partial stop: a new start refuses until reconciled" "the last orchestrator stop was unknown"
rm -f "$stub/stop-keeps-active"
printf '{"v":1,"ok":true,"kind":"session_status","data":{"session":{"id":"owned-session","active":false,"metadata":{}}}}\n' \
  >"$stub/status-owned-session.json"
"$nogg" orchestrator stop >"$out" 2>&1 || { bad "reconciled stop: refused"; cat "$out"; }
[[ ! -f "$evidence" ]] && ok "reconciled stop: a verified repeat stop clears the evidence" || bad "reconciled stop: evidence kept"
wait_for 10 ended cold || bad "stop: the supervisor never exited"

# --- Recovery without a verified Happier resume refuses ------------------------
remotes "$(remote operator-session 1 "$OTHER_THREAD")"
before="$(launches)"; calls="$(happier_calls)"; saved="$(cat "$state")"
"$nogg" orchestrator start --agent codex --control happier >"$out" 2>&1 && bad "no resume: a start went ahead" || true
check "no resume: start refuses an established conversation" "exact resume is not verified for codex/happier"
check "no resume: names the native remedy" "--agent codex --control native"
"$nogg" orchestrator run >"$out" 2>&1 && bad "no resume: service recovery went ahead" || true
check "no resume: service recovery refuses before any spawn" "exact resume is not verified for codex/happier"
[[ "$(launches)" == "$before" && "$(happier_calls)" == "$calls" && "$(cat "$state")" == "$saved" ]] \
  && ok "no resume: nothing spawned, no Happier call, the checkpoint kept" || bad "no resume: something changed"
[[ "$(checkpoint codex/happier conversation_id)" == "$THREAD" ]] && ok "no resume: the checkpoint names its conversation" \
  || bad "no resume: checkpoint lost"
[[ "$(grep -c '^happier session send' "$stub/calls.log")" == "$sends" ]] \
  && ok "no resume: no message was sent to the inactive remote session" || bad "no resume: a wake-up send"

# --- A daemon-started runtime is not adopted -----------------------------------
python3 - "$state" <<'PY'
import json, sys
state = json.load(open(sys.argv[1]))
cp = state["checkpoints"]["codex/happier"]
cp.update(established=False, established_at=None, conversation_id="01a15ffa-0000-7000-8000-000000000001",
          remote_session_id="registered-session")
json.dump(state, open(sys.argv[1], "w"), indent=2)
PY
remotes "$(remote operator-session 1 "$OTHER_THREAD")" "$(remote registered-session 99999 01a15ffa-0000-7000-8000-000000000001 daemon)"
before="$(launches)"
"$nogg" orchestrator start --agent codex --control happier >"$out" 2>&1 && bad "daemon: a start went ahead" || true
check "daemon: a runtime outside the owned tmux session is unknown ownership" "with unknown ownership: registered-session"
"$nogg" orchestrator run >"$out" 2>&1 && bad "daemon: service recovery went ahead" || true
check "daemon: service recovery refuses it too" "runs outside the owned tmux session"
if [[ "$(launches)" == "$before" ]] && ! grep -qxF registered-session "$stub/stopped" 2>/dev/null; then
  ok "daemon: neither adopted nor stopped, nothing started"; else bad "daemon: something was started or stopped"; fi
remotes "$(remote operator-session 1 "$OTHER_THREAD")"

# --- A detached owned process that outlives the stop is a partial stop ----------
# The never-established launch above may retry its cold start; its child ignores TERM.
export TMUX_STUB_STUBBORN=1
"$nogg" orchestrator start --agent codex --control happier >"$out" 2>&1 || { bad "detached: start refused"; cat "$out"; }
supervise detached
wait_for 10 running || bad "detached: never running"
child="$(cat "$TMUX_STUB_DIR/child-$name")"
remotes "$(remote operator-session 1 "$OTHER_THREAD")" "$(remote detached-session "$child" "$THREAD")"
wait_for 10 established || bad "detached: never established"
"$nogg" orchestrator stop >"$out" 2>&1 && bad "detached: reported success" || true
check "detached: a surviving owned process is a partial stop" "the orchestrator stop is partial, not verified: owned process(es) still run: $child"
[[ "$(field "$evidence" outcome)" == partial ]] && kill -0 "$child" 2>/dev/null \
  && ok "detached: evidence kept, the process was signalled with TERM only, never killed" || bad "detached: evidence"
kill -9 "$child" 2>/dev/null || true
unset TMUX_STUB_STUBBORN
"$nogg" orchestrator stop >"$out" 2>&1 || { bad "detached: the reconciled stop refused"; cat "$out"; }
[[ ! -f "$evidence" ]] && ok "detached: once the process is gone the repeat stop is verified" || bad "detached: evidence kept"
wait_for 10 ended detached || bad "detached: the supervisor never exited"

[[ "$(global_hashes)" == "$globals_before" ]] \
  && ok "every user-global Codex and Happier file hash is unchanged after the whole flow" \
  || { bad "user-global files changed"; diff <(echo "$globals_before") <(global_hashes); }

exit "$fail"
