# Tasks

## 1. The installers run whole

- [x] TASK-ABS-001 [standard] [security] [~30 loc: below the range, one installer fix] `scripts/bootstrap` downloads the nvm, Dolt and `bd` installers to a temporary file and runs one only after `curl` succeeded; a failed or cut download runs nothing, names the tool on stderr and stops; design Decision 1. Tests: medium (stub curl, a cut download), red first, in new `scripts/bootstrap-installers.test.sh`. Check: that file and `scripts/bootstrap-summary.test.sh`.

## 2. The bd installer is pinned

- [ ] TASK-ABS-002 [standard] [security] [~8 loc: below the range, one pin fix] `scripts/bootstrap` fetches the `bd` installer from the tag `v${BD_VERSION}`, not from `main`; design Decision 2. Tests: medium (the stub curl logs the URL), red first, in `scripts/bootstrap-installers.test.sh`. Check: that file, `scripts/compatibility.test.sh` and `scripts/release-pins.test.sh`.

## Dependencies

TASK-ABS-002 depends on TASK-ABS-001: both edit `scripts/bootstrap` and the new test file, and the pin fix reuses the download helper. No other task shares a file.
