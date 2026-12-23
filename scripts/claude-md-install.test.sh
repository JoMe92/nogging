#!/usr/bin/env bash
# No CLAUDE.md from Nogging (lean-instruction-set TASK-LIS-006, design Decisions 11 to 13):
# `init` writes none, `update` and `remove` take the old Nogging block out and delete an
# emptied file, a CLAUDE.md the target keeps gets a block that only imports AGENTS.md, a
# CLAUDE.md that `bd init` wrote is removed again, and `doctor` warns when Claude Code would
# not load AGENTS.md. Offline: stub `bd`, `dolt` and `claude`; no tmux server, no systemd.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source "$root/scripts/lib/test-env.sh"
cli="$root/bin/cli.js"

fail=0
check() { # <description> <test-expr...>
  local desc="$1"; shift
  if "$@"; then echo "ok   - $desc"; else echo "FAIL - $desc"; fail=1; fi
}

if ! command -v node >/dev/null 2>&1; then
  echo "ok   - install checks skipped (node not installed)"
  exit 0
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
stubs="$work/stubs"; mkdir -p "$stubs" "$work/tmux"
printf '#!/usr/bin/env bash\nif [[ "$*" == *--json* ]]; then echo "[]"; fi\nexit 0\n' >"$stubs/bd"
printf '#!/usr/bin/env bash\nexit 0\n' >"$stubs/dolt"
chmod +x "$stubs/bd" "$stubs/dolt"
# A `bd` whose `init` does what bd 1.2 does: writes a CLAUDE.md holding only its managed
# Beads block, and its `bd prime` hooks for Claude and Codex.
bdinit="$work/bdinit"; mkdir -p "$bdinit"
cat >"$bdinit/bd" <<'SH'
#!/usr/bin/env bash
if [[ ${1:-} == init ]]; then
  mkdir -p .beads .claude .codex
  [[ -e CLAUDE.md ]] && had=1 || had=0
  printf '%s<!-- BEGIN BEADS INTEGRATION v:1 -->\n## Beads\n\nUse bd.\n<!-- END BEADS INTEGRATION -->\n' \
    "$( ((had)) && printf '\n')" >>CLAUDE.md
  printf '{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"bd prime --hook-json"}]}]}}\n' >.claude/settings.json
  printf '{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"bd prime"}]}]}}\n' >.codex/hooks.json
fi
if [[ "$*" == *--json* ]]; then echo "[]"; fi
exit 0
SH
chmod +x "$bdinit/bd"

flags=(--no-beads --no-hooks --no-systemd)
new_repo() { # <dir>
  mkdir -p "$1"
  git -C "$1" init -q
  git -C "$1" -c user.name=Test -c user.email=test@test.local commit --allow-empty -qm init
}
run() { # <repo> <args...>; stdout+stderr to $out, status to $status
  local repo="$1"; shift
  status=0
  out=$(cd "$repo" && NOGG_PREFLIGHT_TIMEOUT_MS=500 node "$cli" "$@" 2>&1) || status=$?
}
claude_stub() { # <dir> <version>: a `claude` that reports <version>
  mkdir -p "$1"
  printf '#!/usr/bin/env bash\n[[ ${1:-} == --version ]] && echo "%s (Claude Code)"\nexit 0\n' "$2" >"$1/claude"
  chmod +x "$1/claude"
}
doctor() { # <repo> <claude-stub-dir>; output to $out
  out=$(cd "$1" && env -u TMUX PATH="$2:$stubs:$PATH" HOME="$work/home" NOGGING_ROOT="$1" \
    TMUX_TMPDIR="$work/tmux" scripts/nogg doctor 2>&1) || true
}
tree() { # <repo>: per-file hashes of the install, without what doctor and Python write
  (cd "$1" && find . -type f -not -path './.git/*' -not -path './.nogging/locks/*' \
    -not -path './.nogging/state/*' -not -path '*/__pycache__/*' | LC_ALL=C sort | xargs sha256sum)
}
block_of() { # <file>: the text between the Nogging markers
  sed -n '/<!-- nogging:begin -->/,/<!-- nogging:end -->/p' "$1" | sed '1d;$d'
}
mkdir -p "$work/home"
old_block() { # the Nogging block an earlier release wrote into CLAUDE.md
  printf '<!-- nogging:begin -->\n## Nogging\n\nThis repository uses the Nogging operating model. **`AGENTS.md` is the\ncanonical instruction file**.\n\nUpdate Nogging with `npx github:JoMe92/nogging update`.\n<!-- nogging:end -->\n'
}
user_text='# My project

