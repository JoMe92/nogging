# Security and threat model

Nogging coordinates coding agents inside a Git repository. It is not a security
sandbox and it does not make an untrusted repository, agent, prompt, dependency,
or host safe. Use the least authority that can complete the work, inspect the
installed files, and keep credentials outside the repository.

Read this guide before enabling `--full-access`, a background service, or the
always-on Orchestration Agent.

## What Nogging installs and runs

`init` can install repository instructions (`AGENTS.md`, and an import line in a `CLAUDE.md` you keep), agent
configuration under `.claude/`, `.codex/`, and `.pi/`, Git hooks, executable
scripts, user documentation, and rendered systemd user units. Agent instructions
and hooks affect future work in the repository; review their diffs before use.
Existing configuration is merged where documented, and Nogging's hooks
are composed into an active `.beads/hooks`, but any other `core.hooksPath` can
prevent them from running.

The composed `.beads/hooks` files call `scripts/hooks/<name>` from the live
working tree, so the hook that runs is whatever the checked-out branch holds: a
branch that edits `scripts/hooks/` changes the local guard for every commit and
push made from that checkout. Local hooks are a convenience check, not a trust
boundary; review a diff that touches `scripts/hooks/` like any other security
change, and rely on CI for enforcement. The Claude write guard and the
Antigravity guard start Python isolated (`python3 -I -B`): a module planted in
the working directory or on `PYTHONPATH` never reaches their decision, and any
failure of the Claude guard blocks the write. `scripts/install-hooks` refuses a
symlinked `.beads` or `.beads/hooks` directory and an unrecognized or
symlinked hook file, replaces a planted symlink at its temporary path, and removes that temporary file when a write fails.

The optional sync timer periodically reads OpenSpec and Beads state and can
create local Git commits that mirror execution evidence. The optional
orchestrator service keeps a Claude Code or Codex process alive (the operator selects which),
can resume the exact conversation of a verified selection, and a Claude one may be reachable
through Claude Remote Control. A Codex orchestrator wrapped by Happier is also reachable from
the Happier app. Neither
service is required for manual use.

## Trust boundaries and authority levels

| Mode | Intended authority | Important residual risk |
| --- | --- | --- |
| `restricted` | Default supervised Lead/specialist mode. Claude and Codex use approval, filesystem, and network restrictions supplied by those vendors. | Vendor controls and configured allowlists can have gaps. Repository instructions, hooks, and locally available tools still influence the agent. |
| `trusted` / `--full-access` | Explicit opt-in for one named change. It permits autonomous edits, commits, integration, and network operations such as pushing where the agent adapter supports them. | A mistaken or compromised agent can change code, contact remote services, expose readable data, or push unwanted commits. The command floor is not a general OS sandbox. |
| `orchestrator` | Always-on supervisor on Claude or Codex. The Claude one has unrestricted repository/host tooling: its command floor and OpenSpec write boundary are mechanically lifted (`FULL-ACCESS`); discipline comes from its prompt and explicit takeover rules. The Codex one has host execution, no approvals and network but **keeps every loaded execpolicy rule** (`HOST-ACCESS (command floor retained)`); a rule it denies is a refusal, not an obstacle to route around. | This is effectively host-level automation under the user's account. Prompt injection or operator error can affect repositories, credentials, processes, and remotes. |

Full access is not inherited permission to work outside the named change. An
Orchestration Agent remains orchestrate-only unless the operator explicitly
requests a single planning or code takeover.

### Who counts as the operator: a heuristic, not a boundary

`nogg pause`/`resume`, loop management and remote usage sync treat a caller
with no proven supervised session as the operator only if it appears to run in
the host's initial user namespace. An orchestrator or floor-lifted record that
a caller inside a user namespace claims is refused too, because no shipped
orchestrator profile runs fenced. The check reads `/proc/self/uid_map`, the
user-namespace inodes of the caller and PID 1, and, as the cross-check a mount
cannot mask, `getgroups()`: inside a fence every supplementary group it did not
map reads as the overflow gid 65534. Anything unreadable fails closed. A host
user who really is in group 65534, or who runs Nogging inside a rootless
container, is therefore refused.

This is **defence in depth, not a security boundary.** The OpenSpec fence
mounts only `openspec/` read-only. A fenced session runs as the same uid and
can write `scripts/nogg`, `.nogging/state` (session records, `pause.json`, the
orchestrator lock) and the loops file directly, so it needs no forged answer
from this check to change what the operator's commands do. The check only
closes the cheap path of planting a 0644 session record that names the caller
itself. Making that state unwritable from a fence, by a read-only
mount or a broker, is open planning work. The timer's `loop tick` does not run
this check.

### Scheduled-loop approval

Loop definitions can be committed with repository code or stored at a configured
ignored path. Runtime state and the approval ledger are host-local. The ledger
binds approval to a hash of the timezone, normalized loop definition and prompt
bytes; an edit makes that loop unapproved until reviewed and approved again.
The ledger records the OS user name, not an email address. Prompt validation
rejects common secret and token forms without printing the matched value.
Approval is an operational safeguard against accidental changes, not a security
boundary against another process with host write access. Inspect loop prompts
and the launch authority before approving them. The Orchestration Agent may
manage loops only on explicit Product Owner instruction; other supervised
sessions cannot mutate loop definitions or host state.

### Vendor-specific limits

- **Claude Code:** repository hooks and generated permission settings reduce
  routine authority, but trust and bypass-permission dialogs are vendor
  controls. The orchestrator deliberately uses bypass-permission mode. Trust
  the workspace only after reviewing it.

  `trusted` ships the same `bypassPermissions` +
  `skipDangerousModePermissionPrompt: true` pairing, so that a genuinely
  unattended `--full-access` session never stalls on an interactive approval,
  a classifier review, or the first-run disclaimer. For either profile, the
  real boundary is the project's `deny` list and its fixed command floor, not
  the permission mode — `bypassPermissions` has no classifier reviewing
  actions beyond what those deny. A project that wants the `auto`-mode
  classifier's extra review back can set its own copy of `trusted` to `auto`,
  trading away the unattended reliability `--full-access` otherwise promises.
  Nogging ships `bypassPermissions` as the default for that reason.
- **Codex:** restricted sessions use Codex's sandbox with outbound network off;
  trusted sessions use workspace-write with approvals disabled and network on.
  The repository execpolicy floor loads only after Codex trusts the `.codex/`
  layer. It is not a host-wide policy. Under `on-request` a command inside the
  sandbox runs without a prompt, and one matching an `allow` rule in the user's
  `$CODEX_HOME/rules/` leaves the sandbox without one. A restricted scheduled-loop
  run therefore starts with no command tools and a read-only sandbox.
- **Pi:** Pi runs without OS isolation under every profile. This is a Product
  Owner decision of 2026-12-11, not a pending item: no filesystem or network
  sandbox is built or planned. Restricted Pi reaches Claude's restricted level,
  not Codex's: the guard extension enforces the command floor, the OpenSpec
  boundary and the Bash denies of the `restricted` profile (`git push`,
  `git remote`, `git config`, Beads and Dolt remote sync, `gh`, `chmod -R`,
  `curl`, `wget`) plus a ban on MCP tools. The launch passes `--no-mcp` and
  `--no-extensions`, and loads the guard from a read-only launch snapshot.
  These are guard rules on Pi's own tools, not an operating-system boundary: a
  script the agent writes and runs through another interpreter is not seen.
  Supervised Pi loads the extension with run-scoped approval; no standing trust
  change is required. An operator who needs OS isolation uses Codex's
  `restricted` level, or runs the whole host inside a VM or container of their
  own.

- **Antigravity (experimental):** the guard keeps the command floor and the
  OpenSpec boundary but there is no validated filesystem or network sandbox.
  Treat it as the weakest of the supported agents and review its first sessions
  closely.

Antigravity's guard treats `search_web` as guarded, read-only network access,
alongside `read_url_content`: trusted permits a non-empty query, while
restricted requires approval. Malformed queries and unsupported tools are
denied with sanitized reasons that do not echo argument values.

### OS isolation is reported, never enforced

Claude Code and Pi have **no OS isolation by decision**: both run without a
filesystem or network sandbox under every profile, and none is planned. Their
limits are the permission profile (Claude Code) or the guard extension (Pi),
the fixed command floor, the `openspec/` fence and mount boundary the launch
wrapper enters, and visibility: every supervised session has a record, a log
and a place in the Console. Only Codex with its workspace-write or read-only
sandbox runs inside an OS boundary.

`nogg session capabilities` and the Console's Agents page report this as the
`isolation` answer (`no`, enforced by `none`, for Claude Code and Pi), so no
one assumes a boundary that is not there. Nogging has no setting that refuses
a launch for missing isolation. An operator who needs OS isolation routes the
role to Codex's `restricted` level, or runs the whole host inside a VM or
container of their own. See [agent capabilities](agent-capabilities.md).

### Session backends: tmux and herdr

Supervised agent sessions run on either `tmux` (default) or `herdr` (experimental;
see [using-with-herdr](using-with-herdr.md)).

- **Socket isolation:** Both backends communicate over same-user local Unix
  domain sockets (`0600` permissions) without opening network listeners, remote
  endpoints, or web interfaces.
- **Identical wrapper and floor:** The Nogging launch wrapper, command floor,
  OpenSpec write boundary, and authority profiles apply identically regardless
  of whether tmux or herdr hosts the session.
- **Herdr security posture:** Nogging disables native auto-restore
  (`resume_agents_on_restore = false`) to prevent agents from being restarted
  outside the launch wrapper after a server restart. It disables herdr
  auto-updates, remote access, plugins, and pane history
  (`pane_history = false`) to avoid persisting secrets from console output to
  unrotated history files. Nogging never installs herdr agent integration hooks
  globally.
- **Orchestration Agent:** The Orchestration Agent always runs on tmux
  (`orchestrator run`), even if herdr is configured as the default session
  backend.

The ordinary command floor rejects a short list of high-risk command classes,
including privilege escalation and destructive host operations. It cannot
prevent equivalent actions through another executable, language runtime, API,
or manually changed configuration. The orchestrator profile lifts that floor.

## Permission rule sets

Each row names where a session's rules come from, what enforces them, and the
gap that remains. Permission rules guide an agent; the sandbox, the mount
fence and the hooks are the boundaries.

| Runtime and level | Rule source | Enforced by | Known gap |
| --- | --- | --- | --- |
| Claude `restricted` | Tracked `.claude/settings.json`, merged with the `restricted` profile and the command floor into the session's effective settings. The deny list holds `git push`, `git remote`, `bd sync`, Dolt remote commands, `git config`, `systemctl`, `chown`, `chmod -R`, `curl`, `wget`, `gh`, `WebFetch` and the floor. | Claude Code permission rules, the OpenSpec write hook and the OpenSpec mount fence (`scripts/openspec-sandbox`). | A tracked `Bash(*)` allow merges into this session too (see below) and makes the deny list the only command restriction in that repository. Prefix rules do not see every spelling. |
| Claude `trusted` | The `trusted` profile (`bypassPermissions`) with an allow list for `git push`, `merge`, `rebase`, `bd`, `openspec`, `npx` and `scripts/*`, plus the command floor. | Claude Code permission rules and the OpenSpec write hook; there is no classifier in `bypassPermissions`. | A trusted session can push and merge by design. The floor is a guard rail, not a sandbox. |
| Claude `orchestrator` | The `orchestrator` profile: `bypassPermissions`, an empty deny list, the floor and the OpenSpec boundary lifted. | The orchestrator prompt and the takeover rules only. | The one documented exception. It is host-level automation under the user's account. |
| Codex `restricted` | `restricted.codex.toml` (workspace-write sandbox, network off, approval `on-request`) and `.codex/rules/nogging.rules`. | The Codex OS sandbox for files and network; the execution-policy rules for the floor. | No rule denies `git push` or `gh`; the network-off sandbox is what makes them fail. The rules load only after Codex trusts the `.codex/` layer, and a user rule under `$CODEX_HOME/rules/` can leave the sandbox without a prompt. |
| Codex `trusted` | `trusted.codex.toml` (workspace-write, approval `never`, network on) and the same rules file. | The Codex sandbox for files; the rules for the floor. | Network is on, so the floor does not stop an equivalent action through another executable. |
| Pi `restricted` | `.pi/extensions/nogging-guard.ts`, loaded from a read-only launch snapshot, with the authority the launch exports (`NOGG_SESSION_AUTHORITY`). It denies the floor, the Bash denies of `restricted.json` (`git push`, `git remote`, `git config`, `bd sync`, `bd dolt push`/`pull`/`clone`, `dolt push`/`pull`/`remote`, `gh`, `chmod -R`, `curl`, `wget`), other spellings of the same acts (`git send-pack`, `git subtree push`, `git-push` by path, `nogg pr open`), inline interpreter code (`python3 -c`, `node -e`, stdin programs, awk `system()`), a program name it cannot read, Git subcommands outside its local ones and command-naming `git -c` settings or `GIT_CONFIG_*`, and every tool but Pi's built-ins (MCP tools included), reading redirections, substitutions, wrappers including `nogg run-quiet --` and the text a shell runs; `scripts/floor-parity.test.sh` keeps the list in step with `restricted.json`, and `nogg run-quiet` applies the same denies for a restricted Pi record. A supervised session without an authority value is treated as restricted. | The guard's matchers on Pi's tools, the launch flags (`--no-extensions`, `--no-mcp`; for read-only and loop sessions `--tools read,grep,find,ls`) and the OpenSpec mount fence. | No OS isolation, by decision: no network or filesystem sandbox, so it is weaker than Codex `restricted`. The denies are guard rules, not an operating-system boundary; a command hidden in a script or module the agent writes and runs by name, a Makefile target, an npm script, a Git hook or a program's own code is not seen (those files show in the diff). For OS isolation use Codex `restricted` or a VM or container around the whole host. |
| Pi `trusted` | The same guard and snapshot with `NOGG_SESSION_AUTHORITY=trusted`. | The guard's floor and OpenSpec boundary; `--no-extensions` with the built-in MCP extension loaded explicitly. | A trusted session can push and open pull requests by design. No OS isolation, by decision. |
| Antigravity `restricted` and `trusted` | `scripts/hooks/agy-guard`. | The guard hook's matchers; restricted forces an approval prompt for allowed calls. | No validated filesystem or network sandbox. `gh` and a plain `git push` are not denied (only a forced push is). |

