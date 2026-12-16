#!/usr/bin/env bash
# Planner owners on the real Console (console-product-workspace TASK-NCW-007, medium): two temporary
# repositories, each with a stub `scripts/nogg` that names its own state directory, and a real
# `nogg-console serve` process per repository on 127.0.0.1. curl plays the devices, each with its
# own cookie jar and login. The cases: a second device signed in without a pairing grant cannot
# list chats; a paired device resumes the same draft; a used or expired pairing code is refused;
# a revoked device is refused; the key and the draft survive a restart of the server, also on
# another port; and a key,
# or the whole planner state, carried to another repository opens nothing there. Offline; nothing
# sleeps but the wait for the server's first line.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/.." && pwd)"
source "$here/lib/test-env.sh"

if ! command -v node >/dev/null 2>&1 || ! command -v curl >/dev/null 2>&1; then
  echo "ok   - console planner owner tests skipped (node or curl not installed)"
  exit 0
fi

work="$(mktemp -d /tmp/cplanner.XXXXXX)"
pids=()
started=
cleanup() {
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  wait 2>/dev/null || true
  rm -rf -- "$work"
}
trap cleanup EXIT

# A repository with a stub nogg whose `api version` names <repo>/.nogging/state/console.
make_repo() {
  local repo="$work/$1"
  mkdir -p "$repo/scripts" "$repo/.nogging/state/console"
  chmod 700 "$repo/.nogging/state/console"
  cp "$root/console/test/helpers/stub-nogg.cjs" "$repo/scripts/nogg"
  chmod 755 "$repo/scripts/nogg"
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

alpha="$(make_repo alpha)"
beta="$(make_repo beta)"
start_console "$alpha" 0
port="$started"

laptop="$work/laptop.jar"
phone="$work/phone.jar"
login "$alpha" "$port" "$laptop"
login "$alpha" "$port" "$phone"

got="$(call "$port" "$laptop" POST /api/v1/planner/owner/enrol '{"label":"Laptop"}')"
expect "$got" 201 "enrol"
got="$(call "$port" "$laptop" POST /api/v1/planner/drafts '{"title":"Plan on the train"}')"
expect "$got" 201 "new draft"
draft="$(field "$got" 'd.draft.id')"

got="$(call "$port" "$phone" GET /api/v1/planner/drafts)"
expect "$got" 403 "a signed-in device without a pairing grant lists drafts"
[[ "$(field "$got" 'd.error.code')" == owner_required ]]
expect "$(call "$port" "$phone" GET "/api/v1/planner/drafts/$draft")" 403 "a signed-in device without a pairing grant reads a draft"
got="$(call "$port" "$phone" GET /api/v1/planner/owner/waiting)"
expect "$got" 403 "a signed-in device without a pairing grant reads the waiting dismissals"
[[ "$(field "$got" 'd.error.code')" == owner_required ]]
echo "ok   - planner owner: a second device signed in without a pairing grant cannot enumerate chats"

got="$(call "$port" "$laptop" POST /api/v1/planner/owner/pair-code)"
expect "$got" 201 "pair code"
code="$(field "$got" 'd.code')"
got="$(call "$port" "$phone" POST /api/v1/planner/owner/pair "{\"code\":\"$code\",\"label\":\"Phone\"}")"
expect "$got" 201 "pair"
got="$(call "$port" "$phone" GET "/api/v1/planner/drafts/$draft")"
expect "$got" 200 "the paired device reads the draft"
[[ "$(field "$got" 'd.draft.title')" == "Plan on the train" ]]
[[ -z "$(ls "$alpha/.nogging/state/console/grants" 2>/dev/null)" ]]
echo "ok   - planner owner: a paired device resumes the same draft, and no ticket grant is written"

before="$(call "$port" "$phone" GET /api/v1/planner/owner/waiting)"
far="$(node -e 'console.log(new Date(Date.now() + 8 * 864e5).toISOString())')"
expect "$(call "$port" "$phone" POST /api/v1/planner/owner/waiting/dismiss "{\"key\":\"far\",\"revision\":\"1\",\"until\":\"$far\"}")" 400 "a return time eight days ahead"
[[ "$(call "$port" "$phone" GET /api/v1/planner/owner/waiting)" == "$before" ]]
echo "ok   - planner owner: a deferral beyond seven days is refused and the record is unchanged"

tablet="$work/tablet.jar"
login "$alpha" "$port" "$tablet"
expect "$(call "$port" "$tablet" POST /api/v1/planner/owner/pair "{\"code\":\"$code\"}")" 401 "a used code again"
got="$(call "$port" "$laptop" POST /api/v1/planner/owner/pair-code)"
late="$(field "$got" 'd.code')"
pairing="$alpha/.nogging/state/console/planner/pairing"
for file in "$pairing"/*.json; do
  node -e 'const fs = require("fs"); const p = process.argv[1]; const d = JSON.parse(fs.readFileSync(p)); d.expires_at = 0; fs.writeFileSync(p, JSON.stringify(d));' "$file"
done
expect "$(call "$port" "$tablet" POST /api/v1/planner/owner/pair "{\"code\":\"$late\"}")" 401 "an expired code"
expect "$(call "$port" "$tablet" POST /api/v1/planner/owner/pair "{\"code\":\"$late\"}")" 401 "an expired code replayed"
expect "$(call "$port" "$tablet" GET /api/v1/planner/drafts)" 403 "the tablet after refused codes"
echo "ok   - planner owner: a used code and an expired code are refused, also when replayed"

# Restart: the same port, so the browser's cookies are the ones it would send.
stop_console
start_console "$alpha" "$port"
[[ "$started" == "$port" ]]
got="$(call "$port" "$phone" GET /api/v1/planner/drafts)"
expect "$got" 200 "the paired device after a restart"
[[ "$(field "$got" 'd.drafts.map((x) => x.id).join()')" == "$draft" ]]
echo "ok   - planner owner: the owner key and the draft survive a restart"

got="$(call "$port" "$laptop" GET /api/v1/planner/owner/devices)"
phone_id="$(field "$got" 'd.devices.find((x) => !x.current).id')"
expect "$(call "$port" "$laptop" POST "/api/v1/planner/owner/devices/$phone_id/revoke")" 200 "revoke"
expect "$(call "$port" "$phone" GET /api/v1/planner/drafts)" 403 "a revoked device"
expect "$(call "$port" "$laptop" GET /api/v1/planner/drafts)" 200 "the revoking device"
echo "ok   - planner owner: a revoked device is refused at once"

# Another port: the browser still sends the old port's cookie name; it opens the drafts and is
# handed back under the new name.
stop_console
start_console "$alpha" 0
old_port="$port"
port="$started"
[[ "$port" != "$old_port" ]]
login "$alpha" "$port" "$work/fresh.jar"
grep -v '#HttpOnly_127.0.0.1.*nogg-console-' "$laptop" >"$work/moved.jar" || true
grep 'nogg-console-' "$work/fresh.jar" >>"$work/moved.jar"
mv "$work/moved.jar" "$laptop"
got="$(call "$port" "$laptop" GET /api/v1/planner/drafts)"
expect "$got" 200 "the laptop after the Console moved to another port"
[[ "$(field "$got" 'd.drafts.map((x) => x.id).join()')" == "$draft" ]]
grep -q "nogg-owner-$port" "$laptop"
echo "ok   - planner owner: moving the Console to another port locks nobody out"

# Another repository: the laptop's key under that Console's cookie name opens nothing.
start_console "$beta" 0
beta_port="$started"
visitor="$work/visitor.jar"
login "$beta" "$beta_port" "$visitor"
key="$(awk -v name="nogg-owner-$port" '$6 == name { print $7 }' "$laptop")"
[[ -n "$key" ]]
printf '127.0.0.1\tFALSE\t/api/v1/planner\tFALSE\t0\tnogg-owner-%s\t%s\n' "$beta_port" "$key" >>"$visitor"
got="$(call "$beta_port" "$visitor" GET /api/v1/planner/drafts)"
expect "$got" 403 "another repository's key"
[[ "$(field "$got" 'd.error.code')" == owner_required ]]
stop_console
# The whole planner state carried to the other repository is refused there, never served.
rm -rf "$beta/.nogging/state/console/planner"
cp -a "$alpha/.nogging/state/console/planner" "$beta/.nogging/state/console/planner"
start_console "$beta" "$beta_port"
got="$(call "$beta_port" "$visitor" GET /api/v1/planner/owner)"
expect "$got" 503 "planner state of another repository"
[[ "$(field "$got" 'd.error.code')" == project_mismatch ]]
echo "ok   - planner owner: a key or planner state carried to another repository opens nothing"

grep -q '"act":"revoke"' "$alpha/.nogging/state/console/planner/audit.jsonl"
if grep -rqF -e "$key" -e "${code//-/}" "$alpha/.nogging/state/console" "$work"/console.*; then
  echo "FAIL - a key or a code is stored or logged in plain form" >&2
  exit 1
fi
echo "ok   - planner owner: no key or code in the state directory or the server output"

# TASK-SRF-004: two real processes add a device to one owner at the same moment; both survive.
gamma="$(make_repo gamma)"
gstate="$gamma/.nogging/state/console"
seed="$(STATE="$gstate" ROOT="$gamma" node --input-type=module -e "
  import { openPlannerState, createDoc, lookupOf } from '$root/console/server/planner/store.js';
  import { createOwners } from '$root/console/server/planner/owner.js';
  const state = openPlannerState({ stateDir: process.env.STATE, root: process.env.ROOT });
  const owners = createOwners(state);
  const first = await owners.enrol('Laptop');
  const one = owners.createPairCode(first).code;
  const two = 'ABCDE23456';
  createDoc(state.path('pairing', lookupOf(state.project, two) + '.json'), { owner: first.owner, by_device: first.device, expires_at: Date.now() + 60000 });
  console.log(first.owner, one, two);")"
read -r gowner code_one code_two <<<"$seed"
redeem() {
  STATE="$gstate" ROOT="$gamma" GO="$work/go" CODE="$1" node --input-type=module -e "
    import { existsSync } from 'node:fs';
    import { openPlannerState } from '$root/console/server/planner/store.js';
    import { createOwners } from '$root/console/server/planner/owner.js';
    const owners = createOwners(openPlannerState({ stateDir: process.env.STATE, root: process.env.ROOT }));
    while (!existsSync(process.env.GO)) await new Promise((r) => setTimeout(r, 1));
    await owners.redeemPairCode(process.env.CODE, 'Device');"
}
redeem "$code_one" & first_pid=$!
redeem "$code_two" & second_pid=$!
: >"$work/go"
wait "$first_pid"
wait "$second_pid"
count="$(node -pe 'JSON.parse(require("fs").readFileSync(process.argv[1])).devices.length' "$gstate/planner/owners/$gowner/owner.json")"
[[ "$count" == 3 ]] || { echo "FAIL - two concurrent pairings left $count devices, expected 3" >&2; exit 1; }
echo "ok   - planner owner: two processes add a device to one owner and both entries survive"

# The folder limit reached by empty owners past the grace period: enrolment prunes them and
# succeeds, and an owner that holds a draft is kept.
delta="$(make_repo delta)"
dstate="$delta/.nogging/state/console"
kept="$(STATE="$dstate" ROOT="$delta" node --input-type=module -e "
  import { openPlannerState, writeDoc } from '$root/console/server/planner/store.js';
  import { MAX_OWNER_DIRS } from '$root/console/server/planner/owner.js';
  import { createDrafts } from '$root/console/server/planner/drafts.js';
  const state = openPlannerState({ stateDir: process.env.STATE, root: process.env.ROOT });
  const old = new Date(Date.now() - 3 * 86400000).toISOString();
  const names = [];
  for (let i = 0; i < MAX_OWNER_DIRS; i += 1) {
    const owner = 'e' + i.toString(16).padStart(31, '0');
    state.ensure('owners', owner);
    writeDoc(state.path('owners', owner, 'owner.json'), { owner, project: state.project, created_at: old, devices: [] });
    names.push(owner);
  }
  createDrafts(state).create(names[0], { title: 'Kept' });
  console.log(names[0]);")"
start_console "$delta" 0
dport="$started"
newcomer="$work/newcomer.jar"
login "$delta" "$dport" "$newcomer"
expect "$(call "$dport" "$newcomer" POST /api/v1/planner/owner/enrol '{"label":"New"}')" 201 "enrol at the folder limit of empty owners"
[[ -f "$dstate/planner/owners/$kept/owner.json" ]] || { echo "FAIL - the owner with a draft was pruned" >&2; exit 1; }
left="$(find "$dstate/planner/owners" -mindepth 1 -maxdepth 1 -type d | wc -l)"
[[ "$left" -eq 2 ]] || { echo "FAIL - expected the kept owner and the new one, found $left" >&2; exit 1; }
stop_console
echo "ok   - planner owner: empty owners at the folder limit are pruned, an owner with a draft is kept"

# Notifications (console-agentic-ux TASK-CAX-008): the stub nogg reports no `notifications`, so the
# real Console keeps every notification route `unavailable` and makes no key, even for an enrolled
# device.
echo_repo="$(make_repo echo)"
start_console "$echo_repo" 0
eport="$started"
ejar="$work/echo.jar"
login "$echo_repo" "$eport" "$ejar"
expect "$(call "$eport" "$ejar" POST /api/v1/planner/owner/enrol '{"label":"Phone"}')" 201 "enrol before notifications"
expect "$(call "$eport" "$ejar" GET /api/v1/planner/owner/notifications)" 503 "notifications off: status unavailable"
expect "$(call "$eport" "$ejar" POST /api/v1/planner/owner/notifications/subscribe '{"endpoint":"https://fcm.googleapis.com/x","kind":"all"}')" 503 "notifications off: subscribe unavailable"
[[ -z "$(find "$echo_repo" -name vapid.json)" ]] || { echo "FAIL - a VAPID key was made while notifications are off" >&2; exit 1; }
got="$(call "$eport" "$ejar" POST /api/v1/planner/drafts '{"title":"Hidden \u202ebidi\udb40\udc41 tag"}')"
expect "$got" 201 "a draft whose title holds a bidi override and a tag character"
[[ "$(field "$got" 'd.draft.title')" == "Hidden bidi tag" ]]
got="$(call "$eport" "$ejar" GET /api/v1/planner/drafts)"
[[ "$(field "$got" '/[\u202e\u{e0041}]/u.test(JSON.stringify(d))')" == false ]]
edraft="$(field "$(call "$eport" "$ejar" POST /api/v1/planner/drafts '{"title":"Plan"}')" 'd.draft.id')"
got="$(call "$eport" "$ejar" GET "/api/v1/planner/drafts/$edraft/plan")"
version="$(field "$got" 'd.plan.version')"
got="$(call "$eport" "$ejar" POST "/api/v1/planner/drafts/$edraft/plan/edit" "{\"version\":$version,\"sections\":{\"goals\":\"Ship \\u202ethe\\udb40\\udc41 board\\nfast\"}}")"
expect "$got" 200 "a plan artifact whose goals hold a bidi override and a tag character"
got="$(call "$eport" "$ejar" GET "/api/v1/planner/drafts/$edraft/plan")"
[[ "$(field "$got" 'JSON.stringify(d.plan.current.sections.goals)')" == '"Ship  the  board\nfast"' ]]
stop_console
echo "ok   - planner owner: with notifications off every notification route answers unavailable"
echo "ok   - planner owner: a draft title and a plan artifact reach the owner without a bidi override or a tag character"
