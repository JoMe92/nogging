#!/usr/bin/env bash
# TASK-HRF-003: doctor's two NOTE-only hygiene reports. A model table due for review
# (dates and the clock passed in), and top-level .nogging/state/ entries no Nogging
# command owns (a directory listing passed in), plus one real `doctor` run proving
# that nothing is deleted or rewritten. No network, no real agent.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo_root="$(cd "$here/.." && pwd)"
source "$here/lib/test-fixture-config.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

python3 - "$here/nogg" <<'PY'
import datetime as dt, sys
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("nogg_state_hygiene", sys.argv[1]).load_module()
fails = 0
def check(cond, msg):
    global fails
    print(("ok   - " if cond else "FAIL - ") + msg)
    if not cond: fails += 1

today = dt.date(2026, 12, 10)
note = m.model_review_note("2026-10-19", today)
check(note and "2026-10-19" in note and "52 days" in note and "planning session" in note, "An old table is noted")
check(m.model_review_note("2026-10-19", today, 60) is None, "A longer review age keeps it quiet")
check(m.model_review_note("2026-11-20", today) is None, "A recent table is quiet")
check(m.model_review_note("2026-10-29", today) is None, "A table exactly at the review age is quiet")
unknown = m.model_review_note("not a date", today)
check(unknown and "unknown" in unknown and "52 days" not in unknown, "An unparsable date is unknown, not due")
check(m.model_review_note(None, today) and "unknown" in m.model_review_note(None, today), "A missing date is unknown, not due")
check("42" in m.model_review_note("2026-01-01", today, 0), "A bad review age falls back to 42 days")

now = 1_800_000_000.0
day = 86400
note = m.unowned_state_note([("sessions", now), ("worktrees", now - 90 * day),
                             ("branches-before-cleanup-20261026.txt", now - 45 * day)], now)
check(note and "branches-before-cleanup-20261026.txt (45 days)" in note, "A leftover file is listed with its age")
check(note and "sessions" not in note and "worktrees" not in note, "Owned entries are not listed, whatever their age")
check(note and "failure-recovery.md" in note and "deletes nothing" in note, "The NOTE points to the manual cleanup")
check(m.unowned_state_note([("sessions", now), ("testing", now - 400 * day), ("loops.json", now)], now) is None,
      "A clean state directory is quiet")
check(m.unowned_state_note([("materialize-harness-refresh.json", now - 30 * day)], now) is None,
      "A materialize journal that `recover` consumes is owned")
check(all(n in m.OWNED_STATE_ENTRIES for n in (
    "sync-failure.json", "sync-failures.jsonl", "last-skip.json", "sync.pid", "pause.json",
    "acknowledged-discoveries.json", "sync-mapping-health.json", "last-success.json")),
      "The owned set holds the names the writers use")
many = m.unowned_state_note([(f"old-{i:02d}", now) for i in range(25)], now)
check(many and "25 top-level entries" in many and "and 5 more" in many, "A long list is capped")
sys.exit(1 if fails else 0)
PY

# One real doctor run: leftovers are named, and nothing is deleted or rewritten.
r="$work/repo"
mkdir -p "$r/.nogging/state/sessions" "$r/.nogging/state/worktrees"
git init -q "$r"
copy_host_config "$repo_root/.nogging/config.json" "$r/.nogging/config.json"
python3 - "$repo_root/.nogging/model-selection.json" "$r/.nogging/model-selection.json" <<'PY'
import json, sys
t = json.load(open(sys.argv[1])); t["researched_at"] = "2020-01-01"
open(sys.argv[2], "w").write(json.dumps(t, indent=2) + "\n")
PY
printf 'old\n' > "$r/.nogging/state/branches-before-cleanup-20261026.txt"
snap() { (cd "$r/.nogging" && find state model-selection.json config.json | sort | xargs -d '\n' stat -c '%n %s %Y' | md5sum); }
before=$(snap)
out="$work/doctor.out"
NOGGING_ROOT="$r" "$here/nogg" doctor >"$out" 2>&1 || true
after=$(snap)
fail=0
grep -q "^NOTE  state: .*branches-before-cleanup-20261026.txt" "$out" && echo "ok   - doctor lists the leftover" || { echo "FAIL - doctor lists the leftover"; fail=1; }
grep -q "^NOTE  model-selection: .*2020-01-01" "$out" && echo "ok   - doctor notes the old table" || { echo "FAIL - doctor notes the old table"; fail=1; }
if grep -E "^NOTE  state:" "$out" | grep -qE "sessions|worktrees"; then echo "FAIL - owned entries listed"; fail=1; else echo "ok   - doctor skips the owned entries"; fi
[[ "$before" == "$after" ]] && echo "ok   - nothing is deleted or rewritten" || { echo "FAIL - state changed"; fail=1; }
[[ -f "$r/.nogging/state/branches-before-cleanup-20261026.txt" ]] || { echo "FAIL - leftover gone"; fail=1; }
exit "$fail"