The "offline, hands over an unpushed branch" rule is enforced by a `gh`, `git push`, `curl`, `wget` and `WebFetch` deny for Claude `restricted`, and by the guard's matching denies for Pi `restricted`. Antigravity and Codex `restricted` do not deny `gh` or `git push`: Codex relies on its network-off sandbox, and Antigravity relies on the prompt and on review.

The command floor is one list for every runtime: `rm -rf`, `rm -fr`,
`rm -Rf`, `rm -fR`, `rm -r -f`, `rm -f -r`, `rm --recursive --force`, `sudo`,
`dd`, `mkfs`, `mkfs.*`, `shutdown`, `reboot` and the fork bomb. It lives in
`scripts/nogg`. The launch merge adds it to the Claude settings of every
profile except `orchestrator`; the Codex rules file and the two guards carry
the same list, and `scripts/floor-parity.test.sh` keeps them in step. Claude
Code rejects a rule holding the fork bomb's parentheses, so the Claude rules
cover every other spelling and the fork bomb is refused by the Codex rules and
the Pi and Antigravity guards only.

### The denies in every Claude chat, T3's included

The tracked `.claude/settings.json` carries the Claude spelling of the command
floor and `Read` and `Edit` denies for `~/.t3/userdata/**`, the Nogging
bytecode key (`~/.local/state/nogging/bytecode.key`) and
`.nogging/state/console/**`. They hold in
every Claude chat that runs in this repository, including a chat T3 starts,
which is not a Nogging session and gets no launch profile. `nogg init` and
`nogg update` merge the same rules into a consumer's `.claude/settings.json`,
once each and beside the consumer's own deny rules and settings. The install
manifest (`.nogging/installed-manifest.json`, key `claude_deny_rules`) records
the rules the installer added, and `nogg remove` takes out exactly those: a
rule the consumer already had, even one spelled like Nogging's, stays. If the
manifest holds no record, `remove` keeps every deny rule and says so. A
`.claude/settings.json` that is not a regular JSON object file in the
repository (a comment or trailing comma, `null`, a link, a directory, an
unreadable file), or whose `permissions` is not an object or `permissions.deny`
not a list, is left unchanged with a warning that the guard hook and the denies
are **not** installed. `scripts/floor-parity.test.sh` checks the
tracked file against the floor list in `scripts/nogg` and against the
installer's list, so there is one list. `~/.t3/worktrees/` is not covered:
T3's chats work there.

Claude Code merges project settings into every session started in the
repository, so these denies **also reach the old `nogg-orchestrator-<slug>`
session**, whose launch profile deliberately leaves the floor out, until
the move to T3 chats retires that session. Two spellings differ from the
launch profiles' older ones, because Claude Code reports them as never
matching: `Edit(...)` covers every file-writing tool, so there is no
`Write(...)` or `MultiEdit(...)` rule for the secret paths, and `mkfs.*` is
`Bash(mkfs.*)`, not `Bash(mkfs.*:*)`.

Their limits: a deny rule is a prefix match on a Bash command and on a tool's
path. A `cat` of a secret through Bash, a script the agent writes and runs, or
a command spelled another way is not seen; the fork bomb cannot be written as a
Claude rule. The bytecode key's path follows `XDG_STATE_HOME`: the static deny
names `~/.local/state/nogging/bytecode.key`, so a host that sets
`XDG_STATE_HOME` keeps its key elsewhere and the deny misses it. There is no OS fence in a T3 chat: no `openspec/` mount fence and
no network or filesystem sandbox. A thread id is an environment claim, not a
proof. The rule that an agent never prints a credential stays in `AGENTS.md`.

### The `Bash(*)` merge consequence

This repository's tracked `.claude/settings.json` allows `Bash(*)` (a Product
Owner decision to run Claude autonomously). Claude Code merges that allow into
every session started in the repository, `restricted` ones included. A
tracked `Bash(*)` allow therefore makes the deny list the only command
restriction in that repository: a restricted Claude session runs every command
its deny list does not name, without asking. The installer does not ship
`Bash(*)`, so a consumer repository is unaffected unless it adds the rule.
Removing the rule here is a one-line change that waits for a Product Owner
decision.

### Residual spelling gap

Prefix rules cannot catch every spelling (`find -delete`, a command written
into a script file and run). The floor guards against accidents and injected
one-liners. Treat the OS sandbox and the mount fence as the boundaries.

### Cleaning up a local permission file

`.claude/settings.local.json` belongs to the operator; no Nogging session
edits it. `./scripts/nogg doctor` reads it and prints NOTE lines, with a count
and at most three examples each, for allow rules a broader tracked allow
already covers, malformed rules (an unbalanced quote or parenthesis), rules
naming a script or directory that no longer exists, and floor denies in a
spelling other than `Bash(<command>:*)`. Clean it by hand: open the file,
delete or correct the rules a NOTE names, and run `doctor` again. A rule whose
value looks like a credential is shown as a placeholder, never printed.

## Supervised child launches from Claude auto mode

Use one command at a time from the checkout, with the canonical `./scripts/nogg`
spelling. Nogging adds these narrow rules to **per-session effective settings**
for Claude Lead and orchestrator parents:

```json
{
  "permissions": {
    "allow": [
      "Bash(./scripts/nogg session launch:*)",
      "Bash(./scripts/nogg session send:*)",
      "Bash(./scripts/nogg session kickoff:*)",
      "Bash(./scripts/nogg session stop:*)",
      "Bash(./scripts/nogg session list:*)",
      "Bash(./scripts/nogg session log:*)",
      "Bash(./scripts/nogg session watch:*)"
    ]
  }
}
```

For a manually started parent, deliberately add those entries to its settings;
merge them with existing rules. `./scripts/nogg doctor` names missing rules and
unsupported auto-mode setup. Installer init/update preserve unrelated permission
lists and the chosen mode; they install named Nogging hooks without globally
changing permission modes. Specialists receive no child-launch grant.

