#!/usr/bin/env bash
# Exact Pi resume (TASK-PIH-003, pi-harness-parity Decisions 4 and 15): a cold
# launch records Pi's own session ID, `--resume <uuid>` reopens only that
# session's verified file, and every refusal precedes any side effect. Medium:
# a temporary repository, stub `pi`, `tmux`, `herdr` and `bd`; no real runtime,
# no model, no network, no shared tmux or herdr server.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
work="$(mktemp -d /tmp/nogg.XXXXXX)"
sleeper=""
trap '[[ -n "$sleeper" ]] && kill "$sleeper" 2>/dev/null; rm -rf "$work"' EXIT
mkdir -p "$work/bin" "$work/home" "$work/tmux"

cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
if [[ "${1:-}" == show ]]; then printf '[{"id":"%s","title":"stub"}]\n' "${2:-}"; exit 0; fi
if [[ "${1:-}" == dep && "${2:-}" == list ]]; then echo '[]'; exit 0; fi
echo "unexpected bd call: $*" >&2; exit 1
STUB
# tmux: live sessions are files; every call is logged; pasted text is kept.
cat >"$work/bin/tmux" <<'STUB'
#!/usr/bin/env python3
import json, os, sys
d = os.environ["TMUX_STUB_DIR"]
args = sys.argv[1:]
if args[:1] == ["-L"]: args = args[2:]
with open(os.path.join(d, "calls.log"), "a") as log: log.write(" ".join(args) + "\n")
def target(flag): return args[args.index(flag) + 1]
def live(name): return os.path.join(d, "live-" + name)
cmd = args[0] if args else ""
if cmd == "has-session": sys.exit(0 if os.path.exists(live(target("-t"))) else 1)
if cmd == "list-sessions":
    for f in sorted(os.listdir(d)):
        if f.startswith("live-"): print(f[5:])
    sys.exit(0)
if cmd == "new-session":
    open(live(target("-s")), "w").close()
    with open(os.path.join(d, "wrapper.json"), "w") as f: json.dump(args[args.index("--") + 1:], f)
if cmd == "load-buffer":
    with open(os.path.join(d, "pasted.txt"), "a") as f: f.write(sys.stdin.read())
if cmd == "send-keys" and "C-c" in args:
    os.unlink(live(target("-t")))
    if os.environ.get("PI_QUIT_MARKER"): os.unlink(os.environ["PI_QUIT_MARKER"])   # Pi quits
if cmd == "kill-session" and os.path.exists(live(target("-t"))): os.unlink(live(target("-t")))
sys.exit(0)
STUB
# pi: `--help` lists --session-id unless PI_OLD is set; any other call records argv.
cat >"$work/bin/pi" <<'STUB'
#!/usr/bin/env python3
import json, os, sys
if sys.argv[1:] == ["--help"]:
    print("  --session <path|id>" if os.environ.get("PI_OLD") else "  --session-id <id>   Use exact project session ID")
    sys.exit(0)
with open(os.environ["RUNTIME_ARGV"], "w") as f: json.dump(sys.argv[1:], f)
STUB
# herdr: a server that is not running, or one whose agents come from a file.
cat >"$work/bin/herdr" <<'STUB'
#!/usr/bin/env python3
import os, sys
args = sys.argv[3:] if sys.argv[1:2] == ["--session"] else sys.argv[1:]
agents = os.environ.get("HERDR_AGENTS")
if args[:1] == ["status"]:
    print("server:\n  status: " + ("running" if agents else "not running")); sys.exit(0)
if args[:2] == ["agent", "list"] and agents:
    print(open(agents).read()); sys.exit(0)
sys.exit(1)
STUB
chmod +x "$work/bin/"*
while IFS= read -r name; do unset "$name"; done < <(compgen -e | grep -E '^(NOGG_|HERDR_|TMUX$|PI_CODING_AGENT)')
export PATH="$work/bin:$PATH" HOME="$work/home" XDG_CACHE_HOME="$work/cache"
export TMUX_STUB_DIR="$work/tmux" RUNTIME_ARGV="$work/runtime.json" PI_CODING_AGENT_DIR="$work/pi-agent"
export NOGG_LAUNCH_SETTLE_SECONDS=0

fail=0
ok() { printf 'ok   - %s\n' "$1"; }
bad() { printf 'FAIL - %s\n' "$1"; fail=1; }

