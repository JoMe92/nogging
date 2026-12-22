#!/usr/bin/env bash
# TASK-SWK-003 (openspec/changes/session-wake), slimmed by TASK-TSL-006: the completion
# check and the bounded stop guard on Claude and Codex, the cross-session stop refusal,
# Bead ownership refusals and the sandboxed launch refusal. Offline, no real agent.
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
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
export HOME="$work/home"; mkdir -p "$HOME"
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }
expect() { # expect <description> <expected> <actual>
  if [[ "$3" == "$2" ]]; then ok "$1"; else bad "$1 (expected: $2, got: $3)"; fi
}

root="$work/root"
mkdir -p "$root/.nogging/state/sessions" "$root/.nogging/state/worktrees" "$root/scripts"
copy_host_config "$repo_root/.nogging/config.json" "$root/.nogging/config.json"
export NOGGING_ROOT="$root"
upstream="$work/upstream.git"
git init -q --bare -b develop "$upstream"
git -C "$root" init -q -b develop
printf '.nogging/\nscripts/\n' > "$root/.gitignore"
git -C "$root" add .gitignore
git -C "$root" commit -qm init
git -C "$root" remote add origin "$upstream"
git -C "$root" push -q -u origin develop

sessions="$root/.nogging/state/sessions"
lead="$work/lead"
git -C "$root" worktree add -q -b feat/lead "$lead" develop
git -C "$lead" push -q -u origin feat/lead
write_record() { # write_record <name> <agent> [extra python dict items]
  python3 - "$sessions/$1.json" "$1" "$2" "$root" "${3:-}" <<'PY'
import json, sys
path, name, agent, root, extra = sys.argv[1:6]
record = {"name": name, "role": "lead", "agent": agent, "state": "running", "working_dir": root + "/../lead",
          "launch_prompt": "autonomous", "kickoff_sent_at": "2026-10-30T00:00:00Z"}
record.update(eval("{" + extra + "}"))
json.dump(record, open(path, "w"))
PY
}
stop() { # stop <name> <payload> [agent]: the hook's stdout
  printf '%s' "$2" | NOGG_SESSION_NAME="$1" NOGG_SESSION_AGENT="${3:-claude}" \
    "$nogg" session emit turn_end --guard ${3:+--runtime "$3"} 2>/dev/null || true
}
events() { # events <name>: the event names, comma separated
  python3 -c "
import json, sys, os
path = sys.argv[1]
rows = [json.loads(l) for l in open(path) if l.strip()] if os.path.exists(path) else []
print(','.join(r['event'] for r in rows))" "$sessions/$1.events.jsonl"
}
decision() { python3 -c "
import json, sys
text = sys.argv[1].strip()
print(json.loads(text).get('decision') if text else 'allow')" "$1"; }
reason() { python3 -c "import json, sys; print(json.loads(sys.argv[1])['reason'])" "$1"; }
append() { printf '{"event":"%s","timestamp":"2026-10-30T00:00:01Z"}\n' "$2" >> "$sessions/$1.events.jsonl"; }

# --- the hook, on Claude and Codex ----------------------------------------------
for agent in claude codex; do
  s="s-$agent"
  write_record "$s" "$agent"
  echo dirty > "$lead/dirty.txt"
  out=$(stop "$s" '{"stop_hook_active":false,"last_assistant_message":"AGENT-TEXT-MARKER"}' "$agent")
  expect "$agent: a dirty tree blocks the stop" block "$(decision "$out")"
  text=$(reason "$out")
  [[ "$text" == *"You are ending your turn with: uncommitted changes"* ]] \
    && ok "$agent: the fixed message names the gap" || bad "$agent: message: $text"
  [[ "$text" == *'./scripts/nogg session signal blocked "<why>"'* ]] \
    && ok "$agent: the message offers the blocked signal" || bad "$agent: message: $text"
  [[ "$text" != *"AGENT-TEXT-MARKER"* ]] && ok "$agent: no agent text reaches the message" || bad "$agent: echoed agent text"
  expect "$agent: a continued stop records guard_continue, not turn_end" guard_continue "$(events "$s")"

  out=$(stop "$s" '{"stop_hook_active":true}' "$agent")
  expect "$agent: stop_hook_active always allows the stop" allow "$(decision "$out")"
  expect "$agent: the allowed stop records turn_end" guard_continue,turn_end "$(events "$s")"
  rm "$lead/dirty.txt"

  out=$(stop "$s" '{"stop_hook_active":false}' "$agent")
  [[ "$(reason "$out")" == *"no completion signal"* ]] && ok "$agent: a missing signal is a gap" \
    || bad "$agent: no-signal not reported: $out"

  NOGG_SESSION_NAME="$s" NOGG_SESSION_AGENT="$agent" "$nogg" session signal done "PR 1 open" >/dev/null
  echo dirty > "$lead/dirty.txt"
  out=$(stop "$s" '{"stop_hook_active":false}' "$agent")
  expect "$agent: a signal in this turn allows a dirty stop" allow "$(decision "$out")"
  rm "$lead/dirty.txt"
done

# The bound: a continued stop is never continued twice.
write_record s-twice claude
echo dirty > "$lead/dirty.txt"
expect "the first stop is continued" block "$(decision "$(stop s-twice '{"stop_hook_active":false}' claude)")"
expect "guard_continue bounds a sequence even if a hook lies about it" allow \
  "$(decision "$(stop s-twice '{"stop_hook_active":false}' claude)")"
rm "$lead/dirty.txt"

# --- which checkout: the Bead's worktree, not the launch directory ---------------
wt="$work/wt"
git -C "$root" worktree add -q -b feat/x "$wt" develop
printf '{"bead_id":"SPEC-abc","branch":"feat/x","kind":"implementation","path":"%s","state":"allocated"}\n' "$wt" \
  > "$root/.nogging/state/worktrees/implementation--spec-abc.json"
write_record s-wt claude '"bead_id": "SPEC-abc"'
append s-wt turn_start
check() { # check <name> [flags]: completion-check's stdout, and $check_rc
  check_rc=0
  check_out=$(NOGG_SESSION_NAME="$1" NOGG_SESSION_AGENT=claude "$nogg" session completion-check --json) || check_rc=$?
}
gaps() { python3 -c "import json, sys; print(','.join(json.loads(sys.argv[1])['gaps']))" "$check_out"; }
echo work > "$wt/file.txt"
check s-wt
expect "completion-check reads the Bead's worktree" dirty,unpushed,no-signal "$(gaps)"
expect "completion-check exits 1 on gaps" 1 "$check_rc"
git -C "$wt" add file.txt; git -C "$wt" commit -qm work
check s-wt
expect "committed work on a branch tracking nothing new is unpushed" unpushed,no-signal "$(gaps)"
git -C "$wt" push -q origin feat/x
check s-wt
expect "a pushed branch is no gap even without -u" no-signal "$(gaps)"
echo more > "$wt/more.txt"; git -C "$wt" add more.txt; git -C "$wt" commit -qm more
check s-wt
expect "commits ahead of the pushed branch are unpushed" unpushed,no-signal "$(gaps)"
git -C "$wt" push -q origin feat/x
NOGG_SESSION_NAME=s-wt NOGG_SESSION_AGENT=claude "$nogg" session signal done "PR 2 open" >/dev/null
check s-wt
expect "a finished Lead has no gaps" "" "$(gaps)"
expect "completion-check exits 0 without gaps" 0 "$check_rc"
text=$(NOGG_SESSION_NAME=s-wt NOGG_SESSION_AGENT=claude "$nogg" session completion-check)
[[ "$text" == *"no gaps"* ]] && ok "completion-check reads as text" || bad "text: $text"

# --- TASK-LCF-002 (SPEC-p8wi): a rebased branch pushed under a second name -----------
# The allocation tracks origin/develop; the rebase leaves origin/feat/nav stale.
rb="$work/rb"
git -C "$root" worktree add -q --track -b feat/nav "$rb" origin/develop
printf '{"bead_id":"SPEC-p8wi","branch":"feat/nav","kind":"implementation","path":"%s","state":"allocated"}\n' "$rb" \
  > "$root/.nogging/state/worktrees/implementation--spec-p8wi.json"
write_record s-rb claude '"bead_id": "SPEC-p8wi", "started_at": "2026-10-30T00:00:00Z"'
append s-rb turn_start
echo one > "$rb/nav.txt"; git -C "$rb" add nav.txt; git -C "$rb" commit -qm "feat: nav [SPEC-p8wi]"
git -C "$rb" push -q origin feat/nav
NOGG_SESSION_NAME=s-rb NOGG_SESSION_AGENT=claude "$nogg" session signal done "PR #600 open" >/dev/null
check s-rb
expect "the original same-name push is delivered" "" "$(gaps)"
git -C "$rb" reset -q --hard origin/develop
echo two > "$rb/nav.txt"; git -C "$rb" add nav.txt; git -C "$rb" commit -qm "feat: nav, rebased [SPEC-p8wi]"
check s-rb
expect "a rebase that is not pushed is unpushed" unpushed "$(gaps)"
git -C "$rb" push -q origin HEAD:feat/nav-v2
check s-rb
expect "a second name tracking nothing proves nothing locally" unpushed "$(gaps)"
NOGG_SESSION_NAME=s-rb NOGG_SESSION_AGENT=claude "$nogg" session signal done \
  "PR #602 open, CI green (supersedes #600)" >/dev/null
check s-rb
expect "two explicit reports without a verified observation keep the gap" unpushed "$(gaps)"
observe() { # observe <pr> <age seconds> [state] [head]: a cached replacement observation
  python3 - "$sessions/s-rb.checks.json" "$1" "$2" "${3:-OPEN}" "${4:-$(git -C "$rb" rev-parse HEAD)}" <<'PY'
import json, sys
from datetime import datetime, timedelta, timezone
path, pr, age, state, head = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4], sys.argv[5]
at = (datetime.now(timezone.utc) - timedelta(seconds=age)).replace(microsecond=0).isoformat()
json.dump({"observation": {"observed_at": at, "branch": "feat/nav", "candidate": pr, "status": "passing",
                           "pr_number": pr, "pr_state": state, "head_sha": head, "fingerprint": "f" * 16,
                           "delivery": {"pr": pr, "head": head}}}, open(path, "w"))
PY
}
observe 602 30
check s-rb
expect "a fresh verified replacement on this head removes the false gap" "" "$(gaps)"
append s-rb turn_end; append s-rb turn_start
out=$(stop s-rb '{"stop_hook_active":false}' claude)
[[ "$(reason "$out")" != *"unpushed commits"* && "$(reason "$out")" == *"no completion signal"* ]] \
  && ok "the stop guard reuses the cached verification and keeps the turn's own gap" || bad "guard: $out"