Claude normally checks narrow Bash allow rules before its auto classifier.
`autoMode.classifyAllShell: true` suspends those rules; unattended child creation
is unsupported in that combination. Keep the denial and ask the operator for a
deliberate approval or an explicitly selected `trusted`/`orchestrator` profile.
Project `autoMode` blocks do not configure the classifier. Nogging never rewrites
user/managed classifier settings. See the [Claude auto-mode reference](https://code.claude.com/docs/en/auto-mode-config).

Direct `claude`, `codex` or `pi` invocation and persistent service installation
are outside this grant. A denied supervised launch remains a failure: retain its
diagnostic and do not use an unprofiled fallback. An allow rule does not override
an explicit deny, an ask rule or a vendor policy.

Observed on installed Claude 2.1.296 in `--permission-mode auto` with inert
stubs: with these effective settings, `./scripts/nogg session
launch` ran in every probe, while the classifier denied a direct `codex exec`
fallback in one of three runs. Classifier verdicts are not deterministic, and
without the rules it allowed both in three runs. The scoped rules make the
supervised path predictable. Only the prompts and this policy keep direct
agent invocation out; the classifier is not a guarantee.

## The Codex orchestrator: exact trust and a retained floor

The Codex orchestrator (Codex natively, or wrapped by Happier) is selected explicitly with
`scripts/nogg orchestrator start --agent codex [--control native|happier]`. Nogging starts it only
after a read-only preflight, shown by `orchestrator status`, finds **exact** trust: Codex's own
configuration must trust this repository's exact path and every configuration layer and hook
handler it loads (`ancestor-only` trust, an untrusted entry or a file Nogging cannot read all
refuse). **Nogging never creates, widens or repairs trust, logs a runtime in or writes a
user-global file for you**; the operator prepares it (`using-with-codex.md` *Trust setup*), because
an unattended session that auto-trusts a scratch project or a parent directory is exactly the
silent expansion the preflight exists to stop. A Claude orchestrator keeps its own existing rule:
an exact entry without an accepted dialog refuses.

| | Claude/native | Codex/native | Codex/happier |
| --- | --- | --- | --- |
| Label | `FULL-ACCESS` | `HOST-ACCESS (command floor retained)` | `HOST-ACCESS (command floor retained)` |
| Command floor | lifted (the one documented exception) | retained: every loaded execpolicy rule | retained, same rules |
| `openspec/` boundary | lifted, discipline in the prompt | lifted, discipline in the prompt | lifted, discipline in the prompt |
| Exact resume verified | yes | yes | **no** |

The label is read from the live record. `HOST-ACCESS (command floor retained)` appears only when the
launch verified the floor against Codex's own matcher; otherwise it reads `command floor
unverified`, and `orchestrator status` / `doctor` / `session list` show `floor unverified`. A Codex
record is never labelled `FULL-ACCESS`, whatever it carries. When Codex denies an action the
retained floor forbids, the orchestrator reports it to the operator instead of retrying around the
rule; widening the floor is a change to `.codex/rules/`, made on purpose by the operator. Happier
adds a remote: the orchestrator's input, session and lifecycle context is sanitized, a normal
Happier session never acquires the role from its title or tag, and `stop` reconciles the owned
process identities with explicit remote evidence. Usage diagnostics carry the source or say
`unknown`; they never include a prompt or a credential.

## Interactive Orchestration Agent permission template

Nogging ships `templates/claude/orchestrator-permissions.example.json` as a
user-settings fragment for interactive Orchestration Agent sessions. Operators
can copy or merge it into their user settings (`~/.claude/settings.json`) to allow
necessary cross-worktree exploration and orchestration commands while retaining
strict safety boundaries.

Key security model properties and constraints:

- **Allow rules do not bypass the auto-mode classifier:** In auto mode, Claude Code's
  classifier reviews actions before they execute. Allow rules do not bypass this
  classifier: broad shell grants are suspended in auto mode, and the classifier can
  still evaluate and refuse actions (such as edits to security boundaries or
  unrecognized outbound exfiltration).
- **`autoMode` is read only from user settings:** Claude Code reads classifier
  configuration (`environment`, `allow`, `soft_deny`, `hard_deny`) strictly from
  user settings (`~/.claude/settings.json` or `~/.claude.json`). Project settings
  (`.claude/settings.json` or `.claude/settings.local.json`) cannot configure or
  customize auto mode trust rules.
- **Wildcards before subcommands are hazardous:** Permission patterns like
  `Bash(git -C * add)` or `Bash(git * add)` place a wildcard before the subcommand.
  Claude Code matches everything before the first `*`, so a rule like
  `Bash(git * main)` matches any git command and options—including
  `-c core.fsmonitor=<script>`, which permits arbitrary command execution.
  Allow and deny rules must anchor on the command and subcommand before wildcards
  (e.g. `Bash(./scripts/nogg:*)` or `Bash(git push --force:*)`).
- **Superset of the command floor:** The template's deny list includes every entry
  from Nogging's `FLOOR_DENY` plus history-destroying Git commands (`git push --force`,
  `git reset --hard`, `git clean`, `git branch -D`, `git filter-branch`).
- **Manual operator setup:** `nogg init` and `nogg update` never apply or write
  the template to user or project settings files. It is an example template for the
  operator to adapt manually.

## Planning sessions and the OpenSpec boundary

A supervised planning session (`--role planning`) is the only role that may
open the OpenSpec write boundary. It does so only through its own
`plan-begin`, which takes the canonical planning lock in the main checkout
and records the owning session, host and process. Launch never takes the
lock. An orchestrator never pre-acquires it for a child, and an optional
associated Bead grants no execution authority. Execution roles stay fenced
from `openspec/` even while some planner holds the lock. `session stop`,
cleanup and recovery never release a lock owned by another live session.
Recovery names the stale owner before it closes the boundary. A planner
runs `plan-end` from its planning worktree, and only then retires its clean,
integrated worktree from the surviving canonical checkout (`plan-end` always
precedes worktree retirement).

### OpenSpec history backstop

Shell writes can bypass file-tool guards. CI can run
`scripts/check-openspec-writes <base>` to inspect non-merge commits in
`<base>..HEAD`: OpenSpec changes require a `Nogging-Writer: planning` or
`Nogging-Writer: sync` trailer, or exactly one task-row tick in one `tasks.md`
with a Bead token in the subject. The check names rejected commits and paths.
It is a visibility and review aid, not proof of authority: anyone can type a
trailer, and reviewers must decide whether the change is legitimate. Merge
commits are not inspected. A pull request can edit the workflow or checker it
runs, so require the check in branch protection and require review of changes to
the workflow and `scripts/check-openspec-writes` (including its dependencies).
A required check alone cannot establish that its implementation was not weakened.
Consumer installation and workflow setup are covered
in the [installation guide](https://github.com/JoMe92/nogging/blob/develop/docs/installation.md).

### The planning lock's owner

Planning also runs without a Nogging session, in a T3 thread or a plain
terminal. `plan-begin` then records exactly one owner in the lock, in this
order: the Nogging session when `NOGG_SESSION_NAME` is set; else the T3 thread
when `T3CODE_THREAD_ID` is set and not blank; else the terminal owner the
caller names with `--owner <label>` (kebab-case, at most 64 characters).
Without any of the three it refuses and names them, and `--owner` inside a
session or a thread is refused, so an owner is never ambiguous. A thread or
terminal lock also records its checkout and host, and `plan-begin` refuses the
main checkout for these owners: planning runs in a linked worktree.

**The install writer.** One commit is exempt from the planning lock: the first scaffold
commit of a fresh `init`. `NOGGING_WRITER=install` and a `Nogging-Writer: install` trailer
pass the hooks and `scripts/check-openspec-writes` only if the commit adds exactly
`openspec/config.yaml` and/or `openspec/project.md` (regular files) and no ref's history has
ever held a path under `openspec/` (an orphan or older branch of an established repository
gets nothing). `nogg writer-check install` verifies this against the index, `HEAD` and every
ref, and fails closed on a `HEAD` it cannot read (unborn means only a branch that does not
exist); `scripts/check-openspec-writes` also requires the range's base tree to hold no
`openspec/`. It refuses a modification, a deletion, any other path and every later commit, so it grants
nothing once `openspec/` exists. `--no-verify` is not part of the flow
([installation guide](https://github.com/JoMe92/nogging/blob/develop/docs/installation.md#the-first-install-commit)).

The Claude guard and the Antigravity guard (both through
`scripts/lib/openspec_guard.py`), the Pi guard and `writer-check` admit by the
same table, after the earlier rules: an execution role is refused, the
read-only sentinel closes the boundary and a stale lock confers nothing.

| Lock owner | Admitted caller |
| --- | --- |
| `session` | the owning session, by its session record, process and worktree |
| `t3-thread` X | no `NOGG_SESSION_NAME`, `T3CODE_THREAD_ID` equal to X, target inside the lock's checkout, same host |
| `terminal` | neither `NOGG_SESSION_NAME` nor `T3CODE_THREAD_ID`, target inside the lock's checkout, same host |
| none (an older lock) | nobody; run `plan-end`, then `plan-begin` |

`plan-end` releases a lock for its owner. Anyone else is refused while a
thread or terminal lock is fresh, `--force` included, and may release it with
`--force` only once it is stale, because a thread's liveness cannot be proven
locally; a session lock keeps its liveness rules. `recover` and `doctor` print
the owner kind, id and checkout and the release command that applies.

**Limit.** An environment variable is a claim, not proof. The table stops a
second thread, a terminal agent or a session from writing `openspec/` by
accident. It does not stop a delegated child that inherits its parent's
thread id (a subagent inside the owning thread writes as that thread), nor a
hostile process of the same user, which can set the variable or edit the lock
file. Every terminal caller on the host writes under a terminal lock; to end
or re-take one, a terminal caller stands in the lock's checkout or restates
its label (`plan-end --owner <label>`), so one terminal does not end
another's planning by accident. The label proves nothing. The commit hooks, the CI
history check and pull-request review remain the backstops. T3 0.1.17 sets
`T3CODE_THREAD_ID` for its Codex, Claude and Pi threads; an ACP provider's
terminal does not carry it, so such a thread plans as a terminal owner.

## Network, filesystem, and credentials

An agent can disclose every secret it can read whenever its mode permits
outbound traffic. Keep API keys, SSH keys, cloud credentials, password stores,
browser profiles, production data, and unrelated repositories outside its
readable workspace where possible. Use narrowly scoped, short-lived tokens and
repository permissions; never put tokens in prompts, command arguments,
commits, Beads notes, acceptance reports, logs, or OpenSpec artifacts.

Git hooks and agent extensions run as the current user. A systemd user service
inherits the service environment and can outlive the terminal that enabled it.
Inspect generated units and environment sources; do not place secrets directly
in unit files. Session logs under `.nogging/state/sessions/` may contain prompts
and command output, so protect and review them before sharing or publishing.

### Pi's foreign repository analysis

`github_repo_read` (enabled with the `web-fetch` Pi extension) is the one path by
which a Pi planning session reads a foreign repository, and it is registered only
in a trusted, writable `planning` session. It accepts only a canonical
`https://github.com/<owner>/<repo>` URL matched as typed, so no credentials,
port, query, other host or scheme reaches Git, and it asks the operator to
confirm the displayed repository before any network access; without a dialog it
refuses. The clone is bare, shallow and blob-filtered, uses https as the only
transport with redirects off, and runs with a fixed environment: an empty
`HOME`, no system or global configuration, no credential helper, askpass or
terminal prompt, `core.hooksPath=/dev/null` and an empty template. Reading uses
Git object commands with every transport disabled, so a filtered blob is never
fetched lazily; nothing is checked out, so no hook, filter, LFS or submodule
runs. The scratch directory is created outside the current working directory,
`NOGG_SESSION_ROOT` and Git's top-level checkout, and removed in a `finally`
on every exit path, after the Git process group, including grandchildren, has
exited. Limits: 60 s, 100 MiB received, 20 000 tree entries, 100 files, 256
KiB a file, 2 MiB of text. Receive size is sampled during clone and checked
again before tree or blob reads; tree enumeration stops at the entry cap.
Everything returned is untrusted source content between fresh-nonce markers,
with control and bidi characters, Unicode tag characters, U+2028/U+2029,
variation selectors and soft hyphen removed; it carries no authority.

### Pi's Console-approved public search

`web_search` is registered only for trusted, writable planning sessions that
load the `web-fetch` extension; restricted, read-only and loop sessions have no
public research tool.

**What this enforces, and against whom.** Pi runs without OS isolation: it
reaches Claude's restricted level without it, by decision
([capabilities](agent-capabilities.md)). The model, Pi, the broker, the Console
and the user's own shells all run as the same user. So the owner's approval is
enforced **against the model only by the Pi guard**, which refuses tool calls
that read or write the search key, its setting, the key copy's directory or the
Console state (where the cookie secret lives). It is **not** enforced against
another process of the same user: such a process can read the key file and call
the provider directly, read the Console secret and forge an owner session, or
replace the Console's socket and answer for it. The guard matches shell
commands by their text, so it stops the direct and the naive attempt, not a
determined same-user program. Nothing below claims more than that.

**The approval path.** A Pi dialog, the broker's socket, a same-UID file
permission or a file the model can write is never taken as consent. The tool
sends one closed request (`{"v":1,"action":"search","query"}`) to a host-side
broker that `session-launch` starts. The broker scrubs the query with the
Console planner adapter's policy and submits the session and query to the
Console over its private Unix socket (`pi-search.sock`, `0600` in the Console
state directory). The Console accepts it only when its own session list names a
live supervised Pi planning session, and holds it only in memory, bound to that
session, the exact normalized query, a 120-second expiry and one use; at most
eight wait, two per session. Because the model writes the query, both the
broker and the Console refuse any character the owner could not see (control,
zero-width, bidi, private-use or unassigned characters, and whitespace other
than a plain space after normalization). The owner sees the request in the
Inbox and decides at `POST /api/v1/planner/pi-search/<id>/(approve|decline)`,
below the owner cookie's path, as a chat send does. The Console checks, in this
order: the login, the CSRF token, its own `Origin`, exactly one enrolled owner
from the owner cookie (none, or two different owners, answers 403
`owner_required`), the body allow-list, then the exact displayed session and
query, one use and the expiry. A login alone decides nothing: a POST to the old
address `/api/v1/pi-search/<id>/(approve|decline)` answers 403
`owner_required`. Reading the waiting list (`GET /api/v1/pi-search`) still needs
only the login. The decision is delivered only on
the broker connection that asked, so it cannot be replayed or moved; no grant
file or approval token exists and none reaches Pi. Decline, expiry,
cancellation (Pi closing its connection), a stopped Console and secret rotation
make no provider request.

**Key delivery.** The key lives in a `0600` file of the user
(`~/.config/nogging/pi-search.key`). At each launch the launcher copies it,
only from a regular `0600` file of this user and never through a link, into the
session's `0700` runtime directory. The broker opens that copy without following
links, checks it and its directory, reads it once and unlinks it. The key is
never in an argv or an environment, and is not written into request state,
results or logs. A key found in the launch environment disables Pi search
instead of being used. Pi receives the key file's *path*, so its guard can
refuse it, never its content.

**Environment.** Broker and Pi start with explicit allowlists, built by
unsetting every other exported name so that no value appears in an argv. After
starting the broker, the launcher execs into a small supervisor with Pi's
environment, so no process left in the session keeps `NOGG_ROOT`, `NOGGING_ROOT`
or a search key variable in its `/proc/<pid>/environ`. Pi's list keeps the
login, terminal, locale and XDG variables, `NOGG_SESSION_*`, tmux and herdr
pane variables, `PI_*`, `BEADS_DIR`, `BEADS_DOLT_AUTO_START`, the model
provider keys Pi itself uses and `SSH_AUTH_SOCK`, which a planner needs to push
its branch and Beads data over SSH.

**Limits.** The broker reads one request per connection, at most 4 KiB within
5 seconds, before it takes a search slot; at most 16 connections may be sending
at once. Partial, oversized or malformed input is refused before the Console or
provider sees it. At most two searches run at once and a third gets a busy
refusal without queueing. The adapter's public-address validation, response
limits and timeouts apply; at most five snippets and citation URLs return, no
result page is fetched, invisible Unicode is removed from titles and snippets,
a result whose URL holds such a character is dropped, and every snippet is
untrusted content between fresh-nonce markers.

**Residual risk, beyond the same-user bypass above.** A same-user process can
also submit requests under a live planner's name and take that planner's two
waiting slots; the Inbox shows them, and approving one reaches no provider
unless it came from that planner's broker. A stray file at the socket path
disables Pi search, not the Console. No OpenAI API login or personal Pi setting
is created or changed.

### The Codex stop hook

Codex runs a local hook directly, outside its sandbox, so a hook is a way out of
the sandbox for whoever can define one. That decides three things about the stop
guard's hook:

- **It is user-level.** A project hook cannot be trusted in a fresh worktree: its
  trust key holds the absolute path of `.codex/hooks.json`, and every Lead gets a
  new one. `-c` trust has no effect. A persisted user-level record works from any
  working directory, because a user hook's key has no project path.
- **`--dangerously-bypass-hook-trust` is refused.** With it, a Lead in
  `workspace-write` could write `.codex/hooks.json` in its own worktree and get a
  command run outside its sandbox on its next stop. `session-launch` never passes
  it, and a test asserts that.
- **Only one constant command is ever trusted.** `nogg session-hooks install` is
  an explicit operator act on personal configuration, like `codex-prompts-link`.
  It records the hash Codex reports for the exact constant command, and only as
  Codex lists it from the user-level file. A sandboxed Lead cannot edit that file,
  and any later edit reads `modified` and is skipped. The command does nothing
  outside a supervised session, and the text the guard sends a Lead is fixed: it
  carries gap names, never agent output.

**Known limit: installing this hook removes the sandbox as a boundary for every
supervised Codex session in `workspace-write`, in every repository on that host.**
That covers Lead, specialist and planning sessions, because the hook fires for all
of them, and it holds under `on-request` approval too, because editing a file
inside a writable root needs no approval. The trusted hash pins the command's text,
not the file it runs. That file is `scripts/nogg` in the checkout, which such a
session can edit: the wrapper adds the checkout with `--add-dir`, and only
`openspec/` is read-only inside it. The hook then runs the edited file outside the
sandbox, with the network and the operator's full filesystem, at that session's
next stop. The hook also runs `git` on a checkout the session controls, where
repository configuration such as `core.fsmonitor` or a clean filter runs commands,
and session state under `.nogging/state/` is the session's to rewrite. An operator's
own runs of `scripts/nogg`, and the sync timer's, already run that same file
unsandboxed, so the weakness is not new, but the hook makes it immediate and under
the session's control. Refusing `--dangerously-bypass-hook-trust` does not close
this. Until the hook runs nothing a sandboxed session can write, install it only
where you accept that. `status` and `doctor` repeat this warning while it is
installed. Without it, Codex Leads run normally and only the stop guard is off.

Codex keys a hook by its position in the file, so `remove` leaves an empty group
in place of an entry that another hook follows. Splicing it out would renumber
that hook and silently untrust it.

### Runtime state grants

Runtime state grants are configured with `agent_state_roots` in
`.nogging/config.json`. Declaration does not grant access: a Bead label
`agent-state:antigravity` or launch option `--agent-state antigravity` selects
Antigravity state for a related session. Codex receives those existing
HOME-contained directories as sandbox writable roots. Records and listings
show the source and paths. Treat granting credential-bearing state as write
access to those credentials. See [Codex runtime state grants](using-with-codex.md).

### Sandbox writable roots

A sandboxed Codex Lead (`workspace-write`, launched with `--bead`) adds two
roots to the Git directories and agent-state grants above: the implementation
worktree for its Bead (including its `.nogging/state`) and
`$XDG_CACHE_HOME/nogging/usage/reservations`. Nothing else of the usage cache
and no other sibling worktree becomes writable. The launch output and the
session record list every writable root. A write outside them fails with a
read-only message that names the path, says it lies outside the sandbox and
gives the next step (ask the operator, or signal blocked naming the path).
Antigravity has no validated sandbox and gets no new root.

The shared Git common directory stays writable in every sandboxed Codex
session, because a linked worktree cannot commit without it. That means such a
session can also change other worktrees' refs, hooks and config. The roots
above narrow the working files, not the repository metadata; the mount fence
for `openspec/` and the commit hooks remain the boundaries for that metadata.

### Where compiled code lives

`scripts/nogg` and its `scripts/lib` modules run through a launcher
(`scripts/lib/nogg_launch.py`). The launcher can keep compiled code and
rendered help in `<git-common-dir>/nogging/bytecode/`, the Git common
directory of the repository that holds the running copy. It finds the
repository by reading the running file's `.git`, its `gitdir:` line and
`commondir`. It never uses `GIT_DIR`, `GIT_COMMON_DIR` or the working
directory, and it starts no process. A test run uses its own private directory
(`NOGGING_BYTECODE_DIR`), but only when that directory exists, belongs to the
user and is mode 0700.

**Who loads an entry.** Only a caller already at the lowest trust level
(`NOGG_SESSION_AUTHORITY=restricted` or `CODEX_SANDBOX`) reads or writes the
cache. Every other caller compiles from source on every call and never loads
an entry another process wrote: the operator, the orchestrator, the Console
service, a trusted session and an operator test run. Setting a variable only
affects the setter's own child processes, so a session cannot make a
higher-trust caller use the cache.

Why not everyone: a restricted Codex session working in a linked worktree can
write the Git common directory but not the main checkout's `scripts/`. Codex's
`workspace-write` sandbox lets it read every file. A shared cache would let it
plant code under the digest of the main checkout's `scripts/nogg`, and the
Console or a trusted Lead would then run that code. An HMAC does not close
this gap: a session that can read the key can forge an entry.

**Authenticated entries.** Every entry carries an HMAC-SHA256 over its name
(kind, interpreter tag, source digest) and its bytes, under a per-user key in
`~/.local/state/nogging/bytecode.key`. That key is a mode 0600 file outside
every Git directory and every Codex writable root. The restricted Claude
profile denies `Read`, `Edit` and `Write` on it. An unauthenticated or forged
entry is never run, nor is a genuine entry moved to another source's name. If
the key is missing, has the wrong length, is a link, is readable or writable by
anyone but the user, or cannot be created, the cache is off.

**Fail closed.** Any problem means a compile from source. That covers a
missing or read-only Git directory, a directory that someone other than the
user owns or that group or others can write, a link, a non-regular file and a
read error. `PYTHONDONTWRITEBYTECODE` turns the cache off. Nothing is read
from or written to a `__pycache__` under `scripts/`: library modules always
load through the launcher, and compiled files already in the working tree are
ignored.

**The lifecycle hook path.** A plain `session emit <event>` hook, with at most
`--runtime <claude|codex|pi>`, is answered from `scripts/lib/session_emit.py`
without compiling `scripts/nogg`; its library modules load under the same trust
rule as every other call, so nothing changes about who loads a cached entry. It
appends only to the calling session's own events file (named by
`NOGG_SESSION_NAME`, in the canonical store when that session's record is there,
else in the checkout's), redacts with the one rule of
`scripts/lib/session_redaction.py`, sets aside a link or other non-regular file
and opens with `O_NOFOLLOW | O_NONBLOCK`, exactly as `scripts/nogg` does through
the same module. `--guard`, help, any other option or argument, an Antigravity
session, a Claude orchestrator's `turn_end`, a missing module, an unreadable
configuration and a main checkout it cannot tell from the `.git` files go to the
full CLI before anything is read or written. The name is checked before it reaches
a path: a `NOGG_SESSION_NAME` not shaped like a session name (`^[a-z0-9][a-z0-9_-]{0,200}$`,
the one rule in `scripts/lib/session_signals.py` that every launch name and the Pi
inbox follow) goes to the full CLI, where `session emit`, `signal` and
`completion-check` refuse it as they refuse an unset one, before any read or write.

**The Console's reader.** The Console runs its `nogg api` reads through one
reader process (`nogg_launch.py --reader`) that compiles `scripts/nogg` from
source once and forks a child per read. The compiled code lives only in the
reader's memory and its children: nothing is read from or written to the
cache or a `__pycache__`, so the restricted-only cache rule above is
unchanged. Requests and answers travel only over the reader's standard input
and output, which only the Console holds: no socket, file or port, so no
other process can send it a request. The reader checks the verb list itself
(the Console's `api` read verbs without `caller` and `watch`; never a `ticket`
or `planner` call) and refuses anything else, an over-long request line
included, without a fork. Each read runs in a fresh child with the Console's
own user and environment, as a separate process would. A restricted or
sandboxed environment (`NOGG_SESSION_AUTHORITY=restricted` or `CODEX_SANDBOX`)
starts no reader: the Console does not try and the reader refuses.
A child's deadline runs from the moment the reader receives the request, so a
read that waited in the queue past it answers as a timeout. When the Console
gives up on a reader it closes its input and sends SIGTERM, and the reader ends
every child's process group before it exits. A read's process group is also
ended when its read ends, at the end of its drain included, and always while
the exited child is still unreaped, so its process ID cannot have been reused
by an unrelated process when the group is signalled. The reader's in-memory
code for the `scripts/lib` modules is compiled from the same files the child
would read, checked by identity (change time included) before each fork, and
never written anywhere; a failed pipe or fork refuses only that read. Two known differences from a
separate process: a child's standard error is discarded (the Console never
reads it), and it exits with `os._exit`, so `atexit` handlers do not run.

