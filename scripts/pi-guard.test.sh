#!/usr/bin/env bash
# Exercises .pi/extensions/nogging-guard.ts's matching logic directly,
# without a live `pi` process: every Nogging command-floor pattern gets
# a BLOCK example and, where a near miss matters, an ALLOW example. The
# openspec/ write-boundary predicates are owned by pi-planning-boundary.test.sh.
#
# Node is required to load a TypeScript ESM module, and needs sufficiently
# modern type-stripping support (Node 22.6+ default-on, 22.18+ stable) to do
# so directly. This repo's test suite is otherwise bash + coreutils only,
# offline (see scripts/test's own header). When node is absent, or present
# but unable to load nogging-guard.ts directly (e.g. too old for
# TypeScript type-stripping), this test prints a SKIP line, and under CI=true
# it fails instead.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source "$root/scripts/lib/test-env.sh"
guard="$root/.pi/extensions/nogging-guard.ts"

# A skip is reported as SKIP, never as ok, and fails under CI, where the runner
# provides a Node that strips types.
skip() {
  if [[ -n "${CI:-}" ]]; then echo "FAIL - the Pi guard checks cannot run under CI: $1" >&2; exit 1; fi
  echo "SKIP - the Pi guard checks did not run: $1"
  exit 0
}
command -v node >/dev/null 2>&1 || skip "node is not installed"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

runner="$work/pi-guard-runner.mjs"
cat > "$runner" <<'NODE'
import { pathToFileURL } from "node:url";

const guardPath = process.argv[2];

// First step: attempt the dynamic import. Any failure here (old Node that
// can't strip TypeScript syntax, a syntax error, whatever) is treated as
// "this Node can't run this test" rather than a real failure — the caller
// distinguishes this via the exit code (2).
let mod;
try {
  mod = await import(pathToFileURL(guardPath).href);
} catch (e) {
  console.log("IMPORT_FAILED: " + (e && e.message ? e.message : e));
  process.exit(2);
}

const { matchesFloor, floorRefusal, touchesConsoleState, matchesRestricted, shellRefusal,
  sessionAuthority, toolRefusal } = mod;

let fail = 0;
function check(desc, cond) {
  if (cond) {
    console.log(`ok   - ${desc}`);
  } else {
    console.log(`FAIL - ${desc}`);
    fail = 1;
  }
}

function blocked(name, cmd) {
  check(`${name}: blocks ${JSON.stringify(cmd)}`, matchesFloor(cmd) === name);
}
function allowed(name, cmd) {
  check(`${name}: allows ${JSON.stringify(cmd)}`, matchesFloor(cmd) === undefined);
}

blocked("sudo", "sudo apt install x");
allowed("sudo", "apt install x");

blocked("rm -rf/-fr", "rm -rf /tmp/x");
blocked("rm -rf/-fr", "rm -fr /tmp/x");
allowed("rm -rf/-fr", "rm -r /tmp/x");
allowed("rm -rf/-fr", "rm /tmp/x");

blocked("dd", "dd if=/dev/zero of=/dev/sda");

blocked("mkfs", "mkfs.ext4 /dev/sda1");
blocked("mkfs", "mkfs /dev/sda1");
allowed("mkfs", "echo mkfsomething");

blocked("shutdown", "shutdown -h now");

blocked("reboot", "reboot");

blocked("systemctl", "systemctl restart nginx");

blocked("chown", "chown root file");

blocked("curl", "curl https://example.com");

blocked("wget", "wget https://example.com");

blocked("git push --force", "git push --force");
blocked("git push --force", "git push -f origin main");
blocked("git push --force", "git push --force-with-lease");
allowed("git push --force", "git push origin main");

blocked("git reset --hard", "git reset --hard HEAD~1");
allowed("git reset --hard", "git reset HEAD~1");

blocked("git clean -f", "git clean -fdx");
blocked("git clean -f", "git clean -f");
allowed("git clean -f", "git clean -n");

blocked("git filter-branch", "git filter-branch --force");

