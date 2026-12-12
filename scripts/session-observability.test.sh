#!/usr/bin/env bash
# Regression checks for the session-observability capability
# (openspec/changes/session-observability).
#
# TASK-SOB-001/002: one fixture pane per classified state, including the
# `Auto-update failed` false-positive regression, and `session watch --once`.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-agents.sh"; use_agent_stubs

while IFS= read -r inherited; do
  case "$inherited" in
    NOGG_*|NOGGING_*|HERDR_*|TMUX|TMUX_*) unset "$inherited" ;;
  esac
done < <(compgen -e)

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
nogg="$here/nogg"

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }
classify() {
  # classify <adapter> <pane-text-stdin>
  PANE_TEXT="$(cat)" python3 - "$nogg" "$1" <<'PY'
import os, sys
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("sf_sob_classify", sys.argv[1]).load_module()
adapter = m.ADAPTERS[sys.argv[2]]
pane = os.environ["PANE_TEXT"]
print(m.classify(pane, adapter))
PY
}

# ===========================================================================
# claude adapter fixtures, one per state
# ===========================================================================
expect() { # expect <state> <description> <pane-text>
  got=$(printf '%b' "$3" | classify claude)
  [[ "$got" == "$1" ]] && ok "claude: $2 classifies $1" || bad "claude: $2: expected $1, got $got"
}
expect working "'esc to interrupt'" 'some output above\nesc to interrupt\n'
expect waiting_background "the Auto-update failed banner + background shells" \
  'Auto-update failed: no write permission to npm prefix\n3 shells still running\n'
expect unknown "the Auto-update failed banner alone" 'Auto-update failed: no write permission to npm prefix\n'
expect needs_input "a permission prompt" 'Do you want to proceed?\n❯ 1. Yes\n'
expect limit "the usage-limit banner" 'Claude usage limit reached. Your limit will reset at 3:30pm.\n'
border='────────────────────────────────────────'
composer="$border\n❯ \n$border\n  ⏵⏵ bypass permissions on (shift+tab to cycle)\n"
limit_line="  ⎿  You've hit your 5-hour limit · resets 3:10am (Europe/Berlin)\n     /upgrade or /usage-credits to finish what you’re working on.\n"
expect limit "the 5-hour limit line alone" "You've hit your 5-hour limit · resets 3:10am (Europe/Berlin)\n"
expect limit "the 5-hour limit line followed by the idle ❯ prompt" \
  "✻ Brewed for 2m 58s · done 1:44 AM\n\n❯ [nogg wake w-20261212T010004Z items=1 urgent=0]\n  next: ./scripts/nogg worktree rebase\n$limit_line\n$composer"
expect limit "a limit with an unsent instruction in the composer" "$limit_line\n$border\n❯ continue\n$border\n"
expect idle "a limit line older than a newer, finished turn" \
  "$limit_line\n❯ the usage limit has reset, continue\n\n● Continuing with the rebase.\n\n✻ Brewed for 12s · done 3:12 AM\n\n$composer"
expect working "a limit line older than a newer, running turn" \
  "$limit_line\n❯ continue\n✶ Drizzling… (esc to interrupt)\n$composer"
expect needs_input "a permission dialog over a diff that quotes the limit wording" \
  "● Update(scripts/session-observability.test.sh)\n  47 +expect limit \"You've hit your 5-hour limit · resets 3:10am (Europe/Berlin)\"\n  48 +  \"You've hit your weekly limit\"\nDo you want to make this edit?\n❯ 1. Yes\n  2. No\n"
scrolled="$limit_line"; for i in $(seq 1 14); do scrolled+="  newer output line $i\n"; done
expect idle "a limit line that scrolled past" "$scrolled$composer"
expect idle "a bare prompt" 'some prior output\n❯ \n'
expect awaiting_manual_approval "an idle pane in manual mode" 'some prior output\n⏸ manual mode on\n❯ \n'

# ===========================================================================
# TASK-SOB-002 CLI-level checks: a tmux + bd stub (same technique as
# scripts/session.test.sh), plus a `capture-pane` fixture file per session
# (`pane-<name>.txt`) this suite controls directly.
# ===========================================================================
work=$(mktemp -d)
repo_root="$(cd "$here/.." && pwd)"
trap 'rm -rf "$work"' EXIT
export HOME="$work/home"
mkdir -p "$HOME"

