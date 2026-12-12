#!/usr/bin/env bash
# `doctor` audits the checkout's .claude/settings.local.json read-only
# (harness-refresh TASK-HRF-001, Decision 4). The pure audit gets both settings
# documents passed in; one real `doctor` run in a temporary repository proves
# the local file is byte-identical afterwards. No agent is started. The same
# repository also proves doctor's Pi provider credential NOTE (TASK-PIH-011)
# against a stub `pi`.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-env.sh"
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$here/.." && pwd)"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# No doctor run here asks the real `pi`; the provider case below stubs it and opts in.
export PI_NOGG_AUTH_CHECK=0
fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }

python3 - "$here/nogg" <<'PY' && ok "the audit notes shadowed, malformed, stale and non-canonical rules and stays quiet otherwise" || bad "the pure audit"
import sys, tempfile, pathlib
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("audit_nogg", sys.argv[1]).load_module()
tracked = {"permissions": {"allow": ["Bash(*)"]}}
root = tempfile.mkdtemp()
(pathlib.Path(root) / "scripts").mkdir()
(pathlib.Path(root) / "scripts/here").write_text("")

# Shadowed and malformed rules are noted.
notes = m.local_permission_notes(tracked, {"permissions": {"allow": ["Bash(git status*)", "Bash(git commit -m ' *)"]}}, root)
text = "\n".join(notes)
assert "1 rule(s) already covered by a tracked allow" in text and "Bash(git status*)" in text, text
assert "1 malformed rule(s)" in text and "git commit -m '" in text, text

# Stale paths and odd floor spellings are noted.
notes = m.local_permission_notes({}, {"permissions": {"allow": ["Bash(bash -n scripts/gone)", "Bash(bash -n scripts/here)"],
                                                      "deny": ["Bash(rm -rf *)", "Bash(rm -rf:*)"]}}, root)
text = "\n".join(notes)
assert "1 rule(s) naming a script or directory that no longer exists" in text and "scripts/gone" in text, text
assert "1 floor deny(ies) in a non-canonical spelling" in text and "Bash(rm -rf *)" in text, text
assert "scripts/here" not in text

# At most three examples per kind, with a count.
many = {"permissions": {"allow": [f"Bash(git x{i}*)" for i in range(5)]}}
note = m.local_permission_notes(tracked, many, root)[0]
assert note.count("Bash(git x") == 3 and "5 rule(s)" in note and "+2 more" in note, note

# A credential-looking value is never printed.
secret = {"permissions": {"allow": ["Bash(API_TOKEN=abcd1234abcd1234abcd1234abcd1234abcd curl *)"]}}
text = "\n".join(m.local_permission_notes(tracked, secret, root))
assert "abcd1234" not in text and "credential-looking" in text, text

# A narrower tracked allow does not shadow an unrelated or longer-word rule.
narrow = {"permissions": {"allow": ["Bash(git:*)"]}}
assert m.local_permission_notes(narrow, {"permissions": {"allow": ["Bash(npm test)", "Bash(gitk)"]}}, root) == []
assert "Bash(git log*)" in "\n".join(m.local_permission_notes(narrow, {"permissions": {"allow": ["Bash(git log*)"]}}, root))

# A clean file and an absent section are quiet.
assert m.local_permission_notes(tracked, {"permissions": {"allow": ["Read(src/**)"], "deny": ["Bash(rm -rf:*)"]}}, root) == []
assert m.local_permission_notes(tracked, {}, root) == []
PY

# No local file, no note; and a real doctor run leaves the local file untouched.
root="$work/repo"
mkdir -p "$root/.nogging/state" "$root/.claude" "$root/scripts" "$root/openspec"
git init -q "$root"
copy_host_config "$repo_root/.nogging/config.json" "$root/.nogging/config.json"
printf '{"permissions":{"allow":["Bash(*)"]}}\n' >"$root/.claude/settings.json"
export NOGGING_ROOT="$root"
rc_none=0; "$here/nogg" doctor >"$work/none.out" 2>&1 || rc_none=$?
! grep -q "settings.local.json" "$work/none.out" && ok "no local file, no local-permission note" || bad "a note without a local file"

