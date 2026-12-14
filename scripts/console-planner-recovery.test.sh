#!/usr/bin/env bash
# Planner conversation recovery on the real Console (console-product-workspace TASK-NCW-009,
# medium): a temporary repository with a stub `scripts/nogg`, a real `nogg-console serve` on
# 127.0.0.1 and curl as the devices. A reply recorded as running when the Console stops is shown
# after the restart as unknown with its partial text, two tabs repeating that message get the one
# recorded turn back and no new turn, and the owner resolves it; the chat resumes on a paired
# device with the same cursor; a fork, an export without owner identity, and a permanent deletion
# that removes the chat's private attachments from disk and leaves a tombstone that a restart
# keeps. These turns are written with the conversation store; the last part sends real turns
# through the turn route to a stub `nogg planner turn` and counts how often it was started: two
# tabs resending the same message start it once, and a fork's first message carries its
# transcript. Offline; nothing sleeps but the waits for the server's first line and a turn's end.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/.." && pwd)"
source "$here/lib/test-env.sh"

if ! command -v node >/dev/null 2>&1 || ! command -v curl >/dev/null 2>&1; then
  echo "ok   - console planner recovery tests skipped (node or curl not installed)"
  exit 0
fi

work="$(mktemp -d /tmp/cprecovery.XXXXXX)"
pids=()
started=
cleanup() {
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  wait 2>/dev/null || true
  # A detached grandchild of the server (a planner run) can still write into
  # the tree for a moment after the server exits; retry instead of racing it.
  local try
  for try in 1 2 3 4 5 6 7 8 9 10; do
    rm -rf -- "$work" 2>/dev/null && return 0
    sleep 0.2
  done
  rm -rf -- "$work"
}
trap cleanup EXIT

# A repository with a stub nogg whose `api version` names <repo>/.nogging/state/console.
make_repo() {
  local repo="$work/$1"
  mkdir -p "$repo/scripts" "$repo/.nogging/state/console"
  chmod 700 "$repo/.nogging/state/console"
  cp "$root/console/test/helpers/stub-nogg.cjs" "$repo/scripts/nogg-api"
  # `planner capabilities` offers one model; `planner turn` logs its message line to turns.log
  # and answers it; anything else is the shared stub.
  cat >"$repo/scripts/nogg" <<'STUB'
#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.dirname(path.dirname(__filename));
const [command, verb] = process.argv.slice(2);
if (command !== 'planner') {
  require('node:child_process').spawnSync(path.join(root, 'scripts', 'nogg-api'), process.argv.slice(2), { stdio: 'inherit' });
  process.exit(0);
}
const out = (o) => process.stdout.write(`${JSON.stringify({ api_version: 1, ...o })}\n`);
if (verb === 'capabilities') {
  out({ generated_at: '2026-12-12T12:00:00Z', data: { runtime: 'pi', available: true, reason: null, efforts: ['medium'],
    tools: ['project_read'], models: [{ provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'medium', state: 'ready' }] } });
  process.exit(0);
}
let input = '';
process.stdin.on('data', (chunk) => {
  input += chunk;
  if (!input.includes('\n')) return;
  const { message } = JSON.parse(input.slice(0, input.indexOf('\n')));
  fs.appendFileSync(path.join(root, 'turns.log'), `${JSON.stringify(message)}\n`);
  out({ event: 'started', request: 'r', model: 'claude-sonnet-5-5', thinking: 'medium' });
  out({ event: 'delta', text: 'Noted.' });
  out({ event: 'done', status: 'completed', text: 'Noted.' });
  process.exit(0);
});
STUB
  chmod 755 "$repo/scripts/nogg" "$repo/scripts/nogg-api"
  REPO="$repo" node -e '
    const repo = process.env.REPO;
    const data = { supported: [1], nogging_version: "test", root: repo, console_state_dir: `${repo}/.nogging/state/console` };
    const stdout = JSON.stringify({ api_version: 1, generated_at: "2026-12-12T12:00:00Z", data });
    require("node:fs").writeFileSync(`${repo}/stub.json`, JSON.stringify({ version: { stdout } }));'
  printf '%s\n' "$repo"
}