observe 602 7200
check s-rb
expect "an aged observation proves nothing" unpushed,no-signal "$(gaps)"
observe 602 7200 MERGED
check s-rb
expect "a merged replacement on this head stays final" no-signal "$(gaps)"
observe 603 30
check s-rb
expect "a verification of another pull request does not count" unpushed,no-signal "$(gaps)"
observe 602 30 CLOSED
check s-rb
expect "a closed replacement proves nothing" unpushed,no-signal "$(gaps)"
observe 602 30 OPEN "$(git -C "$rb" rev-parse HEAD~1)"
check s-rb
expect "a verification of another head proves nothing" unpushed,no-signal "$(gaps)"
observe 602 30
NOGG_SESSION_NAME=s-rb NOGG_SESSION_AGENT=claude "$nogg" session signal blocked "review needs a decision" >/dev/null
check s-rb
expect "a later explicit blocker keeps the real state visible" unpushed "$(gaps)"
NOGG_SESSION_NAME=s-rb NOGG_SESSION_AGENT=claude "$nogg" session signal done "PR #602 open" >/dev/null
echo dirt > "$rb/dirt.txt"
check s-rb
expect "a dirty tree is never lost to a verification" dirty,unpushed "$(gaps)"
rm "$rb/dirt.txt"; rm "$sessions/s-rb.checks.json"
# The live cases (#602/#600, #615/#606, #616/#609): `git push -u origin HEAD:<name>-v2`.
git -C "$rb" branch -q -u origin/feat/nav-v2
check s-rb
expect "a configured feature branch at exactly HEAD is delivered" "" "$(gaps)"
python3 - "$nogg" "$sessions/s-rb.json" <<'PY' || bad "the delivery branch is the configured feature branch"
import json, sys
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("nogg_facts", sys.argv[1]).load_module()
facts = m.session_git_facts(json.load(open(sys.argv[2])))
assert facts == {"dirty": False, "upstream": True, "ahead": 0, "branch": "feat/nav-v2"}, facts
PY
echo three > "$rb/later.txt"; git -C "$rb" add later.txt; git -C "$rb" commit -qm "fix: later [SPEC-p8wi]"
check s-rb
expect "a later local commit is unpushed again" unpushed "$(gaps)"
git -C "$rb" reset -q --hard HEAD~1
git -C "$rb" branch -q -u origin/develop
check s-rb
expect "a branch tracking origin/develop again is insufficient proof" unpushed "$(gaps)"