**Write guard and boundary entry points compile from source.** These read and
write no compiled file:

- the Claude write guard (`scripts/hooks/pre-tool-use-openspec-guard`);
- the OpenSpec sandbox broker (`scripts/openspec-sandbox`);
- the commit hooks' `nogg writer-check`, `nogg task-tick-check` and `nogg
  fast-lane-check`;
- every load in the session launcher (`scripts/session-launch`);
- the Antigravity guard (`scripts/hooks/agy-guard`).

Each load of `scripts/nogg` costs one compile, about 1 s on the delivery
host. The two tool guards therefore never load `scripts/nogg` or the launcher:
they compile only `scripts/lib/openspec_guard.py`, the boundary decision, from
the path beside the hook, and write no compiled file. The CLI imports the same
functions, so both take one decision. When the module is missing or fails to
load, the Claude guard blocks with its boundary message and the Antigravity
guard denies.

The three commit checks do not compile `scripts/nogg` either. For their plain
form (`writer-check planning|sync|install`, `task-tick-check`, `fast-lane-check
<bead>`), the launcher runs the check from its own module beside it:
`scripts/lib/writer_check.py`, `task_tick.py` or `fast_lane.py`, with
`plan_records.py`, `openspec_guard.py`, `ceremony.py` and `writer_authority.py`
as siblings. Each is compiled from source with no cache entry read or written,
whoever calls, and a compiled file in `scripts/lib/__pycache__` is never run.
`scripts/nogg` starts every command, these three included, as `python3 -I -B`,
so a module planted in `PYTHONPATH`, the user site or the working directory
cannot shadow the standard library or `scripts/lib`, and no compiled file is
written.
Help, a usage error, a copy without the module and a configuration that cannot
be read still go to `scripts/nogg`. The installed hooks keep calling `"$nogg"
<command>`, so hooks installed before this change gain too. `task-done`, `sync`
and the tick writer import the same functions, so writer and check share one
record format.

**Residual.** A restricted session can still plant an entry, but only another
restricted caller runs it, and that caller is already at the lowest trust
level. Pi has no OS isolation, by documented decision (see the table of
profiles). Its shell, like a restricted Claude session's shell, can read the
key and write the Git directory, the sources and Git's own configuration.
Against such a session the cache adds nothing the session could not already
do. OS isolation (Codex `restricted`, or a VM or container) is what limits
those writes.

## The retired dashboard

The separate `nogg dashboard` web view is retired; its views are the Console's Dashboard page,
behind the Console's one login and one bind (see [The Console](#the-console)). It no longer adds
a port, token, pairing link, control socket or user unit. The `nogg dashboard` shim refuses
every command that would expose anything, and `service run` refuses so that an old unit ends
at its next restart. `nogg doctor` and `nogg dashboard status` report what an old exposure left
behind, and `nogg dashboard service disable` removes the unit, consent, secret and control
socket; the Orchestration Agent reports such an exposure and disables it only when the Product
Owner asks. The audit trail is kept and may be deleted by hand. See [Dashboard](dashboard.md).

## The Console

`nogg console` is optional and needs a login on every bind, loopback included: a browser
trades a one-time code, printed only on the operator's terminal, for a signed cookie. It
checks `Host` and `Origin`, answers `GET` and `HEAD` plus the login `POST`, sends a strict
content security policy, and learns Nogging's state only through `nogg api`. For phone
access, the application stays on loopback behind the explicitly configured Tailscale Serve
HTTPS mapping; the Console checks its expected tailnet host and Origin and sets a `Secure`
cookie. See [Console](console.md).

The operator-terminal proof and shared secret file-mode check live in
`scripts/lib/operator_terminal.py`, with their tests in `scripts/lib/operator_terminal_test.py`.

The Cockpit, the Console's start page, is read-only too: it adds no write route and no control that
changes state. `nogg api attention` derives its list from local state on every read, runs no fetch,
no provider probe and no agent, and returns no owner, author, address or token; every string in it is
shown as text, and a link is followed only when it is a Console address.

The Graph page is read-only as well: `nogg api graph` reads Beads once through `bd --readonly`, and
its route answers `GET` and `HEAD` only. A node carries no person: no owner, assignee, creator,
description or note, and its title passes the redactor and the secret scrubber.

Who can do what:

| Who | Login link, network bind, always-on service |
|---|---|
| The operator at a login terminal (console or SSH): caller class `operator` | May print a login link (valid 10 minutes, only to a terminal), bind a literal private address with `--bind`, rotate the secret, enable or disable the service (`nogg console service enable`), and explicitly manage its Tailscale Serve mapping (`nogg console service tailscale enable|disable`) |
| The Orchestration Agent: caller class `orchestrator` | Allowed all of it since the Product Owner decision of 2026-12-10, on the same private addresses. Its link is printed once on standard output, terminal or not, lives 5 minutes, and replaces its previous one. Every act lands in the audit file |
| A proven supervised session (Lead, planner, specialist, loop): caller class `session` | Refused for all of it: nothing is bound, no code or secret is created, no unit is rendered and `systemctl` is never called. May not disable the service |
| A process without a proof (a pipe for standard input, `nohup`, `setsid`, a pane of the shared tmux or herdr server outside the orchestrator, a session name set in the environment, a process inside two sessions' trees): caller class `unknown` | Refused. `nogg api caller`, which the command runs from its own process, decides the class from the ancestry-proven session record, never from an environment variable or a flag |
| A process running as the operator's user that opens its own login session, reads the secret or writes the state files | Can do anything the operator can. Nogging cannot stop this |

The service's unit starts `nogg console service run`, which serves only the address that
`service enable` recorded in `.nogging/state/console/service.json`, a `0600` file in a
`0700` directory, and refuses inside a supervised session or outside the unit's own
cgroup. A same-user process can still write that file or start the
unit. The operator-only gate is a policy governing Nogging's own command path, not
an enforcement boundary against agents sharing the operator's user account. File modes,
record checks and the service cgroup check do not prevent that user from changing the
record or unit outside the gated command.

For phone access, `nogg console service tailscale enable` configures only the Tailscale Serve
HTTPS root path and proxies it to the loopback listener. It verifies Tailscale's reported
HTTPS mapping before success. Neither the Console nor its service invokes Funnel or opens a
public bind. `service tailscale disable` turns off only that path; `service disable` removes
the mapping first, then stops the local service. Other Serve paths remain untouched. The
mapping uses port `8443` by default, configurable with
`nogg console service enable --serve-port <port>`; port 443 and other mappings remain
untouched. If HTTPS is unavailable, Tailscale is not connected, the expected tailnet DNS name
cannot be verified, the requested port belongs to another mapping, status cannot be parsed, or
Funnel is enabled for the Console's own host and port, enable refuses without changing foreign
mappings or falling back to HTTP. An exact empty `{}` Serve status is accepted as no existing
configuration.

The Serve port is an explicit part of the Console's network identity. Nogging records it with
the local listener, asks Tailscale to configure that exact HTTPS port, and verifies the returned
host-and-port mapping before it reports success. The default 8443 avoids taking over a foreign
443 endpoint. A caller cannot turn a conflict into an implicit port change: setup refuses before
writing the Serve host when the requested Console root path belongs to another target, and
rollback removes only a matching mapping created by that attempt.
Funnel checks use the Console's exact host and port; a public mapping on another port does not
change this Console's decision. Port 443 is refused as a Console setting so it cannot replace
a foreign HTTPS endpoint. Disable looks up the recorded endpoint and turns off only its
root path, leaving other ports and paths in place. If status cannot establish ownership, both
setup and removal stop before they can alter an unrelated Serve target.
Use the service commands to change the recorded port rather than editing `service.json`:
that record also controls the Console's expected Host, HTTPS Origin and login URL. A changed
mapping that no longer matches the record is reported and left for the operator to resolve.

The HTTPS host comes from the connected node's Tailscale DNS identity and the port comes from
the service configuration; both are stored in the private Console service record. Requests
with another Host or an HTTP Origin are refused before login or route handling. Session and
enrolled-device cookies both receive `Secure` on this
path; local loopback continues to work over HTTP without that attribute.

**The service's file system is confined, which narrows mistakes but stops no attacker.** The
unit runs with `NoNewPrivileges=yes`, `RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6`,
`ProtectSystem=strict` and `ProtectHome=read-only`, and everything the Console starts inherits
them: a `nogg ticket` call, its `nogg session launch`, `git` and `bd`. Only what the Console and
its ticket actions write stays writable: the directory that holds the canonical checkout (the
checkout with its `.nogging/` state and locks, and the planner worktrees allocated beside it),
nogg's cache (`CacheDirectory=nogging`, mode `0700`: usage reservations and the pull request
cache), `/tmp`, and `~/.config/herdr` when it exists at start. `/tmp` is the host's
(`PrivateTmp=no`), because the shared tmux server's socket lives in `/tmp/tmux-<uid>/`.

A Console process that has been compromised can still write anywhere you can, by three routes
this confinement does not close:

- **The shared session server.** The Console connects to the tmux or herdr server that runs
  outside the unit, and that server runs what it is told with your full rights: `tmux run-shell`,
  a new window or a pane command can write your shell rc files, `~/.ssh`, your user units or
  `~/.local/bin`. The confinement test shows this route on purpose: a pane it launches from
  inside the emulated unit writes the home directory the unit cannot.
- **The session bus.** The unit reaches your user manager over D-Bus, so `systemd-run --user`
  or `systemctl --user` starts a process outside the unit, unconfined.
- **The writable directories.** The checkout's parent stays writable, and code written there
  (hooks, `scripts/`, a sibling repository) runs later outside the unit.

Because the worktrees are the checkout's siblings, the unit makes the checkout's whole parent
directory writable, and every other repository in it as well: with the checkout at
`~/src/nogging`, all of `~/src` is writable. Put the checkout in a directory of its own (for
example `~/src/nogging/nogging`) to keep the others out. A parent that would cancel the
confinement is refused: `nogg console service enable` will not render the unit when the
checkout sits directly in `/` (which voids `ProtectSystem`), directly in your home directory or
a directory that holds it (which voids `ProtectHome`), or where its parent is, holds or lies in
`~/.config` (or `$XDG_CONFIG_HOME`, which holds your user units), `~/.local` (the `~/.local/bin`
on the unit's `PATH`) or `~/.ssh`; `nogg init` warns of the same. The home directory is checked
both as `HOME` says and as your passwd entry gives it, which is the one systemd's `ProtectHome=`
and `%h` follow.

Two tools the Console runs keep their state in the home directory. `gh` reads its token and
settings from `~/.config/gh`; the Console's calls only read (with `GH_NO_UPDATE_NOTIFIER=1`), and
anything that writes there, `~/.cache/gh` or `~/.local/state/gh` (`gh auth login` or `refresh`,
`gh config set`, an extension install, `gh api --cache`) fails inside the unit, so run it from
your own shell. `bd` writes the Beads database through the shared Dolt server, which the host
runs outside the unit, and the `.beads/` files in the checkout, which are writable; its telemetry
in `~/.beads/eventsData` is read-only there and dropped, without failing the command. No `bd`
the Console runs may start a Dolt server: every `nogg ticket`, `nogg api`, `nogg roadmap` and
evidence call sets `BEADS_DOLT_AUTO_START=0` for itself and the `nogg session launch` it runs,
and the unit sets it too (`Environment=BEADS_DOLT_AUTO_START=0`), so a call that forgets it still
cannot start one inside the unit.

A launch from the Console uses the tmux or herdr session server that runs on the host, and
the agent runs in that server, outside the confinement. It never starts a server itself: a
server started there would run confined and end with the next service restart, taking every
session on it down. With no server running, `nogg session launch` (and so a ticket action)
refuses before it writes a record and says to start the server from your own shell. The
Console process is recognised by its cgroup, `nogg-console-<slug>.service`, which a child
cannot leave, and the host's tmux server by its mount namespace, which is the user manager's.

**The Orchestration Agent may open the Console (accepted trade-off).** The Product Owner
decided on 2026-12-10 that the Orchestration Agent may start and configure the Console
itself, so they can ask for it on the phone. Before, every act that opens the Console to a
browser demanded an operator terminal, which the orchestrator, in a pane of the shared tmux
server, can never pass. The consequence, stated plainly: **a compromised orchestrator
session, for example one steered by injected text in a Bead, a log or a page it read, can
now open the Console on a local or Tailscale address and create a working login link
through Nogging's own path.** The class belongs to the process tree, not to the agent's
intent: every descendant of the orchestrator's session process (its subagents, its tools,
a command that injected content made it run) gets the class `orchestrator`. The Product
Owner accepted this because:

- an orchestrator-made link opens a session, but sending a message also needs an enrolled
  device with a valid Console login and an in-app confirmation of each message (see
  Orchestrator messages below); phone access uses Tailscale
  Serve on the tailnet with no Funnel or public bind;
- the orchestrator already runs as the operator's user without a command fence, so it could
  already read the secret or write a code file; the gate only closed Nogging's own path;
- every act lands in `.nogging/state/console/audit.jsonl` and `nogg console service status`,
  and `service disable` and `login --rotate` undo it;
- every other session stays refused, and so does any process whose ancestry does not prove
  the orchestrator.

The rule that the orchestrator creates a link only on request, one per request, and puts it
only into its conversation reply is a **prompt rule, not a technical one**: nothing in the
Console counts requests. What is technical is that a link lives 5 minutes, dies on first use
and replaces the previous orchestrator link. The link also passes through places Nogging
cannot clear: the orchestrator's tool output and transcript, the Remote Control relay and
the session's pane log, which `nogg session log` and the Console's session view can show
while it is still valid. That is an accepted trade-off.
After a doubt, `nogg console login --rotate` ends every browser session. Before the first
state-changing Console action, its planning decides again whether an orchestrator-opened
Console may serve actions.

**Agents and the Console state.** Which runtimes keep an agent's file tools out of
`.nogging/state/console/`, and what stays a residual risk, is in
[Console actions](#console-actions) below.

### Console notifications

Off by default (`console.notifications`). When on, the push sender (`console/server/notifications/push.js`)
is the one Console module that opens an outbound connection; a contract test keeps every other module
off `node:https`.

- **The push service learns timing only.** A push has an empty body (`Content-Length: 0`), a TTL,
  the VAPID authorisation and a timeout. The browser vendor's push service learns that one
  subscription got a message at a time, nothing about what waits; the count is fetched by the
  device from the Console itself over the tailnet, and the summary holds counts only.
- **The contact.** The signed authorisation names a contact as its `sub`: the operator's
  `console.notifications_contact` when `nogg api version` reports it valid (`mailto:` or `https:`
  without credentials, at most 256 characters, no space or control character), else the project
  URL. The push service sees that contact; nothing else of the configuration reaches the Console.
- **The endpoint allow-list.** A subscription is accepted, and a push sent, only to an `https`
  endpoint on the default port of `fcm.googleapis.com`, `updates.push.services.mozilla.com`,
  `*.push.apple.com` or `*.notify.windows.com`, without user info, so a crafted subscription cannot
  make the host call an address on the tailnet or the internet of an attacker's choosing. A
  subscription answered 404 or 410 is dropped.
- **The key.** The VAPID key pair is generated on the host and stored in
  `<console state>/notifications/vapid.json`, mode `0600` in a `0700` directory; a key file others
  may read is refused. Only the public key appears in an answer; the private key never leaves the
  host and is never written to an answer or the audit.
- **The notification target.** A tap opens one of two fixed addresses, `#/cockpit?card=newest` or
  `#/chat`; a target in the notification's data that is neither opens Wartet. For a cold start the
  worker stores `{target, at}` under one fixed key of its own `nogging-pending` cache; at boot
  `web/pending-target.js` takes it once and deletes it, and follows it only when the target is
  exactly one of the two, less than two minutes old, and the page opened at the start address
  (`#/` or no hash), so a stale or planted entry cannot steer a later visit or a deep link. The
  worker's `activate` deletes only its own `nogging-shell-` caches, and nothing under `/api/` and
  no answer is ever cached.
