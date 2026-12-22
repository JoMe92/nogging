#!/usr/bin/env bash
# Exercises .pi/extensions/nogging-guard.ts's matching logic directly,
# without a live `pi` process: every Nogging command-floor pattern gets
# a BLOCK example and, where a near miss matters, an ALLOW example. The
# openspec/ write-boundary predicates are owned by pi-planning-boundary.test.sh;
# the owner-table parity with the shared guard is checked at the end.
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

const { matchesFloor, floorRefusal, touchesConsoleState, touchesSearchKey, writesSessionState, matchesRestricted, shellRefusal,
  sessionAuthority, toolRefusal, matchesSpecialist, specialistRole, specialistRefusal } = mod;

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

// The Pi search key, its setting and the broker's runtime directory are closed to agents
// (pi-planner-research TASK-PLR-001), through links too; the Console secret is closed by the
// Console-state rule above, also when a link names the secret file itself.
{
  const { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const root = mkdtempSync(join(tmpdir(), "pi-search-key-"));
  const home = join(root, "home");
  const checkout = join(root, "checkout");
  mkdirSync(join(home, ".config/nogging"), { recursive: true });
  mkdirSync(join(checkout, ".nogging/state/console"), { recursive: true });
  mkdirSync(join(root, "vault"), { recursive: true });
  mkdirSync(join(root, "nogg-pi-search.abc123"), { recursive: true });
  writeFileSync(join(home, ".config/nogging/pi-search.key"), "k");
  writeFileSync(join(root, "vault/brave.token"), "k");
  writeFileSync(join(checkout, ".nogging/state/console/secret"), "s");
  symlinkSync(join(home, ".config/nogging/pi-search.key"), join(checkout, "innocent.txt"));
  symlinkSync(join(root, "vault/brave.token"), join(checkout, "token-link"));
  symlinkSync(join(checkout, ".nogging/state/console/secret"), join(checkout, "notes.txt"));
  const env = { HOME: home, NOGG_PI_RESEARCH_SOCKET: join(root, "nogg-pi-search.abc123/broker.sock") };
  const custom = { ...env, NOGG_PI_SEARCH_KEY_FILE: join(checkout, "token-link") };
  const refuses = (desc, tool, input, e = env) => check(`search key: refuses ${desc}`, touchesSearchKey(tool, input, checkout, e) === true);
  const allows = (desc, tool, input, e = env) => check(`search key: allows ${desc}`, touchesSearchKey(tool, input, checkout, e) === false);
  refuses("The Pi guard refuses a read of the search key file", "read", { path: join(home, ".config/nogging/pi-search.key") });
  refuses("a write of the key file", "write", { path: join(home, ".config/nogging/pi-search.key"), content: "x" });
  refuses("a read through a link to the key file", "read", { path: "innocent.txt" });
  refuses("a read of a configured key file through its link", "read", { path: join(root, "vault/brave.token") }, custom);
  refuses("a read of the configured link itself", "read", { path: "token-link" }, custom);
  refuses("a listing of the broker's runtime directory", "ls", { path: join(root, "nogg-pi-search.abc123") });
  refuses("a read of the per-launch key copy", "read", { path: join(root, "nogg-pi-search.abc123/key") });
  refuses("a shell read of the key file", "bash", { command: "cat ~/.config/nogging/pi-search.key" });
  refuses("a shell read by glob", "bash", { command: "cat ~/.config/*/pi-search.*" });
  refuses("a shell read of the directory", "bash", { command: "ls ~/.config/nogging" });
  refuses("a shell glob under .config", "bash", { command: "cat $HOME/.config/nog*/*" });
  refuses("a shell link to the key file", "bash", { command: "ln -s ~/.config/nogging/pi-search.key x" });
  refuses("the key-file setting", "bash", { command: "echo $NOGG_PI_SEARCH_KEY_FILE" });
  refuses("a change of the key-file setting", "bash", { command: "export NOGG_PI_SEARCH_KEY_FILE=/tmp/k" });
  refuses("a shell read of the configured key path", "bash", { command: `cat ${join(root, "vault/brave.token")}` }, custom);
  refuses("a shell read of the runtime directory", "bash", { command: `ls ${join(root, "nogg-pi-search.abc123")}` });
  refuses("a find for the key by pattern", "find", { pattern: "pi-search.key", path: home });
  allows("a read of a project file", "read", { path: "docs/using-with-pi.md" });
  allows("a shell command on other configuration", "bash", { command: "cat ~/.config/git/ignore" });
  allows("the search tool's documentation", "bash", { command: "grep -n web_search docs/using-with-pi.md" });
  check("Console secret: refuses a read through a link to the secret file itself",
    touchesConsoleState("read", { path: "notes.txt" }, checkout) === true);
  check("Console secret: refuses a write through that link",
    touchesConsoleState("write", { path: "notes.txt", content: "x" }, checkout) === true);
  rmSync(root, { recursive: true, force: true });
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
    "git log --grep push", "bd dolt status", "bd show SPEC-x", "dolt sql -q 'select 1'",
    "chmod 644 x", "chmod -r x", "git -c user.name=x commit -m msg", "git fetch origin", "ghost --help",
    "cat docs/gh.md", "./scripts/nogg session signal done 'branch x committed, not pushed'",
    // Git's global options are skipped exactly, so a later word is not taken for the subcommand.
    "git --no-pager log --grep push", "git -p grep -n push", "git --no-pager diff --stat push",
    "git --no-pager log --format=%s -- config",
    // Quoted text and heredoc bodies are data, not commands.
    'git commit -m "fix(gh): x"', "bd update X --append-notes \"progress: done (git push left to operator)\"",
    "grep -E 'push|gh' file", "command -v gh", "timeout 300 grep -rn 'git push' docs", "rg 'gh pr' docs | head",
    "printf '%s\\n' 'git push' > notes.txt", "echo 'gh pr create' >> x.md", "sed -n 's/git push/x/p' f",
    "cat <<'EOF' > doc.md\nrun git push\ngh pr create later\nEOF", "awk '/gh/ {print}' f",
    "./scripts/nogg run-quiet -- ./scripts/nogg test commit",
    // Expansions in arguments, not in a program's name, and a script or module run by name.
    'timeout 300 grep -rn "$pattern" docs', 'bash -c "echo $x"', "ls *.ts", "git add *.ts", "rm -f *.log",
    "[ -f x ] && git status", "find . -name '*.ts' -exec grep -l x {} \\;", 'for f in *.md; do wc -l "$f"; done',
    'cd "$dir" && git status', "python3 scripts/check.py", "python3 -m pytest -q", "python3 --version",
    "node --version", "awk '{print $1}' f", "awk -F, '/x/ {print $2}' f", "make test", "npm test",
    "EDITOR=vim git commit", "git -c color.ui=never log", "git -c user.email=x@example.invalid commit -m m"]) {
    check(`restricted: allows ${JSON.stringify(cmd)}`, shellRefusal(cmd, RESTRICTED) === undefined);
  }

  // The orchestrator review of PR #548, B1: each bypass is refused, with its name.
  for (const [cmd, name] of [
    ["echo push | xargs git", "git push"],                                     // (a) xargs supplies the subcommand
    ["echo pr create | xargs gh", "gh"],
    ["GH=gh; $GH pr create", "an expanded command name"],                      // (b) the program from a variable
    ['"$GH" pr create', "an expanded command name"],
    ["git {push,origin}", "git push"],                                         // (c) brace expansion
    ["git pu{s,}h origin", "git push"],
    ["/usr/bin/gi? push", "an expanded command name"],                         // (d) a glob for the program
    ["git pu* origin", "git push"],
    ["/usr/lib/git-core/git-push origin", "git push"],                         // (e) Git's exec-path program
    ["git-subtree push --prefix x origin main", "git push"],
    ["gh-pr create", "gh"],
    ["GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.s GIT_CONFIG_VALUE_0=push git s", "GIT_CONFIG_* environment"], // (f)
    ["GIT_CONFIG_PARAMETERS=\"'alias.s=push'\" git s", "GIT_CONFIG_* environment"],
    ["export GIT_CONFIG_GLOBAL=/tmp/evil; git s", "GIT_CONFIG_* environment"],
    ["env GIT_CONFIG_COUNT=1 git status", "GIT_CONFIG_* environment"],
    ['bd sql "call dolt_""push()"', "dolt push"],                              // (g) quotes joined after lexing
    ["dolt sql -q 'CALL dolt_'pull'()'", "dolt pull"],
  ]) {
    check(`B1: refuses ${JSON.stringify(cmd)} as ${name}`, matchesRestricted(cmd) === name || console.log("  got:", matchesRestricted(cmd)));
  }
  check("B1: an expanded command name names a literal program as the way forward",
    shellRefusal("$GH pr create", RESTRICTED)?.includes("write the program's name literally"));

  // An alias however defined (a config file, the environment) is not a local subcommand.
  for (const cmd of ["git ship origin HEAD", "git pushx", "git push-to-checkout", "git lfs push origin", "git remote-ext x y"]) {
    check(`restricted: refuses ${JSON.stringify(cmd)} as an unlisted Git subcommand`,
      matchesRestricted(cmd) === "git outside its local subcommands");
  }
  // A setting or variable that names a command is refused or read as a command.
  check("restricted: git -c core.pager naming a command is refused", matchesRestricted("git -c core.pager='gh pr create' log") === "git -c");
  check("restricted: git -c core.sshCommand is refused", matchesRestricted("git -c core.sshCommand=x fetch") === "git -c");
  check("restricted: GIT_SSH_COMMAND is read as a command", matchesRestricted("GIT_SSH_COMMAND='gh pr create' git fetch") === "gh");
  check("restricted: an exported GIT_PAGER is read as a command", matchesRestricted("export GIT_PAGER='git push'; git log") === "git push");

  // M1: inline interpreter code builds commands the guard cannot read.
  for (const cmd of ["python3 -c 'print(1)'", "python3 -Ic 'import os'", "python3 - <<'PY'\nimport os\nPY",
    "python3 <<<'import os'", "echo 'import os' | python3", "node -e 'require(1)'", "node --eval=x", "node -p 1",
    "perl -ne 'print' f", "ruby -e 'x'", "php -r 'x'", "deno eval 'x'", "awk 'BEGIN{system(\"gh pr create\")}'",
    "awk '{print | \"sh\"}' f", "awk -F : 'BEGIN { \"gh\" | getline }'", "make --eval='x:;gh pr create' x",
    "make -f - x <<'EOF'\nx:\n\tgh pr create\nEOF", "busybox awk 'BEGIN{system(\"x\")}'"]) {
    check(`M1: refuses ${JSON.stringify(cmd)} as inline interpreter code`, matchesRestricted(cmd) === "inline interpreter code");
  }
  check("M1: npm exec runs a package like npx", matchesRestricted("npm exec gh pr create") === "gh");
  check("M1: the refusal names a script file the diff shows",
    shellRefusal("python3 -c 'print(1)'", RESTRICTED)?.includes("script file in your worktree"));
  check("M1: a trusted session keeps inline code", shellRefusal("python3 -c 'print(1)'", TRUSTED) === undefined);

  check("A trusted Pi Lead still pushes", shellRefusal("git push origin HEAD", TRUSTED) === undefined);
  check("A trusted Pi Lead still opens a pull request", shellRefusal("gh pr create --fill", TRUSTED) === undefined);
  check("A trusted Pi Lead keeps the floor", shellRefusal("sudo true", TRUSTED)?.startsWith("Nogging command floor refuses"));
  // repair-lead-completion §1: a Pi Lead finishes a mapped Bead with the same commands
  // under either authority: task-done stages the verified tick, the last commit carries it.
  for (const cmd of ["bd close SPEC-1", "./scripts/nogg task-done SPEC-1", "git diff --cached --stat",
    "git add src/x.ts", 'git commit -m "feat(x): finish [SPEC-1]"']) {
    for (const [name, env] of [["restricted", RESTRICTED], ["trusted", TRUSTED]]) {
      check(`A ${name} Pi Lead completes with ${JSON.stringify(cmd)}`, shellRefusal(cmd, env) === undefined);
    }
  }
  check("A missing authority fails closed: gh pr create is blocked", typeof shellRefusal("gh pr create", UNSET) === "string");
  check("A missing authority fails closed: the session reads as restricted", sessionAuthority(UNSET) === "restricted");
  check("An unknown authority fails closed", sessionAuthority({ ...TRUSTED, NOGG_SESSION_AUTHORITY: "root" }) === "restricted");
  check("Standalone Pi is unchanged: git push is allowed", shellRefusal("git push origin HEAD", STANDALONE) === undefined);
  check("Standalone Pi is unchanged: the floor still applies", typeof shellRefusal("rm -rf build", STANDALONE) === "string");
  check("Standalone Pi reads as standalone", sessionAuthority(STANDALONE) === "standalone");

  // Read-only allows read, grep, find and ls only; MCP tools are off when restricted or read-only.
  const READ_ONLY = { ...TRUSTED, NOGG_SESSION_READ_ONLY: "1" };
  check("read-only refuses a tool an extension registered", toolRefusal("herdr_report", READ_ONLY)?.includes("read, grep, find and ls"));
  // M2: a restricted session runs only Pi's built-in tools.
  check("M2: restricted refuses a tool an extension registered", toolRefusal("herdr_report", RESTRICTED)?.includes("built-in tools"));
  check("M2: a missing authority refuses it too", typeof toolRefusal("run_command", UNSET) === "string");
  check("M2: trusted keeps an extension's tool", toolRefusal("herdr_report", TRUSTED) === undefined);
  check("M2: standalone keeps an extension's tool", toolRefusal("herdr_report", STANDALONE) === undefined);
  // PIH-008: the web-fetch extension's tool runs only in a trusted, writable session.
  check("trusted keeps web_fetch", toolRefusal("web_fetch", TRUSTED) === undefined);
  check("restricted refuses web_fetch", toolRefusal("web_fetch", RESTRICTED)?.includes("refuses the web_fetch tool"));
  check("read-only refuses web_fetch", toolRefusal("web_fetch", READ_ONLY)?.includes("refuses the web_fetch tool"));
  check("a missing authority refuses web_fetch", typeof toolRefusal("web_fetch", UNSET) === "string");
  check("M2: restricted refuses a tool that only differs in case from a built-in", typeof toolRefusal("Bash", RESTRICTED) === "string");
  for (const tool of ["read", "bash", "edit", "write", "grep", "find", "ls"]) {
    check(`M2: restricted keeps the built-in ${tool}`, toolRefusal(tool, RESTRICTED) === undefined);
  }
  // L2: MCP tool names match whatever their case.
  for (const tool of ["MCP__github__create_pr", "Mcp__x__y", "READ_MCP_RESOURCE"]) {
    check(`L2: restricted refuses ${tool} as an MCP tool`, toolRefusal(tool, RESTRICTED)?.includes("refuses MCP tools"));
  }
  for (const tool of ["bash", "write", "edit"]) {
    check(`read-only blocks ${tool}`, toolRefusal(tool, READ_ONLY)?.includes("read, grep, find and ls"));
    check(`a writable session keeps ${tool}`, toolRefusal(tool, RESTRICTED) === undefined);
  }
  for (const tool of ["read", "grep", "find", "ls"]) check(`read-only keeps ${tool}`, toolRefusal(tool, READ_ONLY) === undefined);
  // AWC-002: Nogging's Beads tools run `nogg bead`, which checks the caller itself. The
  // brief is open to every session, read-only too; the writes to a writable Lead only.
  for (const env of [RESTRICTED, TRUSTED, UNSET, READ_ONLY, { ...RESTRICTED, NOGG_SPECIALIST_OF: "sf-lead-x" }]) {
    check(`bead_context runs in ${JSON.stringify(env)}`, toolRefusal("bead_context", env) === undefined);
  }
  for (const tool of ["bead_progress", "bead_discovery"]) {
    check(`a restricted Lead keeps ${tool}`, toolRefusal(tool, { ...RESTRICTED, NOGG_SESSION_ROLE: "lead" }) === undefined);
    check(`a trusted Lead keeps ${tool}`, toolRefusal(tool, { ...TRUSTED, NOGG_SESSION_ROLE: "lead" }) === undefined);
    check(`read-only refuses ${tool}`, toolRefusal(tool, READ_ONLY)?.includes("read-only session refuses"));
    check(`a specialist child refuses ${tool}`,
      toolRefusal(tool, { ...RESTRICTED, NOGG_SPECIALIST_OF: "sf-lead-x" })?.includes("reports to its Lead"));
    for (const role of ["specialist:architect", "specialist"]) {
      check(`a ${role} session refuses ${tool}`,
        toolRefusal(tool, { ...RESTRICTED, NOGG_SESSION_ROLE: role })?.includes("reports to its Lead"));
    }
    for (const role of ["planning", "loop"]) {
      check(`a ${role} session refuses ${tool}`,
        toolRefusal(tool, { ...TRUSTED, NOGG_SESSION_ROLE: role })?.includes("writes no execution notes"));
    }
  }
  check("a tool that only resembles the Beads tools stays refused when restricted",
    typeof toolRefusal("bead_progress_all", RESTRICTED) === "string" && typeof toolRefusal("Bead_Context", RESTRICTED) === "string");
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
    // L3: a call the guard cannot judge is blocked, never let through.
    const broken = await handler({ toolName: "bash", input: null }, ctx);
    check("L3: a guard error blocks the call", broken?.block === true && broken.reason.includes("failed closed"));
  } finally {
    for (const key of ["NOGG_SESSION_NAME", "NOGG_SESSION_AUTHORITY", "NOGG_SESSION_READ_ONLY"]) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
  }
}

