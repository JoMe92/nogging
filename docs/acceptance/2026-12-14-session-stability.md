# Session stability — short Pi re-acceptance — 2026-12-14

Unsigned execution evidence for TASK-HSS-008 (`SPEC-iohv`), change `harden-session-supervision`,
design Decision 9. It re-runs only the checks Decision 9 names: the tmux server birth rule (N/A
before this change), N4 (the orchestrator lock from a worktree), N1/D10 (`task-done` from the
implementation worktree), N2 (hardening step 43, plus steps 9, 12 and 15 as regressions) and N3
(the foreign-pane NOTE wording). The earlier reports, above all
`docs/acceptance/2026-10-16-herdr-hardening.md`, stay unchanged.

**Overall: partial.** The fenced refusal, N4, N2 on both backends and N3 pass live. The host-side
tmux birth checks were not run, because this run had no unsandboxed shell. The `task-done` tick (D10)
passes too. The live run found one defect: the namespace probe reports a false `sandboxed` class (*Findings*). This report does
not establish Product Owner acceptance.

## Run metadata

| Field | Value |
| --- | --- |
| Date | 2026-12-14, 22:39Z to 22:50Z |
| Host | `raspberrypi`, Raspberry Pi 5, Linux aarch64 |
| Operator | Nogging-supervised Pi Lead `sf-lead-spec-iohv-20261214t223934-8603` (`trusted`, fenced: `NOGG_OPENSPEC_FENCED=1`), for the Product Owner |
| Toolkit version | 3.20.0 (`package.json`) |
| Git commit | `develop` `b8a8e59c` (worktree `/home/jome/src/nogging-spec-iohv`, branch `docs/harden-session-supervision`) |
| Backends | herdr 0.9.5 (session `nogging`), tmux 3.5a (shared socket `nogging`, throwaway socket `hssacc`) |
| Tools | Pi 1.10.0, Claude Code 2.1.347 |

The throwaway `session_tmux_socket: "hssacc"` was set only in the worktree's uncommitted
`.nogging/config.json` and reverted before any commit. The shared tmux server and the
Orchestration Agent were never stopped.

## Results

Result is `pass`, `partial`, `fail` or `skipped`. `skipped` means the behaviour was not seen
live, whatever the tests say.

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| 1 | tmux birth: a sandboxed launch with the throwaway server down is refused, state unchanged | pass | Below, *tmux birth* |
| 2 | tmux birth: an unsandboxed launch starts the server, probe says `host` | unavailable | Operator action; no unsandboxed shell in this run. The probe defect (*Findings*) also has to be fixed before this row can pass |
| 3 | tmux birth: the sandboxed Lead's own launch then works | unavailable | Needs the throwaway server started from a host shell first (row 2). A launch did succeed on the shared server `nogging` during step 43, but the throwaway-socket rule for this run does not count that |
| 4 | tmux birth: stopping that Lead leaves the server and its other sessions running | unavailable | Not shown on the throwaway server. Stopping the step 43 session on the shared server did leave both orchestrator sessions listed, but this is not counted |
| 5 | N4: `recover`, `orchestrator status`, `doctor` from a worktree | pass | Below, *N4* |
| 6 | N4: `orchestrator run` from a worktree is refused | pass | Below, *N4* |
| 7 | N1/D10: `task-done` from the implementation worktree ticks that worktree | pass | At close, the fenced Lead's `task-done SPEC-iohv` (through the sandbox broker) printed `ticked TASK-HSS-008 in openspec/changes/harden-session-supervision/tasks.md; the tick is staged and verified`, exit 0, and the tick was staged in this worktree, not in the main checkout. It is committed with this row. The old-broker path is covered by `scripts/task-done-mixed-broker.test.sh` |
| 8 | N2: step 43 on herdr with Claude | pass | Below, *N2* |
| 9 | N2: step 43 on tmux with Claude | pass | Below, *N2*. Run on the shared socket `nogging` (one session added and stopped, no other session touched), not on a throwaway socket |
| 10 | Step 9: Claude `nudge --message` on a clean prompt | pass | herdr: `nudged`, answer `HSS-ACC-NUDGE-CLEAN` |
| 11 | Step 12: Codex `nudge --message` | skipped | The launch was refused by routing: `the allow list of specialist entry #2 (codex) refuses this launch: model is the runtime default`. The suites cover it |
| 12 | Step 15: Antigravity `nudge --message` | skipped | Not run, for lack of time; the suites cover it |
| 13 | N3: foreign-pane NOTE matches the guide | pass | Below, *N3* |
| 14 | Namespace probe class (Decision 3) | fail | Below, *Findings* |

