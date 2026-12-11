## MODIFIED Requirements

### Requirement: Pi's restricted level carries no sandbox, and this is stated plainly

`docs/using-with-pi.md`, `docs/security-model.md`, `AGENTS.md` *Tool notes*
and `scripts/nogg doctor` SHALL each state what Pi's `restricted` level
enforces:

- the command floor;
- the `openspec/` write boundary;
- the mount fence;
- the guard's restricted denies.

They SHALL also state that it has no network or filesystem isolation, which is
weaker than Codex's `restricted` level, and that no OS sandbox is planned for
Pi (Product Owner decision of 2026-12-11). They SHALL say that the restricted
denies are guard rules on Pi's shell tool, not an operating-system boundary,
and SHALL name Codex's `restricted` level, or a VM or container the operator
puts around the whole host, as the way to get OS isolation.

#### Scenario: The limitation is written down

- **WHEN** `docs/using-with-pi.md` is read
- **THEN** it states that Pi's `restricted` level has no network or filesystem sandbox and that none is planned
- **AND** it lists the restricted denies the guard enforces and says they are not an operating-system boundary
- **AND** it names Codex's `restricted` level or an operator-provided VM or container as the way to OS isolation

### Requirement: The Pi delegation path is written down

`AGENTS.md` *Tool notes* SHALL carry a **Pi** subsection stating the
following:

- The write boundary is the guard extension.
- A Pi Lead delegates in process through the `specialist` tool.
- An out-of-process
  `session launch --agent pi --role specialist:<type> --bead <id>` session
  remains available and receives its roster text.
- The entry points are `.pi/prompts/{plan,discovery-review,sync-now}.md`.

#### Scenario: The Pi delegation path is written down

- **WHEN** `AGENTS.md` *Tool notes* is read
- **THEN** it names the in-process `specialist` tool and `session launch --agent pi --role specialist:<type>` as the Pi specialist mechanisms
- **AND** it states the specialist boundary rules still apply

### Requirement: doctor reports Pi availability and extension trust

`scripts/nogg doctor` SHALL report whether `pi` is on `PATH`, and the absence
of `pi` alone SHALL NOT make `doctor` exit non-zero. When `pi` is on `PATH`,
`.pi/extensions/nogging-guard.ts` exists and the project has no Pi trust
decision recorded, `doctor` SHALL print an informational NOTE naming `/trust`
and `--approve`, without treating it as a failure.

#### Scenario: Pi absent does not fail doctor

- **WHEN** `doctor` runs on a host without `pi` installed
- **THEN** it reports `pi` as not installed
- **AND** it exits zero

#### Scenario: An untrusted guard extension is surfaced

- **WHEN** `pi` is on `PATH`, `.pi/extensions/nogging-guard.ts` exists, and the project has no trust decision recorded
- **AND** `doctor` runs
- **THEN** it prints a NOTE naming `/trust` and `--approve`
- **AND** it does not exit non-zero because of that NOTE

## ADDED Requirements

### Requirement: A restricted Pi session is denied what Claude's restricted profile denies

`scripts/session-launch` SHALL export these values to the Pi process:

- `NOGG_SESSION_AUTHORITY`;
- `NOGG_SESSION_READ_ONLY`.

The guard SHALL refuse the Bash commands that
`.nogging/launch-profiles/restricted.json` denies, naming the allowed way
forward, when either of these holds:

- the authority is `restricted`;
- a supervised session has no authority value.

Trusted and standalone Pi SHALL keep today's behaviour. A test SHALL prove
that the guard refuses every restricted Bash deny.

#### Scenario: A restricted Pi Lead cannot push

- **WHEN** a restricted supervised Pi session runs `git push origin HEAD`
- **THEN** the guard blocks the call
- **AND** the reason names committing locally and signalling done with an unpushed branch

#### Scenario: A trusted Pi Lead still pushes

- **WHEN** a `--full-access` Pi session runs `git push origin HEAD`
- **THEN** the guard allows the call

#### Scenario: A missing authority fails closed

- **WHEN** a supervised Pi session has `NOGG_SESSION_NAME` set and no `NOGG_SESSION_AUTHORITY`
- **THEN** `gh pr create` is blocked

#### Scenario: Standalone Pi is unchanged

- **WHEN** Pi runs with `NOGG_SESSION_NAME` unset and runs `git push origin HEAD`
- **THEN** the guard allows the call, as before this change

#### Scenario: The deny list cannot drift

- **WHEN** a Bash deny is added to `restricted.json` and not to the guard
- **THEN** the parity test fails naming the missing command