printf '{"permissions":{"allow":["Bash(git status*)","Bash(git commit -m '"'"' *)","Bash(bash -n scripts/gone)"],"deny":["Bash(rm -rf *)"]}}\n' >"$root/.claude/settings.local.json"
before=$(sha256sum "$root/.claude/settings.local.json")
rc=0; "$here/nogg" doctor >"$work/with.out" 2>&1 || rc=$?
[[ "$(sha256sum "$root/.claude/settings.local.json")" == "$before" ]] && ok "the local file is byte-identical after doctor" || bad "doctor changed the local file"
grep -c "^NOTE  .claude/settings.local.json" "$work/with.out" | grep -q '^4$' && ok "doctor prints four notes, one per kind" || { bad "doctor notes"; grep settings.local "$work/with.out"; }
[[ $rc -eq $rc_none ]] && ok "the notes leave the exit status unchanged" || bad "exit status changed ($rc vs $rc_none)"

# A missing Pi provider credential is reported without exposing it (pi-harness-parity
# TASK-PIH-011): a stub `pi` answers `auth check` per provider, logs its argv, and
# would print a sentinel credential if asked for one.
mkdir -p "$work/stub"
cat >"$work/stub/pi" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$PI_AUTH_LOG"
for arg in "$@"; do [[ "$arg" == --credentials ]] && { echo "$PI_SENTINEL_KEY"; exit 0; }; done
case "$4" in zai) echo ready; exit 0 ;; openai-codex) echo invalid; exit 2 ;; *) echo not_ready; exit 1 ;; esac
STUB
chmod +x "$work/stub/pi"
python3 - "$root/.nogging/config.json" <<'PY'
import json, sys
cfg = json.load(open(sys.argv[1]))
cfg["tier_overrides"] = {"complex": {"pi": {"providers": ["anthropic", "zai"],
                                            "rows": {"anthropic": {"model": "claude-opus-5-5", "effort": "high"}}}},
                         "standard": {"pi": {"providers": ["openai-codex", "zai"]}}}
json.dump(cfg, open(sys.argv[1], "w"))
PY
cp "$repo_root/templates/model-selection.json" "$root/.nogging/model-selection.json"
export PI_AUTH_LOG="$work/pi-auth.log" PI_SENTINEL_KEY="sk-sentinel-4242"
: >"$PI_AUTH_LOG"
rc_pi=0; PATH="$work/stub:$PATH" PI_NOGG_AUTH_CHECK=1 "$here/nogg" doctor >"$work/pi.out" 2>&1 || rc_pi=$?
grep -qF "NOTE  pi provider anthropic is not_ready: tier complex falls back to zai meanwhile; to register it, run /login anthropic in Pi, or set ANTHROPIC_API_KEY" "$work/pi.out" \
  && ok "A missing provider credential is noted with its tier fallback and the fix" || { bad "the anthropic NOTE"; grep -i "pi provider" "$work/pi.out"; }
grep -qF "NOTE  pi provider openai-codex is invalid: tier standard falls back to zai meanwhile; to register it, run /login openai-codex in Pi" "$work/pi.out" \
  && ok "an invalid provider credential is noted" || { bad "the openai-codex NOTE"; grep -i "pi provider" "$work/pi.out"; }
! grep -qF "pi provider zai" "$work/pi.out" && ok "a ready provider gets no NOTE" || bad "a NOTE for the ready zai"
! grep -qF "sk-sentinel" "$work/pi.out" && ! grep -q -- "--credentials" "$PI_AUTH_LOG" \
  && ok "no credential value appears and none is asked for" || bad "a credential was asked for or shown"
# Beside the auth checks, doctor asks the stub only for its version (TASK-PIH-009).
[[ $(grep -cvx -- "--version" "$PI_AUTH_LOG") -eq 3 && $(grep -c -- "auth check --provider [a-z-]* --no-refresh$" "$PI_AUTH_LOG") -eq 3 ]] \
  && ok "each provider is checked once with --no-refresh" || { bad "doctor's auth checks"; cat "$PI_AUTH_LOG"; }
[[ $rc_pi -eq $rc_none ]] && ok "the provider NOTEs leave the exit status unchanged" || bad "exit status changed ($rc_pi vs $rc_none)"
: >"$PI_AUTH_LOG"
PATH="$work/stub:$PATH" PI_NOGG_AUTH_CHECK=0 "$here/nogg" doctor >"$work/pi-off.out" 2>&1 || true
! grep -qvx -- "--version" "$PI_AUTH_LOG" && ! grep -qF "pi provider" "$work/pi-off.out" \
  && ok "PI_NOGG_AUTH_CHECK=0 keeps doctor from running pi auth check" || bad "doctor checked with PI_NOGG_AUTH_CHECK=0"

[[ $fail -eq 0 ]] && echo "all doctor local-permission checks passed" || exit 1