# --- from a linked worktree: NOGGING_ROOT is unset in a real session, so the script's
#     own copy resolves ROOT to the worktree, whose store is empty ---------------------
mkdir -p "$wt/scripts/lib" "$wt/.nogging"
cp "$nogg" "$here/nogg_usage.py" "$wt/scripts/"; cp "$here"/lib/session_*.py "$here/lib/pull_request.py" "$wt/scripts/lib/"
cp "$root/.nogging/config.json" "$wt/.nogging/config.json"
write_record s-linked claude '"bead_id": "SPEC-abc"'
append s-linked turn_start
rm "$wt/more.txt" 2>/dev/null || true
env -u NOGGING_ROOT NOGG_SESSION_NAME=s-linked NOGG_SESSION_AGENT=claude \
  "$wt/scripts/nogg" session signal blocked "needs an operator" >/dev/null
# Only a session's own record resolves through the canonical store: every backend,
# lock and liveness path around load_session reads the checkout's own store.
out=$(env -u NOGGING_ROOT NOGG_SESSION_NAME=s-linked NOGG_SESSION_AGENT=claude \
  "$wt/scripts/nogg" session stop s-wt --reason "from a worktree" 2>&1) && rc=0 || rc=$?
expect "a worktree cannot stop another session it cannot see the backend of" 1 "$rc"
[[ "$out" == *"no managed session"* ]] && ok "another session stays out of reach, as before" || bad "stop: $out"
expect "that session's record is untouched" running \
  "$(python3 -c "import json, sys; print(json.load(open(sys.argv[1]))['state'])" "$sessions/s-wt.json")"