### Requirement: Pi capabilities and launch notices follow its authority

`session capabilities --agent pi` SHALL derive its push, pull-request and Dolt
answers from the guard's authority policy. The launch notice of a restricted
Pi session SHALL NOT promise approval prompts that Pi does not have.

#### Scenario: Capabilities tell the truth

- **WHEN** `session capabilities --agent pi --profile restricted` runs
- **THEN** push and open pull request read `no` with the guard as the reason

#### Scenario: Trusted capabilities are unchanged

- **WHEN** `session capabilities --agent pi --profile trusted` runs
- **THEN** push and open pull request read `yes`

### Requirement: A read-only, restricted or loop Pi session starts with fewer tools

The launcher SHALL pass these flags to Pi:

| Launch | Flags |
| --- | --- |
| read-only | `--tools read,grep,find,ls` and `--no-mcp` |
| restricted `loop` | `--tools read,grep,find,ls` and `--no-mcp` |
| restricted | `--no-mcp` |

A trusted launch SHALL keep the operator's MCP configuration. With
`NOGG_SESSION_READ_ONLY=1` the guard SHALL also deny `bash`, `write` and
`edit`. The wrapper SHALL refuse a flag that it cannot honour for Pi instead
of dropping it.

#### Scenario: Read-only is honoured

- **WHEN** `session launch --agent pi --read-only` runs
- **THEN** the Pi argv carries `--tools read,grep,find,ls` and `--no-mcp`
- **AND** a `write` call in that session is blocked by the guard

#### Scenario: Restricted Pi has no MCP tools

- **WHEN** a restricted Pi session launches with `.pi/mcp.json` present
- **THEN** its argv carries `--no-mcp`

#### Scenario: Trusted Pi keeps MCP

- **WHEN** a `--full-access` Pi session launches
- **THEN** its argv does not carry `--no-mcp`

### Requirement: Every Pi session is primed with Beads context

`.pi/extensions/nogging-context.ts` SHALL load once in every trusted Pi
session. It SHALL be inert in a child of another runtime and in a specialist
child.

In a Beads workspace with `bd` available, it SHALL run `bd prime`:

- at start;
- at resume;
- after compaction.

Each run is bounded to 10 seconds and 32 KiB. The output SHALL be injected as
one message that a later prime replaces. A failure SHALL inject nothing.

#### Scenario: A new session is primed

- **WHEN** a Pi session starts in a Beads workspace with `bd` on `PATH`
- **THEN** the first model request carries the `bd prime` output once

#### Scenario: Compaction primes again without stacking

- **WHEN** the session compacts
- **THEN** the next request carries the fresh prime and not the old one

#### Scenario: A broken bd never blocks the session

- **WHEN** `bd prime` hangs
- **THEN** the session proceeds after the timeout with no injected message

### Requirement: Path rules reach a Pi session when a matching file is first touched

For each `.claude/rules/*.md` whose `paths:` globs match the normalized path of
a `read`, `edit` or `write` call, the context extension SHALL append the rule
body to the first matching tool result of the session. It SHALL append it
again after a compaction. A rule without `paths:` SHALL be given together with
the Beads priming.

#### Scenario: A path rule reaches the model when it matters

- **WHEN** a Pi session first edits a file under `openspec/`
- **THEN** the result of that edit carries the body of `.claude/rules/openspec.md`
- **AND** a second edit under `openspec/` does not repeat it

### Requirement: Pi discovers the shipped skills

The installer's `.agents/skills` SHALL remain the skill root that Pi discovers
in a trusted project. Every shipped `SKILL.md` SHALL pass a check of the
frontmatter that Pi requires. The docs and the lean agents block SHALL
describe this discovery instead of saying that Pi loads no skills.

#### Scenario: The shipped skills are valid for Pi

- **WHEN** the skills check runs over the shipped `.agents/skills`
- **THEN** every `SKILL.md` passes

#### Scenario: A broken skill is caught

- **WHEN** a `SKILL.md` lacks a description
- **THEN** the check fails naming that file

### Requirement: doctor notes Pi's prerequisites

When `pi` is on `PATH`, `doctor` SHALL print a NOTE, never a failure, for each
of these:

- the Node that runs `pi` is older than 22.19.0;
- `pi` is older than 1.4.0;
- the lifecycle, context or specialists extension is missing.

#### Scenario: An old Pi is noted

- **WHEN** `pi --version` reports 1.3.2
- **THEN** `doctor` prints a NOTE naming 1.4.0 as the minimum
- **AND** its exit code is unchanged