# Start a Console for a repository on a port (0 picks one); sets $started to the port. It runs in
# this shell, not in a command substitution, so the cleanup knows every pid.
start_console() {
  local repo="$1" port="$2" log
  log="$(mktemp "$work/console.XXXXXX")"
  (cd "$repo" && exec node "$root/console/bin/nogg-console.js" serve --port "$port" </dev/null >"$log" 2>&1) &
  pids+=("$!")
  local i
  for i in $(seq 1 200); do
    if grep -q 'listening on' "$log"; then
      started="$(sed -n 's|.*listening on http://127\.0\.0\.1:\([0-9]*\)/.*|\1|p' "$log" | head -1)"
      return 0
    fi
    sleep 0.05
  done
  echo "the Console did not start:" >&2
  cat "$log" >&2
  return 1
}

stop_console() {
  local pid="${pids[-1]}"
  kill "$pid"
  wait "$pid" 2>/dev/null || true
  unset 'pids[-1]'
}

# A device: a cookie jar with a fresh login on one Console.
login() {
  local repo="$1" port="$2" jar="$3" code
  code="$(STATE="$repo/.nogging/state/console" node --input-type=module -e "
    import { createLoginCode } from '$root/console/server/login-codes.js';
    console.log(createLoginCode(process.env.STATE).code);")"
  : >"$jar"
  curl -sS -o /dev/null -c "$jar" -b "$jar" -H "Origin: http://127.0.0.1:$port" -H 'Content-Type: application/json' \
    --data "{\"code\":\"$code\"}" "http://127.0.0.1:$port/api/v1/login"
}

# call <port> <jar> <GET|POST> <path> [body]: prints "<status> <body>".
call() {
  local port="$1" jar="$2" method="$3" path="$4" body="${5:-}" token out
  if [[ "$method" == POST ]]; then
    token="$(curl -sS -b "$jar" "http://127.0.0.1:$port/api/v1/csrf" | node -pe 'JSON.parse(require("fs").readFileSync(0)).token')"
    out="$(curl -sS -w '\n%{http_code}' -c "$jar" -b "$jar" -H "Origin: http://127.0.0.1:$port" \
      -H 'Content-Type: application/json' -H "X-Nogg-Csrf: $token" --data "${body:-{\}}" "http://127.0.0.1:$port$path")"
  else
    out="$(curl -sS -w '\n%{http_code}' -c "$jar" -b "$jar" "http://127.0.0.1:$port$path")"
  fi
  printf '%s %s\n' "$(tail -n1 <<<"$out")" "$(sed '$d' <<<"$out")"
}

expect() {
  local got="$1" status="$2" what="$3"
  if [[ "${got%% *}" != "$status" ]]; then
    echo "FAIL - $what: expected $status, got $got" >&2
    exit 1
  fi
}

field() { node -pe "const d = JSON.parse(process.argv[1]); $2" "${1#* }"; }

# store <repo> <js>: run JS with `chats` (live: a turn runs), `owner` and `draft` over the repo's state.
store() {
  REPO="$1" DRAFT="${draft:-}" node --input-type=module -e "
    import { readdirSync, utimesSync, writeFileSync } from 'node:fs';
    import { openPlannerState } from '$root/console/server/planner/store.js';
    import { createDrafts } from '$root/console/server/planner/drafts.js';
    import { createConversations } from '$root/console/server/planner/conversation.js';
    const stateDir = process.env.REPO + '/.nogging/state/console';
    const state = openPlannerState({ stateDir, root: process.env.REPO });
    const chats = createConversations(state, { drafts: createDrafts(state), live: () => true });
    const owner = readdirSync(state.dir + '/owners').find((o) => readdirSync(state.dir + '/owners/' + o).includes('drafts'));
    const draft = process.env.DRAFT;
    $2"
}

repo="$(make_repo alpha)"
state="$repo/.nogging/state/console/planner"
start_console "$repo" 0
port="$started"
laptop="$work/laptop.jar"
phone="$work/phone.jar"
login "$repo" "$port" "$laptop"
login "$repo" "$port" "$phone"
expect "$(call "$port" "$laptop" POST /api/v1/planner/owner/enrol '{"label":"Laptop"}')" 201 "enrol"
got="$(call "$port" "$laptop" POST /api/v1/planner/drafts '{"title":"Import plan"}')"
expect "$got" 201 "new draft"
draft="$(field "$got" 'd.draft.id')"
base="/api/v1/planner/drafts/$draft"
model='provider: "anthropic", model: "claude-sonnet-5-5", thinking: "medium"'

