#!/usr/bin/env bash
# Claude Code as a separately selected planning client (console-product-workspace TASK-NCW-012).
# Small: scripts/lib/planner_claude_test.py. Medium: the real `nogg planner turn` against a stub
# Claude child in a scratch repository: the first turn opens the chat's own session and the next
# resumes exactly it, a Claude that reports tools or another model is refused before it answers,
# a tool use ends the turn, cancel interrupts and keeps the partial answer, a missing transcript
# is never replaced by a new one, an idle child times out, and the child's process group is gone
# afterwards. Offline: no agent, Dolt, tmux, provider or network.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/.." && pwd)"
source "$here/lib/test-env.sh"

PYTHONDONTWRITEBYTECODE=1 python3 "$here/lib/planner_claude_test.py"
echo "ok   - Claude planning client unit tests"

while IFS='=' read -r name _; do
  case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT|CLAUDE*) unset "$name" ;; esac
done < <(env)
work="$(mktemp -d /tmp/cplanclaude.XXXXXX)"
trap 'rm -rf -- "$work"' EXIT
mkdir -p "$work/repo/.nogging/state/sessions" "$work/bin" "$work/cache"
repo="$work/repo"
source "$here/lib/test-fixture-config.sh"
copy_host_config "$root/.nogging/config.json" "$repo/.nogging/config.json" tmux
cp "$root/.nogging/model-selection.json" "$repo/.nogging/model-selection.json"
python3 - "$repo" <<'PY'
import json, sys
from pathlib import Path
repo = Path(sys.argv[1])
config = json.loads((repo / ".nogging/config.json").read_text())
config.update({"beads_command": "bd", "session_repository_root": str(repo), "session_state_dir": ".nogging/state/sessions"})
config.setdefault("console", {}).update({"planner_chat": True, "planner_claude": "subscription",
                                         "planner_idle_seconds": 2, "planner_turn_seconds": 30})
config.pop("tier_overrides", None)
(repo / ".nogging/config.json").write_text(json.dumps(config))
PY
git -C "$repo" init -q
git -C "$repo" -c user.name=t -c user.email=t@example.invalid commit -q --allow-empty -m fixture

cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$(dirname "$0")/bd.log"
exit 1
STUB
# The stub Claude: its mode comes from a file beside it, it keeps one transcript per working
# directory and session id like Claude does, and it logs argv, environment names, cwd and frames.
cat >"$work/bin/claude" <<'FAKE'
#!/usr/bin/env python3
import json, os, subprocess, sys, time
here = os.path.dirname(os.path.realpath(__file__))
args = sys.argv[1:]
if args == ["--version"]:
    print("2.1.346 (Claude Code)"); sys.exit(0)
if args[:2] == ["auth", "status"]:
    print(json.dumps({"loggedIn": open(os.path.join(here, "auth")).read().strip() == "in", "authMethod": "claude.ai",
                      "apiProvider": "firstParty", "email": "owner@example.invalid", "orgName": "Org",
                      "projectsDirectory": os.path.join(here, "projects")})); sys.exit(0)
mode = open(os.path.join(here, "mode")).read().strip()
log = open(os.path.join(here, "claude.log"), "a")
def note(**kw):
    log.write(json.dumps(kw) + "\n"); log.flush()
note(argv=args, env=sorted(os.environ), cwd=os.getcwd(), pid=os.getpid(), pgid=os.getpgid(0))
def out(record, split=False):
    data = (json.dumps(record, ensure_ascii=False) + "\n").encode()
    if split:
        sys.stdout.buffer.write(data[:7]); sys.stdout.buffer.flush(); time.sleep(0.05); data = data[7:]
    sys.stdout.buffer.write(data); sys.stdout.buffer.flush()
