#!/usr/bin/env bash
# Bead notes are filtered before tracked evidence is written (TASK-CCW-001,
# GitHub #382 point 3). Since beads-owned-status `sync` writes no evidence at all;
# its entry renderer serves the archive record (`nogg archive-record`).
#
# Small: `filter_note` on multiline notes, mixed safe prose, placeholders,
# multi-word values, address and path forms, raw HTML and a
# failed redaction. Medium: a scratch `sync` that writes and commits nothing and
# logs no note; the library entry writer whose execution-log entry keeps the
# safe references and drops the sensitive values, a repeat that adds nothing, a
# scanner that is missing, and checks that the source note, the command output
# and the generated file carry no unfiltered text. Every value is synthetic.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/lib/test-env.sh
source "$here/lib/test-env.sh"
source "$here/lib/test-fixture-config.sh"
# shellcheck source=scripts/lib/public-tree-gate.sh
source "$here/lib/public-tree-gate.sh"
nogg="$here/nogg"
repo_root="$(cd "$here/.." && pwd)"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/codex-home" "$work/bin"
export CODEX_HOME="$work/codex-home"

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }

# Synthetic sensitive values, assembled at run time so this file never holds
# one whole: a token shape, a secret-named assignment, a private address and a
# home path.
tok="ghp_$(printf 'Syn%.0s' 1 2 3 4 5 6 7)Thetic0123456789"
pw="pw-$(printf 'q7Z%.0s' 1 2 3)"
addr="jane.doe@$(printf 'mail')box-private.de"
home_path="/ho""me/alice/src/demo"
# Paths the public-tree gate itself flags, so running it on the log means something.
gate_paths="/ho""me/j""ome/src/demo and C:/Us""ers/bob/y"

# --- small: the filter in process -------------------------------------------
python3 - "$nogg" "$tok" "$pw" "$addr" "$home_path" <<'PY' || bad "small: filter_note unit checks"
import importlib.machinery, importlib.util, sys
loader = importlib.machinery.SourceFileLoader("nogg", sys.argv[1])
spec = importlib.util.spec_from_loader("nogg", loader)
nogg = importlib.util.module_from_spec(spec); sys.modules["nogg"] = nogg
loader.exec_module(nogg)
tok, pw, addr, home = sys.argv[2:6]
raw = nogg.filter_note
# The filter escapes every `<` (see the raw-HTML case below); the other cases
# read its output with `<` restored, so they state the rule they test.
def f(text):
    return raw(text).replace("&lt;", "<")

def ok(label): print(f"ok   - small: {label}")

# Multiline note: order and line count survive, sensitive values do not.
note = "\n".join([
    "progress: implemented the filter",
    f"export GITHUB_TOKEN={tok}",
    f'db password: "{pw}"',
    f"asked {addr} about it",
    f"built in {home}",
    "commits 3f9c2a1b7d4e, 0123456789abcdef0123456789abcdef01234567",
])
out = f(note)
lines = out.splitlines()
assert len(lines) == 6 and lines[0] == "progress: implemented the filter", out
assert tok not in out and pw not in out and addr not in out and "/home/alice" not in out, out
assert "GITHUB_TOKEN=***REDACTED***" in lines[1], out
assert "<private address>" in lines[3] and lines[4] == "built in ~/src/demo", out
assert lines[5] == "commits 3f9c2a1b7d4e, 0123456789abcdef0123456789abcdef01234567", out
ok("a multiline note keeps its order and commit SHAs and loses every sensitive value")

# Mixed safe prose stays byte for byte.
safe = ("TASK-CCW-001 [SPEC-vu08] fixed in a1b2c3d; see PR #382 and https://github.com/o/r/pull/1.\n"
        "Fixture identity test@example.com, bot 1+app[bot]@users.noreply.github.com, "
        "noreply@anthropic.com; Test-Integrity: none; Nogging-Writer: sync.\n"
        "Pushed to git@github.com:o/r.git, installed nogging@3.7.0 and @scope/tool@latest, served on 127.0.0.1.")
assert f(safe) == safe, f(safe)
ok("safe prose, task and Bead IDs, URLs, example and noreply addresses are unchanged")

# Placeholders in secret-named assignments are documentation, not values.
ph = "set TOKEN=<your-token>, api_key: ${API_KEY}, password=***REDACTED*** and /home/<user>/x"
assert f(ph) == ph, f(ph)
ok("placeholders in secret-named assignments are kept")
assert tok not in f(f"TOKEN=<{tok}>"), "a token shape inside angle brackets is no placeholder"
ok("a token shape dressed as a placeholder is still removed")