# --- a sandboxed launch refuses before any side effect ----------------------------
mkdir -p "$root/.nogging"
cp -r "$repo_root/.nogging/launch-profiles" "$root/.nogging/launch-profiles"
cp -r "$repo_root/.nogging/launch-prompts" "$root/.nogging/launch-prompts"
if [[ $(id -u) -eq 0 ]]; then
  ok "launch refusal skipped (root ignores file modes)"
else
  # Set and then restored, never dropped: a dropped cache location would fall through to the operator's.
  saved_cache=${XDG_CACHE_HOME-}
  export XDG_CACHE_HOME="$work/cache"
  usage_dir="$XDG_CACHE_HOME/nogging/usage/reservations"
  mkdir -p "$usage_dir"; chmod 555 "$usage_dir"
  before=$(ls -A "$sessions" | sort)
  rc=0; out=$("$nogg" session launch --role lead --bead SPEC-abc --agent claude --full-access 2>&1) || rc=$?
  chmod 755 "$usage_dir"
  expect "a launch that cannot write its state is refused" 1 "$rc"
  [[ "$out" == *"this session cannot launch child sessions"* ]] && ok "the refusal is named" || bad "refusal: $out"
  [[ "$out" == *"$usage_dir"* ]] && ok "the refusal names the path" || bad "refusal: $out"
  [[ "$out" == *"signal blocked and let the orchestrator do it"* ]] && ok "the refusal says what to do" || bad "refusal: $out"
  [[ "$out" != *"Errno"* ]] && ok "no raw filesystem error reaches the caller" || bad "raw error: $out"
  expect "the refusal leaves no session, record or log" "$before" "$(ls -A "$sessions" | sort)"
  if [[ -n $saved_cache ]]; then export XDG_CACHE_HOME=$saved_cache; else export XDG_CACHE_HOME="$work/xdg-cache"; fi
fi
# --- session capabilities, derived from what launch resolves ------------------------
caps() { "$nogg" session capabilities --json "$@"; }
answer() { python3 -c "import json, sys; print(json.loads(sys.argv[1])['capabilities'][sys.argv[2]]['answer'])" "$1" "$2"; }

trusted=$(caps --agent codex --profile trusted)
expect "codex trusted: the sandbox cannot write the usage ledger" no "$(answer "$trusted" launch_child_sessions)"
restricted=$(caps --agent codex --profile restricted)
expect "codex restricted: no push" no "$(answer "$restricted" push)"
claude_trusted=$(caps --agent claude --profile trusted)
expect "claude trusted: launches children" yes "$(answer "$claude_trusted" launch_child_sessions)"
claude_restricted=$(caps --agent claude --profile restricted)
expect "claude restricted: the profile denies push" no "$(answer "$claude_restricted" push)"
# Pi (pi-harness-parity TASK-PIH-001): the answers follow the authority, name the
# control that enforces each, and say that Pi has no OS isolation.
mkdir -p "$root/.pi/extensions" "$root/.nogging/launch-profiles"
cp "$repo_root/.pi/extensions/nogging-guard.ts" "$root/.pi/extensions/"
cp "$repo_root/.nogging/launch-profiles/"*.pi.toml "$root/.nogging/launch-profiles/"
field() { python3 -c "import json, sys; print(json.loads(sys.argv[1])['capabilities'][sys.argv[2]][sys.argv[3]])" "$1" "$2" "$3"; }
pi_restricted=$(caps --agent pi --profile restricted)
expect "Capabilities tell the truth: restricted Pi does not push" no "$(answer "$pi_restricted" push)"
expect "Capabilities tell the truth: restricted Pi opens no pull request" no "$(answer "$pi_restricted" open_pull_request)"
expect "The enforcing control is named: the guard denies the push" guard "$(field "$pi_restricted" push enforced_by)"
expect "The enforcing control is named: the guard denies the pull request" guard "$(field "$pi_restricted" open_pull_request enforced_by)"
[[ "$(field "$pi_restricted" push reason)" == *guard* && "$(field "$pi_restricted" reach_dolt reason)" == *"remote sync"* ]] \
  && ok "restricted Pi: the reasons name the guard and the denied remote sync" || bad "restricted Pi reasons: $pi_restricted"
python3 -c "import json, sys; assert json.loads(sys.argv[1])['os_isolation'].startswith('none')" "$pi_restricted" \
  && ok "The enforcing control is named: the output states that Pi has no OS isolation" || bad "no isolation statement: $pi_restricted"
pi_trusted=$(caps --agent pi --profile trusted)
expect "Trusted capabilities are unchanged: push" yes "$(answer "$pi_trusted" push)"
expect "Trusted capabilities are unchanged: open pull request" yes "$(answer "$pi_trusted" open_pull_request)"
# The version-2 contract (pi-primary-runtime TASK-PPR-001, design Decisions 2 and 3):
# every answer names its control, isolation is `yes` only behind an OS boundary,
# and the version-1 keys stay.
python3 - "$claude_restricted" "$claude_trusted" "$restricted" "$trusted" "$pi_restricted" "$pi_trusted" <<'V2' \
  && ok "Every answer names what enforces it: Claude, Codex and Pi, restricted and trusted" || bad "capability contract v2"
