#!/usr/bin/env bash
# A packed install runs the Console (TASK-CON-009): `npm pack` this checkout, install the
# extracted package into a temporary repository with the installer's `init`, then run
# `nogg api version`, `nogg api tickets` against a stub `bd` (TASK-TKT-007) and `nogg console`
# there against an empty session store; since TASK-BRD-005 it also checks that `nogg ticket
# create` without a grant is refused and that a logged-in session's Board holds the "New ticket"
# form. This is also
# the "No dependency is needed" scenario: the package carries no node_modules, the processes
# are real, and nothing leaves the machine (the Console binds 127.0.0.1 on a free port, herdr
# is the suite's fake, tmux gets a private socket directory). Nothing sleeps: the first lines
# of the Console arrive through a FIFO read with a bounded timeout.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

for tool in node npm python3 git; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "ok   - packed Console check skipped ($tool not installed)"
    exit 0
  fi
done
if [[ $(node -p 'process.versions.node.split(".")[0]') -lt 18 ]]; then
  echo "ok   - packed Console check skipped (node is older than 18)"
  exit 0
fi

# This process may run inside a supervised session: none of its identity reaches the install.
while IFS='=' read -r name _; do
  case "$name" in NOGG_*|HERDR_*|TMUX|TMUX_PANE|NOGGING_ROOT) unset "$name" ;; esac
done < <(env)

work=$(mktemp -d "${TMPDIR:-/tmp}/packed-console.XXXXXX")
console_pid=
cleanup() {
  if [[ -n $console_pid ]] && kill -0 "$console_pid" 2>/dev/null; then
    kill -KILL "$console_pid" 2>/dev/null || true
  fi
  rm -r -- "$work"
}
trap cleanup EXIT

fail() { printf 'FAIL - %s\n' "$*" >&2; exit 1; }
ok() { printf 'ok   - %s\n' "$*"; }

# --- pack and install ------------------------------------------------------------------
mkdir -p "$work/pack" "$work/repo" "$work/home" "$work/tmux" "$work/herdr-stub" "$work/bin"
( cd "$root" && npm_config_cache="$work/npm-cache" npm pack --pack-destination "$work/pack" >/dev/null 2>&1 ) \
  || fail "npm pack"
