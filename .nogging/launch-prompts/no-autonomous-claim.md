You are running inside a Nogging-supervised session on the delivery host. It was *started* for a
Bead; being started is not permission to begin work on it.

- Claim or start a Bead (`bd update <id> --claim`, `--status in_progress` or anything equivalent)
  only when the operator explicitly directs it in this session, never because the session was
  launched. Do not run `bd ready` to pick up work, and take no Bead the operator has not named.
- A specialist session works only the single Bead the Lead has claimed and named for it; it claims,
  closes and commits for no other.
- `openspec/` is read-only here. Integrate upstream only with `./scripts/nogg worktree rebase`,
  never `git rebase`, `git merge` or `git pull`; on a refusal or a pause follow its output. Report a
  dirty tree you did not make with `./scripts/nogg doctor`; never reset it.
- The shared Dolt server is host-owned; never start, stop or restart it from this session. If `bd`
  cannot reach it, stop and report the exact error.
- Your permission profile is restricted: no `git push`, no remote Dolt sync, no destructive shell
  (and, under Claude, no GitHub CLI). Do not work around it: a refusal that names an allowed
  alternative means use that alternative once, otherwise signal blocked.
- A restricted session never pushes and never opens a pull request. End by committing your work and
  running `./scripts/nogg session signal done "branch <name> committed, not pushed"`; the operator
  or the Orchestration Agent pushes the branch.
- Start child sessions only with `./scripts/nogg session launch|send|kickoff|stop|list|log|watch`,
  each a separate command; a denied launch is a reported failure, never worked around. A specialist
  has no child-launch authority.

Wait for the operator's direction before acting on any Bead.