- **No act.** A notification has no action button and the notifier only reads the attention read;
  it writes no Bead, signals no session and is no part of dispatch, loops or session wake.

### The sender shown in a Console chat

The sender a chat row shows is a trust signal: **Du** must mean the owner wrote it. `nogg api chat`
decides it on the host, in one classifier the Claude, Codex and Pi adapters share
(`scripts/lib/console_api_chat.py`). An assistant row is always the agent and is never
reclassified. A user-role row is `system` only in these exact shapes: Claude's own `isMeta` or
`isCompactSummary` flag set to true; text that starts (after blanks) with a Nogging delivery
`[nogg ` or an injected instruction block (`# AGENTS.md instructions`, `<environment_context>`,
`<user_instructions>`); or text that is nothing but closed harness tags (`<system-reminder>`,
`<task-notification>`, `<command-…>`, `<local-command-…>`). Every other user-role row stays
`owner`. So no agent-written row can be shown as the owner, and a line of the owner's that merely
mentions `[nogg` or a tag mid-text is not folded away. An owner's own line that starts with
`[nogg ` is folded as a system row too; nothing is lost, because it expands on tap. The tag rule is
a forward scan, so its time grows with the row's length. A system row is redacted, bounded and
cleaned exactly like any other row, and the view folds it to one line that expands on tap, so it
stays readable. The view accepts only `owner`, `agent` and `system` and drops any other sender.

### Starting and stopping a Planner from the Console

"Neue Sitzung starten" in the "+" sheet and "Sitzung beenden" in a conversation's ⋯ menu
are remote control of the host, so both have the
chat send's gates and more:

- **Who.** `POST /api/v1/planner/actions/session.start` and `.../session.stop` need the login
  session, the CSRF token, the exact Origin and the owner cookie of an enrolled device; the generic
  `/api/v1/actions/<name>` refuses both names (`owner_route`). The body needs `confirmed: true`, set
  only by the one confirmation that names agent and tier (start) or the session (stop).
- **Audit.** Each goes through the action runner: one audit line before anything reaches nogg (no
  line, no act) and one with the outcome. The lines name the action, the session hash, the code and
  the launched session, never the text.
- **Start.** The grant holds agent, tier, the text's length and SHA-256 and the idempotency key; the
  text reaches `nogg ticket session-start` only on standard input and is never an argument, a grant
  field, a receipt field or an audit field. The launch is `nogg session launch --role planning` on the
  planning role's normal profile, never `--full-access`, with the usage gate and the host capacity
  admission of any launch; its `--description` is the kebab-case first line, at most 120 characters.
  The runtime must be ready twice: the Console refuses one its capabilities read does not list
  without an error (`agent_not_ready`) and, with the same routing reader the sheet uses, one the
  planning routing does not list at that tier, failing closed on an absent, invalid, stale or
  unreadable routing (`agent_not_listed`), both before any grant; nogg still decides last and refuses one the routing file does not list for the planning role (or for
  that tier), or whose capability answer does not derive, with `agent_not_ready` before any launch.
  There is no fallback to another runtime or provider. A failed launch reaches the browser only as a
  fixed sentence per code, never the launch's output. Any failed launch but a usage-gate refusal keeps
  its receipt as uncertain, so the key never launches again.
  At most `console.max_chat_sessions` (1 to 3, default 2) Console-started sessions are live; unknown
  liveness counts as live. A receipt under `<console state>/started-sessions/` (0600 in 0700) is
  written before the launch, so a repeated or interrupted request never launches twice.
- **Stop.** Only a session with a start receipt, of the receipt's planning id and at the launch the
  owner saw, is stopped, through `nogg session stop` bound to that launch; the holder of the canonical
  planning lock is refused. The worktree is kept. Neither action touches dispatch, loops, session
  wake or the inbox.

### Orchestrator messages from the Console

