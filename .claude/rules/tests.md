---
paths:
  - "scripts/**/*.test.sh"
  - "console/test/**"
---

# Writing and running tests

The rules are in [docs/testing-policy.md](../../docs/testing-policy.md). In short:

- Test spec scenarios, error paths and contracts at module boundaries; add one red-first regression
  test per bug fix. Do not test framework behaviour, trivia, impossible cases, or source text (a
  document or prompt whose wording is the contract is the exception).
- Prefer the lowest level that shows the behaviour: **small** (in-process, under a second),
  **medium** (local processes, temporary repositories) and **large** (a packed install) only where
  nothing smaller can. Mock only real process boundaries, never your own modules.
- Weakening a test (deleting it, adding a skip, dropping assertions) takes a `Test-Integrity:
  <reason>` commit trailer and a discovery note on the Bead.
- Stage the runs: locally only `./scripts/nogg test changed` while working and `./scripts/nogg test
  commit` before each commit. `./scripts/nogg test bead` is left to CI unless a reason is recorded in
  the Bead note. `./scripts/nogg test full` is for a release, the nightly run or a recorded reason;
  CI runs the suite.
- Run one file with `scripts/test --only <path>`. Run a long command as one blocking call
  (`./scripts/nogg run-quiet -- <command>`) and never poll it.
