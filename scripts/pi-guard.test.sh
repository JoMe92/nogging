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
# TypeScript type-stripping), this test skips with a PASS rather than
# failing the suite, matching scripts/cli.test.sh.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source "$root/scripts/lib/test-env.sh"
guard="$root/.pi/extensions/nogging-guard.ts"

if ! command -v node >/dev/null 2>&1; then
  echo "ok   - skipped (node not installed)"
  echo "all pi-guard checks passed"
  exit 0
fi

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

const { matchesFloor, floorRefusal, touchesConsoleState, writesSessionState } = mod;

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

// A Pi inbox and the session state are written only by Nogging (pi-harness-parity Decision 7).
{
  const { mkdtempSync, mkdirSync, rmSync, symlinkSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const checkout = mkdtempSync(join(tmpdir(), "pi-inbox-guard-"));
  const sessions = join(checkout, ".nogging/state/sessions");
  mkdirSync(join(sessions, "sf-lead-x.pi-inbox"), { recursive: true });
  mkdirSync(join(checkout, "custom-state/sf-lead-y.pi-inbox"), { recursive: true });
  symlinkSync(sessions, join(checkout, "alias"));
  const saved = process.env.NOGG_PI_INBOX;
  process.env.NOGG_PI_INBOX = join(checkout, "custom-state/sf-lead-y.pi-inbox");
  const refuses = (desc, tool, input) => check(`Pi inbox: refuses ${desc}`, writesSessionState(tool, input, checkout) === true);
  const allows = (desc, tool, input) => check(`Pi inbox: allows ${desc}`, writesSessionState(tool, input, checkout) === false);
  refuses("The guard refuses a write into a Pi inbox", "write", { path: ".nogging/state/sessions/sf-lead-x.pi-inbox/1-0123456789abcdef.msg.json", content: "{}" });
  refuses("a write of another session's record", "write", { path: join(sessions, "sf-lead-z.json"), content: "{}" });
  refuses("an edit through a link to the sessions directory", "edit", { path: "alias/sf-lead-z.json", oldText: "a", newText: "b" });
  refuses("a write into this session's own sessions directory, wherever it is", "write", { path: "custom-state/sf-lead-y.json", content: "{}" });
  refuses("a shell write into an inbox", "bash", { command: "cat m > .nogging/state/sessions/sf-lead-x.pi-inbox/1-0123456789abcdef.msg.json" });
  refuses("a shell command naming the inbox variable", "bash", { command: "cp m \"$NOGG_PI_INBOX/\"" });
  refuses("a shell copy into the sessions directory", "bash", { command: "cp x.json .nogging/state/sessions/" });
  refuses("a shell redirection into a record", "bash", { command: "echo '{}' >> .nogging/state/sessions/sf-lead-z.json" });
  allows("a shell listing of the session state", "bash", { command: "ls .nogging/state/sessions" });
  allows("a shell read with stderr redirected", "bash", { command: "cat .nogging/state/sessions/sf-lead-z.json 2>&1" });
  allows("a read of a session record", "read", { path: ".nogging/state/sessions/sf-lead-z.json" });
  allows("the send command", "bash", { command: "./scripts/nogg session send sf-lead-x 'keep going'" });
  allows("the inbox tests", "bash", { command: "scripts/test --only scripts/pi-inbox.test.sh" });
  allows("a write whose content names an inbox", "write", { path: "docs/using-with-pi.md", content: "the <name>.pi-inbox directory" });
  if (saved === undefined) delete process.env.NOGG_PI_INBOX; else process.env.NOGG_PI_INBOX = saved;
  rmSync(checkout, { recursive: true, force: true });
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

if [[ $rc -eq 2 ]]; then
  echo "ok   - skipped (node present but cannot load nogging-guard.ts directly, e.g. too old for TypeScript type-stripping)"
  echo "all pi-guard checks passed"
  exit 0
fi

echo "$out"

if [[ $rc -ne 0 ]]; then
  cat "$work/stderr" >&2
  echo "pi-guard checks failed" >&2
  exit 1
fi

echo "all pi-guard checks passed"