mkdir -p "$work/bin"
cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
if [[ "${1:-}" == "show" ]]; then
  id="${2:-}"
  for k in ${BD_KNOWN:-}; do
    if [[ "$k" == "$id" ]]; then printf '[{"id":"%s","title":"stub bead"}]\n' "$id"; exit 0; fi
  done
  echo '[]'; exit 1
fi
echo "stub bd: unexpected call in session-observability tests: $*" >&2
exit 1
STUB
chmod +x "$work/bin/bd"

cat >"$work/bin/tmux" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
[[ "${1:-}" == "-L" ]] && shift 2
cmd="${1:-}"; shift || true
d="${TMUX_STUB_DIR:?TMUX_STUB_DIR unset}"; mkdir -p "$d"
arg_after() { local flag="$1"; shift; while [[ $# -gt 0 ]]; do [[ "$1" == "$flag" ]] && { printf '%s' "$2"; return; }; shift; done; }
case "$cmd" in
  new-session)
    name="$(arg_after -s "$@")"; touch "$d/sess-$name" ;;
  has-session)
    name="$(arg_after -t "$@")"; [[ -f "$d/sess-$name" ]] ;;
  list-sessions)
    for f in "$d"/sess-*; do [[ -e "$f" ]] || continue; echo "${f##*/sess-}"; done ;;
  capture-pane)
    name="$(arg_after -t "$@")"
    cat "$d/pane-$name.txt" 2>/dev/null || true ;;
  kill-session)
    name="$(arg_after -t "$@")"; rm -f "$d/sess-$name" ;;
  *) : ;;
esac
STUB
chmod +x "$work/bin/tmux"

export PATH="$work/bin:$PATH"

make_obs_root() {
  local r="$1"
  mkdir -p "$r/.nogging/state" "$r/scripts"
  git init -q "$r"
  cp "$repo_root/scripts/session-launch" "$repo_root/scripts/session-log-writer" "$repo_root/scripts/openspec-sandbox" "$r/scripts/"
  copy_host_config "$repo_root/.nogging/config.json" "$r/.nogging/config.json"
  cp -r "$repo_root/.nogging/launch-profiles" "$r/.nogging/" 2>/dev/null || true
  cp -r "$repo_root/.nogging/launch-prompts" "$r/.nogging/" 2>/dev/null || true
}
sess_name() { ls "$1/.nogging/state/sessions" | grep '\.json$' | grep -v '\.settings\.json$' | sed 's/\.json$//'; }

