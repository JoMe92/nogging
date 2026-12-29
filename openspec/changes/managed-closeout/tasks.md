# Tasks

- [ ] TASK-MCL-001 [complex] [security] [~540 loc] Close one-shot helpers and merged task branches through the orchestrator, with one decision per resource and an explicit backlog preview.
  Deliver the orchestration-agent and agent-worktrees requirements together following Decisions 1 to 3. Include the installed commands, role prompts, host examples and failure recovery. Preserve the existing cleanup command, merge boundary, host-owned directories and feature freeze.
  Tests: small (recorded short check, long-lived or unsafe child, missing facts, another host). Medium (preview and apply a clean closed task, legacy local and origin branches, repeated cleanup, stale tips, protected or held work and host-owned checkouts in a temporary Git repository).
  Check: scripts/lib/child_closeout_test.py, scripts/worktree-sweep.test.sh, scripts/worktree-cli-golden.test.sh, scripts/runtime-guidance-docs.test.sh, scripts/instruction-budget.test.sh.