Use two-space indentation.'

# "A fresh install has no CLAUDE.md"
repo="$work/fresh/repo"; new_repo "$repo"
run "$repo" init "${flags[@]}"
check "fresh init: exits 0" test "$status" -eq 0
check "fresh init: no CLAUDE.md" test ! -e "$repo/CLAUDE.md" -a ! -e "$repo/.claude/CLAUDE.md"
check "fresh init: AGENTS.md carries the Nogging block" grep -q '<!-- nogging:begin -->' "$repo/AGENTS.md"
fresh="$repo"

# "Update removes an old Nogging-only CLAUDE.md"
old_block >"$fresh/CLAUDE.md"
run "$fresh" update "${flags[@]}"
check "update, Nogging-only CLAUDE.md: exits 0" test "$status" -eq 0
check "update, Nogging-only CLAUDE.md: the file is gone" test ! -e "$fresh/CLAUDE.md"
check "update, Nogging-only CLAUDE.md: the report names it removed" grep -Eq 'Removed CLAUDE\.md' <<<"$out"

# "Update keeps the user's text"
repo="$work/keep/repo"; new_repo "$repo"
run "$repo" init "${flags[@]}"
{ printf '%s\n\n' "$user_text"; old_block; printf '\n## Local notes\n\nKeep this.\n'; } >"$repo/CLAUDE.md"
run "$repo" update "${flags[@]}"
check "update, user text: exits 0" test "$status" -eq 0
check "update, user text: the file stays" test -f "$repo/CLAUDE.md"
check "update, user text: the old Nogging instructions are gone" bash -c '! grep -q "canonical instruction file" "$1"' _ "$repo/CLAUDE.md"
check "update, user text: the user's sections are unchanged" \
  bash -c 'grep -Fxq "Use two-space indentation." "$1" && grep -Fxq "Keep this." "$1" && grep -Fxq "# My project" "$1"' _ "$repo/CLAUDE.md"
check "update, user text: the block only imports AGENTS.md" test "$(block_of "$repo/CLAUDE.md")" = "@AGENTS.md"

# "A target with its own CLAUDE.md loads AGENTS.md" (Decision 12, option 2: the check showed
# that Claude Code ignores the setting in the project .claude/settings.json)
repo="$work/own/repo"; new_repo "$repo"
printf '%s\n' "$user_text" >"$repo/CLAUDE.md"
mkdir -p "$repo/.claude"; printf '# Claude notes\n\nBe brief.\n' >"$repo/.claude/CLAUDE.md"
run "$repo" init "${flags[@]}"
check "own CLAUDE.md: init exits 0" test "$status" -eq 0
check "own CLAUDE.md: the user's section is unchanged" \
  test "$(sed '/<!-- nogging:begin -->/,$d' "$repo/CLAUDE.md")" = "$user_text"
check "own CLAUDE.md: the block imports AGENTS.md" test "$(block_of "$repo/CLAUDE.md")" = "@AGENTS.md"
check "own .claude/CLAUDE.md: the import is relative to that file" test "$(block_of "$repo/.claude/CLAUDE.md")" = "@../AGENTS.md"
check "own .claude/CLAUDE.md: the user's text is unchanged" grep -Fxq 'Be brief.' "$repo/.claude/CLAUDE.md"
check "own CLAUDE.md: the setting is not written to the project settings" \
  bash -c '! grep -q instructionFiles "$1"' _ "$repo/.claude/settings.json"

# "Rerunning is idempotent"
run "$repo" update "${flags[@]}"
before=$(tree "$repo")
run "$repo" update "${flags[@]}"
check "update twice: the second run changes no file" test "$before" = "$(tree "$repo")"

# `remove` takes the block out and keeps the user's text.
run "$repo" remove
check "remove: exits 0" test "$status" -eq 0
check "remove: the block is gone from CLAUDE.md" bash -c '! grep -q "nogging:begin" "$1"' _ "$repo/CLAUDE.md"
check "remove: the user's CLAUDE.md text stays" test "$(cat "$repo/CLAUDE.md")" = "$user_text"
check "remove: the block is gone from .claude/CLAUDE.md" bash -c '! grep -q "AGENTS.md" "$1"' _ "$repo/.claude/CLAUDE.md"

# `remove` deletes a CLAUDE.md that only held the Nogging block.
repo="$work/rmonly/repo"; new_repo "$repo"
run "$repo" init "${flags[@]}"
old_block >"$repo/CLAUDE.md"
run "$repo" remove
check "remove, Nogging-only CLAUDE.md: the file is deleted" test ! -e "$repo/CLAUDE.md"

# "A CLAUDE.md that bd wrote during init is removed"
repo="$work/bd/repo"; new_repo "$repo"
status=0
out=$(cd "$repo" && PATH="$bdinit:$PATH" NOGG_PREFLIGHT_TIMEOUT_MS=500 node "$cli" init --no-hooks --no-systemd 2>&1) || status=$?
check "bd init: exits 0" test "$status" -eq 0
check "bd init: no CLAUDE.md afterwards" test ! -e "$repo/CLAUDE.md"
check "bd init: the report says bd's CLAUDE.md was removed" grep -Eq 'CLAUDE\.md.*bd init' <<<"$out"
check "bd init: bd's Claude hook stays" grep -q 'bd prime --hook-json' "$repo/.claude/settings.json"
check "bd init: bd's Codex hook stays" grep -q '"bd prime"' "$repo/.codex/hooks.json"

# A CLAUDE.md the target had before `bd init` is the target's, and stays.
repo="$work/bdown/repo"; new_repo "$repo"
printf '%s\n' "$user_text" >"$repo/CLAUDE.md"
status=0
out=$(cd "$repo" && PATH="$bdinit:$PATH" NOGG_PREFLIGHT_TIMEOUT_MS=500 node "$cli" init --no-hooks --no-systemd 2>&1) || status=$?
check "bd init, own CLAUDE.md: the file stays with the user's text" grep -Fxq 'Use two-space indentation.' "$repo/CLAUDE.md"
check "bd init, own CLAUDE.md: it imports AGENTS.md" test "$(block_of "$repo/CLAUDE.md")" = "@AGENTS.md"

# --- doctor (Decision 12) -------------------------------------------------------
new_claude="$work/claude-new"; old_claude="$work/claude-old"
claude_stub "$new_claude" 2.1.357; claude_stub "$old_claude" 2.1.260
shadow='^WARN  .*hides AGENTS.md'
oldver='^WARN  .*Claude Code 2.1.277 or later is needed to read AGENTS.md'

# "A clean install is quiet"
doctor "$fresh" "$new_claude"
check "doctor, clean install: no shadowing warning" bash -c '! grep -Eq "$1" <<<"$2"' _ "$shadow" "$out"
check "doctor, clean install: no version warning" bash -c '! grep -Eq "$1" <<<"$2"' _ "$oldver" "$out"

# "An old Claude Code is named"
doctor "$fresh" "$old_claude"
check "doctor, claude 2.1.260: warns about the version" grep -Eq "$oldver" <<<"$out"
check "doctor, claude 2.1.260: names the version found" grep -Eq '^WARN  .*2\.1\.260' <<<"$out"

# A target with its own CLAUDE.md and the import in place is quiet.
doctor "$work/own/repo" "$new_claude"
check "doctor, CLAUDE.md with the import: no shadowing warning" bash -c '! grep -Eq "$1" <<<"$2"' _ "$shadow" "$out"

# "A shadowing CLAUDE.md is named": a CLAUDE.md in a parent directory, no import in place.
printf '# Parent notes\n' >"$work/fresh/CLAUDE.md"
doctor "$fresh" "$new_claude"
check "doctor, parent CLAUDE.md: warns naming that file" grep -Fq "WARN  $work/fresh/CLAUDE.md hides AGENTS.md" <<<"$out"
check "doctor, parent CLAUDE.md: names the fix" grep -Eq "$shadow.*@AGENTS\.md" <<<"$out"
check "doctor, parent CLAUDE.md: never a failure" bash -c '! grep -q "^FAIL .*CLAUDE" <<<"$1"' _ "$out"
rm "$work/fresh/CLAUDE.md"
printf 'Personal.\n' >"$fresh/CLAUDE.local.md"
doctor "$fresh" "$new_claude"
check "doctor, CLAUDE.local.md: warns naming it" grep -Eq '^WARN  CLAUDE\.local\.md hides AGENTS.md' <<<"$out"
rm "$fresh/CLAUDE.local.md"

if [ "$fail" -ne 0 ]; then
  echo "CLAUDE.md install checks failed" >&2
  exit 1
fi
echo "all CLAUDE.md install checks passed"
