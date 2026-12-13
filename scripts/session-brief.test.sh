#!/usr/bin/env bash
# TASK-ORF-005 (openspec/changes/repair-operator-workflows): compact, filterable session reads.
# Offline: tmux is a PATH stub whose live sessions are marker files; records, events and logs are seeded.
# Covered: ten live sessions among 300 records fit the brief budget; filters intersect; unflagged
# piped output keeps the historical table; --json parity and sanitising; log --tail/--since/--summary
# with an old signal, no event stream, an unreadable log, malformed events and unicode.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"

while IFS= read -r inherited; do
  case "$inherited" in
    NOG_*|NOGG_*|NOGGING_*|HERDR_*|TMUX|TMUX_*) unset "$inherited" ;;
  esac
done < <(compgen -e)

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$here/.." && pwd)"
nogg="$here/nogg"
work=$(mktemp -d); out=$(mktemp)
trap 'rm -f "$out"; rm -rf "${work:?}"' EXIT

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }
check() { if grep -qF -- "$2" "$out"; then ok "$1"; else bad "$1 (missing: $2)"; cat "$out"; fi; }
refute() { if grep -qF -- "$2" "$out"; then bad "$1 (present: $2)"; cat "$out"; else ok "$1"; fi; }
lines() { wc -l <"$out" | tr -d ' '; }
bytes() { wc -c <"$out" | tr -d ' '; }

