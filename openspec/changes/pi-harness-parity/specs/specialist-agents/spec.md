## ADDED Requirements

### Requirement: A Pi Lead runs the roster in process

`.pi/extensions/nogging-specialists.ts` SHALL give every trusted Pi session a
`specialist` tool that takes a roster type and a task. The roster SHALL come
from `.claude/agents/<type>.md`, with each roster tool mapped to its Pi tool.
An entry that names an unmapped tool SHALL be unavailable. `session
capabilities --agent pi` SHALL report how many entries are available.

#### Scenario: Roster tools map to Pi tools

- **WHEN** a roster entry lists Read, Grep, Glob, Bash, Edit and Write
- **THEN** its child gets `read`, `grep`, `find` and `ls`, `bash`, `edit` and `write`
- **AND** an entry listing any other tool is reported unavailable with the tool named

#### Scenario: A Pi Lead asks the code reviewer

- **WHEN** a Pi Lead calls `specialist` with type `code-reviewer` and a task
- **THEN** a child Pi runs with the code reviewer's instructions and mapped tools, and its final text is returned with its usage

#### Scenario: Capabilities report Pi specialists

- **WHEN** `session capabilities --agent pi` runs in a checkout with the extension and the six roster files
- **THEN** in-process specialists read `yes` with six available

### Requirement: A Pi specialist child runs with the parent's model and only its roster's tools

Each specialist SHALL run as a child Pi process with all of the following:

- JSON print mode;
- no session file;
- no MCP;
- only the mapped tools;
- the guard;
- the parent's provider, model and thinking;
- the roster body plus the boundary rules as appended system prompt;
- the role `specialist:<type>`;
- no `NOGG_SESSION_NAME`.

#### Scenario: The child inherits the parent's model and stays quiet

- **WHEN** a Pi Lead on provider P, model M and thinking T calls `specialist`
- **THEN** the child argv carries P, M and T, `--no-mcp` and `--no-session`
- **AND** its environment has no `NOGG_SESSION_NAME`, so it reports no lifecycle events

### Requirement: A Pi specialist child is bounded

At most two specialist children SHALL run at once per session. Each SHALL run
within a wall time (default 30 minutes) and SHALL be killed on abort. The tool
SHALL return the child's final text, capped at 64 KiB, with the child's summed
usage.

#### Scenario: An aborted call leaves no child behind

- **WHEN** the Lead's tool call is aborted
- **THEN** the child process is terminated and the tool reports the abort

#### Scenario: A third concurrent specialist is refused

- **WHEN** two specialist children are running and a third call arrives
- **THEN** the third call starts no child and is refused, naming the cap of two

### Requirement: The guard keeps a specialist child out of commits and Beads changes

For a `specialist:` role, the guard SHALL refuse:

- Git commands that commit, push, merge, rebase, reset or tag;
- every `bd` subcommand except `show`, `list`, `ready` and `search`;
- every `nogg` subcommand except `test`, `run-quiet`, `validate`, `doctor`
  and `recover`.

Each refusal SHALL name the Lead as the owner of commits and Bead changes.

#### Scenario: A specialist cannot commit or close the Bead

- **WHEN** a specialist child runs `git commit -m x` or `bd close SPEC-1`
- **THEN** the guard blocks the call, naming the Lead as the owner of commits and Bead changes

### Requirement: An out-of-process Pi specialist receives its roster text

`session launch --agent pi --role specialist:<type>` SHALL append the body of
`.claude/agents/<type>.md` and the fixed specialist boundary rules to the
launch prompt. An unknown type SHALL refuse before any side effect.

#### Scenario: A Pi specialist session knows its role

- **WHEN** `session launch --agent pi --role specialist:architect --bead <id>` runs
- **THEN** the Pi argv's appended system prompt contains the architect roster body and the boundary rules

### Requirement: Pi specialist children write one at a time and name their Git state

At most one writing specialist (`backend-engineer`, `frontend-engineer`,
`test-runner`) SHALL run at a time in a worktree; read-only roster entries
may run beside it within the cap of two. A read-only or restricted-loop
parent SHALL offer only the read-only entries. Each tool result SHALL name
the commit and a hash of the worktree state the child started from. A child
SHALL start with `--no-extensions` and the parent's guard snapshot, and no
child SHALL outlive its runtime's shutdown or reload.

#### Scenario: Two writers never run at once

- **WHEN** a `backend-engineer` child is running and the Lead calls `test-runner`
- **THEN** the second call starts no child and is refused, naming the running writer

#### Scenario: A review names the state it saw

- **WHEN** a `code-reviewer` child finishes
- **THEN** the tool result names the commit and the worktree state hash it started from

