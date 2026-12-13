#!/usr/bin/env bash
# Pi public search (pi-planner-research TASK-PLR-001).
#
# small:  scripts/lib/pi_planner_research_test.py, the broker's request policy
#         and its bounds against a fake Console socket and a fake provider.
# medium: the real session-launch starts the broker beside a fake Pi:
#         - The key is absent from launcher, broker and Pi argv and /proc
#           environments.
#         - The key FD is closed before Pi starts and NOGG_ROOT is absent
#           from Pi's environment.
#         - A key in the environment, a missing key file or a missing Console
#           leaves search unavailable and the session running.
#         - A restricted session gets no broker.
# Offline: no Pi, network or model. Linux /proc is required for the medium
# checks.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
work="$(cd "$work" && pwd -P)"
fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }

PYTHONDONTWRITEBYTECODE=1 python3 "$here/lib/pi_planner_research_test.py"

KEY=synthetic-pi-search-key-7f3a9c
mkdir -m 700 -p "$work/home/.config/nogging" "$work/snapshot" "$work/bin" "$work/repository/.pi/nogging/extensions"
printf '%s\n' "$KEY" >"$work/home/.config/nogging/pi-search.key"
chmod 600 "$work/home/.config/nogging/pi-search.key"
touch "$work/snapshot/nogging-guard.ts"
cp -R "$root/.pi/nogging/extensions/web-fetch" "$work/repository/.pi/nogging/extensions/"

