## ADDED Requirements

### Requirement: plan-begin records exactly one owner

`plan-begin` SHALL record exactly one owner in the planning lock, in this order: the
Nogging session when `NOGG_SESSION_NAME` is set; else the T3 thread when
`T3CODE_THREAD_ID` is set and not blank; else the terminal owner named with
`--owner <label>`. Without any of the three it SHALL refuse and name them. `--owner`
inside a session or a T3 thread SHALL be refused. A T3-thread or terminal lock SHALL
name its checkout and host, and `plan-begin` SHALL refuse the main checkout for them.

#### Scenario: A thread takes the lock

- **WHEN** a shell with `T3CODE_THREAD_ID=A` and no session runs `plan-begin` in a linked worktree
- **THEN** the lock records the owner kind `t3-thread`, the id `A`, the checkout and the host

#### Scenario: A terminal owner is explicit

- **WHEN** a shell with neither a session nor a T3 thread id runs `plan-begin` without `--owner`
- **THEN** it refuses, names the session, T3 thread and `--owner` ways, and takes no lock

#### Scenario: An owner is never ambiguous

- **WHEN** a shell with `T3CODE_THREAD_ID=A` runs `plan-begin --owner jonas`
- **THEN** it refuses and takes no lock

#### Scenario: The main checkout is refused

- **WHEN** a thread runs `plan-begin` in the main checkout
- **THEN** it refuses and names the adopt and `worktree plan` commands

### Requirement: Only the owner writes openspec

The OpenSpec write guards (the shared guard and the Pi guard) and `writer-check` SHALL
admit only the lock's owner: a session owner by today's session rules; a T3-thread
owner only for a caller without a session whose `T3CODE_THREAD_ID` equals the recorded
id; a terminal owner only for a caller with neither a session nor a thread id. Thread
and terminal owners SHALL be admitted only for a target inside the lock's checkout. A
lock without an owner SHALL admit nobody.

#### Scenario: The owning thread writes

- **WHEN** thread A holds a fresh lock opened in worktree W
- **AND** a caller with `T3CODE_THREAD_ID=A` edits a file under W's `openspec/`
- **THEN** the guard allows the edit

#### Scenario: Another thread stays refused

- **WHEN** thread A holds a fresh planning lock
- **AND** a caller with `T3CODE_THREAD_ID=B` edits a file under any worktree's `openspec/`
- **THEN** the guard refuses the edit
- **AND** `writer-check planning` refuses a commit from thread B

#### Scenario: The owner is bound to its checkout

- **WHEN** thread A holds a lock opened in worktree W
- **AND** thread A edits `openspec/` in another worktree V
- **THEN** the guard refuses the edit

#### Scenario: A terminal lock refuses a thread

- **WHEN** the terminal owner `jonas` holds a fresh lock in worktree W
- **AND** a caller with a `T3CODE_THREAD_ID` edits W's `openspec/`
- **THEN** the guard refuses the edit

#### Scenario: A lock without an owner opens nothing

- **WHEN** a fresh planning lock names no owner kind and no session
- **THEN** every `openspec/` edit is refused with the advice to run `plan-end`, then `plan-begin`

### Requirement: The guards decide the owner table alike

The shared guard and the Pi guard SHALL return the same decision for the same lock,
environment and target. The execution-role refusal, the read-only sentinel and the
staleness rule SHALL apply before the owner table in both.

#### Scenario: The Pi guard and the shared guard agree

- **WHEN** the same lock, environment and target are given to both guards
- **THEN** both return the same decision for each row of the owner table

#### Scenario: The sentinel wins over the owner

- **WHEN** thread A owns a fresh lock and the read-only sentinel is present
- **THEN** both guards refuse thread A's edit

### Requirement: Only the owner releases a fresh planning lock

`plan-end` SHALL release the lock for its owner. A caller that is not the owner SHALL
be refused while a T3-thread or terminal lock is fresh, even with `--force`; once the
lock is stale `--force` SHALL release it. A session-owned lock SHALL keep its liveness
rules.

#### Scenario: A second thread cannot end the first thread's planning

- **WHEN** thread A holds a fresh lock
- **AND** thread B runs `plan-end --force`
- **THEN** the lock and the sentinel state are unchanged and the refusal names thread A and its checkout

#### Scenario: A stale thread lock is released by force

- **WHEN** a T3-thread lock is older than `planning_lock_ttl_seconds`
- **AND** another caller runs `plan-end --force`
- **THEN** the lock is removed and the sentinel is written

### Requirement: recover and doctor name the lock's owner

`recover` and `doctor` SHALL report the owner kind, id and checkout of a planning lock
and the release command that applies to the caller.

#### Scenario: recover names the owner

- **WHEN** a T3-thread lock is present
- **THEN** `recover` prints `t3-thread`, the thread id, the checkout and the release command