resume = "--resume" in args
session = args[args.index("--resume" if resume else "--session-id") + 1]
model = args[args.index("--model") + 1]
transcript = os.path.join(here, "projects", os.getcwd().replace("/", "-"), session + ".jsonl")
if resume and not os.path.exists(transcript):
    out({"type": "result", "subtype": "error_during_execution", "is_error": True,
         "errors": [f"No conversation found with session ID: {session}"]}); sys.exit(1)
if not resume and os.path.exists(transcript):
    sys.exit(1)  # session id already in use
os.makedirs(os.path.dirname(transcript), exist_ok=True)
def delta(text, split=False):
    out({"type": "stream_event", "session_id": session, "event": {"type": "content_block_delta", "index": 0,
         "delta": {"type": "text_delta", "text": text}}}, split)
for raw in sys.stdin:
    frame = json.loads(raw)
    note(frame=frame.get("type"), subtype=(frame.get("request") or {}).get("subtype"), fields=sorted(frame))
    if frame["type"] == "user":
        open(transcript, "a").write(json.dumps({"user": frame["message"]["content"]}) + "\n")
        out({"type": "system", "subtype": "init", "session_id": session, "model": "claude-sonnet-5-5" if mode == "wrongmodel" else model + "[1m]",
             "tools": ["Bash", "Read"] if mode == "tools" else [], "mcp_servers": [],
             "plugins": [{"name": "cc-plugin-privacy", "path": "builtin", "source": "cc-plugin-privacy@builtin"}],
             "permissionMode": "dontAsk", "claude_code_version": "2.1.346", "cwd": os.getcwd()})
        if mode == "normal":
            delta("Hello wor", split=True)
            delta("ld \x1b[31m")
            delta("Run `nogg ticket release SPEC-1` yourself, I cannot.")
            out({"type": "assistant", "message": {"content": [{"type": "text", "text": "Hello world"}]}})
            out({"type": "result", "subtype": "success", "is_error": False, "session_id": session,
                 "result": "Hello world. Run `nogg ticket release SPEC-1` yourself, I cannot.",
                 "total_cost_usd": 0.03, "usage": {"input_tokens": 5, "cache_read_input_tokens": 2, "output_tokens": 3}})
        elif mode == "toolcall":
            out({"type": "stream_event", "session_id": session, "event": {"type": "content_block_start", "index": 1,
                 "content_block": {"type": "tool_use", "id": "t", "name": "Bash", "input": {}}}})
        elif mode in ("slow", "hang"):
            subprocess.Popen(["sleep", "300"])  # a grandchild in the same group
            if mode == "slow":
                delta("partial ")
    elif frame["type"] == "control_request" and mode == "slow":
        out({"type": "control_response", "response": {"subtype": "success", "request_id": frame["request_id"]}})
        out({"type": "result", "subtype": "error_during_execution", "is_error": True, "session_id": session, "usage": {}})
note(eof=True)
FAKE
chmod +x "$work/bin/claude" "$work/bin/bd"
echo in >"$work/bin/auth"

grants="$repo/.nogging/state/console/grants"
mkdir -p "$grants"
chmod 700 "$repo/.nogging/state/console" "$grants"
chat=0123456789abcdef0123456789abcdef

# grant <id> <message> [chat] [runtime]: a planner.turn grant of a Claude turn for that message.
grant() {
  python3 - "$grants/$1.json" "$2" "${3:-$chat}" "${4:-claude}" "${5:-$2}" <<'PY'
import datetime as dt, hashlib, json, os, sys
path, message, chat, runtime, digest_message = sys.argv[1:6]
now = dt.datetime.now(dt.timezone.utc)
params = {"chat": chat, "request": "req-00000001", "provider": "anthropic", "model": "claude-opus-5-5", "thinking": "high",
          "message_sha256": hashlib.sha256(digest_message.encode()).hexdigest(), "runtime": runtime}
doc = {"action": "planner.turn", "ticket": None, "created_at": now.isoformat(),
       "expires_at": (now + dt.timedelta(seconds=120)).isoformat(), "action_id": "a", "session_hash": "h", "params": params}
fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
os.write(fd, json.dumps(doc).encode()); os.close(fd)
PY
}