tar -xzf "$work"/pack/*.tgz -C "$work/pack"
pkg="$work/pack/package"
[[ -f $pkg/console/bin/nogg-console.js ]] || fail "the package carries console/bin/nogg-console.js"
[[ -z $(find "$pkg" -name node_modules -print -quit) ]] || fail "the package carries no node_modules"
expected_version=$(node -p "require('$pkg/package.json').version")

repo="$work/repo"
git init -q "$repo"
# The repository is a Node project of its own: its package.json must not be read as Nogging's.
printf '{"name": "user-app", "version": "0.0.1"}\n' >"$repo/package.json"
( cd "$repo" && HOME="$work/home" node "$pkg/bin/cli.js" init --no-beads --no-systemd >"$work/init.log" 2>&1 ) \
  || { tail -20 "$work/init.log" >&2; fail "init from the packed copy"; }
[[ -x $repo/scripts/nogg && -f $repo/console/bin/nogg-console.js ]] || fail "init installs scripts/nogg and console/"
[[ ! -e $repo/node_modules && ! -e $repo/console/node_modules ]] || fail "init installs no node_modules"
ok "npm pack and init install the Console without node_modules"

# herdr is the suite's fake with an empty stub directory: it answers that no server runs.
printf '#!/bin/sh\nexport HERDR_STUB_DIR=%q\nexec %q "$@"\n' "$work/herdr-stub" "$root/scripts/fixtures/herdr/bin/herdr" \
  >"$work/bin/herdr"
chmod +x "$work/bin/herdr"
python3 - "$repo" "$work/bin/herdr" <<'PY'
import json, sys
from pathlib import Path
config_path = Path(sys.argv[1]) / ".nogging/config.json"
config = json.loads(config_path.read_text())
config.update({"session_herdr_command": sys.argv[2], "session_herdr_session": "packed-console"})
config_path.write_text(json.dumps(config, indent=2) + "\n")
PY

run_env=(env HOME="$work/home" TMUX_TMPDIR="$work/tmux" NOGGING_ROOT="$repo")
inventory() { (cd "$repo" && find . -path ./.git -prune -o -print | LC_ALL=C sort); }
before=$(inventory)

# --- nogg api version ------------------------------------------------------------------
version_doc=$(cd "$repo" && "${run_env[@]}" ./scripts/nogg api version) || fail "nogg api version in the packed install: $version_doc"
python3 - "$version_doc" "$repo" "$expected_version" <<'PY' || fail "nogg api version answers for the packed install"
import json, os, sys
doc, repo, expected = json.loads(sys.argv[1]), os.path.realpath(sys.argv[2]), sys.argv[3]
data = doc["data"]
assert doc["api_version"] == 1 and 1 in data["supported"], doc
assert data["nogging_version"] == expected, (data["nogging_version"], expected)
assert data["root"] == repo, (data["root"], repo)
assert data["console_state_dir"] == os.path.join(repo, ".nogging/state/console"), data
PY
sessions_doc=$(cd "$repo" && "${run_env[@]}" ./scripts/nogg api sessions) || fail "nogg api sessions: $sessions_doc"
python3 - "$sessions_doc" <<'PY' || fail "nogg api sessions is empty in a fresh install"
import json, sys
data = json.loads(sys.argv[1])["data"]
assert all(not rows for rows in data["groups"].values()) and data["unmanaged"] == [], data
PY
ok "nogg api version names the packed version and root; the session store is empty"

# --- nogg api tickets (TASK-TKT-007) ---------------------------------------------------
# A stub `bd` outside the repository answers the one list and one ready call; the packed
# install must read it only with `--readonly --sandbox` and Dolt auto-start off, and its
# answer must satisfy the packed copy's own `tickets` schema.
cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
printf '%s|%s\n' "${BEADS_DOLT_AUTO_START-unset}" "$*" >>"$STUB_LOG"
[[ "$1" == "--readonly" && "$2" == "--sandbox" ]] || { echo "unexpected: $*" >&2; exit 3; }
case "$3" in
  list) echo '[{"id":"SPEC-pk01","title":"A packed ticket","status":"open","priority":2,"issue_type":"feature","owner":"someone@example.org","labels":[]}]' ;;
  ready) echo '[{"id":"SPEC-pk01"}]' ;;
  *) echo "unexpected: $*" >&2; exit 3 ;;
esac
STUB
chmod +x "$work/bin/bd"
tickets_doc=$(cd "$repo" && "${run_env[@]}" PATH="$work/bin:$PATH" STUB_LOG="$work/bd.log" ./scripts/nogg api tickets) \
  || fail "nogg api tickets in the packed install: $tickets_doc"
python3 - "$tickets_doc" "$pkg" "$root" <<'PY' || fail "nogg api tickets answers from the stub bd and matches its schema"
import importlib.util, json, sys
from pathlib import Path
raw, pkg, root = sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3])
doc = json.loads(raw)
assert "error" not in doc, doc
# The subset validator is a test helper of this checkout; the schema is the packed copy's.
spec = importlib.util.spec_from_file_location("console_api_test", root / "scripts/lib/console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)
schema = json.loads((pkg / "schemas/console-api/v1/tickets.schema.json").read_text())
assert helpers.validate_subset(doc, schema, schema), raw
assert "SPEC-pk01" in raw and "someone@example.org" not in raw, raw
PY
[[ -s $work/bd.log ]] || fail "nogg api tickets called the stub bd"
! grep -v '^0|--readonly --sandbox ' "$work/bd.log" || fail "every bd call is read-only with Dolt auto-start off"
ok "nogg api tickets reads the stub bd read-only and matches the packed schema"

# --- nogg ticket create without a grant (TASK-BRD-005) ---------------------------------
# A process that is not the operator at a login terminal (stdin is not a terminal) and holds
# no grant is refused before any `bd` call, and the stub's log stays as it was.
bd_calls=$(wc -l <"$work/bd.log")
set +e
create_doc=$(cd "$repo" && "${run_env[@]}" PATH="$work/bin:$PATH" STUB_LOG="$work/bd.log" \
  ./scripts/nogg ticket create --title 'A packed ticket' </dev/null 2>"$work/create.err")
create_status=$?
set -e
[[ $create_status -eq 1 ]] || fail "nogg ticket create without a grant exits 1 (got $create_status): $create_doc $(cat "$work/create.err")"
python3 - "$create_doc" <<'PY' || fail "nogg ticket create without a grant is refused with not_allowed"
import json, sys
error = json.loads(sys.argv[1])["error"]
assert error["code"] == "not_allowed" and error["class"] == "unknown", error
PY
[[ $(wc -l <"$work/bd.log") -eq $bd_calls ]] || fail "a refused create calls no bd"
ok "nogg ticket create from a non-terminal process without a grant is refused with not_allowed"

# --- nogg console ----------------------------------------------------------------------
mkfifo "$work/console.out"
(cd "$repo" && exec "${run_env[@]}" PATH="$work/bin:$PATH" STUB_LOG="$work/bd.log" \
  ./scripts/nogg console --port 0 >"$work/console.out" 2>"$work/console.err" </dev/null) &
console_pid=$!
exec 3<"$work/console.out"
read -r -t 30 -u 3 listening || fail "nogg console printed no address within 30s: $(cat "$work/console.err")"
read -r -t 30 -u 3 hint || fail "nogg console printed no login hint within 30s"
[[ $listening =~ ^Nogging\ Console\ listening\ on\ (http://127\.0\.0\.1:[0-9]+/)$ ]] \
  || fail "nogg console listens on loopback: $listening"
url=${BASH_REMATCH[1]}
# Standard output is a FIFO, not a terminal: no login link is printed, only the way to get one.
[[ $hint == *'nogg console login'* && $hint != *'#login='* ]] || fail "no login link off a terminal: $hint"

node - "$url" <<'NODE' || fail "the packed Console serves the login page and guards its data"
const base = process.argv[2];
(async () => {
  const page = await fetch(base);
  const html = await page.text();
  if (page.status !== 200 || !/^text\/html/.test(page.headers.get('content-type') ?? '')) {
    throw new Error(`GET / answered ${page.status} ${page.headers.get('content-type')}`);
  }
  if (!html.includes('<title>Nogging Console</title>') || !html.includes('src="/login.js"')) {
    throw new Error('GET / is not the Console shell with its login script');
  }
  const login = await fetch(new URL('/login.js', base));
  if (login.status !== 200) throw new Error(`GET /login.js answered ${login.status}`);
  const data = await fetch(new URL('/api/v1/sessions', base));
  if (data.status !== 401) throw new Error(`GET /api/v1/sessions without a cookie answered ${data.status}`);
  // The ticket pages ship in the shell; their data and actions need a login.
  for (const view of ['board', 'roadmap', 'ticket']) {
    const asset = await fetch(new URL(`/views/${view}.js`, base));
    if (asset.status !== 200) throw new Error(`GET /views/${view}.js answered ${asset.status}`);
  }
  for (const path of ['/api/v1/tickets', '/api/v1/roadmap', '/api/v1/tickets/SPEC-pk01', '/api/v1/csrf']) {
    const guarded = await fetch(new URL(path, base));
    if (guarded.status !== 401) throw new Error(`GET ${path} without a cookie answered ${guarded.status}`);
  }
})().catch((error) => { console.error(error.message); process.exit(1); });
NODE
ok "the packed Console serves the login page and ticket views on loopback and refuses data without a login"

# A logged-in test session (TASK-BRD-005): a one-time code written with the packed copy's own
# login module is redeemed for a cookie, as a login link would be. With it the Board's data
# answers from the stub bd, the Board view the shell serves holds the "New ticket" form and
# its create action, and a cross-site create is refused before anything runs.
node - "$url" "$pkg" "$repo/.nogging/state/console" <<'NODE' || fail "the packed Console's Board holds the New ticket form for a logged-in session"
const [base, pkg, stateDir] = process.argv.slice(2);
(async () => {
  const { createLoginCode } = await import(`${pkg}/console/server/login-codes.js`);
  const { code } = createLoginCode(stateDir);
  const login = await fetch(new URL('/api/v1/login', base), {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: new URL(base).origin },
    body: JSON.stringify({ code }),
  });
  const setCookie = login.headers.get('set-cookie') ?? '';
  if (login.status !== 200 || !setCookie) throw new Error(`POST /api/v1/login answered ${login.status}`);
  const cookie = setCookie.split(';')[0];
  const get = (path) => fetch(new URL(path, base), { headers: { Cookie: cookie } });

  const tickets = await get('/api/v1/tickets');
  const ticketsBody = await tickets.text();
  if (tickets.status !== 200 || !ticketsBody.includes('SPEC-pk01')) {
    throw new Error(`GET /api/v1/tickets with a login answered ${tickets.status}: ${ticketsBody.slice(0, 300)}`);
  }
  const board = await (await get('/views/board.js')).text();
  for (const needle of ['New ticket', "name: 'ticket.create'", 'new-ticket-title', 'new-ticket-description', 'new-ticket-type', 'new-ticket-priority']) {
    if (!board.includes(needle)) throw new Error(`the Board view lacks ${needle}`);
  }
  const create = await get('/ticket-create.js');
  if (create.status !== 200 || !(await create.text()).includes('export function formFacts')) {
    throw new Error(`GET /ticket-create.js answered ${create.status} without the form's limits`);
  }
  const csrf = await get('/api/v1/csrf');
  const { token } = await csrf.json();
  if (csrf.status !== 200 || typeof token !== 'string' || token === '') throw new Error(`GET /api/v1/csrf answered ${csrf.status}`);
  const crossSite = await fetch(new URL('/api/v1/actions/ticket.create', base), {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json', Origin: 'https://elsewhere.example', 'X-Nogg-Csrf': token },
    body: JSON.stringify({ key: '0123456789abcdef', title: 'Cross-site', description: '', type: 'task', priority: 2 }),
  });
  const refusal = await crossSite.json().catch(() => ({}));
  if (crossSite.status !== 403 || refusal.error?.code !== 'wrong_origin') {
    throw new Error(`a cross-site create answered ${crossSite.status} ${JSON.stringify(refusal)}`);
  }
})().catch((error) => { console.error(error.message); process.exit(1); });
NODE
! grep -v '^0|--readonly --sandbox ' "$work/bd.log" || fail "the logged-in Board read bd only read-only and wrote nothing"
ok "a logged-in session's Board holds the New ticket form; a cross-site create is refused"

kill -TERM "$console_pid"
status=0
wait "$console_pid" || status=$?
console_pid=
exec 3<&-
[[ $status -eq 0 ]] || fail "nogg console exits 0 on SIGTERM (got $status): $(cat "$work/console.err")"

# The Console and `nogg api` wrote only inside the Console's state directory.
after=$(inventory)
stray=$(LC_ALL=C comm -13 <(printf '%s\n' "$before") <(printf '%s\n' "$after") | grep -v '^\./\.nogging/state/console\(/\|$\)' || true)
[[ -z $stray ]] || fail "the Console wrote outside .nogging/state/console: $stray"
[[ -d $repo/.nogging/state/console ]] || fail "the Console keeps its state in .nogging/state/console"
ok "nogg console stops on SIGTERM and wrote only inside its state directory"