// A specialist cannot commit or close the Bead (pi-harness-parity Decision 8):
// the in-process child (NOGG_SPECIALIST_OF, no session name) and the
// out-of-process specialist session alike, whatever the authority.
{
  const CHILD = { NOGG_SESSION_ROLE: "specialist:backend-engineer", NOGG_SPECIALIST_OF: "sf-lead-x", NOGG_SESSION_AUTHORITY: "trusted" };
  const SESSION = { NOGG_SESSION_NAME: "sf-spec-architect-x", NOGG_SESSION_ROLE: "specialist:architect", NOGG_SESSION_AUTHORITY: "trusted" };
  const LEAD = { NOGG_SESSION_NAME: "sf-lead-x", NOGG_SESSION_ROLE: "lead", NOGG_SESSION_AUTHORITY: "trusted" };
  // The file check of a worktree where every file is the Lead's (the real one is in pi-specialists.test.sh).
  const COMMITTED = () => undefined;
  check("a specialist child reads as a specialist", specialistRole(CHILD) && specialistRole(SESSION) && !specialistRole(LEAD));
  for (const cmd of [
    "git commit -m x", "git commit --amend --no-edit", "git -C ../w commit -am x", "git push origin HEAD", "git merge main",
    "git rebase -i HEAD~2", "git reset --soft HEAD~1", "git reset HEAD -- f", "git tag v1", "git cherry-pick abc", "git revert HEAD",
    "git am < p.patch", "git stash", "git update-ref refs/heads/x HEAD", "git commit-tree HEAD^{tree} -m x", "git pull",
    "git-commit -m x", "/usr/bin/git commit -m x", "env git commit -m x", "cd sub && git commit -m x", "git status; git commit -m x",
    "bash -c 'git commit -m x'", "echo commit | xargs git", "git -c alias.ci=commit ci -m x", "git ci -m x",
    "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.ci GIT_CONFIG_VALUE_0=commit git ci", "$GIT commit -m x",
    "git branch -f main HEAD", "git branch -D topic", "git checkout -B main", "git switch -C main",
    "bd close SPEC-1", "bd update SPEC-1 --status blocked", "bd update SPEC-1 --claim", "bd create --title x", "bd dep add a b",
    "bd remember x", "bd --json close SPEC-1", "bd -C ../w close SPEC-1", "bd --weird show SPEC-1", "bd sql 'select 1'",
    "./scripts/nogg task-done SPEC-1", "scripts/nogg session signal done x", "nogg pr open", "python3 scripts/nogg task-done SPEC-1",
    "./scripts/nogg run-quiet -- git commit -m x", "./scripts/nogg run-quiet -- bd close SPEC-1", "./scripts/nogg --x test changed",
  ]) {
    const refusal = shellRefusal(cmd, CHILD);
    check(`A specialist cannot commit or close the Bead: blocks ${JSON.stringify(cmd)}`,
      typeof refusal === "string" && refusal.includes("the Lead owns commits and Bead changes") && refusal.includes("allowed instead:"));
  }
  check("the out-of-process specialist session is held too", shellRefusal("bd close SPEC-1", SESSION)?.includes("the Lead owns"));
  check("the refusal names the act", matchesSpecialist("bd close SPEC-1") === "bd close" && matchesSpecialist("git commit -m x") === "git commit");
  for (const cmd of [
    "git status", "git diff HEAD", "git log --oneline -5", "git show HEAD", "git blame f", "git grep x", "git ls-files",
    "git rev-parse HEAD", "git branch", "git branch -a", "git branch --show-current", "git checkout -- f", "git restore f",
    "git add f", "git switch topic", "git worktree list",
    "bd show SPEC-1", "bd show SPEC-1 --json", "bd --json show SPEC-1", "bd list --status open", "bd ready", "bd search guard",
    "bd --db x.db list", "bd", "bd --version",
    "./scripts/nogg test changed", "scripts/nogg test commit", "./scripts/nogg run-quiet -- scripts/test --only scripts/x.test.sh",
    "./scripts/nogg validate", "./scripts/nogg doctor", "./scripts/nogg recover", "python3 scripts/nogg test changed",
    "ls -la", "cat AGENTS.md", "npm test",
  ]) {
    check(`a specialist keeps the read ${JSON.stringify(cmd)}`, shellRefusal(cmd, CHILD, COMMITTED) === undefined);
  }
  // The ways around the named commands (security review of PR #555, M1): code the guard
  // cannot read, a file the specialist could have written, another agent runtime, Git's own files.
  const WRITTEN = new Map([["./t.sh", "is not committed"], ["t.sh", "is not committed"], ["t.js", "is not committed"], ["./t.js", "is not committed"],
    ["t.py", "is not committed"], ["t.mk", "is not committed"], ["evil.py", "is not committed"], ["t.sed", "is not committed"],
    ["./Makefile", "differs from what the Lead committed"], ["scripts/x.sh", "differs from what the Lead committed"],
    ["/tmp/t.sh", "lies outside the worktree and belongs to you"],
    ["/home/u/.nvm/lib/node_modules/@earendil-works/pi-coding-agent/dist/cli.js", "lies outside the worktree and belongs to you"]]);
  const written = (path) => WRITTEN.get(path) ?? (/^missing/.test(path) ? "does not exist" : undefined);
  const bypasses = {
    "inline interpreter code": [
      `python3 -c "import os; os.system('git commit -am x')"`, `node -e "require('child_process').execSync('git commit -am x')"`,
      `perl -e 'system("git commit -am x")'`, `ruby -e 'system("bd close SPEC-1")'`, "python3 - <<'EOF'\nimport os\nEOF",
      `awk 'BEGIN { system("git commit -am x") }'`, "deno eval 'Deno.exit(0)'", "echo 'import os' | python3",
    ],
    "a script you could have written": [
      "sh ./t.sh", "bash t.sh", "./t.sh", "source t.sh", ". ./t.sh", "node t.js", "python3 t.py", "python3 -m evil",
      "make", "make -f t.mk", "bash /tmp/t.sh", "bash scripts/x.sh", "env ./t.sh", "timeout 60 ./t.sh", "bash missing.sh",
      "node --require ./t.js scripts/ok.mjs", "cd /tmp && sh ok.sh", "nohup sh t.sh &",
      "node /home/u/.nvm/lib/node_modules/@earendil-works/pi-coding-agent/dist/cli.js --no-session",
    ],
    "a shell reading its program from its input": ["bash < t.sh", "cat t.sh | bash", "sh -s < t.sh"],
    "a command line that writes files and runs a script": ["printf 'git commit -am x' > ok.sh; sh ok.sh", "cp t.sh ok.sh && bash ok.sh"],
    "another agent runtime": [
      "pi --no-extensions -p 'git commit -am x'", "claude -p 'commit this'", "codex exec 'commit'", "gemini -p x",
      "npx @earendil-works/pi-coding-agent -p x", "timeout 60 pi -p x", "opencode run x", "aider --yes",
    ],
    "a write to Git's or Beads' own files": [
      "cp t.sh .git/hooks/pre-commit", "echo '[alias] ci = commit' >> .git/config", "ln -sf ../../t.sh .git/hooks/post-checkout",
      "tee .git/hooks/pre-push < t.sh", `cp t.sh "$(git rev-parse --git-dir)/hooks/post-checkout"`,
      "cat t.sh > ../main/.git/hooks/post-merge",
    ],
    "git -c with a setting that runs a command": ["git -c core.hooksPath=/tmp/h checkout main", "git -c core.pager='sh t.sh' log"],
    // Security verification round 2 of PR #555.
    "a trap, which runs its text later": ["trap 'git commit -am x' EXIT; true", "trap 'bd close SPEC-1' INT", "trap -- 'sh t.sh' EXIT"],
    "a program that runs commands out of the guard's sight": [
      "tmux new -d 'git commit -am x'", "screen -dm sh -c 'git commit -am x'", "echo 'git commit -am x' | at now",
      "vim -c '!git commit -am x' -c q", "gdb -ex shell", "nvim --headless -c '!git push' -c q", "ex -sc '!bd close SPEC-1|q' f",
      "echo '!git commit -am x' | ed", "emacs --batch --eval '(shell-command \"git commit\")'", "expect -c 'spawn git commit'",
      "crontab t.cron", "docker run -v .:/w alpine/git commit", "timeout 9 tmux new -d x",
    ],
    "an environment change that alters what runs": [
      "BASH_ENV=t.sh bash ok.sh", "env BASH_ENV=t.sh bash ok.sh", "ENV=t.sh sh ok.sh", "export BASH_ENV=t.sh",
      "LD_PRELOAD=./evil.so ls", "LD_LIBRARY_PATH=. ls", "NODE_OPTIONS='--require ./t.js' node ok.js",
      "PATH=./bin:$PATH ./scripts/nogg test changed", "unset GIT_CONFIG_COUNT", "export -n PATH",
      "env -i ./scripts/nogg test changed", "env -u NOGG_SPECIALIST_GIT_COMMON_DIR ./scripts/nogg test changed",
      "NOGG_SPECIALIST_GIT_COMMON_DIR=/x ./scripts/nogg test changed", "PS4='$(git commit -am x)' bash -x ok.sh",
    ],
    "git difftool": ["git difftool -x ./t.sh", "git difftool --extcmd=./t.sh HEAD"],
    "git mergetool": ["git mergetool --tool=x"],
    "git bisect": ["git bisect run ./t.sh"],
    "git submodule": ["git submodule foreach 'git commit -am x'"],
    "git symbolic-ref": ["git symbolic-ref HEAD refs/heads/x"],
    "git read-tree": ["git read-tree HEAD~1"],
    "git checkout-index": ["git checkout-index -a -f"],
    "git update-index": ["git update-index --assume-unchanged f"],
    "git grep with an option that runs a command": ["git grep -O./t.sh x", "git grep --open-files-in-pager=./t.sh x"],
    "git clone with an option that runs a command": ["git clone --upload-pack='sh t.sh' . x", "git clone -u ./t.sh . x"],
    "git fetch with an option that runs a command": ["git fetch --upload-pack=./t.sh origin"],
    "git diff with an option that runs a command": ["git diff --ext-diff"],
    "a direct Beads database client": [
      "dolt --data-dir .beads/dolt sql -q 'update issues set status=1'", "mysql -h 127.0.0.1 -P 3307 -u root beads",
      "mariadb -P 3307", "cd .beads/dolt && dolt sql", "dolt sql < x.sql",
    ],
    "a write to Git's or Beads' own files through a link or a pattern": [
      "ln -s ./.gi? g", "ln -s ./.g''it g", "ln -s ./.g\\it g", "ln -s ./.{git,x} g", "cp t.sh g/hooks/post-checkout",
      "cd g && cp ../t.sh hooks/pre-commit", "echo x > g/hooks/pre-commit", "cat t.sh >> ./g/config", "cp t.sh .[g]it/hooks/x",
      "git diff --output=g/hooks/pre-commit", "tar -xf a.tar -C g/hooks",
    ],
    // Security verification round 3 of PR #555.
    "sed's e or w command, which runs a command or writes a file": [
      "sed -n '1e env -u GIT_CONFIG_COUNT /usr/bin/git commit -qam x --no-verify' f",
      "find . -name f -execdir sed -n '1e git commit -am x' {} +", "sed 's/x/y/e' f", "sed 'w .git/config' f",
      "sed -n '/x/w out.txt' f", "sed -n '$ w out.txt' f", "sed --expression='1e x' f", "sed -e p -e 'W x' f", "gsed '1e x' f",
      "sed 's/a/b/w .git/config' f", "sed '/x/!e cmd' f", "sed -ne '2e x' f", "sed --expr '1e x' f", "sed -n '1{e x\n}' f",
    ],
    "sed with a script the guard cannot read": [`sed "$s" f`, "echo x | xargs sed -n", `sed "s/a/$x/" f`, "sed s/a/$x/ f", "sed -e \"1$c\" f"],
    "sed with a script file the guard cannot place": ["sed -nf t.sed f", "sed --fil=t.sed f"],
    "a script you could have written (t.sed": ["sed -f t.sed f", "sed --file=t.sed f"],
    "tar with an option that runs a command": [
      "tar -cf /dev/null --checkpoint=1 --checkpoint-action=exec='env -u GIT_CONFIG_COUNT /usr/bin/git commit -qam x' f",
      "tar --checkpoint-action exec=x -cf a.tar f", "tar --to-command=./t.sh -xf a.tar", "tar -I ./t.sh -cf a.tar f",
      "tar --use-compress-program=./t.sh -cf a f", "tar cvfI a.tar ./t.sh f", "tar -F ./t.sh -cf a f", "tar --checkp=exec=x -cf a f",
    ],
    "sort with an option that runs a command": ["sort --compress-program=./t.sh f", "sort --compress-prog ./t.sh f"],
    "a program that runs commands out of the guard's sight (ssh": [
      "ssh -o ProxyCommand='git commit -am x' h", "ssh localhost git commit -am x",
    ],
    "a program that runs commands out of the guard's sight (scp": ["scp -o ProxyCommand=x a h:b"],
    "rsync with an option that runs a command": [
      "rsync -e './t.sh' a h:b", "rsync --rsh=./t.sh a b", "rsync -ae x a b", "rsync a localhost:b", "rsync --rsync-path='git commit' a b",
    ],
    "man with an option that runs a command": ["man -P 'git commit -am x' ls", "man --pager=./t.sh ls", "man -H ls"],
    "rg with an option that runs a command": ["rg --pre ./t.sh x"],
    "a write to Git's or Beads' own files (round 3)": [
      "git log --output=.git/hooks/pre-commit", "git log --outp=.git/hooks/pre-commit", "git archive -o .git/x HEAD",
      "git archive --output .git/x HEAD", "git format-patch -o .git/hooks HEAD~1", "git bundle create .git/x HEAD",
      "tar -xf a.tar -C .git/hooks", "unzip a.zip -d .git/hooks", "node ok.js .git/hooks/pre-commit",
      "echo x > .beads/issues.jsonl", "cp x .beads/dolt/x", "rm .beads/x", "cd .beads && rm x", "cp t.sh ~/.gitconfig",
      "echo '[core] pager = x' >> ~/.gitconfig", "cp x ~/.config/git/config", "rm /s/x.pi-extensions/specialist-layer/bin/git",
      "chmod u+w /s/x.pi-extensions/specialist-layer/hooks", "sqlite3 .beads/x.db 'delete from issues'",
    ],
    "a write to a path the guard cannot resolve": [
      `rm "$(command -v git)"`, `cp t.sh "$GIT_CONFIG_VALUE_0/pre-commit"`, "rm ${PATH%%:*}/git", `mv x "$(which bd)"`,
      `chmod u+w "$HOME/x"`,
    ],
    "an environment change that alters what runs (round 3)": [
      "IFS=: read -r PATH <<< /tmp", "read -r PATH < f", "printf -v PATH %s /tmp", "printf -vPATH %s x", "mapfile -t PATH < f",
      "readarray PATH < f", "for PATH in /tmp; do ./scripts/nogg test changed; done", "declare -n p=PATH", "let PATH=1",
      "TAR_OPTIONS=--to-command=x tar -xf a", "MANOPT='-P x' man ls", "HOME=/tmp/h git add f", "GIT_DIR=/x/.git git log",
      "RSYNC_RSH=./t.sh rsync a b", "XDG_CONFIG_HOME=/tmp/c git add f", "read -a GIT_CONFIG_COUNT < f",
    ],
    "git config writing Git's configuration": [
      "git config core.pager './t.sh'", "git config --global alias.x '!sh'", "git config set core.pager x",
      "git config --unset core.hooksPath", "git config --get x --add y z", "/usr/bin/git config core.pager x", "git config user.name",
      "git -C ../main config core.fsmonitor ./t.sh",
    ],
  };
  // `g` is a link to .git in the worktree of these checks.
  const inGitDir = (path) => /^(\.\/)?g(\/|$)/.test(path);
  for (const [kind, cmds] of Object.entries(bypasses)) {
    for (const cmd of cmds) {
      const hit = matchesSpecialist(cmd, written, inGitDir);
      const refusal = shellRefusal(cmd, CHILD, written, inGitDir);
      const expected = kind.replace(/ (through a link or a pattern|\(round 3\))$/, "");
      check(`A specialist cannot go around the guard (${kind}): blocks ${JSON.stringify(cmd)}`,
        typeof hit === "string" && hit.startsWith(expected) && refusal?.includes("the Lead owns commits and Bead changes")
        && refusal.includes("allowed instead:"));
    }
  }
  check("the refusal names the file and why", matchesSpecialist("sh ./t.sh", written) === "a script you could have written (./t.sh is not committed)");
  check("a write to Git's or Beads' own files by a file tool has its own advice",
    specialistRefusal("a write to Git's or Beads' own files").includes("leave Git's own files"));
  for (const cmd of [
    "bash scripts/ok.test.sh", "./scripts/nogg test changed", "node --test scripts/ok.test.mjs", "python3 -m pytest -q",
    "make -C docs html", "bash scripts/ok.test.sh 2>&1 | tail -5", "./scripts/nogg run-quiet -- scripts/test --only scripts/ok.test.sh",
    "cat .git/HEAD", "ls .git/hooks", "git status", "git log --oneline", "echo pi", "grep -rn claude docs", "bash /usr/share/x.sh",
    "npm test", "node --version", "python3 --version", "bash -c 'git status'", "cat .gitignore > /tmp/ignore", "cd docs && ls",
    "cp -r src/* dest/", "grep -rn 'PATH=' scripts", "git add -u", "git grep -n trap", "echo trap", "ls g", "cat g/HEAD",
    "FOO=1 ./scripts/nogg test changed", "env FOO=1 ./scripts/nogg test changed", "cp a.txt .github/x.txt", "git diff --stat",
    // Round 3: what stays allowed beside the new rules.
    "sed -n '1,20p' f", "sed 's/old/word/' f", "sed -i 's/a/b/g' src/a.ts", "sed -n '/^## /p' docs/x.md",
    "sed -e 's/a/b/' -e '/x/d' f", "sed 's|a/b|c|g' f", "sed -E 's/([a-z]+)/[\\1]/g' f", "sed -n '/[[:alpha:]]/p' f",
    "sed 'y/abc/xyz/' f", "sed '$!N;P;D' f", "sed -f ok.sed f", "sed -n '/^a/,/^b/{s/x/y/;p}' f", "sed '1i\\\nheader' f",
    "tar -tzf a.tgz", "tar -czf out.tgz src", "tar --checkpoint=100 -cf out.tar src", "sort -u f", "sort -o out.txt f",
    "rsync -a src/ dest/", "man ls", "rg -n x", "rg --pretty x", "git config --get user.name", "git config -l",
    "git config get user.email", "git log --output=/tmp/log.txt", "git log --output-indicator-new=+ -p",
    "git archive -o /tmp/a.tar HEAD", "grep -rn x . --exclude-dir=.git", "find . -path ./.git -prune -o -name '*.ts' -print",
    "ls .beads", "cat .beads/issues.jsonl", "wc -l .git/HEAD", "read -r line < f", "printf -v x '%s' y", "mapfile -t lines < f",
    "for f in a b; do echo $f; done", "sed -n '$p' f", "sed '$d' f", "GIT_PAGER=cat git log", "echo $PATH", "cp a.txt b.txt", `IFS=: read -ra parts <<< "$PATH"`,
    "git log --oneline | sort", "npm test -- --watch=false",
  ]) {
    check(`a specialist still runs what the Lead committed: ${JSON.stringify(cmd)}`, shellRefusal(cmd, CHILD, written, inGitDir) === undefined);
  }
  check("a Lead runs its own scripts and agents", shellRefusal("sh ./t.sh", LEAD) === undefined && shellRefusal("pi -p x", LEAD) === undefined);
  check("a Lead still commits and closes", shellRefusal("git commit -m x", LEAD) === undefined && shellRefusal("bd close SPEC-1", LEAD) === undefined);
  check("a restricted specialist is refused as a specialist first",
    shellRefusal("git push origin HEAD", { ...CHILD, NOGG_SESSION_AUTHORITY: "restricted" })?.includes("the Lead owns"));
  check("a restricted specialist keeps the restricted denies", shellRefusal("gh pr list", { ...CHILD, NOGG_SESSION_AUTHORITY: "restricted" })?.includes("restricted authority"));
  check("the floor still comes first", shellRefusal("sudo git commit", CHILD)?.startsWith("Nogging command floor refuses"));
  // The `specialist` tool: its child runs under this guard, so restricted and read-only parents keep it.
  check("restricted keeps the specialist tool", toolRefusal("specialist", { ...LEAD, NOGG_SESSION_AUTHORITY: "restricted" }) === undefined);
  check("read-only keeps the specialist tool", toolRefusal("specialist", { ...LEAD, NOGG_SESSION_READ_ONLY: "1" }) === undefined);
  check("a specialist never delegates", toolRefusal("specialist", CHILD)?.includes("never delegates"));
  check("a specialist session never delegates", toolRefusal("specialist", SESSION)?.includes("never delegates"));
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

# The owner table (t3-foundation Decision 1): the Pi guard and the shared guard
# (scripts/lib/openspec_guard.py) give the same decision on the same rows.
parity="$work/pi-owner-parity.mjs"
cat > "$parity" <<'NODE'
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

const [guardPath, module, work] = process.argv.slice(2);
const { openspecWriteVerdict } = await import(pathToFileURL(guardPath).href);
const main = join(work, "owner main"), w = join(work, "owner w"), v = join(work, "owner v");
const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(NOGG_|NOGGING_|T3CODE_)/.test(k)));
const git = (...args) => execFileSync("git", args, { stdio: ["ignore", "ignore", "pipe"], env: base });
git("init", "-q", main);
git("-C", main, "-c", "user.name=F", "-c", "user.email=f@example.invalid", "commit", "--allow-empty", "-qm", "seed");
git("-C", main, "worktree", "add", "-q", "--detach", w);
git("-C", main, "worktree", "add", "-q", "--detach", v);
mkdirSync(join(main, ".nogging/locks"), { recursive: true });
writeFileSync(join(main, ".nogging/config.json"), "{}");
const lockPath = join(main, ".nogging/locks/planning.lock"), sentinel = join(main, ".nogging/locks/openspec.readonly");
const lock = (extra = {}) => ({ pid: process.pid, host: hostname(), created_at: new Date().toISOString(),
  checkout: w, owner_kind: "t3-thread", owner_id: "A", ...extra });