# The fake Pi records what it was given, then asks the broker for one search.
cat >"$work/bin/pi" <<'PI'
#!/usr/bin/env bash
set -euo pipefail
out=$PI_FIXTURE_OUT
tr '\0' '\n' </proc/$$/environ >"$out/pi.env"
tr '\0' ' ' </proc/$$/cmdline >"$out/pi.argv"
ls -l /proc/$$/fd/ >"$out/pi.fd" 2>/dev/null || true
tr '\0' '\n' </proc/$PPID/environ >"$out/launcher.env"
tr '\0' ' ' </proc/$PPID/cmdline >"$out/launcher.argv"
if [ -z "${NOGG_PI_RESEARCH_SOCKET:-}" ]; then echo "no broker" >"$out/answer"; exit 0; fi
broker=
for cmd in /proc/[0-9]*/cmdline; do
  if tr '\0' ' ' <"$cmd" 2>/dev/null | grep -qF -- "--serve $NOGG_PI_RESEARCH_SOCKET "; then broker=${cmd#/proc/}; broker=${broker%/cmdline}; break; fi
done
tr '\0' '\n' </proc/$broker/environ >"$out/broker.env"
tr '\0' ' ' </proc/$broker/cmdline >"$out/broker.argv"
ls -l /proc/$broker/fd/ >"$out/broker.fd" 2>/dev/null || true
python3 - "$NOGG_PI_RESEARCH_SOCKET" >"$out/answer" <<'ASK'
import json, socket, sys
conn = socket.socket(socket.AF_UNIX); conn.connect(sys.argv[1])
conn.sendall(b'{"v":1,"action":"search","query":"local planning check"}\n')
data = b""
while not data.endswith(b"\n"):
    chunk = conn.recv(4096)
    if not chunk: break
    data += chunk
print(json.loads(data)["error"]["code"])
ASK
PI
chmod +x "$work/bin/pi"

# The launcher's allowlist for Pi, as a regular expression over variable names.
PI_ALLOWED='HOME|USER|LOGNAME|SHELL|PATH|TERM|COLORTERM|TERM_PROGRAM|LANG|LANGUAGE|LC_[A-Za-z0-9_]*|TZ|TMPDIR|EDITOR|VISUAL|SSH_AUTH_SOCK|TMUX|TMUX_PANE|XDG_[A-Za-z0-9_]*|GIT_SSH_COMMAND|GIT_CONFIG_[A-Za-z0-9_]*|NOGG_SESSION_[A-Za-z0-9_]*|NOGG_SPECIALIST_[A-Za-z0-9_]*|NOGG_PI_INBOX|HERDR_[A-Za-z0-9_]*|PI_[A-Za-z0-9_]*|BEADS_[A-Za-z0-9_]*|BD_[A-Za-z0-9_]*|ANTHROPIC_API_KEY|OPENAI_API_KEY|OPENROUTER_API_KEY|ZAI_API_KEY'

launch() { # <case> [env assignments...]
  local name=$1; shift
  mkdir -p "$work/$name"
  if ! env -u NOGG_PLANNER_BRAVE_API_KEY -u NOGG_PI_SEARCH_KEY_FILE "$@" PATH="$work/bin:$PATH" HOME="$work/home" XDG_CONFIG_HOME= \
      PI_FIXTURE_OUT="$work/$name" NOGG_SESSION_NAME=sf-plan-fixture NOGG_SESSION_ROLE=planning \
      NOGG_ROOT=/fixture/root NOGGING_ROOT=/fixture/root UNLISTED_FIXTURE_SECRET=leak-me \
      NOGG_PI_SEARCH_CONSOLE_SOCKET="$work/no-console.sock" \
      "$root/scripts/session-launch" --agent pi --cwd "$work/repository" --authority "${AUTHORITY:-trusted}" \
        --pi-snapshot "$work/snapshot" --pi-extension web-fetch --session-id 123e4567-e89b-12d3-a456-426614174000 \
        >"$work/$name/launch.out" 2>&1; then
    cat "$work/$name/launch.out"
    bad "$name: the launch failed"
    return 1
  fi
}

if [ ! -r /proc/self/environ ]; then
  echo "SKIP - the launcher checks need Linux /proc"
else
  launch keyed
  d=$work/keyed
  if grep -rqF "$KEY" "$d"; then bad "the key reached a launcher, broker or Pi argv, environment or output"
  else ok "The key is absent from launcher, broker and Pi argv and /proc environments"; fi
  if grep -qF "pi-search.key" "$d/pi.fd"; then bad "Pi inherited the key descriptor"
  elif grep -qF "pi-search.key" "$d/broker.fd"; then bad "the broker kept the key descriptor open after reading it"
  elif grep -qE '^(NOGG_ROOT|NOGGING_ROOT|UNLISTED_FIXTURE_SECRET)=' "$d/pi.env"; then bad "Pi received an unlisted variable: $(grep -E '^(NOGG_ROOT|NOGGING_ROOT|UNLISTED)' "$d/pi.env" | cut -d= -f1)"
  elif ! grep -qE '^NOGG_PI_RESEARCH_SOCKET=' "$d/pi.env" || ! grep -qE '^NOGG_SESSION_NAME=sf-plan-fixture$' "$d/pi.env"; then bad "Pi lost its socket or session variables"
  elif grep -qvE "^(_|PI_FIXTURE_OUT|NOGG_PI_RESEARCH_SOCKET|$PI_ALLOWED)=" "$d/pi.env"; then
    bad "Pi's environment holds a name outside the allowlist: $(grep -vE "^(_|PI_FIXTURE_OUT|NOGG_PI_RESEARCH_SOCKET|$PI_ALLOWED)=" "$d/pi.env" | cut -d= -f1 | head -3)"
  elif grep -qvE '^(_|PATH|HOME|LANG|LC_[A-Z_]*|TMPDIR|PYTHONDONTWRITEBYTECODE)=' "$d/broker.env"; then bad "the broker's environment holds a name outside its allowlist"
  else ok "The key FD is closed before Pi starts and NOGG_ROOT is absent from Pi's environment"; fi
  [ "$(cat "$d/answer")" = console_unavailable ] && ok "without a running Console search refuses and the session goes on" \
    || bad "without a Console the broker answered $(cat "$d/answer")"

  launch env-key NOGG_PLANNER_BRAVE_API_KEY="$KEY"
  if [ "$(cat "$work/env-key/answer")" = unsafe_key ] && ! grep -qF "$KEY" "$work/env-key/pi.env" "$work/env-key/broker.env" \
      && grep -qF 'stays off until the key comes only from' "$work/env-key/launch.out"; then
    ok "a key in the launch environment is not a safe channel: search stays off and Pi never sees it"
  else bad "a key in the launch environment was used or passed on ($(cat "$work/env-key/answer"))"; fi

  launch no-key NOGG_PI_SEARCH_KEY_FILE="$work/missing.key"
  [ "$(cat "$work/no-key/answer")" = provider_unconfigured ] && ok "without a key file search reports that it is not configured" \
    || bad "without a key file the broker answered $(cat "$work/no-key/answer")"

  AUTHORITY=restricted launch restricted
  [ "$(cat "$work/restricted/answer")" = "no broker" ] && ok "a restricted session gets no broker and no socket" \
    || bad "a restricted session was given a search broker"
fi

exit "$fail"