# An unquoted value may be several words: the rest of its line goes, after
# `:` or `=`, spaced or not. A quoted value ends at its closing quote.
out = f(f"db password = two {pw} words\npassword:two {pw}\npassword ={pw} words\n"
        f"password=correct horse {pw}\nTOKEN={tok} rest\npassword = \"a {pw}\" ok\nnext line")
assert out == ("db password = ***REDACTED***\npassword:***REDACTED***\npassword =***REDACTED***\n"
               "password=***REDACTED***\nTOKEN=***REDACTED***\npassword = ***REDACTED*** ok\nnext line"), out
ok("an unquoted value is removed to the end of its line after : or =; a quoted one ends at its quote")

# Every address form the filter covers, and those it keeps.
out = f("ssh jo@raspberrypi; at 192.168.1.20, 10.1.2.3:8080, 172.20.0.1/16, 100.101.102.103, "
        "fd7a:115c:a1e0::1, fe80::1%eth0; public 8.8.8.8 and v1.2.3")
assert out == ("ssh <private address>; at <private address>, <private address>:8080, <private address>/16, "
               "<private address>, <private address>, <private address>%eth0; public 8.8.8.8 and v1.2.3"), out
out = f("in /var/home/alice/x, /root/.ssh, C:\\Users\\alice\\proj and C:/Us" "ers/bob/y; /srv/root stays")
assert out == "in ~/x, ~/.ssh, ~\\proj and ~/y; /srv/root stays", out
ok("user@host, private IPv4/IPv6 and /var/home, /root and Windows home paths are replaced")

# A mail domain that starts with a digit is no package version.
out = f("jane@163.com, alice@1und1.de, jo@1-und-1.de, jo@1.2.3.4; nogging@3.7.0, pkg@1.2.3-rc.1, @scope/tool@latest")
assert out == ("<private address>, <private address>, <private address>, <private address>; "
               "nogging@3.7.0, pkg@1.2.3-rc.1, @scope/tool@latest"), out
ok("only real version shapes and scoped dist-tags pass after @")

# A bare word with a tag word is an address (TASK-SRF-002); a scoped tag and a
# numeric version stay.
out = f("ops@beta, jo@rc, x@latest, y@next; @scope/tool@beta, @a.b/c-d@canary, pkg@1.2.3")
assert out == ("<private address>, <private address>, <private address>, <private address>; "
               "@scope/tool@beta, @a.b/c-d@canary, pkg@1.2.3"), out
ok("a bare dist-tag lookalike is replaced; a scoped tag and a numeric version are kept")

# `pass` and `pwd` names are secret in a note pair; `bypass` is not.
out = f("pass=hunter2\nDB_PWD=hunter2\nbypass=1")
assert out == "pass=***REDACTED***\nDB_PWD=***REDACTED***\nbypass=1", out
ok("the note filter redacts pass= and DB_PWD= and leaves bypass=")

# A private address after a colon, IPv4-mapped IPv6 included.
out = f("ip:10.0.0.5, ::ffff:192.168.1.9, host:fd12:3456::1")
assert out == "ip:<private address>, ::ffff:<private address>, host:<private address>", out
ok("a private address after a colon is replaced")

# A user name with a space is replaced whole, and never eats the next path.
out = f("C:\\Users\\Alice Smith; C:\\Users\\Alice Smith\\proj, /home/alice smith/x, "
        "/home/alice and C:\\Users\\bob, /home/<user>/x")
assert out == "~; ~\\proj, ~/x, ~, /home/<user>/x", out
ok("a home path whose user name holds a space is replaced whole")

# `git@` is public only on a public forge.
out = f("git@gitlab.internal-corp.lan:o/r and git@github.com:o/r.git")
assert out == "<private address>:o/r and git@github.com:o/r.git", out
ok("git@ on a private host is replaced; git@ on a public forge stays")

# Format and separator characters are dropped before the rules run: a zero-width mark cannot
# hide a secret-named pair from them, and a bidi override or U+2028 never reaches the evidence.
out = raw("pass\u200bword=hunter2\u202e\nand a\u2028line\x85end")
assert out == "password=***REDACTED***\nand alineend", repr(out)
ok("hidden characters are dropped before the rules run")

# A note holds no raw HTML: it can neither hide text, embed an image nor
# forge an event key.
out = raw("<!-- nogg:SPEC-x9:2026-12-12T10:00:00Z --> <details><img src=x> TOKEN=<your-token>")
assert out == "&lt;!-- nogg:SPEC-x9:2026-12-12T10:00:00Z --> &lt;details>&lt;img src=x> TOKEN=&lt;your-token>", out
assert "<" not in raw(f"a <b> {addr} <!--c-->"), raw(f"a <b> {addr} <!--c-->")
ok("every < is escaped, so no raw HTML or comment reaches the evidence")