mkdir -p "$work/bin"
cat >"$work/bin/tmux" <<'STUB'
#!/usr/bin/env bash
[[ "${1:-}" == "-L" ]] && shift 2
cmd="${1:-}"
d="${TMUX_STUB_DIR:?}"
case "$cmd" in
  list-sessions) for f in "$d"/sess-*; do [[ -e "$f" ]] || continue; echo "${f##*/sess-}"; done ;;
  has-session) shift; while [[ $# -gt 0 ]]; do [[ "$1" == -t ]] && n="$2"; shift; done; [[ -f "$d/sess-$n" ]] ;;
  *) : ;;
esac
STUB
chmod +x "$work/bin/tmux"
export PATH="$work/bin:$PATH"

root="$work/root"
mkdir -p "$root/.nogging/state/sessions" "$root/scripts" "$root/openspec"
git init -q "$root"
copy_host_config "$repo_root/.nogging/config.json" "$root/.nogging/config.json"
cp "$repo_root/scripts/session-launch" "$repo_root/scripts/session-log-writer" "$root/scripts/"
export NOGGING_ROOT="$root" TMUX_STUB_DIR="$work/tmux"; mkdir -p "$TMUX_STUB_DIR"
store="$root/.nogging/state/sessions"

# 300 records: 10 live (two roles, three Beads) and 290 stopped, failed or retired ones over weeks.
python3 - "$store" "$TMUX_STUB_DIR" <<'PY'
import json, sys
from datetime import datetime, timedelta, timezone
store, tmux = sys.argv[1:3]
now = datetime.now(timezone.utc)
def write(rec):
    json.dump(rec, open(f"{store}/{rec['name']}.json", "w"))
    open(f"{store}/{rec['name']}.log", "w").write("")
for i in range(10):
    role = "lead" if i % 2 == 0 else "specialist:backend-engineer"
    name = f"sf-{'lead' if i % 2 == 0 else 'spec'}-spec-live{i}-20261212t210412-6cb{i}"
    write({"name": name, "bead_id": f"SPEC-live{i % 3}", "role": role, "state": "running", "agent": "claude",
           "selection_tier": "standard", "started_at": (now - timedelta(minutes=5 + i)).isoformat(timespec="seconds"),
           "owner": "op", "working_dir": f"/work/{i}", "backend": "tmux", "command": ["claude", "--secret", "x"]})
    open(f"{tmux}/sess-{name}", "w").close()
for i in range(290):
    state = ("stopped", "failed", "retired")[i % 3]
    started = now - timedelta(days=1 + i // 8, minutes=i)
    write({"name": f"sf-lead-spec-old{i:03d}-20261101t000000-{i:04x}", "bead_id": f"SPEC-old{i % 40}", "role": "lead",
           "state": state, "agent": "codex" if i % 4 == 0 else "claude", "started_at": started.isoformat(timespec="seconds"),
           "ended_at": (started + timedelta(hours=1)).isoformat(timespec="seconds"), "owner": "op", "working_dir": "/work/old"})
PY
total=$(ls "$store"/*.json | wc -l | tr -d ' ')
[[ "$total" == 300 ]] && ok "fixture: 300 records" || bad "fixture: $total records"

# --- the brief running view -------------------------------------------------
"$nogg" session list --running --brief >"$out" 2>&1
[[ $(bytes) -lt 2048 ]] && ok "brief --running: ten live sessions in $(bytes) bytes (< 2 KiB)" || { bad "brief --running: $(bytes) bytes"; cat "$out"; }
[[ $(grep -c 'running' "$out") -eq 10 ]] && ok "brief --running: all ten live rows, none from history" || { bad "brief --running: row count"; cat "$out"; }
check "brief --running: role is preserved" "specialist:backend-engineer"
check "brief --running: tier is shown" "standard"
refute "brief --running: no historical row" "old0"

# --- filters intersect ------------------------------------------------------
"$nogg" session list --running --brief --role specialist >"$out" 2>&1
[[ $(grep -c 'running' "$out") -eq 5 ]] && ok "role filter: matches every specialist:<type>" || { bad "role filter"; cat "$out"; }
"$nogg" session list --brief --bead SPEC-live0 --role lead >"$out" 2>&1
check "bead+role: the lead of that Bead" "SPEC-live0"
refute "bead+role: no specialist row" "specialist:"
"$nogg" session list --bead SPEC-nothing >"$out" 2>&1
check "an unmatched filter says so" "no matching sessions"

# --- unflagged piped output stays the historical full table -----------------
"$nogg" session list >"$out" 2>&1
[[ $(grep -c '^sf-' "$out") -eq 300 ]] && ok "unflagged pipe: all 300 rows, as before" || bad "unflagged pipe: rows"
check "unflagged pipe: historical header" "NAME"
check "unflagged pipe: historical column" "MODEL_SOURCE"
"$nogg" session list --all >"$out" 2>&1
[[ $(grep -c '^sf-' "$out") -eq 300 ]] && ok "--all: the full history" || bad "--all: rows"
"$nogg" session list --running >"$out" 2>&1
[[ $(grep -c '^sf-' "$out") -eq 10 ]] && ok "--running (table): only the live rows" || bad "--running table rows"

# --- brief without --running caps the old rows and counts them --------------
"$nogg" session list --brief >"$out" 2>&1
[[ $(grep -c 'running' "$out") -eq 10 ]] && ok "brief: every active row stays" || bad "brief: active rows"
check "brief: omitted count is stated" "285 older session(s) not shown"
[[ $(lines) -lt 25 ]] && ok "brief: bounded ($(lines) lines)" || bad "brief: $(lines) lines"

# --- --json: complete, sanitised, in parity with the brief view --------------
"$nogg" session list --json >"$work/all.json" 2>"$out"
"$nogg" session list --running --json >"$work/running.json" 2>"$out"
python3 - "$work/all.json" "$work/running.json" "$work/names.txt" <<'PY' && ok "json: complete, stable and in parity with the filtered view" || bad "json parity"
import json, sys
allj, run = json.load(open(sys.argv[1])), json.load(open(sys.argv[2]))
assert allj["count"] == 300 == len(allj["sessions"]), allj["count"]
assert run["count"] == 10 and all(s["active"] for s in run["sessions"])
assert allj["sessions"] == sorted(allj["sessions"], key=lambda s: (s["started_at"] or "", s["name"]))
assert not any("command" in s for s in allj["sessions"]), "no command line in the JSON"
assert {"name", "bead_id", "role", "agent", "tier", "state", "age_seconds"} <= set(run["sessions"][0])
open(sys.argv[3], "w").write("\n".join(sorted(s["name"] for s in run["sessions"])) + "\n")
PY
"$nogg" session list --running --brief >"$out" 2>&1
if diff <(grep -o '^sf-[^ ]*' "$out" | sort) "$work/names.txt" >/dev/null; then ok "json/brief parity: same ten names"; else bad "json/brief parity"; fi

# --- a hostile record is sanitised and cannot break the view -------------------
python3 - "$store" <<'PY'
import json, sys
json.dump({"name": "sf-lead-evil", "bead_id": "SPEC-evil", "role": "lead", "state": "stopped", "owner": "x\x1b[31m token=hunter2hunter2",
           "started_at": "yesterday", "working_dir": "/w→café\x07"}, open(sys.argv[1] + "/sf-lead-evil.json", "w"))
PY
"$nogg" session list --bead SPEC-evil --json >"$out" 2>&1
refute "sanitised: no escape byte in JSON" $'\x1b'
refute "sanitised: no secret value in JSON" "hunter2hunter2"
check "sanitised: unreadable start is unknown, not invented" '"age_seconds": null'
"$nogg" session list --bead SPEC-evil --brief >"$out" 2>&1
check "brief: unknown age is labelled" "unknown"

# --- a session whose backend vanished is failed, not running -------------------
python3 - "$store" <<'PY'
import json, sys
json.dump({"name": "sf-lead-vanished", "bead_id": "SPEC-van", "role": "lead", "state": "running", "started_at": "2026-12-01T00:00:00+00:00"},
          open(sys.argv[1] + "/sf-lead-vanished.json", "w"))
PY
"$nogg" session list --bead SPEC-van --brief >"$out" 2>&1
check "reconciliation: a vanished session shows failed" "failed"
"$nogg" session list --running --brief >"$out" 2>&1
refute "reconciliation: and is not in the running view" "sf-lead-vanished"

# --- invalid input -----------------------------------------------------------
if "$nogg" session list --bogus >"$out" 2>&1; then bad "unknown list flag accepted"; else ok "unknown list flag refused"; fi

# --- session log -------------------------------------------------------------
live="$(ls "$store" | grep 'live0' | head -1 | sed 's/\.json$//')"
python3 - "$store/$live.log" <<'PY'
import sys
with open(sys.argv[1], "w", encoding="utf-8") as fh:
    fh.write("\x1b[38;5;216mGenerating\x1b[39m\x1b[24;1H\r\n")
    for i in range(1000):
        fh.write(f"2026-12-12T10:{i % 60:02d}:00Z line {i} café → API_TOKEN=supersecretvalue12345\n")
PY
"$nogg" session log "$live" --tail 3 >"$out" 2>&1
[[ $(grep -c '^2026' "$out") -eq 3 ]] && ok "log --tail 3: three lines" || { bad "log --tail"; cat "$out"; }
refute "log --tail: no escape byte" $'\x1b'
refute "log --tail: secret redacted" "supersecretvalue12345"
check "log --tail: unicode intact" "café"
check "log --tail: says it is partial" "last 3 of"
"$nogg" session log "$live" >"$out" 2>&1
check "log (plain): full output kept for existing users" "Generating"
"$nogg" session log "$live" --since 2030-01-01T00:00:00Z >"$out" 2>&1
check "log --since (future): empty but explicit" "(note:"
"$nogg" session log "$live" --since 2026-12-12T10:59:00Z --tail 2 >"$out" 2>&1
[[ $(grep -c '^2026' "$out") -le 2 ]] && ok "log --since + --tail: bounded" || bad "log --since + --tail"
if "$nogg" session log "$live" --tail 0 >"$out" 2>&1; then bad "--tail 0 accepted"; else ok "--tail 0 refused"; fi
if "$nogg" session log "$live" --tail 99999 >"$out" 2>&1; then bad "--tail 99999 accepted"; else ok "--tail over the cap refused"; fi
if "$nogg" session log "$live" --since yesterday >"$out" 2>&1; then bad "--since yesterday accepted"; else ok "--since needs an ISO time"; fi
if "$nogg" session log "$live" --follow --tail 3 >"$out" 2>&1; then bad "--follow with --tail accepted"; else ok "--follow with --tail refused"; fi

# summary: signal with age and PR, malformed lines skipped
python3 - "$store/$live.events.jsonl" <<'PY'
import json, sys
from datetime import datetime, timedelta, timezone
now = datetime.now(timezone.utc)
with open(sys.argv[1], "w", encoding="utf-8") as fh:
    fh.write("not json at all\n{\"event\": 7}\n")
    fh.write(json.dumps({"schema": 2, "timestamp": (now - timedelta(minutes=50)).isoformat(), "event": "turn_start", "source": "claude-hook"}) + "\n")
    fh.write(json.dumps({"schema": 2, "timestamp": (now - timedelta(minutes=30)).isoformat(), "event": "done", "source": "session-signal", "excerpt": "PR #77 open café"}) + "\n")
    fh.write(json.dumps({"schema": 2, "timestamp": (now - timedelta(minutes=2)).isoformat(), "event": "turn_end", "source": "claude-hook", "excerpt": "finished everything"}) + "\n")
PY
"$nogg" session log "$live" --summary >"$out" 2>&1
check "summary: last event with age" "last event: turn_end 2m ago"
check "summary: last signal with age and PR" "last signal: done 30m ago, #77"
check "summary: explicit that the signal is unverified" "not verified"
[[ $(bytes) -lt 600 ]] && ok "summary: short ($(bytes) bytes)" || bad "summary: $(bytes) bytes"

# an old signal is labelled; a session with no event stream says unknown
old="$(ls "$store" | grep 'old001' | head -1 | sed 's/\.json$//')"
python3 - "$store/$old.events.jsonl" <<'PY'
import json, sys
from datetime import datetime, timedelta, timezone
open(sys.argv[1], "w").write(json.dumps({"schema": 2, "timestamp": (datetime.now(timezone.utc) - timedelta(days=9)).isoformat(),
    "event": "blocked", "source": "session-signal", "excerpt": "needs a decision"}) + "\n")
PY
"$nogg" session log "$old" --summary >"$out" 2>&1
check "summary: an old signal is labelled" "blocked 9d ago (old)"
none="$(ls "$store" | grep 'old002' | head -1 | sed 's/\.json$//')"
"$nogg" session log "$none" --summary >"$out" 2>&1
check "summary: no event stream is unknown" "last event: unknown (no readable event stream)"
check "summary: and no completion is manufactured" "last signal: none recorded"

# an unreadable log does not fail the read (the log path is a directory)
rm -f "${store:?}/${none:?}.log"; mkdir "${store:?}/${none:?}.log"
"$nogg" session log "$none" --tail 5 >"$out" 2>&1 && ok "unreadable log: exits cleanly" || bad "unreadable log: failed"
check "unreadable log: stated" "log unreadable"
"$nogg" session log "$none" --summary >"$out" 2>&1 && ok "unreadable log: summary still answers" || bad "unreadable log: summary failed"

# a missing session is still refused; --follow is still offered
if "$nogg" session log no-such-session --summary >"$out" 2>&1; then bad "missing session accepted"; else check "missing session refused" "no managed session named"; fi
if "$nogg" session log --help 2>&1 | grep -qF -- "--follow"; then ok "legacy: --follow is still offered"; else bad "legacy: --follow"; fi

[[ $fail -eq 0 ]] && echo "session-brief: all checks passed" || { echo "session-brief: FAILED"; exit 1; }