root="$work/repo"
mkdir -p "$root/scripts" "$root/.nogging" "$root/openspec" "$root/.pi/extensions"
cp "$here/nogg" "$here/nogg_usage.py" "$here/session-launch" "$here/session-log-writer" "$here/openspec-sandbox" "$root/scripts/"
cp -r "$here/lib" "$root/scripts/lib"
cp "$here/../.pi/extensions/nogging-guard.ts" "$root/.pi/extensions/"
cp -r "$here/../.nogging/launch-profiles" "$here/../.nogging/launch-prompts" "$root/.nogging/"
copy_host_config "$here/../.nogging/config.json" "$root/.nogging/config.json"
python3 - "$root/.nogging/config.json" <<'PY'
import json, sys
cfg = json.load(open(sys.argv[1]))
for key in ("session_launch_profile", "session_launch_prompt", "agent_routing"):
    cfg.pop(key, None)
cfg.update(session_stop_grace_seconds=0, session_delivery_timeout_seconds=2,
           session_startup_timeout_seconds=3)
json.dump(cfg, open(sys.argv[1], "w"), indent=2)
PY
# Marked trusted, so the cold launch has the authority the --full-access resume gets.
printf 'provider = "zai"\nmodel = "glm-test"\nauthority = "trusted"\n' >"$work/zai.pi.toml"
git init -q "$root"
sessions="$root/.nogging/state/sessions"

# launch <log> <args...>: run `session launch`, then the wrapper argv it gave tmux.
launch() {
  local log=$1; shift
  rm -f "$RUNTIME_ARGV" "$TMUX_STUB_DIR/wrapper.json"
  "$root/scripts/nogg" session launch --role lead --bead SPEC-pir --agent pi --cwd "$root" "$@" >"$log" 2>&1 || return 1
  local -a wrapper=()
  mapfile -d '' wrapper < <(python3 -c 'import json,sys; sys.stdout.write("\0".join(json.load(open(sys.argv[1]))) + "\0")' "$TMUX_STUB_DIR/wrapper.json")
  "${wrapper[@]}" >"$work/wrapper.out" 2>"$work/wrapper.err" || { cat "$work/wrapper.err" >&2; return 1; }
}
records() { { find "$sessions" -maxdepth 1 -name 'sf-*.json' ! -name '*.settings.json' 2>/dev/null || true; } | wc -l; }
new_sessions() { grep -c '^new-session' "$TMUX_STUB_DIR/calls.log" 2>/dev/null || echo 0; }
pasted() { { cat "$TMUX_STUB_DIR/pasted.txt" 2>/dev/null || true; } | wc -c; }
# refused <name> <expected text> <args...>: refused before any record or backend session.
refused() {
  local what=$1 expect=$2; shift 2
  local before_records before_tmux; before_records=$(records); before_tmux=$(new_sessions)
  if "$root/scripts/nogg" session launch --role lead --bead SPEC-pir --agent pi --cwd "$root" "$@" >"$work/refused.log" 2>&1; then
    bad "$what: launched"; return
  fi
  if ! grep -qF -- "$expect" "$work/refused.log"; then bad "$what: refusal lacks '$expect'"; cat "$work/refused.log"; return; fi
  [[ $(records) == "$before_records" && $(new_sessions) == "$before_tmux" ]] \
    && ok "$what" || bad "$what: caused side effects"
}

# --- the wrapper contract and the wrapper's own refusals ----------------------------
if python3 - "$root/scripts/nogg" "$root/scripts/session-launch" <<'PY'
import importlib.machinery, importlib.util, json, subprocess, sys
loader = importlib.machinery.SourceFileLoader("nogg_pi_resume_test", sys.argv[1])
spec = importlib.util.spec_from_loader(loader.name, loader)
m = importlib.util.module_from_spec(spec); sys.modules[loader.name] = m; loader.exec_module(m)
contract = json.loads(subprocess.check_output([sys.argv[2], "--contract"], text=True))
assert "pi-session-id" in contract["features"] and contract["options"]["--session-dir"] == 1
sid = "00000000-0000-4000-8000-000000000001"
for argv in (["w", "--agent", "pi", "--session-id", sid],
             ["w", "--agent", "pi", "--resume", sid, "--session-dir", "/s"]):
    m.validate_launch_contract(contract, argv, "pi")
    stale = dict(contract, features=[f for f in contract["features"] if f != "pi-session-id"])
    try: m.validate_launch_contract(stale, argv, "pi")
    except RuntimeError as e: assert "exact Pi session" in str(e)
    else: raise AssertionError("a wrapper without the exact Pi session was accepted")