import json, sys
names = ("claude/restricted", "claude/trusted", "codex/restricted", "codex/trusted", "pi/restricted", "pi/trusted")
docs = dict(zip(names, (json.loads(text) for text in sys.argv[1:])))
v1 = ("launch_child_sessions", "reach_dolt", "push", "open_pull_request", "rebase_without_operator",
      "in_process_specialists")
for name, doc in docs.items():
    agent, profile = name.split("/")
    assert doc["schema_version"] == 2, name
    assert doc["agent"] == agent and doc["profile"] == profile, name
    assert set(v1) < set(doc["capabilities"]), f"{name}: a version-1 answer is gone"
    for key, row in doc["capabilities"].items():
        assert {"answer", "reason", "enforced_by"} <= set(row), f"{name} {key}: {row}"
        assert row["answer"] in ("yes", "no", "unknown"), f"{name} {key}"
        assert row["enforced_by"] in ("profile", "sandbox", "guard", "launch", "none"), f"{name} {key}"
    authority = doc["effective_authority"]
    assert authority["profile"] == profile and authority["read_only"] is False, f"{name}: {authority}"
    assert (authority["command_floor"], authority["openspec_fence"]) == ("on", "on"), f"{name}: {authority}"
    assert ("authority" in authority) == (agent == "pi"), f"{name}: {authority}"
    # Isolation is never claimed without an OS boundary.
    isolation = doc["capabilities"]["isolation"]
    expected = ("yes", "sandbox") if agent == "codex" else ("no", "none")
    assert (isolation["answer"], isolation["enforced_by"]) == expected, f"{name}: {isolation}"
    assert isolation["limited_by"] and set(isolation["limited_by"]) <= {"profile", "sandbox", "guard", "launch"}
assert docs["pi/restricted"]["capabilities"]["push"]["enforced_by"] == "guard"
assert docs["claude/restricted"]["capabilities"]["push"]["enforced_by"] == "profile"
assert docs["codex/restricted"]["capabilities"]["push"]["enforced_by"] == "sandbox"
assert "guard" in docs["pi/restricted"]["capabilities"]["isolation"]["limited_by"]
assert docs["pi/trusted"]["effective_authority"]["authority"] == "trusted"
assert docs["pi/restricted"]["os_isolation"].startswith("none"), "the version-1 Pi key stays"
assert "os_isolation" not in docs["claude/trusted"]
V2
agy=$(caps --agent antigravity --profile restricted)
python3 - "$agy" <<'AGY' && ok "Antigravity's answers stay unknown, as derived before" || bad "antigravity capabilities: $agy"
import json, sys
doc = json.loads(sys.argv[1])
assert doc["schema_version"] == 2
assert {row["answer"] for row in doc["capabilities"].values()} == {"unknown"}, doc
assert {row["enforced_by"] for row in doc["capabilities"].values()} == {"none"}, doc
AGY
# A danger-full-access Codex profile has no OS boundary, so it claims none; and a
# Lead cannot launch under it at all (dual-runtime-orchestrator Decision 3), so
# every answer is `no`, enforced by the launch, as the launch itself decides.
printf 'sandbox = "danger-full-access"\nask_for_approval = "never"\nnetwork_access = true\n' >"$work/open.codex.toml"
open_codex=$(caps --agent codex --profile "$work/open.codex.toml")
expect "Codex without a sandbox claims no isolation" no "$(field "$open_codex" isolation answer)"
python3 - "$open_codex" <<'HOST' && ok "a host-access Codex profile answers as the refused Lead launch it is" || bad "host-access capabilities: $open_codex"
import json, sys
doc = json.loads(sys.argv[1])
rows = doc["capabilities"].values()
assert {row["answer"] for row in rows} == {"no"} and {row["enforced_by"] for row in rows} == {"launch"}, doc
assert all("a Lead launch under this profile is refused" in row["reason"] for row in rows), doc
assert doc["capabilities"]["isolation"]["limited_by"] == ["launch"], doc
authority = doc["effective_authority"]
assert authority["launch"] == "refused" and "only --role orchestrator" in authority["refusal"], authority
HOST
for profile in restricted trusted; do
  [[ "$(field "$(caps --agent codex --profile "$profile")" push enforced_by)" != launch ]] \
    && ok "codex/$profile stays a launchable Lead profile" || bad "codex/$profile reported refused"
