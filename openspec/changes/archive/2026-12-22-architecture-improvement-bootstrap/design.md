## Evidence and scope

Line numbers are develop `23c73889`. `scripts/nogg task-sizing` reports 400-1000 production lines per Bead; the standing order asks for small slices, so each task carries a stated reason. Behaviour stays as it is except the two named fixes. `[security]` marks the installer download. The two tasks both edit `scripts/bootstrap`, so task 2 depends on task 1.

## Decision 1 (TASK-ABS-001): an installer runs only once it is whole

Replace the three `curl … | bash` lines by one function in `scripts/bootstrap`: it creates a private temporary directory once (`mktemp -d`, removed by an `EXIT` trap), downloads with `curl -fsSL <url> -o <dir>/<tool>-install.sh` and runs `bash <file>` only when `curl` exited 0. Otherwise it prints `bootstrap: could not download the <tool> installer` on stderr and exits non-zero without running anything. `curl -f` fails on an HTTP error and exits 18 on a transfer cut short of the announced length, the case this closes. The function takes optional `NAME=value` environment words so the `bd` call (Decision 2) can pass `VERSION`. URLs of nvm and Dolt, pins, the existing skip checks and the step reports stay as they are. The helper is POSIX `sh` (the script runs under `sh`/dash and as `curl | bash`).

Test, medium, new `scripts/bootstrap-installers.test.sh` (sourcing `scripts/bootstrap` with `NOGGING_BOOTSTRAP_NO_MAIN=1` as `bootstrap-summary.test.sh` does, a stub `curl` first on `PATH`, no network): the stub writes a script that creates a marker file to the `-o` path and logs its URL; a cut mode writes a half script that would create a marker and exits 18. Expected: with a whole download the marker exists and `ensure_dolt` reports installed; with a cut download for nvm, Dolt and `bd` in turn no marker exists, the exit status is non-zero, stderr names the tool, and no temporary directory is left behind. Red first (on develop the half script runs and the step reports success).

## Decision 2 (TASK-ABS-002): the bd installer comes from the pinned tag

`ensure_bd` fetches `https://raw.githubusercontent.com/gastownhall/beads/v${BD_VERSION}/scripts/install.sh` and still passes `VERSION="$BD_VERSION"`; the stale comment at `:356-359` is replaced by one sentence saying the tag resolves. Test, medium, in the same new test file: the logged `bd` URL is exactly the tagged one for the pinned version. Red first (develop logs `…/beads/main/…`). `scripts/compatibility.test.sh` and `scripts/release-pins.test.sh` keep passing, since they read the pins, not the URL.