PY
then ok "the wrapper contract carries the exact Pi session; an older wrapper is refused"; else bad "wrapper contract"; fi
wrapper_refuses() {   # <what> <expected text> <wrapper args...>
  local what=$1 expect=$2; shift 2
  rm -f "$RUNTIME_ARGV"
  if "$root/scripts/session-launch" --cwd "$root" "$@" >/dev/null 2>"$work/wrapper.err"; then bad "$what: ran"; return; fi
  grep -qF -- "$expect" "$work/wrapper.err" && [[ ! -e $RUNTIME_ARGV ]] && ok "$what" || { bad "$what"; cat "$work/wrapper.err"; }
}
wrapper_refuses "the wrapper refuses --continue for Pi" "never the latest" --agent pi --continue
wrapper_refuses "the wrapper refuses an invalid Pi session ID" "invalid Pi session ID" --agent pi --resume latest
wrapper_refuses "the wrapper refuses --session-dir without --resume" "needs --resume" --agent pi --session-id 00000000-0000-4000-8000-000000000001 --session-dir /s
wrapper_refuses "the wrapper keeps --session-dir Pi-only" "Pi-only" --agent claude --session-dir /s

PI_OLD=1 refused "An old Pi is refused naming Pi 1.4.0 (no record, no backend session)" "Pi 1.4.0" --full-access
[[ ! -d "$sessions" ]] && ok "an old Pi left no session store behind" || bad "an old Pi created the session store"

# --- the cold launch records the ID and provider ----------------------------------
launch "$work/cold.log" --profile "$work/zai.pi.toml" || bad "cold launch was refused"
cold_rec=$(ls "$sessions"/sf-*.json | grep -v settings | head -1)
sid=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["pi_session_id"])' "$cold_rec")
cp "$RUNTIME_ARGV" "$work/cold.argv"
if python3 - "$cold_rec" "$work/cold.argv" <<'PY'
import json, sys, uuid
rec, argv = json.load(open(sys.argv[1])), json.load(open(sys.argv[2]))
sid = rec["pi_session_id"]
assert str(uuid.UUID(sid)) == sid, sid
assert argv[argv.index("--session-id") + 1] == sid, argv
assert "--session-dir" not in argv and "--continue" not in argv, argv
assert rec["requested_provider"] == "zai" and rec["requested_model"] == "glm-test", rec
assert rec["pi_session_file"] is None and rec["pi_resumed"] is False, rec
PY
then ok "The session ID is recorded (cold argv --session-id, provider and model recorded)"; else bad "cold launch record and argv"; fi
# Pi sees exactly the directory variables the record names, never a server-wide value.
if grep -qF -- "-e PI_CODING_AGENT_DIR=$PI_CODING_AGENT_DIR " "$TMUX_STUB_DIR/calls.log" \
    && grep -qF -- "-e PI_CODING_AGENT_SESSION_DIR= " "$TMUX_STUB_DIR/calls.log" \
    && python3 -c 'import json,sys; assert json.load(open(sys.argv[1]))["pi_launch_env"] == {"PI_CODING_AGENT_DIR": sys.argv[2]}' "$cold_rec" "$PI_CODING_AGENT_DIR"; then
  ok "the launch passes Pi exactly the recorded session-directory variables"
else
  bad "Pi directory variables"; grep '^new-session' "$TMUX_STUB_DIR/calls.log"
fi

# --- a session that never wrote a message cannot be resumed --------------------------
refused "A session that never wrote a message cannot be resumed" "launch it cold" --full-access --resume "$sid"
refused "Resume never guesses (--continue)" "--continue" --full-access --continue
refused "An invalid Pi session ID is refused" "invalid Pi session ID" --full-access --resume latest
refused "A resume sends no message (--kickoff refused)" "sends no message" --full-access --resume "$sid" --kickoff

# The session writes its first message: Pi's default layout, header cwd = the worktree.
encoded="--$(printf '%s' "$root" | sed 's|^/||; s|[/:]|-|g')--"
session_file="$PI_CODING_AGENT_DIR/sessions/$encoded/2026-12-12T09-00-00-000Z_$sid.jsonl"
mkdir -p "$(dirname "$session_file")"
printf '{"type":"session","version":3,"id":"%s","timestamp":"2026-12-12T09:00:00.000Z","cwd":"%s"}\n{"type":"model_change","id":"e1"}\n' "$sid" "$root" >"$session_file"

