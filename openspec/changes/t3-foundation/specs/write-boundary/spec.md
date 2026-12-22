## MODIFIED Requirements

### Requirement: Tool-level enforcement of the OpenSpec write boundary

The Claude Code configuration SHALL include a `PreToolUse` hook matching the
`Edit` and `Write` tools that blocks the tool call when the target path is
under `openspec/` and no fresh planning lock is present. When a fresh planning lock
is present, the hook SHALL allow the tool call only for the lock's owner, as the
`tool-agnostic-write-boundary` requirement "Only the owner writes openspec" defines,
and block it for every other caller. The hook SHALL NOT interfere with edits to paths
outside `openspec/`.

#### Scenario: Write into openspec without the planning lock is blocked

- **WHEN** an `Edit` or `Write` targets a path under `openspec/`
- **AND** `.nogging/locks/planning.lock` does not exist
- **THEN** the tool call is blocked before it runs
- **AND** the agent receives a message explaining that `openspec/` is writable only in a planning session

#### Scenario: Write into openspec with the planning lock is allowed

- **WHEN** an `Edit` or `Write` targets a path under `openspec/` of the lock's checkout
- **AND** a fresh planning lock names the caller as its owner
- **THEN** the tool call proceeds

#### Scenario: Write into openspec by another caller is blocked

- **WHEN** an `Edit` or `Write` targets a path under `openspec/`
- **AND** a fresh planning lock names another owner
- **THEN** the tool call is blocked and the message names the owner kind and checkout

#### Scenario: Write outside openspec is unaffected

- **WHEN** an `Edit` or `Write` targets a path outside `openspec/`
- **THEN** the hook does not block the tool call regardless of the planning lock

## ADDED Requirements

### Requirement: CI refuses an unauthorised OpenSpec change in history

`scripts/check-openspec-writes <base>` SHALL examine every non-merge commit in
`<base>..HEAD`. A commit that changes a path under `openspec/` SHALL pass only with a
`Nogging-Writer: planning` or `Nogging-Writer: sync` trailer, or when its only
`openspec/` change turns `- [ ]` into `- [x]` on task rows of one `tasks.md` and its
subject carries a Bead token. Any other such commit SHALL fail, naming the commit and
the paths.

#### Scenario: A shell write without a trailer fails

- **WHEN** the range holds a commit `fix: tweak spec [SPEC-abc]` that edits `openspec/specs/x/spec.md`
- **THEN** the check fails naming that commit and the path

#### Scenario: Planning commits and the task tick pass

- **WHEN** the range holds a planning commit with the `Nogging-Writer: planning` trailer and an execution commit whose only `openspec/` change ticks one task row and whose subject carries `[SPEC-abc]`
- **THEN** the check passes

#### Scenario: A tick that also edits text fails

- **WHEN** an execution commit ticks a task row and changes that row's text
- **THEN** the check fails naming the commit

### Requirement: The history check runs in CI

The `invariants` job of this repository's CI SHALL run `scripts/check-openspec-writes`
for every pull request against its base. A workflow template running the check SHALL
ship for consumer repositories and be installed under `.nogging/templates/ci/`; the
installer SHALL NOT write into `.github/`.

#### Scenario: The pull-request job runs the check

- **WHEN** the CI workflow is read
- **THEN** its `invariants` job runs `scripts/check-openspec-writes` with the pull request's base

#### Scenario: The template is installed beside the payload

- **WHEN** `init` runs in a repository
- **THEN** `.nogging/templates/ci/nogging-openspec.yml` exists and `.github/` is unchanged

### Requirement: doctor reports stray OpenSpec edits

`doctor` SHALL warn when a worktree other than the planning lock's checkout holds
uncommitted `openspec/` changes, and SHALL note when no workflow under
`.github/workflows/` runs the history check.

#### Scenario: doctor sees a stray edit

- **WHEN** a planning lock is held for worktree W
- **AND** worktree V has an uncommitted change under `openspec/`
- **THEN** `doctor` warns naming V

#### Scenario: doctor notes a missing CI check

- **WHEN** no file under `.github/workflows/` names `check-openspec-writes`
- **THEN** `doctor` prints a NOTE naming the installed template

### Requirement: A fresh install can be committed through the hooks

The `pre-commit` hook and the history check SHALL accept the installer's first scaffold
commit when it carries the `install` writer: `NOGGING_WRITER=install` at commit time and a
`Nogging-Writer: install` trailer. `writer-check install` SHALL verify that `HEAD` holds no
path under `openspec/` and that every staged `openspec/` change adds `openspec/config.yaml`
or `openspec/project.md`. `docs/installation.md` SHALL document the command; `--no-verify`
is never needed.

#### Scenario: The first install commit passes

- **WHEN** `init` has just scaffolded `openspec/config.yaml` and `openspec/project.md` in a repository whose `HEAD` has no `openspec/`
- **AND** the install commit carries `NOGGING_WRITER=install` and the `Nogging-Writer: install` trailer
- **THEN** the hook and `scripts/check-openspec-writes` accept it

### Requirement: The install writer admits nothing else

`writer-check install` SHALL refuse a modification, a deletion, any other path and any
commit once `openspec/` exists in `HEAD`, leaving the index untouched.

#### Scenario: The install writer cannot touch an existing openspec

- **WHEN** `HEAD` already holds a path under `openspec/`, or the staged change modifies, deletes or adds any other `openspec/` path
- **THEN** `writer-check install` refuses, the commit fails and the index is untouched

#### Scenario: The install writer is not the planning writer

- **WHEN** a commit claims `install` without a verified scaffold-only addition
- **THEN** it is refused as any unauthorised `openspec/` change is