# turn <mode> <grant> <message> <control>: as in console-planner-pi.test.sh (hold, cancel, close).
turn() {
  local mode="$1" id="$2" message="$3" control="$4"
  printf '%s\n' "$mode" >"$work/bin/mode"
  : >"$work/bin/claude.log"
  python3 - "$work" "$repo" "$here/nogg" "$id" "$message" "$control" <<'PY'
import json, os, subprocess, sys
work, repo, nogg, grant, message, control = sys.argv[1:7]
env = {**os.environ, "PATH": f"{work}/bin:{os.environ['PATH']}", "NOGGING_ROOT": repo, "XDG_CACHE_HOME": f"{work}/cache",
       "NOGG_SESSION_NAME": "nogg-orchestrator-claimed", "ANTHROPIC_API_KEY": "a-secret", "GH_TOKEN": "gh-secret",
       "CLAUDECODE": "1"}
child = subprocess.Popen([nogg, "planner", "turn", "--grant", grant], cwd=repo, env=env,
                         stdin=subprocess.PIPE, stdout=subprocess.PIPE)
child.stdin.write((json.dumps({"message": message}) + "\n").encode()); child.stdin.flush()
events = []
for line in child.stdout:
    event = json.loads(line)
    assert event["api_version"] == 1, event
    events.append(event)
    if event["event"] == "delta" and control in ("cancel", "close") and not child.stdin.closed:
        if control == "cancel":
            child.stdin.write(b'{"type":"cancel"}\n'); child.stdin.flush()
        else:
            child.stdin.close()
    if event["event"] == "done":
        break
if not child.stdin.closed:
    child.stdin.close()
child.wait(timeout=30)
print(json.dumps(events))
PY
}

check() { python3 - "$@" <<'PY'
import json, os, sys, time
events, log, expect = json.loads(sys.argv[1]), sys.argv[2], sys.argv[3]
rows = [json.loads(l) for l in open(log) if l.strip()]
start = rows[0]
done = events[-1]
assert done["event"] == "done" and [e for e in events if e["event"] == "done"] == [done], events
frames = [(r["frame"], r["subtype"]) for r in rows if "frame" in r]
assert set(frames) <= {("user", None), ("control_request", "interrupt")}, frames
import re
assert not start["cwd"].startswith(os.environ["REPO"]) and re.search(r"/nogging-planner-claude/[0-9a-f]{16}/[0-9a-f]{32}$", start["cwd"]), start["cwd"]
assert oct(os.stat(start["cwd"]).st_mode & 0o777) == "0o700", start["cwd"]
for name in ("ANTHROPIC_API_KEY", "GH_TOKEN", "CLAUDECODE", "NOGG_SESSION_NAME"):
    assert name not in start["env"], (name, start["env"])
argv = start["argv"]
assert argv[argv.index("--tools") + 1] == "" and argv[argv.index("--setting-sources") + 1] == "", argv
assert "--continue" not in argv and not any("secret" in a or "build" in a for a in argv), argv
time.sleep(0.3)
def live(pgid):
    found = []
    for entry in os.listdir("/proc"):
        if entry.isdigit():
            try:
                fields = open(f"/proc/{entry}/stat").read().rsplit(")", 1)[1].split()
            except OSError:
                continue
            if int(fields[2]) == pgid and fields[0] != "Z":
                found.append(entry)
    return found
assert not live(start["pgid"]), ("the child's process group still runs", live(start["pgid"]))
text = json.dumps(events)
for leak in ("a-secret", "gh-secret", "\\u001b", "owner@example.invalid", "No conversation found", start["cwd"]):
    assert leak not in text, (leak, text)
want = dict(kv.split("=", 1) for kv in expect.split(",")) if expect else {}
for key, value in want.items():
    assert str(done.get(key)) == value, (key, done)
print(json.dumps({"argv": argv, "events": [e["event"] for e in events], "frames": frames}))
PY
}
export REPO="$repo"
record="$repo/.nogging/state/console/planner-claude/$chat/session.json"