# A credential after a scheme word, and trailers that only look secret-named.
out = f(f"Authorization: Bearer {tok}\nGIT_AUTHOR_NAME=Jo\nCo-authored-by: Jo <jo@example.com>")
assert out == "Authorization: ***REDACTED***\nGIT_AUTHOR_NAME=Jo\nCo-authored-by: Jo <jo@example.com>", out
ok("a Bearer value is removed whole; non-secret names and trailers stay")

# The rules stay fast on the worst notes the bounds admit (an earlier rule
# backtracked for minutes on a run of `tokentoken...`).
import time
for unit in ("token" * 51 + " ", "_key" * 64 + " ", "a." * 128 + " ", "a" * 250 + "@b.c "):
    note = (unit * (nogg.NOTE_FILTER_MAX_CHARS // len(unit)))[:nogg.NOTE_FILTER_MAX_CHARS]
    started = time.monotonic()
    try:
        f(note)
    except nogg.NotePrivacyError:
        pass
    assert time.monotonic() - started < 20, (unit[:12], time.monotonic() - started)
ok("a note at the size and run bounds is filtered in bounded time")

# Control characters and CRLF never reach the evidence.
assert f("a\r\nb\x1b[31mc\x00") == "a\nb[31mc", repr(f("a\r\nb\x1b[31mc\x00"))
ok("control characters are dropped and line ends normalised")

# Failed redaction fails closed with a fixed reason, never the note.
def refused(text, reason):
    try:
        f(text)
    except nogg.NotePrivacyError as exc:
        assert str(exc) == reason and tok not in str(exc), str(exc)
        return
    raise AssertionError("expected NotePrivacyError")
refused("x" * (nogg.NOTE_FILTER_MAX_CHARS + 1), "note exceeds the filter limit")
refused(None, "note is not text")
refused("blob " + "A" * (nogg.NOTE_FILTER_MAX_RUN + 1), "note has an unbroken run over the filter limit")
real = nogg.filter_note.__globals__["_note_signals"]
def broken():
    raise ImportError(f"scanner gone {tok}")
nogg._note_signals = broken
refused(f"TOKEN={tok}", "privacy filter unavailable")
nogg._note_signals = real
nogg.NOTE_PRIVATE_ADDRESS = addr + " "  # a replacement that leaves the value in place
refused(f"mail {addr}", "redaction could not be verified")
nogg.NOTE_PRIVATE_ADDRESS = "<private address>"
ok("an unavailable scanner, an oversized note or run, or unverified output is refused with a safe reason")

# The entry withholds a refused note and names only the Bead.
nogg._note_signals = broken
entry = nogg.execution_log_entry({"id": "SPEC-x1", "notes": f"TOKEN={tok}", "closed_at": "t"}, "TASK-X-001")
nogg._note_signals = real
assert "Bead note: withheld (privacy filter unavailable); it stays in Bead SPEC-x1" in entry, entry
assert tok not in entry, entry
ok("execution_log_entry withholds a refused note without a raw fallback")
PY

# --- medium: a scratch sync and the library entry writer --------------------
# Every call is recorded, so a write to a Bead (update, close, note) is seen.
cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "${1:-}" >>"$BD_CALLS"
case "${1:-}" in
  list) cat "$BD_FIXTURE" ;;
  show) echo '[]' ;;
  *) echo "unexpected bd call: $1" >&2; exit 1 ;;
esac
STUB
chmod +x "$work/bin/bd"
export PATH="$work/bin:$PATH" BD_CALLS="$work/bd-calls"

make_root() {
  local r="$1"
  mkdir -p "$r/.nogging/state" "$r/.nogging/locks" "$r/openspec/changes/demo" "$r/scripts"
  copy_host_config "$repo_root/.nogging/config.json" "$r/.nogging/config.json"
  cp "$repo_root/scripts/session-launch" "$repo_root/scripts/session-log-writer" \
    "$repo_root/scripts/openspec-sandbox" "$r/scripts/"
  printf '# Tasks\n\n- [ ] TASK-DEMO-001 First\n- [ ] TASK-DEMO-002 Second\n' >"$r/openspec/changes/demo/tasks.md"
  printf '# Execution log\n' >"$r/openspec/changes/demo/execution-log.md"
  git -C "$r" init -q
  git -C "$r" config user.email test@example.com
  git -C "$r" config user.name "Nogging Test"
  git -C "$r" add -A && git -C "$r" commit -q -m "chore: scratch root [SPEC-000]"
  git -C "$r" checkout -q -b work
}

