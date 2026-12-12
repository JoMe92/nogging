#!/usr/bin/env bash
# TASK-SWK-006 (openspec/changes/session-wake): one Lead from kickoff to merged, through
# the real CLI with an injected clock. The fixture config sets no `enabled` key, so it runs
# on the default. Offline: a stub orchestrator and stub agents on a private socket, stub gh, stub bd.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-agents.sh"; use_agent_stubs

while IFS= read -r inherited; do
  case "$inherited" in
    NOGG_*|NOGGING_*|HERDR_*|TMUX|TMUX_*|GIT_*) unset "$inherited" ;;
  esac
done < <(compgen -e)

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$here/.." && pwd)"
nogg="$here/nogg"
work=$(mktemp -d); trap 'rm -rf "${work:?}"' EXIT

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }
expect() { # expect <description> <expected> <actual>
  if [[ "$3" == "$2" ]]; then ok "$1"; else bad "$1 (expected: $2, got: $3)"; fi
}
has() { case "$3" in *"$2"*) ok "$1" ;; *) bad "$1 (no '$2' in: $3)" ;; esac; }

if ! command -v tmux >/dev/null; then
  ok "session-wake-integration skipped (tmux unavailable)"
  exit 0
fi

export HOME="$work/home"; mkdir -p "$HOME"
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
# A socket path must stay under 108 bytes, whatever TMPDIR is.
export TMUX_TMPDIR; TMUX_TMPDIR=$(mktemp -d /tmp/nogg-swk006.XXXXXX)
export NOGG_TEST_ARGS_DIR="$work/args"; mkdir -p "$NOGG_TEST_ARGS_DIR"
sock="nogg-swk006-$$"
trap 'tmux -L "$sock" kill-server 2>/dev/null || true; rm -rf "${work:?}" "${TMUX_TMPDIR:?}"' EXIT
root="$work/root"
sessions="$root/.nogging/state/sessions"
queue_file="$root/.nogging/state/dispatch/queue.json"
orch="nogg-orchestrator-root"
mkdir -p "$sessions" "$root/.nogging/state/worktrees" "$root/scripts" "$root/openspec/changes/demo" "$work/bin"
copy_host_config "$repo_root/.nogging/config.json" "$root/.nogging/config.json"
ln -s "$here/lib" "$root/scripts/lib"
export NOGGING_ROOT="$root"
python3 - "$root/.nogging/config.json" "$sock" <<'PY'
import json, sys
path, sock = sys.argv[1:3]
config = json.load(open(path))
config.update(session_tmux_socket=sock, session_backend="tmux", session_dispatch={"retire_merged": True})
config["usage_gate"] = {"enabled": False}
json.dump(config, open(path, "w"), indent=2)
PY
cat >"$root/openspec/changes/demo/tasks.md" <<'MD'
# Tasks

- [ ] TASK-DEMO-1 [routine] [~10 loc] One.
- [ ] TASK-DEMO-2 [routine] [~10 loc] Two.
- [ ] TASK-DEMO-3 [routine] [~10 loc] Three.
MD
echo '# Demo' >"$root/openspec/changes/demo/proposal.md"
git init -q --bare -b develop "$work/upstream.git"
git -C "$root" init -q -b develop
printf '.nogging/\nscripts/\n' >"$root/.gitignore"
git -C "$root" add .gitignore openspec; git -C "$root" commit -qm init
git -C "$root" remote add origin "$work/upstream.git"; git -C "$root" push -q -u origin develop

printf '#!/bin/sh\ncat "%s/gh.json"\n' "$work" >"$work/bin/gh"
printf '#!/bin/sh\ncat "%s/bd.json"\n' "$work" >"$work/bin/bd"
chmod +x "$work/bin/gh" "$work/bin/bd"; export PATH="$work/bin:$PATH"
echo '[]' >"$work/gh.json"

cat >"$work/runtime.py" <<'PY'
import sys
rule = "─" * 80
def paint():
    print(rule + "\n❯ \n" + rule + "\n   ⏵⏵ bypass permissions on", flush=True)
print("stub agent started", flush=True)
paint()
for line in sys.stdin:
    with open(sys.argv[1], "a") as inbox:
        inbox.write(line)
    paint()