done
# The launch and `session capabilities` share one floor-and-fence rule.
python3 - "$nogg" <<'FENCE' && ok "only an orchestrator profile lifts the floor or the fence" || bad "launch_floor_and_fence"
import sys
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("sf_floor_fence", sys.argv[1]).load_module()
lifted = {"nogging_floor": False, "nogging_openspec_readonly": False}
assert m.launch_floor_and_fence("orchestrator", lifted) == (True, False)
assert m.launch_floor_and_fence("lead", lifted) == (False, True)
assert m.launch_floor_and_fence("specialist:architect", lifted) == (False, True)
assert m.launch_floor_and_fence("planning", None) == (False, False)
assert m.launch_floor_and_fence("orchestrator", None) == (False, True)
FENCE
# The authority a Pi spec resolves to, in process: a marked spec decides, an
# unmarked one is trusted only as the stock trusted.pi.toml, an unknown value is refused.
mkdir -p "$work/elsewhere"
printf 'authority = "trusted"\n' >"$work/custom.pi.toml"
printf 'model = "x"\n' >"$work/plain.pi.toml"
printf 'model = "x"\n' >"$work/elsewhere/trusted.pi.toml"
printf 'authority = "root"\n' >"$work/bad.pi.toml"
NOGGING_ROOT="$root" python3 - "$nogg" "$work" "$root" <<'AUTH' && ok "a Pi spec's authority: marked decides, unmarked fails closed, unknown refused" || bad "Pi spec authority"
import sys
from pathlib import Path
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("sf_pi_authority", sys.argv[1]).load_module()
work, root = Path(sys.argv[2]), Path(sys.argv[3])
authority = lambda p: m.pi_launch_authority(p, m.load_pi_spec(p))
assert authority(work / "custom.pi.toml") == "trusted"
assert authority(work / "plain.pi.toml") == "restricted"
assert authority(work / "elsewhere/trusted.pi.toml") == "restricted", "a trusted.pi.toml outside the profile directory"
stock = root / ".nogging/launch-profiles/trusted.pi.toml"
assert m.pi_launch_authority(stock, {}) == "trusted", "the stock trusted spec without a key"
try:
    m.load_pi_spec(work / "bad.pi.toml")
    raise SystemExit("an unknown authority was accepted")
except RuntimeError as exc:
    assert "authority" in str(exc), exc
AUTH

# The launch snapshot: cleanup deletes only the directory beside the record
# file, never a path the (agent-writable) record names; failures leave no
# partial directory and never crash cleanup.
NOGGING_ROOT="$root" python3 - "$nogg" "$work/snap" "$repo_root" <<'SNAP' && ok "the Pi launch snapshot is removed from beside its record only, and its failures are contained" || bad "Pi snapshot cleanup"
import contextlib, io, os, sys
from pathlib import Path
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("sf_pi_snapshot", sys.argv[1]).load_module()
base, repo = Path(sys.argv[2]), Path(sys.argv[3])
sdir, victim = base / "sessions", base / "openspec"
sdir.mkdir(parents=True); victim.mkdir(); (victim / "spec.md").write_text("keep")
record = sdir / "lead-pi.json"
hashes = m.pi_extension_snapshot(repo, sdir / "lead-pi.pi-extensions")
assert set(hashes) == {"nogging-guard.ts", "nogging-lifecycle.ts", "nogging-context.ts", "nogging-beads.ts",
    "nogging-specialists.ts",
    *(f"roster/{t}.md" for t in m.PI_ROSTER_TYPES), "specialist-layer/hook",
    *(f"specialist-layer/{src}" for src in set(m.PI_SPECIALIST_SHIMS.values()))}, hashes
# A record that names another directory steers nothing.
rec = {"agent": "pi", "pi_extension_snapshot": {"path": str(victim)}}
m.remove_pi_extension_snapshot(record, rec)
assert (victim / "spec.md").read_text() == "keep", "the named directory was deleted"
assert not (sdir / "lead-pi.pi-extensions").exists(), "the 0700/0400 snapshot was not removed"
assert rec.get("pi_extension_snapshot_removed_at")
# A symlink where the snapshot should be is never followed.
(sdir / "lead-ln.pi-extensions").symlink_to(victim)
m.remove_pi_extension_snapshot(sdir / "lead-ln.json", {"agent": "pi"})
assert (victim / "spec.md").exists() and (sdir / "lead-ln.pi-extensions").is_symlink()
# A snapshot that cannot be removed gives a NOTE, not a crash.
stuck = sdir / "lead-stuck.pi-extensions"
m.pi_extension_snapshot(repo, stuck)
os.chmod(stuck, 0o500)
out = io.StringIO()
with contextlib.redirect_stdout(out):
    m.remove_pi_extension_snapshot(sdir / "lead-stuck.json", {"agent": "pi"})
os.chmod(stuck, 0o700)
assert "NOTE: could not remove the Pi extension snapshot" in out.getvalue(), out.getvalue()
# A copy that fails part-way leaves no directory, and the error is a refusal.
src = base / "src"; (src / ".pi/extensions").mkdir(parents=True)
(src / ".pi/extensions/nogging-guard.ts").write_text("guard")
(src / ".pi/extensions/nogging-lifecycle.ts").write_text("lifecycle")
os.chmod(src / ".pi/extensions/nogging-lifecycle.ts", 0o000)
try:
    m.pi_extension_snapshot(src, sdir / "lead-half.pi-extensions")
    raise SystemExit("an unreadable extension was copied")