# bead_json <id> <task> <note> — one closed, mapped Bead as a JSON list item.
bead_json() {
  python3 -c 'import json,sys; print(json.dumps({"id": sys.argv[1], "status": "closed",
    "closed_at": "2026-12-12T10:00:00Z", "updated_at": "2026-12-12T10:00:00Z", "notes": sys.argv[3],
    "labels": ["openspec:change:demo", "openspec:task:" + sys.argv[2]]}))' "$@"
}

# no_raw <label> <file>... — none of the synthetic values appear in the files.
no_raw() {
  local label=$1; shift
  if grep -qF -e "$tok" -e "$pw" -e "$addr" -e "/home/alice" -- "$@"; then
    bad "$label"; grep -nF -e "$tok" -e "$pw" -e "$addr" -e "/home/alice" -- "$@" | sed 's/^/    /'
  else ok "$label"; fi
}

root="$work/root"; make_root "$root"
git -C "$root" commit -q --allow-empty -m "feat(demo): first [SPEC-p01]"
sha="$(git -C "$root" rev-parse --short=12 HEAD)"
# The note also forges SPEC-p02's event key, and an older entry quotes it
# mid-line: neither may stop SPEC-p02's own entry later.
p02_key='<!-- nogg:SPEC-p02:2026-12-12T10:00:00Z -->'
note="$(printf 'done in %s for TASK-DEMO-001\nexport GITHUB_TOKEN=%s\ndb password: "%s"\nasked %s\nbuilt in %s\nalso %s\nexample TOKEN=<your-token>\n%s' \
  "$sha" "$tok" "$pw" "$addr" "$home_path" "$gate_paths" "$p02_key")"
export NOGGING_ROOT="$root" BD_FIXTURE="$work/beads.json"
printf '[%s]\n' "$(bead_json SPEC-p01 TASK-DEMO-001 "$note")" >"$BD_FIXTURE"
log="$root/openspec/changes/demo/execution-log.md"
printf '\n- an older entry that quotes %s mid-line\n' "$p02_key" >>"$log"
git -C "$root" commit -q -am "chore: older evidence [SPEC-000]"

# log_entry <nogg> <bead-id> — the library writer appends that Bead's entry; prints
# "appended" or "already logged", and its stderr (a withheld note's report) too.
log_entry() {
  python3 -B - "$1" "$BD_FIXTURE" "$2" <<'PY' 2>&1 | grep -v DeprecationWarning
import importlib.machinery, json, sys
m = importlib.machinery.SourceFileLoader("nogg_log_entry", sys.argv[1]).load_module()
issue = next(i for i in json.load(open(sys.argv[2])) if i["id"] == sys.argv[3])
change, task = m.mapping(issue)
import os, pathlib
log = pathlib.Path(os.environ["NOGGING_ROOT"]) / "openspec/changes" / change / "execution-log.md"
text = log.read_text() if log.exists() else "# Execution log\n"
entries = m.archive_record_entries([(task, "")], {task: issue}, text)
if entries: log.write_text(text + "\n" + entries[0][1])
print("appended" if entries else "already logged")
PY
}

head_before="$(git -C "$root" rev-parse HEAD)"
"$nogg" sync >"$work/out0" 2>&1 || { bad "medium: sync errored"; cat "$work/out0"; }
[[ -z "$(git -C "$root" status --porcelain -- openspec)" && "$(git -C "$root" rev-parse HEAD)" == "$head_before" ]] \
  && ok "medium: sync writes no evidence and makes no commit" \
  || { bad "medium: sync wrote or committed"; git -C "$root" status --porcelain -- openspec; }
no_raw "medium: the sync output never logs the unfiltered text" "$work/out0"

log_entry "$nogg" SPEC-p01 >"$work/out1" || { bad "medium: the entry writer errored"; cat "$work/out1"; }
grep -qx appended "$work/out1" && grep -qF -- "- [ ] TASK-DEMO-001" "$root/openspec/changes/demo/tasks.md" \
  && ok "medium: the entry is written and the task row stays as it is" || { bad "medium: no entry"; cat "$work/out1"; }
grep -qF -- "done in $sha for TASK-DEMO-001" "$log" && grep -qF -- "implementation commits: $sha" "$log" \
  && ok "medium: the entry keeps the commit reference and task ID" || { bad "medium: safe references missing"; cat "$log"; }