PY
# The real command line with both clocks of scripts/nogg moved on by <offset> seconds.
cat >"$work/at.py" <<'PY'
import datetime as real_datetime, sys, time as real_time, types
from importlib.machinery import SourceFileLoader
offset, script = float(sys.argv[1]), sys.argv[2]
m = SourceFileLoader("nogg_at", script).load_module()
class Clock(real_datetime.datetime):
    @classmethod
    def now(cls, tz=None):
        return real_datetime.datetime.now(tz) + real_datetime.timedelta(seconds=offset)
m.dt = types.SimpleNamespace(**{key: getattr(real_datetime, key) for key in dir(real_datetime) if not key.startswith("__")})
m.dt.datetime = Clock
m.time = types.SimpleNamespace(**{key: getattr(real_time, key) for key in dir(real_time) if not key.startswith("__")})
m.time.time = lambda: real_time.time() + offset
sys.argv = [script, *sys.argv[3:]]
m.main()
PY
clock=0
at() { python3 "$work/at.py" "$clock" "$nogg" "$@"; }
pass() { clock=$((clock + $1)); at session dispatch --once; } # pass <seconds later>
lines() { [[ -f "$work/$1.inbox" ]] && { grep -c "$2" "$work/$1.inbox" || true; } || echo 0; }
until_lines() { for _ in $(seq 1 50); do [[ "$(lines "$1" "$2")" == "$3" ]] && return 0; sleep 0.1; done; return 0; }
until_prompt() { for _ in $(seq 1 50); do tmux -L "$sock" capture-pane -p -t "$1" | grep -q '❯' && return 0; sleep 0.1; done; return 1; }
items() { python3 -c "import json,sys; print(','.join(sorted(i['kind'] for i in json.load(open(sys.argv[1])).get('items') or [])))" "$queue_file"; }
live() { tmux -L "$sock" has-session -t "=$1" 2>/dev/null && echo live || echo gone; }
beads() { # beads <id:status> ...: the whole Bead list, each mapped to the demo task of its number
  python3 - "$work/bd.json" "$@" <<'PY'
import json, sys
rows = []
for pair in sys.argv[2:]:
    bead, status = pair.split(":")
    rows.append({"id": bead, "status": status, "labels": ["openspec:change:demo", f"openspec:task:TASK-DEMO-{bead[1:]}"]})
json.dump(rows, open(sys.argv[1], "w"))
PY
  clock=$((clock + 301)) # past the Bead cache of a pass
}
pull_request() { # pull_request <lead> <OPEN|MERGED> <check conclusion or pending>: what gh reports for its head
  python3 - "$work/gh.json" "$(git -C "$work/$1" rev-parse HEAD)" "$2" "$3" <<'PY'
import json, sys
path, head, state, outcome = sys.argv[1:5]
check = {"name": "unit", "workflowName": "ci", "detailsUrl": "https://ci.invalid/" + head[:8],
         "status": "IN_PROGRESS" if outcome == "pending" else "COMPLETED"}
if outcome != "pending":
    check["conclusion"] = outcome
json.dump([{"number": 7, "url": "https://github.invalid/pull/7", "state": state, "headRefOid": head,
            "statusCheckRollup": [check], "mergeable": "MERGEABLE", "additions": 1, "deletions": 0}], open(path, "w"))
PY
}
start() { # start <name> <role> <bead> [agent]: a live, kicked-off session with a record and no hook
  local name=$1 role=$2 bead=$3 agent=${4:-claude} tree="$work/$1"
  git -C "$root" worktree add -q -b "feat/$name" "$tree" develop
  git -C "$tree" push -q -u origin "feat/$name"
  python3 - "$sessions/$name.json" "$name" "$role" "$bead" "$root" "$tree" "$agent" <<'PY'
import json, sys
path, name, role, bead, root, tree, agent = sys.argv[1:8]
record = {"name": name, "role": role, "agent": agent, "state": "running", "working_dir": root,
          "launch_prompt": "autonomous", "kickoff_sent_at": "2026-10-30T00:00:00+00:00",
          "started_at": "2026-10-30T00:00:00+00:00", "log_path": root + "/" + name + ".log"}
if bead:
    record["bead_id"] = bead
    json.dump({"bead_id": bead, "path": tree},
              open(root + "/.nogging/state/worktrees/implementation--" + bead.lower() + ".json", "w"))
json.dump(record, open(path, "w"))
PY
  tmux -L "$sock" new-session -d -s "$name" -x 100 -y 12 "python3 $work/runtime.py $work/$name.inbox"
  until_prompt "$name" || bad "fixture: $name never painted a prompt"
}
save_work() { git -C "$work/$1" add -A; git -C "$work/$1" commit -qm "${2:-work}"; git -C "$work/$1" push -q; }
wakes() { lines "$orch" '^\[nogg wake '; }