### Requirement: doctor names a missing Pi provider credential without exposing it

For every provider a Pi tier may use (a default row, a project order or row,
or a routed Pi entry), `doctor` SHALL run `pi auth check` bounded to 10
seconds, without refreshing or requesting the credential, and SHALL print a
NOTE, never a failure, for one that is not `ready`. The NOTE SHALL name the
provider, its state, the tiers that fall back meanwhile and the fix, and SHALL
never contain a credential.

#### Scenario: A provider without a key is noted without exposing anything

- **WHEN** `pi auth check` reports `not_ready` for `anthropic`, which the `complex` order lists first
- **THEN** `doctor` prints a NOTE naming `anthropic`, the `complex` tier falling back and the `/login` fix
- **AND** no key value appears in its output and the check was run without asking for the credential

### Requirement: A trusted Pi session can fetch web pages

The optional `web-fetch` extension SHALL register a `web_fetch` tool when it is
enabled through `pi_extensions` in a trusted session that is not read-only and
not a loop. It SHALL register nothing otherwise.

The tool SHALL:

- accept only `http` and `https`;
- follow at most five redirects;
- stop after 20 seconds or 2 MiB;
- reduce HTML to text, return other text and JSON unchanged, and refuse other
  types;
- send no cookies, authorization or proxy credentials.

#### Scenario: A restricted session has no web tool

- **WHEN** a restricted Pi session loads the enabled extension
- **THEN** no `web_fetch` tool is registered

#### Scenario: A page is read as text

- **WHEN** a trusted session fetches a public HTML page
- **THEN** the tool returns its readable text without scripts or styles

### Requirement: web_fetch never reaches a private address

`web_fetch` SHALL re-check every redirect hop and connect only to the address
it checked. It SHALL refuse these addresses:

- loopback;
- private;
- link-local;
- carrier-grade NAT;
- unique-local;
- multicast;
- unspecified;
- cloud-metadata.

#### Scenario: A private address is refused

- **WHEN** `web_fetch` is asked for a URL whose host resolves to 10.0.0.5
- **THEN** the tool refuses and makes no connection

#### Scenario: A redirect to loopback is refused

- **WHEN** a public URL redirects to `http://127.0.0.1/`
- **THEN** the tool refuses at that hop

### Requirement: A supervised Pi session loads only the extensions Nogging lists

A supervised Pi launch, and every specialist child, SHALL pass
`--no-extensions` and load with `-e` only: Nogging's own extensions from a
read-only launch snapshot whose hashes are recorded, the `pi_extensions`, and
herdr's Pi integration on the herdr backend when installed. Nothing else
SHALL load, including replacement MCP extensions; a trusted session keeps MCP
through `builtin:mcp`. Standalone Pi SHALL be unchanged.

#### Scenario: Only the listed extensions load

- **WHEN** a restricted Pi Lead launches while the operator's Pi home holds a personal extension and a package
- **THEN** the Pi argv carries `--no-extensions` and exactly the expected `-e` paths
- **AND** neither the personal extension nor the package is among them

#### Scenario: An edited worktree guard is not used

- **WHEN** a Lead edits `.pi/extensions/nogging-guard.ts` in its worktree and the session reloads
- **THEN** the session still loads the guard from its launch snapshot, whose hash is in the record

#### Scenario: A trusted session keeps built-in MCP

- **WHEN** a `--full-access` Pi session launches
- **THEN** its argv carries `-e builtin:mcp` after `--no-extensions`

### Requirement: Pi capabilities name what enforces them

`session capabilities --agent pi` SHALL name, for each answer, the control
that enforces it (the guard, a launch flag, or nothing), and SHALL state that
no OS isolation exists for Pi.

#### Scenario: The enforcing control is named

- **WHEN** `session capabilities --agent pi --json` runs for a restricted profile
- **THEN** the push answer is `no` and names the guard, and the output states that Pi has no OS isolation

### Requirement: Nogging's Pi extensions survive a reload

No Nogging Pi extension SHALL keep a process-global marker that stops it from
registering in a new runtime. Each SHALL register on `session_start` and close
its watchers, timers, child processes and files in an idempotent
`session_shutdown` handler. After `/reload` exactly one instance of each
handler SHALL be active.

#### Scenario: After a reload the session is primed once

- **WHEN** a primed Pi session runs `/reload`
- **THEN** the new runtime primes once, no earlier priming message is stacked, and no timer of the old runtime is left