refused "Resume refuses a concurrent owner (the active cold record)" "$(basename "$cold_rec" .json)" --full-access --resume "$sid"
# The cold session ends.
python3 - "$cold_rec" <<'PY'
import json, sys
rec = json.load(open(sys.argv[1])); rec["state"] = "stopped"
json.dump(rec, open(sys.argv[1], "w"))
PY
rm -f "$TMUX_STUB_DIR/live-$(basename "$cold_rec" .json)"
# herdr 0.9.5's own `agent list` shape (scripts/fixtures/herdr/spike/json/agent-list-session.json).
sed "s/0b7e6f4a-2c1d-4e8f-9a3b-5c6d7e8f9a0b/$sid/" "$here/fixtures/herdr/spike/json/agent-list-session.json" >"$work/agents.json"
HERDR_AGENTS="$work/agents.json" refused "Resume refuses a herdr pane that reports the session" "herdr pane w1:p9" --full-access --resume "$sid"

# --- a Pi session resumes exactly -------------------------------------------------------
pasted_before=$(pasted)
launch "$work/resume.log" --full-access --resume "$sid" || bad "exact resume was refused"
resumed_rec=$(ls -t "$sessions"/sf-*.json | grep -v settings | head -1)
if python3 - "$resumed_rec" "$work/cold.argv" "$RUNTIME_ARGV" "$sid" "$session_file" "$(basename "$cold_rec" .json)" <<'PY'
import json, sys
rec = json.load(open(sys.argv[1]))
cold, argv = json.load(open(sys.argv[2])), json.load(open(sys.argv[3]))
sid, file, prior = sys.argv[4], sys.argv[5], sys.argv[6]
assert argv[argv.index("--session-id") + 1] == sid, argv
assert argv[argv.index("--session-dir") + 1] == str(__import__("pathlib").Path(file).parent), argv
def authority(a):
    out, skip = [], False
    for item in a:
        if skip: skip = False; continue
        if item in ("--session-id", "--session-dir", "--append-system-prompt"): skip = True; continue
        # Each launch loads Nogging's extensions from its own per-session snapshot.
        out.append(__import__("re").sub(r"/sf-[^/]*\.pi-extensions/", "/<snapshot>/", item))
    return out
# The same authority, extensions, provider and model as the cold launch; a prompt is appended.
assert authority(argv) == authority(cold), (authority(argv), authority(cold))
assert "--append-system-prompt" in argv
assert rec["pi_session_id"] == sid and rec["pi_session_file"] == file, rec
assert rec["pi_resumed"] is True and rec["pi_resumed_from"] == prior, rec
assert rec["requested_provider"] == "zai" and rec["requested_model"] == "glm-test", rec
PY
then ok "A Pi session resumes exactly (same authority argv, recorded ID and file, selection restored)"; else bad "exact resume argv and record"; fi
[[ $(pasted) == "$pasted_before" ]] \
  && ok "the resume sent no message" || bad "the resume typed a message"

# --- a resumed session that has not reported gets nothing, and is not stopped ------------------
name=$(basename "$resumed_rec" .json)
if "$root/scripts/nogg" session send "$name" "too early" >"$work/early.log" 2>&1; then
  bad "A resumed session without a readiness report received a message"
else
  state=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["state"])' "$resumed_rec")
  grep -qF "has not proved" "$work/early.log" && [[ $state == running && $(pasted) == "$pasted_before" ]] \
    && ok "A resumed session that has not reported gets nothing and keeps running" \
    || { bad "unreported resumed session (state=$state)"; cat "$work/early.log"; }
fi

# --- a resumed session that opens another ID is stopped -----------------------------------
sleep 300 & sleeper=$!
# No inbox reader runs here, so the marker's heartbeat is left unrefreshed: the
# inbox ignores it and input takes the pane path, while the session identity is
# still read from it.
write_marker() {   # <session id> <session file> [fresh: a reader refreshed it just now]
  mkdir -p "$sessions/$name.pi-inbox"; chmod 700 "$sessions/$name.pi-inbox"
  python3 - "$sessions/$name.pi-inbox/ready.json" "$sleeper" "$1" "$2" "${3:-}" <<'PY'
import datetime, json, os, sys, time
path, pid, sid, file, fresh = sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4], sys.argv[5]
start = open(f"/proc/{pid}/stat").read().rsplit(")", 1)[1].split()[19]
when = (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(seconds=2)).isoformat()
with open(path, "w") as f:
    json.dump({"protocol": 1, "pid": pid, "start_time": start, "pi_session_id": sid,
               "session_file": file, "written_at": when}, f)
os.chmod(path, 0o600)
if not fresh:
    os.utime(path, (time.time() - 60, time.time() - 60))
PY
}
other=$(python3 -c 'import uuid; print(uuid.uuid4())')
write_marker "$other" "$(dirname "$session_file")/x_$other.jsonl"
if "$root/scripts/nogg" session send "$name" "first instruction" >"$work/send.log" 2>&1; then
  bad "A resumed session that opens another ID is stopped: the message was sent"