grant 11111111111111111111111111111111 "What should we build?"
events="$(turn normal 11111111111111111111111111111111 "What should we build?" hold)"
summary="$(check "$events" "$work/bin/claude.log" "status=completed")"
python3 - "$events" "$summary" "$record" <<'PY'
import json, os, sys
events, summary, record = json.loads(sys.argv[1]), json.loads(sys.argv[2]), sys.argv[3]
argv = summary["argv"]
assert argv[argv.index("--session-id") + 1] == "01234567-89ab-cdef-0123-456789abcdef" and "--resume" not in argv, argv
assert summary["events"][0] == "started" and events[0]["model"]["id"] == "claude-opus-5-5", events[0]
assert "".join(e["text"] for e in events if e["event"] == "delta").startswith("Hello world Run"), events
usage = next(e for e in events if e["event"] == "usage")
assert usage["tokens"] == {"input": 7, "output": 3, "total": 10} and usage["cost"] is None, usage
assert events[-1]["text"].endswith("yourself, I cannot."), events[-1]
doc = json.load(open(record))
assert doc["session"] == "01234567-89ab-cdef-0123-456789abcdef" and doc["model"] == "claude-opus-5-5", doc
assert doc["projects_dir"].endswith("/bin/projects") and doc["cwd"].endswith("/0123456789abcdef0123456789abcdef"), doc
assert oct(os.stat(record).st_mode & 0o777) == "0o600", record
PY
[[ ! -e "$work/bin/bd.log" ]] || { echo "FAIL - a planning turn called bd"; exit 1; }
[[ -z "$(git -C "$repo" status --porcelain --untracked-files=no)" ]] || { echo "FAIL - a planning turn changed the repository"; exit 1; }
[[ -z "$(ls -A "$grants")" ]] || { echo "FAIL - a planning turn left a grant behind"; exit 1; }
echo "ok   - a first Claude turn proves its scope, streams, reports usage without a charge and opens the chat's own session"

grant 12121212121212121212121212121212 "And then?"
events="$(turn normal 12121212121212121212121212121212 "And then?" hold)"
summary="$(check "$events" "$work/bin/claude.log" "status=completed")"
python3 -c 'import json,sys; a=json.loads(sys.argv[1])["argv"]; assert a[a.index("--resume")+1]=="01234567-89ab-cdef-0123-456789abcdef" and "--session-id" not in a, a' "$summary"
echo "ok   - the next turn resumes exactly that session from the same private directory"

grant 33333333333333333333333333333333 "list tools" 33333333333333333333333333333333
events="$(turn tools 33333333333333333333333333333333 "list tools" hold)"
check "$events" "$work/bin/claude.log" "status=refused,code=unsafe_tool" >/dev/null
python3 -c 'import json,sys; assert [e["event"] for e in json.loads(sys.argv[1])] == ["done"], sys.argv[1]' "$events"
[[ ! -e "$repo/.nogging/state/console/planner-claude/33333333333333333333333333333333/session.json" ]] \
  || { echo "FAIL - an unproven Claude got a session record"; exit 1; }
grant 34343434343434343434343434343434 "hello" 34343434343434343434343434343434
events="$(turn wrongmodel 34343434343434343434343434343434 "hello" hold)"
check "$events" "$work/bin/claude.log" "status=refused,code=model_mismatch" >/dev/null
grant 35353535353535353535353535353535 "run it" 35353535353535353535353535353535
events="$(turn toolcall 35353535353535353535353535353535 "run it" hold)"
check "$events" "$work/bin/claude.log" "status=refused,code=unsafe_tool" >/dev/null
echo "ok   - a Claude that reports tools or another model, or starts a tool use, is refused"