## tmux birth

With `session_tmux_socket: "hssacc"` and no server on it (`error connecting to
/tmp/tmux-1000/hssacc (No such file or directory)`), the fenced Lead ran
`nogg session launch --backend tmux --role specialist:code-reviewer --bead SPEC-iohv --agent claude`:

```
nogg: tmux server -L hssacc is not running; a sandboxed session cannot start it, because it would end with this session; launch from an unsandboxed shell (the operator or the Orchestration Agent): error connecting to /tmp/tmux-1000/hssacc (No such file or directory)
```

Exit 1. The session state directory listing was the same before and after, and `tmux -L hssacc
ls` still found no server.

**Operator actions still open (rows 2 to 4):** from an unsandboxed shell, with the same
throwaway socket, launch a session (this starts the server), check `orchestrator status`
for `tmux server: host`, launch from a sandboxed Lead, stop that Lead, and confirm that the
server and its other sessions are still running. Then revert the socket.

## N4

From the linked worktree `/home/jome/src/nogging-spec-iohv`:

- `orchestrator status`: `orchestrator unit: nogg-orchestrator-nogging.service`, `lock: held by
  raspberrypi pid 1021`, `session: nogg-orchestrator-nogging claude FULL-ACCESS running`.
- `recover`: `orchestrator.lock: held (unverifiable), … pid 1021 unverifiable (fenced caller)`.
- `doctor`: reads the canonical lock and prints no worktree lock NOTE.
- `orchestrator run`: `nogg: orchestrator run must be invoked from the main checkout:
  /home/jome/src/nogging`, exit 1. Afterwards the worktree had no `.nogging/locks/` directory,
  so no lock was written.

## N2

Operator setup, the same on both backends: a read-only Claude specialist, and a stale line of
about 250 characters typed into its composer without Enter (`STALE-PENDING-INPUT stale … END-STALE`).
Claude wrapped it over three rows.

- **herdr** (`w1:pDY`): `nogg session nudge … --message "Reply with exactly HSS-ACC-NUDGE-HERDR and
  nothing else."` printed `nudged`, exit 0. The transcript shows exactly that message submitted,
  with no stale text, and the answer `HSS-ACC-NUDGE-HERDR`.
- **tmux** (shared socket `nogging`): the same with `HSS-ACC-NUDGE-TMUX`: `nudged`, exit 0, the
  exact message submitted, answer `HSS-ACC-NUDGE-TMUX`.

On 2026-10-16 the same setup failed on both backends (hardening step 43). Both sessions were
stopped afterwards.

## N3

`session list` from the worktree printed the foreign-pane advisory from `scripts/nogg`
(`NOTE: {foreign_count} foreign herdr pane(s) left untouched`), which
`docs/using-with-herdr.md` quotes as `NOTE: <N> foreign herdr pane(s) left untouched`. The two
match. No foreign pane happened to be present during the listing, so the wording was checked
against the source and the guide. `scripts/docs-herdr-foreign-note.test.sh` keeps them aligned.

## Findings

1. **False `sandboxed` class.** `doctor`, `session list` and `orchestrator status` all reported
   `tmux server PID 1000 is sandboxed` for the shared host server. A direct `SO_PEERCRED` read
   on `/tmp/tmux-1000/nogging` returned `(0, 1000, 1000)`: PID 0 (not visible, so the class
   should be `outside`), uid 1000, gid 1000. `scripts/lib/session_backend_tmux.py`
   `server_namespace` unpacks it as `_, pid, _` and takes the uid as the PID. In the sandbox,
   PID 1000 is an unrelated defunct `bd`. This is recorded as a discovery on `SPEC-iohv` for a
   follow-up fix. It is not fixed in this run.

## Sign-off

A signed report is what marks this run accepted. This line stays blank in the commit that
adds the report; a person fills it in a later commit.

Signed-off-by:
