#!/usr/bin/env bash
# TASK-NCW-020: hand one approved revision to the formal planner exactly once.
# Small: scripts/lib/planner_transfer_test.py, run here, because scripts/test discovers only
# *.test.sh files; console/test/planner-transfer.test.js runs in scripts/console.test.sh, which globs
# every Console test, so it is not run again here. Medium: `nogg ticket transfer` in a
# temporary repository with a stateful stub `bd` on PATH and a stub `scripts/nogg` standing in for
# the planner's `session launch|kickoff`; the real scripts/nogg runs with NOGGING_ROOT pointing at
# it. A double submission, a lost answer and its retry, and another planner holding the planning
# lock leave one ticket and launch at most one planner; an existing target gets the brief as one
# comment, and the brief never appears in any argument vector. Offline: no agent, Dolt, tmux or network.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/.." && pwd)"
source "$here/lib/test-env.sh"

PYTHONDONTWRITEBYTECODE=1 python3 "$here/lib/planner_transfer_test.py"
echo "ok   - planner transfer unit tests"

(
  while IFS='=' read -r name _; do
    case "$name" in NOGG_*|HERDR_*|TMUX|NOGGING_ROOT) unset "$name" ;; esac
  done < <(env)
  work="$(mktemp -d /tmp/ptransfer.XXXXXX)"
  trap 'rm -r -- "$work"' EXIT
  mkdir -p "$work/scripts" "$work/bin" "$work/.nogging/state/sessions"
  # shellcheck source=scripts/lib/test-fixture-config.sh
  source "$here/lib/test-fixture-config.sh"
  copy_host_config "$root/.nogging/config.json" "$work/.nogging/config.json" tmux
  python3 - "$work" <<'PY'
import json, sys
from pathlib import Path
work = Path(sys.argv[1])
config = json.loads((work / ".nogging/config.json").read_text())
config.update({"beads_command": f"python3 {work}/bin/bd.py", "session_repository_root": str(work),
               "session_state_dir": ".nogging/state/sessions", "console": {"planning_access": "default"}})
(work / ".nogging/config.json").write_text(json.dumps(config))
(work / "board.json").write_text("[]")
PY
  # A stateful `bd`: the board lives in board.json; create, set-metadata and notes change it.
  cat >"$work/bin/bd.py" <<'STUB'
import json, os, sys
args = sys.argv[1:]
for name in ("STUB_LOG", "STUB_ARGV"):
    with open(os.environ[name], "a") as log:
        log.write("bd " + " ".join(a.replace("\n", "\\n") for a in args) + "\n")
if args[:2] == ["--readonly", "--sandbox"]:
    args = args[2:]
path = os.environ["STUB_BOARD"]
board = json.load(open(path))
def save():
    json.dump(board, open(path, "w"))
if args[0] == "list":
    print(json.dumps(board))
elif args[0] == "show":
    found = [row for row in board if row["id"] == args[1]]
    print(json.dumps(found) if found else json.dumps({"error": "no issue found"}))
    sys.exit(0 if found else 1)
elif args[0] == "create":
    title = next(a.split("=", 1)[1] for a in args if a.startswith("--title="))
    body = open(args[args.index("--body-file") + 1]).read() if "--body-file" in args else ""
    meta = json.loads(args[args.index("--metadata") + 1])
    ticket = f"SPEC-t{len(board) + 1}"
    board.append({"id": ticket, "title": title, "description": body, "status": "open", "labels": [], "metadata": meta})
    save()
    print(ticket)
elif args[:2] == ["comments", "add"]:
    row = next(row for row in board if row["id"] == args[2])
    row.setdefault("comments", []).append(open(args[args.index("-f") + 1]).read())
    save()
elif args[0] == "update":
    row = next(row for row in board if row["id"] == args[1])
    if "--set-metadata" in args:
        key, value = args[args.index("--set-metadata") + 1].split("=", 1)
        row["metadata"][key] = json.loads(value)
    if "--append-notes" in args:
        row["notes"] = (row.get("notes", "") + "\n" + args[args.index("--append-notes") + 1]).strip()
    save()
else:
    sys.exit(1)
STUB
  # The stub planner: `session launch` prints the planner it started, `kickoff` succeeds.
  cat >"$work/scripts/nogg" <<'STUB'
#!/usr/bin/env bash
printf 'nogg %s\n' "$*" | tee -a "$STUB_ARGV" >>"$STUB_LOG"
case "$1 $2" in
  "session launch") printf 'launched sf-planning-%s-tmux\n' "$6" ;;
  "session kickoff") ;;
  *) exit 3 ;;
