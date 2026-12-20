#!/usr/bin/env bash
# Medium checks for the orchestrator supervisor's recovery (dual-runtime-orchestrator
# TASK-DRO-004, design Decision 4): exact resume of each native selection after a crash
# or a service restart, adoption of a verified live owner only, one checkpoint per
# selection across a switch and a switch back, a missing conversation refused with its
# checkpoint kept, a stop past its grace period and restart refused from inside.
#
# Every runtime is a stub on PATH: `tmux` is stateful over $TMUX_STUB_DIR on a private
# socket name and logs each call (a `new-session` line carries the wrapper argv, so the
# recorded ID it resumes is visible), `claude` and `codex` never run (the stub tmux does
# not execute the wrapper; `codex` answers only its help, resume help and execpolicy
# check), and `systemctl` keeps the unit state in files. A temporary HOME holds every
# Claude transcript and Codex rollout the test writes for a conversation it "established".
# The pure decisions are owned by scripts/lib/orchestrator_recovery_test.py.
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
export NOGG_LAUNCH_SETTLE_SECONDS=0.3 PYTHONUNBUFFERED=1   # the supervisor's lines arrive as written

fail=0
ok()     { echo "ok   - $1"; }
bad()    { echo "FAIL - $1"; fail=1; }
check()  { if grep -qF -- "$2" "$out"; then ok "$1"; else bad "$1 (missing: $2)"; cat "$out"; fi; }

# --- stubs -----------------------------------------------------------------
mkdir -p "$work/bin"
cat >"$work/bin/tmux" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
sock=default; [[ "${1:-}" == "-L" ]] && { sock="$2"; shift 2; }
cmd="${1:-}"; shift || true
d="${TMUX_STUB_DIR:?}"; mkdir -p "$d"
printf '%s %s\n' "$cmd" "$*" >>"$d/calls.log"
[[ "$sock" == "nogging" ]] || { echo "unexpected tmux socket $sock" >&2; exit 1; }
arg_after(){ local f="$1"; shift; while [[ $# -gt 0 ]]; do [[ "$1" == "$f" ]] && { printf '%s' "$2"; return; }; shift; done; }
case "$cmd" in
  new-session)  touch "$d/sess-$(arg_after -s "$@")" ;;
  has-session)  n="$(arg_after -t "$@")"; [[ -f "$d/sess-$n" ]] || { echo "can't find session: $n" >&2; exit 1; } ;;
  list-sessions) for f in "$d"/sess-*; do [[ -e "$f" ]] || continue; echo "${f##*/sess-}"; done ;;
  kill-session) n="$(arg_after -t "$@")"; [[ -n "${TMUX_STUB_UNKILLABLE:-}" ]] || rm -f "$d/sess-$n" ;;
  send-keys)    n="$(arg_after -t "$@")"; [[ -n "${TMUX_STUB_IGNORE_SIGINT:-}" ]] || rm -f "$d/sess-$n" ;;
  *) : ;;
esac
STUB
cat >"$work/bin/claude" <<'STUB'
#!/usr/bin/env bash
printf 'claude %s\n' "$*" >>"${RUNTIME_CALLS:?}"
STUB
# `codex execpolicy check`: a small prefix matcher over the forbidden rules of the
# given files, as in scripts/floor-parity.test.sh. Any other call is recorded only.
cat >"$work/bin/codex" <<'STUB'
#!/usr/bin/env python3
import json, os, re, sys
args = sys.argv[1:]
if args == ["--help"]:
    print("Usage: codex [OPTIONS]\n  --cd <DIR>\n  --sandbox <MODE>\n  --ask-for-approval <POLICY>\n  -c, --config <key=value>")
    sys.exit(0)
if args[:2] == ["resume", "--help"]:
    sys.stdout.write(open(os.environ["RESUME_HELP"]).read()); sys.exit(0)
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
[[ -n "${SYSTEMCTL_FAIL:-}" && "${1:-}" == "$SYSTEMCTL_FAIL" ]] && { echo "Job failed" >&2; exit 1; }
# The restart window: record this program's blocked signal set, and signal the caller on demand.
if [[ "${1:-}" == stop ]]; then
  awk '/^SigBlk:/ {print $2}' /proc/self/status >>"$d/sigblk"
  [[ -n "${SYSTEMCTL_TERM_CALLER:-}" ]] && kill -TERM "$PPID"