# ===========================================================================
# SPEC-niec: a Claude limit's reset instant, from the hook's `rate_limit` turn
# error and from the screen, anchored to the error and the zone it names. The
# pane capture (tmux) and the clock are injected; each host zone gets a fresh store.
# ===========================================================================
for host_tz in UTC America/New_York; do
  root="$work/limit-${host_tz//\//-}"; make_obs_root "$root"
  out=$(NOGGING_ROOT="$root" TZ="$host_tz" python3 - "$nogg" <<'PY' 2>&1
import datetime as dt, json, os, sys
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("sf_sob_limit", sys.argv[1]).load_module()
panes = {}
m.session_pane_text = lambda name, escapes=False: panes.get(name, "")
m._herdr_status = lambda rec: None
LIMIT = "You've hit your 5-hour limit · resets 3:10am (Europe/Berlin)"
BERLIN_0310 = "2026-12-12T03:10:00+01:00"
composer = "─" * 40 + "\n❯ \n" + "─" * 40 + "\n  ⏵⏵ bypass permissions on (shift+tab to cycle)\n"
screen = ("✻ Brewed for 2m 58s · done 1:44 AM\n\n❯ [nogg wake w-1]\n  ⎿  " + LIMIT
          + "\n     /upgrade or /usage-credits to finish what you’re working on.\n\n" + composer)
failed = []
def detail(name, check, keep=True):
    d = m.classify_session_detail({"name": name, "agent": "claude"}, live={name},
                                  moment=dt.datetime.fromisoformat(check), keep=keep)
    return d["state"], d["source"], d["until"], d["at"]
def expect(desc, want, got):
    desc = f"TZ={os.environ['TZ']}: {desc}"
    print(("ok   - " if want == got else "FAIL - ") + desc + ("" if want == got else f": expected {want}, got {got}"))
    want == got or failed.append(desc)

with m.session_events_path("hook").open("w") as fh:
    for row in ({"event": "turn_start", "timestamp": "2026-12-12T01:00:06+00:00"},
                {"event": "turn_error", "error": "rate_limit", "excerpt": LIMIT,
                 "timestamp": "2026-12-12T01:00:07+00:00"}):
        fh.write(json.dumps({"schema": 2, "session": "hook", **row}) + "\n")
panes["hook"] = screen
for check in ("2026-12-12T01:05:00+00:00", "2026-12-12T02:11:00+00:00"):
    expect(f"hook rate_limit: a check at {check} keeps the reset at the error's 03:10 Berlin",
           ("limit", "event", BERLIN_0310, "2026-12-12T01:00:07+00:00"), detail("hook", check))

for name, pane in (("with-prompt", screen), ("alone", "  ⎿  " + LIMIT + "\n")):
    panes[name] = pane
    first = detail(name, "2026-12-12T01:00:30+00:00")
    expect(f"screen {name}: the first sighting anchors 03:10 Berlin",
           ("limit", "pane", BERLIN_0310, "2026-12-12T01:00:30+00:00"), first)
    for check in ("2026-12-12T02:05:00+00:00", "2026-12-12T02:11:00+00:00"):
        expect(f"screen {name}: a check at {check} keeps it", first, detail(name, check))
panes["alone"] += "\n" + composer
expect("screen alone: the composer drawn below it later keeps the first sighting",
       ("limit", "pane", BERLIN_0310, "2026-12-12T01:00:30+00:00"), detail("alone", "2026-12-12T02:12:00+00:00"))

panes["alone"] = "  ⎿  You've hit your 5-hour limit · resets\n  3:10am (Europe/Berlin)\n" + composer
expect("screen alone: re-wrapped at another width it keeps the first sighting",
       ("limit", "pane", BERLIN_0310, "2026-12-12T01:00:30+00:00"), detail("alone", "2026-12-12T02:20:00+00:00"))
panes["alone"] = "● Continuing.\n" + composer
detail("alone", "2026-12-12T05:00:00+00:00")
panes["alone"] = "  ⎿  " + LIMIT + "\n" + composer
expect("screen alone: the same limit after a screen without one is a new sighting",
       ("limit", "pane", "2026-12-14T03:10:00+01:00", "2026-12-14T01:00:00+00:00"), detail("alone", "2026-12-14T01:00:00+00:00"))

panes["read-only"] = "  ⎿  " + LIMIT + "\n" + composer
expect("a read-only check still reads the reset", ("limit", "pane", BERLIN_0310, "2026-12-12T01:00:30+00:00"),
       detail("read-only", "2026-12-12T01:00:30+00:00", keep=False))
expect("a read-only check writes no sighting", False, m._limit_sighting_path("read-only").exists())

panes["midnight"] = "  ⎿  You've hit your 5-hour limit · resets 12:20am (Europe/Berlin)\n" + composer
for check in ("2026-12-12T22:50:00+00:00", "2026-12-12T23:25:00+00:00"):
    expect(f"screen across midnight: a check at {check} keeps 00:20 Berlin the next day",
           ("limit", "pane", "2026-12-13T00:20:00+01:00", "2026-12-12T22:50:00+00:00"), detail("midnight", check))

panes["stale"] = "  ⎿  " + LIMIT + "\n❯ continue\n\n● Continuing.\n\n✻ Brewed for 12s · done 3:12 AM\n\n" + composer
expect("a stale limit line older than a newer turn is no limit and has no reset",
       ("idle", "pane", None, None), detail("stale", "2026-12-12T02:13:00+00:00"))
sys.exit(1 if failed else 0)
PY
  ) && rc=0 || rc=$?
  printf '%s\n' "$out"
  [[ $rc -eq 0 ]] || fail=1
done