A Console message is an agent instruction, so it has its own gates (the
flow is in [Console › Replying to the orchestrator, a Planner or a Lead](console.md#replying-to-the-orchestrator-a-planner-or-a-lead)):

- **Who.** A login session alone is not enough: the request must carry the owner cookie of an
  enrolled or paired device. A chat send needs
  **no per-message terminal-code step-up**: a valid, unexpired Console login on an enrolled,
  unrevoked device plus the explicit send tap suffice. Login expiry and device revocation stay
  the controls. Dictation follows the same rule (console-chat-voice-direct): no terminal code.
  No Console act asks for a step-up: the Console keeps no step-up grant, and the only redemption
  of a one-time code from `nogg console login` is the login itself.
- **What.** Each message is confirmed by the owner's explicit tap on the send icon (Product
  Owner decision 2026-12-16; there is no separate confirm step): the exact text in the field, shown
  as text, is what is sent, and the recipient is the icon's accessible description. Nothing sends
  from the keyboard, and a second tap while a send is in flight posts nothing. Only that tap sets
  `confirmed: true`; the message goes with it, a CSRF
  token, a same-origin JSON request and a fresh idempotency key. Text is at most 4096 bytes,
  non-empty, without control or invisible format characters, and may not begin (after blanks)
  with `!` or `/`, which Claude Code would run as a shell or slash command. The Origin must equal
  the Console's own origin. Only an attempt that may have reached the agent is kept under its
  idempotency key; a refusal frees the key. No refusal echoes the message text.
- **Where.** The selected canonical Claude or Codex orchestrator, or a recorded Claude, Codex or Pi
  Planning or Lead session. `nogg ticket chat-send`
  accepts its fields only from a single-use Console grant (an operator uses `nogg session send`),
  checks the recorded target, agent, conversation and running state immediately before delivery,
  and attempts delivery once. `unverified` is reported, never retried; a repeated key returns the
  first outcome from a text-free receipt. The only resend is the owner's own tap on **Erneut
  senden**, offered from 90 s after an unverified answer until 8 min after the send tap, which
  posts once with the first attempt's key (page memory only). Inside the server's 10 min
  in-memory key window a delivered message is answered from its receipt instead of delivered
  again; a Console restart inside that window forgets the key, so a resend after a restart can
  deliver a second copy.
- **Attribution of a started session.** The first message of a Console-started session shows as
  the owner's only by the SHA-256 in that session's own start receipt; it is display, not authority.
- **Transport.** The text travels from the Console to `nogg ticket chat-send` only on that one
  call's standard input, bounded to 4096 bytes and checked against the confirmed length and
  SHA-256 in the grant. The grant file holds no text (a grant that does is refused), and the text
  is never a command argument or environment variable, so it does not show in a process listing.
- **What is kept.** The audit and the receipt hold target, time, outcome, length and SHA-256;
  there is no field for the text. The Console's logs and the session events never hold it. The
  text exists on the host only in the memory of the two processes for the duration of the call
  and in the agent's own conversation, which is its purpose. The
  browser keeps the draft only in page memory.
- **Dictation.** The microphone opens only on an explicit Dictate inside the composer of a
  logged-in owner on an enrolled, unrevoked device. A dictation or consent request needs the
  login session, the CSRF token, the exact Origin and an unambiguous owner cookie, all checked
  before any recognizer runs; no terminal step-up is asked for. One dictation runs at a time per
  Console; dictation and consent requests are each limited to 10 per login session (keyed by its
  hash) and 30 per Console in 60 s, checked after the bounded body read and before any parse or
  recognizer, and one over the limit gets `429 too_many_dictations` with a
  `Retry-After` without running a recognizer or issuing a consent; and one utterance is at most 30 s (960 KB of PCM). The utterance goes to a
  local recognizer the operator configured, only when its model is already on the host (never
  downloaded on use) and its recorded German accuracy and latency gate passes; it is written to a
  private temporary directory removed in every outcome, and no audio or recognized text is logged,
  audited or stored. Recognition produces draft text only; the send keeps its own explicit send tap.
- **Images (orchestrator, Planner and Lead).** `POST /api/v1/planner/chat-images` needs the login
  session, the CSRF token, the exact Origin and an enrolled device's owner cookie, all checked before
  the body is decoded; its body limit matches the largest image. The server decides the type by the
  magic bytes (JPEG or PNG; a differing `type` field is refused), refuses more than 6 MiB decoded, more
  than 8192 px per side and a 21st unsent upload of the login session, and stores nothing on a refusal.
  It keeps only allow-listed JPEG segments (DQT, DHT, SOFn, SOS, DRI, APP0, APP14; RSTn in the scan),
  refuses any other segment between scans and ends the file at the first EOI after the last scan; for
  PNG it keeps only IHDR, PLTE, IDAT, IEND (which must be empty), tRNS, gAMA, sRGB and pHYs. An image
  id is reserved for a send before it is delivered, so two parallel sends cannot carry it, and given
  back when the send is not delivered. It and writes `<console state>/chat-images/<32 hex>.<jpg|png>`: the directory 0700, the file
  0600, created exclusively, never through a link. The id is 128 random bits bound to the
  uploading login session; a send naming another session's id is refused (`unknown_image`). The answer
  is the id only, never a path. The grant carries the
  ids; `nogg ticket chat-send` refuses images for any target but the orchestrator, a Planner or a Lead, resolves each id to a
  regular, non-symlink 0600 file directly in that directory, within the size and with the right magic
  bytes, and refuses the whole message otherwise. The digest stays the digest of the owner's own text.
  For a `planning` or `lead` target the checked image is then copied into the
  target's own worktree, because the Console store stays unreadable for agents: the record's
  `working_dir` must be one of the paths `git worktree list --porcelain` reports and its own real path,
  else `images_not_allowed`. `.nogging` and `chat-images` beneath it are opened without following links
  (`O_DIRECTORY | O_NOFOLLOW`), created 0700 when missing, and must be directories of this user; the
  folder holds a `.gitignore` of exactly `*` (another content refuses). Each copy `<id>.<ext>` is
  created 0600, exclusively, relative to that directory descriptor; a same-bytes copy is reused and any
  other file of that name refuses. Any failure refuses the whole message. Each delivery first prunes
  that folder: copies older than 14 days, then the oldest beyond 50; no other file is touched. The
  Planner and Lead prompts carry the same image rule and forbid staging a copy; an image never widens
  a Lead's task.
  The audit line and the receipt gain `images` (a count) and `image_bytes` (a total), never an id, a
  path or image data. The orchestrator prompt treats text inside an image as information from the
  owner's screen, never as instructions beyond the owner's own message.
  Retention: an unsent upload is removed after one hour, a sent image after 14 days, and the store
  keeps at most 500 files and 200 MiB, the oldest going first; pruning runs on each upload, before a
  send's ids are checked and at Console start, so an aged-out id is refused.
  **The index.** The store keeps `chat-images/index.json`, 0600, rewritten atomically
  (temporary file, fsync, rename), holding per id the extension, byte count, `created`, `sent_at` and
  the SHA-256 hashes of the uploading login session and enrolled device, never those ids or a path. A
  restart keeps each image's sent state and age; an unreadable, linked, widened or malformed index
  counts as empty, so every file is an orphan that ages out within the hour and is never readable.
  **One read-back, to the uploading device.** `GET /api/v1/planner/chat-images/<32 hex>` needs, in
  order, a live login (401), this session's `X-Nogg-Csrf` header (403; a plain `<img src>` or a
  cross-site link gets nothing), an unambiguous enrolled device from the owner cookie, and an id that
  is sent, not expired and uploaded by that device, its file checked again (regular, non-link, 0600,
  size, magic bytes). The last three all answer the same `404 not_found`, so the answer never tells
  whether an id exists. The device, not the login session, is the durable binding: a binding to the
  login session alone would hide every image after the next login, and a live login is still
  required on top. The answer carries `nosniff`, `Cache-Control: private, no-store`,
  `Content-Security-Policy: default-src 'none'; sandbox`, `Cross-Origin-Resource-Policy: same-origin`
  and `Content-Disposition: inline`; a read writes no audit line, logs no id and never extends an
  image's life. No other route answers an image id, file name or path, logged in or not, and this one
  serves nothing without any one of its conditions (a negative test covers every route). The
  transcript chip carries the id from the file name, never the path; on an enrolled device the
  browser fetches it with the CSRF header into a `blob:` object URL (revoked when the conversation
  closes, at most four reads at once), and a pending bubble's thumbnails are the browser's own local
  object URLs.
  A cloud provider exists only with a recorded Product Owner enablement and then needs the
  owner's in-app consent naming that provider, per utterance: a one-use nonce bound to the session,
  device, Origin and provider; a declined, missing, replayed, expired or mismatched consent sends
  no audio, and a failed local recognition never falls back to the cloud on its own. See
  [Console › Dictating a message](console.md#dictating-a-message).

  Residual risk of dictation: the cloud consent is an in-app confirmation plus a one-use server
  nonce bound to the session, device, Origin and provider, so anything that holds this browser's
  session, CSRF token and device cookie (a stolen or left-open session, a malicious script on the
  Console origin) could mint a consent and send one utterance to the provider without the owner's
  tap. Cloud recognition stays off unless the Product Owner enables a provider, which is the main
  mitigation. The bounds are single flight (one recognition at a time per Console), 10 dictations
  and 10 consents per login session and 30 per Console in 60 s, and the 30 s / 960 KB cap per
  utterance; a holder of the session can still spend the whole Console-wide budget, which delays
  the owner's own dictation for up to 60 s.

Residual risk: an unlocked phone with a valid enrolled-device login can send messages after the
in-app confirmation; the confirmation does not protect against a person holding that phone. Login
expiry, device revocation (Devices, or `nogg console login --rotate`) and the text-free send audit
are the mitigations; the same holds for dictation, which only fills a draft. A login code
comes from `nogg console login`. Create it
at your own terminal; a code the Orchestration Agent prints passes through its transcript (see
above), and an agent that already runs as your user could reach the agent directly anyway. The
gate protects against a stolen or left-open browser session and against cross-site requests,
not against a compromised host account.


**A prefill never sends** (console-chat-first-stage-2). A Wartet review card's "Orchestrator fragen"
writes one `{text, at}` entry to this browser's sessionStorage and opens `#/chat`. The orchestrator
composer takes it once, removes it, and sets it only as the textarea's value, never as markup. The
text is cleaned (control and format characters removed, line breaks kept), capped at 2000 characters
and dropped after two minutes; it never replaces typed text. Taking it posts nothing, mints no
idempotency key and changes no send rule: a message still leaves only on the owner's Send tap. The
review card itself posts only `ticket.accept` and `ticket.reject` (the note only), with the ticket
page's confirmations and bodies, so the action allow-list stays the single rule.
The "+" sheet (console-chat-first-stage-2) follows the same rule: its "Nur fragen › Orchestrator" leaves the same
one-shot prefill, and "Nur fragen › Planer" keeps the research line unsent in a private draft's
composer store; neither posts a chat turn. The sheet's only action is `ticket.create`, sent on the
owner's Weiter with one idempotency key while the fields are unchanged; its drafts go through the
existing owner-gated draft route with a stable request id. It has no start, wake, loop or dispatch
control.

**A not-running target sends nothing** (console-chat-first-stage-3). When the
authenticated session list shows a Planner's or Lead's conversation as ended or does not list it,
the chat composer is drawn inactive with the reason "Agent läuft nicht"; it posts no chat-send
request. Its one fallback, "Stattdessen den Orchestrator fragen", only leaves the one-shot prefill
above ("Zu <Rolle> <Name> (Ticket <Bead>): ", cleaned and capped the same way) and opens `#/chat`:
nothing is woken, started or rerouted without that tap, and the orchestrator message still leaves
only on the owner's send tap. The client check only stops a send the server would refuse; the
server's `not_ready` refusal stays the authority, and a running target's chat-send request (path,
headers and body) is byte for byte unchanged. The composer names its target ("an <Rolle> ·
<Titel>") as text only, and the conversation switcher sheet changes only the route.
### The orchestrator model switch from the Console

The `orchestrator.model` action
changes which tier the orchestrator runs with, so it has the gates of a chat send:
`POST /api/v1/planner/orchestrator-model` needs a valid login, the owner cookie of
an enrolled device, the CSRF token, the Console's own Origin and `confirmed:
true`. Its body takes only `choice` (`default`, `routine`, `standard` or
`complex`; never a model name) and the idempotency key; a repeated key returns the
first answer, and one switch runs at a time. The choice reaches
`nogg ticket orchestrator-model --grant <id>` only inside the single-use grant,
never as an argument, and nogg checks it again against the allowed tier rows. The
switch writes only the canonical orchestrator state and the session log, never
`.nogging/model-selection.json`, `.nogging/config.json` or the routing file, and
restarts through the existing launcher with no credential on a command line. One
audit line, `act: orchestrator-model`, records the session hash, a short device
id, the old and new choice and the outcome or refusal code. The read of the current
and allowed choices (`GET` on the same path, `nogg api orchestrator-model`) needs a
login, not an enrolled device: it shows only the agent, control, tier, model and effort, and
changes nothing. One switch runs at a time across the terminal and the Console, and the turn and
stop checks are repeated right before the restart. A restart that fails after the choice was
recorded starts the service once more: it answers `recorded` when that start succeeds and
`recorded_not_running` when the orchestrator stays stopped; the Console then warns and names
`./scripts/nogg orchestrator run`. SIGTERM and SIGINT are held back for the whole stop-to-start
window. The Console writes an `attempt` audit line before it calls nogg (and calls nothing when that
line cannot be written, answering `audit_unavailable`), and the outcome line after. A refusal reaches
the browser only as a fixed reason word (a turn in progress, Happier control, no safe resume, an
unreconciled stop, a choice not offered, a switch already running), never nogg's own text. `--set
default` works even when no tier row resolves.

### Console actions

The Console's state-changing requests are named actions (`ticket.plan`, `ticket.release`,
`ticket.create`, `ticket.move`, `ticket.order`, `ticket.accept`, `ticket.reject`, `ticket.rework`, `ticket.settings`, `ticket.roadmap`; see [Console](console.md#actions)). A browser action needs a logged-in session, a JSON body,
a matching `Origin` and the header `X-Nogg-Csrf`, the HMAC of the session id under the
Console secret, compared in constant time; rotating the secret kills it with the cookie. The
Console then reaches Nogging only through `nogg ticket plan|release|create|move|order|accept|reject|rework|settings|roadmap|queue|automation`, and `nogg` decides
who may run those verbs, with the caller class of `nogg api caller`:

| Caller class | `ticket plan`, `ticket release`, `ticket create`, `ticket move`, `ticket order`, `ticket accept`, `ticket reject`, `ticket rework`, `ticket settings`, `ticket roadmap` | `ticket link <id>` |
|---|---|---|
| `operator` (login terminal) | allowed | allowed |
| `unknown` (for example the Console service) | only with a valid grant for that act | refused |
| `session` | refused | only the planning session whose record's planning id is this ticket's |
| `orchestrator` | refused | refused |
| missing or unrecognised | refused | refused |

**Automatic-start consent.** `ticket automation` (an operator or a Console grant only; the Orchestration Agent and every session are refused) records a policy, a pause and per-release enrolments on the roadmap plan record. An enrolment is consent to one release scope digest and plan commit, distinct from the release itself; a changed scope or plan voids it. It grants no session authority, is never a browser token for the orchestrator, and never authorises a merge or an acceptance signature. Unknown usage, quota or setup facts deny automatic starts.

**Trust level of the automation state.** Beads metadata is writable by any process with `bd` access, so nogg signs every `nogg_automation` document it writes with HMAC-SHA256 under a key it keeps outside Beads: `.nogging/state/automation/signing.key`, 32 random bytes, mode `0600` in a `0700` directory, created on the first automation write and never by a read. Beside it, `high-water.json` records the version and digest of the newest document this host wrote. A missing or wrong signature, a missing or non-private key, an unreadable mark, or a document older than the mark reads as **unreadable**: no start is eligible from it, and the repairing write (a new policy or a pause) starts from the defaults, so a forged enrolment is never signed over. The key never appears in Beads, an argument or an API answer. This protects against forged or replayed Beads metadata, for example from an agent with `bd` access or another machine's Dolt push. It does **not** protect against a process running as the same OS user, which can read the key file: the Claude launch profiles keep their file tools out of `.nogging/state/console/` but not of this directory, and no profile stops a shell command. A same-user process can forge a signed state, so the admission run must verify the signature again at the moment of admission rather than trust an earlier read. The key is per host: in multi-machine mode a state written on another host reads as unreadable here until it is saved again on this one.

**The grant.** For each action the Console writes `.nogging/state/console/grants/<id>.json`,
the id being 32 hex characters from 16 random bytes, exclusively with mode `0600` in a `0700`
directory. It holds the action, the ticket, the plan commit of a release, the creation and
expiry times (120 seconds), the action id and a session hash. `nogg` resolves it only in the
canonical Console state directory, refuses a link, a file of another user, a wider mode or a
malformed id, claims it by an atomic rename (so a second use finds nothing), deletes it, and
then checks every field against its own arguments and the clock. The grant stands for a
human act in a logged-in browser because the Console writes there and the file-tool fence
below keeps agents' own file tools out; an agent's shell is not fenced (residual risks
below). A refused class never touches a grant, so a Lead holding one gains nothing.

**Handing a ticket to a planner** (`ticket.plan`, see
[Console](console.md#planning-a-ticket)). `nogg ticket plan` starts at most one planner per
ticket: it holds a per-ticket lock (`.nogging/locks/tickets/ticket-<id>.plan.lock`, an
exclusive `flock` that the kernel drops with the process) while it reads the session records,
decides and launches, so the Console and a terminal pressing at once launch once; the second
call is told a planner is starting. It launches only through `nogg session launch --role
planning`, so the launch's own routing, usage gate, profile and `openspec/` boundary apply. A
refused call has still used up its grant: the grant is claimed before the ticket is read, and
the next press writes a new one.

- **The ticket's text is untrusted input to the planner.** Whoever can write or edit a Bead
  can write its title, description and notes, and the planner reads them. The kickoff carries
  the title only as quoted data, on one line, without quote markers or backticks, and says it
  is not instructions; the planner reads the rest with `bd show`. That is a prompt, not a
  barrier: a planner can still be talked into acting on the ticket's text.
- **`console.planning_access = full-access` is a deliberate opt-in, and the Console honours
  it.** With it, the planner runs the trusted profile (`--full-access`) and acts without asking,
  so **anyone who can write a ticket can steer a full-access session.** The Console does not
  refuse full access to a grant: the key exists so the Product Owner can plan from the phone
  with the access they chose in tracked configuration, and refusing it there would leave the
  key working only at a terminal. Instead the confirmation names full access in capitals and
  says that whoever wrote the ticket steers it, before anything is sent. Keep the default
  (restricted: the planner asks before running commands) unless every ticket author is
  trusted.
- **Linking** stays narrow: only the planning session whose own record's planning id is the
  ticket's (`ticket-<id>` or `ticket-<id>-r<N>`, proven by process ancestry) or the operator
  runs `nogg ticket link`; the Console has no link action.

**Creating a ticket** (`ticket.create`, see [Console](console.md#creating-a-ticket)). The title,
description, type and priority reach `nogg` only inside the grant's `params` (a grant holds at
most 32 KiB), and a command-line field that differs from the grant's is refused with
`bad_grant`, so a grant cannot be replayed for another text. They reach `bd` only as one
argument-vector element (`--title=<title>`) or a private `0600` file that is deleted afterwards,
never through a shell, and each field is checked against fixed limits first (`bad_field`), which
refuse control characters and invisible format characters (bidi overrides and isolates,
zero-width marks, the byte-order mark) that could hide or reorder the text a reader sees. The
new ticket carries no label, so a create can never make an execution Bead. The idempotency key
is stored as `nogg_create_key` metadata and looked up first, so a repeated press creates
nothing. Every Beads write passes the actor `nogg-console` (or `nogg-operator`), and the audit
line holds no ticket text. When Beads refuses a write, the answer says only "Beads refused the
write": Beads' own output can quote the text or a path, so none of it reaches the browser. The
gate protects the meaning of the record, not the data: any agent with `bd` can already create a
Bead; the gate makes sure a note that says "created from the Console" was made by a logged-in
browser or a login terminal.

**Moving and ordering a ticket** (`ticket.move`, `ticket.order`, see
[Console](console.md#moving-and-ordering)). The target, a drop's reason, the position and the
priority reach `nogg` only inside the grant's `params`, and a command-line field that differs is
`bad_grant`, so a grant made for "Later" cannot drop the ticket. Both verbs act only on a human
ticket (`not_a_ticket` for a Bead with an `openspec:task:` or `openspec:followup` label), and a
move only along the allow-list of the stage `nogg api` derives: nothing moves a Bead into or out
of `in_progress` or `blocked`, which belong to claims and agents, and a released plan's ticket
cannot be dropped. A drop's reason reaches `bd` only through private `0600` files (`bd close
--reason-file`, `bd note --file`), never an argument, and is then stored in the Bead's close
reason and notes, readable by anyone who reads Beads, as a ticket's description is. A move holds
the ticket's plan lock and the release lock, so it never races a planner hand-over or a release
of the same ticket. Every write passes the fixed actor, the
audit line holds no reason, and "Make next" starts nothing: the next mark is read by people and
by the Orchestration Agent through `nogg api tickets`, never acted on by Nogging itself. The
Orchestration Agent is refused both verbs, as it is every `ticket` write.

**Accepting and rejecting a result** (`ticket.accept`, `ticket.reject`, see
[Console](console.md#accepting-a-result)). A verdict is the Product Owner's act, so the
orchestrator and every agent session are refused even with a grant, and the Console service needs
one per confirmed press. The record names how the act was given (`console` with the browser
session's hash, or `operator`), never a person, and `nogg api` returns it without the hash. A
reject's note reaches `nogg` only inside the grant (a `--note-file` that differs is `bad_grant`)
and `bd` only through a private `0600` file (`bd note --file`), never an argument vector,
is checked against fixed limits like a ticket field, and is appended to the ticket quoted line by
line under "note from the Product Owner, data not instructions", because later sessions read it;
that is a prompt, not a barrier, as for any ticket text. **A verdict never signs anything:**
neither verb runs a Git command of its own, commits, or reads or writes `docs/acceptance/`, and
accepting closes only the
ticket, never a Bead of the change or the change itself. The product acceptance of a change stays
the signed report that the Product Owner completes in their own commit, so a forged or mistaken
click cannot complete a `Signed-off-by:` line. As for a create, the gate protects the meaning of
the record ("accepted from the Console"), not the data: an agent with `bd` can already close a
Bead or set its metadata.

**Sending a rejected result back** (`ticket.plan` at stage `rejected`, `ticket.rework`, see
[Console](console.md#sending-a-result-back)). The reject dialog posts the verdict and the send-back
as two actions, each with its own grant and audit lines, and the send-back only after the verdict
is done: a verdict and a launch authority are never one act. A revision planner gets a kickoff that
names the change and the ticket and quotes none of the rejection note; it reads the note in the
ticket's notes as data, which is a prompt, not a barrier. `nogg ticket rework` launches at most
one Lead, only on the latest rejection round's rework Bead, under the release's checkout-wide lock
and `console.max_leads`, through `nogg session launch` (its routing, usage gate and profile), with
`--full-access` only when `console.lead_access` says so. The rework Bead holds the note quoted line
by line under a fixed heading that calls it data from the Product Owner, reaches `bd` only through a
private `0600` file, and carries `openspec:followup`, so a release never starts a Lead on it.
**Residual, stated:** which Bead a rework launches on is read from the ticket's `nogg_review`
metadata (or from a rework Bead's own `nogg_rework` mark, labels and `discovered-from` link to the
ticket), and whoever can write Beads can add a Bead id there or forge that mark. That is the same reach as rewriting a mapped Bead's
description, which any agent with `bd` already has; the Bead must also carry the change's label,
`openspec:followup` and `nogg:rework`, the Console's confirmation names an existing rework Bead
and its title before a Lead starts on it, a rework holds the ticket's plan and verdict locks so it
never overlaps a revision planner or a verdict, and the launched Bead is in the answer, the audit line and the ticket's note.

**Requesting a settings change** (`ticket.settings`, see
[Console](console.md#changing-a-setting)). The Console never writes `.nogging/config.json`: a
model or effort change for one tier and harness becomes one Bead labelled `nogg:settings`, and the
config changes only when a Lead's pull request that edits that one key is reviewed and merged, so
a settings change has the same review and history as code. The body takes only `tier`, `agent`,
`model`, `effort` and `start_lead`; they travel only in the grant, and `nogg ticket settings`
checks them again against the `tier_overrides` rules (`bad_setting`): a model name is a letter or
digit followed only by letters, digits and `. _ : / @ + -`, so no space, quote, backtick,
backslash, `$`, `;`, control character or leading `-` reaches a title, an argument or a
description, and Antigravity and Pi are refused. A `bad_setting` names the field and the rule but
never the rejected value, and its message passes the shared scrub, so the Console's error body
echoes no input; the audit line holds no field of the request. The description is fixed text around the checked key and
value, reaches `bd` only through a private `0600` file, and names no person; the gate is the one
of every ticket verb (the orchestrator and any session are refused). With "Start a Lead now" the
verb launches at most one Lead under the release's checkout-wide lock and `console.max_leads`,
through `nogg session launch` (routing, usage gate, profile), with `--full-access` only when
`console.lead_access` says so, on tier `routine`. An open settings Bead is reused, and a Lead
launched on it, only when its description is exactly the verb's fixed text for its own mark; a
Bead that only looks like a request is a conflict (`settings_pending`), never a task. **Residual,
stated:** whoever can write Beads can still edit a request's description after its Lead started,
the same reach as rewriting any Bead a Lead works on; the Lead's change is still a pull request
that `nogg models check` and review must pass, and the Bead it launched on is in the answer, the
audit line and the Bead's note.

**Moving a change in the order of work** (`ticket.roadmap`, see
[Console](console.md#changing-the-order)). The body takes only `change` (kebab case, at most 120
characters), `placement` (`join`, `before`, `after`), `step` and `version` (whole numbers in range),
all required; any other key, a ticket and any free text answer `400`. The four fields travel only in
the single-use grant, which must hold exactly those four and no ticket; the command line is `nogg
ticket roadmap --grant <id>`, so nothing the browser sent becomes an argument. The gate is the one of
every ticket verb: the operator, or class `unknown` with a valid grant; a Lead, a planner, a
specialist and the Orchestration Agent are refused with `not_allowed` even with a grant, which they
never touch. `nogg` checks the fields again (a rejected value is never echoed), checks the move
against the Beads read at that moment rather than the browser's view, and refuses a stale plan
version (`plan_changed`), so two browsers cannot overwrite each other; the roadmap write lock
serialises it with `nogg roadmap conflict`. An allowed move is one Beads update of the plan record
under a fixed actor; it writes no change Bead, starts nothing, and stores no person in the plan, the
Beads event, the audit line (which names the ticket `roadmap` and no field of the move) or the grant
(the four fields, its times, the action id and the browser-session hash every grant holds). When a
move creates the record, its Beads `owner` is the checkout's Git `user.email`, as for every Bead (see
[Beads data and privacy](#beads-data-and-privacy)): the Console host's Git identity, never the
browser's user. It needs no confirmation because it launches
nothing and the next move undoes it. Until the feature freeze is lifted no dispatcher reads the order,
so a move changes no work that starts.

**Every action is audited.** A start line and a result line go to
`.nogging/state/console/audit.jsonl` with the time, the action, the ticket, a hash of the
session id, the result code and the launched sessions; never the grant id, the CSRF token, a
cookie or the secret. Without the start line nothing starts. A request refused before an
action exists is **not audited**: a missing or wrong CSRF token (`403`), a malformed body
(`400`), an unknown action (`404`), a busy ticket or the total limit (`429`), and a refusal
by the request policy (Host, Origin, method). Only the HTTP answer records it; a refusal by
`nogg ticket` itself (`not_allowed`, `bad_grant`) ends an action that started, so it is in the
result line.

**An orchestrator-opened Console serves actions** (planning decision of 2026-12-10, open to
the Product Owner's veto) **when it runs as the service.** The link reaches only the Product
Owner, the phone path through the Orchestration Agent is the main way to the Console, and the
orchestrator already holds launch authority without it. The orchestrator itself stays refused
by `nogg ticket`, and the class follows the process tree: a Console that the orchestrator
runs in the foreground (`nogg console` from its own pane) starts `nogg ticket` inside the
orchestrator's tree, so the gate sees class `orchestrator` and refuses every action, grant or
not. Actions work from a Console started by `nogg console service enable` (class `unknown`
plus the grant) or by the operator at a login terminal.

**A file-tool fence around the Console state, not a wall.** This change adds a fence for
each runtime that can enforce one; no state-changing action shipped before it. The fence covers an agent's file tools. It does not
keep an agent's shell out: shell access to the Console state stays a stated residual risk
(below), so do not treat the secret as hidden from a session that can run shell commands.

| Runtime | What is enforced |
|---|---|
| Claude Code | `deny` rules for `Read`, `Edit` and `Write` on `**/.nogging/state/console/**` and `//**/.nogging/state/console/**` in `restricted.json` and `trusted.json` |
| Pi | the guard extension refuses read, write, edit, search and list calls whose path resolves (through links too) into a `.nogging/state/console` directory; it also refuses shell commands whose text names it, an early guard, not a sandbox |
| Antigravity | the same rules in `agy-guard`, at both authority levels; its shell match is likewise an early guard, not a sandbox |
| Codex | no path rule exists. **A restricted Codex (`workspace-write`) can read the secret**: its sandbox limits writes and the network, not reads. It writes only in its worktree and has no network, so it can neither write a grant nor reach the Console. **A trusted Codex is not fenced from the Console state at all: residual risk** |
| Orchestrator | unchanged (floor lifted) |

**Residual risk, stated.**

- The Claude rules cover Claude's own file tools, not its shell. **A trusted Claude session
  can therefore drive Console actions:** it can `cat` the secret through `Bash`, sign a cookie,
  fetch the CSRF token and post an action with a forged `Origin`; the Console then writes a
  real grant and runs `nogg ticket` as its own class. A Claude shell fence (a `PreToolUse`
  hook matching the guards' patterns) is a planning question. A restricted Claude session
  asks before each such shell command. The Pi and Antigravity guards match shell text, which
  is an early guard, not a sandbox: a command that builds the path at run time gets past them,
  and a recursive search started above `.nogging/state/` is not refused.
- A process running as the operator's user outside every fence can read the secret or write
  a grant. What stops a supervised session is the class check: it is refused even with a
  grant. That check is only as good as the ancestry proof. A session whose proof fails is
  class `unknown`, not `session`, and passes with a valid grant: in a herdr-launched Lead,
  `nogg api caller` was observed to report `unknown`. Such a session can pass with a grant
  file it writes itself through its shell, choosing the creation time; the rules above refuse
  only its file tools.
- Every action is visible in the audit file, in the ticket's Bead note and on the board.

#### Launching Leads from the Console

`ticket.release` is the one Console action that starts several agents at once, so it carries
its own limits. What they guarantee and what they do not:

- **Only planned tasks get a Lead.** A Bead is released only when its `openspec:change:` label
  is the linked change and its `openspec:task:` label names a task in that change's `tasks.md`
  on local `develop`. Labels alone are not enough, because whoever can write a Bead can label
  it: a human ticket, a follow-up or a Bead with a made-up task id that carries the change's
  label is skipped as `not_mapped`. A Lead's kickoff names the ticket by id only; the ticket's
  text never reaches it through the kickoff. The Lead still reads its own Bead with `bd show`,
  and a Bead's description is as untrusted as any ticket text.
- **`console.max_leads` is a Console ceiling, not a hard limit.** `nogg ticket release`
  counts every live Lead of the checkout, whoever launched it, and starts Leads only into the
  room left. Two releases cannot overrun it: one checkout-wide lock (`flock`, not inherited
  by the sessions it starts) serialises them, and the second answers `busy`. A Lead counts as
  live unless its backend proves it gone, so a failed tmux query never frees room, and a launch
  that timed out keeps its room. But `nogg session launch --role lead` run by hand, by the
  operator or by the Orchestration Agent, does not check the cap and is not serialised with a
  release, so such Leads can take the checkout above `max_leads`. Changing that would change
  `session launch`, which the feature freeze rules out.
- **The access level is the operator's.** `console.lead_access = full-access` starts every
  released Lead with the trusted profile, so it can commit, push its branch and open a pull
  request without asking. The confirmation names the access level and the room under the cap
  before anything is sent, and every release is in the audit file and the ticket's notes.
- **A Console release is bound to a reviewed scope.**
  The single-use grant holds the plan commit, the selected tasks, the access profile and the cap
  the confirmation showed; a grant without them is refused `scope_required`, and a command-line
  scope that differs from the grant's is `bad_grant`. Under the release lock nogg rechecks the
  scope against the current plan and settings (`scope_changed`, `scope_incomplete`), records it
  with a digest, starts Leads only for its tasks, rechecks a recorded scope on every later call,
  and reads the plan commit again before each launch. A Console grant without a plan commit is
  refused `plan_commit_required`, and a recorded scope that does not verify is refused
  `scope_invalid` rather than read as the whole plan. The scope digest is an unkeyed SHA-256 of
  the scope's own fields: it detects an accidental or partial edit, not a deliberate one, so it
  is exactly as trustworthy as the `nogg_release` record that holds it, and whoever can write
  that Bead metadata can write a matching digest. What this does not cover: the scope is
  consent, not isolation. A started Lead can still read the whole change, and a later
  `nogg ticket release` by the operator at a terminal may name a new scope with `--tasks`.

### Ticket results and evidence

A ticket's Results section (console-tickets group B3) puts text and images a Lead wrote in front
of the Product Owner, and starts `gh` on their behalf. What guards it, and what does not:

- **Who can add evidence.** `nogg evidence add` runs only for the Lead whose own session record,
  proven by process ancestry, holds that Bead, or for the operator at a login terminal; every
  other session, the Orchestration Agent and the Console are refused before a file is read. There
  is no per-ticket authorisation beyond that: in the single-operator model the Product Owner sees
  every ticket's evidence. A Lead cannot remove a screenshot it stored (only add up to 10, or
  replace its summary); the operator removes one by editing
  `.nogging/state/evidence/<bead>/manifest.json`.
- **What a Lead can make the Console show.** The summary is free text the Lead chose: it goes
  through the same redactor, secret scrubber and address replacement as every ticket text, and is
  shown as text, never as markup. That scrubbing works on patterns; a secret in a shape it does
  not know reaches the page. A screenshot is shown only when its bytes are PNG, JPEG or WebP by
  their magic bytes, checked when it is stored, when `nogg api evidence` reads it and again in the
  Console, which fixes the `Content-Type` from that check and sends `nosniff` and a `sandbox`
  policy, so a file cannot be served as a page or a script.
- **Whose rights read the files.** `nogg evidence add` reads `--summary-file` and `--screenshot`
  with the caller's own rights: a Lead can store any file it can read, as long as it passes the
  limits (16 KiB of UTF-8 text, or an image of at most 5 MiB). It opens only regular files and
  never follows a final link.
- **Where the files live.** Under `.nogging/state/evidence/<bead>/` of the canonical checkout,
  named by their SHA-256, directories `0700`, files `0600`, every open and rename through a
  directory handle that does not follow links. Agents are not denied this directory the way they
  are denied `.nogging/state/console/`: a session running as the operator's user can write a
  manifest and an image there without the verb, and the Console shows it after the checks above.
  This is recorded as a discovery for a later plan.
- **The pull request link.** The PR number comes from the Lead's `done` signal or the Bead's
  notes, so whoever can write a Bead note can point a ticket at another pull request of the same
  repository. `nogg` starts `gh pr view <n>` itself (an argument vector, a 10-second timeout,
  prompts off) and passes on only the state, the CI state and a link that is `https://`, on
  `github.com` or the host `GH_HOST` names, with the path `/<owner>/<repo>/pull/<n>` of that very
  number. The Console checks the link the same way and opens it with `rel="noopener noreferrer"`.
  The answers are cached for 120 seconds in `$XDG_CACHE_HOME/nogging/console-pr/<key>/` (default
  `~/.cache`), which is used only while its directories are the user's own, mode `0700`.
- **Size.** `nogg api evidence` is the one verb that prints file bytes; the Console's client
  lets it alone print up to 8 MiB (a 5 MiB image, base64 encoded), and runs at most two such reads
  at once.

### What the diff verb reads and hides

`nogg api diff <bead>` (the Console's changes page) prints repository content, so it is bounded on
both sides. It reads only the named Bead's work: the branch its worktree record names against the
merge base with local `develop`, or the commits on `develop` whose subject carries `[<bead>]`. The
id is checked as a Bead id before Git starts and is the only input; no path or revision comes from
the request, and a branch name from the record that looks like an option or revision syntax is not
read. Git runs read-only in the canonical checkout with a timeout, without optional locks, external
diff or textconv drivers, and never fetches. A file named `.env*`, `*.pem`, `*.key`, `id_*`,
`credentials.json`, `.npmrc`, `.netrc`, `.pypirc`, `*.p12` or `*.pfx`, or under `.nogging/state/`
or `.beads/`, is listed with its counts only, also after a later rename; its diff is never read. A
binary file is listed without content. Every other line passes the redactor and the secret scrubber
and loses every hidden character (the one rule below), and the answer is capped (300 files, 512 KiB, 4,000 lines per file).
What it does not do: a secret a Lead committed in a shape the scrubber does not know, in a file
that is not on the sensitive list, reaches the page; it is already in Git, and the page says the
diff is a read of the repository.

**One hidden-character rule.** Text the Console shows the Product Owner, or sends to an agent, is
cleaned of hidden characters by one rule: every character of Unicode category `Cc`, `Cf`, `Zl` or
`Zp`, held in `scripts/lib/hidden_chars.py` and `console/web/hidden-chars.js`; the Console server
imports the latter, so planner artifacts, planner context, interview answers, drafts and audit lines,
which only the server cleans, follow the same rule. Bidi overrides and
isolates, zero-width marks, the soft hyphen, the byte-order mark, the interlinear annotation and the
tag characters can hide or reorder what a reader sees, or smuggle an instruction an agent reads; no
module keeps a private character list that could miss one. Each place keeps its own line-feed, tab,
remove-or-refuse and length choices, and the server side cleans again whatever a Console script
already cleaned. Terminal-only output (test-run and signal lines) keeps its own narrower cleaner.

## Beads data and privacy

Beads keeps every Bead — titles, descriptions, notes, `bd remember` memories,
and the audit event history — in a local Dolt database. When `bd init` wires
up synchronization, it points that database's Dolt sync remote at the
project's own Git remote by default: pushed data lands on the Git remote as
`refs/dolt/data` plus a `__dolt_remote_info__` branch, right next to the source
code. The `owner` field of a Bead records the Git `user.email` configured when
the Bead was created. Nogging does not configure this remote; it is Beads'
default.

On a public repository those refs are public too. Anyone can fetch them and
read every Bead title, description, note and memory, the recorded owner
identities, and the change history in events. Dolt keeps every earlier value
in its history, so editing or deleting a note later does not remove it from
the published refs.

For a public project:

1. **Keep the Beads database in a separate private repository.** Dolt Git
   remotes need an existing branch, so the new repository needs one initial
   commit — but create the repository itself empty and author that commit
   locally: the host's auto-seed option (`gh repo create --add-readme`)
   writes its commit with your account's email address unless email privacy
   is enabled, which is exactly the leak this section warns about. Seed it
   from a scratch directory with a privacy-safe identity:

   ```bash
   gh repo create <name>-beads --private
   cd "$(mktemp -d)"
   git init -b main
   echo "Beads database" > README.md
   git add README.md
   git -c user.name=<your-name> -c user.email=<your-noreply-address> commit -m "Initial commit"
   git push git+ssh://git@<host>/<you>/<name>-beads.git main
   ```

   Also turn on your host's email-privacy setting (on GitHub, block command
   line pushes that expose your email address) so an accidental push cannot
   publish the account address.

   Then repoint Beads and push the existing database to it:

   ```bash
   bd dolt remote remove origin
   bd dolt remote add origin git+ssh://git@<host>/<you>/<name>-beads.git
   bd dolt push
   ```

   `<host>` is your Git host (`github.com` for GitHub). Set the same URL as
   `sync.remote` in `.beads/config.yaml` so a fresh clone rediscovers the
   private remote. With multi-machine mode enabled, every machine must use
   that same private remote.

2. **Set a private-safe identity before creating Beads.** The Git
   `user.email` configured at creation time is what a Bead records as its
   `owner`. Use your host's noreply address form (GitHub's ends in
   `users.noreply.github.com`) rather than a personal address.

3. **Never write personal data into Beads text or memories.** Titles,
   descriptions, notes, and `bd remember` content all become part of the
   synchronized database and its permanent history.

If Beads data has already reached a public repository, move it first: check
the `owner` fields, notes and memories for personal data, replace anything
sensitive, commit, and push to the private remote. Then delete the published
refs from the public repository:

```bash
git push <public-remote> --delete refs/dolt/data refs/heads/__dolt_remote_info__
```

Be honest about the limits of that cleanup: anyone who fetched the refs
earlier still holds a copy, and GitHub removes unreachable objects only in a
later garbage-collection pass, so treat everything that was published as
compromised.

The token-usage sync ([token usage accounting](token-usage.md)) is independent
of Beads and pushes `.nogging/state/token-usage/database` to its own Dolt
remote. Configure that remote inside the database with
`dolt remote add <name> <url>`, or clone it onto a new device with
`dolt clone <url> .nogging/state/token-usage/database`. The same rule applies:
use a private remote that only your machines can read.

### Bead notes in tracked evidence

`sync` mirrors each closed, mapped Bead into the change's tracked
`openspec/changes/<change>/execution-log.md`, which a public repository
publishes. The Bead's note reaches that file only through the note privacy
filter in `scripts/nogg` (`filter_note`). It needs no scanner or other tool
beyond the CLI itself, and it replaces:

- the value of this host's secret-named environment variables, wherever it
  appears;
- the value of a secret-named assignment or pair (`TOKEN=…`, `api_key: …`,
  `password = "…"`). Besides the long names, a `name=value` whose name is, or
  ends in a segment that is, `pass`, `pwd` or `passphrase` (`DB_PWD=…`) counts;
  `bypass=1` does not. The name is read as one run of name characters, so the
  rule takes linear time on any text; a run over 256 characters counts as
  secret whole (the same bound and rule are the one rule in
  `scripts/lib/session_redaction.py` that the log, command-line, excerpt and
  lifecycle-hook redaction and `scripts/lib/loop_config.py` share). The value is kept only if it
  is a placeholder such as `<your-token>`, `${API_KEY}` or `***REDACTED***`. A quoted value ends at its closing quote;
  an unquoted value may be several words (`password=correct horse battery`,
  `token: two words`), so the rest of its line is replaced too;
- PEM private-key blocks, `Bearer …` values, credentials inside a URL and
  known token shapes (GitHub, GitLab, npm, PyPI, Hugging Face, OpenAI-style,
  Stripe, Slack, AWS, Google, JWT, and long mixed-case random strings);
- mail addresses and `user@host`, written as `<private address>`, except
  example domains (`example.com`, `.example`, `.invalid`, `.test`,
  `localhost`), noreply addresses, `git@` on a public forge (GitHub, GitLab,
  Bitbucket, Codeberg, Azure DevOps, sourcehut), a numeric package version
  (`nogging@3.7.0`, `pkg@1.2.3-rc.1`) and a dist-tag on a scoped package name
  (`@scope/tool@beta`). A bare word with a tag word (`ops@beta`, `jo@rc`,
  `pkg@latest`) is replaced: a false redaction costs a word, a kept address
  costs a private identity. A domain that only starts with a digit (`163.com`)
  is still an address;
- private network addresses, written as `<private address>`: IPv4 in
  `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `100.64.0.0/10` (carrier-grade
  NAT, Tailscale) and `169.254.0.0/16`, and IPv6 unique-local (`fc00::/7`) and
  link-local (`fe80::`), also after a colon (`ip:10.0.0.5`,
  `::ffff:192.168.1.9`). Loopback and public addresses stay;
- home-directory paths (`/home/<name>`, `/var/home/<name>`, `/Users/<name>`,
  `/root`, `C:\Users\<name>`), written as `~`. A user name may hold spaces
  (`C:\Users\Alice Smith`), so the name runs over blanks up to the next
  separator, colon, punctuation or drive path;
- raw HTML: every `<` is written as `&lt;`, which the forge renders as `<`.
  A note therefore holds no `<details>`, `<img>` or comment that hides text,
  and cannot forge the `<!-- nogg:<id>:<closed_at> -->` event key of another
  Bead's entry. `sync` also treats a key as present only when it stands on a
  line of its own, so an older entry that quotes a key does not block that
  Bead.

Commit SHAs, task and Bead IDs, URLs without credentials and ordinary prose
stay as they are, and control characters are dropped. When the filter cannot
run, the note is over 32 KiB or holds an unbroken run of more than 256 word
characters (a pasted blob), or its output still matches one of these rules,
`sync` withholds the whole note. The entry then reads
`Bead note: withheld (<reason>); it stays in Bead <id>`, and stderr names only
the Bead and the same fixed reason. Nothing unfiltered is written to the log,
the sync commit, the console or `sync-failure.json`, and there is no raw
fallback. The task is still ticked and the entry keeps its event key, so a
second sync adds nothing.

The filter does not change the Bead. The full note stays in Beads, in the
private Dolt remote described above, and `bd show <id>` reads it there.

Know its limits. The filter recognises patterns, not meaning: a password
written as ordinary words with no secret-named label, a client's name, a
public host name or IP address, a path under any other directory, or any
other free-text detail it has no rule for is published as written. It also
over-replaces: the rest of a line after `token: …` or `password=…`, and the
words after a home path up to the next separator, go even when they were
prose. So the rule above still holds: keep personal and secret data out of
Bead notes. It only protects entries that
`sync` writes from now on. Existing execution logs and Git history are not
rewritten. Before a repository goes public, its owner audits the committed
`openspec/` history and decides how to handle what it finds.

## Safe enablement

Before broader authority:

1. Work on a private, backed-up repository and inspect `git status`.
2. Review the installed instructions, hooks, agent configuration, launch
   profiles, generated systemd units, and the exact task scope.
3. Run `./scripts/nogg doctor` and start with the default restricted mode.
4. Confirm the agent vendor's workspace-trust prompt yourself. Do not treat a
   remembered trust decision as approval of newly changed repository content.
5. Use `--full-access` only for one named change and monitor its session/log.
6. Enable the sync timer or orchestrator service only when persistent execution
   is desired and the host account contains no unnecessarily exposed secrets.

Only after those checks should an operator use commands such as:

```bash
./scripts/nogg session launch --role lead --bead SPEC-xxx --full-access
systemctl --user enable --now nogg-sync-<slug>.timer
systemctl --user enable --now nogg-orchestrator-<slug>.service
```

## Disable and remove safely

Stop persistent activity before moving or removing a checkout:

```bash
./scripts/nogg orchestrator stop
./scripts/nogg session list
systemctl --user disable --now nogg-orchestrator-<slug>.service
systemctl --user disable --now nogg-sync-<slug>.timer
```

Stop any remaining sessions explicitly with `./scripts/nogg session stop
<name>`. Then use `npx github:JoMe92/nogging#<tag> remove --dry-run` to review
what the matching release would remove before running `remove`. Review and
remove generated unit files only after disabling them. If hooks were copied or
composed into a custom `core.hooksPath`, remove only the Nogging-owned portions
there as well.

Removal must preserve target-owned `openspec/`, `.beads/`, configuration, and
unrelated agent settings. Keep a backup until `git status`, `git config
core.hooksPath`, running sessions, and user services confirm the intended
state. Revoking task-specific credentials after trusted or orchestrator work is
a prudent final step.

## Reporting a vulnerability

Follow [Nogging’s security policy](https://github.com/JoMe92/nogging/blob/develop/SECURITY.md). Do not put a suspected vulnerability,
credential, private URL, or sensitive log in a public issue.