except RuntimeError as exc:
    assert "launch refused" in str(exc), exc
finally:
    os.chmod(src / ".pi/extensions/nogging-lifecycle.ts", 0o600)
assert not (sdir / "lead-half.pi-extensions").exists(), "a partial snapshot was left"
try:
    m.pi_extension_snapshot(repo, base / "missing-parent/x.pi-extensions")
    raise SystemExit("a snapshot under a missing directory was accepted")
except RuntimeError as exc:
    assert "launch refused" in str(exc), exc
SNAP
text=$("$nogg" session capabilities --agent pi --profile restricted)
[[ "$text" == *"(enforced by: guard)"* && "$text" == *"os_isolation"*"none"* ]] \
  && ok "the text output names the enforcing control and the missing isolation" || bad "text capabilities: $text"
python3 - "$nogg" <<'NOTES' && ok "the launch notice for a restricted Pi promises no approval prompts" || bad "Pi launch notice"
import sys
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("sf_pi_notes", sys.argv[1]).load_module()
notes = " ".join(m.session_launch_notes("lead", "pi", "restricted"))
assert "no approval prompts" in notes and "committed, unpushed branch" in notes and "no OS isolation" in notes, notes
assert "attach to approve" not in notes and "stops at approval prompts" not in notes, notes
assert not m.session_launch_notes("lead", "pi", "trusted"), "trusted Pi gets no restricted notice"
assert "only the read, grep, find and ls tools" in " ".join(m.session_launch_notes("loop", "pi", "restricted"))
assert m.session_launch_notes("lead", "pi", "custom", pi_authority="restricted"), "the resolved authority decides"
NOTES

# --- SPEC-eeuv: a Lead never adopts a live Lead's Bead ------------------------------
python3 - "$nogg" <<'PY' && ok "recover marks an owned Bead, and stays loud unless its Lead is proven working" || bad "recover owners"
import os, sys
from importlib.machinery import SourceFileLoader
from unittest.mock import MagicMock, patch
m = SourceFileLoader("sf_swk003d", sys.argv[1]).load_module()
issues = [{"id": bead, "status": "in_progress", "labels": []} for bead in ("SPEC-live", "SPEC-gone")]
commits = {bead: ("a" * 40, f"feat: x [{bead}]", 1) for bead in ("SPEC-live", "SPEC-gone")}
LEAD = {"name": "sf-other", "bead_id": "SPEC-live", "state": "running", "role": "lead"}

def scan(records=None, alive=("sf-other",), own=None, signal=None, unknown=()):
    env = {"NOGG_SESSION_NAME": own} if own else {}
    records = [("p", LEAD)] if records is None else records
    with patch.object(m, "beads", return_value=issues), \
         patch.object(m, "commit_tokens_with_subject", return_value=commits), \
         patch.object(m, "branch_commit_tokens", return_value=set(commits)), \
         patch.object(m, "session_liveness", return_value=(set(alive), set(unknown))), \
         patch.object(m.signals_module(), "current_signal", return_value=signal), \
         patch.object(m, "session_records", return_value=records), patch.dict(os.environ, env):
        sections, attention = m.recover_scan()
    return "\n".join(line for _, lines in sections for line in lines), attention

text, attention = scan()
assert "owned by session sf-other: do not adopt it" in text, text
assert "LIMBO SPEC-live" not in attention and "resumable SPEC-live" not in attention, attention
assert "LIMBO SPEC-gone" in attention and "resumable SPEC-gone" in attention, attention
text, attention = scan(alive=())
assert "do not adopt" not in text and "may still be running" not in text, "a Lead proven dead holds nothing"
assert "LIMBO SPEC-live" in attention, "its replacement sees an ordinary interrupted run"
text, attention = scan(alive=(), unknown=("sf-other",))
assert "may still be running" in text and "session reap" in text, text
assert "do not adopt it" not in text and "LIMBO SPEC-live" in attention, "unknown liveness stays loud"
text, attention = scan(signal={"event": "blocked"})
assert "do not adopt it" in text and "LIMBO SPEC-live" in attention, "a blocked Lead needs a person"
_, attention = scan(own="sf-other")
assert "LIMBO SPEC-live" in attention, "a session's own Bead keeps its classification"
text, attention = scan(records=[("p", dict(LEAD, role="specialist:code-reviewer"))])
assert "do not adopt it" not in text and "LIMBO SPEC-live" in attention, "a specialist owns nothing"
text, attention = scan(records=[("p", dict(LEAD, state="failed"))])
assert "do not adopt it" not in text, "an ended Lead owns nothing"
with patch.object(m, "session_records", side_effect=RuntimeError("boom")):
    assert m.bead_owners() == {}, "an unreadable store owns nothing"