start "$orch" orchestrator ""
printf '{"event": "turn_end", "timestamp": "%s"}\n' "$(date -u +%Y-%m-%dT%H:%M:%S+00:00)" >"$sessions/$orch.events.jsonl"

# --- a Lead from kickoff to merged ---------------------------------------------------
beads B1:in_progress
start lead-1 lead B1
echo wip >"$work/lead-1/wip.txt"
pass 0 >/dev/null
expect "life: the first pass only starts the settle" "0" "$(lines lead-1 .)"
pass 90 >/dev/null
until_lines lead-1 . 1
has "life: an idle Lead with work is nudged, on the default" "uncommitted changes" "$(cat "$work/lead-1.inbox")"

save_work lead-1
pass 90 >/dev/null
until_lines lead-1 'no pull request' 1
sleep 0.3
expect "life: a clean Lead with no pull request is told to open one" "1" "$(lines lead-1 'no pull request')"

pull_request lead-1 OPEN pending
NOGG_SESSION_NAME=lead-1 at session signal done "PR #7 open" >/dev/null
before=$(lines lead-1 .)
pass 180 >/dev/null; pass 180 >/dev/null
expect "life: pending CI sends nothing" "$before" "$(lines lead-1 .)"
expect "life: and wakes nobody" "0" "$(wakes)"

pull_request lead-1 OPEN FAILURE
pass 180 >/dev/null
until_lines lead-1 'CI is failing on PR #7: unit' 1
expect "life: red CI nudges with the check name" "1" "$(lines lead-1 'CI is failing on PR #7: unit')"

git -C "$work/lead-1" commit -q --allow-empty -m fix; git -C "$work/lead-1" push -q
pull_request lead-1 OPEN SUCCESS
NOGG_SESSION_NAME=lead-1 at session signal done "PR #7 green" >/dev/null
pass 180 >/dev/null
expect "life: green CI queues a decision" "ready_for_review" "$(items)"
expect "life: which waits out its calm" "0" "$(wakes)"
pass 400 >/dev/null
until_lines "$orch" '^\[nogg wake ' 1
expect "life: one digest reaches the orchestrator" "1" "$(wakes)"
has "life: it names the item" "review B1 lead-1 PR #7" "$(cat "$work/$orch.inbox")"
expect "life: the queue is empty" "" "$(items)"

pull_request lead-1 MERGED SUCCESS
beads B1:closed
pass 400 >/dev/null
expect "life: a merged, closed and clean Lead is retired" "gone" "$(live lead-1)"
grep -q '"action": "retire"' "$root/.nogging/state/dispatch/dispatch.jsonl" && ok "life: the retirement is audited" || bad "life: no audit row"
pass 400 >/dev/null
expect "life: a pass after it changes nothing" "1" "$(wakes)"