# ===========================================================================
# SPEC-k3kx: a limit is resumed exactly once. The send proves the state, refuses a
# stopped or `done` session, and claims the durable per-limit marker every resumer
# (dispatch, `resume-when-ready`) shares. The pane, liveness and the send are injected.
# ===========================================================================
root="$work/resume-once"; make_obs_root "$root"
out=$(NOGGING_ROOT="$root" TZ=UTC python3 - "$nogg" <<'PY' 2>&1
import datetime as dt, json, sys, threading, time
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("sf_sob_resume", sys.argv[1]).load_module()
panes, live, sent = {}, set(), []
m.session_pane_text = lambda name, escapes=False: panes.get(name, "")
m.tmux_sessions = lambda: set(live)
m._herdr_status = lambda rec: None
failing = {}
def send(name, message, verify=False, hold_when_working=False):
    if name in failing:
        raise RuntimeError(failing.pop(name))
    time.sleep(0.05)   # a slow send widens any race between two resumers
    sent.append(name)
m.session_send = send
m.session_action = lambda name, action, *args, **kwargs: sent.append(f"{name}:{action}:{args[0] if args else ''}")
store = m.sessions_dir(); store.mkdir(parents=True, exist_ok=True)
composer = "─" * 40 + "\n❯ \n" + "─" * 40 + "\n"
LIMIT = "  ⎿  You've hit your 5-hour limit · resets 3:10am (Europe/Berlin)\n" + composer
def at(stamp): return dt.datetime.fromisoformat(stamp)
def session(name, state="running", events=(), pane=LIMIT):
    (store / f"{name}.json").write_text(json.dumps({"name": name, "bead_id": "SPEC-x", "role": "lead",
                                                    "agent": "claude", "state": state}))
    live.add(name)
    panes[name] = pane
    with m.session_events_path(name).open("w") as fh:
        for row in events:
            fh.write(json.dumps({"schema": 2, "session": name, **row}) + "\n")
def event(name, **row):
    with m.session_events_path(name).open("a") as fh:
        fh.write(json.dumps({"schema": 2, "session": name, **row}) + "\n")
def sighted(name, check):
    return m.classify_session_detail(m.load_session(name)[1], moment=at(check), keep=True)["at"]
failed = []
def expect(desc, want, got):
    print(("ok   - " if want == got else "FAIL - ") + desc + ("" if want == got else f": expected {want!r}, got {got!r}"))
    want == got or failed.append(desc)

HIT = "You've hit your 5-hour limit · resets 3:10am (Europe/Berlin)"
def limited(text=HIT, start="2026-12-12T01:00:06+00:00", error="2026-12-12T01:00:07+00:00"):
    return ({"event": "turn_start", "timestamp": start},
            {"event": "turn_error", "error": "rate_limit", "excerpt": text, "timestamp": error})

session("s-a", events=limited())
anchor = sighted("s-a", "2026-12-12T01:00:30+00:00")
expect("the hook's error anchors the limit", "2026-12-12T01:00:07+00:00", anchor)
action = {"type": "resume", "session": "s-a", "reason": "limit-over", "anchor": anchor, "key": f"s-a|resume|{anchor}"}
memory = {"sessions": {"s-a": {}}}
expect("dispatch resumes the limit after its reset",
       "done", m._dispatch_run(action, {}, memory, {}, at("2026-12-12T02:11:00+00:00")))
expect("the marker names the limit and the send", {"anchor": anchor, "sent_at": "2026-12-12T02:11:00+00:00"},
       json.loads(m._resume_marker_path("s-a").read_text()))
expect("resume-when-ready on the same stale screen sends nothing", "already resumed; nothing was sent",
       m.resume_step("s-a", moment=at("2026-12-12T02:12:00+00:00")))
expect("a second dispatch pass spends the action and sends nothing", "skipped: already resumed; nothing was sent",
       m._dispatch_run(action, {}, {"sessions": {"s-a": {}}}, {}, at("2026-12-12T02:13:00+00:00")))
for row in limited("You've hit your 5-hour limit · resets 7:30am (Europe/Berlin)",
                   "2026-12-12T02:21:05+00:00", "2026-12-12T02:21:10+00:00"):
    event("s-a", **row)
expect("a new limit after the resumed turn gets its own resume", "resumed",
       m.resume_step("s-a", "2026-12-12T02:21:10+00:00", moment=at("2026-12-12T06:31:00+00:00")))
expect("and only one", "already resumed; nothing was sent", m.resume_step("s-a", moment=at("2026-12-12T06:32:00+00:00")))
expect("two sends in all, one per limit", ["s-a", "s-a"], sent)

session("s-pane", events=())
sighted("s-pane", "2026-12-12T01:00:30+00:00")
expect("a screen-only limit is resumed", "resumed", m.resume_step("s-pane", moment=at("2026-12-12T02:11:00+00:00")))
panes["s-pane"] = "  ⎿  You've hit your 5-hour limit · resets\n" + composer
sighted("s-pane", "2026-12-12T02:14:00+00:00")
panes["s-pane"] = LIMIT
expect("a partial redraw re-anchored the old screen", "2026-12-12T02:14:00+00:00", sighted("s-pane", "2026-12-12T02:20:00+00:00"))
expect("the old screen seen anew is the old limit, its reset passed by the resume",
       "already resumed; nothing was sent", m.resume_step("s-pane", moment=at("2026-12-12T02:20:00+00:00")))
expect("one send to it", 1, sent.count("s-pane"))

session("s-b", events=limited())
results = []
racers = [threading.Thread(target=lambda: results.append(m.resume_step("s-b", moment=at("2026-12-12T02:11:00+00:00"))))
          for _ in range(2)]
for racer in racers: racer.start()
for racer in racers: racer.join()
expect("two resumers at once send once", ["already resumed; nothing was sent", "resumed"], sorted(results))
expect("the race sent one message", 1, sent.count("s-b"))

session("s-work", events=(*limited(), {"event": "turn_start", "timestamp": "2026-12-12T01:30:00+00:00"}),
        pane="  ⎿  " + HIT + "\n❯ go on\n✶ Working… (esc to interrupt)\n")
expect("a working session is held", "held: the session is working", m.resume_step("s-work", moment=at("2026-12-12T02:11:00+00:00")))
session("s-stop", state="stopped")
expect("a stopped session is refused", "the session is stopped; nothing was sent",
       m.resume_step("s-stop", moment=at("2026-12-12T02:11:00+00:00")))
session("s-done", events=({"event": "done", "excerpt": "PR #9 open", "timestamp": "2026-12-12T01:00:05+00:00"},
                          {"event": "turn_error", "error": "rate_limit", "excerpt": HIT, "timestamp": "2026-12-12T01:00:07+00:00"}))
expect("a session that signalled done is refused", "the session signalled done; nothing was sent",
       m.resume_step("s-done", moment=at("2026-12-12T02:11:00+00:00")))
expect("none of them got a resume or a marker", [False, False, False],
       [m._resume_marker_path(name).exists() for name in ("s-work", "s-stop", "s-done")])

session("s-fail", events=limited())
failing["s-fail"] = "s-fail: composer is other; nothing was typed or submitted"
try:
    m.resume_step("s-fail", moment=at("2026-12-12T02:11:00+00:00"))
    expect("a refused send raises", True, False)
except RuntimeError:
    expect("a send that submitted nothing gives its claim back", False, m._resume_marker_path("s-fail").exists())
expect("so a later resumer still answers the limit", "resumed", m.resume_step("s-fail", moment=at("2026-12-12T02:12:00+00:00")))
failing["s-fail"] = "verification failed after submit"
for row in limited("You've hit your 5-hour limit · resets 9:30am (Europe/Berlin)",
                   "2026-12-12T02:12:05+00:00", "2026-12-12T02:12:10+00:00"):
    event("s-fail", **row)
try:
    m.resume_step("s-fail", moment=at("2026-12-12T08:31:00+00:00"))
except RuntimeError:
    pass
expect("a send that may have landed keeps its claim", "already resumed; nothing was sent",
       m.resume_step("s-fail", moment=at("2026-12-12T08:32:00+00:00")))
sys.exit(1 if failed else 0)
PY
) && rc=0 || rc=$?
printf '%s\n' "$out"
[[ $rc -eq 0 ]] || fail=1