esac
STUB
  chmod +x "$work/scripts/nogg"
  git init -q "$work"
  export STUB_LOG="$work/calls.log" STUB_ARGV="$work/argv.log" STUB_BOARD="$work/board.json"
  grants="$work/.nogging/state/console/grants"
  mkdir -p "$grants"
  chmod 700 "$work/.nogging/state/console" "$grants"
  project="$(cd "$here/lib" && python3 -c 'import planner_transfer as pt, sys; print(pt.project_id_of(sys.argv[1]))' "$work")"
  receipt=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
  digest="$(printf 'd%.0s' {1..64})"
  # One single-use grant as the Console writes it: every field of the act inside it.
  grant() {
    python3 - "$grants/$1.json" "$2" "$digest" "$project" "$3" <<'PY'
import json, os, sys
from datetime import datetime, timedelta, timezone
path, receipt, digest, project, target = sys.argv[1:]
now = datetime.now(timezone.utc)
doc = {"action": "ticket.transfer", "ticket": None, "created_at": now.isoformat(),
       "expires_at": (now + timedelta(seconds=120)).isoformat(), "action_id": "a" * 32, "session_hash": "b" * 16,
       "params": {"receipt": receipt, "digest": digest, "project": project, "target": target,
                  "title": "Board filters", "brief": "## goals\nFilter the board by priority"}}
fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
os.write(fd, json.dumps(doc).encode())
os.close(fd)
PY
  }
  transfer() {
    local id="$1" rcpt="$2" target="${3:-new}"
    grant "$id" "$rcpt" "$target"
    (cd "$work" && NOGGING_ROOT="$work" "$here/nogg" ticket transfer --receipt "$rcpt" --digest "$digest" \
      --project "$project" --target "$target" --grant "$id" </dev/null) || true
  }

  # Another planner holds the planning lock: the transfer makes its one ticket and names the owner.
  mkdir -p "$work/.nogging/locks"
  python3 - "$work/.nogging/locks/planning.lock" <<'PY'
import json, sys
from datetime import datetime, timezone
json.dump({"created_at": datetime.now(timezone.utc).isoformat(), "session_name": "sf-planning-other-tmux",
           "host": "another-host", "pid": 1}, open(sys.argv[1], "w"))
PY
  out="$(transfer 11111111111111111111111111111111 "$receipt")"
  python3 - "$out" "$STUB_BOARD" "$STUB_LOG" <<'PY'
import json, sys
data = json.loads(sys.argv[1])["data"]
assert data["outcome"] == "waiting_for_lock", data
assert data["lock_owner"] == "sf-planning-other-tmux" and data["ticket"] == "SPEC-t1", data
assert "retry this receipt" in data["retry"], data
board = json.load(open(sys.argv[2]))
assert len(board) == 1 and board[0]["description"] == "## goals\nFilter the board by priority", board
assert board[0]["metadata"]["nogg_transfer"]["receipt"] == "a" * 32, board
assert not any(c.startswith("nogg session launch") for c in open(sys.argv[3])), "a planner started under a held lock"
PY
  echo "ok   - a held planning lock leaves one ticket, names its owner and starts nothing"

  # A double submission: the same receipt and another receipt of the same preview, lock still held.
  transfer 22222222222222222222222222222222 "$receipt" >/dev/null
  out="$(transfer 33333333333333333333333333333333 bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb)"
  python3 - "$out" "$STUB_BOARD" <<'PY'
import json, sys
data = json.loads(sys.argv[1])["data"]
assert data["ticket"] == "SPEC-t1" and data["ticket_outcome"] == "duplicate", data
assert len(json.load(open(sys.argv[2]))) == 1
PY
  echo "ok   - a double submission makes no second ticket"

  # The lock is freed; the retry with the same receipt launches the one planner. Its answer is lost
  # (the Console never reads it); the next retry finds the live planner and launches nothing.
  rm "$work/.nogging/locks/planning.lock"
  : >"$STUB_LOG"
  out="$(transfer 44444444444444444444444444444444 "$receipt")"
  python3 - "$out" "$STUB_LOG" <<'PY'
import json, sys
data = json.loads(sys.argv[1])["data"]
assert data["outcome"] == "planning" and data["ticket"] == "SPEC-t1", data
assert data["session"] == "sf-planning-ticket-spec-t1-tmux", data
calls = open(sys.argv[2]).read().splitlines()
launches = [c for c in calls if c.startswith("nogg session launch")]
assert launches == ["nogg session launch --role planning --planning-id ticket-spec-t1 --description board-filters "
                    "--bead SPEC-t1"], calls