# One finished turn, then one that is running when the Console stops.
store "$repo" "
  chats.begin(owner, draft, { request: 'req-00000001', message: 'Plan the import', $model });
  chats.record(owner, draft, 'req-00000001', { status: 'completed', text: 'Three steps.' });
  chats.begin(owner, draft, { request: 'req-00000002', message: 'Detail step two', $model });
  chats.record(owner, draft, 'req-00000002', { status: 'running', text: 'Step two reads ' });"
attachments="$(find "$state/owners" -mindepth 3 -maxdepth 3 -type d -path "*/chats/$draft")/attachments"
mkdir -m 700 "$attachments"
printf 'png' >"$attachments/screen.png"
chmod 600 "$attachments/screen.png"
stop_console
start_console "$repo" "$port"

# A read takes over a dead stale ledger lock using the store's bounded helper.
store "$repo" "
  const lock = state.path('owners', owner, 'chats', draft + '.lock');
  writeFileSync(lock, JSON.stringify({ v: 1, pid: 2 ** 22 + 17, at: new Date(Date.now() - 60000).toISOString() }), { mode: 0o600 });
  utimesSync(lock, new Date(Date.now() - 60000), new Date(Date.now() - 60000));"
got="$(call "$port" "$laptop" GET "$base/conversation")"
expect "$got" 200 "the snapshot after a restart"
[[ "$(field "$got" 'd.turns.map((t) => t.status).join(",")')" == completed,completed,completed,unknown ]]
[[ "$(field "$got" 'd.turns[3].text')" == "Step two reads " ]]
[[ "$(field "$got" 'd.chat.unresolved')" == req-00000002 ]]
revision="$(field "$got" 'd.chat.revision')"
echo "ok   - planner recovery: after a restart the interrupted reply is unknown with its partial text"

# Two tabs resend the same message: one turn, nothing new is recorded or sent.
for tab in a b; do
  store "$repo" "
    const again = chats.begin(owner, draft, { request: 'req-00000002', message: 'Detail step two', $model });
    if (!again.repeat || again.session_ref !== undefined) throw new Error('tab $tab: a repeat started a turn');"
done
got="$(call "$port" "$laptop" GET "$base/conversation")"
[[ "$(field "$got" 'd.chat.turns')" == 4 && "$(field "$got" 'd.chat.revision')" == "$revision" ]]
got="$(call "$port" "$laptop" POST "$base/resolve" '{"request":"req-00000002","revision":0}')"
expect "$got" 409 "a stale resolve"
got="$(call "$port" "$laptop" POST "$base/resolve" "{\"request\":\"req-00000002\",\"revision\":$revision}")"
expect "$got" 200 "resolve"
[[ "$(field "$got" 'd.turns[3].status')" == abandoned ]]
echo "ok   - planner recovery: two tabs resending after a restart get one turn, and the owner resolves it"

# A paired device resumes the same chat at the same cursor.
code="$(field "$(call "$port" "$laptop" POST /api/v1/planner/owner/pair-code)" 'd.code')"
expect "$(call "$port" "$phone" POST /api/v1/planner/owner/pair "{\"code\":\"$code\",\"label\":\"Phone\"}")" 201 "pair"
cursor="$(field "$(call "$port" "$laptop" GET "$base/conversation")" 'd.chat.cursor')"
got="$(call "$port" "$phone" GET "$base/conversation?since=$cursor")"
[[ "$(field "$got" 'd.reset')" == false && "$(field "$got" 'd.turns.length')" == 0 ]]
[[ "$(field "$(call "$port" "$phone" GET "$base/conversation?since=999")" 'd.reset')" == true ]]
echo "ok   - planner recovery: a paired device resumes the same chat from the same cursor"