root="$work/watch-working"; make_obs_root "$root"
export NOGGING_ROOT="$root"
export TMUX_STUB_DIR="$work/watch-working-tmux"; mkdir -p "$TMUX_STUB_DIR"
export BD_KNOWN="SPEC-w01"
"$nogg" session launch --role lead --bead SPEC-w01 >"$work/launch.log" 2>&1 \
  || { cat "$work/launch.log"; exit 1; }
name="$(sess_name "$root")"
printf 'some prior output\nesc to interrupt\n' >"$TMUX_STUB_DIR/pane-$name.txt"
out_w=$(mktemp)
"$nogg" session watch "$name" --once --format jsonl >"$out_w" 2>&1
grep -qF '"event": "working"' "$out_w" \
  && ok "watch --once: a working pane emits a working event" \
  || { echo "FAIL - watch --once: expected a working event"; cat "$out_w"; fail=1; }
grep -qF "\"session\": \"$name\"" "$out_w" \
  && ok "watch --once: the event names the session" \
  || { echo "FAIL - watch --once: session name missing"; cat "$out_w"; fail=1; }

rm -f "$TMUX_STUB_DIR/sess-$name"
"$nogg" session watch "$name" --once --format jsonl >"$out_w" 2>&1
grep -qF '"event": "ended"' "$out_w" \
  && ok "watch --once: a gone tmux session reports ended" \
  || { echo "FAIL - watch --once: expected ended"; cat "$out_w"; fail=1; }
rm -f "$out_w"
unset NOGGING_ROOT

if [[ $fail -ne 0 ]]; then
  echo "session-observability: FAILED" >&2
  exit 1
fi
echo "session-observability: all checks passed"