# --- explicit blockers through turns, holds, restarts and stops (TASK-REB-001) ---------
# Every pass is a fresh process: a restart between passes is the normal case here.
event() { # event <session> <turn_start|turn_end> <source>: one lifecycle line at the injected clock
  python3 - "$sessions/$1.events.jsonl" "$1" "$2" "$3" "$clock" <<'PY'
import datetime, json, sys
path, name, kind, source, offset = sys.argv[1:6]
moment = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(seconds=float(offset))
with open(path, "a") as stream:
    stream.write(json.dumps({"schema": 2, "timestamp": moment.replace(microsecond=0).isoformat(), "session": name,
                             "event": kind, "source": source, "excerpt": "done, handing back"}) + "\n")
PY
}
signal() { NOGG_SESSION_NAME=$1 at session signal "$2" "$3" >/dev/null; }
blockers() { python3 -c "import json,sys; q=json.load(open(sys.argv[1])); print(','.join(sorted(i['session']+('~h' if i.get('historical') else '') for i in q.get('items') or [] if i.get('kind')=='blocked')))" "$queue_file"; }
secret="ghp_$(printf 'Zz9%.0s' 1 2 3 4 5 6 7 8 9 10 11 12)"
beads B1:closed B2:in_progress B3:in_progress B4:in_progress
start lead-c lead B2 claude
start lead-x lead B3 codex
start lead-p lead B4 pi
for pair in lead-c:claude-hook lead-x:codex-hook lead-p:pi-extension; do event "${pair%%:*}" turn_end "${pair#*:}"; done
pass 90 >/dev/null
event "$orch" turn_start claude-hook                     # the orchestrator is busy
signal lead-c blocked "needs a decision on the schema token=$secret"
signal lead-x blocked "rebase refused on develop"
signal lead-p blocked "Pi blocker: ops@example.com must approve"
for pair in lead-c:claude-hook lead-x:codex-hook lead-p:pi-extension; do event "${pair%%:*}" turn_start "${pair#*:}"; done
sent() { echo $(( $(lines lead-c .) + $(lines lead-x .) + $(lines lead-p .) )); }
before=$(sent)
pass 30 >/dev/null
expect "blockers: a fresh signal waits out the settle" "" "$(blockers)"
pass 40 >/dev/null
expect "blockers: a follow-up turn does not lose any runtime's blocker" "lead-c,lead-p,lead-x" "$(blockers)"
pass 120 >/dev/null; pass 120 >/dev/null
expect "blockers: a busy orchestrator and two restarts keep them" "lead-c,lead-p,lead-x" "$(blockers)"
expect "blockers: and wake nobody while it works" "1" "$(wakes)"
if grep -q "$secret" "$queue_file"; then bad "blockers: the queue holds no secret"; else ok "blockers: the queue holds no secret"; fi
event "$orch" turn_end claude-hook
pass 60 >/dev/null
until_lines "$orch" '^\[nogg wake ' 2
expect "blockers: one digest carries all three" "2" "$(wakes)"
has "blockers: with each reason" "rebase refused on develop" "$(cat "$work/$orch.inbox")"
if grep -q -e "$secret" -e "ops@example.com" "$work/$orch.inbox"; then bad "blockers: the digest is redacted"; else ok "blockers: the digest is redacted"; fi
expect "blockers: delivered, none is pending" "" "$(blockers)"
expect "blockers: no working Lead was sent anything" "$before" "$(sent)"
git -C "$work/lead-c" commit -q --allow-empty -m "new head"; git -C "$work/lead-c" push -q
pass 400 >/dev/null; pass 400 >/dev/null
expect "blockers: a new head and later passes repeat nothing" "2|" "$(wakes)|$(blockers)"

event "$orch" turn_start claude-hook
signal lead-p blocked "Pi blocker: still waiting on the approval"
pass 90 >/dev/null
expect "blockers: a new blocker after delivery is a new report" "lead-p" "$(blockers)"
at session stop lead-p >/dev/null 2>&1 || true
signal lead-x done "rebase resolved, nothing to merge"
pass 90 >/dev/null
expect "blockers: a stop keeps the report, as historical" "lead-p~h" "$(blockers)"
expect "blockers: the stopped Lead is no target" "gone" "$(live lead-p)"
event "$orch" turn_end claude-hook
pass 60 >/dev/null
until_lines "$orch" '^\[nogg wake ' 3
has "blockers: the stopped Lead's report goes out, marked historical" "historical blocked B4 lead-p" "$(cat "$work/$orch.inbox")"
pass 400 >/dev/null
expect "blockers: and only once" "3|" "$(wakes)|$(blockers)"

# --- why each item left the queue (TASK-REB-002) ----------------------------------------
audit="$root/.nogging/state/dispatch/dispatch.jsonl"
cleared() { # cleared <session> <kind>: the reasons of its cleared item rows, in order
  python3 - "$audit" "$1" "$2" <<'PY'
import json, sys
path, session, kind = sys.argv[1:4]
rows = [json.loads(line) for line in open(path)]
print("|".join(row["reason"] for row in rows if row.get("action") == "item" and row.get("outcome") == "cleared"
               and row.get("session") == session and row.get("kind") == kind))
PY
}
expect "audit: a delivered review cleared by the merge" \
  "cleared after verified delivery: its condition is no longer reported" "$(cleared lead-1 ready_for_review)"
expect "audit: a delivered blocker the same Lead answered" \
  "cleared after verified delivery: the same session signalled done" "$(cleared lead-x blocked)"