revision="$(field "$(call "$port" "$laptop" GET "$base/conversation")" 'd.chat.revision')"
got="$(call "$port" "$laptop" POST "$base/fork" "{\"seq\":2,\"revision\":$revision,\"request_id\":\"f0000000-0000-4000-8000-000000000001\"}")"
expect "$got" 201 "fork"
fork="$(field "$got" 'd.draft.id')"
got="$(call "$port" "$laptop" GET "$base/export")"
expect "$got" 200 "export"
[[ "$(field "$got" 'd.turns.length')" == 4 ]]
owner="$(ls "$state/owners" | while read -r o; do [[ -d "$state/owners/$o/drafts" ]] && echo "$o"; done | head -1)"
if grep -q "$owner" <<<"$got"; then echo "FAIL - the export names the owner" >&2; exit 1; fi
echo "ok   - planner recovery: fork and export, without owner identity"

got="$(call "$port" "$laptop" GET "$base/deletion")"
[[ "$(field "$got" 'd.preview.attachments')" == 1 && "$(field "$got" 'd.preview.forks_kept[0]')" == "$fork" ]]
confirm="$(field "$got" 'd.preview.confirm')"
# The chat's Pi session lives in the Console state; a link there to a directory outside is a trap.
pi="$repo/.nogging/state/console/planner-pi"
mkdir -p -m 700 "$pi/$draft" "$work/outside"
printf '{}\n' >"$pi/$draft/session.jsonl"
printf 'keep' >"$work/outside/keep"
ln -s "$work/outside" "$pi/$draft/linked"
expect "$(call "$port" "$phone" POST "$base/delete" '{"confirm":"0000"}')" 409 "a delete without the preview value"
expect "$(call "$port" "$phone" POST "$base/delete" "{\"confirm\":\"$confirm\"}")" 200 "delete"
[[ ! -e "$attachments" ]]
[[ ! -e "$pi/$draft" && "$(cat "$work/outside/keep")" == keep ]] || { echo "FAIL - the Pi session was not removed safely" >&2; exit 1; }
gone="$(call "$port" "$laptop" POST "$base/turn" '{"request":"tgone000000000001","message":"Hi","provider":"anthropic","model":"claude-sonnet-5-5","thinking":"medium"}')"
[[ "${gone%% *}" == 404 || "${gone%% *}" == 410 ]] || { echo "FAIL - a deleted chat took a turn: $gone" >&2; exit 1; }
stop_console
start_console "$repo" "$port"
expect "$(call "$port" "$laptop" GET "$base/conversation")" 410 "the deleted chat after a restart"
expect "$(call "$port" "$laptop" GET "/api/v1/planner/drafts/$fork/conversation")" 200 "the fork stays"
echo "ok   - planner recovery: deletion removes the private attachments and the Pi session for good and keeps the fork"

# Real turns through the turn route to the stub `nogg planner turn`. The fork's first message
# carries the transcript up to its turn as quoted data; the same request from a second device is
# answered from the record, and the planner is started once.
fbase="/api/v1/planner/drafts/$fork"
turn='{"request":"tfork000000000001","message":"Go on","provider":"anthropic","model":"claude-sonnet-5-5","thinking":"medium"}'
got="$(call "$port" "$laptop" POST "$fbase/turn" "$turn")"
expect "$got" 200 "a turn of the fork"
grep -q '"event":"done","status":"completed"' <<<"$got" || { echo "FAIL - the turn did not stream to its end: $got" >&2; exit 1; }
got="$(call "$port" "$phone" POST "$fbase/turn" "$turn")"
expect "$got" 200 "the same turn from the second device"
[[ "$(field "$got" 'd.repeat')" == true && "$(field "$got" 'd.turns.length')" == 2 ]]
[[ "$(wc -l <"$repo/turns.log")" -eq 1 ]] || { echo "FAIL - the planner was started $(wc -l <"$repo/turns.log") times" >&2; exit 1; }
sent="$(node -pe 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8").split("\n")[0])' "$repo/turns.log")"
[[ "$sent" == *$'<earlier-conversation>\n[Owner] Plan the import\n[Planner] Three steps.\n</earlier-conversation>\n\nGo on' ]] \
  || { echo "FAIL - the fork's first message: $sent" >&2; exit 1; }
got="$(call "$port" "$laptop" GET "$fbase/conversation")"
[[ "$(field "$got" 'd.turns.map((t) => t.status).join(",")')" == completed,completed,completed,completed ]]
[[ "$(field "$got" 'd.turns[3].text')" == Noted. && "$(field "$got" 'd.chat.replay_pending')" == false ]]
echo "ok   - planner recovery: a resent turn starts the planner once, and a fork replays its transcript once"
