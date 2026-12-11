## ADDED Requirements

### Requirement: A sandboxed Codex session can write what its Bead needs and nothing more

A Codex session launched with `--bead <id>` under a `workspace-write` sandbox
SHALL add exactly two writable roots to the ones it has today: the
implementation worktree that `nogg worktree implement` allocates for that
Bead, and `$XDG_CACHE_HOME/nogging/usage/reservations`. No other path SHALL
become writable. The launch output and the session record SHALL list every
writable root.

#### Scenario: The Bead's worktree is writable

- **WHEN** a Codex Lead is launched for a Bead and computes its writable roots
- **THEN** the roots include the implementation worktree path for that Bead, which covers its `.nogging/state`, and the usage reservation directory
- **AND** they still include the working directory, the Git common directory and any granted agent state

#### Scenario: Another worktree is not writable

- **WHEN** the same launch is inspected
- **THEN** no other `<checkout>-<id>` sibling path and no usage-cache path outside `reservations` is a writable root

#### Scenario: The roots are visible

- **WHEN** the launch completes
- **THEN** its output and the session record list every writable root

### Requirement: A write outside the sandbox is reported with its next step

When a Nogging command run inside a sandboxed or fenced session fails to write
because the file system is read-only, it SHALL print the path, say that the
path lies outside the session's writable roots, and name the next step: ask
the operator, or signal blocked naming that path. It SHALL NOT print a bare
traceback. For an `openspec/` path it SHALL say that `openspec/` opens only in
a planning session and that a discovery note is the way to record the need.

#### Scenario: A read-only state write is explained

- **WHEN** a Nogging command cannot create a file because its directory is read-only
- **THEN** it exits non-zero with a message naming the path, the sandbox and the next step, and no traceback

### Requirement: Every Nogging refusal names what is allowed

Every Nogging-owned refusal SHALL name the rule that refused and at least one
allowed way forward. This covers the Claude OpenSpec guard, the Pi guard, the
Antigravity guard, `nogg`'s floor and fence refusals, and the Codex floor
rules where the installed Codex supports a justification text. The
instruction files SHALL tell an agent to use a named alternative once and to
signal blocked only when none exists.

#### Scenario: A floor refusal suggests an allowed spelling

- **WHEN** the Pi or the Antigravity guard refuses `rm -rf build/`
- **THEN** the refusal text names the command floor and suggests an allowed alternative

#### Scenario: The instructions keep the no-route-around rule

- **WHEN** hard rule 6 in `AGENTS.md` is read
- **THEN** it says to use a named allowed alternative once, to signal blocked when there is none, and never to switch runtime or retry the same command

#### Scenario: An OpenSpec refusal points to a discovery

- **WHEN** the Claude OpenSpec guard refuses an edit under `openspec/` outside a planning session
- **THEN** its stderr names the write boundary and says to record a discovery note instead