fi
case "${1:-}" in
  is-enabled) cat "$d/enabled" 2>/dev/null || { echo "not-found"; exit 1; } ;;
  is-active)  cat "$d/active" 2>/dev/null || { echo "inactive"; exit 3; } ;;
  stop|disable) echo disabled >"$d/enabled"; echo inactive >"$d/active" ;;
  enable) echo enabled >"$d/enabled" ;;
  start|restart) echo enabled >"$d/enabled"; echo active >"$d/active" ;;
esac
STUB
cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
exit 1
STUB
# A herdr that is installed and configured as the default backend must never be asked:
# the orchestrator is pinned to tmux (TASK-DRO-007, design Decision 8).
cat >"$work/bin/herdr" <<'STUB'
#!/usr/bin/env bash
printf 'herdr %s\n' "$*" >>"${HERDR_CALLS:?}"
exit 1
STUB
cat >"$work/bin/loginctl" <<'STUB'
#!/usr/bin/env bash
echo "Linger=no"
STUB
chmod +x "$work/bin/"*
export PATH="$work/bin:$PATH" RUNTIME_CALLS="$work/runtime-calls.log" HERDR_CALLS="$work/herdr-calls.log"
export RESUME_HELP="$here/fixtures/codex/codex-resume-help.txt"
home="$work/home"; mkdir -p "$home"
export HOME="$home" CODEX_HOME="$home/.codex"
unset HAPPIER_HOME_DIR XDG_CONFIG_HOME
mkdir -p "$CODEX_HOME"; : >"$CODEX_HOME/auth.json"

# --- the fixture checkout ----------------------------------------------------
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
           session_backend="herdr")
json.dump(cfg, open(sys.argv[1], "w"), indent=2)
PY
git -C "$root" init -q
git -C "$root" config user.email operator@example.invalid && git -C "$root" config user.name Operator
git -C "$root" add -A && git -C "$root" commit -q -m 'chore: seed recovery fixture [SPEC-000]'
root="$(cd "$root" && pwd -P)"
name="nogg-orchestrator-flow"; unit="$name.service"
printf '[Service]\nExecStart=%s/scripts/nogg orchestrator run\n' "$root" >"$root/systemd/$unit"
printf '[projects."%s"]\ntrust_level = "trusted"\n' "$root" >"$CODEX_HOME/config.toml"
# The operator's user-global files after their own preparation; no flow below may change them
# (the conversations the test "establishes" are written beside them, not over them).
global_hashes() { (cd "$home" && find . -type f -not -path './.claude/projects/*' -not -path './.codex/sessions/*' -print0 | sort -z | xargs -0 sha256sum); }
globals_before="$(global_hashes)"
export NOGGING_ROOT="$root" TMUX_STUB_DIR="$work/tmux" SYSTEMCTL_STATE_DIR="$work/sysd"
mkdir -p "$TMUX_STUB_DIR" "$SYSTEMCTL_STATE_DIR"
state="$root/.nogging/state/orchestrator.json"
rec="$root/.nogging/state/sessions/$name.json"
lock="$root/.nogging/locks/orchestrator.lock"
transcripts="$home/.claude/projects/$(printf '%s' "$root" | sed 's/[^A-Za-z0-9]/-/g')"

field() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get(sys.argv[2]))' "$1" "$2"; }
# checkpoint <slot> <key>
checkpoint() { python3 -c '
import json, sys
cp = json.load(open(sys.argv[1]))["checkpoints"][sys.argv[2]]
print(None if cp is None else cp.get(sys.argv[3]))' "$state" "$1" "$2"; }
launches() { grep -c '^new-session' "$TMUX_STUB_DIR/calls.log" 2>/dev/null || true; }
last_launch() { grep '^new-session' "$TMUX_STUB_DIR/calls.log" | tail -1; }
# supervise <label>: run the supervisor in the background, as the unit would
supervise() {
  rm -f "$work/$1.rc" "$work/$1.out"
  ( set +e; "$nogg" orchestrator run >"$work/$1.out" 2>&1; echo "$?" >"$work/$1.rc" ) 2>/dev/null &
  sup_pid=$!; pids+=("$sup_pid")
}
# wait_for <seconds> <command...>: poll a condition the supervisor brings about
wait_for() { local n=$(($1 * 10)); shift; for _ in $(seq 1 "$n"); do "$@" && return 0; sleep 0.1; done; return 1; }
running() { [[ -f "$rec" ]] && [[ "$(field "$rec" state)" == running ]]; }
ended() { [[ -f "$work/$1.rc" ]]; }
# crash <label>: the supervisor process itself (the lock's holder) dies at once
crash() {
  local pid; pid="$(field "$lock" pid)"
  kill -9 "$pid"; wait_for 10 ended "$1" || bad "$1: the supervisor survived its kill"
}
established() { [[ -f "$state" && "$(checkpoint "$1" established)" == True ]]; }
end_session() { rm -f "$TMUX_STUB_DIR/sess-$name"; wait_for 10 ended "$1" || bad "$1: the supervisor did not exit"; }
write_transcript() { mkdir -p "$transcripts"; printf '{"type":"user"}\n' >"$transcripts/$1.jsonl"; }
write_rollout() {   # <thread id>: Codex's own rollout header for the root, written now
  local dir="$CODEX_HOME/sessions/2026/12/12"; mkdir -p "$dir"
  printf '{"type":"session_meta","payload":{"id":"%s","cwd":"%s","timestamp":"%s"}}\n' \
    "$1" "$root" "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" >"$dir/rollout-2026-12-12T00-00-00-$1.jsonl"
}

# --- 1. Claude/native cold start, then the conversation is established ------
"$nogg" orchestrator start >"$out" 2>&1 || { bad "start: errored"; cat "$out"; }
supervise claude-cold
wait_for 10 running || bad "claude cold: never running"
claude_id="$(field "$rec" claude_session_id)"
last_launch | grep -qF -- "--session-id $claude_id" && ! last_launch | grep -qF -- "--resume" \
  && ok "claude cold: the first launch is a cold start with its own new session ID" \
  || bad "claude cold: $(last_launch)"
[[ "$(field "$rec" control)" == native && "$(field "$rec" agent)" == claude ]] \
  && ok "claude cold: the record carries the runtime and its control" || bad "claude cold: record"
write_transcript "$claude_id"
wait_for 5 established claude/native \
  && [[ "$(checkpoint claude/native conversation_id)" == "$claude_id" ]] \
  && ok "claude cold: the checkpoint records the established conversation" \
  || bad "claude cold: checkpoint $(cat "$state" 2>/dev/null)"

# --- 2. The orchestrator returns after a crash: adopt the live owner ---------
crash claude-cold
before="$(launches)"
supervise claude-adopt
wait_for 10 grep -q 'adopting the live session' "$work/claude-adopt.out" \
  && [[ "$(launches)" == "$before" ]] \
  && ok "crash: the restarted supervisor adopts the verified live session, no second agent" \
  || bad "crash: $(cat "$work/claude-adopt.out")"

# --- Supervisor-only restart adopts the live session -------------------------
"$nogg" orchestrator restart --supervisor-only >"$out" 2>&1 || { bad "supervisor-only: errored"; cat "$out"; }
check "supervisor-only: restarts the supervisor only" "it adopts the live session"
grep -qxF -- "--user restart $unit" "$SYSTEMCTL_STATE_DIR/calls.log" && [[ "$(launches)" == "$before" ]] \
  && [[ -f "$TMUX_STUB_DIR/sess-$name" ]] \
  && ok "supervisor-only: the runtime stays live and no agent starts" || bad "supervisor-only: side effects"
cp "$rec" "$work/rec.keep"
python3 - "$rec" <<'PY'
import json, sys
rec = json.load(open(sys.argv[1])); rec["agent"] = "codex"; json.dump(rec, open(sys.argv[1], "w"))
PY
restarts="$(grep -c -- '--user restart' "$SYSTEMCTL_STATE_DIR/calls.log")"
"$nogg" orchestrator restart --supervisor-only >"$out" 2>&1 && bad "supervisor-only: a mismatched owner was restarted"
check "supervisor-only: a mismatched live owner is refused" "it runs codex/native, but the selection is claude/native"
[[ "$(grep -c -- '--user restart' "$SYSTEMCTL_STATE_DIR/calls.log")" == "$restarts" ]] \
  && ok "supervisor-only: the refusal comes before the service is touched" || bad "supervisor-only: restarted anyway"
cp "$work/rec.keep" "$rec"

# --- Restart is refused from inside the session it would end -----------------
stops="$(grep -c -- '--user stop' "$SYSTEMCTL_STATE_DIR/calls.log" || true)"
NOGG_SESSION_NAME="$name" "$nogg" orchestrator restart >"$out" 2>&1 && bad "inside restart: restarted"
check "inside restart: refused" "refusing to restart orchestrator from within its own session"
[[ "$(grep -c -- '--user stop' "$SYSTEMCTL_STATE_DIR/calls.log" || true)" == "$stops" && -f "$TMUX_STUB_DIR/sess-$name" ]] \
  && ok "inside restart: nothing was stopped" || bad "inside restart: something stopped"
end_session claude-adopt

# --- 3. Process loss, then the service restarts: the exact Claude resume -----
before="$(launches)"
supervise claude-resume
wait_for 10 running && [[ "$(launches)" == "$((before + 1))" ]] || bad "claude resume: no launch"
last_launch | grep -qF -- "--resume $claude_id" && ! last_launch | grep -qF -- "--session-id" \
  && ok "claude resume: argv carries the recorded session ID, never the newest conversation" \
  || bad "claude resume: $(last_launch)"
grep -qF "resuming claude/native conversation $claude_id" "$work/claude-resume.out" \
  && ok "claude resume: the supervisor names the exact conversation" || bad "claude resume: $(cat "$work/claude-resume.out")"

# --- A stop that exceeds the grace period ------------------------------------
crash claude-resume     # `systemctl stop` ends the supervisor first
TMUX_STUB_IGNORE_SIGINT=1 "$nogg" orchestrator stop >"$out" 2>&1 || { bad "grace stop: errored"; cat "$out"; }
check "grace stop: names the overrun" "outlived the 0.5 s grace period; killing it"
[[ ! -f "$TMUX_STUB_DIR/sess-$name" && "$(field "$rec" state)" == stopped && ! -f "$lock" ]] \
  && [[ "$(checkpoint claude/native conversation_id)" == "$claude_id" ]] \
  && ok "grace stop: killed, recorded stopped, lock released, checkpoint kept" || bad "grace stop: $(cat "$out")"
# a session that survives the kill is a partial stop that keeps its evidence
touch "$TMUX_STUB_DIR/sess-$name"
python3 - "$rec" <<'PY'
import json, sys
rec = json.load(open(sys.argv[1])); rec["state"] = "running"; json.dump(rec, open(sys.argv[1], "w"))
PY
TMUX_STUB_IGNORE_SIGINT=1 TMUX_STUB_UNKILLABLE=1 "$nogg" orchestrator stop >"$out" 2>&1 \
  && bad "partial stop: reported success"
check "partial stop: fails as a partial stop" "a partial stop. Its record and lock were kept"
[[ "$(field "$rec" state)" == running ]] && ok "partial stop: the record keeps its live state" || bad "partial stop: record"
rm -f "$TMUX_STUB_DIR/sess-$name"
python3 - "$rec" <<'PY'
import json, sys
rec = json.load(open(sys.argv[1])); rec["state"] = "stopped"; json.dump(rec, open(sys.argv[1], "w"))
PY

# --- 4. Switch to Codex/native: its own cold start and conversation ----------
"$nogg" orchestrator start --agent codex --control native >"$out" 2>&1 || { bad "codex start: errored"; cat "$out"; }
check "codex start: the switch records Codex/native" "started codex/native"
supervise codex-cold
wait_for 10 running || bad "codex cold: never running"
last_launch | grep -qF -- "--agent codex" && ! last_launch | grep -qF -- "--resume" \
  && ok "codex cold: a cold Codex start, not Claude's conversation" || bad "codex cold: $(last_launch)"
codex_id=00000000-0000-4000-8000-0000000000cd
write_rollout "$codex_id"
wait_for 5 established codex/native && [[ "$(checkpoint codex/native conversation_id)" == "$codex_id" ]] \
  && [[ "$(checkpoint claude/native conversation_id)" == "$claude_id" ]] \
  && ok "codex cold: its own checkpoint, Claude's kept apart" || bad "codex cold: $(cat "$state")"
end_session codex-cold

# --- The Codex orchestrator returns after a crash: the exact Codex resume ----
supervise codex-resume
wait_for 10 running || bad "codex resume: never running"
last_launch | grep -qF -- "--agent codex" && last_launch | grep -qF -- "--resume $codex_id" \
  && ok "codex resume: argv carries the recorded thread ID" || bad "codex resume: $(last_launch)"
[[ "$(field "$rec" codex_thread_id)" == "$codex_id" ]] && ok "codex resume: the record names its thread" \
  || bad "codex resume: record thread $(field "$rec" codex_thread_id)"
end_session codex-resume

# --- Switch back to Claude ---------------------------------------------------
"$nogg" orchestrator stop >/dev/null 2>&1 || bad "switch back: stop errored"
"$nogg" orchestrator start --agent claude >"$out" 2>&1 || { bad "switch back: start errored"; cat "$out"; }
check "switch back: the agent resolves its own control" "started claude/native"
supervise claude-back
wait_for 10 running || bad "switch back: never running"
last_launch | grep -qF -- "--resume $claude_id" \
  && [[ "$(checkpoint codex/native conversation_id)" == "$codex_id" ]] \
  && ok "switch back: Claude resumes its own conversation, Codex's checkpoint stays" \
  || bad "switch back: $(last_launch)"
end_session claude-back

# --- An established conversation is missing ----------------------------------
rm "$transcripts/$claude_id.jsonl"
state_bytes="$(sha256sum <"$state")"; before="$(launches)"
"$nogg" orchestrator run >"$out" 2>&1 && bad "missing: run succeeded"
check "missing: names the recorded conversation" "the recorded claude/native conversation $claude_id is missing"
check "missing: gives a concrete recovery instruction" "set its \`checkpoints.\"claude/native\"\` to null"
[[ "$(sha256sum <"$state")" == "$state_bytes" && "$(launches)" == "$before" && ! -f "$lock" ]] \
  && ok "missing: checkpoint kept, no lock, no launch, no fresh start" || bad "missing: side effects"
mkdir -p "$home/.claude/projects/-elsewhere"; printf '{}\n' >"$home/.claude/projects/-elsewhere/$claude_id.jsonl"
"$nogg" orchestrator run >"$out" 2>&1 && bad "foreign: run succeeded"
check "foreign: a transcript of another directory is not this conversation" "is foreign (it is kept for another directory"
"$nogg" orchestrator restart >"$out" 2>&1 && bad "missing restart: restarted"
check "missing restart: a full restart refuses before stopping anything" "the running orchestrator was not stopped"

# --- A legacy record is read as Claude/native only on verified Claude identity --
# A pre-selection installation: no state file, the singleton's terminal record has no agent.
"$nogg" orchestrator stop >/dev/null 2>&1 || bad "legacy: stop errored"
rm -f "$state" "$home/.claude/projects/-elsewhere/$claude_id.jsonl"
legacy_id=00000000-0000-4000-8000-00000000001e
legacy_record() { printf '{"name":"%s","role":"orchestrator","state":"stopped","working_dir":"%s","claude_session_id":"%s"}\n' \
  "$name" "$root" "$legacy_id" >"$rec"; }
legacy_record
supervise legacy-unverified
wait_for 10 running || bad "legacy unverified: never running"
! last_launch | grep -qF -- "--resume" \
  && ok "legacy unverified: a record without verified Claude identity is not resumed" \
  || bad "legacy unverified: $(last_launch)"
end_session legacy-unverified
rm -f "$state"; legacy_record; write_transcript "$legacy_id"
supervise legacy
wait_for 10 running || bad "legacy: never running"
last_launch | grep -qF -- "--resume $legacy_id" && [[ "$(checkpoint claude/native conversation_id)" == "$legacy_id" ]] \
  && ok "legacy: a verified legacy Claude record migrates to its own Claude/native checkpoint" \
  || bad "legacy: $(last_launch)"
end_session legacy

# --- 5. The PO's model choice (console-chat-images-and-model-switch TASK-CIM-004) ---
cp "$repo_root/.nogging/model-selection.json" "$root/.nogging/model-selection.json"
printf '{}\n' >"$root/.nogging/state/agent-routing.json"
protected() { sha256sum "$root/.nogging/model-selection.json" "$root/.nogging/config.json" "$root/.nogging/state/agent-routing.json"; }
protected_before="$(protected)"
saved_tier() { python3 -c 'import json,sys; print((json.load(open(sys.argv[1]))["selection"] or {}).get("tier"))' "$state"; }
stops() { grep -c -- '--user stop' "$SYSTEMCTL_STATE_DIR/calls.log" || true; }
"$nogg" orchestrator model --set claude-opus-5-5 >"$out" 2>&1 && bad "model name: accepted"
check "model name: a model outside the allow-list is refused" "is not an allowed orchestrator model choice"
[[ "$(saved_tier)" == None ]] && ok "model name: the state is unchanged" || bad "model name: tier $(saved_tier)"
"$nogg" orchestrator model --set complex >"$out" 2>&1 || { bad "model record: errored"; cat "$out"; }
check "model record: not live, the choice is only recorded" "it applies at the next start"
python3 - "$state" <<'PY' && ok "model record: the selection holds the tier, changed_at and via" || bad "model record: $(cat "$state")"
import json, sys
sel = json.load(open(sys.argv[1]))["selection"]
assert sel["tier"] == "complex" and sel["via"] == "operator" and sel["changed_at"], sel
PY
supervise model-tier
wait_for 10 running || bad "model record: never running"
last_launch | grep -qF -- "--resume $legacy_id" && [[ "$(field "$rec" selection_tier)" == complex ]] \
  && ok "model record: the next run resumes the same conversation with --tier complex" \
  || bad "model record: $(last_launch) tier $(field "$rec" selection_tier)"
before="$(launches)"; stops_before="$(stops)"; state_bytes="$(sha256sum <"$state")"
"$nogg" orchestrator model --set complex >"$out" 2>&1 || { bad "model already: errored"; cat "$out"; }
check "model already: the same choice answers already" "already complex"
# refused_switch <label> <text>: a refusal that changes nothing and restarts nothing
refused_switch() {
  "$nogg" orchestrator model --set routine >"$out" 2>&1 && bad "$1: switched"
  check "$1: refused with its reason" "$2"
  [[ "$(stops)" == "$stops_before" && "$(launches)" == "$before" && "$(sha256sum <"$state")" == "$state_bytes" ]] \
    && [[ -f "$TMUX_STUB_DIR/sess-$name" ]] && ok "$1: nothing restarted and the state is unchanged" \
    || bad "$1: side effects"
}
[[ "$(stops)" == "$stops_before" && "$(launches)" == "$before" && "$(sha256sum <"$state")" == "$state_bytes" ]] \
  && ok "model already: nothing restarted and the state is unchanged" || bad "model already: side effects"
events="$root/.nogging/state/sessions/$name.events.jsonl"
printf '{"event":"turn_start","session":"%s","timestamp":"%s"}\n' "$name" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >>"$events"
refused_switch "model turn" "in the middle of a turn"
printf '{"event":"turn_end","session":"%s","timestamp":"%s"}\n' "$name" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >>"$events"
printf '{"outcome":"unverified","reasons":["the remote did not answer"]}\n' >"$root/.nogging/state/orchestrator-stop.json"
refused_switch "model unreconciled" "an unreconciled orchestrator stop is on record"
rm "$root/.nogging/state/orchestrator-stop.json"
mv "$transcripts/$legacy_id.jsonl" "$work/transcript.keep"
refused_switch "model resume" "exact resume is not verified"
mv "$work/transcript.keep" "$transcripts/$legacy_id.jsonl"
cp "$rec" "$work/rec.keep"
python3 - "$rec" <<'PY'
import json, sys
rec = json.load(open(sys.argv[1])); rec["control"] = "happier"; json.dump(rec, open(sys.argv[1], "w"))
PY
refused_switch "model happier" "Happier control"
cp "$work/rec.keep" "$rec"
"$nogg" orchestrator model --set default >"$out" 2>&1 || { bad "model apply: errored"; cat "$out"; }
check "model apply: live and idle, the switch restarts" "restarted into the same conversation"
wait_for 10 ended model-tier || bad "model apply: the old supervisor did not end"
[[ "$(saved_tier)" == None && "$(stops)" -gt "$stops_before" ]] && grep -qxF -- "--user start $unit" "$SYSTEMCTL_STATE_DIR/calls.log" \
  && ok "model apply: the default is recorded and the service restarted" || bad "model apply: $(cat "$state")"
grep -F '"event": "model_choice"' "${rec%.json}.log" | grep -qF '"tier": "complex"' \
  && ok "model apply: the session log has model_choice with the old and new choice" \
  || bad "model apply: log $(cat "${rec%.json}.log" 2>/dev/null)"
supervise model-default
wait_for 10 running || bad "model apply: never running again"
last_launch | grep -qF -- "--resume $legacy_id" && [[ "$(field "$rec" selection_tier)" == None ]] \
  && ok "model apply: the runtime resumes the exact conversation without a tier" || bad "model apply: $(last_launch)"
[[ -s "$SYSTEMCTL_STATE_DIR/sigblk" ]] && ! grep -qv '^0*$' "$SYSTEMCTL_STATE_DIR/sigblk" \
  && ok "model window: a program started in the restart window has an empty blocked signal set" \
  || bad "model window: blocked set $(cat "$SYSTEMCTL_STATE_DIR/sigblk" 2>/dev/null)"
starts_before="$(grep -cxF -- "--user start $unit" "$SYSTEMCTL_STATE_DIR/calls.log")"
rc=0; SYSTEMCTL_TERM_CALLER=1 "$nogg" orchestrator model --set complex >"$out" 2>&1 || rc=$?
[[ "$rc" == 143 && "$(saved_tier)" == complex \
   && "$(grep -cxF -- "--user start $unit" "$SYSTEMCTL_STATE_DIR/calls.log")" -gt "$starts_before" ]] \
  && ok "model window: a SIGTERM in the window ends the run only after the restart" \
  || bad "model window: rc=$rc tier=$(saved_tier) $(cat "$out")"
wait_for 10 ended model-default || bad "model window: the old supervisor did not end"
supervise model-window
wait_for 10 running || bad "model window: never running again"
SYSTEMCTL_FAIL=start "$nogg" orchestrator model --set routine >"$out" 2>&1 || { bad "model restart failure: errored"; cat "$out"; }
check "model restart failure: the choice is recorded and the stopped orchestrator named" "but the orchestrator is stopped"
check "model restart failure: the restart error is named" "WARN: the restart failed"
wait_for 10 ended model-window || bad "model restart failure: the supervisor did not end"
[[ "$(saved_tier)" == routine ]] && tail -1 "${rec%.json}.log" | grep -qF '"applied": false' \
  && ok "model restart failure: the state and the log say recorded, not applied" || bad "model restart failure: $(tail -1 "${rec%.json}.log")"
mv "$root/.nogging/model-selection.json" "$work/table.keep"
"$nogg" orchestrator model --set default >"$out" 2>&1 || { bad "model default without rows: errored"; cat "$out"; }
[[ "$(saved_tier)" == None ]] && ok "model default without rows: default is chosen although no tier row resolves" \
  || bad "model default without rows: $(cat "$out")"
"$nogg" orchestrator model --set complex >"$out" 2>&1 && bad "model without rows: a tier was accepted"
mv "$work/table.keep" "$root/.nogging/model-selection.json"
[[ "$(protected)" == "$protected_before" ]] \
  && ok "model: model-selection.json, config.json and the routing file are byte-identical" \
  || bad "model: a protected file changed"

[[ "$(global_hashes)" == "$globals_before" ]] \
  && ok "every user-global configuration hash is unchanged after the whole flow" \
  || { bad "user-global files changed"; diff <(echo "$globals_before") <(global_hashes); }
[[ ! -e "$HERDR_CALLS" ]] && ! grep -q 'herdr' "$TMUX_STUB_DIR/calls.log" \
  && grep -q '^new-session' "$TMUX_STUB_DIR/calls.log" \
  && ok "a herdr default backend never moved the orchestrator off tmux: every launch, stop and probe used tmux" \
  || { bad "herdr was used"; cat "$HERDR_CALLS" 2>/dev/null; }
[[ ! -s "$RUNTIME_CALLS" ]] && ok "no runtime ran outside the stub session" || { bad "a runtime ran"; cat "$RUNTIME_CALLS"; }
unset NOGGING_ROOT
if [[ $fail -ne 0 ]]; then echo "orchestrator recovery checks failed" >&2; exit 1; fi
echo "all orchestrator recovery checks passed"