else
  state=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["state"])' "$resumed_rec")
  if grep -qF "$other" "$work/send.log" && [[ $state == stopped ]] \
      && [[ $(pasted) == "$pasted_before" ]]; then
    ok "A resumed session that opens another ID is stopped (nothing sent, mismatch reported)"
  else
    bad "mismatch handling (state=$state)"; cat "$work/send.log"
  fi
fi

# --- the same holds when the kickoff waits for an inbox reader's readiness ------------------
launch "$work/resume2.log" --full-access --resume "$sid" || bad "second exact resume was refused"
resumed2=$(ls -t "$sessions"/sf-*.json | grep -v settings | head -1)
name=$(basename "$resumed2" .json)
python3 - "$resumed2" <<'PY'
import json, sys
rec = json.load(open(sys.argv[1])); rec["pi_inbox"] = True   # its lifecycle extension reads the inbox
json.dump(rec, open(sys.argv[1], "w"))
PY
write_marker "$other" "$(dirname "$session_file")/x_$other.jsonl" fresh
pasted_before=$(pasted)
if "$root/scripts/nogg" session kickoff "$name" --message "first instruction" >"$work/kickoff.log" 2>&1; then
  bad "A resumed inbox session that opens another ID received its kickoff"
else
  state=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["state"])' "$resumed2")
  grep -qF "$other" "$work/kickoff.log" && [[ $state == stopped && $(pasted) == "$pasted_before" ]] \
    && [[ -z $(ls "$sessions/$name.pi-inbox" | grep -v '^ready.json$') ]] \
    && ok "A resumed session that opens another ID is stopped at kickoff too (inbox readiness path)" \
    || { bad "kickoff mismatch handling (state=$state)"; cat "$work/kickoff.log"; }
fi

# --- a cold session's own report records its file ---------------------------------------
launch "$work/cold2.log" --full-access || bad "second cold launch was refused"
cold2=$(ls -t "$sessions"/sf-*.json | grep -v settings | head -1)
name=$(basename "$cold2" .json)
sid2=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["pi_session_id"])' "$cold2")
write_marker "$sid2" "$(dirname "$session_file")/2026-12-12T10-00-00-000Z_$sid2.jsonl"
if "$root/scripts/nogg" session send "$name" "hello" >"$work/send2.log" 2>&1 \
    && grep -qF hello "$TMUX_STUB_DIR/pasted.txt" \
    && python3 -c 'import json,sys; assert json.load(open(sys.argv[1]))["pi_session_file"].endswith(sys.argv[2])' "$cold2" "_$sid2.jsonl"; then
  ok "The session file the session reports is recorded before input reaches it"
else
  bad "the reported session file was not recorded"; cat "$work/send2.log"
fi

# --- a clone it reports is recorded before the stop removes the marker (SPEC-p2qe) ------
cold2_file="$(dirname "$session_file")/2026-12-12T10-00-00-000Z_$sid2.jsonl"
printf '{"type":"session","version":3,"id":"%s","timestamp":"2026-12-12T10:00:00.000Z","cwd":"%s"}\n' \
  "$sid2" "$root" >"$cold2_file"
clone=$(python3 -c 'import uuid; print(uuid.uuid4())')
clone_file="$(dirname "$session_file")/2026-12-12T10-30-00-000Z_$clone.jsonl"
printf '{"type":"session","version":3,"id":"%s","timestamp":"2026-12-12T10:30:00.000Z","cwd":"%s","parentSession":"%s"}\n' \
  "$clone" "$root" "$cold2_file" >"$clone_file"
write_marker "$clone" "$clone_file" fresh
# Ctrl-C ends Pi, which removes its marker as it quits.
if PI_QUIT_MARKER="$sessions/$name.pi-inbox/ready.json" "$root/scripts/nogg" session stop "$name" >"$work/stop2.log" 2>&1 \
    && [[ ! -e "$sessions/$name.pi-inbox/ready.json" ]] \
    && python3 - "$cold2" "$clone" "$clone_file" <<'PY'
import json, sys
rec = json.load(open(sys.argv[1]))
assert rec["state"] == "stopped", rec["state"]
assert rec["pi_followed_sessions"] == [{"id": sys.argv[2], "file": sys.argv[3]}], rec.get("pi_followed_sessions")
PY
then
  ok "A clone the session reports is recorded for token accounting when the session stops"
else
  bad "the reported clone was not recorded at stop"; cat "$work/stop2.log"
fi

(( fail == 0 )) || exit 1
echo "all pi exact-resume checks passed"