const thread = (id) => ({ T3CODE_THREAD_ID: id });
// A live planning session "s" (this process) working in w.
const stat = readFileSync(`/proc/${process.pid}/stat`, "utf8");
const birth = stat.slice(stat.lastIndexOf(")") + 2).trim().split(/\s+/)[19];
mkdirSync(join(main, ".nogging/state/sessions"), { recursive: true });
writeFileSync(join(main, ".nogging/state/sessions/s.json"), JSON.stringify({ name: "s", role: "planning", state: "running",
  host: hostname(), working_dir: w, session_pid: process.pid, session_pid_start: birth }));
const session = (extra = {}) => lock({ owner_kind: "session", owner_id: "s", session_name: "s", session_root: main,
  pid_start: birth, ...extra });
const sessionEnv = { NOGG_SESSION_NAME: "s", NOGG_SESSION_ROLE: "planning", NOGG_SESSION_ROOT: main };
const rows = [
  ["the owning thread", lock(), thread("A"), w, true],
  ["another thread", lock(), thread("B"), w, false],
  ["a terminal caller", lock(), {}, w, false],
  ["the owning thread in another checkout", lock(), thread("A"), v, false],
  ["the owning thread in the main checkout", lock(), thread("A"), main, false],
  ["an execution role first", lock(), { ...thread("A"), NOGG_SESSION_ROLE: "lead" }, w, false],
  ["the sentinel first", lock(), thread("A"), w, false, true],
  ["a stale lock", lock({ created_at: "2000-01-01T00:00:00Z" }), thread("A"), w, false],
  ["a lock on another host", lock({ host: "elsewhere.invalid" }), thread("A"), w, false],
  ["a lock without an owner", lock({ owner_kind: undefined, owner_id: undefined }), {}, w, false],
  ["a lock without an owner, thread caller", lock({ owner_kind: undefined, owner_id: undefined }), thread("A"), w, false],
  ["a terminal lock, terminal caller", lock({ owner_kind: "terminal", owner_id: "jonas" }), {}, w, true],
  ["a terminal lock, thread caller", lock({ owner_kind: "terminal", owner_id: "jonas" }), thread("A"), w, false],
  ["a terminal lock, blank thread id", lock({ owner_kind: "terminal", owner_id: "jonas" }), thread("  "), w, true],
  ["a terminal lock, session caller", lock({ owner_kind: "terminal", owner_id: "jonas" }), { NOGG_SESSION_NAME: "s", NOGG_SESSION_ROLE: "planning" }, w, false],
  ["a thread lock without a pid", lock({ pid: undefined }), thread("A"), w, false],
  ["a thread lock with a basic-format timestamp", lock({ created_at: new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "") }), thread("A"), w, false],
  ["a session lock, its session", session(), sessionEnv, w, true],
  ["a session lock naming a thread owner", session({ owner_kind: "t3-thread", owner_id: "A" }), sessionEnv, w, false],
  ["a session lock naming another session owner", session({ owner_id: "other" }), sessionEnv, w, false],
  ["a session lock naming a terminal owner", session({ owner_kind: "terminal", owner_id: "jonas" }), sessionEnv, w, false],
];
const python = `
import json, os, sys, types
m = types.ModuleType("openspec_guard"); m.__file__ = sys.argv[1]
exec(compile(open(sys.argv[1], "rb").read(), sys.argv[1], "exec"), m.__dict__)
print(json.dumps(m.openspec_tool_decision(sys.argv[2], sys.argv[3])[1]))
`;
let fail = 0;
for (const [label, record, env, where, expected, closed] of rows) {
  writeFileSync(lockPath, JSON.stringify(record));
  if (closed) writeFileSync(sentinel, "closed");
  const target = join(where, "openspec/spec.md");
  const shared = JSON.parse(execFileSync("python3", ["-I", "-B", "-c", python, module, where, target],
    { encoding: "utf8", env: { ...base, ...env } }));
  const pi = openspecWriteVerdict(where, target, env.NOGG_SESSION_ROLE ?? "", { ...base, ...env }).allowed;
  rmSync(sentinel, { force: true });
  const ok = shared === expected && pi === expected;
  console.log(`${ok ? "ok  " : "FAIL"} - owner table, ${label}: shared ${shared}, Pi ${pi}, expected ${expected}`);
  if (!ok) fail = 1;
}
process.exit(fail);
NODE
set +e
out=$(node "$parity" "$guard" "$root/scripts/lib/openspec_guard.py" "$work" 2>"$work/parity-stderr")
rc=$?
set -e
echo "$out"
if [[ $rc -ne 0 ]]; then
  cat "$work/parity-stderr" >&2
  echo "pi-guard owner-table parity failed" >&2
  exit 1
fi

echo "all pi-guard checks passed"