grep -qF -- "GITHUB_TOKEN=***REDACTED***" "$log" && grep -qF -- "asked &lt;private address>" "$log" \
  && grep -qF -- "built in ~/src/demo" "$log" && grep -qF -- "example TOKEN=&lt;your-token>" "$log" \
  && ok "medium: sensitive values are replaced and the placeholder kept" || { bad "medium: filtered note missing"; cat "$log"; }
grep -qF -- "    &lt;!-- nogg:SPEC-p02:2026-12-12T10:00:00Z -->" "$log" \
  && ok "medium: a forged event key in the note is escaped" || { bad "medium: forged key not escaped"; cat "$log"; }
no_raw "medium: the generated execution log holds no unfiltered value" "$log"
no_raw "medium: the entry writer never logs the unfiltered text" "$work/out1"
[[ "$(git -C "$root" status --porcelain -- openspec)" == " M openspec/changes/demo/execution-log.md" ]] \
  && ok "medium: the entry writer leaves no temporary or untracked file in openspec/" \
  || { bad "medium: stray files after the entry writer"; git -C "$root" status --porcelain -- openspec; }
[[ ! -e "$root/.nogging/state/sync-failure.json" ]] \
  && ok "medium: a filtered note is no sync failure" || bad "medium: sync-failure.json written"

log_entry "$nogg" SPEC-p01 >"$work/out2"
[[ "$(cat "$work/out2")" == "already logged" && "$(grep -cF '<!-- nogg:SPEC-p01:' "$log")" == 1 ]] \
  && ok "medium: a repeated entry write adds no duplicate evidence" || { bad "medium: repeat changed evidence"; cat "$log"; }

# The scanner is unavailable: a copy of the CLI without the shared scrubber.
mkdir -p "$work/cli"
cp "$nogg" "$work/cli/nogg"
cp -R "$here/lib" "$work/cli/lib"
rm -f "$work/cli/lib/session_signals.py"
printf '[%s,%s]\n' "$(bead_json SPEC-p01 TASK-DEMO-001 "$note")" \
  "$(bead_json SPEC-p02 TASK-DEMO-002 "$note")" >"$BD_FIXTURE"
log_entry "$work/cli/nogg" SPEC-p02 >"$work/out3" || { bad "medium: the entry writer without the scanner errored"; cat "$work/out3"; }
grep -qF -- "Bead note: withheld (privacy filter unavailable); it stays in Bead SPEC-p02" "$log" \
  && ok "medium: an unavailable scanner withholds the note" || { bad "medium: note not withheld"; cat "$log"; }
grep -qF -- "archive-record: withheld the note of SPEC-p02: privacy filter unavailable" "$work/out3" \
  && ok "medium: the withheld note is reported by Bead ID and a safe reason" || { bad "medium: no safe report"; cat "$work/out3"; }
no_raw "medium: no raw fallback reaches the log without the scanner" "$log"
no_raw "medium: no raw fallback reaches the output without the scanner" "$work/out3"
log_entry "$work/cli/nogg" SPEC-p02 >"$work/out4" || { bad "medium: repeat without the scanner errored"; cat "$work/out4"; }
"$work/cli/nogg" sync >"$work/out5" 2>&1 || { bad "medium: sync without the scanner errored"; cat "$work/out5"; }
no_raw "medium: sync without the scanner logs no unfiltered text" "$work/out5"
[[ "$(grep -cxF -- "$p02_key" "$log")" == 1 ]] \
  && ok "medium: SPEC-p02 has exactly one entry despite the forged and quoted keys" \
  || { bad "medium: SPEC-p02 entry missing or duplicated"; cat "$log"; }
if grep -qvxE 'list|show' "$BD_CALLS"; then bad "medium: sync wrote to Beads"; sort -u "$BD_CALLS"
else ok "medium: sync only reads Beads, so the original note is unchanged"; fi

# The generated log passes the public-tree gate's own helper, which does flag
# the same note unfiltered.
printf '%s\n' "$note" >"$work/raw-note.md"
if [[ -z "$(public_tree_private_paths "$work/raw-note.md")" ]]; then
  bad "medium: the public-tree gate does not flag the unfiltered note"
elif gate="$(public_tree_private_paths "$log")" && [[ -z "$gate" ]]; then
  ok "medium: the generated log passes the public-tree gate, which flags the unfiltered note"
else bad "medium: the generated log fails the public-tree gate"; printf '%s\n' "$gate"; fi
unset NOGGING_ROOT BD_FIXTURE

exit "$fail"