expect "audit: a delivered blocker its next one replaced, then the stopped Lead's last one" \
  "cleared after verified delivery: a later blocked signal of the same session replaced it|cleared after verified delivery: its session is no longer tracked" \
  "$(cleared lead-p blocked)"
grep -q '"reason": "a verified send carried these items"' "$audit" && ok "audit: a verified wake says so" \
  || bad "audit: no reason on the verified wake"

at pause --days 1 >/dev/null
signal lead-c blocked "schema question again token=$secret"
pass 90 >/dev/null; pass 60 >/dev/null
expect "audit: a pause holds a new blocker" "lead-c" "$(blockers)"
signal lead-c done "schema settled with ops@example.com"
pass 90 >/dev/null
expect "audit: the same Lead answers it before any send" "" "$(blockers)"
expect "audit: which says it was never delivered, after the delivered one it replaced" \
  "cleared after verified delivery: a later blocked signal of the same session replaced it|removed before verified delivery: the same session signalled done" \
  "$(cleared lead-c blocked)"
at resume >/dev/null
inbox=$(at session inbox --json)
summary=$(python3 -c "import json,sys; print([i['reason'] for i in json.load(sys.stdin)['pending'] if i['kind']=='resumed'][0])" <<<"$inbox")
# How many rows the pause saw depends on wall-clock passes; the cleared blocker is one of them.
if [[ "$summary" =~ [1-9][0-9]*\ item\(s\)\ seen,\ [1-9][0-9]*\ cleared\ on\ their\ own ]]; then
  ok "audit: the pause summary still counts the cleared rows"
else
  bad "audit: the pause summary still counts the cleared rows (got: $summary)"
fi
has "audit: the inbox JSON shows the fixed reason" "removed before verified delivery: the same session signalled done" "$inbox"
if grep -q -e "$secret" -e "ops@example.com" -e "schema question again" -e "needs a decision on the schema" "$audit"; then
  bad "audit: no worker text reaches the audit"
else
  ok "audit: no worker text reaches the audit"
fi

# --- an explicit final report without a pull request (TASK-REB-004, Decision 7) ------------
# A Pi-shaped Lead signals `done` with a result, then works again and is stopped before the
# busy orchestrator is idle. The report survives that, goes out once, and plain text makes none.
beads B1:closed B2:in_progress B3:in_progress B4:in_progress B5:in_progress
echo '[]' >"$work/gh.json"                                   # no pull request for any branch
start lead-d lead B5 pi
sent_before=$(wakes)
event lead-d turn_end pi-extension
pass 90 >/dev/null
event "$orch" turn_start claude-hook
event lead-d turn_end pi-extension                       # plain lifecycle text that says done: no report
pass 90 >/dev/null
expect "report: lifecycle text alone queues nothing" "" "$(items)"
signal lead-d done "result: audit written, see log lead-d token=$secret ops@example.com"
pass 90 >/dev/null
expect "report: an explicit done without a PR queues one report" "done_no_pr" "$(items)"
event lead-d turn_start pi-extension
pass 120 >/dev/null
expect "report: a later turn keeps it" "done_no_pr" "$(items)"
at session stop lead-d >/dev/null 2>&1 || true
pass 400 >/dev/null; pass 400 >/dev/null
expect "report: a stop and restarts keep it, unsent while the orchestrator works" "done_no_pr|$sent_before" "$(items)|$(wakes)"
if grep -q -e "$secret" -e "ops@example.com" "$queue_file"; then bad "report: the queue holds no secret"; else ok "report: the queue holds no secret"; fi
event "$orch" turn_end claude-hook
pass 60 >/dev/null
until_lines "$orch" '^\[nogg wake ' $((sent_before + 1))
expect "report: delivered in one digest to the idle orchestrator" "$((sent_before + 1))|" "$(wakes)|$(items)"
has "report: with its kind and session" "lead-d" "$(tail -n 20 "$work/$orch.inbox")"
if grep -q -e "$secret" -e "ops@example.com" "$work/$orch.inbox"; then bad "report: the digest is redacted"; else ok "report: the digest is redacted"; fi
pass 400 >/dev/null; pass 400 >/dev/null
expect "report: delivered once, not repeated" "$((sent_before + 1))|" "$(wakes)|$(items)"

[[ $fail -eq 0 ]] || { echo "session-wake-integration: checks failed" >&2; exit 1; }
echo "session-wake-integration: ok"