# A Lead a kickoff authorized for its change also holds the Bead it moved on to.
mapped = [{"id": bead, "status": status, "labels": [f"openspec:change:{change}", "openspec:task:TASK-X-001"]}
          for bead, status, change in (("SPEC-next", "in_progress", "c1"), ("SPEC-done", "closed", "c1"),
                                       ("SPEC-else", "in_progress", "c2"), ("SPEC-mine", "in_progress", "c1"))]
WIDE = dict(LEAD, authorized_change="c1")
def owned(records=(("p", WIDE),), alive=("sf-other",), unknown=(), own=None, signal=None, issues=None):
    env = {"NOGG_SESSION_NAME": own or "sf-outsider"}
    listing = {"return_value": mapped} if issues is None else {"side_effect": issues}
    with patch.object(m, "beads", **listing), \
         patch.object(m, "session_liveness", return_value=(set(alive), set(unknown))), \
         patch.object(m.signals_module(), "current_signal", return_value=signal), \
         patch.object(m, "session_records", return_value=list(records)), patch.dict(os.environ, env):
        return m.bead_owners()
holder = owned()
assert set(holder) == {"SPEC-live", "SPEC-next", "SPEC-mine"}, holder
assert "sf-other" in holder["SPEC-next"][0], holder
assert owned(alive=()) == {}, "a dead Lead holds nothing of its change"
assert set(owned(records=(("p", LEAD),))) == {"SPEC-live"}, "no kickoff scope, only the launch Bead"
assert set(owned(signal={"event": "done"})) == {"SPEC-live"}, "a finished Lead keeps only its launch Bead"
assert owned(alive=(), unknown=("sf-other",))["SPEC-next"][1] is False, "unknown liveness stays loud"
assert owned(signal={"event": "blocked"})["SPEC-next"][1] is False, "a blocked Lead stays loud"
direct = ("r", {"name": "sf-direct", "bead_id": "SPEC-next", "state": "running", "role": "lead"})
direct_owner = owned(records=(("p", WIDE), direct), alive=("sf-other", "sf-direct"))["SPEC-next"]
assert "sf-direct" in direct_owner[0], "the Lead launched for a Bead outranks the change's holder"
sibling = ("q", {"name": "sf-me", "bead_id": "SPEC-mine", "state": "running", "role": "lead"})
assert "SPEC-mine" not in owned(records=(("p", WIDE), sibling), alive=("sf-other", "sf-me"), own="sf-me"), \
    "a caller's own Bead stays its own"
assert set(owned(own="sf-other")) == set(), "a change's holder is free to move on to its next Bead"
failed = owned(issues=RuntimeError("bd down"))
assert set(failed) == {"SPEC-live"}, "a failed Beads read keeps the launch Beads"

# A live owner's Bead cannot get a second worktree; its owner can, and an
# unreadable store refuses rather than reads as free.
def allocate(bead, own="sf-outsider", records=(("p", WIDE),), listing=None):
    env = {"NOGG_SESSION_NAME": own}
    w = m.worktree_module_cli()
    with patch.object(w, "claimed_bead"), patch.object(m, "beads", **(listing or {"return_value": mapped})), \
         patch.object(m, "session_liveness", return_value=({"sf-other"}, set())), \
         patch.object(m.signals_module(), "current_signal", return_value=None), \
         patch.object(m, "session_records", return_value=list(records)), \
         patch.object(m, "branch_exists", return_value=True), patch.object(m, "worktree_record_path", create=True), \
         patch.object(w, "require_writable_allocation"), patch.object(w, "reservation_lock"), \
         patch.object(m, "write_worktree_record") as wrote, patch.dict(os.environ, env):
        try:
            m.implementation_worktree(bead, "fix/adopted", "/nonexistent/spec-eeuv-probe")
        except RuntimeError as exc:
            assert not wrote.called, "a refusal writes nothing"
            return str(exc)
    raise AssertionError("allocation went on past its guards")
assert "refused: SPEC-live owned by session sf-other" in allocate("SPEC-live"), allocate("SPEC-live")
assert "refused: SPEC-next owned by session sf-other" in allocate("SPEC-next"), allocate("SPEC-next")
assert "branch already exists" in allocate("SPEC-next", own="sf-other"), "the holder passes the guard"
assert "branch already exists" in allocate("SPEC-else"), "another change is not held"
assert "bd down" in allocate("SPEC-else", listing={"side_effect": RuntimeError("bd down")}), "the gate fails closed"

# A failed tmux query proves nothing, for the caller that asks to know.
broken = MagicMock()
broken.live.side_effect = RuntimeError("no server")
record = {"name": "sf-other", "backend": "tmux"}
with patch.object(m, "session_backend", return_value=broken):
    assert m.session_liveness([record]) == (set(), set()), "the established rule stands"
    assert m.session_liveness([record], strict=True) == (set(), {"sf-other"})
PY

[[ $fail -eq 0 ]] && echo "all session-guard checks passed" || { echo "session-guard: checks failed" >&2; exit 1; }