grant 55555555555555555555555555555555 "think long" 55555555555555555555555555555555
events="$(turn slow 55555555555555555555555555555555 "think long" cancel)"
summary="$(check "$events" "$work/bin/claude.log" "status=cancelled,text=partial ")"
python3 -c 'import json,sys; assert ["control_request","interrupt"] in json.loads(sys.argv[1])["frames"], sys.argv[1]' "$summary"
grant 56565656565656565656565656565656 "think long" 56565656565656565656565656565656
events="$(turn slow 56565656565656565656565656565656 "think long" close)"
check "$events" "$work/bin/claude.log" "status=cancelled" >/dev/null
echo "ok   - cancel and a browser disconnect interrupt Claude, keep the partial text and stop the child's group"

grant 77777777777777777777777777777777 "hello" 77777777777777777777777777777777
started=$SECONDS
events="$(turn hang 77777777777777777777777777777777 "hello" hold)"
check "$events" "$work/bin/claude.log" "status=failed,code=timeout" >/dev/null
(( SECONDS - started < 25 )) || { echo "FAIL - the idle timeout took $(( SECONDS - started )) s"; exit 1; }
echo "ok   - an idle Claude times out and is cleaned up"

# The transcript is gone (another machine, a cleared Claude history): never a new conversation.
find "$work/bin/projects" -name '01234567-89ab-cdef-0123-456789abcdef.jsonl' -delete
grant 13131313131313131313131313131313 "still there?"
events="$(turn normal 13131313131313131313131313131313 "still there?" hold)"
check "$events" "$work/bin/claude.log" "status=failed,code=session_missing" >/dev/null
[[ -z "$(find "$work/bin/projects" -name '01234567-*')" ]] || { echo "FAIL - a missing session was replaced"; exit 1; }
echo "ok   - a missing Claude conversation is reported, never silently replaced"

# A Codex grant bound to another message is rejected before this host's missing CLI is revealed.
grant 14141414141414141414141414141414 "hello" "$chat" codex "not hello"
events="$(turn normal 14141414141414141414141414141414 "hello" hold 2>/dev/null || true)"
python3 -c 'import json,sys; d=json.loads(sys.argv[1])[-1]; assert d["code"]=="bad_grant", d' "$events"
echo out >"$work/bin/auth"
grant 15151515151515151515151515151515 "hello"
: >"$work/bin/claude.log"
events="$(turn normal 15151515151515151515151515151515 "hello" hold)"
python3 -c 'import json,sys; d=json.loads(sys.argv[1])[-1]; assert d["code"]=="unavailable" and "signed in" in d["message"], d' "$events"
[[ ! -s "$work/bin/claude.log" ]] || { echo "FAIL - Claude started while signed out"; exit 1; }
echo "ok   - a grant of another client and a signed-out Claude start nothing"

caps="$(cd "$repo" && PATH="$work/bin:$PATH" NOGGING_ROOT="$repo" PI_NOGG_AUTH_CHECK=0 "$here/nogg" planner capabilities)"
python3 -c '
import json,sys
d=json.loads(sys.argv[1])["data"]
assert d["runtime"]=="pi" and [c["runtime"] for c in d["clients"]]==["pi","claude","codex"], d
assert not next(c for c in d["clients"] if c["runtime"]=="codex")["available"], d["clients"]
claude=d["clients"][1]
assert not claude["available"] and "signed in" in claude["reason"] and claude["tools"]==[], claude
assert all(m["reason"] for m in claude["modes"] if not m["available"]), claude["modes"]
assert "owner@example.invalid" not in sys.argv[1] and "Org" not in sys.argv[1], sys.argv[1]
schema = json.load(open(sys.argv[2]))["$defs"]
for client in d["clients"]:
    assert set(client) <= set(schema["client"]["properties"]), set(client) - set(schema["client"]["properties"])
' "$caps" "$root/schemas/console-api/v1/planner-chat.schema.json"
echo "ok   - nogg planner capabilities lists the Pi and Claude clients, a disabled one with its reason"