kickoff = next(c for c in calls if c.startswith("nogg session kickoff"))
assert "Filter the board" not in kickoff, "the brief reached the kickoff"
PY
  # A backend nogg cannot query counts as live (fail closed): the planner of the lost answer runs.
  python3 - "$work" <<'PY'
import json, sys
from datetime import datetime, timezone
from pathlib import Path
record = {"name": "sf-planning-ticket-spec-t1-tmux", "role": "planning", "planning_id": "ticket-spec-t1",
          "state": "running", "backend": "unqueryable", "started_at": datetime.now(timezone.utc).isoformat()}
Path(sys.argv[1], ".nogging/state/sessions/sf-planning-ticket-spec-t1-tmux.json").write_text(json.dumps(record))
PY
  : >"$STUB_LOG"
  out="$(transfer 55555555555555555555555555555555 "$receipt")"
  python3 - "$out" "$STUB_LOG" "$STUB_BOARD" <<'PY'
import json, sys
data = json.loads(sys.argv[1])["data"]
assert data["outcome"] == "planning" and data["plan"]["outcome"] == "running", data
assert not any(c.startswith("nogg session launch") for c in open(sys.argv[2])), "a retry launched again"
assert len(json.load(open(sys.argv[3]))) == 1
PY
  echo "ok   - a retry after a lost answer launches one planner once"

  # The same receipt for another target, or a grant whose digest differs from the command line.
  out="$(transfer 66666666666666666666666666666666 "$receipt" SPEC-t9)"
  python3 -c 'import json,sys; e=json.loads(sys.argv[1])["error"]; assert e["code"] == "target_mismatch", e' "$out"
  grant 77777777777777777777777777777777 "$receipt" new
  out="$(cd "$work" && NOGGING_ROOT="$work" "$here/nogg" ticket transfer --receipt "$receipt" \
    --digest "$(printf 'e%.0s' {1..64})" --grant 77777777777777777777777777777777 </dev/null || true)"
  python3 -c 'import json,sys; e=json.loads(sys.argv[1])["error"]; assert e["code"] == "bad_grant", e' "$out"

  # An existing target: the brief reaches it as one comment from a private file, and a planner starts.
  python3 - "$STUB_BOARD" <<'PY'
import json, sys
board = json.load(open(sys.argv[1]))
board.append({"id": "SPEC-ab12", "title": "Board filters", "status": "open", "labels": [], "metadata": {}})
json.dump(board, open(sys.argv[1], "w"))
PY
  out="$(transfer 88888888888888888888888888888888 cccccccccccccccccccccccccccccccc SPEC-ab12)"
  python3 - "$out" "$STUB_BOARD" <<'PY'
import json, sys
data = json.loads(sys.argv[1])["data"]
assert (data["outcome"], data["ticket"], data["ticket_outcome"]) == ("planning", "SPEC-ab12", "linked"), data
row = next(row for row in json.load(open(sys.argv[2])) if row["id"] == "SPEC-ab12")
assert len(row["comments"]) == 1 and "<<<brief\n## goals\nFilter the board by priority\nbrief>>>" in row["comments"][0], row
assert row["metadata"]["nogg_transfer"]["target"] == "SPEC-ab12", row
PY
  # No argument vector of any call in this run held the brief: it went through files only.
  ! grep -q "Filter the board" "$STUB_ARGV" || { echo "FAIL - the brief reached a command line"; exit 1; }
  grep -q "^bd comments add SPEC-ab12 -f " "$STUB_ARGV" || { echo "FAIL - no comment was written from a file"; exit 1; }
  for used in 1111 2222 3333 4444 5555 6666 7777 8888; do
    [[ ! -e "$grants/${used}${used}${used}${used}${used}${used}${used}${used}.json" ]] \
      || { echo "FAIL - grant $used was not used up"; exit 1; }
  done
)
echo "ok   - a mismatched target or digest is refused; an existing target gets the brief from a file, never argv"

# Class `unknown` without a grant is refused before anything is read.
cd "$root"
set +e
out="$(NOGG_SESSION_NAME=nogg-orchestrator-claimed ./scripts/nogg ticket transfer --receipt "$(printf 'a%.0s' {1..32})" </dev/null)"
code=$?
set -e
[[ "$code" -eq 1 ]] || { echo "FAIL - nogg ticket transfer without a grant exited $code"; exit 1; }
python3 -c 'import json,sys; e=json.loads(sys.argv[1])["error"]; assert e["code"] == "not_allowed", e' "$out"
echo "ok   - nogg ticket transfer needs the operator or a Console grant"