// The Console state directory is closed to every Pi session (console-tickets Decision 5).
{
  const { mkdtempSync, mkdirSync, rmSync, symlinkSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const checkout = mkdtempSync(join(tmpdir(), "pi-console-"));
  mkdirSync(join(checkout, ".nogging/state/console/grants"), { recursive: true });
  mkdirSync(join(checkout, "src/state"), { recursive: true });
  symlinkSync(join(checkout, ".nogging/state/console"), join(checkout, "alias"));
  const refuses = (desc, tool, input) => check(`Console state: refuses ${desc}`, touchesConsoleState(tool, input, checkout) === true);
  const allows = (desc, tool, input) => check(`Console state: allows ${desc}`, touchesConsoleState(tool, input, checkout) === false);
  refuses("The Pi guard refuses a read of the Console secret", "read", { path: join(checkout, ".nogging/state/console/secret") });
  refuses("a relative read of the secret", "read", { path: ".nogging/state/console/secret" });
  refuses("a write of a grant", "write", { path: ".nogging/state/console/grants/x.json", content: "{}" });
  refuses("an edit through a link to the directory", "edit", { path: "alias/secret", oldText: "a", newText: "b" });
  refuses("a listing of the directory", "ls", { path: ".nogging/state/console" });
  refuses("a search inside the directory", "grep", { pattern: "x", path: ".nogging/state/console" });
  refuses("A shell read of the secret is refused", "bash", { command: "cat .nogging/state/console/secret" });
  refuses("a shell read after cd", "bash", { command: "cd .nogging && cat state/console/secret" });
  refuses("a shell read of an absolute path", "bash", { command: `head -c 32 ${checkout}/.nogging/state/console/secret | base64` });
  refuses("a shell glob under the state directory", "bash", { command: "cat .nogging/state/*/secret" });
  refuses("a shell glob in the directory name", "bash", { command: "cat .nogging/state/cons*/secret" });
  refuses("a shell read after cd into the state directory", "bash", { command: "cd .nogging/state && cat console/secret" });
  refuses("a find for the directory by pattern", "find", { pattern: ".nogging/state/console/*" });
  allows("a read of the Console docs", "read", { path: "docs/console.md" });
  allows("an edit of a project file under a state/console folder", "edit", { path: "src/state/console/index.ts", oldText: "a", newText: "b" });
  allows("a shell read of the Console server source", "bash", { command: "cat console/server/secret.js" });
  allows("a read of a source file named console", "read", { path: "src/state/console.ts" });
  allows("a write whose content names the directory", "write", { path: "docs/security-model.md", content: "deny .nogging/state/console/" });
  allows("a grep for the text", "grep", { pattern: ".nogging/state/console", path: "docs" });
  allows("a shell command on other state", "bash", { command: "ls .nogging/state/sessions" });
  allows("the Console command", "bash", { command: "./scripts/nogg console login" });
  rmSync(checkout, { recursive: true, force: true });
}

// --- Authority (pi-harness-parity Decision 2) --------------------------------
const RESTRICTED = { NOGG_SESSION_NAME: "sf-lead-x", NOGG_SESSION_AUTHORITY: "restricted" };
const TRUSTED = { NOGG_SESSION_NAME: "sf-lead-x", NOGG_SESSION_AUTHORITY: "trusted" };
const UNSET = { NOGG_SESSION_NAME: "sf-lead-x" };
const STANDALONE = {};
{
  // A restricted Pi Lead cannot push, in any of its spellings.
  const spellings = (cmd) => [cmd, `cd src && ${cmd}`, `true; ${cmd}`, `false || ${cmd}`, `env GIT_TRACE=1 ${cmd}`,
    `env -u HOME ${cmd}`, `FOO=bar ${cmd}`, `(${cmd})`, `echo "$(${cmd})"`, `\`${cmd}\``, `command ${cmd}`,
    `bash -c '${cmd}'`, `sh -c "cd x && ${cmd}"`, `nice -n 5 ${cmd}`, `echo ok | ${cmd}`, `${cmd} &`,
    `if true; then ${cmd}; fi`, `find . -exec ${cmd} \\;`, `${cmd}>/dev/null`, `>/tmp/out ${cmd}`, `2>&1 ${cmd}`,
    `</dev/null ${cmd}`, `coproc ${cmd}`, `strace -f ${cmd}`, `echo '${cmd}' | bash`, `bash <<<'${cmd}'`,
    `./scripts/nogg run-quiet -- ${cmd}`, `bash <<EOF\n${cmd}\nEOF`, `f() { ${cmd}; }`];
  const commands = {
    "git push": ["git push origin HEAD", "git push", "git -C ../lead push", "git -c push.default=current push", "/usr/bin/git push", "\\git push",
      "git --no-pager -C x push", "git send-pack origin HEAD", "git subtree push --prefix x origin main"],
    "git -c alias": ["git -c alias.ship=push ship origin HEAD", "git -calias.p=push p", "git --config-env=alias.p=X p"],
    "git remote": ["git remote add up x", "git remote -v"],
    "git config": ["git config user.name x", "git --no-pager config --list"],
    "bd sync": ["bd sync", "bd --json sync"],
    "bd dolt push": ["bd dolt push"], "bd dolt pull": ["bd dolt pull", "bd --db x dolt pull"], "bd dolt clone": ["bd dolt clone x"],
    "dolt push": ["dolt push origin main"], "dolt pull": ["dolt pull"], "dolt remote": ["dolt remote add x y"],
    "gh": ["gh pr create --fill", "gh api repos"], "chmod -R": ["chmod -R 755 x", "chmod -fR 755 x", "chmod --recursive 755 x"],
    "nogg pr open": ["./scripts/nogg pr open --plan x", "nogg pr open --plan x"],
  };
  // Spellings that hide the command in text a shell, an interpreter or an alias runs.
  for (const cmd of ["git $'push'", "git -c alias.x='!gh pr create' x", "cat <<EOF | bash\ngit push\nEOF",
    "echo git push | sh", "source <(echo git push)", "g=git; $g push", "git $(echo push) origin", "git `echo push`",
    "alias p='git push'; p", "env -S 'git push'", "watch 'gh pr list'", "script -c 'gh pr create' /dev/null",
    "x=$(git push)", "echo \"$(gh pr create)\"", "unbuffer gh pr create", "npx gh pr create", "parallel ::: 'git push'",
    "python3 -c 'import os; os.system(\"git push\")'", "bd sql \"call dolt_push('origin', 'main')\"",
    "dolt sql -q \"CALL DOLT_PULL('origin')\""]) {
    check(`restricted: refuses ${JSON.stringify(cmd)}`, typeof matchesRestricted(cmd) === "string");
  }
  for (const [name, list] of Object.entries(commands)) {
    for (const base of list) {
      const missed = spellings(base).filter((cmd) => matchesRestricted(cmd) !== name);
      check(`restricted: every spelling of ${JSON.stringify(base)} meets ${name}`, missed.length === 0 || console.log("  missed:", missed));
    }
  }
  const reason = shellRefusal("git push origin HEAD", RESTRICTED);
  check("A restricted Pi Lead cannot push: the refusal names the restricted authority",
    typeof reason === "string" && reason.startsWith('Nogging restricted authority refuses "git push"'));
  check("A restricted Pi Lead cannot push: the refusal names committing locally and an unpushed branch",
    reason.includes("commit locally") && reason.includes("committed, not pushed") && reason.includes("allowed instead:"));
  check("gh refusal names the unpushed hand-off", shellRefusal("gh pr create", RESTRICTED).includes("committed, not pushed"));
  check("Beads sync refusal names local Beads writes", shellRefusal("bd dolt push", RESTRICTED).includes("bd close"));
  check("A floor command still gets the floor's refusal under restricted",
    shellRefusal("git push --force", RESTRICTED).startsWith("Nogging command floor refuses"));

  // Near misses: words in an argument, a commit message or a search are not commands.
  for (const cmd of ["git commit -m 'git push later'", "grep -rn 'git push' docs", "echo gh pr create",
    "git log --grep push", "git pushx", "bd dolt status", "bd show SPEC-x", "dolt sql -q 'select 1'",
    "chmod 644 x", "chmod -r x", "git -c user.name=x commit -m msg", "git fetch origin", "ghost --help",
    "cat docs/gh.md", "./scripts/nogg session signal done 'branch x committed, not pushed'",
    // Git's global options are skipped exactly, so a later word is not taken for the subcommand.
    "git --no-pager log --grep push", "git -p grep -n push", "git --no-pager diff --stat push",
    "git --no-pager log --format=%s -- config", "git push-to-checkout",
    // Quoted text and heredoc bodies are data, not commands.
    'git commit -m "fix(gh): x"', "bd update X --append-notes \"progress: done (git push left to operator)\"",
    "grep -E 'push|gh' file", "command -v gh", "timeout 300 grep -rn 'git push' docs", "rg 'gh pr' docs | head",
    "printf '%s\\n' 'git push' > notes.txt", "echo 'gh pr create' >> x.md", "sed -n 's/git push/x/p' f",
    "cat <<'EOF' > doc.md\nrun git push\ngh pr create later\nEOF", "awk '/gh/ {print}' f",
    "./scripts/nogg run-quiet -- ./scripts/nogg test commit", "python3 -c 'print(1)'"]) {
    check(`restricted: allows ${JSON.stringify(cmd)}`, shellRefusal(cmd, RESTRICTED) === undefined);
  }

  check("A trusted Pi Lead still pushes", shellRefusal("git push origin HEAD", TRUSTED) === undefined);
  check("A trusted Pi Lead still opens a pull request", shellRefusal("gh pr create --fill", TRUSTED) === undefined);
  check("A trusted Pi Lead keeps the floor", shellRefusal("sudo true", TRUSTED)?.startsWith("Nogging command floor refuses"));
  check("A missing authority fails closed: gh pr create is blocked", typeof shellRefusal("gh pr create", UNSET) === "string");
  check("A missing authority fails closed: the session reads as restricted", sessionAuthority(UNSET) === "restricted");
  check("An unknown authority fails closed", sessionAuthority({ ...TRUSTED, NOGG_SESSION_AUTHORITY: "root" }) === "restricted");
  check("Standalone Pi is unchanged: git push is allowed", shellRefusal("git push origin HEAD", STANDALONE) === undefined);
  check("Standalone Pi is unchanged: the floor still applies", typeof shellRefusal("rm -rf build", STANDALONE) === "string");
  check("Standalone Pi reads as standalone", sessionAuthority(STANDALONE) === "standalone");

  // Read-only allows read, grep, find and ls only; MCP tools are off when restricted or read-only.
  const READ_ONLY = { ...TRUSTED, NOGG_SESSION_READ_ONLY: "1" };
  check("read-only refuses a tool an extension registered", toolRefusal("herdr_report", READ_ONLY)?.includes("read, grep, find and ls"));
  for (const tool of ["bash", "write", "edit"]) {
    check(`read-only blocks ${tool}`, toolRefusal(tool, READ_ONLY)?.includes("read, grep, find and ls"));
    check(`a writable session keeps ${tool}`, toolRefusal(tool, RESTRICTED) === undefined);
  }
  for (const tool of ["read", "grep", "find", "ls"]) check(`read-only keeps ${tool}`, toolRefusal(tool, READ_ONLY) === undefined);
  for (const tool of ["mcp__github__create_pr", "read_mcp_resource"]) {
    check(`restricted refuses the MCP tool ${tool}`, typeof toolRefusal(tool, RESTRICTED) === "string");
    check(`read-only refuses the MCP tool ${tool}`, typeof toolRefusal(tool, READ_ONLY) === "string");
    check(`trusted keeps the MCP tool ${tool}`, toolRefusal(tool, TRUSTED) === undefined);
    check(`standalone keeps the MCP tool ${tool}`, toolRefusal(tool, STANDALONE) === undefined);
  }

  // The handler applies the policy from the process environment.
  let handler;
  mod.default({ on(event, callback) { handler = callback; } });
  const ctx = { cwd: process.cwd(), hasUI: false };
  const saved = { ...process.env };
  try {
    Object.assign(process.env, RESTRICTED);
    delete process.env.NOGG_SESSION_READ_ONLY;
    check("handler: a restricted session's git push is blocked",
      (await handler({ toolName: "bash", input: { command: "git push origin HEAD" } }, ctx))?.block === true);
    check("handler: a restricted session's git status runs",
      (await handler({ toolName: "bash", input: { command: "git status" } }, ctx)) === undefined);
    process.env.NOGG_SESSION_READ_ONLY = "1";
    check("handler: a read-only session's write is blocked",
      (await handler({ toolName: "write", input: { path: "src/x.ts", content: "x" } }, ctx))?.block === true);
    process.env.NOGG_SESSION_AUTHORITY = "trusted";
    delete process.env.NOGG_SESSION_READ_ONLY;
    check("handler: a trusted session's git push runs",
      (await handler({ toolName: "bash", input: { command: "git push origin HEAD" } }, ctx)) === undefined);
  } finally {
    for (const key of ["NOGG_SESSION_NAME", "NOGG_SESSION_AUTHORITY", "NOGG_SESSION_READ_ONLY"]) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
  }
}

// Every refusal names the rule and an allowed way forward.
{
  const text = floorRefusal(matchesFloor("rm -rf build/"));
  check("floor refusal names the command floor", text.startsWith("Nogging command floor refuses"));
  check("floor refusal suggests an allowed alternative", text.includes("allowed instead:") && text.includes("rm -r <path>") && text.includes("worktree cleanup"));
  check("every floor rule has allowed-instead text", ["sudo", "curl", "git push --force", "git reset --hard", "git clean -f", "git filter-branch", "mkfs"].every((n) => floorRefusal(n).includes("allowed instead:")));
}
process.exit(fail);
NODE

set +e
out=$(node "$runner" "$guard" 2>"$work/stderr")
rc=$?
set -e

[[ $rc -eq 2 ]] && skip "this node cannot load nogging-guard.ts (no TypeScript type stripping)"

echo "$out"

if [[ $rc -ne 0 ]]; then
  cat "$work/stderr" >&2
  echo "pi-guard checks failed" >&2
  exit 1
fi

echo "all pi-guard checks passed"
